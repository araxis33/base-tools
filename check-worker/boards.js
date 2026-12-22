// The four homepage boards (Losers, Gainers, Blue-chips, Stocks on Base), built
// here on a timer instead of in every visitor's browser. Before 09.10.2026 each
// visit asked CoinGecko and DexScreener itself, ~80 requests, and a slow or
// rate-limited answer left a board on "…" or empty. Now the page reads one
// ready file: GET /boards.
//
// The free Workers plan allows 10 ms of CPU per run, so the work is split:
//   - once a day (GitHub, scripts/boards-static.js): which coins are native to
//     Base - the 4 MB CoinGecko list can't be parsed here;
//   - every 15 minutes (cron BOARDS_CRON): Losers, Gainers and Blue-chips from
//     CoinGecko; on the hour, check liquidity for new tokens and renew verdicts
//     older than 6 hours;
//   - every 15 minutes, five minutes later (cron STOCKS_CRON): the stocks board,
//     one DexScreener request per stock, as the page used to do.
// A part that fails keeps its last good board, with its own time.

import core from '../thesis-core.js';
import { fallback } from './dex.js';

export const BOARDS_CRON = '*/15 * * * *';
export const STOCKS_CRON = '5-59/15 * * * *';
// The Coinbase stock tokens, from the list the whole site shares.
const STOCKS = core.TOKENS.map((t) => ({ s: t.s, a: t.a.toLowerCase() }));
const STATIC_URL = 'https://raw.githubusercontent.com/araxis33/base-tools/boards-data/boards-static.json';
const CG = 'https://api.coingecko.com/api/v3/';
const DS = 'https://api.dexscreener.com/latest/dex/';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36' };
const KEY_BOARDS = 'boards:v1';
const KEY_LIQ = 'boards:liq';
const KEY_POOLS = 'stocks:pools';
// 12.12.2026: Stock rows now live with the pools; read the old key for migration.
const KEY_STOCK_ROWS = 'stocks:rows';
// One run asks at most this many stocks: one DexScreener or GeckoTerminal call each, under the plan's 50 per run.
// More than 30 on the list (42 since 22.12.2026), so each run asks one half in turn and each stock is read every 30 minutes.
const STOCKS_PER_RUN = 30;
// Fetches this run may make: the plan's 50 less a few for the GitHub copy and the dispatch beside it.
const CALLS_PER_RUN = 45;
const ROW_KEEP_MS = 2 * 3600e3;

// Tickers that collide with globally multi-chain assets (stablecoins, wrapped BTC/ETH,
// blue-chip DeFi tokens available on many chains). These are excluded even when the
// specific CoinGecko listing happens to be Base-only, because the underlying asset
// is not a Base-native project.
const NON_NATIVE_SYMBOLS = new Set([
  'WETH', 'WBTC', 'CBBTC', 'USDC', 'USDBC', 'USDT', 'USDE', 'DAI', 'PYUSD', 'EURC',
  'SOL', 'BTC', 'ETH', 'BNB', 'LINK', 'AAVE', 'UNI', 'WSTETH', 'CBETH',
]);

// Blue-chips is a hand-picked list of long-established Base projects, not a live
// market-cap ranking — a fresh/volatile token can briefly out-cap a real blue chip,
// which isn't what "most stable" means here. Revisit this list occasionally.
export const BLUE_CHIP_TOKENS = [
  { id: 'aero', contract: '0x3f5bf3edac59d650d8fdf9657a71f2f904a3a4ee' },
  { id: 'virtual-protocol', contract: '0x0b3e328455c4059eeb9e3f84b5543f74e24e7e1b' },
  { id: 'morpho', contract: '0xbaa5cc21fd487b8fcc2f632f3f4e8d37262a0842' },
  { id: 'based-brett', contract: '0x532f27101965dd16442e59d40670faf5ebb142e4' },
  { id: 'toshi', contract: '0xac1bd2486aaf3b5c0fc3fd868558b082a531b2b4' },
  { id: 'degen-base', contract: '0x4ed4e862860bed51a9570b96d89af5e1b0efefed' },
  { id: 'zora', contract: '0x1111111111166b7fe7bd91427724b487980afc69' },
  { id: 'higher', contract: '0x0578d8a44db98b23bf096a382e016e29a5ce0ffe' },
  { id: 'venice-token', contract: '0xacfe6019ed1a7dc6f7b508c02d1b04ec88cc21bf' },
  { id: 'kaito', contract: '0x98d0baa52b2d063e780de12f615f963fe8537553' },
  { id: 'bankercoin-2', contract: '0x22af33fe49fd1fa80c7149773dde5890d3c76f3b' },
];

// Replaced by a new contract but still listed on CoinGecko: the pre-merge AERO stood next to the current one in
// Top Losers (21.12.2026), and its Buy button led to the old token.
const RETIRED = new Set(['0x940181a94a35a4569e4529a3cdfb74e38fd98631']);

// Without a floor the worst drop of the day is usually a token nobody traded:
// a few hundred dollars of volume moves its price further than any real sell-off.
export const LOSER_MIN_VOLUME_USD = 25000;
// CoinGecko's volume counts centralized exchanges. A token can show millions
// traded on BingX or LBank and have no pool on Base at all (Bullbit, 06.10:
// $11.9M "volume", zero pools, #4 on Gainers with a Buy button that cannot
// work). Each token that can reach a board must have a Base pool this deep.
export const BOARD_MIN_POOL_LIQUIDITY_USD = 50000;
const BOARD_CANDIDATES = 20;
const BOARD_ROWS = 10;
const LIQ_TTL_MS = 6 * 3600 * 1000;
const LIQ_CHECKS_PER_RUN = 16;
// Coinbase lists 36 stocks, most with almost empty pools. The board shows the
// ten that actually trade; the rest are one click away on Stock Check.
const STOCK_BOARD_ROWS = 10;

// The honest price for a token given every pool DexScreener knows about it.
// These tokens have live pools quoting forty times the real price, and the
// reported liquidity of such a pool is inflated by that same wrong price — so
// "deepest pool wins" hands you the trap. The median price across pools cannot
// be moved by one outlier: take it as the reference, throw out anything more
// than 50% away from it, and only then pick the deepest. Returns null when the
// token has no pool at all, which is also the test for "can this be sold".
export function pickPoolPrice(pairs, contract) {
  const addr = String(contract).toLowerCase();
  const mine = (pairs || []).filter((p) => p.chainId === 'base'
    && p.baseToken && String(p.baseToken.address).toLowerCase() === addr
    && parseFloat(p.priceUsd) > 0);
  if (!mine.length) return null;
  const prices = mine.map((p) => parseFloat(p.priceUsd)).sort((a, b) => a - b);
  const median = prices[Math.floor(prices.length / 2)];
  const sane = mine.filter((p) => {
    const px = parseFloat(p.priceUsd);
    return px > median * 0.5 && px < median * 1.5;
  });
  if (!sane.length) return null;
  sane.sort((a, b) => ((b.liquidity && b.liquidity.usd) || 0) - ((a.liquidity && a.liquidity.usd) || 0));
  return { pair: sane[0], liquidity: (sane[0].liquidity && sane[0].liquidity.usd) || 0 };
}

const rowFromPair = (symbol, contract, p) => ({
  symbol,
  logo: (p.info && p.info.imageUrl) || '',
  contract,
  price: parseFloat(p.priceUsd),
  change24h: p.priceChange && p.priceChange.h24,
  volume24h: (p.volume && p.volume.h24) || 0,
});

// CoinGecko base-ecosystem markets -> the tokens that may appear on Losers/Gainers.
// Tokenized stocks have their own board; on 07.10 MUc and SNDKc showed up among the
// Gainers because CoinGecko files them under base-ecosystem too. Dropped by address and by name.
export function boardTokens(markets, native, stocks) {
  const stockAddr = new Set(stocks.map((t) => t.a.toLowerCase()));
  return markets
    .filter((m) => native[m.id] && m.total_volume > 0 && !NON_NATIVE_SYMBOLS.has((m.symbol || '').toUpperCase()))
    .filter((m) => !RETIRED.has(native[m.id]) && !stockAddr.has(native[m.id]) && !/tokeni[sz]ed stock/i.test(m.name || ''))
    .map((m) => ({
      symbol: (m.symbol || '').toUpperCase(),
      logo: m.image,
      contract: native[m.id],
      price: m.current_price,
      change24h: m.price_change_percentage_24h,
      volume24h: m.total_volume,
    }));
}

const losersOf = (tokens, n) => tokens
  .filter((t) => Number.isFinite(t.change24h) && t.change24h < 0 && t.volume24h >= LOSER_MIN_VOLUME_USD)
  .sort((a, b) => a.change24h - b.change24h).slice(0, n);
const gainersOf = (tokens, n) => tokens
  .filter((t) => Number.isFinite(t.change24h))
  .sort((a, b) => b.change24h - a.change24h).slice(0, n);

// Tokens that could reach a board, best-placed first: those are checked first
// when a run can't check them all.
export function candidates(tokens) {
  const out = [];
  const g = gainersOf(tokens, BOARD_CANDIDATES);
  const l = losersOf(tokens, BOARD_CANDIDATES);
  for (let i = 0; i < BOARD_CANDIDATES; i++) for (const t of [g[i], l[i]]) if (t && !out.includes(t)) out.push(t);
  return out;
}

// liq: {address: [1|0, checkedAtMs]}. A token never checked (or whose check
// could not be made) stays on the board: an outage should not empty it.
export function boardsFrom(tokens, liq) {
  const ok = tokens.filter((t) => !(liq[t.contract] && liq[t.contract][0] === 0));
  return { losers: losersOf(ok, BOARD_ROWS), gainers: gainersOf(ok, BOARD_ROWS) };
}

// One DexScreener answer per stock -> the board: the ten most traded, by the
// day's change. Each price comes from that stock's deepest honest pool.
export function stockRow(pairs, t) {
  const pick = pickPoolPrice(pairs, t.a);
  return pick ? rowFromPair(t.s, t.a, pick.pair) : null;
}
export function stockBoard(answers, stocks) {
  return boardFromRows(stocks.map((t, i) => stockRow(answers[i], t)));
}
export function boardFromRows(rows) {
  return rows.filter(Boolean)
    .sort((a, b) => (b.volume24h || 0) - (a.volume24h || 0))
    .slice(0, STOCK_BOARD_ROWS)
    .sort((a, b) => (b.change24h || 0) - (a.change24h || 0));
}

async function getJson(url, headers) {
  const r = await fetch(url, { headers: { accept: 'application/json', ...UA, ...(headers || {}) } });
  // An unread error body keeps the connection open; with many requests in flight Workers cancel the stalled ones.
  if (!r.ok) { if (r.body) r.body.cancel(); throw new Error(url.split('?')[0] + ' http ' + r.status); }
  return r.json();
}
// Workers keep 6 connections open at a time. 36 requests fired at once got cancelled as "stalled" and the stocks run
// saved nothing for hours (18.10.2026: "dexscreener returned no stock pools", board 3 h old), so they go 6 at a time.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// DexScreener puts the token asked about first; GeckoTerminal keeps the pool's own order ("USDC / NVDAc"), and the
// board only reads pools where the stock is first (18.10.2026: one row out of ten). Such a pool is turned around: the
// price is GeckoTerminal's price of the second token, and the 24h change is exact only against a dollar stablecoin
// (stock in USDC = 1 / (USDC in stock)), so pools paired with anything else are left out rather than guessed.
const DOLLARS = new Set(['usdc', 'usdbc', 'usdt', 'dai']);
export function stockFirst(p, addr) {
  if (String(p.baseToken && p.baseToken.address).toLowerCase() === addr) return p;
  if (String(p.quoteToken && p.quoteToken.address).toLowerCase() !== addr || !(parseFloat(p.quotePriceUsd) > 0)) return null;
  if (!DOLLARS.has(String(p.baseToken.symbol || '').toLowerCase())) return null;
  const h24 = p.priceChange && p.priceChange.h24;
  return { ...p, baseToken: p.quoteToken, quoteToken: p.baseToken, priceUsd: p.quotePriceUsd,
    priceChange: { ...p.priceChange, h24: h24 > -100 ? 100 / (1 + h24 / 100) - 100 : 0 } };
}
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}
const cgKey = (env) => (env.CG_KEY ? { 'x-cg-demo-api-key': env.CG_KEY } : {});
const readKV = async (env, key) => { try { return JSON.parse((await env.QUOTA.get(key)) || 'null'); } catch (e) { return null; } };

// The board as built on GitHub, whose runners DexScreener does not refuse. Taken
// only when it is full, under two hours old and newer than the board already saved;
// it keeps its own time, so the page shows its real age.
const SPARE_URL = 'https://raw.githubusercontent.com/araxis33/base-tools/boards-data/stocks-board.json';
async function takeSpare(env) {
  let spare;
  try { spare = await getJson(SPARE_URL); } catch (e) { return null; }
  if (!spare || !Array.isArray(spare.items) || spare.items.length < 8 || !(Date.now() - spare.ts < 2 * 3600e3)) return null;
  const out = (await readKV(env, KEY_BOARDS)) || {};
  if (out.stocks && out.stocks.ts >= spare.ts) return null;
  out.stocks = { ts: spare.ts, items: spare.items };
  await env.QUOTA.put(KEY_BOARDS, JSON.stringify(out));
  return spare;
}

// GitHub runs the copy's schedule every 3-5 hours instead of every 15 minutes (20.10.2026: 01:58, 07:19, 12:49 UTC),
// so the copy was mostly too old to take. A run started by request starts at once and takes ~30 s, so on the boards
// cron, five minutes before the stocks cron, the Worker asks GitHub for one. Needs the GH_DISPATCH_TOKEN secret: a
// fine-grained token for araxis33/base-tools with Actions read and write and nothing else. Without it nothing is asked.
const DISPATCH_URL = 'https://api.github.com/repos/araxis33/base-tools/actions/workflows/stocks-board.yml/dispatches';
export async function requestSpare(env) {
  if (!env.GH_DISPATCH_TOKEN) return { dispatched: false, why: 'no token' };
  const res = await fetch(DISPATCH_URL, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + env.GH_DISPATCH_TOKEN, accept: 'application/vnd.github+json', 'user-agent': 'deftools-check', 'content-type': 'application/json' },
    body: JSON.stringify({ ref: 'main' }),
  });
  return { dispatched: res.status === 204, status: res.status };
}

// The pairs-by-address endpoint answers Cloudflare's shared addresses with 429
// (09.10.2026), and the batched tokens endpoint picks a shallower pool for 14 of
// the 36, so each stock gets its own tokens request: 36, under the plan's 50.
export async function refreshStocks(env, now = Date.now()) {
  // 18.10.2026 DexScreener answered all 36 with 429 to Cloudflare's addresses for hours. After the first refusal the
  // rest of the run goes to GeckoTerminal (reshaped into DexScreener pairs by dex.js), one stock every 2.1 s because it
  // allows 30 calls a minute. Every fetch counts against the plan's 50 per run, so GeckoTerminal only gets what is left.
  const why = {};
  let dsDown = false, calls = 0;
  const note = (k) => { why[k] = (why[k] || 0) + 1; };
  const viaGT = async (t) => {
    if (calls >= CALLS_PER_RUN) { note('gt skipped'); return []; }
    calls++; await sleep(2100);
    try { note('gt'); return (await fallback('latest/dex/tokens/' + t.a)).pairs || []; } catch (e) { note('gt err'); return []; }
  };
  const parts = Math.ceil(STOCKS.length / STOCKS_PER_RUN), part = Math.floor(now / (15 * 60e3)) % parts;
  const size = Math.ceil(STOCKS.length / parts);
  const asked = (i) => Math.floor(i / size) === part;
  const answers = await mapLimit(STOCKS, 6, async (t, i) => {
    if (!asked(i)) return undefined;
    if (dsDown) return null;
    calls++;
    try { note('ds'); return (await getJson(DS + 'tokens/' + t.a)).pairs || []; }
    catch (e) { if (/http 429/.test(e.message)) dsDown = true; note((String(e.message).match(/http \d+/) || ['ds err'])[0]); return null; }
  });
  // Each stock's last row. A stock with none yet (the first run, or after a run of GitHub copies) starts from the
  // board already saved, so a run that asks one half does not rank that half alone.
  const saved = (await readKV(env, KEY_POOLS)) || {};
  const cache = saved.rows || (await readKV(env, KEY_STOCK_ROWS)) || {};
  const prev = ((await readKV(env, KEY_BOARDS)) || {}).stocks;
  // The saved board only fills gaps (its time is the board's, not the row's); GitHub's copy is a fresh read of every row.
  const seed = (b, fresh) => (b && Array.isArray(b.items) ? b.items : []).forEach((r) => {
    if (r && r.symbol && (fresh ? !(cache[r.symbol] && cache[r.symbol].ts >= b.ts) : !cache[r.symbol])) cache[r.symbol] = { ts: b.ts, row: r };
  });
  seed(prev, false);
  // GitHub's copy (scripts/stocks-board.mjs) comes before GeckoTerminal: GeckoTerminal refuses the same shared
  // addresses, and its refusals read as "no pools" (18.10.2026: 36 stocks asked, 2 rows).
  if (dsDown) {
    calls++;
    const spare = await takeSpare(env);
    if (spare) {
      seed(spare, true);
      const items = { ...saved.items };
      for (const s in spare.pools || {}) items[s] = { ...spare.pools[s], at: spare.ts };
      // What DexScreener did answer before refusing is newer than GitHub's copy for those stocks.
      core.TOKENS.forEach((t, i) => { if (answers[i] && answers[i].length) { const d = core.summarisePools(answers[i], t); if (d) items[t.s] = { ...d, at: now }; } });
      await env.QUOTA.put(KEY_POOLS, JSON.stringify({ ts: spare.ts, items, rows: cache }));
      console.log('stocks sources ' + JSON.stringify(why) + ' -> github copy');
      return { errors: [], rows: spare.items.length, pools: Object.keys(spare.pools || {}).length, source: 'github' };
    }
  }
  for (let i = 0; i < STOCKS.length; i++) if (answers[i] === null) answers[i] = await viaGT(STOCKS[i]);
  // The same answers feed Stock Check's chain check, which used to ask DexScreener 36 times per visit.
  // A stock not answered this run keeps its last summary (first live run: 25 of 30). Saved whatever the board does.
  const last = saved.items || {};
  const pools = {};
  core.TOKENS.forEach((t, i) => { const d = answers[i] && answers[i].length ? core.summarisePools(answers[i], t) : null; if (d) pools[t.s] = { ...d, at: now }; else if (last[t.s] && !(answers[i] && answers[i].length)) pools[t.s] = last[t.s]; }); // `at`: when this stock was read, as the rest may be newer
  // A stock asked this run gets a new row; an empty answer (a refusal reads the same) keeps the last row up to 2 h.
  const rows = boardFromRows(STOCKS.map((t, i) => {
    if (answers[i] !== undefined) {
      const row = stockRow(answers[i].map((p) => stockFirst(p, t.a)).filter(Boolean), t);
      if (row || answers[i].length || !cache[t.s]) cache[t.s] = { ts: now, row };
    }
    const c = cache[t.s];
    return c && now - c.ts < ROW_KEEP_MS ? c.row : null;
  }));
  await env.QUOTA.put(KEY_POOLS, JSON.stringify({ ts: now, items: pools, rows: cache }));
  console.log('stocks sources ' + JSON.stringify(why) + ' calls ' + calls);
  // A short board replaces a full one only when nothing better is coming: on 18.10.2026 a rate-limited run saved one
  // row (MRNAc) over ten. Fewer than 8 rows keeps the last board, which the page shows with its age.
  if (!rows.length || (rows.length < 8 && prev && prev.items && prev.items.length >= 8)) {
    return { errors: ['stocks: only ' + rows.length + ' rows, kept the last board ' + JSON.stringify(why)], pools: Object.keys(pools).length };
  }
  const out = (await readKV(env, KEY_BOARDS)) || {};
  out.stocks = { ts: now, items: rows };
  await env.QUOTA.put(KEY_BOARDS, JSON.stringify(out));
  return { errors: [], rows: rows.length, pools: Object.keys(pools).length };
}

export async function poolsResponse(env) {
  const saved = await env.QUOTA.get(KEY_POOLS, { cacheTtl: 60 });
  if (saved === null) return null;
  const { ts, items } = JSON.parse(saved), known = {};
  STOCKS.forEach((t) => { if (items && items[t.s]) known[t.s] = items[t.s]; }); // a stock taken off the list stays in KV, not on the page
  return JSON.stringify({ ts, items: known });
}

// Every 15 minutes: the boards themselves.
export async function refreshBoards(env, now = Date.now()) {
  const errors = [];
  const st = await getJson(STATIC_URL);

  const [markets, chips] = await Promise.allSettled([
    (async () => {
      const m = await getJson(CG + 'coins/markets?vs_currency=usd&category=base-ecosystem&order=volume_desc&per_page=250&page=1&price_change_percentage=24h', cgKey(env));
      const tokens = boardTokens(m, st.native, core.TOKENS.concat(core.RETIRED).map((t) => ({ s: t.s, a: t.a.toLowerCase() })));
      const liq = (await readKV(env, KEY_LIQ)) || {};
      if (new Date(now).getUTCMinutes() < 15) {
        const due = candidates(tokens).filter((t) => !liq[t.contract] || now - liq[t.contract][1] > LIQ_TTL_MS).slice(0, LIQ_CHECKS_PER_RUN);
        const fresh = {};
        let answered = 0;
        await mapLimit(due, 4, async (t) => {
          try {
            const j = await getJson(DS + 'tokens/' + t.contract);
            if (j.pairs && j.pairs.length) answered++;
            const pick = pickPoolPrice(j.pairs, t.contract);
            fresh[t.contract] = [pick && pick.liquidity >= BOARD_MIN_POOL_LIQUIDITY_USD ? 1 : 0, now];
          } catch (e) { /* unchecked: stays on the board */ }
        });
        // 07.10: DexScreener answered every token with "pairs": null for hours. "No pools for
        // anything" is an outage, not dead tokens: record nothing from such a run.
        if (answered) {
          for (const k of Object.keys(liq)) if (now - liq[k][1] > 4 * LIQ_TTL_MS) delete liq[k];
          Object.assign(liq, fresh);
          await env.QUOTA.put(KEY_LIQ, JSON.stringify(liq));
        }
      }
      return boardsFrom(tokens, liq);
    })(),
    (async () => {
      const m = await getJson(CG + 'coins/markets?vs_currency=usd&ids=' + BLUE_CHIP_TOKENS.map((t) => t.id).join(',') + '&price_change_percentage=24h', cgKey(env));
      return BLUE_CHIP_TOKENS.map((t) => {
        const x = m.find((y) => y.id === t.id);
        return x && { symbol: (x.symbol || '').toUpperCase(), logo: x.image, contract: t.contract, price: x.current_price,
          change24h: x.price_change_percentage_24h, volume24h: x.total_volume, marketCap: x.market_cap };
      }).filter(Boolean).sort((a, b) => (b.marketCap || 0) - (a.marketCap || 0)).slice(0, BOARD_ROWS);
    })(),
  ]);

  const fresh = {};
  if (markets.status === 'fulfilled') {
    fresh.losers = { ts: now, items: markets.value.losers };
    fresh.gainers = { ts: now, items: markets.value.gainers };
  } else errors.push('markets: ' + (markets.reason && markets.reason.message));
  if (chips.status === 'fulfilled') fresh.bluechips = { ts: now, items: chips.value };
  else errors.push('bluechips: ' + (chips.reason && chips.reason.message));
  // Read just before writing: the stocks run may have saved its board meanwhile.
  const out = { ...((await readKV(env, KEY_BOARDS)) || {}), ...fresh };
  await env.QUOTA.put(KEY_BOARDS, JSON.stringify(out));
  return { errors };
}

export async function boardsResponse(env) {
  const saved = await env.QUOTA.get(KEY_BOARDS, { cacheTtl: 60 });
  if (!saved || !saved.includes('"stocks"')) return saved;
  // A board saved before a stock left the list still names it, with a Buy button on the homepage.
  const out = JSON.parse(saved), gone = new Set(core.RETIRED.map((t) => t.s));
  if (!out.stocks || !Array.isArray(out.stocks.items) || !out.stocks.items.some((x) => gone.has(x.symbol))) return saved;
  out.stocks.items = out.stocks.items.filter((x) => !gone.has(x.symbol));
  return JSON.stringify(out);
}
