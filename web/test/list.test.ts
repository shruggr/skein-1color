import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import * as list from "../src/tokens/list";
import { DISCOVERY, answerOf, assetIdOf, deployTxidOf, deregister, deregisterToken, discovery, lookupAnswerOf, lookupOf, lookupsOfListing, register, registerLookup, registerToken, tokenTopicOf, topicsOfListing } from "../src/tokens/list";

const txid = "cd".repeat(32);

describe("root's calls: the engine's register / deregister, registerLookup / deregisterLookup (BRC-207)", () => {
  it("register a token's topic, judged by color-topic — skein next: {topic, program} only, NO seed (the deploy is delivered after)", () => {
    expect(register(` tm_color_${txid}_0 `)).toEqual({ fn: "register", args: { topic: `tm_color_${txid}_0`, program: "color-topic" } });
    expect(register(`tm_color_${txid}_2`)).toEqual({ fn: "register", args: { topic: `tm_color_${txid}_2`, program: "color-topic" } });
    expect("seed" in register(`tm_color_${txid}_0`).args).toBe(false);
    expect(deployTxidOf(`tm_color_${txid}_2`)).toBe(txid);
    expect(assetIdOf(`tm_color_${txid}_2`)).toBe(`${txid}_2`);
  });
  it("a token is two registrations: its topic, then its lookup ls_color_<assetId> (color-lookup, hearing its topic); deregistered in reverse", () => {
    const t = `tm_color_${txid}_0`;
    expect(lookupOf(t)).toBe(`ls_color_${txid}_0`);
    expect(registerLookup(t)).toEqual({ fn: "registerLookup", args: { service: `ls_color_${txid}_0`, program: "color-lookup", topics: [t] } });
    expect(registerToken(t)).toEqual([register(t), registerLookup(t)]);
    expect(deregisterToken(t)).toEqual([{ fn: "deregisterLookup", args: { service: `ls_color_${txid}_0` } }, { fn: "deregister", args: { topic: t } }]);
    expect(() => registerToken(`tm_${txid}_0`)).toThrow(/topic/);
  });
  it("a token id is not a topic; the old tm_<txid>_<vout> is no topic (no alias); tm_color_<txid>_0 is", () => {
    for (const bad of [txid, `${txid}_0`, `${txid}.0`, `tm_${txid}`, `tm_${txid}_0`, `tm_color_${txid}`, `tm_color_${txid}_01`, `tm_color_${txid.toUpperCase()}_0`, `tm_color_${txid}_4294967296`, `ls_color_${txid}_0`, DISCOVERY]) {
      expect(() => tokenTopicOf(bad)).toThrow(/topic/);
    }
    expect(tokenTopicOf(`tm_color_${txid}_4294967295`)).toBe(`tm_color_${txid}_4294967295`);
  });
  it("deregister by topic", () => {
    expect(deregister(`tm_color_${txid}_0`)).toEqual({ fn: "deregister", args: { topic: `tm_color_${txid}_0` } });
  });
  it("the discovery switch", () => {
    expect(discovery(true)).toEqual({ fn: "register", args: { topic: DISCOVERY, program: "color-topic" } });
    expect(discovery(false)).toEqual({ fn: "deregister", args: { topic: DISCOVERY } });
  });
});

describe("the registered sets (skein next: the read rows listTopicManagers / listLookupServiceProviders) and the answers ({fn, result})", () => {
  it("the topics: the listing's names this page's — tm_color and every token topic, in order; others and malformed names left out", () => {
    const listing = { tm_other: { name: "tm_other", shortDescription: "" }, [DISCOVERY]: { name: DISCOVERY, shortDescription: "1Color" }, [`tm_color_${txid}_0`]: { name: `tm_color_${txid}_0`, shortDescription: "" }, tm_color_bad: { name: "x" } };
    expect(topicsOfListing(listing)).toEqual([DISCOVERY, `tm_color_${txid}_0`]);
    expect(topicsOfListing({})).toEqual([]);
    expect(() => topicsOfListing([`tm_color_${txid}_0`])).toThrow(/topic listing/);
    expect(() => topicsOfListing(null)).toThrow(/topic listing/);
  });
  it("the lookups: ls_color and every ls_color_<assetId>", () => {
    expect(lookupsOfListing({ ls_other: {}, ls_color: {}, [`ls_color_${txid}_0`]: {}, ls_color_x: {} })).toEqual(["ls_color", `ls_color_${txid}_0`]);
    expect(() => lookupsOfListing("x")).toThrow(/lookup listing/);
  });
  it("a register / deregister answer's result {topic, active}, else not in the shape", () => {
    expect(answerOf({ topic: `tm_color_${txid}_0`, active: true })).toEqual({ ok: true, topic: `tm_color_${txid}_0`, active: true });
    expect(answerOf({ topic: `tm_color_${txid}_0`, active: false })).toEqual({ ok: true, topic: `tm_color_${txid}_0`, active: false });
    expect(answerOf({}).ok).toBe(false);
    expect(answerOf(undefined).ok).toBe(false);
  });
  it("a lookup registration's result {service, active}, else not in the shape", () => {
    expect(lookupAnswerOf({ service: `ls_color_${txid}_0`, active: true })).toEqual({ ok: true, service: `ls_color_${txid}_0`, active: true });
    expect(lookupAnswerOf({ topic: "x", active: true }).ok).toBe(false);
  });
});

describe("market and validator are not switches (skein-overlay 0.12.0, David 2026-10-09: always both)", () => {
  it("the page offers no market / validator switch and sends no such message", () => {
    expect("roleSwitch" in list).toBe(false);
    expect("rolesOf" in list).toBe(false);
    const page = readFileSync(new URL("../src/tokens/main.tsx", import.meta.url), "utf8");
    expect(page).not.toMatch(/fn: "(market|validator)"|switchRole|roleSwitch/);
  });
  it("the listing is read for its names alone", () => {
    expect(topicsOfListing({ [`tm_color_${txid}_0`]: { name: "anything", shortDescription: "x", documentationURL: "y" } })).toEqual([`tm_color_${txid}_0`]);
  });
});
