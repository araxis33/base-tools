const test = require('node:test');
const assert = require('node:assert/strict');
const { TOKENS, RETIRED } = require('../thesis-core.js');
const { scanDue, scan } = require('../scripts/stock-memes.js');

test('a queued tick skips a fresh list, the backup waits, and manual scans can force a refresh', () => {
  const now = Date.parse('2026-12-29T12:00:00Z');
  const due = (event, age) => scanDue(event, new Date(now - age * 60000).toISOString(), now);
  assert.equal(due('workflow_run', 0), false);
  assert.equal(due('workflow_run', 21), true);
  assert.equal(due('schedule', 60), false);
  assert.equal(due('schedule', 90), true);
  assert.equal(due('workflow_dispatch', 0), true);
  assert.equal(scanDue('workflow_run', undefined, now), true);
  assert.equal(due('workflow_run', -10), true);
});

// The failed 28 December scan stopped on TSLAc page 5. Put the deepest USDC
// pool on page 1, a meme on pages 1 and 5, and a shallower USDC pool on page 5.
function fixture(t, failures, status = 503) {
  const stock = TOKENS.find(x => x.s === 'TSLAc').a;
  const calls = [];
  t.mock.method(global, 'setTimeout', cb => cb());
  t.mock.method(console, 'error', () => {});
  t.mock.method(global, 'fetch', async (url, opts) => {
    assert.ok(opts.signal instanceof AbortSignal);
    if (url.includes('geckoterminal.com')) {
      const u = new URL(url), page = Number(u.searchParams.get('page'));
      const token = u.pathname.split('/').at(-2);
      calls.push([token, page]);
      if (token !== stock) return Response.json({ data: [] });
      if (page === 5 && failures-- > 0) return Response.json({}, { status });
      const pool = (id, other, reserve, price) => ({
        attributes: { address: id, base_token_price_usd: price, reserve_in_usd: reserve,
          transactions: { h24: { buys: 6 } }, volume_usd: { h24: 200 } },
        relationships: { base_token: { data: { id: 'tsla' } }, quote_token: { data: { id: other } } }
      });
      const data = [pool('cash' + page, 'usd', page === 1 ? 10000 : 100, page === 1 ? 200 : 50)];
      if (page === 1 || page === 5) data.push(pool('m' + page, 'meme', 2000, 10));
      if (page === 5) data.push(pool('M1', 'meme', 2000, 10)); // shifted from page 1
      if (page < 5) while (data.length < 20) data.push(pool('pad' + data.length, 'usd', 1, 2));
      return Response.json({ data, included: [
        { id: 'tsla', attributes: { address: stock, symbol: 'TSLAc' } },
        { id: 'usd', attributes: { address: '0xUSD', symbol: 'USDC' } },
        { id: 'meme', attributes: { address: '0xabc', symbol: 'M' } }
      ] });
    }
    if (url.includes('dexscreener.com')) return Response.json({ pairs: ['m1', 'm5'].map(pairAddress =>
      ({ pairAddress, baseToken: { address: stock }, liquidity: { base: pairAddress === 'm1' ? 5 : 8 } })) });
    return Response.json([]);
  });
  return { calls, stock };
}

test('after six transient failures, resume page 5 once the other stocks have been scanned', async t => {
  const { calls, stock } = fixture(t, 6, 429);
  const data = await scan();
  assert.equal(new Set(calls.map(([a]) => a)).size, TOKENS.length + RETIRED.length);
  assert.deepEqual(calls.filter(([a]) => a === stock).map(([, p]) => p), [1,2,3,4,5,5,5,5,5,5,5]);
  assert.deepEqual(calls.at(-1), [stock, 5]);
  assert.equal(data.stockPx.TSLAc, 200);
  assert.equal(data.pools, 2);
  assert.equal(data.listed, 1);
  assert.equal(data.list[0].vol, 400);
  assert.equal(data.list[0].real, 1600);
  assert.equal(data.list[0].pool, 'm5');
});

test('an unrecoverable page aborts the scan with the last HTTP status', async t => {
  fixture(t, Infinity);
  await assert.rejects(scan(), /page=5.*HTTP 503/);
});

test('a malformed HTTP 200 is not an empty final page', async t => {
  fixture(t, Infinity, 200);
  await assert.rejects(scan(), /page=5.*missing pool data/);
});

test('an empty GeckoTerminal result cannot replace the last list', async t => {
  t.mock.method(global, 'setTimeout', cb => cb());
  t.mock.method(console, 'error', () => {});
  t.mock.method(global, 'fetch', async () => Response.json({ data: [] }));
  await assert.rejects(scan(), /No pools or prices/);
});

test('an open tab refreshes Proven charts on new lists and ignores older data', async () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const el = { querySelectorAll: () => [] };
  const timers = [];
  let at, pool, close, charts = 0;
  const row = { addr: '0xabc', sym: 'MEME', stock: 'TSLAc', real: 5000, vol: 1000,
    created: Date.now() - 30 * 86400000, tx: 50, buyers: 15 };
  vm.runInNewContext(fs.readFileSync(require.resolve('../thesis-memes.js'), 'utf8'), {
    document: { getElementById: id => id === 'memes-side' ? el : null },
    money: String, esc: String, sleep: async () => {},
    setInterval: fn => timers.push(fn), clearInterval: () => {},
    fetch: async url => {
      if (url.includes('stock-memes.json')) return Response.json({ at, pools: 1, memes: 1, list: [{ ...row, pool }] });
      charts++;
      return Response.json({ data: { attributes: { ohlcv_list: [[1, 100, 100, 5, close]] } } });
    }
  });
  async function tick(hour, id, price) {
    at = new Date(Date.UTC(2026, 11, 29, hour)).toISOString();
    pool = id; close = price;
    timers.at(-1)();
    await new Promise(resolve => setImmediate(resolve));
    assert.doesNotMatch(el.innerHTML, /Could not read/);
  }
  await tick(1, 'A', 90);
  assert.match(el.innerHTML, /MEME/);
  await tick(1, 'A', 90);
  assert.equal(charts, 1);
  await tick(2, 'A', 5);
  assert.doesNotMatch(el.innerHTML, /MEME/);
  await tick(1, 'A', 90);
  assert.equal(charts, 2);
  assert.doesNotMatch(el.innerHTML, /MEME/);
  await tick(3, 'B', 90);
  assert.match(el.innerHTML, /MEME/);
  assert.equal(charts, 3);
});
