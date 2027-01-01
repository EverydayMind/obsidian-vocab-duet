import type { App } from "obsidian";
import { AiError } from "../formats";
import { array, json, object, string, type Http } from "../http";
import { openCallback } from "./loopback";
import {
  authorization,
  callbackClient,
  planScope,
  revoke,
  secretId,
  SessionEnded,
  tokens,
  verifyIdToken,
} from "./oauth";

interface Session {
  id: string;
  accessToken: string;
  refreshToken?: string;
  obtainedAt: number;
  expiresAt: number;
  scopes: string[];
}

interface Account {
  clientId: string;
  subject: string;
  email?: string;
  session?: Session;
}

interface RecordData {
  version: 1;
  hostId: string;
  welcomed?: boolean;
  account?: Account;
}

function readSession(value: unknown): Session | undefined {
  const { id, accessToken, refreshToken, obtainedAt, expiresAt, scopes } =
    object(value);
  if (
    typeof id !== "string" ||
    !id ||
    typeof accessToken !== "string" ||
    !accessToken ||
    typeof obtainedAt !== "number" ||
    !Number.isFinite(obtainedAt) ||
    typeof expiresAt !== "number" ||
    !Number.isFinite(expiresAt)
  )
    return;
  return {
    id,
    accessToken,
    refreshToken: string(refreshToken) || undefined,
    obtainedAt,
    expiresAt,
    scopes: array(scopes).filter(
      (scope): scope is string => typeof scope === "string",
    ),
  };
}

function live(session?: Session): session is Session {
  return (
    !!session && (!!session.refreshToken || session.expiresAt > Date.now())
  );
}

function allowed(session: Session): boolean {
  return session.scopes.includes(planScope);
}

export class ChatGpt {
  private attempt?: AbortController;
  private pendingClient?: { id: string; switching: boolean };
  private unsavedSession?: string;
  private disposed = false;

  constructor(
    private secrets: App["secretStorage"],
    private http: Http,
    private changed: () => void,
  ) {}

  private read(): RecordData | undefined {
    try {
      const { version, hostId, welcomed, account } = json(
        this.secrets.getSecret(secretId) ?? "",
      );
      if (version !== 1 || typeof hostId !== "string" || !hostId) return;
      const { clientId, subject, email, session } = object(account);
      return {
        version,
        hostId,
        welcomed: welcomed === true,
        account:
          typeof clientId === "string" &&
          clientId &&
          typeof subject === "string" &&
          subject
            ? {
                clientId,
                subject,
                email: string(email) || undefined,
                session: readSession(session),
              }
            : undefined,
      };
    } catch {
      return undefined;
    }
  }

  private save(record: RecordData): void {
    try {
      this.secrets.setSecret(secretId, JSON.stringify(record));
    } catch {
      throw new AiError("signInNeeded");
    }
  }

  private async locked<T>(work: () => Promise<T>): Promise<T> {
    return navigator.locks.request(secretId, work);
  }

  view() {
    const record = this.read();
    const account = record?.account;
    const signedIn =
      live(account?.session) && account.session.id !== this.unsavedSession;
    return {
      signingIn: !!this.attempt,
      registered: !!account,
      signedIn,
      allowed: signedIn && !!account?.session && allowed(account.session),
      email: signedIn ? account?.email : undefined,
    };
  }

  async signIn(mode: "continue" | "consent" | "switch"): Promise<boolean> {
    if (this.disposed || this.attempt) return false;
    const attempt = new AbortController();
    this.attempt = attempt;
    const signal = attempt.signal;
    try {
      const record = await this.locked(async () => {
        signal.throwIfAborted();
        const existing = this.read();
        if (existing) return existing;
        const record: RecordData = {
          version: 1,
          hostId: `urn:uuid:${crypto.randomUUID()}`,
        };
        this.save(record);
        return record;
      });
      const switching = mode === "switch";
      const account = switching ? undefined : record.account;
      const pending = this.pendingClient;
      const client =
        account?.clientId ??
        (pending?.switching === switching ? pending.id : undefined);
      this.pendingClient = undefined;
      const callback = await openCallback(signal, client);
      try {
        const auth = await authorization(
          callback,
          record.hostId,
          { clientId: client, email: account?.email },
          mode === "consent",
        );
        signal.throwIfAborted();
        window.open(auth.url, "_blank");
        const params = await callback.result;
        signal.throwIfAborted();
        if (params.get("error") === "access_denied") return false;
        const clientId = callbackClient(params, client);
        const code = params.get("code");
        if (!clientId || !code || params.has("error"))
          throw new AiError("signInFailed");
        const received = await tokens(this.http, {
          grant_type: "authorization_code",
          client_id: clientId,
          code,
          code_verifier: auth.verifier,
          redirect_uri: callback.url,
        }).catch((error: unknown) => {
          if (!account && !signal.aborted && !client)
            this.pendingClient = { id: clientId, switching };
          throw error;
        });
        signal.throwIfAborted();
        const identity = await verifyIdToken(
          this.http,
          received.idToken,
          clientId,
          auth.nonce,
          signal,
        );
        if (account && account.subject !== identity.subject)
          throw new AiError("signInFailed");
        const { idToken: _idToken, ...session } = received;
        await this.locked(async () => {
          signal.throwIfAborted();
          const latest = this.read();
          if (
            !latest ||
            latest.hostId !== record.hostId ||
            latest.account?.clientId !== record.account?.clientId ||
            latest.account?.subject !== record.account?.subject ||
            latest.account?.session?.id !== record.account?.session?.id
          )
            throw new AiError("signInFailed");
          latest.account = {
            clientId,
            ...identity,
            email: identity.email ?? account?.email,
            session: {
              ...session,
              id: crypto.randomUUID(),
              scopes: session.scopes ?? [],
            },
          };
          this.save(latest);
        });
        this.changed();
        return true;
      } finally {
        callback.close();
      }
    } catch (error) {
      if (signal.aborted) return false;
      throw error instanceof AiError ? error : new AiError("signInFailed");
    } finally {
      this.attempt = undefined;
    }
  }

  cancelSignIn(): void {
    this.attempt?.abort();
  }

  dispose(): void {
    this.disposed = true;
    this.cancelSignIn();
  }

  async welcome(): Promise<boolean> {
    return this.locked(async () => {
      const record = this.read();
      const session = record?.account?.session;
      if (!record || record.welcomed || !live(session) || !allowed(session))
        return false;
      record.welcomed = true;
      this.save(record);
      return true;
    });
  }

  /** `forget` also deletes the account that a new sign-in would reuse. */
  async signOut(forget = false): Promise<boolean> {
    this.cancelSignIn();
    this.pendingClient = undefined;
    return this.locked(async () => {
      const record = this.read();
      const account = record?.account;
      if (!record || !account) return true;
      const { session } = account;
      delete account.session;
      if (forget) delete record.account;
      this.save(record);
      this.changed();
      return session
        ? revoke(this.http, account.clientId, session.refreshToken)
        : true;
    });
  }

  private available() {
    const record = this.read();
    const account = record?.account;
    if (
      this.disposed ||
      !account ||
      !live(account.session) ||
      account.session.id === this.unsavedSession
    )
      throw new SessionEnded();
    if (!allowed(account.session)) throw new AiError("planPermission");
    return { clientId: account.clientId, session: account.session };
  }

  private replace(session: Session, replacement?: Session): void {
    const latest = this.read();
    if (
      !latest?.account ||
      latest.account.session?.id !== session.id ||
      latest.account.session.accessToken !== session.accessToken ||
      latest.account.session.refreshToken !== session.refreshToken ||
      latest.account.session.obtainedAt !== session.obtainedAt
    )
      throw new SessionEnded();
    latest.account.session = replacement;
    try {
      this.save(latest);
    } catch (error) {
      this.unsavedSession = session.id;
      this.changed();
      throw error;
    }
    if (!replacement || !allowed(replacement)) this.changed();
  }

  async acquire(rejected?: Session): Promise<Session> {
    const observed = this.available().session;
    if (
      rejected &&
      (observed.id !== rejected.id || Date.now() - rejected.obtainedAt <= 60000)
    ) {
      this.replace(rejected);
      throw new SessionEnded();
    }
    if (
      !rejected &&
      observed.expiresAt - Date.now() > (observed.refreshToken ? 120000 : 0)
    )
      return observed;
    return this.locked(async () => {
      const { clientId, session } = this.available();
      if (session.id !== observed.id) throw new SessionEnded();
      const previous = rejected ?? observed;
      if (
        (session.obtainedAt !== previous.obtainedAt ||
          session.accessToken !== previous.accessToken) &&
        session.expiresAt > Date.now()
      )
        return session;
      if (!session.refreshToken) throw new SessionEnded();
      const refreshed = await tokens(this.http, {
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: session.refreshToken,
      }).catch((error: unknown) => {
        if (error instanceof SessionEnded) this.replace(session);
        throw error;
      });
      const { idToken: _idToken, ...fields } = refreshed;
      const replacement = {
        ...fields,
        id: session.id,
        scopes: fields.scopes ?? session.scopes,
      };
      this.replace(session, replacement);
      if (!allowed(replacement)) throw new AiError("planPermission");
      return replacement;
    });
  }

  async request<T extends { status: number }>(
    send: (key: string) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const session = await this.acquire();
    signal?.throwIfAborted();
    if (this.available().session.id !== session.id) throw new SessionEnded();
    const reply = await send(session.accessToken);
    if (reply.status !== 401) return reply;
    signal?.throwIfAborted();
    const renewed = await this.acquire(session);
    signal?.throwIfAborted();
    if (this.available().session.id !== renewed.id) throw new SessionEnded();
    const last = await send(renewed.accessToken);
    if (last.status === 401) this.replace(renewed);
    return last;
  }
}
