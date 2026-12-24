// One recording, played quietly. Browsers often refuse sound until somebody touches
// the page, so a refused start is tried again at the first click, tap or key.
const LEVEL = 0.42, GESTURES = ["pointerup", "keydown"];

export function createSound({ source, onChange }) {
  const player = new Audio();
  player.loop = true;
  player.preload = "none";
  player.src = source;
  player.volume = 0;
  let wanted = false, state = "off", fading = 0;
  const say = (next) => { if (next !== state) onChange(state = next); };

  function fade(to, seconds, then) {
    cancelAnimationFrame(fading);
    const from = player.volume, began = performance.now();
    (function step(now) {
      const t = Math.max(0, Math.min(1, (now - began) / (seconds * 1000)));
      player.volume = from + (to - from) * t;
      if (t < 1) fading = requestAnimationFrame(step); else then?.();
    })(began);
  }
  async function start() {
    wanted = true;
    try {
      await player.play();
      if (!wanted) return player.pause();
      say("on");
      fade(LEVEL, 4);
    } catch (error) {
      if (!wanted) return;
      if (error.name !== "NotAllowedError") { wanted = false; return say("missing"); }
      say("waiting");
      const again = (event) => {
        if (event.target.closest?.("#sound")) return; // that button speaks for itself
        for (const name of GESTURES) removeEventListener(name, again);
        if (wanted && player.paused) start();
      };
      for (const name of GESTURES) addEventListener(name, again);
    }
  }
  function stop() {
    wanted = false;
    say("off");
    fade(0, 0.8, () => player.pause());
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) player.pause();
    else if (wanted && state === "on") player.play().catch(() => say("waiting"));
  });
  return { start, stop, seconds: () => player.currentTime, sounding: () => state === "on" && !player.paused, toggle: () => (state === "on" ? stop() : start()) };
}
