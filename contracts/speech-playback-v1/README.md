# speech-playback-v1

One Obsidian plugin (the caller) asks another (the provider) to read lines aloud in order. The provider owns the voices, the keys, the costs and the queue. The caller owns which lines are read and what is highlighted meanwhile.

`index.ts` has the types. It imports nothing, so copy it into your plugin. This file has the rules that the types cannot express.

## Offering the provider

- The plugin instance gets a frozen own data property under `Symbol.for("obsidian-speech-playback.v1")`. Define it with `Object.defineProperty` and `configurable: true`, never as a getter. Callers read it with `Object.getOwnPropertyDescriptor` and ignore accessors.
- Delete it first thing in `onunload()`. Playbacks that are running end with `stopped` and the reason `unloaded`.
- A caller looks it up each time the person asks for sound, so the order in which plugins load does not matter.
- A caller ignores a provider whose `protocol` or `protocolVersion` it does not know. A later version gets its own symbol.

## Playing

- There is one queue for the whole app. Nothing is mixed.
- If nothing is being read, `play()` starts. If something is, it takes over only if the person has just clicked or pressed a key (`navigator.userActivation.isActive` in any window of the app). Otherwise the result is `BUSY`. The one that is replaced ends with `stopped` and the reason `replaced`.
- `play()` checks all items before it starts. An unknown `startItemId`, two items with the same `id`, an empty list or a value outside `SPEECH_PLAYBACK_LIMITS` is `INVALID_REQUEST`. One language without a voice is `NO_VOICE`, with the language in `message`.
- Events come after `play()` has returned, in order. An item that is skipped gets no `item-end`. The last event is `finished`, `stopped` or `failed`, exactly one of them, and nothing comes after it.
- A caller toggles by itself: if its own playback is running and the person presses the same button again, it calls `handle.stop()`.
- The caller tells the person about a result that is not `ok` and about `failed`. Their `message`, if there is one, is written for the person, except with `NO_VOICE`. The provider shows nothing itself.
- An exception in `onEvent` does not disturb the playback.

## Voices and privacy

- The caller never chooses an engine, a service or a price, and it cannot pass a key or a consent.
- A voice outside this computer is used only if the person has turned it on for other plugins, `sourcePath` is given and not excluded, and `localOnly` is not set. In all other cases the provider uses a local voice or answers `NO_VOICE`. If a setting or an exclusion of the person is the reason, it may answer `NOT_READY` instead, with a `message` that says so. It never changes to an outside voice because a local one failed.
- `text` is what is read. Callers leave out translations, titles and paths.
