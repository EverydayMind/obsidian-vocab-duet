import { createServer } from "node:http";
import { CHARGE, KOREAN_TRANSLATION } from "./answers.mjs";
import { equal, ok, sleep, suite } from "./harness.mjs";

const requests = [];
let mode = "ok";
const server = createServer((req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.url === "/v1/models") {
    send(200, { data: [{ id: "dialogue-model" }, { id: "test-tts" }] });
    return;
  }
  if (req.url !== "/v1/chat/completions") {
    send(404, { error: { message: "No model list" } });
    return;
  }
  let raw = "";
  req.setEncoding("utf8").on("data", (data) => (raw += data));
  req.on("end", () => {
    requests.push({ body: JSON.parse(raw), key: req.headers.authorization });
    if (mode === "401") {
      send(401, { error: { message: "Try a different API key." } });
      return;
    }
    const text = mode === "unreadable" ? "I can only chat." : CHARGE;
    const reply = () =>
      send(200, {
        choices: [{ finish_reason: "stop", message: { content: text } }],
      });
    if (mode === "slow") setTimeout(reply, 2500);
    else reply();
  });
});
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});

const address = `http://127.0.0.1:${server.address().port}`;
const panel = ".vocab-duet-panel";
const picker = ".prompt .suggestion-item";
const button = (app, text) => app.pressText(panel + " button", text);
const find = async (app, word) => {
  await app.press(".vocab-duet-search input[type=text]");
  await app.key("a", { mods: ["Ctrl"] });
  await app.type(word);
  await app.key("Enter");
};
const openPanel = (app) =>
  app.run(() => window.app.commands.executeCommandById("vocab-duet:open"));
const settingButton = ".setting-item button";
const requestContains = (app, text) =>
  app.until(
    (text) =>
      document.querySelector(".vocab-duet-request")?.textContent.includes(text),
    [text],
  );
const addServer = async (settings, name, url) => {
  await settings.pressText(settingButton, "Add AI service");
  await settings.pressText(picker, "OpenAI-compatible server");
  const row = await settings.until(
    () =>
      [...document.querySelectorAll('.setting-item input[placeholder="Name"]')]
        .length,
  );
  await settings.press('.setting-item input[placeholder="Name"]', row - 1);
  await settings.type(name);
  await settings.press('.setting-item input[placeholder^="http"]', row - 1);
  await settings.type(url);
  await settings.key("Tab");
};

try {
  await suite(
    "models",
    { pluginData: { "vocab-duet": KOREAN_TRANSLATION } },
    {
      "connects two services and selects a model despite one failed list":
        async (app) => {
          const settings = await app.settings();
          await addServer(
            settings,
            "Local models",
            address + "/v1/chat/completions/",
          );
          await addServer(settings, "Missing list", address + "/missing");
          await settings.pressText(settingButton, "Choose model");
          await settings.until(() =>
            document
              .querySelector(".vocab-duet-model-status")
              ?.textContent.includes("Missing list"),
          );
          await settings.pressText(picker, "dialogue-model");
          const effort = [
            ...(await settings.run(() =>
              [...document.querySelectorAll(".setting-item")]
                .filter((row) => row.textContent.startsWith("Reasoning effort"))
                .flatMap((row) => {
                  const select = row.querySelector("select");
                  const before = select.value;
                  select.value = "high";
                  select.dispatchEvent(new Event("change"));
                  return [before, select.length];
                }),
            )),
          ];
          equal(effort.join(), "low,4");
          await app.until(() =>
            window.app.plugins.plugins["vocab-duet"]
              .loadData()
              .then(({ effort }) => effort === "high"),
          );
          await app.closeSettings();
          await openPanel(app);
          await find(app, "charge");
          await requestContains(app, "dialogue-model · Local models");
          await requestContains(app, "127.0.0.1");
          equal(
            await app.run(
              () => window.app.loadLocalStorage("vocab-duet-model").id,
            ),
            "dialogue-model",
          );
        },

      "generates and saves dialogues from a real loopback service": async (
        app,
      ) => {
        await button(app, "Make dialogues");
        await app.until(
          () => document.querySelectorAll(".vocab-duet-row").length === 3,
        );
        const [{ body, key }] = requests;
        equal(key, undefined);
        equal(body.model, "dialogue-model");
        ok(
          body.messages[0].content.includes('"headwords"'),
          "schema instruction",
        );
        ok(
          body.messages[1].content.includes("Vocabulary item: charge"),
          "word",
        );
        await button(app, "Save 3 dialogues");
        await app.until(() =>
          window.app.vault.adapter.exists("Vocabulary/English/charge.md"),
        );
      },

      "a button at the end of the results goes back to the top": async (
        app,
      ) => {
        const view = () =>
          app.run(() => {
            const panel = document.querySelector(".vocab-duet-panel");
            const { scrollTop } = panel.parentElement;
            return [scrollTop, document.activeElement === panel];
          });
        await app.run(() => {
          const panel = document.querySelector(".vocab-duet-panel");
          panel.parentElement.scrollTop = panel.scrollHeight;
        });
        ok((await view())[0] > 200, "the results are long");
        equal(
          await app.run(
            () =>
              document.querySelector(".vocab-duet-panel").lastElementChild
                .textContent,
          ),
          "Back to top",
        );
        await button(app, "Back to top");
        equal(await view(), [0, true]);
        await find(app, "unknown");
        equal(
          await app.run(
            () =>
              document.querySelector(".vocab-duet-panel").lastElementChild
                .hidden,
          ),
          true,
        );
        await find(app, "charge");
      },

      "asks before sending when that is turned on": async (app) => {
        const toggle = async () => {
          const settings = await app.settings();
          await settings.run(() => {
            const row = [...document.querySelectorAll(".setting-item")].find(
              (item) =>
                item.querySelector(".setting-item-name")?.textContent ===
                "Send without asking",
            );
            row.querySelector(".checkbox-container").click();
          });
          await app.closeSettings();
        };
        await toggle();
        const before = requests.length;
        await button(app, "Make dialogues");
        const shown = await app.until(
          () => document.querySelector(".modal")?.textContent,
        );
        for (const part of [
          "Send this request?",
          "dialogue-model · Local models",
          "Vocabulary item: charge",
        ])
          ok(shown.includes(part), part);
        await app.pressText(".modal button", "Cancel");
        await sleep(200);
        equal(requests.length, before);
        // The word changes in another window.
        await button(app, "Make dialogues");
        await app.until(() => !!document.querySelector(".modal"));
        await app.run(() => {
          const { controller } = window.app.plugins.plugins["vocab-duet"];
          controller.setWord("fee");
          controller.setWord("charge");
          return controller.find();
        });
        equal(await app.run(() => !!document.querySelector(".modal")), false);
        await button(app, "Make dialogues");
        await app.pressText(".modal button", "Send");
        await app.until(
          () => document.querySelectorAll(".vocab-duet-row").length === 3,
        );
        equal(requests.length, before + 1);
        ok(
          shown.includes(requests.at(-1).body.messages[1].content),
          "what was shown is what was sent",
        );
        await toggle();
      },

      "can enter a model ID and stops waiting for a slow answer": async (
        app,
      ) => {
        await find(app, "fee");
        await button(app, "dialogue-model · Local models");
        await app.type("custom-untested-id");
        await app.pressText(
          picker,
          '"custom-untested-id" as model ID · Local models',
        );
        mode = "slow";
        await button(app, "Make dialogues");
        await app.until(
          () =>
            document.querySelector(".vocab-duet-time")?.textContent === "1 s",
        );
        await button(app, "Cancel");
        await requestContains(app, "Stopped waiting");
        await sleep(1700);
        equal(
          await app.run(
            () => document.querySelectorAll(".vocab-duet-row").length,
          ),
          0,
        );
        equal(requests.at(-1).body.model, "custom-untested-id");
      },

      "shows an unreadable reply and a rejected API key": async (app) => {
        mode = "unreadable";
        await button(app, "Make dialogues");
        await requestContains(app, "not readable JSON");
        mode = "401";
        await button(app, "Make dialogues");
        await requestContains(
          app,
          "The service rejected the API key. Try a different API key.",
        );
      },
    },
  );
} finally {
  await new Promise((resolve) => server.close(resolve));
}
