# token-radar-makefun

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/ssjhhsda/token-radar-makefun/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/ssjhhsda/token-radar-makefun/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Quantitative pre-token launch radar over the sealed 758-protocol DefiLlama snapshot. Separates all 758 protocols into four audited lanes, fits an Empirical-Bayes Huber peer valuation model and a Bayesian cure-rate launch-odds model where every retained term passes both 10-fold stratified cross-validation and older-to-newer temporal walk-forward blind tests (rejecting hash-noise controls), and produces costed, net-per-hour farm plans in a zero-network research dashboard.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../../kits/token-radar-01-kit/input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=yfs2h4em&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
