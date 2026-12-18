// Coinbase's own list of tokenized stocks (base.org/stocks), for Token Check. base.org does not let
// other sites read it from the browser, so it goes through here: an hour in the edge cache, and the
// last good copy in KV (written at most once a day) for when base.org does not answer.
const SOURCE = 'https://www.base.org/api/stocks';
const KEY = 'stocks:official';
const ADDRESS = /^0xb2000000000000000000[0-9a-f]{20}$/i;

// {stocks:[{ticker, address, name}]} -> [[ticker, address, name]], or null when the shape is not that.
export function parseStocks(d) {
  const s = d && Array.isArray(d.stocks) ? d.stocks : null;
  if (!s || s.length < 300) return null; // 539 on 18.12.2026: a short answer is a broken one, not a delisting
  const out = s.map((x) => [String(x.ticker || ''), String(x.address || '').toLowerCase(), String(x.name || '')]);
  return out.every(([t, a]) => t && ADDRESS.test(a)) ? out : null;
}

export async function officialStocks(env, ctx) {
  const cache = caches.default, key = new Request('https://official-stocks.cache/v1');
  const hit = await cache.match(key).catch(() => null);
  if (hit) return hit.text();
  const saved = await env.QUOTA.get(KEY, 'json').catch(() => null);
  let list = null;
  try {
    const r = await fetch(SOURCE, { headers: { accept: 'application/json', 'user-agent': 'deftools-check' }, signal: AbortSignal.timeout(8000) });
    if (r.ok) list = parseStocks(await r.json());
  } catch (e) { /* the saved copy below */ }
  const now = Date.now();
  if (list && (!saved || now - saved.ts > 86400000)) ctx.waitUntil(env.QUOTA.put(KEY, JSON.stringify({ ts: now, stocks: list })));
  // A copy older than two weeks misses new stocks: better no answer (the page then gives no verdict).
  const body = list ? { ts: now, stocks: list } : saved && now - saved.ts < 14 * 86400000 ? saved : null;
  if (!body) return null;
  const text = JSON.stringify(body);
  ctx.waitUntil(cache.put(key, new Response(text, { headers: { 'cache-control': `public, max-age=${list ? 3600 : 300}` } })));
  return text;
}
