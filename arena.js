"use strict";
/*
 * Mouse Arena — a dummy mouse in a small world.
 * - Renders a first-person, wide-angle (equirectangular-ish) view from the mouse's head into a 160x100
 *   canvas. app.js treats that canvas as a live video source, so the mouse-eye filter + V1 Gabor panel
 *   operate on what the dummy mouse "sees".
 * - Layer 3: the agent reads its OWN rendered view (dark region growing in the upper field) to detect
 *   looming, freezes, then flees to its burrow. It also seeks cheese it can see, and will not walk off
 *   the visual cliff.
 */
(function () {
  const AW = 16, AH = 10, PX = 40;      // world size (units) and top-down pixels per unit
  const W = 160, H = 100;               // first-person render size
  const CH = 0.35;                      // eye height above floor
  const VFOV = 1.8;                     // vertical field (rad, ~103 deg)
  const PPR = H / VFOV;                 // vertical pixels per radian
  const BINOC = 40 * Math.PI / 180;     // binocular overlap
  const MOUSE_R = 0.25;

  const view = document.createElement("canvas");
  view.width = W; view.height = H;
  const vctx = view.getContext("2d", { willReadFrequently: true });
  const img = vctx.createImageData(W, H);

  const $ = (s) => document.querySelector(s);
  const map = $("#arena-map"), mctx = map.getContext("2d");
  const raw = $("#arena-raw"), rctx = raw.getContext("2d");
  const eyeCanvas = $("#mouse-canvas");
  const el = {
    state: $("#arena-state"), sees: $("#arena-sees"), score: $("#arena-score"), loom: $("#arena-loom"),
    auto: $("#arena-auto"), cones: $("#arena-cones"), random: $("#arena-random"),
    fov: $("#arena-fov"), fovOut: $("#arena-fov-value"), toast: $("#arena-toast"),
  };

  const cliff = { x: 10.6, y: 6.3, w: 4.6, h: 3.0 };
  const home = { x: 1.4, y: 8.5, r: 0.95 };
  const WALL_A = [176, 168, 150], WALL_B = [148, 156, 146];
  const PALETTE = [[214, 124, 92], [118, 188, 122], [128, 150, 222], [226, 190, 96], [188, 124, 200]];

  let obstacles, cheese, mouse, hawk, score, loom, loomPrev, loomAcc, darkFrac, hawkVisible, seesCheese, cliffAhead;
  let toastTimer = 0, hudTimer = 0, lastTs = 0, clock = 0, nextHawk = 12, wanderTimer = 0, flash = 0;
  const keys = Object.create(null);
  const rowD = new Float32Array(H);
  for (let y = 0; y < H; y += 1) {
    const dep = Math.max(0.02, (y + 0.5 - H / 2) / PPR);
    rowD[y] = CH / Math.tan(dep);
  }

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const wrapPi = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
  const inCliff = (x, y, pad) => x > cliff.x - pad && x < cliff.x + cliff.w + pad && y > cliff.y - pad && y < cliff.y + cliff.h + pad;
  const inHome = (x, y) => dist(x, y, home.x, home.y) < home.r * 0.8;

  function toast(msg) { el.toast.textContent = msg; toastTimer = 2.6; el.toast.classList.add("show"); }

  function freeSpot(r) {
    for (let i = 0; i < 60; i += 1) {
      const x = 1 + Math.random() * (AW - 2), y = 1 + Math.random() * (AH - 2);
      if (inCliff(x, y, r + 0.2) || dist(x, y, home.x, home.y) < home.r + r + 0.2) continue;
      if (obstacles.some((o) => dist(x, y, o.x, o.y) < o.r + r + 0.4)) continue;
      if (mouse && dist(x, y, mouse.x, mouse.y) < r + 0.8) continue;
      return { x, y };
    }
    return { x: 8, y: 5 };
  }

  function reset() {
    obstacles = [
      { x: 5.2, y: 3.2, r: 0.6, h: 1.4, c: PALETTE[0], kind: "pillar" },
      { x: 8.4, y: 6.6, r: 0.5, h: 1.0, c: PALETTE[1], kind: "pillar" },
      { x: 12.2, y: 2.6, r: 0.7, h: 1.6, c: PALETTE[2], kind: "pillar" },
    ];
    cheese = { x: 13, y: 4.6, r: 0.22, h: 0.28, c: [236, 216, 84], kind: "cheese" };
    mouse = { x: home.x + 0.3, y: home.y - 1.5, a: -0.7, speed: 0, state: "explore", timer: 0, target: null, trail: [] };
    hawk = { x: 4, y: 1.8, z: 8, px: 4, py: 1.8, mode: "idle", t: 0, x0: 0, y0: 0, z0: 8, hit: false };
    score = { escaped: 0, caught: 0, cheese: 0 };
    loom = 0; loomPrev = 0; loomAcc = 0; darkFrac = 0; hawkVisible = false; seesCheese = false; cliffAhead = false;
    nextHawk = clock + 12;
  }

  /* ---------- ray casting ---------- */
  const hit = { d: 0, c: WALL_A, h: 1.3, shade: 1, kind: "wall" };
  let solids = [];
  function castRay(ox, oy, dx, dy) {
    const tx = dx > 1e-6 ? (AW - ox) / dx : dx < -1e-6 ? -ox / dx : Infinity;
    const ty = dy > 1e-6 ? (AH - oy) / dy : dy < -1e-6 ? -oy / dy : Infinity;
    if (tx < ty) { hit.d = tx; hit.c = WALL_A; hit.shade = 0.9 + 0.14 * (Math.floor((oy + dy * tx) * 2) & 1); }
    else { hit.d = ty; hit.c = WALL_B; hit.shade = 0.9 + 0.14 * (Math.floor((ox + dx * ty) * 2) & 1); }
    hit.h = 1.3; hit.kind = "wall";
    for (let i = 0; i < solids.length; i += 1) {
      const o = solids[i];
      const fx = ox - o.x, fy = oy - o.y;
      const b = fx * dx + fy * dy, cc = fx * fx + fy * fy - o.r * o.r, disc = b * b - cc;
      if (disc > 0) {
        const t = -b - Math.sqrt(disc);
        if (t > 0.02 && t < hit.d) {
          hit.d = t; hit.c = o.c; hit.h = o.h; hit.kind = o.kind;
          const nx = (ox + dx * t - o.x) / o.r, ny = (oy + dy * t - o.y) / o.r;
          hit.shade = 0.55 + 0.45 * Math.max(0, -(nx * dx + ny * dy));
        }
      }
    }
    return hit;
  }

  /* ---------- first-person render ---------- */
  function fovRad() { return Number(el.fov.value) * Math.PI / 180; }

  function render() {
    const m = mouse, fov = fovRad(), data = img.data;
    solids = obstacles.concat([cheese]);
    const hx = m.x + Math.cos(m.a) * 0.18, hy = m.y + Math.sin(m.a) * 0.18;
    for (let col = 0; col < W; col += 1) {
      const ang = m.a + (col / (W - 1) - 0.5) * fov;
      const dx = Math.cos(ang), dy = Math.sin(ang);
      const r = castRay(hx, hy, dx, dy);
      const d = r.d;
      const top = H / 2 - Math.atan2(r.h - CH, d) * PPR;
      const bot = H / 2 + Math.atan2(CH, d) * PPR;
      const fog = Math.min(0.5, d / 28);
      const cr = r.c[0] * r.shade, cg = r.c[1] * r.shade, cb = r.c[2] * r.shade;
      for (let y = 0; y < H; y += 1) {
        let R, G, B;
        if (y < top) {                                   // sky: bright, blue/UV-rich, strongest overhead
          const e = clamp(((H / 2 - y) / PPR) / 0.9, 0, 1);
          R = 205 - 95 * e; G = 220 - 70 * e; B = 238 + 17 * e;
        } else if (y < bot) {                            // wall / object
          R = cr * (1 - fog) + 180 * fog; G = cg * (1 - fog) + 186 * fog; B = cb * (1 - fog) + 200 * fog;
        } else {                                         // floor
          const fd = rowD[y], fx = hx + dx * fd, fy = hy + dy * fd;
          if (inCliff(fx, fy, 0)) {
            const edge = Math.min(fx - cliff.x, cliff.x + cliff.w - fx, fy - cliff.y, cliff.y + cliff.h - fy);
            if (edge < 0.1) { R = 235; G = 238; B = 245; } else { R = 8; G = 10; B = 20; }
          } else if (dist(fx, fy, home.x, home.y) < home.r) {
            R = 98; G = 84; B = 76;
          } else {
            const chk = (Math.floor(fx) + Math.floor(fy)) & 1;
            const f2 = Math.min(0.5, fd / 28);
            R = (chk ? 138 : 116) * (1 - f2) + 175 * f2; G = (chk ? 128 : 108) * (1 - f2) + 180 * f2; B = (chk ? 104 : 88) * (1 - f2) + 195 * f2;
          }
        }
        const i = (y * W + col) * 4;
        data[i] = R; data[i + 1] = G; data[i + 2] = B; data[i + 3] = 255;
      }
    }
    vctx.putImageData(img, 0, 0);
    drawHawkInView(hx, hy, fov);
  }

  function hawkProjection(hx, hy, fov) {
    const dx = hawk.x - hx, dy = hawk.y - hy, ground = Math.hypot(dx, dy);
    const rel = wrapPi(Math.atan2(dy, dx) - mouse.a);
    if (Math.abs(rel) > fov / 2) return null;
    const d3 = Math.hypot(ground, hawk.z - CH);
    const ang = Math.atan(0.5 / Math.max(0.2, d3));
    return {
      x: (rel / fov + 0.5) * (W - 1),
      y: H / 2 - Math.atan2(hawk.z - CH, ground) * PPR,
      rx: Math.max(0.5, ang * (W - 1) / fov), ry: Math.max(0.5, ang * PPR),
    };
  }

  function drawHawkInView(hx, hy, fov) {
    const p = hawkProjection(hx, hy, fov);
    hawkVisible = !!p;
    if (!p) return;
    vctx.fillStyle = "rgb(10,10,16)";
    vctx.beginPath(); vctx.ellipse(p.x, p.y, p.rx * 1.2, p.ry * 0.8, 0, 0, 7); vctx.fill();
    vctx.beginPath(); vctx.ellipse(p.x, p.y, p.rx * 3.0, p.ry * 0.38, 0, 0, 7); vctx.fill();
  }

  /* looming detector — works on the mouse's own retina image (upper visual field) */
  function detectLoom(dt) {
    loomAcc += dt;
    if (loomAcc < 0.1) return;
    const half = vctx.getImageData(0, 0, W, H >> 1).data;
    let dark = 0;
    for (let i = 0; i < half.length; i += 4) {
      if (0.2126 * half[i] + 0.7152 * half[i + 1] + 0.0722 * half[i + 2] < 62) dark += 1;
    }
    const f = dark / (W * (H >> 1));
    const ratio = loomPrev > 0.0008 ? f / loomPrev : (f > 0.003 ? 3 : 1);
    const target = f > 0.0025 ? clamp((ratio - 1) * 3, 0, 1) : 0;
    loom = Math.max(target, loom * 0.6);
    loomPrev = f; darkFrac = f; loomAcc = 0;
  }

  /* ---------- hawk ---------- */
  function startDive() {
    if (hawk.mode !== "idle" || mouse.state === "caught") return;
    hawk.mode = "dive"; hawk.t = 0; hawk.x0 = hawk.x; hawk.y0 = hawk.y; hawk.z0 = hawk.z; hawk.hit = false;
    toast("Hawk diving!");
  }

  function updateHawk(dt) {
    if (hawk.mode === "dive") {
      hawk.t += dt;
      const p = Math.min(1, hawk.t / 2.6), e = p * p;
      hawk.x = hawk.x0 + (mouse.x - hawk.x0) * e;
      hawk.y = hawk.y0 + (mouse.y - hawk.y0) * e;
      hawk.z = hawk.z0 + (0.2 - hawk.z0) * e;
      if (p > 0.55 && inHome(mouse.x, mouse.y)) {
        hawk.mode = "retreat"; hawk.t = 0; hawk.x0 = hawk.x; hawk.y0 = hawk.y; hawk.z0 = hawk.z; score.escaped += 1;
        toast("Hawk missed — mouse is in its burrow");
      } else if (p > 0.82 && hawk.z < 0.9 && dist(hawk.x, hawk.y, mouse.x, mouse.y) < 0.6 && mouse.state !== "caught") {
        score.caught += 1; mouse.state = "caught"; mouse.timer = 1.6; mouse.speed = 0; flash = 1;
        toast("Caught! Check the blind spot behind the head");
        hawk.mode = "retreat"; hawk.t = 0; hawk.x0 = hawk.x; hawk.y0 = hawk.y; hawk.z0 = hawk.z;
      } else if (p >= 1) {
        hawk.mode = "retreat"; hawk.t = 0; hawk.x0 = hawk.x; hawk.y0 = hawk.y; hawk.z0 = hawk.z; score.escaped += 1;
        toast("Escaped!");
      }
    } else if (hawk.mode === "retreat") {
      hawk.t += dt;
      const q = Math.min(1, hawk.t / 2.2);
      hawk.z = hawk.z0 + (8 - hawk.z0) * q;
      hawk.x = hawk.x0 + (hawk.px - hawk.x0) * q;
      hawk.y = hawk.y0 + (hawk.py - hawk.y0) * q;
      if (q >= 1) hawk.mode = "idle";
    } else if (el.random.checked && clock > nextHawk && mouse.state !== "caught") {
      startDive(); nextHawk = clock + 9 + Math.random() * 9;
    }
  }

  /* ---------- mouse behaviour ---------- */
  function tryMove(nx, ny) {
    const m = mouse;
    nx = clamp(nx, 0.3, AW - 0.3); ny = clamp(ny, 0.3, AH - 0.3);
    for (const o of obstacles) {
      const d = dist(nx, ny, o.x, o.y), min = o.r + MOUSE_R;
      if (d < min && d > 1e-4) { nx = o.x + (nx - o.x) / d * min; ny = o.y + (ny - o.y) / d * min; }
    }
    if (inCliff(nx, ny, MOUSE_R)) {
      if (!inCliff(nx, m.y, MOUSE_R)) ny = m.y;
      else if (!inCliff(m.x, ny, MOUSE_R)) nx = m.x;
      else { nx = m.x; ny = m.y; }
      if (!m.cliffToast || clock - m.cliffToast > 3) { m.cliffToast = clock; toast("Visual cliff — mouse refuses to step off"); }
    }
    m.x = nx; m.y = ny;
  }

  function steer(tx, ty, spd, dt) {
    const m = mouse;
    let vx = tx - m.x, vy = ty - m.y;
    const dTarget = Math.hypot(vx, vy);
    if (dTarget < 0.32) { m.speed = 0; return true; }
    vx /= dTarget; vy /= dTarget;
    for (const o of obstacles) {
      const d = dist(m.x, m.y, o.x, o.y), range = o.r + 0.75;
      if (d < range && d > 1e-4) { const w = (range - d) * 1.6; vx += (m.x - o.x) / d * w; vy += (m.y - o.y) / d * w; }
    }
    const cx = clamp(m.x, cliff.x, cliff.x + cliff.w), cy = clamp(m.y, cliff.y, cliff.y + cliff.h);
    const dc = dist(m.x, m.y, cx, cy);
    if (dc < 1.0) {
      const w = (1.0 - dc) * 2.2;
      if (dc > 1e-4) { vx += (m.x - cx) / dc * w; vy += (m.y - cy) / dc * w; }
    }
    const des = Math.atan2(vy, vx), da = wrapPi(des - m.a);
    m.a += clamp(da, -7 * dt, 7 * dt);
    m.speed = spd * Math.max(0.12, 1 - Math.abs(da) / 1.4);
    tryMove(m.x + Math.cos(m.a) * m.speed * dt, m.y + Math.sin(m.a) * m.speed * dt);
    return false;
  }

  function cheeseVisible() {
    const m = mouse, fov = fovRad();
    const dx = cheese.x - m.x, dy = cheese.y - m.y, d = Math.hypot(dx, dy);
    if (d > 7) return false;
    const rel = wrapPi(Math.atan2(dy, dx) - m.a);
    if (Math.abs(rel) > fov / 2) return false;
    solids = obstacles.concat([cheese]);
    const r = castRay(m.x, m.y, dx / d, dy / d);
    return r.kind === "cheese";
  }

  function pickWander() {
    for (let i = 0; i < 30; i += 1) {
      const x = 1 + Math.random() * (AW - 2), y = 1 + Math.random() * (AH - 2);
      if (inCliff(x, y, 0.9) || obstacles.some((o) => dist(x, y, o.x, o.y) < o.r + 0.6)) continue;
      mouse.target = { x, y }; wanderTimer = 6; return;
    }
  }

  function respawnMouse() {
    mouse.x = home.x; mouse.y = home.y; mouse.a = -0.7; mouse.target = null; mouse.state = "hide"; mouse.timer = 1.5; mouse.trail.length = 0;
  }

  function updateMouse(dt) {
    const m = mouse, auto = el.auto.checked;
    if (m.state === "caught") { m.timer -= dt; if (m.timer <= 0) respawnMouse(); return; }
    const fwd = (keys.w || keys.arrowup ? 1 : 0) - (keys.s || keys.arrowdown ? 1 : 0);
    const turn = (keys.d || keys.arrowright ? 1 : 0) - (keys.a || keys.arrowleft ? 1 : 0);
    if (fwd || turn) {
      m.target = null; m.state = "manual";
      m.a += turn * 3.2 * dt;
      m.speed = fwd * (fwd > 0 ? 2.4 : 1.1);
      tryMove(m.x + Math.cos(m.a) * m.speed * dt, m.y + Math.sin(m.a) * m.speed * dt);
    } else if (!auto) {
      if (m.target) { if (steer(m.target.x, m.target.y, 2.0, dt)) m.target = null; m.state = "goto"; }
      else { m.state = "manual"; m.speed = 0; }
    } else {
      if (m.state === "manual") m.state = "explore";
      const threat = loom > 0.55 && !inHome(m.x, m.y);
      if (threat && (m.state === "explore" || m.state === "goto")) { m.state = "freeze"; m.timer = 0.35; m.speed = 0; m.target = null; }
      if (m.state === "freeze") { m.timer -= dt; m.speed = 0; if (m.timer <= 0) { m.state = "flee"; m.target = { x: home.x, y: home.y }; } }
      else if (m.state === "flee") {
        steer(home.x, home.y, 3.8, dt);
        if (dist(m.x, m.y, home.x, home.y) < home.r * 0.55) { m.state = "hide"; m.timer = 2.2; m.target = null; m.speed = 0; }
      } else if (m.state === "hide") {
        m.speed = 0; m.timer -= dt;
        if (m.timer <= 0 && hawk.mode === "idle") m.state = "explore";
      } else if (m.state === "goto") {
        if (!m.target || steer(m.target.x, m.target.y, 2.0, dt)) { m.state = "explore"; m.target = null; }
      } else {
        m.state = "explore";
        if (seesCheese) steer(cheese.x, cheese.y, 1.8, dt);
        else {
          wanderTimer -= dt;
          if (!m.target || wanderTimer <= 0) pickWander();
          if (m.target && steer(m.target.x, m.target.y, 1.3, dt)) m.target = null;
        }
      }
    }
    if (dist(m.x, m.y, cheese.x, cheese.y) < 0.45) {
      score.cheese += 1; const s = freeSpot(0.3); cheese.x = s.x; cheese.y = s.y; toast("Nom — cheese eaten");
    }
    m.trail.push([m.x, m.y]); if (m.trail.length > 90) m.trail.shift();
  }

  function senses() {
    const m = mouse;
    seesCheese = cheeseVisible();
    const ax = m.x + Math.cos(m.a) * 1.1, ay = m.y + Math.sin(m.a) * 1.1;
    cliffAhead = inCliff(ax, ay, 0.15) || inCliff(m.x + Math.cos(m.a) * 0.6, m.y + Math.sin(m.a) * 0.6, 0.15);
  }

  /* ---------- top-down map ---------- */
  const P = (v) => v * PX;
  const STATE_TEXT = {
    explore: "Exploring", freeze: "Freeze — looming detected", flee: "Fleeing to burrow", hide: "Hiding in burrow",
    goto: "Heading to your point", manual: "Manual control", caught: "Caught by hawk",
  };

  function drawMouseBody(c, m) {
    c.save(); c.translate(P(m.x), P(m.y)); c.rotate(m.a);
    c.strokeStyle = "#d9a9a4"; c.lineWidth = 2; c.beginPath(); c.moveTo(-P(0.28), 0);
    c.bezierCurveTo(-P(0.55), P(0.18 * Math.sin(clock * 5 * Math.min(1, m.speed))), -P(0.7), -P(0.15), -P(0.95), P(0.05)); c.stroke();
    c.fillStyle = "#9a9a96"; c.beginPath(); c.ellipse(0, 0, P(0.3), P(0.17), 0, 0, 7); c.fill();
    c.beginPath(); c.ellipse(P(0.26), 0, P(0.14), P(0.1), 0, 0, 7); c.fill();
    c.fillStyle = "#e3b9b4";
    c.beginPath(); c.arc(P(0.2), -P(0.12), P(0.07), 0, 7); c.fill();
    c.beginPath(); c.arc(P(0.2), P(0.12), P(0.07), 0, 7); c.fill();
    c.beginPath(); c.arc(P(0.4), 0, P(0.03), 0, 7); c.fill();
    c.fillStyle = "#111";
    c.beginPath(); c.arc(P(0.28), -P(0.07), 2, 0, 7); c.fill();
    c.beginPath(); c.arc(P(0.28), P(0.07), 2, 0, 7); c.fill();
    c.restore();
  }

  function drawMap() {
    const c = mctx, m = mouse, fov = fovRad();
    c.clearRect(0, 0, map.width, map.height);
    for (let gx = 0; gx < AW; gx += 1) for (let gy = 0; gy < AH; gy += 1) {
      c.fillStyle = (gx + gy) & 1 ? "#171a3a" : "#12142e"; c.fillRect(P(gx), P(gy), PX, PX);
    }
    // cliff
    c.fillStyle = "#06080d"; c.fillRect(P(cliff.x), P(cliff.y), P(cliff.w), P(cliff.h));
    c.strokeStyle = "rgba(220,226,240,.35)"; c.lineWidth = 1;
    for (let i = -cliff.h; i < cliff.w; i += 0.4) {
      c.beginPath(); c.moveTo(P(cliff.x + Math.max(0, i)), P(cliff.y + Math.max(0, -i)));
      c.lineTo(P(cliff.x + Math.min(cliff.w, i + cliff.h)), P(cliff.y + Math.min(cliff.h, cliff.h - Math.max(0, cliff.w - i)))); c.stroke();
    }
    c.strokeStyle = "#e8ecf5"; c.setLineDash([6, 4]); c.strokeRect(P(cliff.x), P(cliff.y), P(cliff.w), P(cliff.h)); c.setLineDash([]);
    c.fillStyle = "#e8ecf5"; c.font = "10px monospace"; c.fillText("VISUAL CLIFF", P(cliff.x) + 8, P(cliff.y) + 16);
    // burrow
    c.fillStyle = "#3a2e29"; c.beginPath(); c.arc(P(home.x), P(home.y), P(home.r), 0, 7); c.fill();
    c.strokeStyle = "#8a6f5f"; c.stroke();
    c.fillStyle = "#c9b5a8"; c.fillText("BURROW", P(home.x) - 22, P(home.y) + 4);
    // vision cones
    if (el.cones.checked) {
      const hx = P(m.x + Math.cos(m.a) * 0.18), hy = P(m.y + Math.sin(m.a) * 0.18), R = P(4.2);
      c.fillStyle = "rgba(176,110,255,.24)"; c.beginPath(); c.moveTo(hx, hy); c.arc(hx, hy, R, m.a - fov / 2, m.a + BINOC / 2); c.closePath(); c.fill();
      c.fillStyle = "rgba(34,228,255,.2)"; c.beginPath(); c.moveTo(hx, hy); c.arc(hx, hy, R, m.a - BINOC / 2, m.a + fov / 2); c.closePath(); c.fill();
      c.strokeStyle = "rgba(237,242,235,.25)"; c.beginPath(); c.moveTo(hx, hy); c.arc(hx, hy, R, m.a + fov / 2, m.a - fov / 2 + 2 * Math.PI); c.closePath();
      c.setLineDash([2, 5]); c.stroke(); c.setLineDash([]);
      c.fillStyle = "rgba(237,242,235,.55)"; c.fillText("blind spot", hx - Math.cos(m.a) * P(1.3) - 24, hy - Math.sin(m.a) * P(1.3));
    }
    // trail
    c.strokeStyle = "rgba(34,228,255,.45)"; c.lineWidth = 2; c.beginPath();
    m.trail.forEach((p, i) => (i ? c.lineTo(P(p[0]), P(p[1])) : c.moveTo(P(p[0]), P(p[1])))); c.stroke(); c.lineWidth = 1;
    // target
    if (m.target && m.state !== "flee") {
      c.strokeStyle = "#ff3d9a"; c.lineWidth = 2; c.beginPath(); c.arc(P(m.target.x), P(m.target.y), 7 + 2 * Math.sin(clock * 6), 0, 7); c.stroke();
    }
    // obstacles + cheese
    for (const o of obstacles) { c.fillStyle = `rgb(${o.c})`; c.beginPath(); c.arc(P(o.x), P(o.y), P(o.r), 0, 7); c.fill(); }
    c.fillStyle = `rgb(${cheese.c})`; c.beginPath(); c.arc(P(cheese.x), P(cheese.y), P(cheese.r), 0, 7); c.fill();
    c.fillStyle = "#101412"; c.font = "bold 9px monospace"; c.fillText("C", P(cheese.x) - 3, P(cheese.y) + 3);
    // mouse
    drawMouseBody(c, m);
    c.fillStyle = "#edf2eb"; c.font = "10px monospace"; c.fillText(STATE_TEXT[m.state] || m.state, P(m.x) - 28, P(m.y) - 22);
    // hawk shadow + hawk
    const sh = clamp(1 - hawk.z / 9, 0.12, 0.7);
    c.fillStyle = `rgba(0,0,0,${sh})`; c.beginPath(); c.ellipse(P(hawk.x), P(hawk.y), P(0.35 + (1 - sh) * 0.5), P(0.25 + (1 - sh) * 0.3), 0, 0, 7); c.fill();
    const hz = 1 + clamp(hawk.z, 0, 8) * 0.04;
    c.fillStyle = "#f2f4f0"; c.strokeStyle = "#101412"; c.lineWidth = 2;
    c.beginPath(); c.moveTo(P(hawk.x) - 14 * hz, P(hawk.y) - 12 * hz - hawk.z * 2.5); c.lineTo(P(hawk.x), P(hawk.y) - 3 - hawk.z * 2.5);
    c.lineTo(P(hawk.x) + 14 * hz, P(hawk.y) - 12 * hz - hawk.z * 2.5); c.lineTo(P(hawk.x), P(hawk.y) + 6 - hawk.z * 2.5); c.closePath(); c.fill(); c.stroke(); c.lineWidth = 1;
    c.fillStyle = "#edf2eb"; c.font = "9px monospace"; c.fillText(`HAWK z=${hawk.z.toFixed(1)}`, P(hawk.x) + 14, P(hawk.y) - hawk.z * 2.5 - 14);
    if (flash > 0) { c.fillStyle = `rgba(255,120,100,${flash * 0.35})`; c.fillRect(0, 0, map.width, map.height); }
  }

  function updateHud(dt) {
    hudTimer += dt;
    if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) el.toast.classList.remove("show"); }
    if (hudTimer < 0.1) return;
    hudTimer = 0;
    const seen = [];
    if (hawkVisible) seen.push("hawk");
    if (seesCheese) seen.push("cheese");
    if (cliffAhead) seen.push("cliff edge");
    el.state.textContent = STATE_TEXT[mouse.state] || mouse.state;
    el.sees.textContent = seen.length ? seen.join(", ") : (hawk.mode !== "idle" ? "hawk is in the blind spot!" : "nothing notable");
    el.loom.textContent = `${Math.round(loom * 100)}%  (sky-dark ${(darkFrac * 100).toFixed(1)}%)`;
    el.score.textContent = `escaped ${score.escaped} · caught ${score.caught} · cheese ${score.cheese}`;
    el.fovOut.value = `${el.fov.value}°`;
  }

  /* ---------- frame step (called by app.js each rAF) ---------- */
  function step(ts) {
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
    lastTs = ts; clock += dt; flash = Math.max(0, flash - dt * 1.5);
    updateHawk(dt);
    updateMouse(dt);
    senses();
    render();
    detectLoom(dt);
    drawMap();
    rctx.imageSmoothingEnabled = false;
    rctx.drawImage(view, 0, 0, raw.width, raw.height);
    updateHud(dt);
  }

  /* ---------- interaction ---------- */
  function worldPoint(e) {
    const r = map.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * AW, y: (e.clientY - r.top) / r.height * AH };
  }
  let dragging = null;
  map.addEventListener("pointerdown", (e) => {
    const p = worldPoint(e);
    map.setPointerCapture(e.pointerId);
    if (hawk.mode === "idle" && dist(p.x, p.y, hawk.x, hawk.y - hawk.z * 0.06) < 0.75) dragging = { kind: "hawk" };
    else if (dist(p.x, p.y, mouse.x, mouse.y) < 0.45) dragging = { kind: "mouse" };
    else if (dist(p.x, p.y, cheese.x, cheese.y) < 0.45) dragging = { kind: "cheese" };
    else {
      const o = obstacles.find((q) => dist(p.x, p.y, q.x, q.y) < q.r + 0.1);
      if (o) dragging = { kind: "obstacle", o };
      else if (!inCliff(p.x, p.y, 0.2)) { mouse.target = { x: p.x, y: p.y }; if (mouse.state === "explore" || mouse.state === "manual") mouse.state = "goto"; }
      else toast("The mouse won't go there — visual cliff");
    }
  });
  map.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const p = { x: clamp(worldPoint(e).x, 0.4, AW - 0.4), y: clamp(worldPoint(e).y, 0.4, AH - 0.4) };
    if (dragging.kind === "hawk") { hawk.x = hawk.px = p.x; hawk.y = hawk.py = p.y; }
    else if (dragging.kind === "mouse") { if (!inCliff(p.x, p.y, MOUSE_R)) { mouse.x = p.x; mouse.y = p.y; mouse.target = null; } }
    else if (dragging.kind === "cheese") { cheese.x = p.x; cheese.y = p.y; }
    else if (dragging.kind === "obstacle") { dragging.o.x = p.x; dragging.o.y = p.y; }
  });
  const endDrag = () => { dragging = null; };
  map.addEventListener("pointerup", endDrag);
  map.addEventListener("pointercancel", endDrag);
  map.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const p = worldPoint(e), i = obstacles.findIndex((q) => dist(p.x, p.y, q.x, q.y) < q.r + 0.15);
    if (i >= 0) { obstacles.splice(i, 1); toast("Obstacle removed"); }
  });
  map.addEventListener("dblclick", (e) => {
    const p = worldPoint(e);
    if (hawk.mode === "idle") { hawk.x = hawk.px = p.x; hawk.y = hawk.py = p.y; startDive(); }
  });

  // drag on the mouse-eye view to turn the dummy mouse's head
  let turning = false;
  eyeCanvas.addEventListener("pointerdown", (e) => { if (!mouse) return; turning = true; eyeCanvas.setPointerCapture(e.pointerId); eyeCanvas.style.cursor = "grabbing"; });
  eyeCanvas.addEventListener("pointermove", (e) => { if (turning && window.MouseArena.active) mouse.a += e.movementX * 0.008; });
  const stopTurn = () => { turning = false; eyeCanvas.style.cursor = ""; };
  eyeCanvas.addEventListener("pointerup", stopTurn);
  eyeCanvas.addEventListener("pointercancel", stopTurn);

  window.addEventListener("keydown", (e) => {
    if (e.target && e.target.tagName === "INPUT" && e.target.type !== "checkbox") return;
    const k = e.key.toLowerCase();
    if (k === " " || k === "spacebar") { e.preventDefault(); startDive(); return; }
    if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) { keys[k] = true; if (k.startsWith("arrow")) e.preventDefault(); }
  });
  window.addEventListener("keyup", (e) => { keys[e.key.toLowerCase()] = false; });
  window.addEventListener("blur", () => { for (const k in keys) keys[k] = false; });

  $("#arena-dive").addEventListener("click", startDive);
  $("#arena-reset").addEventListener("click", () => { reset(); toast("Arena reset"); });
  $("#arena-add").addEventListener("click", () => {
    const s = freeSpot(0.7);
    obstacles.push({ x: s.x, y: s.y, r: 0.4 + Math.random() * 0.3, h: 0.8 + Math.random() * 0.9, c: PALETTE[Math.floor(Math.random() * PALETTE.length)], kind: "pillar" });
  });
  $("#arena-remove").addEventListener("click", () => { obstacles.pop(); });
  $("#arena-cheese").addEventListener("click", () => { const s = freeSpot(0.3); cheese.x = s.x; cheese.y = s.y; });
  el.auto.addEventListener("change", () => { mouse.target = null; mouse.state = el.auto.checked ? "explore" : "manual"; });

  reset();
  function scenario(name) {
    const m = mouse;
    const at = (d) => ({ x: clamp(m.x + Math.cos(m.a) * d, 1, AW - 1), y: clamp(m.y + Math.sin(m.a) * d, 1, AH - 1) });
    if (m.state === "caught") return;
    if (name === "behind" || name === "front") {
      const p = at(name === "behind" ? -5 : 5);
      if (hawk.mode !== "idle") { hawk.mode = "idle"; hawk.z = 8; }
      hawk.x = hawk.px = p.x; hawk.y = hawk.py = p.y; hawk.z = 8;
      startDive();
      toast(name === "behind" ? "Attack from the blind spot…" : "Attack from the front…");
    } else if (name === "cliff") {
      reset(); m.x = 9.4; m.y = 7.6; m.a = 0; el.auto.checked = true;
      m.state = "goto"; m.target = { x: 14, y: 7.6 }; toast("Sending the mouse across the visual cliff…");
    } else if (name === "cheese") {
      m.x = home.x + 0.3; m.y = home.y - 1.2; m.a = Math.PI / 2; el.auto.checked = true; m.state = "explore"; m.target = null;
      const s = freeSpot(0.3); cheese.x = s.x; cheese.y = s.y; toast("Cheese hunt: it must turn and spot it");
    } else if (name === "storm") {
      el.auto.checked = true; el.random.checked = true; nextHawk = clock + 0.5; toast("Hawk storm: random attacks on");
    } else if (name === "calm") {
      el.random.checked = false; toast("Hawk storm off");
    }
  }

  window.MouseArena = { canvas: view, step, active: false, scenario };
})();
