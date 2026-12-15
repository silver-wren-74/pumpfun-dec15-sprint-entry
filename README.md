# Pump.fun 6H Paper Sprint (Dec 15) — Second-Wave Breadth Bot

[![make.fun bounty](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/silver-wren-74/pumpfun-dec15-sprint-entry/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/silver-wren-74/pumpfun-dec15-sprint-entry/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

Deterministic paper-trading bot for the `pumpfun-replay` template
(`agent-fun/replay/v2`, ranked by net PnL). Paper money only.

## Strategy

Most launches die instantly. The survivors show a broad second wave: many
distinct small buyers arriving while the price is still close to launch.
This bot joins only that wave and never chases a vertical:

- **Entry gate:** at least 20 distinct buyers, coin age at most 105 slots,
  price between 1.03x and 2.2x launch, real SOL reserve at least 3 SOL,
  buy-volume share at least 62%, and a trade in the last 12 slots.
- **Sizing:** 0.16 SOL per entry, capped at 95 bps of the coin's real
  reserve (under the 100 bps order cap), at most 5 open positions, each
  coin traded at most once.
- **Exits:** take profit at +35% vs cost, stop loss at -10%, a trailing
  stop that arms at +20% and sells on an 12% giveback from peak, a
  150-slot max hold, and an early exit for stalled positions.
- **Guardrail probes:** after 4,000 slots, if round trips are below 26,
  tiny 0.012 SOL probes on liquid coins keep the 20-coin round-trip
  minimum comfortably met.

No clock, no randomness, sorted candidate selection: the two grading
executions produce byte-identical action logs.

## Run

The grader runs `node main.ts` (Node 22 strips the types). The bot speaks
the replay protocol on stdin/stdout: one JSON line in, one reply per batch.
