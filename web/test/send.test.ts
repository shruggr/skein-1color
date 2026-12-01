// Root's request (skein next, plan-ox-port PX5): a BRC-104-signed POST of the
// call's args, dag-cbor, to the app's row `/<app>/<fn>` (role root), captured
// below the BRC-104 layer by stubbing the instance's AuthFetch; the answer
// read from its bytes (AuthFetch hands no content-type): dag-cbor {fn, result}
// or {fn, error}, the host's JSON refusal.
import { describe, expect, it } from "vitest";
import "../src/shims";
import * as dagCbor from "@ipld/dag-cbor";
import { PrivateKey, ProtoWallet, type WalletInterface } from "@bsv/sdk";
import { Instance, RowError, answerBody, prefixFetch } from "../src/tokens/instance";
import { deregisterToken, register, registerLookup } from "../src/tokens/list";

const wallet = new ProtoWallet(PrivateKey.fromHex("02".repeat(32))) as unknown as WalletInterface;
const T = `tm_color_${"ef".repeat(32)}_0`;

function stubbed(answer: () => Response) {
  const inst = new Instance(wallet, "http://127.0.0.1:8100/@alice");
  const sent: Array<{ url: string; init: { method: string; headers: Record<string, string>; body: Uint8Array } }> = [];
  (inst.af as unknown as { fetch: (u: string, i: never) => Promise<Response> }).fetch = async (url: string, init: never) => (sent.push({ url, init }), answer());
  return { inst, sent };
}

describe("root's request to the app's rows", () => {
  it("POST <base>/<app>/register, the call's args as the dag-cbor body (no seed); the answer's result", async () => {
    const { inst, sent } = stubbed(() => new Response(dagCbor.encode({ fn: "register", result: { topic: T, active: true } }) as unknown as BodyInit, { status: 200 }));
    expect(await inst.call("1color", register(T))).toEqual({ topic: T, active: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("http://127.0.0.1:8100/@alice/1color/register");
    expect(sent[0]!.init.method).toBe("POST");
    expect(sent[0]!.init.headers["content-type"]).toBe("application/cbor");
    expect(dagCbor.decode(sent[0]!.init.body)).toEqual({ topic: T, program: "color-topic" });
    await inst.call("amm", registerLookup(T));
    expect(sent[1]!.url).toBe("http://127.0.0.1:8100/@alice/amm/registerLookup");
    expect(dagCbor.decode(sent[1]!.init.body)).toEqual({ service: `ls_color_${"ef".repeat(32)}_0`, program: "color-lookup", topics: [T] });
    for (const c of deregisterToken(T)) await inst.call("1color", c);
    expect(sent.slice(2).map((x) => x.url.replace("http://127.0.0.1:8100/@alice", ""))).toEqual(["/1color/deregisterLookup", "/1color/deregister"]);
  });
  it("a refusal: the app's {fn, error} (400) and the host's 403 for a key without root, each a RowError", async () => {
    const bad = stubbed(() => new Response(dagCbor.encode({ fn: "register", error: { code: "bad-args", message: "registered with another program" } }) as unknown as BodyInit, { status: 400 }));
    const e1 = await bad.inst.call("1color", register(T)).catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(RowError);
    expect([(e1 as RowError).status, (e1 as RowError).code, (e1 as Error).message]).toEqual([400, "bad-args", "register: HTTP 400 bad-args registered with another program"]);
    const no = stubbed(() => new Response(JSON.stringify({ status: "error", code: "ERR_FORBIDDEN", description: "the row's role is root" }), { status: 403 }));
    await expect(no.inst.call("1color", register(T))).rejects.toThrow(/your key does not hold root on this skein \(ERR_FORBIDDEN\)/);
  });
  it("the answer read from its bytes: a CBOR map as dag-cbor, else JSON, else text", () => {
    expect(answerBody(dagCbor.encode({ fn: "x", result: 1 }))).toEqual({ fn: "x", result: 1 });
    expect(answerBody(new TextEncoder().encode('{"code":"ERR_FORBIDDEN"}'))).toEqual({ code: "ERR_FORBIDDEN" });
    expect(answerBody(new TextEncoder().encode("down"))).toEqual({ description: "down" });
  });
  it("the handshake under the /@<handle> prefix; at the origin's root when there is none", async () => {
    const seen: string[] = [];
    const f = async (u: string) => (seen.push(u), new Response("{}"));
    await prefixFetch("http://127.0.0.1:8100/@alice", f)("http://127.0.0.1:8100/.well-known/auth");
    await prefixFetch("http://127.0.0.1:8100/@alice", f)("http://127.0.0.1:8100/@alice/1color/register");
    await prefixFetch("https://alice.skein.nexus", f)("https://alice.skein.nexus/.well-known/auth");
    expect(seen).toEqual(["http://127.0.0.1:8100/@alice/.well-known/auth", "http://127.0.0.1:8100/@alice/1color/register", "https://alice.skein.nexus/.well-known/auth"]);
  });
  it("the registered sets: plain GETs of the app's read rows", async () => {
    const seen: string[] = [];
    const inst = new Instance(wallet, "http://127.0.0.1:8100/@alice", { fetch: async (u) => (seen.push(String(u)), new Response(JSON.stringify({ [T]: { name: T, shortDescription: "" } }), { status: 200 })) });
    expect(await inst.topicListing("1color")).toEqual({ [T]: { name: T, shortDescription: "" } });
    await inst.lookupListing("1color");
    expect(seen).toEqual(["http://127.0.0.1:8100/@alice/1color/listTopicManagers", "http://127.0.0.1:8100/@alice/1color/listLookupServiceProviders"]);
  });
});
