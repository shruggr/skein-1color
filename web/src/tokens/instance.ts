/**
 * The instance, read and changed by root, on skein next (plan-ox-port PX5): no
 * explorer, no messages, no skein checkout — the app's rows.
 *
 * - **A change** is root's request to one of the app's request rows (role
 *   root; skein-1color next etc/app.json): `POST <base>/<app>/register`
 *   `{topic, program}` (no seed: the registrant delivers the deploy after),
 *   `/<app>/registerLookup` `{service, program, topics}`, `/<app>/deregister`
 *   `{topic}`, `/<app>/deregisterLookup` `{service}` — the body dag-cbor,
 *   BRC-104-signed by the connected wallet (`@bsv/sdk` AuthFetch, its handshake
 *   under the base's `/@<handle>` prefix when it has one). The handler's
 *   answer is dag-cbor `{fn, result: {topic, active} | {service, active}}`
 *   (200) or `{fn, error: {code, message}}` (400); a sender who does not hold
 *   root is refused by the host, JSON `{status: "error", code: "ERR_FORBIDDEN",
 *   description}` (403). AuthFetch hands the page no content-type: the answer
 *   is read from its bytes (`answerBody`).
 * - **The registered sets** are the app's read rows (anyone, plain GET, JSON):
 *   `/<app>/listTopicManagers` and `/<app>/listLookupServiceProviders`, each
 *   `{<name>: {name, shortDescription, …}}` (BRC-24/BRC-88's listings) — the
 *   names only are read (`list.ts` `topicsOfListing`, `lookupsOfListing`).
 */
import { AuthFetch, type WalletInterface } from "@bsv/sdk";
import * as dagCbor from "@ipld/dag-cbor";
import type { Call } from "./list";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** A row's refusal: the HTTP status and the code its answer names. */
export class RowError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "RowError";
  }
}

/**
 * The fetch the instance's AuthFetch uses: AuthFetch keeps one session per
 * origin and shakes hands at `<origin>/.well-known/auth`; an instance under a
 * path prefix (`<origin>/@<handle>`) takes its handshake at
 * `<prefix>/.well-known/auth`. `fetchFn`: the browser's fetch, bound, unless a
 * test passes its own.
 */
export function prefixFetch(base: string, fetchFn?: Fetch): Fetch {
  const u = new URL(base);
  const prefix = u.pathname.replace(/\/+$/, "");
  const f: Fetch = fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  if (!prefix) return f;
  return (input, init) => {
    const w = new URL(input);
    if (w.origin === u.origin && w.pathname === "/.well-known/auth") w.pathname = `${prefix}/.well-known/auth`;
    return f(w.href, init);
  };
}

/** A row's answer body (no content-type): dag-cbor when it is a CBOR map, else JSON, else `{description: <text>}`. */
export function answerBody(bytes: Uint8Array): Record<string, unknown> {
  if (bytes.length > 0 && bytes[0]! >= 0xa0 && bytes[0]! <= 0xbf) {
    try {
      const v = dagCbor.decode(bytes);
      if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch { /* not dag-cbor: below */ }
  }
  const text = new TextDecoder().decode(bytes);
  try {
    const v = JSON.parse(text);
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch { /* not JSON */ }
  return { description: text };
}

export class Instance {
  readonly af: AuthFetch;
  readonly base: string;
  private readonly plain: Fetch;

  constructor(wallet: WalletInterface, base: string, o: { fetch?: Fetch } = {}) {
    this.base = base.replace(/\/+$/, "");
    this.plain = o.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.af = new AuthFetch(wallet, undefined, undefined, undefined, {}, prefixFetch(this.base, o.fetch) as typeof fetch);
  }

  /** The instance's signed fetch (its AuthFetch) as a `Fetch`. */
  signed(): Fetch {
    return (url, init) => this.af.fetch(url, init as Parameters<AuthFetch["fetch"]>[1]) as Promise<Response>;
  }

  /**
   * Root's call: `POST <base>/<app>/<fn>`, body dag-cbor `args`, signed. → the
   * answer's `result`; a refusal throws `RowError` (the app's `{fn, error:
   * {code, message}}`, or the host's `{code, description}`).
   */
  async call(app: string, c: Call): Promise<unknown> {
    const url = `${this.base}/${app}/${c.fn}`;
    const r = await this.af.fetch(url, { method: "POST", headers: { "content-type": "application/cbor" }, body: dagCbor.encode(c.args) });
    const v = answerBody(new Uint8Array(await r.arrayBuffer()));
    if (r.status === 200 && "result" in v) return v.result;
    const e = (v.error ?? {}) as { code?: unknown; message?: unknown };
    const code = String(e.code ?? v.code ?? `HTTP ${r.status}`);
    const text = String(e.message ?? v.description ?? "");
    throw new RowError(r.status, code, r.status === 403 ? `${c.fn}: your key does not hold root on this skein (${code})` : `${c.fn}: HTTP ${r.status} ${code}${text ? ` ${text}` : ""}`);
  }

  /** A read row's JSON (plain GET, anyone). */
  async read(path: string): Promise<unknown> {
    const r = await this.plain(`${this.base}${path}`, { method: "GET" });
    const text = await r.text();
    if (r.status !== 200) throw new Error(`GET ${path}: HTTP ${r.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  }

  /** The app's registered (and configured) topic managers' listing: `GET <base>/<app>/listTopicManagers`. */
  topicListing(app: string): Promise<unknown> {
    return this.read(`/${app}/listTopicManagers`);
  }

  /** The app's lookup services' listing: `GET <base>/<app>/listLookupServiceProviders`. */
  lookupListing(app: string): Promise<unknown> {
    return this.read(`/${app}/listLookupServiceProviders`);
  }
}
