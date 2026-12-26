// Token Check and Coinbase's stock tokens: the real one is not a trap, the fake is not the real one.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const CK = vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../check.js"), "utf8") + ";CK", { setTimeout, fetch, URLSearchParams });
const REAL = "0xb20000000000000000000078ee7ce2fe4908108c", FAKE = "0xb90d1ac74fb8322d16dc33a26c7ea5505ad4e8e8";
const LIST = [["NVDAc", REAL, "NVIDIA"], ["AIc", "0xb20000000000000000000072b5c2b2d18ee8a2a5", "C3.ai, Inc."]];
const STF = { simulationSuccess: true, honeypotResult: { isHoneypot: true, honeypotReason: "execution reverted: STF" }, simulationResult: { buyTax: 0, sellTax: 100 } };
const token = (over) => ({ chain: "base", address: REAL, symbol: "NVDAc", liq: 5.5e6, vol: 4e7, ageH: 24 * 120, buyers: 900, buys: 3000, dsBuys: 20000, dsSells: 20000,
  holderCount: 18000, cg: {}, gp: { sell_tax: "0", owner_address: "" }, hp: STF, dev: {}, exits: {}, pairLiq: {}, verified: true, twins: [{ address: FAKE, liq: 4e7 }],
  holders: { rows: [{ kind: "pool", pct: 20 }], clusters: [], handed: [], fromDev: [], devFunded: [] }, stock: {}, ...over });
const keys = (xs) => Array.from(xs, (x) => x[0]);

test("the official address is the stock, whatever its letter case", () => {
  assert.equal(CK.stockMatch(LIST, "base", REAL.toUpperCase().replace("0X", "0x"), "NVDAc", "NVIDIA Corporation").official, "NVDAc");
});
test("same ticker and company at another address is a copy", () => {
  assert.equal(CK.stockMatch(LIST, "base", FAKE, "NVDAC", "NVIDIA Corporation ⓒ").copyOf.address, REAL);
});
test("an unrelated coin that shares a ticker is not accused", () => {
  assert.equal(Object.keys(CK.stockMatch(LIST, "base", FAKE, "AIC", "AI Companions")).length, 0);
  assert.equal(Object.keys(CK.stockMatch(LIST, "robinhood", FAKE, "NVDAc", "NVIDIA")).length, 0);
  assert.equal(Object.keys(CK.stockMatch(LIST, "base", FAKE, "AIC", "C3 Gaming")).length, 0);
  assert.equal(Object.keys(CK.stockMatch([["MAGIc", REAL, "Magnificent Mining"]], "base", FAKE, "MAGIC", "Magic")).length, 0);
});
test("a fake cannot hide behind a glued name or a blank one", () => {
  for (const [s, n] of [["NVDAC", "NVIDIAStock"], ["nvdac", "NVIDIAc"], ["NVDAC", "NVDA Coinbase Stock"], ["NVDAc", "x"]]) assert.ok(CK.stockMatch(LIST, "base", FAKE, s, n).copyOf, `${s} ${n}`);
});
test("without the list a stock-like token gets no verdict, others are checked as usual", () => {
  assert.equal(CK.stockMatch(null, "base", REAL, "NVDAc", "NVIDIA").unknown, true);
  assert.equal(CK.stockMatch(null, "base", FAKE, "NVDAC", "NVIDIA").unknown, true);
  assert.equal(Object.keys(CK.stockMatch(null, "base", FAKE, "BRETT", "Brett")).length, 0);
});
test("NVDAc is not a trap and not a copy of the bigger fake", () => {
  const a = CK.assess(token({ stock: { official: "NVDAc" } }));
  assert.equal(a.hard.length, 0);
  assert.ok(a.trust >= 6, `trust ${a.trust}`);
  assert.ok(keys(a.down).includes("officialStock"));
  assert.ok(!keys(a.down).includes("renounced"));
});
test("a fake stock fails even with more liquidity than the real one", () => {
  const a = CK.assess(token({ address: FAKE, liq: 4e7, hp: {}, twins: [], stock: { copyOf: { ticker: "NVDAc", address: REAL } } }));
  assert.ok(keys(a.hard).includes("stockCopy"));
  assert.ok(a.trust <= 2);
});
test("the same failed sale is still a trap for any other token", () => {
  const a = CK.assess(token({ twins: [] }));
  assert.ok(keys(a.hard).includes("honeypot"));
  assert.equal(a.trust, 1);
});
test("GoPlus calling an official stock a trap still counts", () => {
  assert.ok(keys(CK.assess(token({ gp: { is_honeypot: "1" }, stock: { official: "NVDAc" } })).hard).includes("honeypot"));
});
test("source found by one scanner is not called unpublished", () => {
  const all = (gp) => { const a = CK.assess(token({ address: FAKE, verified: false, gp })); return JSON.stringify(a).includes('"unverified"'); };
  assert.equal(all({ is_open_source: "1" }), false);
  assert.equal(all({ is_open_source: "0" }), true);
  assert.equal(all({}), true);
});
