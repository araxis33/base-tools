import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

const KYBER = "https://aggregator-api.kyberswap.com/base/api/v1/routes";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const BUY_AMOUNT = 1_000_000_000n;
const BUY_USD = Number(BUY_AMOUNT) / 1_000_000;
const REQUEST_TIMEOUT = 8_000;
const MAX_RETRIES = 3;
const runTime = new Date().toISOString();
// Leave a second for formatting and writing the report.
const deadline = performance.now() + 359_000;
const deadlineSignal = AbortSignal.timeout(359_000);

const positive = (value) => Number.isFinite(value) && value > 0;

async function readFeed(path) {
  const feed = JSON.parse(await readFile(path, { encoding: "utf8", signal: deadlineSignal }));
  if (feed?.schema !== 1 || typeof feed.market?.open !== "boolean" ||
      !Array.isArray(feed.tokens)) {
    throw new Error("Invalid stocks-open feed");
  }

  for (const token of feed.tokens) {
    if (!token || typeof token.symbol !== "string" || !token.symbol.trim() ||
        typeof token.name !== "string" || !token.name.trim() ||
        typeof token.contract_address !== "string" ||
        !/^0x[0-9a-f]{40}$/i.test(token.contract_address) ||
        !Number.isInteger(token.decimals) || token.decimals < 0 || token.decimals > 255 ||
        !positive(token.multiplier)) {
      throw new Error("Invalid token metadata in stocks-open feed");
    }
  }
  return feed;
}

function retryAfter(value) {
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

function routeReader() {
  let nextRequest = 0;
  let blockedUntil = 0;

  return async function quote(tokenIn, tokenOut, amountIn) {
    const url = new URL(KYBER);
    url.search = new URLSearchParams({ tokenIn, tokenOut, amountIn });

    let retryAt = 0;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      const start = Math.max(nextRequest, blockedUntil, retryAt);
      if (Math.max(start, performance.now()) >= deadline) return { status: "not checked" };
      if (start > performance.now()) await sleep(Math.ceil(start - performance.now()));

      const remaining = Math.floor(deadline - performance.now());
      if (remaining <= 0) return { status: "not checked" };
      const signal = AbortSignal.any([
        deadlineSignal,
        AbortSignal.timeout(Math.min(REQUEST_TIMEOUT, remaining)),
      ]);
      nextRequest = performance.now() + 450;

      try {
        const response = await fetch(url, {
          headers: { "x-client-id": "deftools" },
          credentials: "omit",
          redirect: "error",
          signal,
        });

        if (response.status === 429 || response.status >= 500) {
          const wait = retryAfter(response.headers.get("retry-after"));
          blockedUntil = Math.max(blockedUntil, performance.now() + wait);
          await response.body?.cancel();
        } else {
          const body = await response.json();
          if (body?.code === 4008 || /^(?:no route found|route not found)\.?$/i.test(body?.message?.trim?.() ?? "")) {
            return { status: "no route" };
          }

          const amountOut = body?.data?.routeSummary?.amountOut;
          if (response.ok && (body?.code == null || body.code === 0) &&
              typeof amountOut === "string" && /^\d+$/.test(amountOut) && BigInt(amountOut) > 0n) {
            return { status: "quoted", amountOut };
          }
          return { status: "unavailable" };
        }
      } catch (error) {
        if (error instanceof SyntaxError) return { status: "unavailable" };
        // Retry timeouts and network errors with the same request parameters.
      }

      if (deadlineSignal.aborted || performance.now() >= deadline) return { status: "not checked" };
      retryAt = performance.now() + 1_000 * 2 ** attempt;
    }
    return { status: "unavailable" };
  };
}

function percent(value, signed = false) {
  return `${signed && value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function lossPercent(loss) {
  // A raw USDC unit is 0.0000001 percentage points of this round trip; two decimals are enough to read.
  return `${(Number(loss) / 10_000_000).toFixed(2)}%`;
}

function tokenLabel({ symbol, name }) {
  return `${symbol.replace(/\s+/g, " ").trim()} — ${name.replace(/\s+/g, " ").trim()}`;
}

async function main() {
  const feed = await readFeed(process.argv[2]);
  const quote = routeReader();
  const noMarket = [];
  const noRoute = [];
  const unavailable = [];
  const tradable = [];
  let gotQuote = false;

  for (const token of feed.tokens) {
    const address = token.contract_address;
    const label = tokenLabel(token);
    const buy = await quote(USDC, address, BUY_AMOUNT.toString());
    if (buy.status === "quoted") gotQuote = true;
    const sell = buy.status === "quoted" ? await quote(address, USDC, buy.amountOut) : null;
    const result = sell ?? buy;

    if (result.status === "no route") {
      noRoute.push(`${label} — no ${sell ? "sell" : "buy"} route — ${address}`);
      continue;
    }
    if (result.status !== "quoted") {
      const reason = result.status === "not checked" ? "not checked this run" : "quote unavailable";
      unavailable.push(`${label} — ${reason} — ${address}`);
      continue;
    }

    const loss = BUY_AMOUNT - BigInt(sell.amountOut);
    const lossText = `round trip loss ${lossPercent(loss)}`;
    if (loss * 100n >= BUY_AMOUNT * 5n) {
      noMarket.push(`${label} — ${lossText} — ${address}`);
      continue;
    }

    const basePrice = BUY_USD / (Number(BigInt(buy.amountOut)) / 10 ** token.decimals);
    const fairPrice = token.share?.price * token.multiplier;
    const gap = positive(fairPrice) ? 100 * (basePrice / fairPrice - 1) : NaN;
    const gapText = Number.isFinite(gap)
      ? `price on Base vs real share gap ${percent(gap, true)}${Math.abs(gap) >= 1 ? " (price off the real share)" : ""}`
      : "real share price unavailable";
    const shares = Math.abs(token.multiplier - 1) > 0.01
      ? ` — x${Number(token.multiplier.toFixed(2))} shares`
      : "";
    tradable.push({ loss, line: `${label} — ${lossText} — ${gapText}${shares} — ${address}` });
  }

  if (!gotQuote) {
    console.error("stocks-ai: KyberSwap returned zero usable quotes");
    process.exitCode = 1;
    return;
  }

  tradable.sort((a, b) => a.loss < b.loss ? -1 : Number(a.loss > b.loss));
  const lines = [
    "# Coinbase stock tokens on Base: which have a real market",
    "",
    `This snapshot compares $1,000 round trips for Coinbase stock tokens on Base and is refreshed about every 15 minutes. Run time: ${runTime}. US regular market at feed generation: ${feed.market.open ? "open" : "closed"}. A $1,000 buy-then-sell round trip losing 5% or more means no real market. Do not buy those tokens.`,
    "",
    `## No market right now (${noMarket.length})`,
    ...noMarket,
  ];
  if (noRoute.length) lines.push("", "## No route", ...noRoute);
  if (unavailable.length) lines.push("", "## Quote unavailable / not checked", ...unavailable);
  lines.push(
    "",
    `## Tradable (${tradable.length}), cheapest round trip first`,
    ...tradable.map(({ line }) => line),
    "",
    "Sources: KyberSwap quotes (excluding network gas), Coinbase token list, and Yahoo Finance share prices via the public stock feed.",
    "Live page: https://deftools.xyz/stocks.html",
    "Indicative quotes, not a trade, not financial advice.",
  );
  process.stdout.write(lines.join("\n") + "\n");
}

main().catch((error) => {
  console.error(`stocks-ai: ${error.message}`);
  process.exitCode = 1;
});
