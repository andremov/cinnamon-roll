const $ = (selector) => document.querySelector(selector);
const video = $(".demo video");
const stillness = matchMedia("(prefers-reduced-motion: reduce)");

// The video is 8 cycles of the pattern on the page, at 2 seconds a cycle
const CYCLE_SECONDS = 2;
const TURNS = 4;
// How long beats take to fade away at the inner end of the roll, in cycles
const FADE = 0.3;
const INK = "#17171a";
const ICING = "#fff8f0";
const CINNAMON = "#7a2e0c";
const ORANGE = "#ff5a1f";

// When each sound starts, as fractions of a cycle, and how long it lasts.
// Each voice has its own lane across the width of the icing.
const VOICES = [
  { lane: -0.3, length: 1 / 4, starts: [0, 1 / 4, 2 / 4, 3 / 4] }, // bd*4
  { lane: -0.1, length: 1 / 4, starts: [1 / 4, 3 / 4] }, // [~ cp]*2
  { lane: 0.1, length: 1 / 8, starts: [0, 3 / 8, 6 / 8] }, // the bass, (3,8)
  { lane: 0.3, length: 1 / 8, starts: [1 / 8, 4 / 8, 6 / 8] }, // the chords, (3,8,2)
];

const canvas = $(".roll");
const context = canvas.getContext("2d");

function sizeRoll() {
  const ratio = Math.min(devicePixelRatio, 2);
  canvas.width = canvas.clientWidth * ratio;
  canvas.height = canvas.clientHeight * ratio;
}

// Draws the pattern as a cinnamon roll. Every turn of the spiral is one cycle
// and the newest cycle is on the outside. The playhead stays at the left and
// the roll turns under it.
function drawRoll(position) {
  const size = canvas.width;
  const outer = size * 0.47;
  const pitch = outer / (TURNS + 0.35);
  const turn = position % 1;
  const at = (cycles, lane) => {
    // cycles: how far back along the spiral from the playhead
    const radius = outer - pitch * (cycles + 0.5) + lane * pitch;
    const angle = Math.PI - cycles * Math.PI * 2;
    return [size / 2 + radius * Math.cos(angle), size / 2 + radius * Math.sin(angle)];
  };
  const stroke = (from, to, lane, width, color) => {
    context.beginPath();
    const steps = Math.max(2, Math.ceil((to - from) * 90));
    for (let i = 0; i <= steps; i++) context.lineTo(...at(from + ((to - from) * i) / steps, lane));
    context.lineWidth = width;
    context.strokeStyle = color;
    context.stroke();
  };

  context.clearRect(0, 0, size, size);
  context.lineJoin = "round";
  stroke(0, TURNS - 0.5, 0, pitch * 0.86, ICING);
  // Only the inner end is rounded. The outer one is cut flat, at the playhead.
  context.beginPath();
  context.arc(...at(TURNS - 0.5, 0), pitch * 0.43, 0, Math.PI * 2);
  context.fillStyle = ICING;
  context.fill();

  for (const { lane, length, starts } of VOICES) {
    for (let cycle = 0; cycle <= TURNS; cycle++) {
      for (const start of starts) {
        // How long ago the sound started and ended, in cycles
        const began = turn - start + cycle;
        const ended = Math.max(0, began - length * 0.8);
        const left = TURNS - 0.55 - began;
        if (began <= 0 || left <= 0) continue;
        // Beats fade away just before the inner end of the roll
        const strength = Math.min(1, left / FADE);
        context.globalAlpha = strength;
        stroke(ended, began, lane, pitch * 0.13, CINNAMON);
        // They are orange while they sound, and cool down over half a cycle
        const heat = 1 - ended / 0.5;
        if (heat > 0) {
          context.globalAlpha = strength * heat;
          stroke(ended, began, lane, pitch * 0.13, ORANGE);
        }
      }
    }
  }
  context.globalAlpha = 1;

  // The playhead
  context.beginPath();
  context.moveTo(...at(0, -0.5));
  context.lineTo(...at(0, 0.5));
  context.lineWidth = Math.max(2, size * 0.005);
  context.strokeStyle = INK;
  context.stroke();
}

let frame = 0;
function follow() {
  drawRoll(video.currentTime / CYCLE_SECONDS);
  frame = video.paused ? 0 : requestAnimationFrame(follow);
}
const redraw = () => {
  if (!frame) follow();
};
addEventListener("resize", () => {
  sizeRoll();
  drawRoll(video.currentTime / CYCLE_SECONDS);
});
sizeRoll();
redraw();

const playButton = $("[data-play]");
const soundButton = $("[data-sound]");

function showState() {
  playButton.textContent = video.paused ? "Play" : "Pause";
  soundButton.textContent = video.muted ? "Turn sound on" : "Turn sound off";
  redraw();
}
for (const event of ["play", "pause", "volumechange", "seeked"]) video.addEventListener(event, showState);

const play = () => video.play().catch(showState);
playButton.addEventListener("click", () => (video.paused ? play() : video.pause()));
soundButton.addEventListener("click", () => {
  video.muted = !video.muted;
  if (!video.muted) {
    // Start the phrase from the top, so the sound comes in on a downbeat
    video.currentTime = 0;
    play();
  }
});

showState();

// Safari only plays a video from a server that can send parts of it, which
// Cloudflare's static hosting does not do. The file is small, so it is loaded
// whole and played from memory.
fetch(video.dataset.src)
  .then((response) => (response.ok ? response.blob() : Promise.reject(response.status)))
  .then((file) => URL.createObjectURL(file))
  .catch(() => video.dataset.src)
  .then((source) => {
    video.src = source;
    if (!stillness.matches || !video.muted) play();
  });

// Themes: four pictures of the same moment, split by slanted lines. Hovering
// over a split shows that picture in full until the mouse leaves. Tapping one
// shows it, and tapping again goes back.
const splits = $(".splits");
const themes = [...splits.children];
// How far the lines lean over the picture's height, as a part of its width
const LEAN = (Math.tan((22 * Math.PI) / 180) * 990) / 1920;
let shown = null;
let lastPointer = null;
let openedByFocus = false;

function showTheme(theme) {
  shown = theme;
  for (const other of themes) other.setAttribute("aria-pressed", String(other === theme));
}

// An open picture covers the others, so go by position and not by element
function themeAt({ clientX, clientY }) {
  const box = splits.getBoundingClientRect();
  const x = (clientX - box.left) / box.width + LEAN * ((clientY - box.top) / box.height - 0.5);
  return themes[Math.max(0, Math.min(themes.length - 1, Math.floor(x * themes.length)))];
}

splits.addEventListener("pointermove", (event) => {
  if (event.pointerType !== "mouse" || shown) return;
  showTheme(themeAt(event));
});
splits.addEventListener("pointerleave", (event) => {
  if (event.pointerType === "mouse") showTheme(null);
});
splits.addEventListener("pointerdown", (event) => {
  lastPointer = event.pointerType;
});
splits.addEventListener("click", (event) => {
  // A click from the keyboard has no position
  const fromKeyboard = event.detail === 0;
  const theme = fromKeyboard ? event.target.closest("button") : themeAt(event);
  // The mouse has already opened it by hovering, so a click leaves it open
  if (!fromKeyboard && lastPointer === "mouse") showTheme(shown ?? theme);
  else showTheme(shown ? null : theme);
});
splits.addEventListener("focusin", (event) => {
  openedByFocus = event.target.matches(":focus-visible");
  if (openedByFocus) showTheme(event.target);
});
splits.addEventListener("focusout", () => {
  if (openedByFocus) showTheme(null);
  openedByFocus = false;
});

// Copy the pattern
const copyButton = $("[data-copy]");
copyButton.addEventListener("click", async () => {
  const pattern = $("#pattern");
  try {
    await navigator.clipboard.writeText(pattern.textContent);
    copyButton.textContent = "Copied";
  } catch {
    // Without clipboard access, select it so Ctrl+C works
    getSelection().selectAllChildren(pattern);
    copyButton.textContent = "Selected, press Ctrl+C";
  }
  setTimeout(() => (copyButton.textContent = "Copy the pattern"), 2500);
});

// The links go to the latest release's page. Its installer has the version in
// its name, so ask GitHub for it, and download it directly if that works.
fetch("https://api.github.com/repos/andremov/cinnamon-roll/releases/latest")
  .then((response) => (response.ok ? response.json() : Promise.reject(response.status)))
  .then((release) => {
    const installer = release.assets.find(({ name }) => name.endsWith("-setup.exe"));
    if (!installer) return;
    for (const link of document.querySelectorAll("[data-download]")) {
      link.href = installer.browser_download_url;
      // The page stays open during a direct download, so there is room for a word
      link.addEventListener("click", () => {
        link.closest(".get").nextElementSibling.innerHTML =
          'Your download is starting. If you end up using it a lot, <a href="#support">here is how to help</a>.';
      });
    }
  })
  .catch(() => {});
