# Example Text Provider

A plugin without a model that offers [`text-generation-v1`](../../contracts/text-generation-v1/README.md). Use it to try Vocab Dialogue without an AI service, or as the starting point of your own provider or adapter.

1. Copy this folder to `.obsidian/plugins/example-text-provider` of a test vault and turn the plugin on.
2. Put the answer that it should give into its `data.json`, for example `{ "reply": "{\"understood\": true, …}" }`.
3. Choose it in the settings of Vocab Dialogue.

To make a real provider of it, replace `answer()`. Keep the order of the checks in `generate()`, and run the functions of [`conformance.ts`](../../contracts/text-generation-v1/conformance.ts) against your plugin.
