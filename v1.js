"use strict";
/*
 * Layer 2 — in-browser model of mouse primary visual cortex (V1).
 *
 * Linear-nonlinear population model (a standard first-order V1 description):
 *   retina image -> quadrature Gabor pairs (8 orientations x 3 spatial frequencies, tiled over space)
 *   -> complex-cell energy  E = sqrt(even^2 + odd^2)  (phase invariant)
 *   -> divisive normalisation  R = E / (sigma + mean E across the local population)
 *   -> Poisson spiking for the selected neuron.
 * Model units: the 80x50 grid is assumed to span a 100 deg field, so 1 px = 1.25 deg and the
 * three spatial frequencies are 0.067 / 0.133 / 0.2 cycles/deg (mouse V1 prefers ~0.02-0.08 cpd,
 * acuity limit ~0.5 cpd). This is a teaching model, not a fit to Allen / Sensorium recordings.
 */
(function () {
  const GW = 80, GH = 50, STRIDE = 3;
  const DEG_PER_PX = 100 / GW;
  const WAVELENGTHS = [12, 6, 4];                                  // px
  const SFS = WAVELENGTHS.map((l) => 1 / (l * DEG_PER_PX));        // cycles/deg
  const NORI = 8;
  const SIGMA = 0.02;
  const MAX_RATE = 40;                                              // Hz at R = 1

  const $ = (s) => document.querySelector(s);
  const mapC = $("#v1-map"), popC = $("#v1-pop"), tunC = $("#v1-tuning"), trC = $("#v1-trace");
  if (!mapC) return;
  const mapX = mapC.getContext("2d"), popX = popC.getContext("2d"), tunX = tunC.getContext("2d"), trX = trC.getContext("2d");
  const angleInput = $("#gabor-angle"), sfInput = $("#v1-sf"), normInput = $("#v1-norm");
  const sfOut = $("#v1-sf-value"), readout = $("#v1-readout");

  const gx = Math.floor((GW - 2 * 6) / STRIDE), gy = Math.floor((GH - 2 * 6) / STRIDE);   // grid of neuron positions
  const NPOS = gx * gy;
  const OFF_X = Math.floor((GW - (gx - 1) * STRIDE) / 2), OFF_Y = Math.floor((GH - (gy - 1) * STRIDE) / 2);
  const E = WAVELENGTHS.map(() => Array.from({ length: NORI }, () => new Float32Array(NPOS)));
  const R = WAVELENGTHS.map(() => Array.from({ length: NORI }, () => new Float32Array(NPOS)));
  const lum = new Float32Array(GW * GH);
  let selected = { px: Math.floor(gx / 2), py: Math.floor(gy / 2) };
  let history = [], spikes = [], hasData = false, lastT = 0, kernelCache = new Map();

  const bgCanvas = document.createElement("canvas"); bgCanvas.width = GW; bgCanvas.height = GH;
  const bgX = bgCanvas.getContext("2d");

  /* ---- kernels: bar orientation phi (deg), 0 = horizontal bars, 90 = vertical bars ---- */
  function kernel(phiDeg, sfIdx) {
    const key = `${Math.round(phiDeg * 10)}_${sfIdx}`;
    if (kernelCache.has(key)) return kernelCache.get(key);
    const lam = WAVELENGTHS[sfIdx], rad = Math.ceil(1.25 * lam) + 1, n = 2 * rad + 1;
    const phi = phiDeg * Math.PI / 180, c = Math.cos(phi), s = Math.sin(phi);
    const su = 0.6 * lam, sv = 0.45 * lam;
    const even = new Float32Array(n * n), odd = new Float32Array(n * n);
    let mean = 0, wsum = 0;
    for (let y = -rad; y <= rad; y += 1) for (let x = -rad; x <= rad; x += 1) {
      const u = x * c + y * s, v = -x * s + y * c;
      const env = Math.exp(-(u * u) / (2 * su * su) - (v * v) / (2 * sv * sv));
      const i = (y + rad) * n + (x + rad);
      even[i] = env * Math.cos(2 * Math.PI * v / lam);
      odd[i] = env * Math.sin(2 * Math.PI * v / lam);
      mean += even[i]; wsum += env;
    }
    let ne = 0, no = 0;
    for (let y = -rad; y <= rad; y += 1) for (let x = -rad; x <= rad; x += 1) {
      const u = x * c + y * s, v = -x * s + y * c, i = (y + rad) * n + (x + rad);
      even[i] -= (mean / wsum) * Math.exp(-(u * u) / (2 * su * su) - (v * v) / (2 * sv * sv));
      ne += even[i] * even[i]; no += odd[i] * odd[i];
    }
    ne = Math.sqrt(ne); no = Math.sqrt(no);
    for (let i = 0; i < even.length; i += 1) { even[i] /= ne; odd[i] /= no; }
    const k = { even, odd, rad, n, lam, phi };
    kernelCache.set(key, k);
    return k;
  }

  function respond(k, img, cx, cy) {
    let e = 0, o = 0;
    for (let y = -k.rad; y <= k.rad; y += 1) {
      const yy = cy + y; if (yy < 0 || yy >= GH) continue;
      for (let x = -k.rad; x <= k.rad; x += 1) {
        const xx = cx + x; if (xx < 0 || xx >= GW) continue;
        const v = img[yy * GW + xx], i = (y + k.rad) * k.n + (x + k.rad);
        e += v * k.even[i]; o += v * k.odd[i];
      }
    }
    return [e, o];
  }

  const posX = (px) => OFF_X + px * STRIDE, posY = (py) => OFF_Y + py * STRIDE;
  const phis = Array.from({ length: NORI }, (_, i) => i * 180 / NORI);

  function runBank() {
    for (let s = 0; s < WAVELENGTHS.length; s += 1) for (let o = 0; o < NORI; o += 1) {
      const k = kernel(phis[o], s), buf = E[s][o];
      for (let py = 0; py < gy; py += 1) for (let px = 0; px < gx; px += 1) {
        const [e, od] = respond(k, lum, posX(px), posY(py));
        buf[py * gx + px] = Math.hypot(e, od);
      }
    }
    const useNorm = normInput.checked;
    for (let p = 0; p < NPOS; p += 1) {
      let pool = 0;
      for (let s = 0; s < WAVELENGTHS.length; s += 1) for (let o = 0; o < NORI; o += 1) pool += E[s][o][p];
      pool /= WAVELENGTHS.length * NORI;
      for (let s = 0; s < WAVELENGTHS.length; s += 1) for (let o = 0; o < NORI; o += 1) {
        R[s][o][p] = useNorm ? E[s][o][p] / (SIGMA + pool) / 4 : E[s][o][p] * 3;
      }
    }
  }

  /* ---- selected neuron ---- */
  const selSf = () => Number(sfInput.value);
  const selPhi = () => Number(angleInput.value);
  function selectedResponse() {
    const k = kernel(selPhi(), selSf()), cx = posX(selected.px), cy = posY(selected.py);
    const [e, o] = respond(k, lum, cx, cy), En = Math.hypot(e, o);
    let pool = 0;
    const p = selected.py * gx + selected.px;
    for (let s = 0; s < WAVELENGTHS.length; s += 1) for (let q = 0; q < NORI; q += 1) pool += E[s][q][p];
    pool /= WAVELENGTHS.length * NORI;
    return normInput.checked ? En / (SIGMA + pool) / 4 : En * 3;
  }

  // in-silico experiment: drifting-grating orientation tuning through the same model
  function tuningCurve() {
    const sf = selSf(), lam = WAVELENGTHS[sf], out = [], cx = posX(selected.px), cy = posY(selected.py);
    const grating = new Float32Array(GW * GH);
    const useNorm = normInput.checked;
    for (let a = 0; a < 180; a += 7.5) {
      const th = a * Math.PI / 180, c = Math.cos(th), s = Math.sin(th);
      for (let y = 0; y < GH; y += 1) for (let x = 0; x < GW; x += 1) {
        grating[y * GW + x] = 0.5 + 0.5 * Math.cos(2 * Math.PI * (-(x - cx) * s + (y - cy) * c) / lam);
      }
      const [e, o] = respond(kernel(selPhi(), sf), grating, cx, cy), En = Math.hypot(e, o);
      let pool = 0;
      for (let q = 0; q < NORI; q += 1) { const [e2, o2] = respond(kernel(phis[q], sf), grating, cx, cy); pool += Math.hypot(e2, o2); }
      pool /= NORI;
      out.push([a, useNorm ? En / (SIGMA + pool) / 4 : En * 3]);
    }
    return out;
  }

  /* ---- drawing ---- */
  function hue(phi, sat, light, alpha) { return `hsla(${Math.round(phi * 2)},${Math.round(sat * 100)}%,${Math.round(light * 100)}%,${alpha})`; }

  function drawMap() {
    const w = mapC.width, h = mapC.height, c = mapX;
    c.clearRect(0, 0, w, h);
    c.imageSmoothingEnabled = false; c.globalAlpha = 0.45; c.drawImage(bgCanvas, 0, 0, w, h); c.globalAlpha = 1;
    const sx = w / GW, sy = h / GH;
    for (let py = 0; py < gy; py += 1) for (let px = 0; px < gx; px += 1) {
      const p = py * gx + px; let tot = 0, cs = 0, sn = 0, best = 0;
      for (let o = 0; o < NORI; o += 1) {
        let r = 0; for (let s = 0; s < WAVELENGTHS.length; s += 1) r += R[s][o][p];
        tot += r; cs += r * Math.cos(2 * Math.PI * phis[o] / 180); sn += r * Math.sin(2 * Math.PI * phis[o] / 180); best = Math.max(best, r);
      }
      const pref = (Math.atan2(sn, cs) / 2 * 180 / Math.PI + 180) % 180, osi = tot > 1e-6 ? Math.hypot(cs, sn) / tot : 0;
      const strength = Math.min(1, tot / 1.6);
      c.fillStyle = hue(pref, 0.35 + 0.65 * osi, 62, 0.15 + 0.85 * strength);
      c.fillRect(posX(px) * sx - STRIDE * sx / 2, posY(py) * sy - STRIDE * sy / 2, STRIDE * sx, STRIDE * sy);
      // little bar showing preferred orientation
      if (strength > 0.25 && osi > 0.25) {
        const ang = pref * Math.PI / 180, len = STRIDE * sx * 0.45 * (0.4 + 0.6 * osi);
        c.strokeStyle = "rgba(10,14,12,.8)"; c.lineWidth = 1.5; c.beginPath();
        c.moveTo(posX(px) * sx - Math.cos(ang) * len, posY(py) * sy - Math.sin(ang) * len);
        c.lineTo(posX(px) * sx + Math.cos(ang) * len, posY(py) * sy + Math.sin(ang) * len); c.stroke();
      }
    }
    // selected neuron marker with receptive-field footprint
    const k = kernel(selPhi(), selSf()), cx = posX(selected.px) * sx, cy = posY(selected.py) * sy;
    c.strokeStyle = "#ffffff"; c.lineWidth = 1.5; c.setLineDash([4, 3]);
    c.beginPath(); c.arc(cx, cy, k.rad * sx * 0.8, 0, 7); c.stroke(); c.setLineDash([]);
    c.fillStyle = "#ffffff"; c.beginPath(); c.arc(cx, cy, 2.5, 0, 7); c.fill();
  }

  function drawPop() {
    const w = popC.width, h = popC.height, c = popX; c.clearRect(0, 0, w, h);
    const pop = new Float32Array(NORI);
    for (let o = 0; o < NORI; o += 1) { let t = 0; for (let s = 0; s < WAVELENGTHS.length; s += 1) for (let p = 0; p < NPOS; p += 1) t += R[s][o][p]; pop[o] = t / NPOS; }
    const max = Math.max(0.02, ...pop), bw = (w - 40) / NORI;
    c.fillStyle = "#8d998f"; c.font = "9px monospace"; c.fillText("population response by preferred orientation", 8, 13);
    for (let o = 0; o < NORI; o += 1) {
      const bh = (h - 52) * pop[o] / max, x = 24 + o * bw;
      c.fillStyle = hue(phis[o], 0.7, 62, 1); c.fillRect(x + 3, h - 24 - bh, bw - 6, bh);
      c.fillStyle = "#8d998f"; c.fillText(`${phis[o]}°`, x + 5, h - 9);
    }
    const sel = Math.round(selPhi() / (180 / NORI)) % NORI;
    c.strokeStyle = "#fff"; c.lineWidth = 1.5; c.strokeRect(24 + sel * bw + 2, 18, bw - 4, h - 42);
  }

  function drawTuning(curve, current) {
    const w = tunC.width, h = tunC.height, c = tunX; c.clearRect(0, 0, w, h);
    c.fillStyle = "#8d998f"; c.font = "9px monospace"; c.fillText("orientation tuning (in-silico gratings)", 8, 13);
    const x0 = 106, pw = w - x0 - 12, ph = h - 40, y0 = 22, max = Math.max(0.1, ...curve.map((p) => p[1]));
    c.strokeStyle = "#303a33"; c.strokeRect(x0, y0, pw, ph);
    c.strokeStyle = "#b7ee75"; c.lineWidth = 2; c.beginPath();
    curve.forEach(([a, r], i) => { const x = x0 + a / 180 * pw, y = y0 + ph - r / max * ph; i ? c.lineTo(x, y) : c.moveTo(x, y); });
    c.stroke(); c.lineWidth = 1;
    const mx = x0 + selPhi() / 180 * pw; c.strokeStyle = "rgba(255,255,255,.5)"; c.setLineDash([3, 3]);
    c.beginPath(); c.moveTo(mx, y0); c.lineTo(mx, y0 + ph); c.stroke(); c.setLineDash([]);
    c.fillStyle = "#8d998f"; c.fillText("0°", x0, h - 8); c.fillText("90°", x0 + pw / 2 - 8, h - 8); c.fillText("180°", x0 + pw - 22, h - 8);
    // receptive field thumbnail
    const k = kernel(selPhi(), selSf()), size = 84, cell = size / k.n, ox = 10, oy = 26;
    for (let y = 0; y < k.n; y += 1) for (let x = 0; x < k.n; x += 1) {
      const v = k.even[y * k.n + x] * 4.5, g = Math.round(128 + Math.max(-1, Math.min(1, v)) * 127);
      c.fillStyle = `rgb(${g},${g},${g})`; c.fillRect(ox + x * cell, oy + y * cell, Math.ceil(cell), Math.ceil(cell));
    }
    c.strokeStyle = "#52644d"; c.strokeRect(ox, oy, size, size);
    c.fillStyle = "#8d998f"; c.fillText("receptive field", ox, oy + size + 12);
    c.fillStyle = "#b7ee75"; c.fillText(`now: ${(current * 100).toFixed(0)}%`, x0 + 6, y0 + 12);
  }

  function drawTrace() {
    const w = trC.width, h = trC.height, c = trX; c.clearRect(0, 0, w, h);
    c.fillStyle = "#8d998f"; c.font = "9px monospace"; c.fillText("selected neuron: rate (line) and spikes (ticks)", 8, 13);
    const n = history.length; if (!n) return;
    c.strokeStyle = "#b7ee75"; c.lineWidth = 1.5; c.beginPath();
    history.forEach((r, i) => { const x = 8 + i / 120 * (w - 16), y = h - 22 - Math.min(1, r) * (h - 56); i ? c.lineTo(x, y) : c.moveTo(x, y); });
    c.stroke();
    c.strokeStyle = "#f2f4f0"; c.lineWidth = 1;
    spikes.forEach((sp, i) => { if (!sp) return; const x = 8 + i / 120 * (w - 16); c.beginPath(); c.moveTo(x, h - 16); c.lineTo(x, h - 6); c.stroke(); });
  }

  /* ---- public: called by app.js each time a new retina image (ImageData, any size) is available ---- */
  function update(retina, ts) {
    if (ts - lastT < 110) return;
    lastT = ts;
    bgX.putImageData(downsample(retina), 0, 0);
    const d = bgX.getImageData(0, 0, GW, GH).data;
    for (let i = 0; i < GW * GH; i += 1) lum[i] = (0.7 * d[i * 4 + 1] + 0.3 * d[i * 4 + 2]) / 255;
    runBank();
    hasData = true;
    const cur = selectedResponse();
    history.push(cur); if (history.length > 120) history.shift();
    spikes.push(Math.random() < 1 - Math.exp(-cur * MAX_RATE * 0.11)); if (spikes.length > 120) spikes.shift();
    drawMap(); drawPop(); drawTuning(tuningCurve(), cur); drawTrace();
    readout.textContent = `${selPhi()}° · ${SFS[selSf()].toFixed(3)} cpd · ${(cur * MAX_RATE).toFixed(0)} Hz`;
  }

  const tmp = document.createElement("canvas"), tmpX = tmp.getContext("2d", { willReadFrequently: true });
  const src = document.createElement("canvas"), srcX = src.getContext("2d");
  function downsample(imageData) {
    src.width = imageData.width; src.height = imageData.height; srcX.putImageData(imageData, 0, 0);
    tmp.width = GW; tmp.height = GH; tmpX.imageSmoothingEnabled = true; tmpX.drawImage(src, 0, 0, GW, GH);
    return tmpX.getImageData(0, 0, GW, GH);
  }

  function redraw() {
    if (!hasData) return;
    const cur = selectedResponse();
    history.length = 0; spikes.length = 0;
    drawMap(); drawPop(); drawTuning(tuningCurve(), cur); drawTrace();
  }

  mapC.addEventListener("pointerdown", (e) => {
    const r = mapC.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width * GW, y = (e.clientY - r.top) / r.height * GH;
    selected = { px: Math.max(0, Math.min(gx - 1, Math.round((x - OFF_X) / STRIDE))), py: Math.max(0, Math.min(gy - 1, Math.round((y - OFF_Y) / STRIDE))) };
    redraw();
  });
  sfInput.addEventListener("input", () => { sfOut.value = `${SFS[selSf()].toFixed(3)} cpd`; redraw(); });
  sfOut.value = `${SFS[selSf()].toFixed(3)} cpd`;
  normInput.addEventListener("input", () => { lastT = 0; redraw(); });
  angleInput.addEventListener("input", () => redraw());

  window.MouseV1 = { update, _debug: { tuningCurve } };
})();
