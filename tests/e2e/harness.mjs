// Runs the built plugin in an isolated Obsidian: its own profile, its own
// synthetic vault, and real key and mouse input over the DevTools protocol.
// The user's vaults and running Obsidian are never touched.
import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const VAULT_ID = "11fe5eedba5e0001";
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findAsar() {
  if (process.env.OBSIDIAN_ASAR) return process.env.OBSIDIAN_ASAR;
  const dir = path.join(process.env.APPDATA ?? "", "obsidian");
  const found = existsSync(dir)
    ? readdirSync(dir).filter((f) => /^obsidian-[\d.]+\.asar$/.test(f))
    : [];
  found.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (!found.length)
    throw new Error("Set OBSIDIAN_ASAR to obsidian-<version>.asar");
  return path.join(dir, found[found.length - 1]);
}

/**
 * files: vault path -> content.
 * plugins: folders of built plugins to install and enable, in this order.
 * mobile: use Obsidian's own emulation of its mobile app.
 * language: of the user interface. Without it, Obsidian takes the system's.
 */
export async function start({
  files = {},
  plugins: folders = [ROOT],
  hotkeys = {},
  config = {},
  pluginData = {},
  mobile = false,
  language = "en",
} = {}) {
  const exe =
    process.env.OBSIDIAN_EXE ?? "C:/Program Files/Obsidian/Obsidian.exe";
  const asar = findAsar();
  const base = mkdtempSync(path.join(tmpdir(), "obsidian-e2e-"));
  const vault = path.join(base, "vault");
  const profile = path.join(base, "profile");
  const write = (file, value) => {
    const target = path.join(vault, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(
      target,
      typeof value === "string" || value instanceof Uint8Array
        ? value
        : JSON.stringify(value),
    );
  };
  mkdirSync(profile, { recursive: true });
  cpSync(asar, path.join(profile, path.basename(asar)));
  writeFileSync(
    path.join(profile, "obsidian.json"),
    JSON.stringify({
      vaults: { [VAULT_ID]: { path: vault, ts: Date.now(), open: true } },
      updateDisabled: true,
      cli: false,
    }),
  );
  writeFileSync(
    path.join(profile, `${VAULT_ID}.json`),
    JSON.stringify({
      x: 60,
      y: 40,
      width: 1100,
      height: 850,
      isMaximized: false,
      devTools: false,
      zoom: 0,
    }),
  );
  const plugins = folders.map((folder) => {
    const { id } = JSON.parse(
      readFileSync(path.join(folder, "manifest.json"), "utf8"),
    );
    const target = path.join(vault, ".obsidian/plugins", id);
    mkdirSync(target, { recursive: true });
    for (const f of ["main.js", "manifest.json", "styles.css"])
      if (existsSync(path.join(folder, f)))
        cpSync(path.join(folder, f), path.join(target, f));
    return id;
  });
  for (const [id, data] of Object.entries(pluginData))
    write(`.obsidian/plugins/${id}/data.json`, data);
  write(".obsidian/community-plugins.json", plugins);
  write(".obsidian/core-plugins.json", {
    bases: true,
    "command-palette": true,
    "page-preview": true,
    sync: false,
  });
  write(".obsidian/app.json", {
    livePreview: true,
    alwaysUpdateLinks: true,
    showInlineTitle: false,
    ...config,
  });
  write(".obsidian/hotkeys.json", hotkeys);
  for (const [file, content] of Object.entries(files)) write(file, content);

  const child = spawn(
    exe,
    [
      `--user-data-dir=${profile}`,
      "--remote-debugging-port=0",
      // The window may be covered while the tests run.
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-background-timer-throttling",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const port = await new Promise((resolve, reject) => {
    let log = "";
    const timer = setTimeout(
      () => reject(new Error(`Obsidian did not start\n${log}`)),
      20000,
    );
    child.stderr.on("data", (chunk) => {
      log += chunk;
      const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(log);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
  });

  const errors = [];
  const app = { base, vault, errors, child, write };
  const targets = async () =>
    (await fetch(`http://127.0.0.1:${port}/json/list`)).json();

  async function attach(pick) {
    for (let i = 0; i < 100; i++) {
      const page = (await targets()).find((t) => t.type === "page" && pick(t));
      if (page) return connect(page.webSocketDebuggerUrl);
      await sleep(100);
    }
    throw new Error("Window not found");
  }

  async function connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    let nextId = 0;
    const waiting = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.method === "Runtime.exceptionThrown")
        errors.push(
          message.params.exceptionDetails.exception?.description ??
            message.params.exceptionDetails.text,
        );
      if (
        message.method === "Runtime.consoleAPICalled" &&
        message.params.type === "error"
      )
        errors.push(
          message.params.args.map((a) => a.value ?? a.description).join(" "),
        );
      const call = waiting.get(message.id);
      if (!call) return;
      waiting.delete(message.id);
      if (message.error) call.reject(new Error(message.error.message));
      else call.resolve(message.result);
    };
    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++nextId;
        waiting.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    await send("Runtime.enable");
    // Focus works without taking it from the window the user is working in.
    await send("Emulation.setFocusEmulationEnabled", { enabled: true });

    const run = async (fn, ...args) => {
      const expression =
        typeof fn === "string" ? fn : `(${fn})(...${JSON.stringify(args)})`;
      const result = await send("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
      });
      if (result.exceptionDetails)
        throw new Error(
          result.exceptionDetails.exception?.description ?? "evaluate failed",
        );
      return result.result.value;
    };
    const until = async (fn, args = [], { timeout = 3000, label } = {}) => {
      const end = Date.now() + timeout;
      for (;;) {
        const value = await run(fn, ...args);
        if (value) return value;
        if (Date.now() > end)
          throw new Error(`Timed out: ${label ?? String(fn).slice(0, 160)}`);
        await sleep(25);
      }
    };
    const MODS = { Alt: 1, Ctrl: 2, Meta: 4, Shift: 8 };
    const key = async (
      name,
      { mods = [], code, vk, text, repeat = false, up = true } = {},
    ) => {
      const modifiers = mods.reduce((sum, m) => sum | MODS[m], 0);
      const special = {
        Enter: 13,
        Escape: 27,
        Tab: 9,
        PageUp: 33,
        PageDown: 34,
        End: 35,
        Home: 36,
        ArrowLeft: 37,
        ArrowUp: 38,
        ArrowRight: 39,
        ArrowDown: 40,
        Backspace: 8,
        Delete: 46,
        " ": 32,
      };
      const windowsVirtualKeyCode =
        vk ?? special[name] ?? name.toUpperCase().charCodeAt(0);
      const typed =
        text ??
        (name === "Enter"
          ? "\r"
          : name.length === 1 && !(modifiers & 7)
            ? name
            : undefined);
      const common = {
        modifiers,
        key: name,
        code:
          code ??
          (name === " "
            ? "Space"
            : name.length === 1
              ? `Key${name.toUpperCase()}`
              : name),
        windowsVirtualKeyCode,
      };
      await send("Input.dispatchKeyEvent", {
        type: typed ? "keyDown" : "rawKeyDown",
        text: typed,
        autoRepeat: repeat,
        ...common,
      });
      if (up)
        await send("Input.dispatchKeyEvent", { type: "keyUp", ...common });
    };
    const mouse = (type, { x, y }, extra = {}) =>
      send("Input.dispatchMouseEvent", {
        type,
        x,
        y,
        button: "left",
        clickCount: 1,
        buttons: type === "mouseReleased" ? 0 : 1,
        ...extra,
      });
    const click = async (point, { hold = 0, ...extra } = {}) => {
      await mouse("mouseMoved", point, { button: "none", buttons: 0 });
      await mouse("mousePressed", point, extra);
      if (hold) await sleep(hold);
      await mouse("mouseReleased", point, extra);
    };
    const wheel = (point, deltaY) =>
      send("Input.dispatchMouseEvent", {
        type: "mouseWheel",
        ...point,
        deltaX: 0,
        deltaY,
      });
    const type = (text) => send("Input.insertText", { text });
    const compose = (text) =>
      send("Input.imeSetComposition", {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
    const screenshot = async (file) => {
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(file, Buffer.from(data, "base64"));
    };
    await send("Runtime.evaluate", {
      expression: `window.e2e = (${pageHelpers})()`,
    });
    /** Centre of an element, once it is still and uncovered. */
    const at = (selector, index = 0) =>
      until((s, i) => window.e2e.at(s, i), [selector, index], {
        label: selector,
      });
    const atText = (selector, text) =>
      until((s, t) => window.e2e.atText(s, t), [selector, text], {
        label: `${selector} "${text}"`,
      });
    const press = async (selector, index) => click(await at(selector, index));
    const pressText = async (selector, text) =>
      click(await atText(selector, text));
    return {
      send,
      run,
      until,
      key,
      mouse,
      click,
      wheel,
      type,
      compose,
      screenshot,
      at,
      atText,
      press,
      pressText,
      close: () => ws.close(),
    };
  }

  Object.assign(app, await attach((t) => t.url.includes("index.html")));
  app.popout = () => attach((t) => t.url === "about:blank");
  /** The settings of a plugin. Newer versions show them in their own window. */
  app.settings = async (id = plugins[0]) => {
    const own = await app.run((id) => {
      const { setting } = window.app;
      setting.open();
      setting.openTabById(id);
      return setting.activeTab.containerEl.ownerDocument !== document;
    }, id);
    return own ? app.popout() : app;
  };
  app.closeSettings = () => app.run(() => window.app.setting.close());
  app.stop = async () => {
    app.close?.();
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    await Promise.race([exited, sleep(4000)]);
    for (let i = 0; i < 10; i++) {
      try {
        rmSync(base, { recursive: true, force: true });
        break;
      } catch {
        await sleep(300); // Windows releases the profile files late.
      }
    }
  };

  try {
    await app.until(
      () =>
        typeof window.app !== "undefined" && window.app.workspace?.layoutReady,
      [],
      { timeout: 20000 },
    );
    // Community plugins stay off until the vault is trusted.
    await app.run(
      (id, mobile, language) => {
        localStorage.setItem(`enable-plugin-${id}`, "true");
        localStorage.setItem("language", language);
        // Both of them reload the window.
        setTimeout(
          () => (mobile ? window.app.emulateMobile(true) : location.reload()),
          0,
        );
      },
      VAULT_ID,
      mobile,
      language,
    );
    await sleep(500);
    await app.until(
      (ids) =>
        window.app?.workspace?.layoutReady &&
        ids.every((id) => window.app.plugins?.plugins?.[id]),
      [plugins],
      { timeout: 20000, label: "plugins loaded" },
    );
    // Properties decide groups and filters, so wait until all are indexed.
    await app.until(
      () => {
        const { vault, metadataCache } = window.app;
        return vault
          .getMarkdownFiles()
          .every((file) => metadataCache.getFileCache(file));
      },
      [],
      { timeout: 20000 + 20 * Object.keys(files).length, label: "metadata" },
    );
    await app.run(`window.e2e = (${pageHelpers})()`);
    const failure = errors.find((error) => error.startsWith("Plugin failure"));
    if (failure) throw new Error(failure);
    errors.length = 0;
  } catch (error) {
    await app.stop();
    throw error;
  }

  /** Opens a vault file in a tab: mode is "preview", "live" or "source". */
  app.open = async (file, { newTab = false, mode = "live", wait } = {}) => {
    await app.run(
      async (file, newTab, mode) => {
        const { workspace, vault } = window.app;
        const state =
          mode === "preview"
            ? { mode: "preview" }
            : { mode: "source", source: mode === "source" };
        await workspace
          .getLeaf(newTab ? "tab" : false)
          .openFile(vault.getFileByPath(file), { state });
      },
      file,
      newTab,
      mode,
    );
    if (wait)
      await app.until((s) => !!window.e2e.leaf()?.querySelector(s), [wait], {
        label: `${file}: ${wait}`,
      });
  };
  app.read = (file) => app.run((f) => window.app.vault.adapter.read(f), file);
  return app;
}

/** Runs inside the page and returns the helpers that the tests share. */
function pageHelpers() {
  const leaf = () =>
    document.querySelector(".mod-root .workspace-leaf.mod-active") ??
    document.querySelector(".mod-root .workspace-leaf");
  const view = () => leaf()?.querySelector(".cm-content")?.cmTile?.view;
  /** Null until the element has stopped moving and nothing covers it. */
  const settled = async (element) => {
    const before = element?.getBoundingClientRect();
    if (!before?.width) return null;
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
    const { x, y, width, height } = element.getBoundingClientRect();
    if (!element.isConnected || x !== before.x || y !== before.y) return null;
    const point = { x: x + Math.min(width / 2, 200), y: y + height / 2 };
    const hit = document.elementFromPoint(point.x, point.y);
    if (!element.contains(hit)) {
      const notice = hit?.closest(".notice");
      if (notice) notice.click();
      else element.scrollIntoView({ block: "center" });
      return null;
    }
    return point;
  };
  return {
    leaf,
    view,
    at: (selector, index = 0) =>
      settled(document.querySelectorAll(selector)[index]),
    atText: (selector, text) =>
      settled(
        [...document.querySelectorAll(selector)].find((e) =>
          e.textContent.includes(text),
        ),
      ),
  };
}

/** Small sequential runner: prints one line per case and fails at the end. */
export async function suite(name, options, cases) {
  // node tests/e2e/fold.mjs "slow click" runs one case, "!slow click" the rest.
  const [, skip, only] = /^(!?)(.*)$/.exec(process.argv[2] ?? "");
  const app = await start(options);
  let failed = 0;
  try {
    for (const [title, test] of Object.entries(cases)) {
      if (only && new RegExp(only).test(title) === !!skip) continue;
      const began = Date.now();
      try {
        app.errors.length = 0;
        const note = await test(app);
        if (app.errors.length)
          throw new Error(
            `console errors: ${app.errors.slice(0, 3).join(" | ")}`,
          );
        console.log(
          `ok   ${name}: ${title} (${Date.now() - began}ms)${note ? ` ${JSON.stringify(note)}` : ""}`,
        );
      } catch (error) {
        failed++;
        console.log(
          `FAIL ${name}: ${title}\n     ${String(error.message).split("\n").slice(0, 6).join("\n     ")}`,
        );
        if (process.env.E2E_SHOTS)
          await app
            .screenshot(
              path.join(
                process.env.E2E_SHOTS,
                `${name}-${title.replace(/\W+/g, "-")}.png`,
              ),
            )
            .catch(() => {});
      }
    }
  } finally {
    await app.stop();
  }
  process.exitCode = failed ? 1 : 0;
}

export function equal(actual, expected, message = "") {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${message} expected ${b}, got ${a}`);
}
export function ok(value, message) {
  if (!value) throw new Error(message);
}
