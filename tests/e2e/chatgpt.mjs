import { CHARGE, KOREAN_TRANSLATION } from "./answers.mjs";
import { equal, ok, suite } from "./harness.mjs";

const settingsButtons = ".setting-item button";
const panelButtons = ".vocab-duet-panel button";

await suite(
  "chatgpt",
  {
    pluginData: {
      "vocab-duet": {
        ...KOREAN_TRANSLATION,
        connections: [{ kind: "chatgpt", id: "chatgpt" }],
      },
    },
  },
  {
    "signs in via the loopback callback, verifies the ID token, and stores the session in Keychain":
      async (app) => {
        await app.run(async (answer) => {
          const plugin = window.app.plugins.plugins["vocab-duet"];
          const authOrigin = "https://auth.openai.com";
          const apiOrigin = "https://api.openai.com/v1";
          const scope = "chatgpt.tokens.use.direct";
          const encode = (bytes) =>
            btoa(String.fromCharCode(...bytes))
              .replace(/\+/g, "-")
              .replace(/\//g, "_")
              .replace(/=+$/, "");
          const segment = (value) =>
            encode(new TextEncoder().encode(JSON.stringify(value)));
          const algorithm = {
            name: "RSASSA-PKCS1-v1_5",
            hash: "SHA-256",
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]),
          };
          const keys = await crypto.subtle.generateKey(algorithm, true, [
            "sign",
            "verify",
          ]);
          const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
          const json = (body, status = 200) => ({
            status,
            text: JSON.stringify(body),
          });
          const calls = [];
          window.planTest = { calls, auth: null, callbackError: null };
          plugin.http = async ({ url, body, headers }) => {
            calls.push(url);
            if (url === authOrigin + "/.well-known/jwks.json")
              return json({
                keys: [{ ...jwk, kid: "test-rsa", alg: "RS256", use: "sig" }],
              });
            if (url === authOrigin + "/api/accounts/oauth/token") {
              const form = new URLSearchParams(body);
              const auth = window.planTest.auth.searchParams;
              const verifier = form.get("code_verifier");
              const proof = encode(
                new Uint8Array(
                  await crypto.subtle.digest(
                    "SHA-256",
                    new TextEncoder().encode(verifier),
                  ),
                ),
              );
              if (
                form.get("code") !== "test-code" ||
                form.get("grant_type") !== "authorization_code" ||
                form.get("client_id") !== "registered" ||
                form.get("resource") !== apiOrigin ||
                form.get("redirect_uri") !== auth.get("redirect_uri") ||
                proof !== auth.get("code_challenge")
              )
                return json({ error: "invalid_grant" }, 400);
              const data =
                segment({ alg: "RS256", kid: "test-rsa" }) +
                "." +
                segment({
                  iss: authOrigin,
                  sub: "learner",
                  aud: "registered",
                  nonce: auth.get("nonce"),
                  exp: Date.now() / 1000 + 300,
                  email: "learner@example.test",
                });
              const signature = await crypto.subtle.sign(
                algorithm,
                keys.privateKey,
                new TextEncoder().encode(data),
              );
              return json({
                access_token: "test-access",
                refresh_token: "test-refresh",
                scope,
                expires_in: 3600,
                id_token: data + "." + encode(new Uint8Array(signature)),
              });
            }
            if (url === authOrigin + "/.well-known/openid-configuration")
              return json({ revocation_endpoint: authOrigin + "/revoke" });
            if (url === authOrigin + "/revoke")
              return json(
                {},
                new URLSearchParams(body).get("token") === "test-refresh"
                  ? 200
                  : 400,
              );
            if (headers?.Authorization !== "Bearer test-access")
              return json({}, 401);
            if (url === apiOrigin + "/models")
              return json({
                models: [
                  {
                    slug: "plan-model",
                    display_name: "Plan model",
                    visibility: "list",
                  },
                  { slug: "hidden-model", visibility: "hidden" },
                ],
              });
            if (url === apiOrigin + "/responses") {
              const request = JSON.parse(body);
              window.planTest.request = request;
              return {
                status: 200,
                text:
                  "data: " +
                  JSON.stringify({
                    type: "response.completed",
                    response: {
                      output: [
                        {
                          type: "message",
                          content: [{ type: "output_text", text: answer }],
                        },
                      ],
                    },
                  }) +
                  "\n\n",
              };
            }
            return json({}, 404);
          };
          const open = window.open;
          window.open = (url, ...rest) => {
            if (!String(url).startsWith(authOrigin))
              return open.call(window, url, ...rest);
            const auth = (window.planTest.auth = new URL(url));
            const callback = new URL(auth.searchParams.get("redirect_uri"));
            callback.search = new URLSearchParams({
              code: "test-code",
              client_id: "registered",
              state: "wrong",
            });
            void fetch(callback, { mode: "no-cors" })
              .then(() => {
                callback.searchParams.set(
                  "state",
                  auth.searchParams.get("state"),
                );
                return fetch(callback, { mode: "no-cors" });
              })
              .catch((error) => {
                window.planTest.callbackError = String(error);
              });
            return null;
          };
        }, CHARGE);

        const settings = await app.settings();
        await settings.pressText(settingsButtons, "Continue with ChatGPT");
        await settings.pressText(".modal button", "OK");
        await settings.until(() =>
          document.body.textContent.includes("learner@example.test"),
        );
        equal(
          await app.run(() =>
            window.planTest.auth.searchParams.get("agent_name_hint"),
          ),
          "Vocab Duet",
        );
        equal(
          await app.run(
            () =>
              JSON.parse(
                window.app.secretStorage.getSecret("vocab-duet-chatgpt"),
              ).account.session.accessToken,
          ),
          "test-access",
        );
        const saved = await app.read(".obsidian/plugins/vocab-duet/data.json");
        ok(
          !/test-access|test-refresh|learner@example\.test/.test(saved),
          saved,
        );
        await settings.pressText(settingsButtons, "Choose model");
        await settings.pressText(".prompt .suggestion-item", "Plan model");
        await app.closeSettings();
      },

    "generates through the plan and signs out": async (app) => {
      await app.run(() =>
        window.app.commands.executeCommandById("vocab-duet:open"),
      );
      await app.press(".vocab-duet-search input[type=text]");
      await app.type("charge");
      await app.key("Enter");
      await app.pressText(panelButtons, "Make dialogues");
      await app.until(
        () => document.querySelectorAll(".vocab-duet-row").length === 3,
      );
      const body = await app.run(() => window.planTest.request);
      equal(Object.keys(body).sort(), [
        "input",
        "instructions",
        "model",
        "reasoning",
        "store",
        "stream",
      ]);
      equal(body.model, "plan-model");
      equal(body.reasoning, { effort: "low" });
      ok(body.instructions.includes('"headwords"'), "no schema instruction");
      const settings = await app.settings();
      await settings.pressText(settingsButtons, "Sign out");
      await settings.until(() =>
        document.body.textContent.includes("Continue with ChatGPT"),
      );
      equal(
        await app.run(() => {
          const account = JSON.parse(
            window.app.secretStorage.getSecret("vocab-duet-chatgpt"),
          ).account;
          return [
            account.clientId,
            !!account.session,
            window.planTest.calls.includes("https://auth.openai.com/revoke"),
          ];
        }),
        ["registered", false, true],
      );
      await app.closeSettings();
    },
  },
);
