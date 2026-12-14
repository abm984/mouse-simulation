"use strict";

const mouseCanvas = document.querySelector("#mouse-canvas");
const mouseContext = mouseCanvas.getContext("2d", { willReadFrequently: true });
const gaborCanvas = document.querySelector("#gabor-canvas");
const gaborContext = gaborCanvas.getContext("2d", { willReadFrequently: true });
const video = document.querySelector("#video-source");
const mediaInput = document.querySelector("#media-input");
const statusMessage = document.querySelector("#status");
const mouseEmpty = document.querySelector("#empty-state");
const gaborEmpty = document.querySelector("#gabor-empty");
const webcamButton = document.querySelector("#webcam-button");
const stopButton = document.querySelector("#stop-button");
const acuityInput = document.querySelector("#acuity");
const uvInput = document.querySelector("#uv-weight");
const angleInput = document.querySelector("#gabor-angle");
const showFovInput = document.querySelector("#show-fov");
const loomMeter = document.querySelector("#loom-meter");
const loomStatus = document.querySelector("#loom-status");

const sourceCanvas = document.createElement("canvas");
const sourceContext = sourceCanvas.getContext("2d", { willReadFrequently: true });
const stillCanvas = document.createElement("canvas");
const stillContext = stillCanvas.getContext("2d");
const acuitySourceCanvas = document.createElement("canvas");
const acuitySourceContext = acuitySourceCanvas.getContext("2d", { willReadFrequently: true });
const acuityCanvas = document.createElement("canvas");
const acuityContext = acuityCanvas.getContext("2d", { willReadFrequently: true });
const mappedCanvas = document.createElement("canvas");
const mappedContext = mappedCanvas.getContext("2d", { willReadFrequently: true });
const frameWidth = 160;
const frameHeight = 100;
let animationFrame = 0;
let activeStream = null;
let activeObjectUrl = null;
let previousDarkFraction = null;
let lastLoomSample = 0;
let currentMediaIsVideo = false;
let lastGaborUpdate = 0;
let arenaMode = false;
const arenaButton = document.querySelector("#arena-button");

function startArena() {
  if (!window.MouseArena) return;
  clearMedia();
  arenaMode = true;
  window.MouseArena.active = true;
  mouseCanvas.style.cursor = "grab";
  setMediaReady("Dummy mouse is live. Drag this view to turn its head; WASD drives.", true);
}

sourceCanvas.width = frameWidth;
sourceCanvas.height = frameHeight;

function setStatus(message) {
  statusMessage.textContent = message;
}

function setMediaReady(message, isVideo) {
  cancelAnimationFrame(animationFrame);
  currentMediaIsVideo = isVideo;
  mouseEmpty.classList.add("hidden");
  gaborEmpty.classList.add("hidden");
  previousDarkFraction = null;
  lastLoomSample = 0;
  setStatus(message);
  animationFrame = requestAnimationFrame(renderFrame);
}

function stopCamera() {
  if (activeStream) {
    for (const track of activeStream.getTracks()) track.stop();
    activeStream = null;
  }
  video.pause();
  video.srcObject = null;
  stopButton.disabled = true;
  webcamButton.disabled = false;
}

function clearMedia() {
  cancelAnimationFrame(animationFrame);
  arenaMode = false;
  if (window.MouseArena) window.MouseArena.active = false;
  mouseCanvas.style.cursor = "";
  stopCamera();
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
}

mediaInput.addEventListener("change", () => {
  const file = mediaInput.files && mediaInput.files[0];
  if (!file) return;
  clearMedia();
  activeObjectUrl = URL.createObjectURL(file);
  if (file.type.startsWith("video/")) {
    video.src = activeObjectUrl;
    video.loop = true;
    video.onloadeddata = () => setMediaReady(`Playing ${file.name}`, true);
    video.onerror = () => setStatus("Could not decode this video. Try MP4 or WebM.");
    video.play().catch(() => setStatus("The video could not start. Try selecting it again."));
  } else if (file.type.startsWith("image/")) {
    const image = new Image();
    image.onload = () => {
      video.pause();
      video.srcObject = null;
      stillCanvas.width = image.naturalWidth;
      stillCanvas.height = image.naturalHeight;
      stillContext.drawImage(image, 0, 0);
      setMediaReady(`Loaded ${file.name}`, false);
    };
    image.onerror = () => setStatus("Could not decode this image. Try JPEG, PNG, or WebP.");
    image.src = activeObjectUrl;
  } else {
    setStatus("Unsupported file. Choose an image or video.");
  }
});

webcamButton.addEventListener("click", async () => {
  clearMedia();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setStatus("Webcam requires HTTPS or localhost and a supported browser.");
    return;
  }
  webcamButton.disabled = true;
  setStatus("Waiting for webcam permission…");
  try {
    activeStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    video.srcObject = activeStream;
    await video.play();
    stopButton.disabled = false;
    setMediaReady("Webcam is live. Camera frames stay on this device.", true);
  } catch (error) {
    stopCamera();
    const message = error && error.name === "NotAllowedError"
      ? "Webcam permission was denied. Allow camera access and try again."
      : `Could not start webcam${error && error.message ? `: ${error.message}` : "."}`;
    setStatus(message);
  }
});

stopButton.addEventListener("click", () => {
  clearMedia();
  if (window.MouseArena) {
    startArena();
    setStatus("Webcam stopped. Back in the dummy-mouse arena.");
    return;
  }
  mouseEmpty.classList.remove("hidden");
  gaborEmpty.classList.remove("hidden");
  loomMeter.style.width = "0";
  loomStatus.textContent = "Waiting for motion";
  setStatus("Webcam stopped. Load another stimulus to continue.");
});
arenaButton.addEventListener("click", startArena);

acuityInput.addEventListener("input", () => {
  document.querySelector("#acuity-value").value = Number(acuityInput.value).toFixed(2).replace(/0$/, "");
  redrawStill();
});
uvInput.addEventListener("input", () => {
  document.querySelector("#uv-value").value = `${uvInput.value}%`;
  redrawStill();
});
angleInput.addEventListener("input", () => {
  const angle = `${angleInput.value}°`;
  document.querySelector("#angle-value").value = angle;
  document.querySelector("#gabor-readout").textContent = `${angle} filter`;
  redrawStill();
});
showFovInput.addEventListener("input", redrawStill);

function redrawStill() {
  if (!currentMediaIsVideo && !activeStream && !mouseEmpty.classList.contains("hidden")) return;
  if (!currentMediaIsVideo && !activeStream) renderFrame(performance.now());
}

function currentSource() {
  if (arenaMode) return window.MouseArena.canvas;
  if (!currentMediaIsVideo && !activeStream) return stillCanvas;
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.videoWidth === 0) return null;
  return video;
}

function renderFrame(timestamp) {
  if (arenaMode) window.MouseArena.step(timestamp);
  const source = currentSource();
  if (!source) {
    animationFrame = requestAnimationFrame(renderFrame);
    return;
  }

  const sourceWidth = source.videoWidth || source.width;
  const sourceHeight = source.videoHeight || source.height;
  if (!sourceWidth || !sourceHeight) {
    animationFrame = requestAnimationFrame(renderFrame);
    return;
  }

  const aspect = sourceWidth / sourceHeight;
  sourceCanvas.width = Math.min(frameWidth, Math.max(1, Math.round(frameHeight * aspect)));
  sourceCanvas.height = Math.min(frameHeight, Math.max(1, Math.round(frameWidth / aspect)));
  sourceContext.drawImage(source, 0, 0, sourceCanvas.width, sourceCanvas.height);
  const frame = sourceContext.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);
  drawMouseView(frame);
  if (timestamp - lastGaborUpdate > 120 || !currentMediaIsVideo) {
    drawGaborView(frame);
    lastGaborUpdate = timestamp;
  }
  if (currentMediaIsVideo && timestamp - lastLoomSample > 300) {
    updateLooming(frame);
    lastLoomSample = timestamp;
  } else if (!currentMediaIsVideo) {
    loomMeter.style.width = "0";
    loomStatus.textContent = "Use a video or webcam to detect motion";
  }

  if (currentMediaIsVideo) animationFrame = requestAnimationFrame(renderFrame);
}

startArena();

function drawMouseView(frame) {
  const { width, height } = frame;
  acuitySourceCanvas.width = width;
  acuitySourceCanvas.height = height;
  acuitySourceContext.putImageData(frame, 0, 0);
  const acuityScale = Math.min(1, Math.max(0.15, Number(acuityInput.value) / 1.5));
  acuityCanvas.width = Math.max(8, Math.round(width * acuityScale));
  acuityCanvas.height = Math.max(8, Math.round(height * acuityScale));
  acuityContext.imageSmoothingEnabled = true;
  acuityContext.drawImage(acuitySourceCanvas, 0, 0, acuityCanvas.width, acuityCanvas.height);
  mappedCanvas.width = width;
  mappedCanvas.height = height;
  mappedContext.imageSmoothingEnabled = true;
  mappedContext.drawImage(acuityCanvas, 0, 0, width, height);
  const softened = mappedContext.getImageData(0, 0, width, height).data;
  const output = mouseContext.createImageData(width, height);
  const uvWeight = Number(uvInput.value) / 100;
  const skyGradientDepth = Math.max(1, Math.floor(height * 0.45));

  for (let y = 0; y < height; y += 1) {
    const skyBoost = y < skyGradientDepth ? (1 - y / skyGradientDepth) * 0.22 : 0;
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const r = softened[i] / 255;
      const g = softened[i + 1] / 255;
      const b = softened[i + 2] / 255;
      const green = Math.pow(Math.max(0, (0.72 * g + 0.28 * b) * 1.16), 0.82);
      const uvEstimate = Math.min(1, (0.70 * b + 0.30 * Math.max(0, g - r * 0.25)) * (1 + skyBoost));
      const uv = uvEstimate * uvWeight;
      const greenChannel = green * (1 - uvWeight * 0.2);
      const dst = (y * width + x) * 4;
      output.data[dst] = Math.round(Math.min(1, uv * 0.65) * 255);
      output.data[dst + 1] = Math.round(Math.min(1, greenChannel * 0.92) * 255);
      output.data[dst + 2] = Math.round(Math.min(1, uv * 0.92) * 255);
      output.data[dst + 3] = 255;
    }
  }
  mappedCanvas.width = width;
  mappedCanvas.height = height;
  mappedContext.putImageData(output, 0, 0);
  mouseContext.imageSmoothingEnabled = false;
  mouseContext.clearRect(0, 0, mouseCanvas.width, mouseCanvas.height);
  mouseContext.drawImage(mappedCanvas, 0, 0, mouseCanvas.width, mouseCanvas.height);
  if (window.MouseV1) window.MouseV1.update(output, performance.now());
  if (showFovInput.checked) drawFieldOverlay();
}

function drawFieldOverlay() {
  const context = mouseContext;
  context.save();
  context.strokeStyle = "rgba(237, 242, 235, .62)";
  context.fillStyle = "rgba(237, 242, 235, .72)";
  context.lineWidth = 1;
  context.setLineDash([5, 5]);
  const center = mouseCanvas.width / 2;
  const top = mouseCanvas.height * 0.16;
  context.beginPath();
  context.moveTo(center, top);
  context.lineTo(center, mouseCanvas.height * 0.86);
  context.stroke();
  context.setLineDash([]);
  context.font = "10px monospace";
  context.fillText("left eye", 12, 19);
  context.fillText("right eye", mouseCanvas.width - 74, 19);
  context.fillText("binocular overlap", center - 57, mouseCanvas.height - 12);
  context.restore();
}

function drawGaborView(frame) {
  const input = frame.data;
  const width = frame.width;
  const height = frame.height;
  const response = new Float32Array(width * height);
  const theta = (Number(angleInput.value) + 90) * Math.PI / 180;   // slider = preferred bar orientation
  const sigma = 3.2;
  const wavelength = 8;
  const radius = 8;
  const kernel = [];
  let kernelNorm = 0;

  for (let ky = -radius; ky <= radius; ky += 1) {
    for (let kx = -radius; kx <= radius; kx += 1) {
      const xr = kx * Math.cos(theta) + ky * Math.sin(theta);
      const yr = -kx * Math.sin(theta) + ky * Math.cos(theta);
      const envelope = Math.exp(-(xr * xr + yr * yr) / (2 * sigma * sigma));
      const weight = envelope * Math.cos((2 * Math.PI * xr) / wavelength);
      kernel.push([kx, ky, weight]);
      kernelNorm += Math.abs(weight);
    }
  }

  let maxResponse = 1e-5;
  for (let y = radius; y < height - radius; y += 1) {
    for (let x = radius; x < width - radius; x += 1) {
      let sum = 0;
      for (const [kx, ky, weight] of kernel) {
        const index = ((y + ky) * width + (x + kx)) * 4;
        const luminance = (0.2126 * input[index] + 0.7152 * input[index + 1] + 0.0722 * input[index + 2]) / 255;
        sum += luminance * weight;
      }
      const energy = Math.abs(sum) / kernelNorm;
      response[y * width + x] = energy;
      if (energy > maxResponse) maxResponse = energy;
    }
  }

  const output = gaborContext.createImageData(gaborCanvas.width, gaborCanvas.height);
  for (let y = 0; y < gaborCanvas.height; y += 1) {
    const sy = Math.floor(y * height / gaborCanvas.height);
    for (let x = 0; x < gaborCanvas.width; x += 1) {
      const sx = Math.floor(x * width / gaborCanvas.width);
      const value = Math.min(1, response[sy * width + sx] / maxResponse);
      const i = (y * gaborCanvas.width + x) * 4;
      output.data[i] = Math.round(20 + value * 164);
      output.data[i + 1] = Math.round(27 + value * 210);
      output.data[i + 2] = Math.round(24 + value * 112);
      output.data[i + 3] = 255;
    }
  }
  gaborContext.putImageData(output, 0, 0);
}

function updateLooming(frame) {
  const { data, width, height } = frame;
  let dark = 0;
  let considered = 0;
  const upperBoundary = Math.floor(height * 0.48);
  for (let y = 0; y < upperBoundary; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const index = (y * width + x) * 4;
      const luminance = (0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2]) / 255;
      if (luminance < 0.25) dark += 1;
      considered += 1;
    }
  }
  const fraction = dark / Math.max(1, considered);
  const growth = previousDarkFraction === null ? 0 : (fraction - previousDarkFraction) / Math.max(0.01, previousDarkFraction);
  previousDarkFraction = fraction;
  const level = Math.max(0, Math.min(100, Math.round(growth * 110)));
  loomMeter.style.width = `${level}%`;
  if (growth > 0.18 && fraction > 0.025) {
    loomMeter.style.background = "#ff9077";
    loomStatus.textContent = "Rapid dark-region growth overhead";
  } else {
    loomMeter.style.background = "var(--green)";
    loomStatus.textContent = level > 0 ? "Motion change detected" : "No strong looming cue";
  }
}
