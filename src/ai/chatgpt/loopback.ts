import { Platform } from "obsidian";
import { t } from "../../i18n";
import { AiError } from "../formats";
import { callbackClient, random } from "./oauth";

interface Incoming {
  method?: string;
  headers: { host?: string };
  url?: string;
}

interface Outgoing {
  writeHead(status: number, headers: Record<string, string>): void;
  end(text: string): void;
}

interface Server {
  listen(port: number, host: string, ready: () => void): void;
  address(): { port: number } | null;
  once(event: "error", listener: () => void): void;
  close(): void;
  closeAllConnections(): void;
}

interface DesktopHttp {
  createServer(handle: (request: Incoming, response: Outgoing) => void): Server;
}

/** Obsidian on a computer. Its types do not name this function. */
interface DesktopWindow {
  require(module: "http"): DesktopHttp;
}

const path = "/auth/callback";

export function callbackParams(
  request: Incoming,
  host: string,
  state: string,
  clientId?: string,
): URLSearchParams | undefined {
  const { method, headers, url } = request;
  if (
    method !== "GET" ||
    headers.host !== host ||
    !url?.startsWith(path + "?") ||
    url.length > 8192 ||
    url.includes("#")
  )
    return;
  const params = new URLSearchParams(url.slice(path.length + 1));
  const code = params.getAll("code");
  const error = params.getAll("error");
  if (
    params.getAll("state").length !== 1 ||
    params.get("state") !== state ||
    code.length > 1 ||
    error.length > 1 ||
    code.length + error.length !== 1
  )
    return;
  if (error[0] || (code[0] && callbackClient(params, clientId))) return params;
}

export async function openCallback(signal: AbortSignal, clientId?: string) {
  if (!Platform.isDesktop) throw new AiError("desktopOnly");
  const http = (window as unknown as DesktopWindow).require("http");
  signal.throwIfAborted();
  const state = random();
  let host = "";
  let settled = false;
  let resolve!: (value: URLSearchParams) => void;
  let reject!: (error: Error) => void;
  const result = new Promise<URLSearchParams>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  void result.catch(() => {});
  const server = http.createServer((request, response) => {
    const params =
      host && !settled
        ? callbackParams(request, host, state, clientId)
        : undefined;
    response.writeHead(params ? 200 : 400, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      Connection: "close",
    });
    response.end(t(params ? "callbackReceived" : "callbackInvalid"));
    if (params) {
      close();
      resolve(params);
    }
  });

  const close = () => {
    if (settled) return;
    settled = true;
    window.clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    server.close();
  };
  const cancel = () => {
    if (settled) return;
    close();
    server.closeAllConnections();
    reject(new AiError("signInFailed"));
  };
  const timer = window.setTimeout(cancel, 600000);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const started = new Promise<void>((resolve) => {
      server.once("error", cancel);
      server.listen(0, "127.0.0.1", () => {
        if (settled) server.close();
        resolve();
      });
    });
    await Promise.race([started, result]);
    signal.throwIfAborted();
    const address = server.address();
    if (!address) throw new AiError("signInFailed");
    host = `127.0.0.1:${address.port}`;
    return { url: `http://${host}${path}`, state, result, close: cancel };
  } catch (error) {
    cancel();
    throw error;
  }
}
