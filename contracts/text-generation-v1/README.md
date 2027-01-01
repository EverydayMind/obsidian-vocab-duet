# text-generation-v1

One Obsidian plugin (the caller) asks another (the provider) for one piece of generated text. The provider owns the model, the login, the key, the limits and the consent to send. The caller owns the prompts and everything that is done with the answer.

`index.ts` has the types. It imports nothing, so copy it into your plugin. This file has the rules that the types cannot express. `conformance.ts` has the checks that a provider has to pass.

## Offering the provider

- The plugin instance gets a frozen own data property under `Symbol.for("obsidian-text-generation.v1")`. Define it with `Object.defineProperty` and `configurable: true`, never as a getter. Callers read it with `Object.getOwnPropertyDescriptor` and ignore accessors.
- Add it when the plugin can answer `describe()`. Delete it first thing in `onunload()`.
- A caller looks at enabled plugins only, and at this property only. It keeps no list of product names.
- A caller ignores a provider whose `protocol` or `protocolVersion` it does not know. A later version gets its own symbol, so a plugin can offer both.

Only offer this contract if you can return the answer itself. An interface that only says that a message was accepted does not qualify. A separate adapter plugin may offer it for another product.

## One request

1. The caller calls `describe()` and shows the person which plugin and model will get what.
2. The person starts the request. The caller passes the `connectionFingerprint` of the description that was on screen.
3. The provider checks, in this order: the request (`INVALID_REQUEST`), a running request (`BUSY`), the connection (`NOT_CONNECTED`, `CONNECTION_CHANGED`), the source notes (`PRIVACY_BLOCKED`).
4. If the provider asks the person for consent, it shows the exact text that it will send. It does not accept a claim of the caller that consent was given. After the answer it checks the connection and the source notes again.
5. The provider calls the model once. It does not retry, repair, shorten or complete the answer, and it does not pass the request to another model or service.
6. The caller gets one result, also if the provider streams inside.

There is one request at a time for each provider. It lasts until the service has been told to stop or has answered. So a provider that cannot stop a request answers `CANCELLED` at once, and `BUSY` to the next request until the first one is over.

## Text

- `systemPrompt` is from the calling plugin and `userPrompt` is from the person. If the model takes one text only, the provider joins them in this order, with a blank line.
- The provider adds nothing to the prompts: no chat history, no open note, no search results, no tools.
- `sourcePaths` is for the rules of the provider on this computer. It is never part of what is sent. A path that does not exist, is not relative to the vault or has `..` in it is `INVALID_REQUEST`.
- A `json_schema` is enforced only if every object in it lists all its properties in `required` and has `additionalProperties: false`. The provider may send another one as a hint to the model. In both cases the caller checks the answer.
- If `capabilities.jsonSchema` is false, the provider ignores a `json_schema` format and sends the prompts as they are. So the caller also describes the format in its prompt in that case.

## What this contract does not do

Plugins run in the same process. `callerPluginId` is a claim, and any plugin can read what another one holds in memory. The contract keeps honest plugins apart. It is no security boundary.

After `CANCELLED`, `TIMEOUT` and `FAILED` the service may still have received the request and charged for it. The caller never sends it again by itself.
