// deftools.xyz token check — the on-chain part runs in the visitor's browser.
//
// A port of meme-scout/checker.py (the Telegram bot's /check). Every source it
// calls answers browsers directly (checked 23.09.2026 from deftools.xyz):
// DexScreener, GoPlus, honeypot.is, GeckoTerminal, Blockscout, KyberSwap,
// CoinGecko and the Base / Robinhood Chain RPCs. No keys, no server. Only the
// project read (which needs an AI key and a web search) goes to our Worker.
//
// Keep the rules in step with checker.py: the thresholds and the reasons for
// them are written down there.

const CK = (() => {
  const BLOCKSCOUT = { base: 'https://base.blockscout.com', robinhood: 'https://robinhoodchain.blockscout.com' };
  const CHAIN_ID = { base: 8453, robinhood: 4663 };
  const RPC = { base: 'https://mainnet.base.org', robinhood: 'https://rpc.mainnet.chain.robinhood.com' };
  const USDC = { base: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' };
  // DexScreener through deftools' Worker (check-worker/dex.js): cached, with GeckoTerminal when DexScreener is down
  const DEX = 'https://deftools-check.araxis67.workers.dev/dex/';
  const STOCKS = 'https://deftools-check.araxis67.workers.dev/official-stocks'; // base.org/stocks, through our Worker
  const V4_POOL_MANAGER = { base: '0x498581ff718922c3f8e6a244956af099b2652b2b' };
  const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  const BURN = new Set(['0x000000000000000000000000000000000000dead', '0x0000000000000000000000000000000000000000']);
  const EXCHANGE_ETH = 500; // a wallet this rich is an exchange or a bridge, not an insider
  const MAJOR_CEX = ['Binance', 'Coinbase Exchange', 'Kraken', 'OKX', 'Bybit', 'Upbit', 'Bitget', 'KuCoin', 'Gate'];
  const DEX_WORDS = ['uniswap', 'aerodrome', 'pancake', 'sushi', 'baseswap', 'dex', 'balancer', 'curve', 'swap', 'velodrome'];
  const SNIPE_SECONDS = 6; // "bought in the first moments": three blocks when Base made one every 2 s
  const DEPLOYER_BUDGET_MS = 35000;
  const HOLDERS_BUDGET_MS = 30000;
  const ADDR_RE = /0x[a-fA-F0-9]{40}/;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const num = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : null; };
  const lower = (s) => (s || '').toLowerCase();
  const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '?');
  const withTimeout = (p, ms, fallback) => Promise.race([p, sleep(ms).then(() => fallback)]);

  // Blockscout without a key takes about five calls a second.
  let bsQueue = Promise.resolve();
  async function getJSON(url, opts = {}, tries = 3) {
    const isBs = url.includes('blockscout.com');
    for (let i = 0; i < tries; i++) {
      try {
        if (isBs) {
          const slot = bsQueue.then(() => sleep(220));
          bsQueue = slot;
          await slot;
        }
        const r = await fetch(url, opts);
        if (r.status === 429) { await sleep(2000 + 2500 * i); continue; }
        if (!r.ok) return null;
        return await r.json();
      } catch (e) {
        await sleep(800 * (i + 1));
      }
    }
    return null;
  }
  const bs = (chain, path, params) => {
    const q = params ? '?' + new URLSearchParams(params) : '';
    return BLOCKSCOUT[chain] ? getJSON(BLOCKSCOUT[chain] + path + q) : Promise.resolve(null);
  };
  async function rpc(chain, calls) {
    if (!RPC[chain]) return null;
    const body = calls.map(([method, params], id) => ({ jsonrpc: '2.0', id, method, params }));
    const res = await getJSON(RPC[chain], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return Array.isArray(res) ? res.sort((a, b) => a.id - b.id) : null;
  }
  const tsOf = (iso) => (iso ? Math.floor(Date.parse(iso.slice(0, 19) + 'Z') / 1000) : null);

  // ------------------------------------------------------------ sources

  const limit = (ms) => (AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined); // older browsers wait without a limit
  async function noPools(address) {
    const none = await Promise.all(['base', 'robinhood'].map(async (n) => {
      try {
        const r = await fetch(`https://api.geckoterminal.com/api/v2/networks/${n}/tokens/${address}/pools`, { signal: limit(10000) });
        return r.status === 404 || (r.ok && !((await r.json()).data || []).length);
      } catch (e) { return false; }
    }));
    return none.every(Boolean);
  }
  async function detectChain(address) {
    // Our Worker first. When it is refused, or answers "no pools", this browser asks DexScreener itself: its address is
    // not shared, and the Worker's stand-in (GeckoTerminal) looks for a 0x token on Base only.
    const ask = (base, ms) => getJSON(`${base}latest/dex/tokens/${address}`, { signal: limit(ms) }, 1);
    const pairsOf = (d) => (d && d.pairs) || [];
    let pairs = pairsOf(await ask(DEX, 22000));
    if (!pairs.length) pairs = pairsOf(await ask('https://api.dexscreener.com/', 10000));
    const liq = {};
    for (const p of pairs) liq[p.chainId] = (liq[p.chainId] || 0) + ((p.liquidity && p.liquidity.usd) || 0);
    const chain = Object.keys(liq).sort((a, b) => liq[b] - liq[a])[0];
    // An empty answer is not "no pools" until GeckoTerminal says so for both networks to this browser.
    return { chain, pairs: pairs.filter((p) => p.chainId === chain), failed: !pairs.length && !(await noPools(address)) };
  }

  async function goplus(chain, address) {
    if (!CHAIN_ID[chain]) return null;
    const d = await getJSON(`https://api.gopluslabs.io/api/v1/token_security/${CHAIN_ID[chain]}?contract_addresses=${address}`);
    return (d && d.result && d.result[address]) || null;
  }
  const honeypot = (chain, address) =>
    CHAIN_ID[chain] ? getJSON(`https://api.honeypot.is/v2/IsHoneypot?address=${address}&chainID=${CHAIN_ID[chain]}`) : null;
  // Is this one of Coinbase's tokenized stocks, or a token dressed up as one? 18.12.2026: NVDAc itself got
  // 1/10 "trap", and a fake NVDAC that shows $40M of liquidity was named as the real one.
  // Coinbase's exact spelling (NVDAc) is a disguise by itself. In other letter case (AIC, MAGIC) the ticker
  // may be a coincidence - there are 539 of them - so the name has to carry the company too.
  const STOCK_PREFIX = /^0xb2000000000000000000/;
  const CORP = new Set(['the', 'inc', 'corp', 'corporation', 'co', 'company', 'ltd', 'limited', 'plc', 'holdings', 'group', 'class', 'a', 'b', 'c', 'sa', 'nv']);
  const words = (s) => lower(s).replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter((w) => w && !CORP.has(w));
  function stockMatch(stocks, chain, address, symbol, name) {
    if (chain !== 'base') return {};
    // No list: a stock-like token cannot be told from its copy, so no verdict rather than a wrong one.
    if (!stocks) return STOCK_PREFIX.test(lower(address)) || /^[a-z.]{1,6}c$/i.test(symbol || '') ? { unknown: true } : {};
    const own = stocks.find((s) => s[1] === lower(address));
    if (own) return { official: own[0] };
    const s = stocks.find((x) => lower(x[0]) === lower(symbol));
    if (!s) return {};
    const root = lower(s[0]).slice(0, -1), w = words(name);
    const company = words(s[2]), said = lower(name).replace(/[^a-z0-9]+/g, '');
    const named = company.length > 0 && (said.includes(company.join('')) || (company[0].length >= 5 && said.includes(company[0])))
      || (root.length >= 3 && w.includes(root)) || w.includes('coinbase');
    return symbol === s[0] || named ? { copyOf: { ticker: s[0], address: s[1] } } : {};
  }
  async function officialList(chain) {
    const d = chain === 'base' ? await getJSON(STOCKS) : null;
    return d && Array.isArray(d.stocks) ? d.stocks : null;
  }
  async function geckoPools(chain, address) {
    const d = await getJSON(`https://api.geckoterminal.com/api/v2/networks/${chain}/tokens/${address}/pools`);
    return (d && d.data) || [];
  }
  async function cgListing(chain, address) {
    if (chain !== 'base') return null;
    const d = await getJSON(`https://api.coingecko.com/api/v3/coins/base/contract/${address}`);
    if (!d || d.error) return null;
    const cex = [...new Set((d.tickers || []).map((t) => t.market || {})
      .filter((m) => m.identifier && !DEX_WORDS.some((w) => m.identifier.includes(w))).map((m) => m.name))].sort();
    const links = d.links || {};
    return {
      rank: d.market_cap_rank, cex, id: d.id, name: d.name, updated: (d.last_updated || '').slice(0, 10),
      categories: (d.categories || []).slice(0, 6), genesis: d.genesis_date,
      description: ((d.description && d.description.en) || '').replace(/<[^>]+>/g, ' ').slice(0, 900),
      homepage: (links.homepage || []).filter(Boolean), repos: ((links.repos_url || {}).github || []).filter(Boolean),
      twitter: links.twitter_screen_name || '', telegram: links.telegram_channel_identifier || '',
      chats: (links.chat_url || []).filter(Boolean), whitepaper: links.whitepaper || '',
    };
  }
  async function kyberSell(chain, address, amountRaw) {
    if (!USDC[chain] || !(amountRaw > 0)) return null;
    const amt = BigInt(Math.floor(amountRaw)).toString();
    const d = await getJSON(`https://aggregator-api.kyberswap.com/${chain}/api/v1/routes?tokenIn=${address}&tokenOut=${USDC[chain]}&amountIn=${amt}`,
      { headers: { 'x-client-id': 'deftools' } });
    const rs = d && d.data && d.data.routeSummary;
    return rs ? [num(rs.amountInUsd) || 0, num(rs.amountOutUsd) || 0] : null;
  }

  // How big a sale moves the price by 1%: real KyberSwap quotes at growing sizes, the pool fees taken
  // out by a $100 quote first (a 1% fee pool would otherwise read as "no depth"), then log-interpolated.
  // The "move price 1%" depth is Blocktronics V2's liquidity pillar (05.10.2026); ours is the exit side.
  async function depth1pct(chain, address, price, decimals) {
    if (!USDC[chain] || !(price > 0)) return null;
    const small = await kyberSell(chain, address, (100 / price) * 10 ** decimals);
    if (!small || !(small[0] > 0)) return null;
    const fee = Math.max(0, (1 - small[1] / small[0]) * 100);
    let prev = { usd: 100, loss: 0 };
    for (const usd of [1000, 3000, 10000, 30000, 100000, 300000, 1000000]) {
      const q = await kyberSell(chain, address, (usd / price) * 10 ** decimals);
      if (!q || !(q[0] > 0)) return prev.usd > 100 ? { usd: prev.usd, atLeast: true } : null;
      const loss = (1 - q[1] / q[0]) * 100 - fee;
      if (loss > 1) {
        if (prev.usd === 100 && loss > 3) return { usd: 0, below: 1000 };
        const t = (1 - prev.loss) / (loss - prev.loss);
        return { usd: Math.round(Math.exp(Math.log(prev.usd) + t * (Math.log(usd) - Math.log(prev.usd)))) };
      }
      prev = { usd, loss };
      await sleep(150);
    }
    return { usd: 1000000, atLeast: true };
  }

  // The last 30 full days of the main pool: up days, price change, average volume (GeckoTerminal daily candles).
  async function month(chain, pool) {
    if (!pool) return null;
    const d = await getJSON(`https://api.geckoterminal.com/api/v2/networks/${chain}/pools/${pool}/ohlcv/day?limit=31&currency=usd&token=base`);
    const list = (((d || {}).data || {}).attributes || {}).ohlcv_list || [];
    const days = list.slice(1, 31); // newest first; [0] is today, not finished
    if (days.length < 7) return null;
    const up = days.filter((c) => c[4] > c[1]).length;
    const first = days[days.length - 1][1], last = days[0][4];
    return { days: days.length, up, change: first > 0 ? (last / first - 1) * 100 : null,
      vol: days.reduce((s, c) => s + (c[5] || 0), 0) / days.length };
  }

  // Other tokens with the same ticker on this chain, biggest first (see checker.py).
  async function sameTicker(chain, address, symbol) {
    const d = await getJSON(`${DEX}latest/dex/search?q=${encodeURIComponent(symbol)}`);
    const agg = {};
    for (const p of (d && d.pairs) || []) {
      const b = p.baseToken || {};
      if (p.chainId !== chain || lower(b.symbol) !== lower(symbol)) continue;
      const a = lower(b.address);
      const o = agg[a] || (agg[a] = { address: a, name: b.name, liq: 0 });
      o.liq += (p.liquidity && p.liquidity.usd) || 0;
    }
    return Object.values(agg).filter((o) => o.address !== address).sort((x, y) => y.liq - x.liq);
  }

  async function addressTxs(chain, address, maxPages = 6) {
    let items = [], params = null;
    for (let i = 0; i < maxPages; i++) {
      const d = await bs(chain, `/api/v2/addresses/${address}/transactions`, params);
      if (!d) return [items, false];
      items = items.concat(d.items || []);
      params = d.next_page_params;
      if (!params) return [items, true];
    }
    return [items, false];
  }
  async function funderOf(chain, address, txs, complete, maxPages = 6, before = null) {
    if (!txs) [txs, complete] = await addressTxs(chain, address, maxPages);
    if (!complete) return [null, null, null];
    for (const t of [...txs].reverse()) {
      const v = Number(BigInt(t.value || '0') / 10n ** 12n) / 1e6; // ETH
      if (v < 0.0005) continue; // dust or address poisoning
      if (before && (tsOf(t.timestamp) || 0) > before) continue;
      const to = lower(t.to && t.to.hash), frm = lower(t.from && t.from.hash);
      if (to === address && frm !== address) return [frm, tsOf(t.timestamp), v];
    }
    return [null, null, null];
  }
  const profiles = new Map();
  async function walletProfile(chain, address) {
    if (!profiles.has(address)) {
      const d = (await bs(chain, `/api/v2/addresses/${address}`)) || {};
      const tags = ((d.metadata || {}).tags || []).map((t) => t.display_name).filter(Boolean);
      const eth = d.coin_balance ? Number(BigInt(d.coin_balance) / 10n ** 15n) / 1000 : 0;
      profiles.set(address, { name: d.name || tags[0] || null, eth,
        exchange: eth >= EXCHANGE_ETH || tags.some((t) => /exchange/i.test(t)) });
    }
    return profiles.get(address);
  }

  // Fills `out` as it goes (a caller out of time keeps what was found) and reads
  // back only 150 transactions: a burner is shorter; a longer history is an old
  // active wallet, and that is the finding (see checker.py).
  async function deployerRecord(chain, token, tx, out) {
    Object.assign(out, { dev: null, factory: null, launches: [], funder: null, funderLabel: null, fundedBeforeMin: null });
    if (!tx) return out;
    const dev = lower(tx.from && tx.from.hash);
    const to = tx.to || {};
    out.dev = dev;
    out.deployTs = tsOf(tx.timestamp);
    if (to.hash) out.factory = to.name || to.hash;
    const [txs, complete] = await addressTxs(chain, dev, 3);
    out.devTxCount = txs.length;
    out.devHistoryComplete = complete;
    let created = txs.filter((t) => t.created_contract).map((t) => lower(t.created_contract.hash));
    if (to.hash) {
      const same = txs.filter((t) => lower(t.to && t.to.hash) === lower(to.hash) && t.status === 'ok').slice(0, 10);
      const inners = await Promise.all(same.map((t) => bs(chain, `/api/v2/transactions/${t.hash}/internal-transactions`)));
      for (const inner of inners) for (const it of (inner && inner.items) || []) if (it.created_contract) created.push(lower(it.created_contract.hash));
    }
    created = [...new Set(created)].filter((c) => c !== token);
    if (created.length) {
      const launches = {};
      for (let i = 0; i < Math.min(created.length, 60); i += 30) {
        const d = await getJSON(`${DEX}tokens/v1/${chain}/${created.slice(i, i + 30).join(',')}`);
        for (const p of d || []) {
          const a = lower(p.baseToken && p.baseToken.address);
          const o = launches[a] || (launches[a] = { symbol: p.baseToken && p.baseToken.symbol, liq: 0 });
          o.liq += (p.liquidity && p.liquidity.usd) || 0;
        }
      }
      out.launches = Object.entries(launches).map(([address, o]) => ({ address, ...o }));
      out.contractsCreated = created.length;
    }
    const [funder, ts, amount] = await funderOf(chain, dev, txs, complete, 6, out.deployTs);
    out.funder = funder;
    out.funderAmount = amount;
    if (funder) {
      const p = await walletProfile(chain, funder);
      out.funderLabel = p.name || (p.exchange ? 'exchange' : null);
    }
    if (ts && out.deployTs) out.fundedBeforeMin = (out.deployTs - ts) / 60;
    return out;
  }

  async function holderMap(chain, token, totalRaw, dev, lpAddrs, gp) {
    const d = await bs(chain, `/api/v2/tokens/${token}/holders`);
    // Both holder lists can lag a new coin: Blockscout listed 9 holders and a 0.8% top wallet for
    // a coin where one wallet held 99.98% (GoPlus had it right, 07.11.2026). So the two lists are
    // merged and every balance is read from the chain.
    const src = new Map();
    for (const h of ((d && d.items) || []).slice(0, 20)) {
      const a = h.address || {};
      if (a.hash) src.set(lower(a.hash), { contract: !!a.is_contract, name: a.name, raw: BigInt(h.value || '0'), inBs: true });
    }
    for (const h of ((gp && gp.holders) || []).slice(0, 20)) {
      const addr = lower(h.address);
      if (addr && !src.has(addr)) src.set(addr, { contract: String(h.is_contract) === '1', name: h.tag || undefined, raw: null, gpPct: (num(h.percent) || 0) * 100 });
    }
    const addrs = [...src.keys()];
    // mainnet.base.org answers 25 calls a second: in one 40-call batch 15 came back
    // "25/second request limit reached" (07.11.2026). Batches of 10, half a second apart.
    const calls = addrs.map((a) => ['eth_call', [{ to: token, data: '0x70a08231' + a.slice(2).padStart(64, '0') }, 'latest']])
      .concat([['eth_call', [{ to: token, data: '0x18160ddd' }, 'latest']]]);
    let res = null;
    if (addrs.length) {
      res = [];
      for (let i = 0; i < calls.length; i += 10) {
        if (i) await sleep(500);
        const part = await rpc(chain, calls.slice(i, i + 10));
        for (let j = 0; j < Math.min(10, calls.length - i); j++) res.push((part && part[j]) || null);
      }
    }
    const word = (r) => (r && r.result && r.result.length >= 66 ? BigInt(r.result.slice(0, 66)) : null);
    const supply = (res && word(res[addrs.length])) || totalRaw;
    const rows = addrs.map((addr, i) => {
      const s = src.get(addr);
      const raw = (res && word(res[i])) ?? s.raw;
      const pct = raw !== null && supply ? Number(raw * 1000000n / supply) / 10000 : (s.gpPct || 0);
      const kind = BURN.has(addr) ? 'burn' : lpAddrs.has(addr) ? 'pool' : s.contract ? 'contract' : 'wallet';
      return { address: addr, pct, kind, name: s.name, isDev: addr === dev, inBs: !!s.inBs };
    }).sort((a, b) => b.pct - a.pct).slice(0, 20);
    // A holder with 1%+ that Blockscout did not list: its list was behind.
    const behind = rows.some((r) => !r.inBs && r.pct >= 1);
    const wallets = rows.filter((r) => r.kind === 'wallet').slice(0, 10);
    let done = 0;
    const work = wallets.map(async (r) => {
      [r.funder] = await funderOf(chain, r.address, null, null, 2);
      const tt = await bs(chain, `/api/v2/addresses/${r.address}/token-transfers`, { token });
      // A failed call is "not checked", not "nothing found" (see checker.py).
      r.checked = tt !== null;
      const items = (tt && tt.items) || [];
      if (items.length) {
        const src = lower(items[items.length - 1].from && items[items.length - 1].from.hash);
        r.gotFrom = lpAddrs.has(src) ? 'pool' : src;
      }
      done++;
    });
    await withTimeout(Promise.all(work), HOLDERS_BUDGET_MS);
    const unchecked = wallets.filter((r) => !r.checked).length;
    // Which big wallets are exchanges: they hold customers' coins, not a whale's.
    const bigWallets = rows.filter((r) => r.kind === 'wallet' && r.pct >= 1).slice(0, 6);
    const profs = await Promise.all(bigWallets.map((r) => walletProfile(chain, r.address)));
    bigWallets.forEach((r, i) => { r.exchange = profs[i].exchange; });
    const fromDev = wallets.filter((r) => dev && r.gotFrom === dev);
    for (const r of fromDev) r.exchange = (await walletProfile(chain, r.address)).exchange;
    const group = (key) => {
      const g = {};
      for (const r of wallets) if (r[key] && r[key] !== 'pool' && r[key] !== dev && !BURN.has(r[key])) (g[r[key]] = g[r[key]] || []).push(r);
      return Object.entries(g).filter(([, v]) => v.length >= 2 && v.reduce((s, r) => s + r.pct, 0) >= 3)
        .sort((a, b) => b[1].reduce((s, r) => s + r.pct, 0) - a[1].reduce((s, r) => s + r.pct, 0));
    };
    let clusters = group('funder');
    const kept = [];
    for (const [f, g] of clusters.slice(0, 3)) if (!(await walletProfile(chain, f)).exchange) kept.push([f, g]);
    clusters = kept;
    return { rows, clusters, handed: group('gotFrom'), fromDev,
      devFunded: wallets.filter((r) => dev && r.funder === dev), unchecked, behind };
  }

  // First block at or after a time, from block timestamps. Never from a block time:
  // Base went from 2 s to 0.2 s blocks on 5.11.2026.
  async function blockAtTime(chain, targetSec, head) {
    const before = async (n) => {
      const r = await rpc(chain, [['eth_getBlockByNumber', ['0x' + n.toString(16), false]]]);
      const b = r && r[0] && r[0].result;
      if (!b) throw new Error('no block ' + n);
      return parseInt(b.timestamp, 16) < targetSec;
    };
    let hi = head, lo = 0;
    for (let step = 1000; hi > 0; step *= 2) {
      const probe = Math.max(0, hi - step);
      if (await before(probe)) { lo = probe + 1; break; }
      hi = probe;
    }
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (await before(mid)) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  async function snipers(chain, token, creationBlock, poolCreatedMs, lpAddrs, totalRaw, dev) {
    if (!totalRaw || !RPC[chain]) return null;
    let start = creationBlock;
    if (poolCreatedMs) {
      const head = await rpc(chain, [['eth_getBlockByNumber', ['latest', false]]]);
      const blk = head && head[0] && head[0].result;
      if (blk) {
        const n = parseInt(blk.number, 16);
        const fromTime = await blockAtTime(chain, Math.floor(poolCreatedMs / 1000) - 120, n).catch(() => null);
        if (fromTime != null) start = Math.max(creationBlock || 0, fromTime);
      }
    }
    if (!start) return null;
    const pools = new Set(lpAddrs);
    if (V4_POOL_MANAGER[chain]) pools.add(V4_POOL_MANAGER[chain]);
    const res = await rpc(chain, [['eth_getLogs', [{ address: token, topics: [TRANSFER],
      fromBlock: '0x' + start.toString(16), toBlock: '0x' + (start + 1800).toString(16) }]]]);
    const logs = res && res[0] && res[0].result;
    if (!Array.isArray(logs)) return null;
    const buys = [];
    for (const lg of logs) {
      const t = lg.topics || [];
      if (t.length < 3) continue;
      const frm = '0x' + t[1].slice(-40), to = '0x' + t[2].slice(-40);
      if (pools.has(frm) && !pools.has(to) && !BURN.has(to) && to !== dev) buys.push([parseInt(lg.blockNumber, 16), to]);
    }
    if (!buys.length) return { found: false };
    const first = Math.min(...buys.map((b) => b[0]));
    // The first moments in this chain's blocks at that time, measured on the window just read.
    const ends = await rpc(chain, [start, start + 1800].map((n) => ['eth_getBlockByNumber', ['0x' + n.toString(16), false]]));
    const t0 = ends && ends[0] && ends[0].result, t1 = ends && ends[1] && ends[1].result;
    const secPerBlock = t0 && t1 ? (parseInt(t1.timestamp, 16) - parseInt(t0.timestamp, 16)) / 1800 : 2;
    const snipeBlocks = Math.max(1, Math.round(SNIPE_SECONDS / (secPerBlock || 2)));
    const early = [...new Set(buys.filter((b) => b[0] < first + snipeBlocks).map((b) => b[1]))];
    const sameBlock = new Set(buys.filter((b) => b[0] === first).map((b) => b[1])).size;
    const bal = await rpc(chain, early.slice(0, 60).map((a) => ['eth_call', [{ to: token, data: '0x70a08231' + a.slice(2).padStart(64, '0') }, 'latest']]));
    let held = 0n;
    for (const x of bal || []) if (x.result && x.result.startsWith('0x') && x.result.length > 2) held += BigInt(x.result);
    return { found: true, early: early.length, sameBlock, stillPct: Number(held * 1000000n / totalRaw) / 10000 };
  }

  // ------------------------------------------------------------ collect

  async function collect(address, onStep = () => {}) {
    address = lower(address);
    onStep('market');
    const { chain, pairs, failed } = await detectChain(address);
    // 17.12.2026: the VIRTUAL sample came back "TRUST 1/10, the coin is dead" when DexScreener did not answer.
    if (!chain && failed) return { error: 'source' };
    if (!chain) {
      // A rugged coin has no pools left; "check the address" sent people hunting
      // for a typo. If the contract exists, the coin is dead - say so.
      for (const c of ['base', 'robinhood']) {
        const t = await bs(c, `/api/v2/tokens/${address}`);
        if (t && t.symbol) return { error: 'dead', chain: c, symbol: t.symbol, name: t.name || '' };
      }
      return { error: 'notfound' };
    }
    if (!BLOCKSCOUT[chain]) return { error: 'chain', chain };

    onStep('contract');
    const [gp, hp, pools, info, tokenInfo, cg, stocks] = await Promise.all([
      goplus(chain, address), honeypot(chain, address), geckoPools(chain, address),
      bs(chain, `/api/v2/addresses/${address}`), bs(chain, `/api/v2/tokens/${address}`), cgListing(chain, address), officialList(chain)]);

    // Its own side of a pair: in an X/NVDAc pool the base token can be NVDAc while X is being checked.
    const main = pairs.flatMap((p) => [p.baseToken, p.quoteToken]).find((t) => t && lower(t.address) === address) || {};
    const stock = stockMatch(stocks, chain, address, main.symbol, main.name);
    if (stock.unknown) return { error: 'stocks' };

    // Doppler tokens (every Bankr launch) are "mintable" only as capped inflation: the verified DERC20
    // code allows at most 2% a year to the owner, and none before the pool is unlocked. GoPlus just says
    // "mintable" (BLOCKTRONICS lost 2.5 points for it, 05.10.2026). Trust it only for the verified DERC20.
    let mintCap = null;
    if (gp && String(gp.is_mintable) === '1' && info && info.is_verified && info.name === 'DERC20') {
      const r = await rpc(chain, [['eth_call', [{ to: address, data: '0x20720df7' }, 'latest']], ['eth_call', [{ to: address, data: '0x13cff13d' }, 'latest']]]);
      const rate = r && r[0] && r[0].result && r[0].result.length === 66 ? BigInt(r[0].result) : null;
      const start = r && r[1] && r[1].result && r[1].result.length === 66 ? BigInt(r[1].result) : null;
      if (rate !== null && start !== null && rate <= 20000000000000000n) mintCap = { pct: Number(rate) / 1e16, started: start > 0n };
    }

    const decimals = parseInt((tokenInfo && tokenInfo.decimals) || '18', 10);
    const totalRaw = tokenInfo && tokenInfo.total_supply ? BigInt(tokenInfo.total_supply) : 0n;
    const lpAddrs = new Set(pairs.map((p) => lower(p.pairAddress)));
    for (const p of pools) lpAddrs.add(lower(p.attributes.address));
    const creation = info && info.creation_transaction_hash;
    const tx = creation ? await bs(chain, `/api/v2/transactions/${creation}`) : null;
    const dev = lower(tx && tx.from && tx.from.hash) || null;
    const best = pairs.slice().sort((a, b) => ((b.liquidity || {}).usd || 0) - ((a.liquidity || {}).usd || 0))[0];
    const price = num(best.priceUsd) || 0;
    const created = pairs.map((p) => p.pairCreatedAt).filter(Boolean);
    const createdMs = created.length ? Math.min(...created) : null;

    onStep('people');
    const sell = async (usd) => (price > 0 ? kyberSell(chain, address, (usd / price) * 10 ** decimals) : null);
    const [devInfo, holders, q500, q5000, snipe, twins, depth, mon] = await Promise.all([
      (async () => { const part = {}; await withTimeout(deployerRecord(chain, address, tx, part), DEPLOYER_BUDGET_MS);
        if (!part.dev) part.dev = dev; if (!part.launches) part.launches = []; return part; })(),
      holderMap(chain, address, totalRaw, dev, lpAddrs, gp),
      sell(500), sell(5000),
      snipers(chain, address, tx && tx.block_number ? Number(tx.block_number) : null, createdMs, lpAddrs, totalRaw, dev),
      sameTicker(chain, address, (best.baseToken || {}).symbol || ''),
      withTimeout(depth1pct(chain, address, price, decimals), 25000, null),
      month(chain, best.pairAddress)]);

    const sum = (f) => pools.reduce((s, p) => s + ((((p.attributes.transactions || {}).h24) || {})[f] || 0), 0);
    const infoBlock = best.info || {};
    return {
      chain, address, symbol: (best.baseToken || {}).symbol || '?', name: (best.baseToken || {}).name || '?',
      price, liq: pairs.reduce((s, p) => s + ((p.liquidity || {}).usd || 0), 0),
      vol: pairs.reduce((s, p) => s + ((p.volume || {}).h24 || 0), 0),
      // Median over pools: one pool can report a wrong cap (VIRTUAL, 23.09.2026).
      mcap: (() => { const m = pairs.map((p) => num(p.marketCap || p.fdv)).filter(Boolean).sort((a, b) => a - b); return m.length ? m[Math.floor(m.length / 2)] : 0; })(),
      ageH: createdMs ? (Date.now() - createdMs) / 3600000 : null,
      // Empty GeckoTerminal answer = unknown, not zero (TIBBIR showed "0 buyers").
      pools: pairs.length, buyers: pools.length ? sum('buyers') : null, sellers: pools.length ? sum('sellers') : null,
      buys: pools.length ? sum('buys') : null,
      dsSells: pairs.reduce((s, p) => s + (((p.txns || {}).h24 || {}).sells || 0), 0),
      websites: (infoBlock.websites || []).map((w) => w.url), socials: (infoBlock.socials || []).map((s) => [s.type, s.url]),
      verified: info ? info.is_verified : null,
      // The larger count: either source can lag a new coin (Blockscout said 9, GoPlus 5 466, 07.11.2026).
      holderCount: Math.max(parseInt((tokenInfo && tokenInfo.holders_count) || '0', 10) || 0, parseInt((gp && gp.holder_count) || '0', 10) || 0),
      stock,
      cg: cg || {}, gp: gp || {}, hp: hp || {}, dev: devInfo, holders, snipe, twins, mintCap, depth, month: mon,
      dsBuys: pairs.reduce((s, p) => s + (((p.txns || {}).h24 || {}).buys || 0), 0),
      exits: Object.fromEntries([[500, q500], [5000, q5000]].filter(([, q]) => q && q[0] > 0)),
      pairLiq: Object.fromEntries(pairs.map((p) => [lower(p.pairAddress), (p.liquidity || {}).usd || 0])),
      url: best.url,
    };
  }

  // ------------------------------------------------------------ rules

  function lpStatus(d) {
    const dex = d.gp.dex || [];
    const v2 = dex.filter((x) => (x.liquidity_type || '').includes('V2'));
    const main = v2.slice().sort((a, b) => (num(b.liquidity) || 0) - (num(a.liquidity) || 0))[0];
    const pairLiq = main ? d.pairLiq[lower(main.pair)] || 0 : 0;
    const out = { v2: v2.length > 0, onlyV3V4: dex.length > 0 && !v2.length, lockedPct: null, top: null,
      share: d.liq ? (pairLiq / d.liq) * 100 : 0 };
    const hs = d.gp.lp_holders || [];
    if (!v2.length || !hs.length) return out;
    let locked = 0;
    for (const h of hs) {
      const pct = (num(h.percent) || 0) * 100, addr = lower(h.address), tag = lower(h.tag);
      if (String(h.is_locked) === '1' || tag.includes('lock') || tag.includes('burn') || BURN.has(addr)) locked += pct;
      else if (!out.top || pct > out.top.pct) out.top = { addr, pct, contract: String(h.is_contract) === '1' };
    }
    out.lockedPct = locked;
    return out;
  }

  function maturity(d) {
    const cex = d.cg.cex || [];
    const majors = MAJOR_CEX.filter((x) => cex.includes(x));
    const ageD = (d.ageH || 0) / 24;
    const facts = { ageD, holders: d.holderCount, cex: cex.length, majors, rank: d.cg.rank };
    if (ageD >= 180 && d.liq >= 1e6 && (majors.length || d.holderCount >= 100000)) return { level: 'mature', ...facts };
    if (ageD >= 30 && d.liq >= 250000 && cex.length >= 3) return { level: 'grown', ...facts };
    // A coin that has traded for half a year with thousands of holders is no newcomer, even
    // without centralised exchanges (ALTT, 670 days, 19 789 holders, was scored "new" on 05.10.2026).
    if (ageD >= 180 && d.liq >= 100000 && d.holderCount >= 5000) return { level: 'grown', ...facts };
    return { level: 'new', ...facts };
  }

  // Risk from weighted findings - a line-for-line port of checker.assess (the
  // reasons for each weight are written down there). Findings are
  // [key, ...args]; up/down carry points, hard carries the minimum risk.
  // Shown to people as TRUST = 11 - risk (10 = most trustworthy).
  const RISK_START = { mature: [1.5, 1], grown: [3.0, 3], new: [4.5, 4] };

  function assess(d) {
    const hard = [], up = [], down = [];
    const gp = d.gp, hp = d.hp;
    const flag = (k) => String(gp[k]) === '1';
    const add = (f, pts) => up.push([f, pts]);
    const minus = (f, pts) => down.push([f, pts]);
    // honeypot.is cannot run a sale of Coinbase's stock tokens: it answers "STF", "trap" and "sell tax 100%"
    // for NVDAc while thousands of sales go through a day. For them its answer is no evidence; GoPlus's is.
    const stock = d.stock || {};
    const hpRes = stock.official ? {} : hp.honeypotResult || {}, sim = stock.official ? {} : hp.simulationResult || {};
    // 09.10.2026: honeypot.is said "HONEYPOT DETECTED" for SURPLUS while its own
    // simulation sold at 0% tax, GoPlus found nothing, and the token had ~800 sells
    // in 24 hours on a $1.1M pool. One source's label against what the chain shows
    // is not a trap: it stays a trap only when the sells don't actually go through.
    const simSells = hp.simulationSuccess === true && (num(sim.sellTax) ?? 100) <= 10;
    const chainSells = String(gp.is_honeypot) === '0' && (d.dsSells || 0) >= 50;
    if (flag('is_honeypot') || (hpRes.isHoneypot && !(simSells && chainSells))) hard.push([['honeypot'], 10]);
    else if (hpRes.isHoneypot) add(['hpDisputed', d.dsSells], 1);
    let sellTax = num(sim.sellTax);
    if (sellTax === null && gp.sell_tax !== undefined && gp.sell_tax !== '') sellTax = (num(gp.sell_tax) || 0) * 100;
    if (sellTax !== null && sellTax > 30) hard.push([['sellTaxHigh', sellTax], 10]);
    else if (sellTax !== null && sellTax > 10) hard.push([['sellTaxHigh', sellTax], 8]);
    else if (sellTax !== null && sellTax > 3) add(['sellTax', sellTax], 1.5);
    const owner = lower(gp.owner_address);
    const ownerLive = owner && !BURN.has(owner);
    if (flag('is_mintable') && ownerLive) {
      if (d.mintCap) add(['mintCapped', d.mintCap.pct, d.mintCap.started], d.mintCap.started ? 0.5 : 0.2);
      else add(['mint'], 2.5);
    }
    if (flag('can_take_back_ownership')) add(['takeBack'], 3);
    if (flag('hidden_owner')) {
      add(['hiddenRoles'], 1);
      if (flag('owner_change_balance')) add(['rolesBalance'], 1);
      if (flag('is_mintable')) add(['rolesMint'], 1);
    }
    if (flag('is_blacklisted') && ownerLive) add(['blacklist'], 1);
    if (flag('slippage_modifiable') && ownerLive) add(['taxChange'], 2.5);
    if (flag('cannot_sell_all')) hard.push([['cannotSellAll'], 9]);
    if (flag('is_proxy')) add(['proxy'], 0.5);
    // Blockscout misses code that Basescan and GoPlus have (a fake NVDAc, 26.12.2026): one "no" is not hidden code.
    if (d.verified === false && String(gp.is_open_source) !== '1') add(['unverified'], 1);
    if (flag('transfer_pausable') && ownerLive) add(['pause'], 2.5);
    if (flag('personal_slippage_modifiable')) hard.push([['personalTax'], 9]);
    if (flag('trading_cooldown')) add(['cooldown'], 0.5);
    if (flag('anti_whale_modifiable') && ownerLive) add(['antiWhale'], 0.5);
    if (flag('external_call')) add(['externalCall'], 0.5);
    if (flag('honeypot_with_same_creator')) add(['creatorHoneypots'], 4);

    const lp = lpStatus(d);
    const devAddr = lower(d.dev.dev);
    if (lp.v2 && lp.lockedPct !== null && lp.share >= 10 && lp.share < 50) {
      if (lp.lockedPct < 50 && lp.top && lp.top.pct > 50) add(['lpPartUnlocked', lp.share], 1);
    } else if (lp.v2 && lp.lockedPct !== null && lp.share >= 50) {
      if (lp.top && lp.top.addr === devAddr && lp.top.pct > 50) add(['lpAtDev', lp.top.pct], 4);
      else if (lp.lockedPct < 50 && lp.top && lp.top.pct > 50 && d.liq >= 5000) {
        if (lp.top.contract) add(['lpInContract', lp.top.pct], 1);
        else add(['lpUnlocked', lp.top.pct], 3);
      } else if (lp.lockedPct >= 90) minus(['lpLocked', lp.lockedPct], 1);
    }
    const sn = d.snipe || {};
    if (sn.found && sn.stillPct > 15) add(['snipersHold', sn.stillPct], sn.stillPct > 30 ? 2.5 : 1.5);
    const h = d.holders;
    const devRow = h.rows.find((r) => r.isDev);
    const creatorPct = Math.max((num(gp.creator_percent) || 0) * 100, devRow ? devRow.pct : 0);
    if (creatorPct > 5) add(['creatorHolds', creatorPct], creatorPct > 15 ? 2.5 : 1.2);

    if (d.liq < 5000) hard.push([['lowLiq', d.liq], 8]);
    else if (d.liq < 25000) add(['lowLiq', d.liq], 1.5);
    const trap = hard.some((x) => x[0][0] === 'honeypot');
    if (d.exits[500] && !trap) {
      const [i, o] = d.exits[500];
      const loss = (1 - o / i) * 100;
      if (loss > 15) add(['exitLoss', loss], 3);
      else if (loss > 5) add(['exitLoss', loss], 1.5);
      else minus(['exitOk', loss], 0.5);
    }
    // Exchange hot wallets hold customers' coins: not concentration.
    // What could not be checked is said plainly, but costs nothing: not finding is not finding bad (his rule 09.10.2026).
    const unchecked = [];
    if (stock.official) { minus(['officialStock', stock.official], 1); unchecked.push(['stockNoSim', d.dsSells || 0]); }
    if (!h.rows.length) unchecked.push(['holdersUnknown']);
    if (h.behind) unchecked.push(['holdersBehind']);
    const wallets = h.rows.filter((r) => r.kind === 'wallet' && !r.exchange);
    const top10 = wallets.slice(0, 10).reduce((s, r) => s + r.pct, 0);
    if (top10 > 50) add(['top10', top10], 2.5);
    else if (top10 > 30) add(['top10', top10], 1.2);
    if (h.clusters.length) {
      const g = h.clusters[0][1], share = g.reduce((s, r) => s + r.pct, 0);
      add(['cluster', g.length, share], share > 20 ? 2.5 : share > 5 ? 1 : 0.3);
    }
    const toEx = h.fromDev.filter((r) => r.exchange);
    if (toEx.length) add(['devToExchanges', toEx.reduce((s, r) => s + r.pct, 0)], 2);
    if (h.fromDev.length) {
      const share = h.fromDev.reduce((s, r) => s + r.pct, 0);
      add(['fromDev', h.fromDev.length, share], share > 15 ? 3 : share > 5 ? 1.5 : 0.5);
    }
    if (h.handed.length) {
      const g = h.handed[0][1], share = g.reduce((s, r) => s + r.pct, 0);
      add(['handed', g.length, share], share > 10 ? 1 : 0.3);
    }
    if (h.devFunded.length) add(['devFunded', h.devFunded.length], 1.5);
    const launches = d.dev.launches || [];
    if (launches.length) {
      const dead = launches.filter((l) => l.liq < 1000).length;
      if (launches.length >= 3 && dead / launches.length >= 0.8) add(['serialDead', launches.length, dead], 3);
      else if (dead) add(['someDead', launches.length, dead], 1);
    }
    // A burner deployer matters at launch; a coin that has lived for months since says more than how it was launched.
    const ageD = (d.ageH || 0) / 24;
    if (d.dev.fundedBeforeMin !== null && d.dev.fundedBeforeMin !== undefined && d.dev.fundedBeforeMin < 60
      && !d.dev.funderLabel && (d.dev.funderAmount || 0) < 0.05) add(['burner', d.dev.fundedBeforeMin], ageD >= 90 ? 0.5 : ageD >= 30 ? 1 : 1.5);
    if (d.buyers === null) {
      if (d.dsBuys >= 300) minus(['buysMany', d.dsBuys], 0.5);
      else if (d.dsBuys < 20) add(['buysFew', d.dsBuys], 1.5);
    } else if (d.buyers >= 300) minus(['buyersMany', d.buyers], 0.5);
    else if (d.buyers < 50) add(['buyersFew', d.buyers], 1.5);
    if (d.liq && d.vol / d.liq > 20) add(['wash'], 1.5);
    if (d.buyers && d.buys && d.buys / d.buyers > 8) add(['bots', d.buys / d.buyers], 1);
    // What is clean has to count too, not only what is wrong (his note 05.10.2026).
    // A stock token has an issuer behind it: "no owner found" is not "nobody controls it".
    if (!stock.official && Object.keys(gp).length && !ownerLive && !flag('is_proxy') && !flag('hidden_owner')) minus(['renounced'], 0.5);
    if (d.holderCount >= 5000) minus(['holdersMany', d.holderCount], 0.5);
    const trapped = hard.some((x) => x[0][0] === 'honeypot');
    if (d.depth && !trapped && d.depth.usd >= 50000) minus(['deep', d.depth.usd, !!d.depth.atLeast], 0.5);
    if (ageD >= 365 && d.liq >= 50000) minus(['survived', ageD], 0.5);
    if (d.ageH !== null && d.ageH < 24) add(['young', d.ageH], 1.5);
    else if (d.ageH !== null && d.ageH < 24 * 7) add(['youngDays', d.ageH / 24], 0.5);
    if (d.liq >= 10000 && d.dsBuys < 5 && d.vol < 1000) hard.push([['noTrading', d.dsBuys, d.vol, d.liq], 9]);
    const big = (d.twins || [])[0];
    // For a Coinbase stock the list says which one is real, not the size of the pool.
    if (stock.copyOf) hard.push([['stockCopy', stock.copyOf.ticker, stock.copyOf.address], 9]);
    else if (!stock.official && big && big.liq >= 100000) {
      if (big.liq >= 3 * Math.max(d.liq, 1)) hard.push([['copy', d.symbol, big.address, big.liq], 9]);
      else if (big.liq > d.liq) add(['twin', d.symbol, big.address], 1);
    }

    const tier = maturity(d);
    let rights = [], ups = up;
    if (tier.level === 'mature') {
      rights = up.map((x) => x[0]);
      ups = up.map(([f, p]) => [f, p / 2]);
      minus(['mature', tier], 0);
    } else if (tier.level === 'grown') minus(['grown', tier], 0);
    else if (tier.majors.length) minus(['majors', tier.majors], 1);

    const [start, floor] = RISK_START[tier.level];
    const raw = start + ups.reduce((s, x) => s + x[1], 0) - down.reduce((s, x) => s + x[1], 0);
    let risk = Math.max(floor, Math.min(10, Math.round(raw)));
    if (hard.length) risk = Math.max(risk, ...hard.map((x) => x[1]));
    const trust = 11 - risk;
    return {
      risk, trust, raw, tier, lp, rights, unchecked,
      hard: hard.map((x) => x[0]),
      up: tier.level === 'mature' ? [] : up.slice().sort((a, b) => b[1] - a[1]).map((x) => x[0]),
      // Positives first by weight, the maturity summary on top.
      down: down.slice().sort((a, b) => (b[0][0] === 'mature' || b[0][0] === 'grown') - (a[0][0] === 'mature' || a[0][0] === 'grown') || b[1] - a[1]).map((x) => x[0]),
    };
  }

  // ------------------------------------------------------------ the project

  // Project trust from what the Worker found (his request 05.10.2026: "a token almost always has
  // a project behind it — check it from every side, by concrete criteria"). The groups follow
  // CertiK Skynet's pillars, kept to what can be checked automatically and linked. Each found
  // criterion adds points; what is not found adds nothing (missing is not proof of bad).
  const PROJECT_MAX = 11;
  function projectScore(pc) {
    if (!pc) return null;
    const days = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 86400000 : null);
    const gh = pc.github, dom = days(pc.domainSince), push = gh ? days(gh.pushed) : null;
    const items = [
      ['audit', pc.audit === 'yes' ? 2 : 0],
      ['team', pc.team === 'public' ? 2 : 0],
      ['investors', pc.investors === 'yes' ? 1 : 0],
      ['docs', pc.docs ? 1 : 0],
      ['domain', dom === null ? 0 : dom >= 365 ? 1 : dom >= 90 ? 0.5 : 0],
      ['github', !gh ? 0 : gh.commits30 > 0 ? 2 : push !== null && push <= 180 ? 1 : 0.5],
      ['x', pc.x ? 0.5 : 0],
      ['chat', pc.chat ? 0.5 : 0],
      ['product', pc.product === 'live' ? 1 : 0],
    ];
    const pts = items.reduce((s, x) => s + x[1], 0);
    return { score: Math.max(1, Math.round((pts / PROJECT_MAX) * 10)), pts, items: Object.fromEntries(items) };
  }

  // One number for "how far can you trust the token and the project": a trap on chain is a
  // trap whatever the project says (a site and an X account cost nothing to set up - a 0-hour coin
  // with 100% at the deployer got 2 instead of 1 in testing); otherwise the token weighs 60%, the project 40%.
  function overall(a, ps) {
    if (!ps) return a.trust;
    if (a.hard.length || a.trust <= 2) return a.trust;
    return Math.max(1, Math.min(10, Math.round(0.6 * a.trust + 0.4 * ps.score)));
  }

  return { collect, assess, stockMatch, lpStatus, projectScore, overall, ADDR_RE, short, BURN };
})();
