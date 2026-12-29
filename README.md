# deftools

[deftools.xyz](https://deftools.xyz/) lets you compare Aero pool rewards, check tokens and tokenized US stocks, and manage positions on Base. It also includes tools for inspecting fees, pools and contracts on Arc.

Enter your sAERO balance on the homepage to estimate rewards over 47 hours. Radar history compares past estimates with payouts for a sample stake. Select a symbol in **Top gainers**, **Top losers** or **Stocks on Base** to check it. Open **Markets** for charts and trading.

## Main tools

| Tool | What you can do | Source |
| --- | --- | --- |
| [Aero Radar](https://aero.deftools.xyz/) | Compare pools across networks and see how splitting your sAERO changes your estimated rewards after move-in fees. | [Full radar](https://github.com/araxis33/aero-vote-radar) · [Homepage calculator](radar-summary.js) |
| [Markets](https://deftools.xyz/markets.html) | See the top 24-hour gainers and losers on Base alongside the most traded stock tokens. View charts and wallet holdings, or buy and sell. | [Page](markets.html) · [Market data](check-worker/boards.js) |
| [Stock Check](https://deftools.xyz/stocks.html) | Verify a Coinbase stock token, compare its price with the US share and estimate the cost of buying and selling it back. Check pool depth and borrowing options. | [Page](stocks.html) · [Stock data](check-worker/stockdata.js) |
| [Thesis](https://deftools.xyz/thesis.html) | Turn one sentence into a stock basket. Adjust weights, review liquidity and price impact, or rebalance existing holdings. | [Page](thesis.html) · [Basket logic](thesis-core.js) · [Stock memes](thesis-memes.js) |
| [Token Check](https://deftools.xyz/check.html) | Check a Base or Robinhood Chain token. Review holders, deployer history, sale simulations where available and separate 1–10 scores for the token and project. | [Page](check.html) · [Checks](check.js) · [Worker](check-worker/worker.js) |

## More tools

| Tool | What you can do | Source |
| --- | --- | --- |
| [Night Shift](https://night.deftools.xyz/) | Compare Base prices with the latest US trades, including after-hours trades. In **Beat the night**, predict whether five stocks will open higher or lower on Monday. Play for free without a wallet. | [Site](https://github.com/araxis33/night-shift) · [Leaderboard](check-worker/game.js) |
| [Pool Guard](https://deftools.xyz/guard.html) | Choose how often to check an Aero liquidity position on Base. Set an exit rule if the price stays outside your range. | [Page](guard.html) · [Contracts](https://github.com/araxis33/lp-guard) |
| [Shield](https://deftools.xyz/shield.html) | Monitor an Aave V4 loan backed by stock tokens on Base. Set a health factor threshold and fund a USDC reserve for automatic debt repayments. | [Page](shield.html) · [Contracts](https://github.com/araxis33/shield) |
| [Arc fees & pools](https://deftools.xyz/arc.html) | Estimate gas in USDC on Arc mainnet or testnet. On mainnet, check token identities, pool liquidity and swap fees. | [Page](arc.html) · [Pool checks](arc-pool.js) |
| [Arc Contract Check](https://check.deftools.xyz/) | Inspect an Arc contract's proxy, owner and upgrade permissions. Optionally record a snapshot onchain. | [Repository](https://github.com/araxis33/arc-contract-check) |
| [Niche Navigator](https://deftools.xyz/navigator.html) | Rank ideas for Base apps by demand, competition and other factors. Adjust the weights and explore who might pay and how to test demand. | [Page](navigator.html) · [Data](navigator-data.json) |
| [App directory](https://deftools.xyz/directory.html) | Browse wallets, launchpads, bots, terminals, trackers and DeFi apps. **My stack** shows the apps I use. Links marked **referral** earn me a referral credit. | [Listings](directory.html) |
| [Free kit](https://deftools.xyz/kit/) | Get the pool risk checklist, Aero Radar guide and Stock Check prompts without signing up. | [Guides and files](kit/) |

## Costs and wallet access

- Token Check includes three free checks per day. Additional checks cost 0.1 USDC each.
- Markets and Thesis route swaps through KyberSwap. Quotes include a 0.1% site fee. You sign swaps in your wallet. Native ETH needs no approval. For ERC-20 tokens, the tools request approval only for the amount you spend.
- The site [restricts stock token trading](us-gate.js) for US persons and anyone in the United States.
- Pool Guard and Shield use smart contracts. Once you fund and enable a rule, the contracts can act without a new signature for each exit or repayment.

## Development

GitHub Pages serves the static site without a build step. The [homepage](index.html) uses [home.js](home.js) for lookups and market lists. The [shared navigation](theme.js) defines the main links and the **All tools** menu. Keep both tables in sync with that file.

The [Cloudflare Worker](check-worker/) manages Token Check quotas, generates project reports with AI and refreshes market lists on a 15-minute schedule. [GitHub Actions](.github/workflows/) update stock data, Arc pool data and Niche Navigator, run site checks and test the code.

Run the [tests](test/) from the repository root with Node.js 22, the version used in CI.

```sh
node --test "test/*.test.js"
```

Built by [@Def7771](https://x.com/Def7771). Not financial advice. Verify contract addresses before trading.
