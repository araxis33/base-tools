// The homepage boards built by the Worker (check-worker/boards.js) and the daily
// list they rely on (scripts/boards-static.js).
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { nativeMap } = require("../scripts/boards-static.js");

const load = () => import("../check-worker/boards.js");

const pair = (o) => ({ chainId: "base", baseToken: { address: o.token }, priceUsd: String(o.price),
  liquidity: { usd: o.liq }, pairAddress: o.pair || "0xp", priceChange: { h24: o.ch || 0 }, volume: { h24: o.vol || 0 }, info: { imageUrl: "logo" } });

test("native map keeps Base-only coins, lowercased", () => {
  const m = nativeMap([
    { id: "a", platforms: { base: "0xAA" } },
    { id: "b", platforms: { base: "0xbb", ethereum: "0xcc" } },
    { id: "c", platforms: { "": "", base: "0xDD" } },
    { id: "d", platforms: {} },
  ]);
  assert.deepStrictEqual(m, { a: "0xaa", c: "0xdd" });
});

test("pickPoolPrice ignores a pool quoting far from the median, even when it looks deepest", async () => {
  const { pickPoolPrice } = await load();
  const pick = pickPoolPrice([
    pair({ token: "0xT", price: 1, liq: 100000, pair: "0x1" }),
    pair({ token: "0xt", price: 1.1, liq: 50000, pair: "0x2" }),
    pair({ token: "0xt", price: 40, liq: 9000000, pair: "0x3" }),
  ], "0xt");
  assert.strictEqual(pick.pair.pairAddress, "0x1");
  assert.strictEqual(pickPoolPrice([], "0xt"), null);
});

test("boardTokens drops non-Base, wrapped majors and tokenized stocks", async () => {
  const { boardTokens } = await load();
  const native = { good: "0xg", weth: "0xw", stock: "0xs", named: "0xn" };
  const m = (id, symbol, extra) => ({ id, symbol, name: id, image: "i", current_price: 1, price_change_percentage_24h: 5, total_volume: 1e6, ...extra });
  const out = boardTokens([m("good", "good"), m("weth", "weth"), m("stock", "x"), m("named", "y", { name: "Foo Tokenized Stock" }),
    m("elsewhere", "z"), m("good", "good", { total_volume: 0 })], native, [{ s: "Xc", a: "0xS" }]);
  assert.deepStrictEqual(out.map((t) => t.contract), ["0xg"]);
});

test("a token with no deep Base pool is dropped; an unchecked one stays", async () => {
  const { boardsFrom } = await load();
  const t = (c, ch) => ({ symbol: c, contract: c, change24h: ch, volume24h: 1e6 });
  const tokens = [t("dead", 90), t("ok", 50), t("new", 40), t("down", -30)];
  const b = boardsFrom(tokens, { dead: [0, 1], ok: [1, 1], down: [1, 1] });
  assert.deepStrictEqual(b.gainers.map((x) => x.contract), ["ok", "new", "down"]);
  assert.deepStrictEqual(b.losers.map((x) => x.contract), ["down"]);
});

test("losers need real volume", async () => {
  const { boardsFrom, LOSER_MIN_VOLUME_USD } = await load();
  const b = boardsFrom([{ contract: "thin", change24h: -80, volume24h: LOSER_MIN_VOLUME_USD - 1 }], {});
  assert.deepStrictEqual(b.losers, []);
});

test("candidates alternate gainers and losers, best placed first", async () => {
  const { candidates } = await load();
  const t = (c, ch) => ({ contract: c, change24h: ch, volume24h: 1e6 });
  const c = candidates([t("g1", 50), t("g2", 30), t("l1", -50), t("l2", -30)]);
  assert.deepStrictEqual(c.slice(0, 2).map((x) => x.contract), ["g1", "l1"]);
  assert.strictEqual(c.length, 4);
});

test("stock board: ten most traded, ordered by the day's change, priced from the honest pool", async () => {
  const { stockBoard } = await load();
  const stocks = [], answers = [];
  for (let i = 0; i < 12; i++) {
    const a = "0xs" + i;
    stocks.push({ s: "S" + i, a });
    answers.push([pair({ token: a, price: 10, liq: 1000, pair: "0xp" + i, vol: i, ch: i % 3 }),
      pair({ token: a, price: 10.2, liq: 10, pair: "0xq" + i }),
      pair({ token: a, price: 400, liq: 9e9, pair: "0xtrap" + i, vol: 1e9, ch: 50 })]);
  }
  answers[5] = [];
  const rows = stockBoard(answers, stocks);
  assert.strictEqual(rows.length, 10);
  assert.ok(!rows.some((r) => r.symbol === "S5" || r.symbol === "S0"));
  assert.ok(rows.every((r) => r.price === 10));
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].change24h >= rows[i].change24h);
});

test("refused by DexScreener, the stocks run takes GitHub's copy when it is full and newer", async () => {
  const { refreshStocks } = await load();
  const kv = new Map([["boards:v1", JSON.stringify({ stocks: { ts: Date.now() - 3 * 3600e3, items: [] } })]]);
  const env = { QUOTA: { get: async (k) => kv.get(k) || null, put: async (k, v) => { kv.set(k, v); } } };
  const spareTs = Date.now() - 20 * 60e3;
  const items = Array.from({ length: 10 }, (_, i) => ({ symbol: "S" + i }));
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    if (String(url).includes("raw.githubusercontent.com")) {
      return new Response(JSON.stringify({ ts: spareTs, items, pools: { NVDAc: { n: 1 } } }), { status: 200 });
    }
    return new Response("slow down", { status: 429 });
  };
  try {
    const r = await refreshStocks(env);
    assert.strictEqual(r.source, "github");
    const saved = JSON.parse(kv.get("boards:v1")).stocks;
    assert.strictEqual(saved.ts, spareTs);
    assert.strictEqual(saved.items.length, 10);
    assert.ok(!asked.some((u) => u.includes("geckoterminal")), "GeckoTerminal was asked although the copy was good");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the Worker asks GitHub for a fresh stocks copy only when it has a token", async () => {
  const { requestSpare } = await load();
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return { status: 204 }; };
  try {
    assert.deepStrictEqual(await requestSpare({}), { dispatched: false, why: "no token" });
    assert.strictEqual(calls.length, 0);
    assert.deepStrictEqual(await requestSpare({ GH_DISPATCH_TOKEN: "t" }), { dispatched: true, status: 204 });
    assert.match(calls[0].url, /\/repos\/araxis33\/base-tools\/actions\/workflows\/stocks-board\.yml\/dispatches$/);
    assert.strictEqual(calls[0].init.method, "POST");
    assert.strictEqual(calls[0].init.headers.authorization, "Bearer t");
    assert.deepStrictEqual(JSON.parse(calls[0].init.body), { ref: "main" });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("with 42 stocks each run asks one half, under the plan's 50 calls, and the board ranks both halves", async () => {
  const { refreshStocks } = await load();
  const core = require("../thesis-core.js");
  const kv = new Map();
  const env = { QUOTA: { get: async (k) => kv.get(k) || null, put: async (k, v) => { kv.set(k, v); } } };
  const realFetch = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = async (url) => {
    asked++;
    const a = String(url).split("/").pop().toLowerCase();
    const i = core.TOKENS.findIndex((t) => t.a.toLowerCase() === a);
    return new Response(JSON.stringify({ pairs: [pair({ token: a, price: 10, liq: 1000, vol: 60 - i, ch: i })] }), { status: 200 });
  };
  try {
    const slot = 15 * 60e3, t0 = Math.floor(Date.now() / (2 * slot)) * 2 * slot;
    await refreshStocks(env, t0);
    assert.ok(asked <= 30, "first run asked " + asked);
    asked = 0;
    const r = await refreshStocks(env, t0 + slot);
    assert.ok(asked <= 30, "second run asked " + asked);
    assert.strictEqual(r.rows, 10);
    const items = JSON.parse(kv.get("boards:v1")).stocks.items;
    const top = core.TOKENS.slice(0, 10).map((t) => t.s).sort();
    assert.deepStrictEqual(items.map((x) => x.symbol).sort(), top, "the most traded come from the half asked a run earlier too");
    assert.strictEqual(Object.keys(JSON.parse(kv.get("stocks:pools")).items).length, core.TOKENS.length);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("when DexScreener fails without 429, GeckoTerminal gets only what is left of 45 calls", async () => {
  const { refreshStocks } = await load();
  const kv = new Map();
  const env = { QUOTA: { get: async (k) => kv.get(k) || null, put: async (k, v) => { kv.set(k, v); } } };
  const realFetch = globalThis.fetch, realTimeout = globalThis.setTimeout;
  let asked = 0;
  globalThis.fetch = async () => { asked++; return new Response("down", { status: 503 }); };
  globalThis.setTimeout = (fn) => realTimeout(fn, 0);
  try {
    await refreshStocks(env);
    assert.ok(asked <= 45, "asked " + asked);
  } finally {
    globalThis.fetch = realFetch; globalThis.setTimeout = realTimeout;
  }
});

test("on a cold row cache the half not asked comes from the board already saved", async () => {
  const { refreshStocks } = await load();
  const core = require("../thesis-core.js");
  const slot = 15 * 60e3, t0 = Math.floor(Date.now() / (2 * slot)) * 2 * slot; // part 0: the first half is asked
  const old = core.TOKENS.slice(30, 40).map((t) => ({ symbol: t.s, volume24h: 1e9, change24h: 1 }));
  const kv = new Map([["boards:v1", JSON.stringify({ stocks: { ts: t0 - 60e3, items: old } })]]);
  const env = { QUOTA: { get: async (k) => kv.get(k) || null, put: async (k, v) => { kv.set(k, v); } } };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const a = String(url).split("/").pop().toLowerCase();
    return new Response(JSON.stringify({ pairs: [pair({ token: a, price: 10, liq: 1000, vol: 5 })] }), { status: 200 });
  };
  try {
    await refreshStocks(env, t0);
    const items = JSON.parse(kv.get("boards:v1")).stocks.items.map((x) => x.symbol).sort();
    assert.deepStrictEqual(items, old.map((x) => x.symbol).sort());
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("each stocks run writes pools and rows together and carries forward unasked rows", async () => {
  const { refreshStocks } = await load();
  const core = require("../thesis-core.js");
  const stock = core.TOKENS[0];
  const addr = stock.a.toLowerCase();
  const t0 = Date.UTC(2026, 11, 12, 12);
  const kv = new Map();
  const puts = [], asked = [];
  const env = { QUOTA: { get: async (k) => kv.get(k) || null, put: async (k, v) => { puts.push(k); kv.set(k, v); } } };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const a = String(url).split("/").pop().toLowerCase();
    asked.push(a);
    return new Response(JSON.stringify({ pairs: [pair({ token: a, price: 10, liq: 1000, vol: 5 })] }), { status: 200 });
  };
  try {
    await refreshStocks(env, t0);
    assert.deepStrictEqual(puts.filter((k) => k.startsWith("stocks:")), ["stocks:pools"]);
    assert.ok(asked.includes(addr));
    const first = JSON.parse(kv.get("stocks:pools")).rows[stock.s];
    assert.strictEqual(first.ts, t0);
    assert.strictEqual(first.row.price, 10);
    kv.delete("boards:v1"); // The second run must get this row from the pools value.
    puts.length = 0;
    asked.length = 0;
    await refreshStocks(env, t0 + 15 * 60e3);
    assert.deepStrictEqual(puts.filter((k) => k.startsWith("stocks:")), ["stocks:pools"]);
    assert.ok(!asked.includes(addr));
    assert.deepStrictEqual(JSON.parse(kv.get("stocks:pools")).rows[stock.s], first);
    assert.ok(JSON.parse(kv.get("boards:v1")).stocks.items.some((r) => r.symbol === stock.s));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("stocks migrate legacy rows when the saved pools have no rows", async () => {
  const { refreshStocks } = await load();
  const core = require("../thesis-core.js");
  const stock = core.TOKENS[30];
  const t0 = Date.UTC(2026, 11, 12, 12);
  const row = { symbol: stock.s, price: 10, volume24h: 1e6, change24h: 1 };
  const legacy = JSON.stringify({ [stock.s]: { ts: t0 - 60e3, row } });
  const kv = new Map([
    ["stocks:rows", legacy],
    ["stocks:pools", JSON.stringify({ ts: t0 - 60e3, items: {} })],
  ]);
  const reads = [];
  const env = { QUOTA: { get: async (k) => { reads.push(k); return kv.get(k) || null; }, put: async (k, v) => { kv.set(k, v); } } };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ pairs: [] }), { status: 200 });
  try {
    await refreshStocks(env, t0);
    assert.strictEqual(reads.filter((k) => k === "stocks:rows").length, 1);
    assert.strictEqual(kv.get("stocks:rows"), legacy);
    assert.deepStrictEqual(JSON.parse(kv.get("stocks:pools")).rows[stock.s], JSON.parse(legacy)[stock.s]);
    assert.deepStrictEqual(JSON.parse(kv.get("boards:v1")).stocks.items, [row]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("pools response exposes only ts and items and returns null for a missing key", async () => {
  const { poolsResponse } = await load();
  const publicPools = { ts: 123, items: { NVDAc: { n: 1 } } };
  let saved = JSON.stringify({ ...publicPools, rows: { S0: { ts: 123, row: { symbol: "S0" } } } });
  const env = { QUOTA: { get: async (key, options) => {
    assert.strictEqual(key, "stocks:pools");
    assert.deepStrictEqual(options, { cacheTtl: 60 });
    return saved;
  } } };
  assert.deepStrictEqual(JSON.parse(await poolsResponse(env)), publicPools);
  saved = null;
  assert.strictEqual(await poolsResponse(env), null);
});

test("boards check and write liquidity at :00 and reuse it at :15", async () => {
  const { refreshBoards } = await load();
  const kv = new Map();
  const puts = [], asked = [];
  const env = { QUOTA: { get: async (k) => kv.get(k) || null, put: async (k, v) => { puts.push(k); kv.set(k, v); } } };
  const t0 = Date.UTC(2026, 11, 12, 12);
  const realFetch = globalThis.fetch;
  const market = (id) => ({ id, symbol: id, current_price: 1, price_change_percentage_24h: 5, total_volume: 1e6 });
  globalThis.fetch = async (url) => {
    const u = String(url);
    let data;
    if (u.includes("raw.githubusercontent.com")) data = { native: { deep: "0xdeep", thin: "0xthin", later: "0xlater" } };
    else if (u.includes("category=base-ecosystem")) {
      data = [market("deep"), market("thin")];
      if (puts.length === 0 && kv.has("boards:liq")) data.push(market("later"));
    } else if (u.includes("api.dexscreener.com/latest/dex/tokens/")) {
      const a = u.split("/").pop();
      asked.push(a);
      data = { pairs: [pair({ token: a, price: 1, liq: a === "0xthin" ? 1000 : 100000 })] };
    } else data = [];
    return new Response(JSON.stringify(data), { status: 200 });
  };
  try {
    assert.deepStrictEqual(await refreshBoards(env, t0), { errors: [] });
    assert.deepStrictEqual(puts, ["boards:liq", "boards:v1"]);
    assert.deepStrictEqual(asked.sort(), ["0xdeep", "0xthin"]);
    assert.deepStrictEqual(JSON.parse(kv.get("boards:liq"))["0xthin"], [0, t0]);

    puts.length = 0;
    asked.length = 0;
    const next = t0 + 15 * 60e3;
    assert.deepStrictEqual(await refreshBoards(env, next), { errors: [] });
    assert.deepStrictEqual(puts, ["boards:v1"]);
    assert.deepStrictEqual(asked, []);
    const gainers = JSON.parse(kv.get("boards:v1")).gainers;
    assert.strictEqual(gainers.ts, next);
    assert.deepStrictEqual(gainers.items.map((r) => r.contract), ["0xdeep", "0xlater"]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the retired AERO contract never reaches the boards", async () => {
  const { boardTokens, BLUE_CHIP_TOKENS } = await load();
  const old = "0x940181a94a35a4569e4529a3cdfb74e38fd98631", now = "0x3f5bf3edac59d650d8fdf9657a71f2f904a3a4ee";
  const m = (id) => ({ id, symbol: "aero", name: id, image: "i", current_price: 1, price_change_percentage_24h: -5, total_volume: 1e6 });
  const out = boardTokens([m("aerodrome-finance"), m("aero")], { "aerodrome-finance": old, aero: now }, []);
  assert.deepStrictEqual(out.map((t) => t.contract), [now]);
  assert.ok(BLUE_CHIP_TOKENS.some((t) => t.contract === now) && !BLUE_CHIP_TOKENS.some((t) => t.contract === old));
});
