/**
 * The tokens this overlay serves: the overlay engine's registered topics
 * and lookup services, the calls that change them, the answers. Pure; the
 * page sends and reads (src/tokens/instance.ts).
 *
 * A token is two registrations (BRC-207; David Case, 2026-10-08): its topic
 * `tm_color_<assetId>` (judged by color-topic) and its lookup
 * `ls_color_<assetId>` (answered by color-lookup), the asset id
 * `<txid>_<vout>` (`<txid>_0` at output 0). Registered in that order,
 * deregistered in the reverse (`registerToken`, `deregisterToken`).
 *
 * skein next (plan-ox-port PX2/PX5; skein-overlay next CF1): root's requests to
 * the app's rows `/<app>/register` `{topic, program: "color-topic"}` — NO seed:
 * the registrant delivers the deploy afterwards, a submission of its BEEF under
 * the topic (src/overlay.ts `submitDeployToTopic`) — `/<app>/deregister`
 * `{topic}`, `/<app>/registerLookup` `{service, program: "color-lookup",
 * topics}`, `/<app>/deregisterLookup` `{service}`. Each answered `{fn, result:
 * {topic, active}}` / `{fn, result: {service, active}}`, or `{fn, error: {code,
 * message}}`. The registered sets are read from the app's read rows
 * `/<app>/listTopicManagers` and `/<app>/listLookupServiceProviders` (their
 * names; `topicsOfListing`, `lookupsOfListing`).
 */

export const DISCOVERY = "tm_color";
/** The role in the app's `programs` that judges a 1Color topic. */
export const PROGRAM = "color-topic";
/** The role in the app's `programs` that answers a token's lookup (`ls_color_<assetId>`). */
export const LOOKUP_PROGRAM = "color-lookup";
/** A token's topic and lookup: the prefix before its asset id (BRC-207). */
export const TOPIC_PREFIX = "tm_color_";
export const LOOKUP_PREFIX = "ls_color_";

export type Call =
  | { fn: "register"; args: { topic: string; program: string } }
  | { fn: "deregister"; args: { topic: string } }
  | { fn: "registerLookup"; args: { service: string; program: string; topics: string[] } }
  | { fn: "deregisterLookup"; args: { service: string } };

const TOKEN_TOPIC = /^tm_color_([0-9a-f]{64})_(0|[1-9]\d*)$/;

/**
 * A token's topic as typed: `tm_color_<assetId>`, `tm_color_<txid>_<vout>` for
 * every token (`tm_color_<txid>_0` a token deployed at output 0, any other
 * vout a BRC-161 token deployed there); 64 lowercase hex. The old
 * `tm_<txid>_<vout>` is no topic (no alias).
 */
export function tokenTopicOf(text: string): string {
  const t = text.trim();
  const m = TOKEN_TOPIC.exec(t);
  if (!m || Number(m[2]) > 0xffffffff) {
    throw new Error("a token's topic: tm_color_<txid>_<vout> (64 lowercase hex characters; tm_color_<txid>_0 at output 0)");
  }
  return t;
}

/** The asset id a token's topic names: `tm_color_<txid>_<vout>` → `<txid>_<vout>`. */
export function assetIdOf(topic: string): string {
  return tokenTopicOf(topic).slice(TOPIC_PREFIX.length);
}

/** The deploy txid a token's topic names: `tm_color_<txid>_<vout>` → `<txid>`. */
export function deployTxidOf(topic: string): string {
  return assetIdOf(topic).slice(0, 64);
}

/** A token's lookup service, beside its topic: `tm_color_<assetId>` → `ls_color_<assetId>`. */
export function lookupOf(topic: string): string {
  return LOOKUP_PREFIX + assetIdOf(topic);
}

/** Register a token's topic, judged by color-topic (skein next: no seed — the deploy is delivered after, `submitDeployToTopic`). */
export function register(topic: string): Call {
  const t = tokenTopicOf(topic);
  return { fn: "register", args: { topic: t, program: PROGRAM } };
}

/** Register a token's lookup `ls_color_<assetId>`, answered by color-lookup, hearing its topic (skein-overlay 0.11.0). */
export function registerLookup(topic: string): Call {
  const t = tokenTopicOf(topic);
  return { fn: "registerLookup", args: { service: lookupOf(t), program: LOOKUP_PROGRAM, topics: [t] } };
}

/** A token registered: its topic, then its lookup. */
export function registerToken(topic: string): Call[] {
  return [register(topic), registerLookup(topic)];
}

/** Deregister a topic. */
export function deregister(topic: string): Call {
  return { fn: "deregister", args: { topic } };
}

/** A token deregistered: the reverse of `registerToken`, its lookup, then its topic. */
export function deregisterToken(topic: string): Call[] {
  const t = tokenTopicOf(topic);
  return [{ fn: "deregisterLookup", args: { service: lookupOf(t) } }, deregister(t)];
}

/** The discovery topic switched on or off. */
export function discovery(on: boolean): Call {
  return on ? { fn: "register", args: { topic: DISCOVERY, program: PROGRAM } } : deregister(DISCOVERY);
}

/**
 * The registered topics color-topic judges, from the app's `listTopicManagers`
 * read (`{<name>: {name, shortDescription, …}}`): the discovery topic and
 * every token's topic, in the listing's order. Anything else (another app's
 * topic, a malformed name) is not this page's. Throws on a listing that is no
 * object.
 */
export function topicsOfListing(listing: unknown): string[] {
  if (!listing || typeof listing !== "object" || Array.isArray(listing)) throw new Error("the topic listing is not an object of topic managers");
  return Object.keys(listing).filter((t) => t === DISCOVERY || TOKEN_TOPIC.test(t));
}

/** The registered lookup services color-lookup answers, from `listLookupServiceProviders`: `ls_color` and every `ls_color_<assetId>`. */
export function lookupsOfListing(listing: unknown): string[] {
  if (!listing || typeof listing !== "object" || Array.isArray(listing)) throw new Error("the lookup listing is not an object of lookup services");
  return Object.keys(listing).filter((s) => s === "ls_color" || /^ls_color_[0-9a-f]{64}_(0|[1-9]\d*)$/.test(s));
}

export type Answer = { ok: true; topic: string; active: boolean } | { ok: false; message: string };
export type LookupAnswer = { ok: true; service: string; active: boolean } | { ok: false; message: string };

/** A register / deregister answer's `result` (`{topic, active}`) as the outcome of the call. */
export function answerOf(v: unknown): Answer {
  const r = (v ?? {}) as { topic?: unknown; active?: unknown };
  if (typeof r.topic === "string" && typeof r.active === "boolean") return { ok: true, topic: r.topic, active: r.active };
  return { ok: false, message: `an answer not in the register shape ({topic, active}): ${JSON.stringify(v)}` };
}

/** A registerLookup / deregisterLookup answer's `result` (`{service, active}`). */
export function lookupAnswerOf(v: unknown): LookupAnswer {
  const r = (v ?? {}) as { service?: unknown; active?: unknown };
  if (typeof r.service === "string" && typeof r.active === "boolean") return { ok: true, service: r.service, active: r.active };
  return { ok: false, message: `an answer not in the registerLookup shape ({service, active}): ${JSON.stringify(v)}` };
}
