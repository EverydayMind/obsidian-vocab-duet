import { isKorean, t } from "../i18n";
import { AiError, httpError } from "./formats";
import { array, json, object, string, successful, type Http } from "./http";
import { addressOf, headersFor, type Connection, type Model } from "./services";

export interface ListedModel extends Model {
  price?: string;
}

const nonText =
  /(?:^|[-_/:.])(?:embed|embedding|embeddings|tts|whisper|transcribe|speech|audio|realtime|image|imagen|dall-e|veo|sora|video|moderation|rerank|live)(?:$|[-_/:.])/iu;

function price(value: unknown): string | undefined {
  const { prompt, completion } = object(value);
  if (!string(prompt).trim() || !string(completion).trim()) return;
  const prices = [Number(prompt) * 1000000, Number(completion) * 1000000];
  if (!prices.every((amount) => Number.isFinite(amount) && amount >= 0)) return;
  if (prices.every((amount) => amount === 0)) return t("free");
  return (
    prices
      .map(
        (amount) =>
          "$" +
          (amount < 0.1 ? Number(amount.toPrecision(2)) : amount.toFixed(2)),
      )
      .join(" / ") + (isKorean() ? " (100만 토큰)" : " (per million tokens)")
  );
}

function reasons(value: unknown): boolean {
  const {
    mandatory,
    default_enabled: enabled,
    default_effort: effort,
  } = object(value);
  return (mandatory === true || enabled === true) && effort !== "minimal";
}

function listed(connection: Connection, value: unknown): ListedModel[] {
  const raw = object(value);
  const { kind } = connection;
  let id = string(kind === "chatgpt" ? raw.slug : raw.id).trim();
  if (kind === "gemini") id = id.replace(/^models\//u, "");
  if (!id || (kind === "chatgpt" && raw.visibility !== "list")) return [];
  if (kind === "openrouter") {
    if (!array(object(raw.architecture).output_modalities).includes("text"))
      return [];
  } else if (nonText.test(id)) return [];
  const name =
    string(kind === "openrouter" ? raw.name : raw.display_name).trim() || id;
  return [
    {
      connection: connection.id,
      id,
      name,
      ...(kind === "openrouter"
        ? { price: price(raw.pricing), reasons: reasons(raw.reasoning) }
        : {}),
    },
  ];
}

export async function listModels(
  http: Http,
  connection: Connection,
  key: string,
): Promise<ListedModel[]> {
  const { kind } = connection;
  const models = new Map<string, ListedModel>();
  const pages = new Set<string>();
  let after = "";
  do {
    const url = new URL(addressOf(connection) + "/models");
    if (kind === "anthropic") {
      url.searchParams.set("limit", "1000");
      if (after) url.searchParams.set("after_id", after);
    }
    const response = await http({
      url: url.href,
      headers: headersFor(connection, key),
    });
    const value = json(response.text);
    if (!successful(response.status) || value.error)
      throw httpError(kind, response.status, response.text, key);
    const entries = value[kind === "chatgpt" ? "models" : "data"];
    if (!Array.isArray(entries)) throw new AiError("modelListFailed");
    for (const entry of entries as unknown[]) {
      for (const model of listed(connection, entry)) {
        if (!models.has(model.id)) models.set(model.id, model);
      }
    }
    after = "";
    if (kind === "anthropic" && value.has_more === true) {
      after = string(value.last_id);
      if (!after || pages.has(after)) throw new AiError("modelListFailed");
      pages.add(after);
    }
  } while (after);
  return [...models.values()];
}

interface CacheEntry {
  credential: string;
  expires: number;
  pending: Promise<ListedModel[]>;
}

export class ModelCache {
  private entries = new Map<string, CacheEntry>();

  clear(id: string): void {
    this.entries.delete(id);
  }

  load(
    id: string,
    credential: string,
    fetch: () => Promise<ListedModel[]>,
  ): Promise<ListedModel[]> {
    const previous = this.entries.get(id);
    if (previous?.credential === credential && previous.expires > Date.now())
      return previous.pending;
    const entry: CacheEntry = {
      credential,
      expires: Infinity,
      pending: fetch()
        .then((models) => {
          entry.expires = Date.now() + 600000;
          return models;
        })
        .catch((error: unknown) => {
          if (this.entries.get(id) === entry) this.clear(id);
          throw error;
        }),
    };
    this.entries.set(id, entry);
    return entry.pending;
  }
}
