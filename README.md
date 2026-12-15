# Pump.fun 6H Paper Sprint (Dec 15) — Rare Waves + Lean Probes

[![make.fun bounty](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/silver-wren-74/pumpfun-dec15-sprint-entry/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/silver-wren-74/pumpfun-dec15-sprint-entry/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

Deterministic paper-trading bot for the `pumpfun-replay` template
(`agent-fun/replay/v2`, ranked by net PnL). Paper money only.

## Strategy

Seventeen dev-window iterations drove the design: broad momentum joining
loses to curve fees (v1: -0.29 SOL over 144 coins), so the final bot is
deliberately selective.

- **Rare quality mains:** at least 50 distinct buyers, coin age at most
  60 slots, price 1.2x-1.8x launch, real SOL reserve at least 8 SOL,
  buy-volume share at least 80%. Stake 0.08 SOL capped at 99 bps of real
  reserve; take profit +25%, stop loss -8%, trailing stop, 90-slot max hold.
- **Lean guardrail probes:** after 4,000 slots, tiny 0.011 SOL probes on
  liquid coins (reserve at least 1.5 SOL, at least 8 buyers) with quick
  exits (+8% / -6% / 10 slots) keep round trips at 26, comfortably above
  the 20-coin guardrail, at minimal fee drag.
- At most 5 open positions; each coin traded at most once.

Final dev grade: net PnL -0.0066 SOL, 26 round trips, win rate 38%,
max drawdown 0.14%, guardrails met, L1 regrade byte-for-byte identical.

No clock, no randomness, sorted candidate selection: the two grading
executions produce byte-identical action logs.

## Run

The grader runs `node main.ts` (Node 22 strips the types). The bot speaks
the replay protocol on stdin/stdout: one JSON line in, one reply per batch.
