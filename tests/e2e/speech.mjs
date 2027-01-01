// A speechSynthesis that makes no sound and writes down what it is asked to
// say. The voices differ from computer to computer, so the suites bring their
// own. real-voice.mjs uses the one of this computer.

/** Runs inside the page. Call it before the plugin reads the voices. */
export function installFakeSpeech(voices) {
  const list = voices.map(([name, lang, localService = true]) => ({
    name,
    lang,
    localService,
    voiceURI: name,
    default: false,
  }));
  const fake = new EventTarget();
  const state = { said: [], queue: [], held: false, cancels: 0 };
  const next = () => {
    const current = state.queue[0];
    if (!current || current.started) return;
    current.started = true;
    fake.speaking = true;
    setTimeout(() => {
      if (current.over) return;
      current.utterance.onstart?.(new Event("start"));
      current.utterance.dispatchEvent(new Event("start"));
    }, 1);
    if (!state.held) setTimeout(() => finish(current, "end"), 30);
  };
  const finish = (entry, type, error) => {
    if (entry.over) return;
    entry.over = true;
    state.queue = state.queue.filter((e) => e !== entry);
    fake.speaking = state.queue.length > 0;
    entry.utterance.dispatchEvent(
      Object.assign(new Event(type), error ? { error } : {}),
    );
    next();
  };
  Object.assign(fake, {
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => list,
    speak(utterance) {
      const { text, lang, rate, voice } = utterance;
      state.said.push({ text, lang, rate, voice: voice?.name ?? null });
      state.queue.push({ utterance });
      next();
    },
    cancel() {
      state.cancels++;
      for (const entry of [...state.queue]) finish(entry, "error", "canceled");
    },
    pause() {},
    resume() {},
  });
  window.SpeechSynthesisUtterance = class extends EventTarget {
    constructor(text) {
      super();
      this.text = text;
      this.lang = "";
      this.rate = 1;
      this.volume = 1;
      this.voice = null;
    }
    // onend and onerror as handlers, as in the real class.
    dispatchEvent(event) {
      if (event.type !== "start") this[`on${event.type}`]?.(event);
      return super.dispatchEvent(event);
    }
  };
  Object.defineProperty(window, "speechSynthesis", {
    value: fake,
    configurable: true,
  });
  window.speechTest = {
    /** What was said since the last call. */
    take: () => state.said.splice(0),
    /** Lines last until release() is called. */
    hold: () => (state.held = true),
    release: () => {
      state.held = false;
      for (const entry of [...state.queue]) finish(entry, "end");
    },
    active: () => state.queue.length,
    cancels: () => state.cancels,
  };
}

export const VOICES = [
  ["Ava", "en-US"],
  ["Andrew", "en-US"],
  ["Nanami", "ja-JP"],
  ["Heami", "ko-KR"],
  ["Cloud Jenny", "en-GB", false],
];

/** Puts the fake in place and starts the plugins again, so that they use it. */
export async function useFakeSpeech(app, ids, voices = VOICES) {
  await app.run(installFakeSpeech, voices);
  for (const id of ids) {
    await app.run((id) => window.app.plugins.disablePlugin(id), id);
    await app.run((id) => window.app.plugins.enablePlugin(id), id);
  }
}
