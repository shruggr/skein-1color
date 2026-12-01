// The pages' requests to the overlay they are served from: the deploy's
// submit under the discovery topic, and a token topic's own deploy submitted
// after its register (from the discovery lookup, or the wallet's copy).
import { afterEach, describe, expect, it, vi } from "vitest";
import { appBaseOf, hostRootOf, listTokens, submitBeef, submitDeployToTopic, submitWalletDeploy, tokenOfTopic, type Fetch } from "../src/overlay";
import { Instance } from "../src/tokens/instance";
import { PrivateKey, ProtoWallet, type WalletInterface } from "@bsv/sdk";
import { whereOf } from "../src/where";

const txid = "ec".repeat(32);
const where = whereOf("https://1color.skein.nexus/amm/color/deploy/")!;
const base = appBaseOf(where);
/** The host root: `/submit` and `/lookup` are routed there by topic and service (skein 9e4f219). */
const root = hostRootOf(where);
const beef = [1, 1, 1, 1, 0xbe, 0xef];

type Sent = { url: string; method?: string; headers: Record<string, string>; body: unknown };

/** BRC-22's answer (skein-overlay 0.9.1): the STEAK, and the page's words for it. */
const STEAK = { tm_color: { outputsToAdmit: [0], coinsToRetain: [], coinsRemoved: [] } };
const ADMITTED = "admitted under tm_color (outputs 0)";

function stub(lookupOutputs: unknown[]): { f: Fetch; sent: Sent[] } {
  const sent: Sent[] = [];
  const f: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method, headers: init?.headers as Record<string, string>, body: init?.body });
    if (url.endsWith("/lookup")) return new Response(JSON.stringify({ type: "output-list", outputs: lookupOutputs }), { status: 200 });
    if (url.endsWith("/submit")) return new Response(JSON.stringify(STEAK), { status: 200 });
    return new Response("no", { status: 404 });
  };
  return { f, sent };
}

describe("the deploy page's submit", () => {
  it("POST <host root>/submit, the BEEF as the body, X-Topics the discovery topic only", async () => {
    const { f, sent } = stub([]);
    expect(base).toBe("https://1color.skein.nexus/amm");
    expect(root).toBe("https://1color.skein.nexus");
    expect(await submitBeef(root, beef, ["tm_color"], f)).toBe(ADMITTED);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://1color.skein.nexus/submit");
    expect(sent[0]!.method).toBe("POST");
    expect(sent[0]!.headers["x-topics"]).toBe("tm_color");
    expect(sent[0]!.headers["content-type"]).toBe("application/octet-stream");
    expect(Array.from(sent[0]!.body as Uint8Array)).toEqual(beef);
  });
  it("a host's dev form: the root is the origin, the /@<handle> prefix dropped", async () => {
    const dev = whereOf("http://127.0.0.1:8100/@discovery/1color/color/deploy/")!;
    expect(dev.base).toBe("http://127.0.0.1:8100/@discovery");
    expect(hostRootOf(dev)).toBe("http://127.0.0.1:8100");
    const { f, sent } = stub([]);
    expect(await submitBeef(hostRootOf(dev), beef, ["tm_color"], f)).toBe(ADMITTED);
    expect(sent.map((x) => x.url)).toEqual(["http://127.0.0.1:8100/submit"]);
  });
  it("a refusal or an answer that is not a STEAK is an error — skein next: an undecided submission refused 422 at once, and a 503 (the host's ERR_UNAVAILABLE), are errors too", async () => {
    const bad: Fetch = async () => new Response('{"status":"error","message":"no X-Topics"}', { status: 400 });
    await expect(submitBeef(root, beef, ["tm_color"], bad)).rejects.toThrow(/HTTP 400/);
    const notSteak: Fetch = async () => new Response("[]", { status: 200 });
    await expect(submitBeef(root, beef, ["tm_color"], notSteak)).rejects.toThrow(/not a STEAK/);
    const undecided: Fetch = async () => new Response('{"status":"error","code":"ERR_NOT_ADMITTED","description":"undecided"}', { status: 422 });
    await expect(submitBeef(root, beef, ["tm_color"], undecided)).rejects.toThrow(/HTTP 422 .*ERR_NOT_ADMITTED/);
    const down: Fetch = async () => new Response('{"status":"error","code":"ERR_UNAVAILABLE"}', { status: 503, headers: { "retry-after": "30" } });
    await expect(submitBeef(root, beef, ["tm_color"], down)).rejects.toThrow(/HTTP 503/);
  });
});

describe("unsigned: the submit is plain fetch (shruggr/skein#135; David 2026-10-08)", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it("submitBeef with no Fetch is the browser's fetch, X-Topics kept", async () => {
    const { f, sent } = stub([]);
    vi.stubGlobal("fetch", f);
    expect(await submitBeef(root, beef, ["tm_color"])).toBe(ADMITTED);
    expect(sent.map((s) => s.url)).toEqual([`${root}/submit`]);
    expect(sent[0]!.headers["x-topics"]).toBe("tm_color");
  });
  it("a token's deploy: the lookup through the signed Fetch, the submit through plain fetch", async () => {
    const signed = stub([{ beef, outputIndex: 0 }]);
    const plain = stub([]);
    vi.stubGlobal("fetch", plain.f);
    expect(await submitDeployToTopic(root, `tm_color_${txid}_0`, undefined, signed.f)).toEqual({ answer: ADMITTED, via: "lookup", topics: [`tm_color_${txid}_0`] });
    expect(signed.sent.map((s) => s.url)).toEqual([`${root}/lookup`]);
    expect(plain.sent.map((s) => s.url)).toEqual([`${root}/submit`]);
  });
});

describe("signed: the lookup goes through the wallet's BRC-104 client", () => {
  it("the instance's signed() hands the request to its AuthFetch", async () => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    const inst = new Instance(new ProtoWallet(PrivateKey.fromHex("02".repeat(32))) as unknown as WalletInterface, root);
    (inst.af as unknown as { fetch: unknown }).fetch = async (u: string, i?: RequestInit) => { calls.push([u, i]); return new Response(JSON.stringify({ tm_color: { outputsToAdmit: [], coinsToRetain: [], coinsRemoved: [] } }), { status: 200 }); };
    const f = inst.signed();
    expect(await submitBeef(root, beef, ["tm_color"], f)).toBe("taken by no topic");
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe(`${root}/submit`);
    expect(calls[0]![1]!.method).toBe("POST");
  });
});

describe("a token topic's own deploy", () => {
  it("the token id from the topic", () => {
    expect(tokenOfTopic(`tm_color_${txid}_0`)).toEqual({ tokenId: `${txid}_0`, txid, vout: 0 });
    expect(() => tokenOfTopic(`tm_color_${txid}`)).toThrow(/token's topic/);
    expect(() => tokenOfTopic(`tm_${txid}_0`)).toThrow(/token's topic/); // the old name: no alias
    expect(tokenOfTopic(`tm_color_${txid}_3`)).toEqual({ tokenId: `${txid}_3`, txid, vout: 3 });
    expect(() => tokenOfTopic("tm_color")).toThrow(/token's topic/);
  });
  it("register → the discovery lookup (ls_color, BRC-207 color-admission over tm_color) → submit under tm_color_<txid>_0 only", async () => {
    const { f, sent } = stub([{ beef, outputIndex: 0 }]);
    const r = await submitDeployToTopic(root, `tm_color_${txid}_0`, undefined, f, f);
    expect(r).toEqual({ answer: ADMITTED, via: "lookup", topics: [`tm_color_${txid}_0`] });
    expect(sent.map((s) => s.url)).toEqual([`${root}/lookup`, `${root}/submit`]);
    expect(JSON.parse(sent[0]!.body as string)).toEqual({ service: "ls_color", query: { type: "color-admission", version: 1, assetId: `${txid}_0`, topic: "tm_color", outpoints: [`${txid}.0`] } });
    expect(sent[1]!.headers["x-topics"]).toBe(`tm_color_${txid}_0`);
    expect(Array.from(sent[1]!.body as Uint8Array)).toEqual(beef);
  });
  it("the legacy form looks up its deploy outpoint <txid>, <vout>", async () => {
    const { f, sent } = stub([{ beef, outputIndex: 2 }]);
    await submitDeployToTopic(root, `tm_color_${txid}_2`, undefined, f, f);
    expect(JSON.parse(sent[0]!.body as string).query).toEqual({ type: "color-admission", version: 1, assetId: `${txid}_2`, topic: "tm_color", outpoints: [`${txid}.2`] });
  });
  it("the lookup has none: the wallet's copy (basket p color <txid>v0, BRC-207), under tm_color and tm_color_<txid>_0", async () => {
    const { f, sent } = stub([]);
    const asked: unknown[] = [];
    const wallet = {
      listOutputs: async (a: unknown) => { asked.push(a); return { totalOutputs: 1, outputs: [{ outpoint: `${txid}.0`, satoshis: 1, spendable: true }], BEEF: beef }; },
    } as unknown as WalletInterface;
    const r = await submitDeployToTopic(root, `tm_color_${txid}_0`, wallet, f, f);
    expect(r).toEqual({ answer: ADMITTED, via: "wallet", topics: ["tm_color", `tm_color_${txid}_0`] });
    expect(asked).toEqual([{ basket: `p color ${txid}v0`, include: "entire transactions", limit: 100 }]);
    expect(sent[1]!.headers["x-topics"]).toBe(`tm_color,tm_color_${txid}_0`);
    expect(Array.from(sent[1]!.body as Uint8Array)).toEqual(beef);
  });
  it("an authority deploy: the wallet's copy from p color <txid>v0 authority, after the value basket has none", async () => {
    const { f } = stub([]);
    const asked: Array<{ basket: string }> = [];
    const wallet = {
      listOutputs: async (a: { basket: string }) => {
        asked.push(a);
        return a.basket.endsWith(" authority")
          ? { totalOutputs: 1, outputs: [{ outpoint: `${txid}.0`, satoshis: 1, spendable: true }], BEEF: beef }
          : { totalOutputs: 0, outputs: [] };
      },
    } as unknown as WalletInterface;
    const r = await submitDeployToTopic(root, `tm_color_${txid}_0`, wallet, f, f);
    expect(r.via).toBe("wallet");
    expect(asked.map((a) => a.basket)).toEqual([`p color ${txid}v0`, `p color ${txid}v0 authority`]);
  });
  it("neither has it: an error, nothing submitted", async () => {
    const { f, sent } = stub([]);
    const wallet = { listOutputs: async () => ({ totalOutputs: 0, outputs: [] }) } as unknown as WalletInterface;
    await expect(submitDeployToTopic(root, `tm_color_${txid}_0`, wallet, f, f)).rejects.toThrow(/does not hold it/);
    await expect(submitDeployToTopic(root, `tm_color_${txid}_0`, undefined, f, f)).rejects.toThrow(/no wallet/);
    expect(sent.every((s) => s.url.endsWith("/lookup"))).toBe(true);
  });
  it("the wallet's copy alone (submitWalletDeploy): no lookup, under tm_color and tm_color_<txid>_<vout>", async () => {
    const { f, sent } = stub([]);
    const wallet = {
      listOutputs: async () => ({ totalOutputs: 1, outputs: [{ outpoint: `${txid}.2`, satoshis: 1, spendable: true }], BEEF: beef }),
    } as unknown as WalletInterface;
    expect(await submitWalletDeploy(root, `tm_color_${txid}_2`, wallet, undefined, f)).toEqual({ answer: ADMITTED, via: "wallet", topics: ["tm_color", `tm_color_${txid}_2`] });
    expect(sent.map((x) => x.url)).toEqual([`${root}/submit`]);
    await expect(submitWalletDeploy(root, `tm_color_${txid}_0`, undefined, "missing", f)).rejects.toThrow(/^missing, and no wallet/);
  });
});

describe("the token list (/<app>/tokens, a read)", () => {
  it("every page, by plain GET, until a short one; iconUrl resolved against the list's URL", async () => {
    const urls: string[] = [];
    const row = (i: number) => ({ tokenId: `${txid}_${i}`, topic: `tm_color_${txid}_${i}`, sym: "T", dec: 0, txid, vout: i, ...(i === 0 && { iconUrl: `${txid}_0/icon` }), ...(i === 1 && { iconUrl: "https://example.com/i.png" }) });
    const f: Fetch = async (u, init) => {
      urls.push(`${init?.method} ${u}`);
      const skip = Number(new URL(u).searchParams.get("skip"));
      return new Response(JSON.stringify(skip === 0 ? Array.from({ length: 100 }, (_, i) => row(i)) : [row(100)]), { status: 200 });
    };
    const list = await listTokens(base, f);
    expect(list).toHaveLength(101);
    expect(list[0]!.iconUrl).toBe(`${base}/${txid}_0/icon`);
    expect(list[1]!.iconUrl).toBe("https://example.com/i.png");
    expect(list[2]!.iconUrl).toBeUndefined();
    expect(urls).toEqual([`GET ${base}/tokens?limit=100&skip=0`, `GET ${base}/tokens?limit=100&skip=100`]);
    await expect(listTokens(base, async () => new Response("no", { status: 404 }))).rejects.toThrow(/HTTP 404/);
  });
});
