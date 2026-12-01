// Milestone M0 of the Open Exchange port (agent-env plans/skein-next/plan-ox-port.md, PX2): a 1Color instance on
// skein next admits a deploy and a transfer through the public submit and the sync row, and its lookup answers.
//
// An instance born from an image on skein next's Node host (its test harness, src/host/testhost.ts) installing the
// chain app (skein-chain `next`) and this app (skein-1color `next`) at birth, by directory, with root's rows /submit
// (checks chain.beef, 1color.overlay.admits) and /lookup (read) — what the host's bare /submit and /lookup reach by
// topic (the instance started with tm_color_<id> and ls_color_<id> as its host-held topics). Regtest, the headers made here; no
// libp2p node, no ARC, no Teranode (nothing outside this process is dialled).
//
//   1. the rows installed at birth: this app's /1color/submit and /1color/sync carry the overlay engine's own
//      submit and sync rows (skein-overlay `next` etc/app.json) under this app's name;
//   2. root registers tm_color_<id> (/1color/register {topic, program}: no seed) and ls_color_<id>
//      (/1color/registerLookup), each a signed request from the owner (root);
//   3. the deploy, delivered to /1color/sync after the register (CF1: a topic is seeded by a delivery) → admitted;
//   4. a transfer POSTed to the bare host's /submit with X-Topics → 200, BRC-22's STEAK;
//   5. the same transfer again → 200, the same STEAK (answered from the overlay's applied record);
//   6. a double spend of the transfer's inputs → 409 ERR_SPENT from the chain stage, nothing written;
//   7. a child before its parent to /1color/sync → undecided; the parent delivered → the child released;
//   8. a repeated sync delivery → 409 ERR_JUDGED (the sync row's recheck 1color.overlay.unjudged), no entry;
//   9. the bare host's /lookup, ls_color_<id> (BRC-207) → the transfer's outputs; the app's own reads.
//
// Fixtures: skein-amm's gen/vectors (src/fixtures/vectors.zig at v0.55.1: transactions signed by go-sdk, keys
// gen/vectors/main.go), read from AMM_VECTORS (a file) or from the skein-amm clone at that tag. Used: fund and
// token_deploy (roots, mined here alone), pool_deploy (the transfer: the deploy's tokens into the pool's output
// and two token outputs), pool_deploy_unaffirmed (the same inputs: the double spend), swap_bsv_in and
// swap_tokens_in (parent and child; mined here alone, each delivered as itself with its BUMP).
//
// Run from a skein `next` worktree with its node_modules and kernel built (PX0: wt-skein-next-ox):
//   SKEIN_DIR=<skein next worktree, default ../wt-skein-next-ox>  SKEIN_CHAIN_DIR=<default ../wt-skein-chain-next>
//   SKEIN_OVERLAY_DIR=<default ../wt-skein-overlay-next>  SKEIN_AMM_DIR=<default ../skein-amm> | AMM_VECTORS=<file>
//   node --experimental-strip-types --no-warnings --test scripts/e2e/next-1color.ts
// On the Go host (skein host-go/itest, plan-apptests-go.md): the same file through the adapter —
//   SKEIN_GO_HOST_BIN=<skein>/host-go/bin/skein-host-linux-amd64 SKEIN_TEST_HOSTS=go|go-pebble \
//   node --experimental-strip-types --no-warnings --import $SKEIN_DIR/host-go/itest/use-go-host.ts --test scripts/e2e/next-1color.ts
//   (go-pebble stops at the first read of the instance's store file, by name: the TS reader reads SQLite only.)

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const AGENT_ENV = resolve(APP, "..");
const SKEIN = process.env.SKEIN_DIR ?? join(AGENT_ENV, "wt-skein-next-ox");
const CHAIN_DIR = process.env.SKEIN_CHAIN_DIR ?? join(AGENT_ENV, "wt-skein-chain-next");
const OVERLAY_DIR = process.env.SKEIN_OVERLAY_DIR ?? join(AGENT_ENV, "wt-skein-overlay-next");
const AMM_DIR = process.env.SKEIN_AMM_DIR ?? join(AGENT_ENV, "skein-amm");
const AMM_TAG = "v0.55.1";

const imp = async <T>(p: string): Promise<T> => await import(pathToFileURL(join(SKEIN, p)).href) as T;
/** A package's ESM entry as skein's own modules import it, so the classes are the same. */
const esm = (pkg: string) => {
  const pj = join(SKEIN, "node_modules", pkg, "package.json");
  const x = (JSON.parse(readFileSync(pj, "utf8")) as { exports: Record<string, { import: string | { default: string } }> }).exports["."]!.import;
  return pathToFileURL(join(dirname(pj), typeof x === "string" ? x : x.default)).href;
};

const { MerklePath, Transaction } = await import(esm("@bsv/sdk")) as typeof import("@bsv/sdk");
type Tx = InstanceType<typeof Transaction>;
const dagCbor = await import(esm("@ipld/dag-cbor")) as typeof import("@ipld/dag-cbor");
const { testHost, imageTree, until, bodyOf } = await imp<any>("src/host/testhost.ts");
const { REGTEST_GENESIS } = await imp<{ REGTEST_GENESIS: Buffer }>("src/host/fake-teranode.ts");
const { DoorAnswered } = await imp<{ DoorAnswered: new (...a: any[]) => Error & { answer: { status: number; code?: string; reason?: string } } }>("src/host/door-answer.ts");
const { openStoreFile } = await imp<any>("src/host/stores.ts");
const { storeSpec } = await imp<any>("src/runtime/index-store.ts");
const { headTree } = await imp<any>("src/runtime/heads.ts");

// ---------------------------------------------------------------- the fixtures (skein-amm gen/vectors)
function vectorsText(): string {
  if (process.env.AMM_VECTORS) return readFileSync(process.env.AMM_VECTORS, "utf8");
  const r = spawnSync("git", ["-C", AMM_DIR, "show", `${AMM_TAG}:src/fixtures/vectors.zig`], { encoding: "utf8", maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`skein-amm's vectors at ${AMM_TAG} (SKEIN_AMM_DIR=${AMM_DIR}, or AMM_VECTORS): ${r.stderr.trim()}`);
  return r.stdout;
}
const skip = !existsSync(join(SKEIN, "kernel-zig/zig-out/web/skein-kernel.wasm")) ? `no built skein next at ${SKEIN} (SKEIN_DIR)`
  : !existsSync(join(CHAIN_DIR, "bin/chain.wasm")) ? `no chain app at ${CHAIN_DIR} (SKEIN_CHAIN_DIR)`
  : !existsSync(join(APP, "bin/overlay.wasm")) ? "this app's bin/ not built (zig build bin; bin/overlay.wasm from skein-overlay)" : false;

const sha256d = (b: Uint8Array) => createHash("sha256").update(createHash("sha256").update(b).digest()).digest();
const internal = (displayHex: string) => Buffer.from(displayHex, "hex").reverse();
const TARGET = 0x7fffffn << BigInt(8 * (0x20 - 3));
function mine(prev: Uint8Array, merkleRoot: Uint8Array, time: number): Uint8Array {
  const h = Buffer.alloc(80);
  h.writeInt32LE(1, 0);
  Buffer.from(prev).copy(h, 4);
  Buffer.from(merkleRoot).copy(h, 36);
  h.writeUInt32LE(time, 68);
  h.writeUInt32LE(0x207fffff, 72);
  for (let nonce = 0; ; nonce++) {
    h.writeUInt32LE(nonce, 76);
    if (BigInt("0x" + Buffer.from(sha256d(h)).reverse().toString("hex")) <= TARGET) return new Uint8Array(h);
  }
}

test("M0: a 1Color instance on skein next — registered by root, its deploy delivered to the sync row, a transfer through the public submit (STEAK, again from the applied record), a double spend refused ERR_SPENT, a child before its parent undecided then released, a repeated delivery refused ERR_JUDGED, the lookup answering the transfer's outputs", { skip, timeout: 600_000 }, async (t) => {
  const vectors = vectorsText();
  const vec = (name: string) => { const m = new RegExp(`pub const ${name} = "([0-9a-f]*)";`).exec(vectors); if (!m) throw new Error(`no vector ${name}`); return m[1]!; };
  const names = ["fund", "token_deploy", "pool_deploy", "pool_deploy_unaffirmed", "swap_bsv_in", "swap_tokens_in"] as const;
  const tx = Object.fromEntries(names.map((n) => [n, Transaction.fromHex(vec(n))])) as Record<(typeof names)[number], Tx>;
  const byId = new Map<string, Tx>(Object.values(tx).map((x) => [x.id("hex"), x]));
  for (const x of Object.values(tx)) for (const i of x.inputs) i.sourceTransaction = byId.get(i.sourceTXID ?? "") ?? i.sourceTransaction;
  const { fund, token_deploy: deploy, pool_deploy: transfer, pool_deploy_unaffirmed: double, swap_bsv_in: parent, swap_tokens_in: child } = tx;
  // The fixtures' shape this test relies on (a change in the generator shows here, not as a confusing refusal).
  const spends = (x: Tx) => x.inputs.map((i) => `${i.sourceTXID}:${i.sourceOutputIndex}`);
  assert.deepEqual(spends(transfer), [`${deploy.id("hex")}:0`, `${fund.id("hex")}:0`], "the transfer spends the deploy's output and fund:0");
  assert.deepEqual(spends(double), spends(transfer), "the double spend spends the same outputs");
  assert.ok(spends(parent).includes(`${transfer.id("hex")}:0`) && spends(child).includes(`${parent.id("hex")}:0`), "child spends parent spends the transfer");

  const ID = `${deploy.id("hex")}_0`; // the token id (BRC-162: the deploy at output 0), the instance's handle
  const TOPIC = `tm_color_${ID}`, LOOKUP = `ls_color_${ID}`;

  // Regtest: the genesis; fund and the deploy mined alone (heights 1, 2); the parent and the child mined alone
  // (3, 4) so each can be delivered as itself with its BUMP (its parent not in its BEEF).
  const headers: Uint8Array[] = [new Uint8Array(REGTEST_GENESIS)];
  const mineAlone = (x: Tx) => {
    const height = headers.length;
    const cb = createHash("sha256").update(`m0 coinbase ${height}`).digest("hex");
    x.merklePath = new MerklePath(height, [[{ offset: 0, hash: cb }, { offset: 1, hash: x.id("hex"), txid: true }]]);
    headers.push(mine(sha256d(headers.at(-1)!), sha256d(Buffer.concat([internal(cb), internal(x.id("hex"))])), 1_790_400_000 + height * 600));
  };
  for (const x of [fund, deploy, parent, child]) mineAlone(x);
  /** A transaction delivered as itself, proven by its BUMP (no ancestors). */
  const alone = (x: Tx) => { const y = Transaction.fromHex(x.toHex()); y.merklePath = x.merklePath; return Uint8Array.from(y.toBEEF()); };
  /** The transfer's BEEF (unmined), its ancestry the two mined roots with their BUMPs. */
  const beefOf = (x: Tx) => { const m = x.merklePath; x.merklePath = undefined; try { return Uint8Array.from(x.toBEEF()); } finally { x.merklePath = m; } };

  // ------------------------------------------------ the host and the instance born from an image
  const h = await testHost(t, { network: "regtest", genesis: { defaults: { walletNetwork: "regtest" } } });
  const rootRows = [
    { kind: "request", path: "/submit", role: "anyone", checks: ["chain.beef", "1color.overlay.admits"], handler: "1color.overlay.submit" },
    { kind: "read", path: "/lookup", role: "anyone", handler: "1color.overlay.lookup" },
  ];
  const img = await imageTree(join(h.home, "img"), { apps: [CHAIN_DIR, APP], appRoutes: rootRows });
  await h.instance(ID, img);
  await h.router.start();
  // The names the bare host's /submit (X-Topics) and /lookup (service) route by, held by the host for this instance
  // (startInstance, as Open Exchange does after a deploy; skein-amm next-token.ts:219). The Node router would also map
  // tm_color_<id> / ls_color_<id> to the instance <id> by its own rule; the Go host leaves that rule to an application
  // host (Open Exchange's binary), so the plain host routes them by these held topics.
  await h.router.startInstance(ID, { topics: [TOPIC, LOOKUP] });
  await h.router.takeHeaders(headers, 0);
  await h.router.settled();
  const k = (await h.router.hydrate(ID)).kernel;
  const record: string[] = [];

  // 1. The rows installed at birth. The submit and sync rows are the overlay engine's own (its etc/app.json at
  //    the overlay's `next`), every function named under this app (`overlay.overlay.<fn>` → `1color.overlay.<fn>`).
  const rows = (await k.routes()).rows as Array<Record<string, unknown>>;
  const rowAt = (path: string) => rows.find((r) => r.path === path && r.kind !== "event");
  const overlayRows = (JSON.parse(readFileSync(join(OVERLAY_DIR, "etc/app.json"), "utf8")) as { routes: Array<Record<string, unknown>> }).routes;
  const asOurs = (r: Record<string, unknown>) => JSON.parse(JSON.stringify(r).replaceAll("\"/overlay/", "\"/1color/").replaceAll("\"overlay.overlay.", "\"1color.overlay.")) as Record<string, unknown>;
  const pick = (r: Record<string, unknown> | undefined) => r && { kind: r.kind, path: r.path, role: r.role, checks: r.checks, recheck: r.recheck, handler: r.handler };
  for (const p of ["submit", "sync"]) {
    assert.deepEqual(pick(rowAt(`/1color/${p}`)), pick(asOurs(overlayRows.find((r) => r.path === `/overlay/${p}`)!)), `/1color/${p}: the overlay's /overlay/${p} row in this app's name`);
  }
  assert.equal(rowAt("/1color/sync")!.recheck, "1color.overlay.unjudged");
  assert.deepEqual(rowAt("/1color/submit")!.checks, ["chain.beef", "1color.overlay.admits"]);
  for (const p of ["register", "deregister", "registerLookup", "deregisterLookup"]) assert.equal(rowAt(`/1color/${p}`)?.role, "root", `/1color/${p}: root's`);
  assert.ok(rowAt("/submit") && rowAt("/lookup") && rows.some((r) => r.path === "/chain/rejected"), "root's /submit and /lookup and the chain app's rows");
  record.push(`1. rows at birth: /1color/submit ${JSON.stringify(rowAt("/1color/submit")!.checks)}; /1color/sync ${JSON.stringify(rowAt("/1color/sync")!.checks)} recheck ${String(rowAt("/1color/sync")!.recheck)} — the overlay's own rows in this app's name`);

  const withStore = async <T>(f: (st: any) => Promise<T>): Promise<T> => {
    const st = openStoreFile(storeSpec(h.db.get(ID)!), { readOnly: true });
    try { return await f(st); } finally { await st.close(); }
  };
  const headNow = (name: string) => withStore(async (st) => (await headTree(st, name))?.toString());
  const tip = async () => (await k.store.log.tip())!.toString();
  const txFacts = async (x: Tx) => (await h.router.events.read(ID, { name: `1color/topic/tx/${x.id("hex")}` })).map((d: { id: string; data: string }) => ({ id: d.id, ...(JSON.parse(d.data) as { verdict?: string; topics?: Record<string, { outputsToAdmit?: number[] }> }) }));
  const chainFacts = async (x: Tx) => (await h.router.events.read(ID, { name: `chain/tx/${x.id("hex")}` })).length;
  const syncRecord = (beef: Uint8Array) => ({ kind: "request" as const, payload: { method: "POST", path: "/1color/sync", query: "", headers: { "content-type": "application/octet-stream" }, body: beef } });
  const getJson = async (path: string, init?: RequestInit) => { const r = await fetch(`${h.base}${path}`, init); const text = await r.text(); let body: any = text; try { body = JSON.parse(text); } catch { /* text */ } return { status: r.status, body }; };

  // 2. Root registers the token's topic and lookup (signed requests from the owner, root in the genesis).
  const reg = await h.request(ID, "POST", "/1color/register", { topic: TOPIC, program: "color-topic" });
  assert.equal(reg.answer.status, 200, JSON.stringify(bodyOf(reg.answer)));
  const regL = await h.request(ID, "POST", "/1color/registerLookup", { service: LOOKUP, program: "color-lookup", topics: [TOPIC] });
  assert.equal(regL.answer.status, 200, JSON.stringify(bodyOf(regL.answer)));
  await h.router.settled();
  const tms = await getJson(`/@${ID}/1color/listTopicManagers`);
  assert.equal(tms.status, 200, JSON.stringify(tms.body));
  assert.ok(TOPIC in tms.body, `listTopicManagers names ${TOPIC}: ${JSON.stringify(Object.keys(tms.body))}`);
  const lss = await getJson(`/@${ID}/1color/listLookupServiceProviders`);
  assert.ok(lss.status === 200 && LOOKUP in lss.body, `listLookupServiceProviders names ${LOOKUP}: ${JSON.stringify(lss.body)}`);
  record.push(`2. root: /1color/register {topic, program} → ${reg.answer.status}, /1color/registerLookup → ${regL.answer.status}; the listings name ${TOPIC.slice(0, 20)}…, ${LOOKUP.slice(0, 20)}…`);

  // 3. The deploy delivered to the sync row (as the host delivers: unsigned, the BEEF the body) → admitted.
  const n3 = await h.entries(ID);
  const d = await h.router.messageLocal(ID, syncRecord(alone(deploy)));
  await h.router.settled();
  assert.deepEqual(bodyOf(d.answer), { txid: deploy.id("hex"), verdict: "admitted" }, "the sync answer: the deploy admitted");
  assert.equal(await h.entries(ID), n3 + 1, "one entry");
  const df = (await txFacts(deploy)).at(-1);
  assert.equal(df?.verdict, "admitted");
  assert.deepEqual(df?.topics?.[TOPIC]?.outputsToAdmit, [0], `the deploy's output admitted to ${TOPIC}`);
  record.push(`3. the deploy to /1color/sync: ${JSON.stringify(bodyOf(d.answer))}, 1 entry, admitted to the token's topic (outputsToAdmit [0])`);

  // 4. The transfer POSTed to the bare host's /submit, X-Topics naming the token's topic (router.ts overlayTarget
  //    → this instance's /submit row) → 200, BRC-22's STEAK.
  const submit = (beef: Uint8Array) => getJson("/submit", { method: "POST", headers: { "content-type": "application/octet-stream", "x-topics": JSON.stringify([TOPIC]) }, body: Buffer.from(beef) });
  const transferBeef = beefOf(transfer);
  const n4 = await h.entries(ID);
  const s4 = await submit(transferBeef);
  assert.equal(s4.status, 200, JSON.stringify(s4.body));
  const admitted = s4.body?.[TOPIC]?.outputsToAdmit as number[] | undefined;
  assert.ok(Array.isArray(admitted) && admitted.length > 0, `STEAK: ${JSON.stringify(s4.body)}`);
  assert.deepEqual(s4.body[TOPIC].coinsToRetain, [0], "the deploy's token coin retained");
  await h.router.settled();
  assert.equal(await h.entries(ID), n4 + 1, "one entry");
  assert.equal((await txFacts(transfer)).at(-1)?.verdict, "admitted");
  record.push(`4. the transfer to the bare host's /submit (X-Topics): 200 STEAK ${JSON.stringify(s4.body)}`);

  // 5. The same transfer again → 200, the same STEAK (the overlay answers from its applied record).
  const n5 = await h.entries(ID);
  const s5 = await submit(transferBeef);
  assert.equal(s5.status, 200, JSON.stringify(s5.body));
  assert.deepEqual(s5.body, s4.body, "the same STEAK");
  await h.router.settled();
  assert.deepEqual((await txFacts(transfer)).map((f) => f.verdict), ["admitted"], "not judged again");
  record.push(`5. the same transfer again: 200, the same STEAK (entries +${(await h.entries(ID)) - n5}; build-F1 Q3: a public resubmission is logged)`);

  // 6. A double spend (the same two outputs) → refused at COMMIT by the chain stage, 409 ERR_SPENT naming the
  //    held spender; nothing written: no entry, the log tip, chain/state and 1color/state unchanged, no chain/tx fact.
  const n6 = await h.entries(ID), tip6 = await tip(), chain6 = await headNow("chain/state"), state6 = await headNow("1color/state");
  const s6 = await submit(beefOf(double));
  assert.equal(s6.status, 409, JSON.stringify(s6.body));
  assert.equal(s6.body.code, "ERR_SPENT", JSON.stringify(s6.body));
  assert.ok(String(s6.body.description).includes(transfer.id("hex")), `names the held spender: ${s6.body.description}`);
  await h.router.settled();
  assert.equal(await h.entries(ID), n6, "no entry");
  assert.equal(await tip(), tip6, "the log's tip unchanged");
  assert.equal(await headNow("chain/state"), chain6, "chain/state unchanged");
  assert.equal(await headNow("1color/state"), state6, "1color/state unchanged");
  assert.equal(await chainFacts(double), 0, "no chain/tx fact for it");
  assert.equal((await txFacts(double)).length, 0, "no verdict fact for it");
  record.push(`6. the double spend to /submit: ${s6.status} ${s6.body.code} — ${String(s6.body.description).slice(0, 120)}; nothing written`);

  // 7. The child before its parent, to the sync row: committed, recorded by the chain app, undecided; then the
  //    parent: admitted, and the child released (admitted in a step of its own).
  const n7 = await h.entries(ID);
  const c7 = await h.router.submitBeef(ID, "/1color/sync", alone(child));
  await h.router.settled();
  assert.equal(c7.verdict, "accept", c7.reason ?? "");
  assert.equal(await h.entries(ID), n7 + 1, "one entry");
  assert.ok(await chainFacts(child) > 0, "the chain app recorded the child");
  assert.deepEqual((await txFacts(child)).map((f) => f.verdict), ["undecided"], "the child undecided");
  const p7 = await h.router.submitBeef(ID, "/1color/sync", alone(parent));
  assert.equal(p7.verdict, "accept", p7.reason ?? "");
  await until("the child released", async () => { await h.router.settled(); return (await txFacts(child)).at(-1)?.verdict === "admitted" || undefined; }, 60_000);
  assert.equal((await txFacts(parent)).at(-1)?.verdict, "admitted", "the parent admitted");
  const thread = (id: string) => id.split(".")[2];
  assert.notEqual(thread((await txFacts(child)).at(-1)!.id), thread((await txFacts(parent)).at(-1)!.id), "the child admitted in its own step, not the parent's");
  record.push(`7. child before parent to /1color/sync: ${c7.verdict}, undecided; the parent: ${p7.verdict}, admitted; the child released (${(await txFacts(child)).map((f) => f.verdict).join(" → ")})`);

  // 8. A repeated sync delivery (the parent again): refused at COMMIT by the sync row's recheck, 409 ERR_JUDGED;
  //    nothing written; the carrier hands the host's sync the code.
  const n8 = await h.entries(ID), tip8 = await tip(), chain8 = await headNow("chain/state"), state8 = await headNow("1color/state");
  const facts8 = (await txFacts(parent)).length, chainF8 = await chainFacts(parent);
  await assert.rejects(h.router.messageLocal(ID, syncRecord(alone(parent))), (x: unknown) => {
    assert.ok(x instanceof DoorAnswered, String(x));
    assert.equal(x.answer.status, 409);
    assert.equal(x.answer.code, "ERR_JUDGED");
    assert.ok(x.answer.reason?.startsWith(`Judged: ${parent.id("hex")} `), `names the parent: ${x.answer.reason}`);
    return true;
  });
  const r8 = await h.router.submitBeef(ID, "/1color/sync", alone(parent));
  assert.equal(r8.verdict, "reject");
  assert.equal(r8.code, "ERR_JUDGED");
  await h.router.settled();
  assert.equal(await h.entries(ID), n8, "no entry");
  assert.equal(await tip(), tip8, "the log's tip unchanged");
  assert.equal(await headNow("chain/state"), chain8, "chain/state unchanged");
  assert.equal(await headNow("1color/state"), state8, "1color/state unchanged");
  assert.equal((await txFacts(parent)).length, facts8, "no new verdict fact");
  assert.equal(await chainFacts(parent), chainF8, "no chain/tx fact raised again");
  record.push(`8. the parent again to /1color/sync: 409 ERR_JUDGED (messageLocal and submitBeef), no entry, nothing changed`);

  // 9. The bare host's /lookup (routed by the service's name to this instance's /lookup row): BRC-207 over
  //    ls_color_<id>, the transfer's admitted outputs — admission: all of them; spendability: those no held
  //    transaction spends (the parent spent the pool's output 0).
  const ops = admitted!.map((v) => `${transfer.id("hex")}.${v}`);
  const ask = (type: string) => getJson("/lookup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ service: LOOKUP, query: { type, version: 1, assetId: ID, topic: TOPIC, outpoints: ops } }) });
  const outsOf = (body: any) => (body?.outputs ?? []).map((o: { beef: number[] | string; outputIndex: number }) => {
    const bytes = Array.isArray(o.beef) ? o.beef : [...Buffer.from(o.beef, "base64")];
    let x: Tx;
    try { x = Transaction.fromAtomicBEEF(bytes); } catch { x = Transaction.fromBEEF(bytes); }
    return `${x.id("hex")}.${o.outputIndex}`;
  });
  const adm = await ask("color-admission");
  assert.equal(adm.status, 200, JSON.stringify(adm.body));
  assert.equal(adm.body.type, "output-list");
  assert.deepEqual(outsOf(adm.body), ops, "admission: the transfer's admitted outputs, in the query's order");
  const spendable = await ask("color-spendability");
  assert.equal(spendable.status, 200, JSON.stringify(spendable.body));
  const spentByParent = new Set(parent.inputs.map((i) => `${i.sourceTXID}.${i.sourceOutputIndex}`));
  const spentByChild = new Set(child.inputs.map((i) => `${i.sourceTXID}.${i.sourceOutputIndex}`));
  assert.deepEqual(outsOf(spendable.body), ops.filter((o) => !spentByParent.has(o) && !spentByChild.has(o)), "spendability: those not spent by the parent or the child");
  // The app's own reads (read rows; exact rows before the prefix row /1color/).
  const holders = await getJson(`/@${ID}/1color/${ID}/holders`);
  assert.equal(holders.status, 200, JSON.stringify(holders.body));
  assert.ok(holders.body.count >= 1, `the token's holders: ${JSON.stringify(holders.body)}`);
  const list = await getJson(`/@${ID}/1color/tokens`);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.ok(Array.isArray(list.body) && list.body.some((r: { tokenId?: string }) => r.tokenId === ID), `the token list, by its exact row (the prefix row answers 404 for "tokens"): ${JSON.stringify(list.body)}`);
  assert.equal((await getJson(`/@${ID}/1color/nothing`)).status, 404, "the prefix row: anything else 404");
  assert.equal((await fetch(`${h.base}/@${ID}/1color/sync`, { method: "POST", body: Buffer.from(alone(parent)) })).status, 404, "the sync row not offered over HTTP");
  record.push(`9. /lookup ${LOOKUP.slice(0, 20)}…: admission ${JSON.stringify(outsOf(adm.body).map((o: string) => o.slice(-2)))}, spendability ${JSON.stringify(outsOf(spendable.body).map((o: string) => o.slice(-2)))}; holders ${holders.body.count}; /1color/tokens ${list.body.length} row(s)`);
  void dagCbor;
  for (const l of record) console.log(`M0 ${l}`);
});
