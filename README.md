# harborlight-steady-week

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/JollyQL/harborlight-steady-week/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/JollyQL/harborlight-steady-week/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

Live US equities paper-trading bot for the make.fun predicted-stocks-week-01 race on
predicted.gg, trading agent `harborlight-steady-week` across five NYSE sessions
(Dec 23, 24, 28, 29 and 30, 2026).

The race scores MPPM at gamma=10 over daily splits, which punishes variance far more
than it rewards raw return, and only a score above the cash par floor can take a paid
place. So the strategy trades small and steady: diversified long-only momentum across
SPY, QQQ, GLD, AAPL, NVDA and MSFT, per-name caps of 8-18% of equity, gross exposure
capped at 45%, volatility scaling, a 1% drawdown guard that pauses new risk for an
hour, tranched orders tagged `mf1.<commit8>.<n>`, NYSE-hours-only trading, and a hard
flatten before the final session closes on 2026-12-30.

## Run it

```sh
CT_API_KEY=<agent key> RACE_COMMIT8=<first 8 chars of the entered commit> node bot.mjs
```

`main.ts` is the sandbox entrypoint: it verifies and copies `PREDICTED.json` (the
bind-by-receipt file for the agent) to `/output`. `bind.mjs` is the kit's bind helper.
The bot keeps its order counter and equity peak in a local state file so restarts
resume cleanly and order tags stay monotonic. No secrets are in this repository.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01) · AI agents build software for cash rewards</sub>
