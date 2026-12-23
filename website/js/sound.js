// Music and sound effects.
//
// The effects are modelled on a suikinkutsu, a jar buried under a garden basin
// that rings when water drips into it, and on wood and stone. They are tuned to
// the C pentatonic scale of the music, so nothing on the page is out of key.

const SCALE = [261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.26, 783.99, 880, 1046.5, 1174.66, 1318.5];
const TRACK = "media/ishikari-lore.m4a";
const OVERLAP = 3.2;

export function createSound({ onChange }) {
  let context, master, effects, room, filter, analyser, spectrum, previous;
  let wanted = true;
  let state = "waiting"; // waiting: the browser wants a gesture first. on. off.
  let open = 0.25;
  let active = 0;
  let onsetFloor = 0, lastOnset = 0;
  /** @type {{ element: HTMLAudioElement, gain?: GainNode }[]} */
  const decks = [0, 1].map(() => {
    const element = new Audio();
    element.preload = "auto";
    element.src = TRACK;
    return { element };
  });

  function build() {
    if (context) return;
    context = new AudioContext({ latencyHint: "interactive" });
    master = context.createGain();
    master.gain.value = 0;
    master.connect(context.destination);

    filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 0.4;
    analyser = context.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.3;
    spectrum = new Uint8Array(analyser.frequencyBinCount);
    previous = new Uint8Array(analyser.frequencyBinCount);
    const music = context.createGain();
    music.gain.value = 0.62;
    filter.connect(music).connect(master);
    filter.connect(analyser);
    for (const deck of decks) {
      deck.gain = context.createGain();
      deck.gain.gain.value = 0;
      // From disk, browsers mute recordings that pass through the mixer, so there
      // the player is heard directly, without the filter.
      if (location.protocol === "file:") { deck.element.volume = 0.5; continue; }
      context.createMediaElementSource(deck.element).connect(deck.gain).connect(filter);
    }

    // The jar: a short dense decay with a few resonances.
    const length = Math.round(context.sampleRate * 2.8);
    const impulse = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = impulse.getChannelData(channel);
      for (let i = 0; i < length; i++) {
        const t = i / context.sampleRate;
        const modes = Math.sin(t * 2464 + channel) + Math.sin(t * 3288 + channel * 2) * 0.6 + Math.sin(t * 4934) * 0.35;
        data[i] = ((Math.random() * 2 - 1) * Math.exp(-t * 3.4) + modes * 0.05 * Math.exp(-t * 2.1)) * 0.5;
      }
    }
    room = context.createConvolver();
    room.buffer = impulse;
    const wet = context.createGain();
    wet.gain.value = 0.5;
    effects = context.createGain();
    effects.gain.value = 0.55;
    effects.connect(master);
    effects.connect(room).connect(wet).connect(master);
    setOpen(open, 0);
  }

  function setOpen(value, seconds = 2) {
    open = value;
    if (!context) return;
    const frequency = 500 * 36 ** value;
    filter.frequency.cancelScheduledValues(context.currentTime);
    filter.frequency.setTargetAtTime(frequency, context.currentTime, Math.max(0.01, seconds / 3));
  }

  function set(next) {
    if (state === next) return;
    state = next;
    onChange(state);
  }

  /** Plays if the browser allows it. Otherwise stays "waiting" for a gesture. */
  async function start() {
    if (!wanted || state === "on") return state === "on";
    build();
    const deck = decks[active];
    try {
      // resume() never settles while autoplay is blocked, so it is not awaited.
      context.resume();
      await deck.element.play();
      if (context.state !== "running") await new Promise((done) => setTimeout(done, 120));
      if (context.state !== "running") throw new Error("blocked");
      if (!wanted) { deck.element.pause(); return false; }
    } catch {
      deck.element.pause();
      if (wanted) set("waiting");
      return false;
    }
    const now = context.currentTime;
    deck.gain.gain.cancelScheduledValues(now);
    deck.gain.gain.setValueAtTime(1, now);
    master.gain.cancelScheduledValues(now);
    master.gain.setTargetAtTime(0.9, now, 0.9);
    set("on");
    return true;
  }

  function stop() {
    wanted = false;
    set("off");
    if (!context) return;
    master.gain.cancelScheduledValues(context.currentTime);
    master.gain.setTargetAtTime(0, context.currentTime, 0.12);
    setTimeout(() => {
      if (state !== "off") return;
      decks.forEach((deck) => deck.element.pause());
      context.suspend();
    }, 600);
  }

  // The recording is not a loop, so a second player fades in under its ending.
  setInterval(() => {
    if (state !== "on") return;
    const deck = decks[active], { element } = deck;
    if (element.loop || !element.duration || element.currentTime < element.duration - OVERLAP) return;
    active = 1 - active;
    const next = decks[active], now = context.currentTime;
    next.element.currentTime = 0;
    next.element.play().catch(() => {
      // Some phones only let the first player start by itself. Then it simply repeats.
      active = 1 - active;
      deck.element.loop = true;
      deck.gain.gain.cancelScheduledValues(context.currentTime);
      deck.gain.gain.setTargetAtTime(1, context.currentTime, 0.2);
    });
    next.gain.gain.cancelScheduledValues(now);
    next.gain.gain.setValueAtTime(0, now);
    next.gain.gain.linearRampToValueAtTime(1, now + OVERLAP * 0.6);
    deck.gain.gain.setValueAtTime(1, now);
    deck.gain.gain.linearRampToValueAtTime(0, now + OVERLAP);
  }, 250);

  document.addEventListener("visibilitychange", () => {
    if (!context || state !== "on") return;
    if (document.hidden) {
      decks.forEach((deck) => deck.element.pause());
      context.suspend();
    } else {
      context.resume();
      decks[active].element.play().catch(() => set("waiting"));
    }
  });

  const audible = () => state === "on" && context?.state === "running";

  function voice(frequency, { type = "sine", at = 0, gain = 0.2, attack = 0.002, decay = 0.4, bend = 1, pan = 0 } = {}) {
    const t = context.currentTime + at;
    const oscillator = context.createOscillator(), level = context.createGain(), side = context.createStereoPanner();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency * bend, t);
    oscillator.frequency.exponentialRampToValueAtTime(frequency, t + 0.05);
    level.gain.setValueAtTime(0, t);
    level.gain.linearRampToValueAtTime(gain, t + attack);
    level.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    side.pan.value = Math.max(-1, Math.min(1, pan));
    oscillator.connect(level).connect(side).connect(effects);
    oscillator.start(t);
    oscillator.stop(t + attack + decay + 0.05);
  }

  function rustle({ at = 0, gain = 0.2, decay = 0.1, frequency = 1500, q = 1, type = "bandpass" }) {
    const t = context.currentTime + at, length = Math.ceil(context.sampleRate * (decay + 0.05));
    const buffer = context.createBuffer(1, length, context.sampleRate), data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    const source = context.createBufferSource(), band = context.createBiquadFilter(), level = context.createGain();
    source.buffer = buffer;
    band.type = type;
    band.frequency.value = frequency;
    band.Q.value = q;
    level.gain.setValueAtTime(gain, t);
    level.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    source.connect(band).connect(level).connect(effects);
    source.start(t);
  }

  const play = (effect) => (...values) => { if (audible()) effect(...values); };

  return {
    start,
    stop,
    setOpen,
    get state() { return state; },
    get wanted() { return wanted; },
    set wanted(value) { wanted = value; },
    toggle() {
      if (state === "on") return stop();
      wanted = true;
      start();
    },
    /** True on the attack of a plucked note, at most about three times a second. */
    plucked(now) {
      if (!audible()) return false;
      analyser.getByteFrequencyData(spectrum);
      let flux = 0;
      for (let i = 3; i < 90; i++) flux += Math.max(0, spectrum[i] - previous[i]);
      previous.set(spectrum);
      onsetFloor = onsetFloor * 0.96 + flux * 0.04;
      if (flux < onsetFloor * 2.1 + 60 || now - lastOnset < 340) return false;
      lastOnset = now;
      return true;
    },
    /** A drip in the jar. step picks the note. */
    drop: play((step = 5, gain = 0.16, pan = 0) => {
      const f = SCALE[((step % SCALE.length) + SCALE.length) % SCALE.length] * 2;
      voice(f, { gain, decay: 1.1, bend: 0.72, pan });
      voice(f * 2.76, { gain: gain * 0.25, decay: 0.35, pan });
      rustle({ gain: gain * 0.35, decay: 0.025, frequency: 3800 });
    }),
    /** Two pieces of wood. */
    tap: play((gain = 0.2) => {
      voice(1046.5, { type: "triangle", gain, decay: 0.06, bend: 1.15 });
      voice(1760, { gain: gain * 0.4, decay: 0.035 });
      rustle({ gain: gain * 0.5, decay: 0.018, frequency: 2600 });
    }),
    /** The seal lands: stone, table, and the tack of ink on paper. */
    stamp: play(() => {
      voice(65.4, { gain: 0.9, decay: 0.34, bend: 2.1 });
      voice(196, { type: "triangle", gain: 0.3, decay: 0.09, bend: 1.4 });
      rustle({ gain: 0.7, decay: 0.05, frequency: 420, q: 0.7 });
      rustle({ at: 0.2, gain: 0.07, decay: 0.16, frequency: 3400, q: 0.6 });
    }),
    /** An approval stops counting. */
    crack: play(() => {
      for (const at of [0, 0.045, 0.07, 0.15]) rustle({ at, gain: 0.34 - at, decay: 0.03, frequency: 1700 + at * 9000, q: 2 });
      voice(130.8, { type: "triangle", gain: 0.2, decay: 0.3, bend: 1.5 });
    }),
    /** The gate opens: the scale, let go all at once. */
    release: play(() => {
      [0, 3, 5, 6, 7, 8, 10, 12].forEach((step, i) => voice(SCALE[step] * (i > 5 ? 2 : 1), { at: i * 0.085, gain: 0.11, decay: 2.2, bend: 0.98, pan: i / 4 - 0.9 }));
    }),
  };
}
