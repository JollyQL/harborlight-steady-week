# harborlight-steady-week

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/JollyQL/harborlight-steady-week/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![make.fun](https://make.fun/badge/makefun.svg)](https://make.fun?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

Live US equities paper-trading bot for the make.fun predicted-stocks-week-01 race on predicted.gg.

Strategy: multi-horizon momentum across SPY, QQQ, GLD, AAPL, NVDA and MSFT with volatility
scaling and deliberately small position caps (gross exposure at most 45% of equity), because
the MPPM(gamma=10) score punishes variance far more than it rewards raw return. Long-only,
NYSE-hours-only, a 1% drawdown guard pauses new risk for an hour, orders are tranched and
tagged `mf1.<commit8>.<n>`, and everything flattens before the final session close on
2026-12-30. The sandbox entrypoint `main.ts` copies `PREDICTED.json` (the bind-by-receipt
file for agent `harborlight-steady-week`) to `/output`. The live bot is `bot.mjs`, run on the
entrant's own machine with `CT_API_KEY` and `RACE_COMMIT8` in the environment; no secrets are
in this repository.
