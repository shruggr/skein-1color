/**
 * The tokens this overlay serves: root's page (the key holding root on the
 * instance, shruggr/skein#143). Reads the overlay engine's registered topics
 * and lookups (skein next: the app's read rows `/<app>/listTopicManagers` and
 * `/<app>/listLookupServiceProviders`), and changes them by root's signed
 * requests to the app's rows (`/<app>/register`, `/<app>/registerLookup`,
 * `/<app>/deregisterLookup`, `/<app>/deregister`, role root; src/tokens/
 * instance.ts). A token is two registrations (BRC-207; David Case,
 * 2026-10-08): `register` of its topic `tm_color_<assetId>`, then
 * `registerLookup` of `ls_color_<assetId>`; deregistering reverses both. Each
 * token shows its symbol and icon from its deploy (the read `/<app>/tokens`:
 * the icon by its `iconUrl`, 0.14.0).
 * skein next (skein-overlay CF1): a register carries no seed. Once the topic is
 * registered the page DELIVERS the token's deploy: its BEEF from the discovery
 * lookup, else the wallet's copy, submitted under the topic at the host root
 * (src/overlay.ts `submitDeployToTopic`; the public `/submit` row judges it at
 * once — refused 422 when it cannot decide). "Submit deploy to this overlay"
 * delivers it again on demand. The lookup goes signed, through the instance's
 * BRC-104 client; the submit is a plain `fetch`, unsigned (shruggr/skein#135).
 *
 * Market and validator are not switches (skein-overlay 0.12.0; David,
 * 2026-10-09: every skein is a market and a validator from install, always):
 * registering a token starts both for it, deregistering stops them. The page
 * says so and offers no switch.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useWallet } from "@1sat/react";
import { mount } from "../shell";
import { Id, Ids } from "../Id";
import { whereOf } from "../where";
import { Instance } from "./instance";
import { appBaseOf, hostRootOf, listTokens, submitDeployToTopic, type Listed, type Submitted } from "../overlay";
import { DISCOVERY, answerOf, deregisterToken, discovery, lookupAnswerOf, lookupOf, lookupsOfListing, register, registerToken, topicsOfListing, type Call } from "./list";

const where = whereOf(location.href);

function TokensPage() {
  const { wallet, status } = useWallet();
  const inst = useMemo(() => (wallet && status === "connected" && where ? new Instance(wallet, where.base) : undefined), [wallet, status]);
  const [topics, setTopics] = useState<string[]>();
  const [readErr, setReadErr] = useState("");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  const [topic, setTopic] = useState("");
  const [lookups, setLookups] = useState<string[]>([]);
  const [listed, setListed] = useState<Map<string, Listed>>(new Map());

  const load = useCallback(async () => {
    if (!inst || !where) return;
    try {
      setTopics(topicsOfListing(await inst.topicListing(where.app)));
      setLookups(lookupsOfListing(await inst.lookupListing(where.app)));
      setReadErr("");
    }
    catch (e) { setTopics(undefined); setReadErr((e as Error).message); }
    // The deploys' display fields (a read; a page without them still works).
    try { setListed(new Map((await listTokens(appBaseOf(where))).map((t) => [t.topic, t]))); } catch { /* none shown */ }
  }, [inst]);
  useEffect(() => { void load(); }, [load]);

  /** The token's deploy delivered under its topic (skein next: after its register, no seed): from the discovery lookup, or the wallet's copy. */
  async function submitDeploy(t: string, prefix = ""): Promise<{ ok: boolean; text: string }> {
    if (!where || !inst) return { ok: false, text: where ? "no wallet connected" : "no app" };
    try {
      const r: Submitted = await submitDeployToTopic(hostRootOf(where), t, wallet ?? undefined, inst.signed());
      const from = r.via === "lookup" ? "from the discovery lookup" : "from your wallet (the discovery lookup had none)";
      return { ok: true, text: `${prefix}deploy delivered ${from} under ${r.topics.join(", ")}: ${r.answer}.` };
    } catch (e) { return { ok: false, text: `${prefix}deploy not delivered: ${(e as Error).message}` }; }
  }

  /**
   * Root's calls, in order, each answered before the next: a token's register (its topic, then its
   * lookup, then its deploy delivered), its deregister (its lookup, then its topic), or one call (the
   * discovery switch). The first refusal stops the rest.
   */
  async function run(label: string, cs: Call[]) {
    if (!inst || !where) return;
    setBusy(label); setNote(undefined);
    const said: string[] = [];
    let ok = true;
    let registered: string | undefined;
    try {
      for (const c of cs) {
        const v = await inst.call(where.app, c);
        if (c.fn === "registerLookup" || c.fn === "deregisterLookup") {
          const a = lookupAnswerOf(v);
          if (!a.ok) { ok = false; said.push(a.message); break; }
          said.push(`${a.service}: ${a.active ? "registered" : "not registered"}`);
          continue;
        }
        const a = answerOf(v);
        if (!a.ok) { ok = false; said.push(a.message); break; }
        said.push(`${a.topic}: ${a.active ? "registered" : "not registered"}`);
        if (a.active && c.fn === "register" && a.topic !== DISCOVERY) registered = a.topic;
      }
    } catch (e) { ok = false; said.push((e as Error).message); }
    if (ok && registered) {
      setBusy(`${registered}:submit`);
      const s = await submitDeploy(registered, `${registered}: `);
      setNote({ ok: s.ok, text: [...said, s.text].join("; ") });
    } else setNote({ ok, text: said.join("; ") });
    setBusy("");
    await load();
  }

  async function resubmit(t: string) {
    setBusy(`submit:${t}`); setNote(undefined);
    setNote(await submitDeploy(t, `${t}: `));
    setBusy("");
  }

  if (!where) return <p className="bad">This page is served at <code>/&lt;app&gt;/color/tokens/</code>; its URL names no app.</p>;
  let idProblem = "";
  try { register(topic); } catch (e) { idProblem = (e as Error).message; }
  const tokenTopics = (topics ?? []).filter((t) => t !== DISCOVERY);
  const discoveryOn = topics?.includes(DISCOVERY) ?? false;

  return (
    <>
      <h1>Tokens on this overlay</h1>
      <p className="mut small">The overlay serves only the tokens registered with it, each a topic <code>tm_color_&lt;assetId&gt;</code> and its lookup <code>ls_color_&lt;assetId&gt;</code> (BRC-207), the asset id the token's id: <code>&lt;txid&gt;_0</code> for a token deployed at output 0, <code>&lt;txid&gt;_&lt;vout&gt;</code> for a BRC-161 token at another output. The deploy page shows the topic of a new token. Changing it is root's (the key that claimed the instance, or one root granted): signed requests from your wallet to the rows <code>/{where.app}/register</code> and <code>/{where.app}/registerLookup</code> of <code>{where.base}</code>; once registered, the token's deploy is delivered to the topic.</p>
      {status !== "connected" && <p className="mut">Connect the wallet holding root on this skein.</p>}
      {readErr && <p className="status bad">The list: <Ids text={readErr} /></p>}
      {inst && (
        <>
          <div className="card">
            <h2>Register a topic</h2>
            <form className="row" onSubmit={(e) => { e.preventDefault(); if (!idProblem) void run("register", registerToken(topic)); }}>
              <input type="text" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="tm_color_<txid>_<vout>" />
              <button type="submit" className="go" disabled={!!busy || !!idProblem}>{busy === "register" ? "Registering…" : "Register"}</button>
            </form>
            {topic && idProblem && <p className="mut small">{idProblem}</p>}
          </div>
          <div className="card">
            <h2>Registered tokens</h2>
            {topics === undefined ? <p className="mut small">{readErr ? "Not read." : "Reading…"}</p> : tokenTopics.length === 0 ? <p className="mut small">None.</p> : (
              <table>
                <thead><tr><th></th><th>topic</th><th>lookup</th><th></th></tr></thead>
                <tbody>
                  {tokenTopics.map((t) => (
                    <tr key={t}>
                      <td><TokenIcon t={listed.get(t)} /></td>
                      <td><Id value={t} /></td>
                      <td>{lookups.includes(lookupOf(t)) ? <Id value={lookupOf(t)} /> : <span className="mut small" title="Register the token again to register its lookup">not registered</span>}</td>
                      <td>
                        <button type="button" disabled={!!busy} onClick={() => void resubmit(t)} title="The token's deploy, from the discovery lookup or your wallet, submitted under this topic">{busy === `submit:${t}` ? "Submitting…" : "Submit deploy to this overlay"}</button>{" "}
                        <button type="button" disabled={!!busy} onClick={() => void run(t, deregisterToken(t))}>{busy === t ? "Deregistering…" : "Deregister"}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="card">
            <h2>Discovery</h2>
            <label className="inline">
              <input type="checkbox" checked={discoveryOn} disabled={!!busy || topics === undefined} onChange={(e) => void run("discovery", [discovery(e.target.checked)])} />
              Serve <code>{DISCOVERY}</code>: every token's deploy output, so the metadata each token was deployed with can be found (lookup <code>ls_color</code>: BRC-207 <code>color-admission</code> of a deploy over <code>tm_color</code>).
            </label>
          </div>
          <p className="mut small">This overlay is a market and a validator for every registered token, always: registering a token starts both (the beats on <code>tm_color_&lt;assetId&gt;-live</code>), deregistering stops them.</p>
          {busy && <p className="status wait">{busy.startsWith("submit:") || busy.endsWith(":submit") ? "Submitting the deploy…" : "Sent; waiting for the answer…"}</p>}
          {note && <p className={`status ${note.ok ? "ok" : "bad"}`}><Ids text={note.text} /></p>}
        </>
      )}
    </>
  );
}

/** A token's icon and symbol from its deploy: the list's `iconUrl` (resolved by `listTokens`); none without one. */
function TokenIcon({ t }: { t?: Listed }) {
  if (!t) return null;
  return <span className="small">{t.iconUrl && <img src={t.iconUrl} alt="" width={20} height={20} style={{ verticalAlign: "middle", marginRight: 4 }} />}{t.sym}</span>;
}

mount("Tokens", <TokensPage />);
