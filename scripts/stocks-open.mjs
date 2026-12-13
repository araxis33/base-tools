// Public market reference for the standalone Stock Check. No DEX queries.
// Run with Node 22 and exchange-calendars installed in the workflow's Python.
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

const COINBASE = "https://api.coinbase.com/v1/tokenized-stocks";
const YAHOO_HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];
const ADDRESS = /^0x[0-9a-f]{40}$/i;
const USER_AGENT = "Mozilla/5.0";
const positive = (value) => Number.isFinite(value) && value > 0;
const unixTime = () => Math.floor(Date.now() / 1000);

function calendar() {
  const program = `
import json
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
import exchange_calendars as xc

today = datetime.now(ZoneInfo("America/New_York")).date()
cal = xc.get_calendar("XNYS")
days = cal.sessions_in_range(today - timedelta(days=14), today + timedelta(days=21))
print(json.dumps([
    {
        "date": day.date().isoformat(),
        "open": int(cal.session_open(day).timestamp()),
        "close": int(cal.session_close(day).timestamp()),
    }
    for day in days
]))
`;
  return JSON.parse(execFileSync("python", ["-c", program], {
    encoding: "utf8",
    timeout: 30_000,
  }));
}

async function coinbasePage(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) throw new Error(`Coinbase HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      if (attempt === 2) throw error;
      await sleep(2000 * (attempt + 1));
    }
  }
}

async function mintedTokens() {
  const tokens = [];
  const pages = new Set();
  const symbols = new Set();
  const addresses = new Set();
  let cursor = "";

  do {
    if (pages.has(cursor) || pages.size >= 100) {
      throw new Error("Coinbase pagination did not terminate");
    }
    pages.add(cursor);
    const url = new URL(COINBASE);
    if (cursor) url.searchParams.set("page_token", cursor);
    const page = await coinbasePage(url);
    if (!Array.isArray(page.tokens) || !page.tokens.length) {
      throw new Error("Coinbase returned an empty or invalid token page");
    }

    for (const raw of page.tokens) {
      if (raw.total_supply == null || raw.total_supply === "") continue;
      const supply = Number(raw.total_supply);
      if (!Number.isFinite(supply) || supply < 0) {
        throw new Error(`Invalid Coinbase supply for ${raw.symbol}`);
      }
      if (supply === 0) continue;

      const { symbol, name, contract_address } = raw;
      const decimals = raw.decimals == null || raw.decimals === "" ? NaN : Number(raw.decimals);
      const multiplier = Number(raw.multiplier);
      if (typeof symbol !== "string" || !/^[A-Z0-9][A-Z0-9.-]*c$/i.test(symbol) ||
          typeof name !== "string" || !name.trim() ||
          typeof contract_address !== "string" || !ADDRESS.test(contract_address) ||
          !Number.isInteger(decimals) || decimals < 0 || decimals > 255 ||
          !positive(multiplier)) {
        throw new Error(`Invalid Coinbase token metadata for ${symbol}`);
      }

      const address = contract_address.toLowerCase();
      const key = symbol.toUpperCase();
      if (symbols.has(key) || addresses.has(address)) {
        throw new Error(`Duplicate Coinbase token: ${symbol}`);
      }
      symbols.add(key);
      addresses.add(address);
      tokens.push({
        symbol,
        name,
        contract_address: address,
        decimals,
        multiplier,
        ticker: symbol.slice(0, -1).toUpperCase().replaceAll(".", "-"),
      });
    }

    cursor = page.next_page_token ?? "";
    if (typeof cursor !== "string") throw new Error("Invalid Coinbase page token");
  } while (cursor);

  if (!tokens.length) throw new Error("Coinbase returned no minted tokens");
  return tokens;
}

async function previousPrices(path) {
  try {
    const previous = JSON.parse(await readFile(path, "utf8"));
    if (previous.schema !== 1 || !Array.isArray(previous.tokens)) {
      throw new Error("Invalid previous open feed");
    }
    return new Map(previous.tokens.map((row) => [row.contract_address, row]));
  } catch (error) {
    if (error.code === "ENOENT") return new Map();
    throw error;
  }
}

function sessionOpening(chart, session) {
  if (!session) return null;
  const times = chart.timestamp || [];
  const prices = chart.indicators?.quote?.[0]?.open || [];
  const first = times.findIndex((time, i) =>
    time >= session.open && time < session.close && positive(prices[i])
  );
  return first < 0 ? null : {
    session_open: session.open,
    price: prices[first],
    time: times[first],
  };
}

function retryAfter(value) {
  if (!value) return 60_000;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(1000, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(1000, date - Date.now()) : 60_000;
}

function yahooReader(sessions) {
  const blockedUntil = new Map();
  let nextRequest = 0;

  return async function readShare(ticker, deadline) {
    for (const host of YAHOO_HOSTS) {
      const start = Math.max(nextRequest, blockedUntil.get(host) || 0);
      if (start > Date.now() + 1000 || start + 4500 > deadline) continue;
      await sleep(Math.max(0, start - Date.now()));
      nextRequest = Date.now() + 500;

      try {
        const url = `https://${host}/v8/finance/chart/${encodeURIComponent(ticker)}` +
          "?interval=1m&range=5d&includePrePost=false";
        const response = await fetch(url, {
          headers: { "user-agent": USER_AGENT },
          signal: AbortSignal.timeout(4500),
        });

        if (response.status === 429 || response.status === 503) {
          blockedUntil.set(host, Date.now() + retryAfter(response.headers.get("retry-after")));
        }
        if (!response.ok) continue;

        const chart = (await response.json()).chart?.result?.[0];
        const meta = chart?.meta;
        const price = meta?.regularMarketPrice;
        const time = meta?.regularMarketTime;
        if (meta?.currency !== "USD" || !positive(price) || !Number.isSafeInteger(time) ||
            time <= 0 || time > unixTime() + 60) continue;

        const session = sessions.find(({ open, close }) => time >= open && time <= close);
        return { price, time, fetched_at: unixTime(), opening: sessionOpening(chart, session) };
      } catch {
        // Try the other Yahoo host. Keep the prior price if neither host answers.
      }
    }

    return null;
  };
}

async function main() {
  const sessions = calendar();
  const [tokens, previous] = await Promise.all([
    mintedTokens(),
    previousPrices(process.argv[2]),
  ]);
  const now = unixTime();
  const current = sessions.find(({ open, close }) => now >= open && now < close);
  const last = sessions.findLast(({ close }) => close <= now);
  const readShare = yahooReader(sessions);
  const deadline = Date.now() + 300_000;
  const rows = tokens.map((token) => {
    const old = previous.get(token.contract_address);
    return { ...token, share: old?.ticker === token.ticker ? old.share ?? null : null };
  });

  // Rotate equal-priority rows so a bounded run can progress across the list.
  const offset = Math.floor(now / 900) % rows.length;
  const queue = [...rows.slice(offset), ...rows.slice(0, offset)];
  queue.sort((a, b) => (a.share?.fetched_at ?? 0) - (b.share?.fetched_at ?? 0));

  let fresh = 0;
  for (const row of queue) {
    if (Date.now() + 4500 > deadline) break;
    if (!current && last && row.share?.fetched_at >= last.close + 20 * 60 &&
        row.share.time >= last.open) continue;

    const share = await readShare(row.ticker, deadline);
    if (!share || share.time < (row.share?.time ?? 0)) continue;

    const oldOpening = row.share?.opening;
    if (oldOpening && share.time >= oldOpening.session_open) {
      const session = sessions.find(({ open, close }) => share.time >= open && share.time <= close);
      if (session?.open === oldOpening.session_open &&
          (!share.opening || oldOpening.time < share.opening.time)) {
        share.opening = oldOpening;
      }
    }
    row.share = share;
    fresh++;
  }

  const generatedAt = unixTime();
  const withPrice = rows.filter(({ share }) => share !== null).length;
  console.error(`stocks-open: ${rows.length} minted, ${fresh} Yahoo replies, ${withPrice} priced`);
  process.stdout.write(JSON.stringify({
    schema: 1,
    generated_at: generatedAt,
    market: {
      open: sessions.some(({ open, close }) => generatedAt >= open && generatedAt < close),
      sessions,
    },
    tokens: rows.sort((a, b) => a.symbol.localeCompare(b.symbol)),
  }) + "\n");
}

main().catch((error) => {
  console.error(`stocks-open: ${error.message}`);
  process.exitCode = 1;
});
