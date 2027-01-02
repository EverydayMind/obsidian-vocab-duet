import {
  FuzzySuggestModal,
  prepareFuzzySearch,
  sortSearchResults,
  type App,
  type FuzzyMatch,
} from "obsidian";
import type { Ai } from "../ai";
import { AiError } from "../ai/formats";
import type { ListedModel } from "../ai/models";
import {
  connectionName,
  editableAddress,
  sameModel,
  type Connection,
} from "../ai/services";
import { t } from "../i18n";

interface Choice extends ListedModel {
  service: string;
  manual?: boolean;
}

interface Listing {
  connection: Connection;
  problem?: string;
  models?: ListedModel[];
  failed?: boolean;
}

export class ModelPicker extends FuzzySuggestModal<Choice> {
  private listings: Listing[];
  private status: HTMLElement;
  private closed = false;

  constructor(
    app: App,
    private ai: Ai,
    private picked: () => void = () => {},
  ) {
    super(app);
    this.setPlaceholder(t("searchModels"));
    this.limit = Infinity;
    this.emptyStateText = t("noModels");
    this.listings = ai.connections().map((connection) => {
      const problem = ai.problem(connection);
      return { connection: { ...connection }, problem: problem && t(problem) };
    });
    this.status = this.inputEl.ownerDocument.createElement("div");
    this.status.addClass("vocab-duet-model-status");
    this.status.setAttribute("role", "status");
    this.resultContainerEl.before(this.status);
  }

  override open(): void {
    super.open();
    this.refresh();
    for (const listing of this.listings) {
      if (!listing.problem) void this.load(listing);
    }
  }

  override onClose(): void {
    this.closed = true;
    super.onClose();
  }

  private async load(listing: Listing): Promise<void> {
    try {
      listing.models = await this.ai.models(listing.connection);
    } catch (error) {
      listing.failed = true;
      listing.problem =
        error instanceof AiError ? error.message : t("modelListFailed");
    }
    if (!this.closed) this.refresh();
  }

  private refresh(): void {
    this.status.empty();
    for (const { connection, problem } of this.listings) {
      if (problem)
        this.status.createDiv({
          text: `${connectionName(connection)} · ${problem}`,
        });
    }
    if (this.listings.some(({ models, problem }) => !models && !problem))
      this.status.createDiv({ text: t("loadingModels") });
    this.inputEl.dispatchEvent(new Event("input"));
  }

  override getItems(): Choice[] {
    const remote = this.listings.flatMap(({ connection, models }) =>
      (models ?? []).map((model) => this.choice(model, connection)),
    );
    const recent = this.ai.recent.flatMap((model) => {
      const listing = this.listings.find(
        ({ connection }) => connection.id === model.connection,
      );
      if (!listing || (listing.problem && !listing.failed)) return [];
      const match = remote.find((item) => sameModel(item, model));
      if (match) return [match];
      return listing.connection.kind === "chatgpt"
        ? []
        : [this.choice(model, listing.connection)];
    });
    return [
      ...recent,
      ...remote.filter(
        (model) => !recent.some((item) => sameModel(item, model)),
      ),
    ];
  }

  private choice(model: ListedModel, connection: Connection): Choice {
    return { ...model, service: connectionName(connection) };
  }

  override getItemText(item: Choice): string {
    return `${item.name} ${item.id} ${item.service}`;
  }

  override getSuggestions(query: string): FuzzyMatch<Choice>[] {
    const id = query.trim();
    const search = id && prepareFuzzySearch(id);
    const matches = this.getItems().flatMap((item) => {
      const match = search
        ? search(this.getItemText(item))
        : { score: 0, matches: [] };
      return match ? [{ item, match }] : [];
    });
    if (!id) return matches;
    sortSearchResults(matches);
    const manual = this.listings.flatMap(
      ({ connection, problem, failed, models }) => {
        if (
          connection.kind === "chatgpt" ||
          (problem && !failed) ||
          (!failed &&
            models &&
            matches.some(
              ({ item }) =>
                !editableAddress(connection.kind) ||
                (item.connection === connection.id && item.id === id),
            ))
        )
          return [];
        const item = {
          ...this.choice(
            { connection: connection.id, id, name: id },
            connection,
          ),
          manual: true,
        };
        return [{ item, match: { score: 0, matches: [] } }];
      },
    );
    return [...matches, ...manual];
  }

  override renderSuggestion(
    { item }: FuzzyMatch<Choice>,
    el: HTMLElement,
  ): void {
    el.createDiv({
      text: item.manual
        ? `"${item.id}" ${t("useModelId")} · ${item.service}`
        : item.name,
    });
    if (!item.manual)
      el.createDiv({
        cls: "suggestion-note",
        text: [item.service, item.id, item.price].filter(Boolean).join(" · "),
      });
  }

  override onChooseItem(item: Choice): void {
    if (!this.ai.connections().some(({ id }) => id === item.connection)) return;
    const { connection, id, name, reasons } = item;
    this.ai.select({ connection, id, name, reasons });
    this.picked();
  }
}
