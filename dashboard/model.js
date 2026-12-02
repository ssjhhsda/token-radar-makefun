// Pre-token valuation, Bayesian cure-rate survival odds, 758-protocol classifier & costed farm engine.
// Runs identically in Node 22 (main.ts) and offline browsers (dashboard/index.html).
(function (root, factory) {
 if (typeof module !== 'undefined' && module.exports) module.exports = factory();
 else root.RadarModel = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
 'use strict';
 const DAY_MS = 86_400_000;
 const WRAPPER_CATS = new Set('Bridge,Canonical Bridge,Cross Chain Bridge,Liquid Staking,Liquid Restaking,Restaked BTC,CEX'.split(','));
 const CUSTODIAL_CATS = new Set('CEX,Bridge,Canonical Bridge,Cross Chain Bridge'.split(','));
 const VERSION_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
 const WRAPPED_RE = /\b(wrapped|staked|staking)\b/i;
 const EXCHANGE_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
 const LOW_GAS_L2 = new Set('Base,Arbitrum,Optimism,Ink,Monad,Blast,Scroll,Linea,zkSync Era,Polygon,Mantle,Berachain,Sonic,Mode,Taiko,Unichain,Plasma,Arc'.split(','));
 const FAST_ALT_L1 = new Set('Solana,Sui,Aptos,Sei,Hyperliquid L1,Stellar,Algorand,Flare,Pharos,Plume Mainnet,Tron,Binance,Avalanche,CORE,Near,Noble,Bittensor'.split(','));

 const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
 const recordsAnyToken = (p) => p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;
 const avg = (a) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
 const rnd = (v, d = 3) => Number(v.toFixed(d));
 const catOf = (p) => p.category || 'Uncategorized';

 function median(vals) {
  if (!vals.length) return 0;
  const s = vals.slice().sort((a, b) => a - b), m = s.length >> 1;
  return s.length & 1 ? s[m] : 0.5 * (s[m - 1] + s[m]);
 }

 function quantile(vals, q) {
  if (!vals.length) return 0;
  const s = vals.slice().sort((a, b) => a - b), pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (pos - lo);
 }

 function deterministicSlugNoise(tag, slug) {
  let h = 2166136261 >>> 0;
  const s = tag + ':' + slug;
  for (let i = 0; i < s.length; i++) h = Math.imul((h ^ s.charCodeAt(i)) >>> 0, 16777619) >>> 0;
  return ((h % 10000) / 5000) - 1;
 }

 function solveLinearSystem(A, b) {
  const n = b.length, M = A.map((r) => r.slice()), rhs = b.slice();
  for (let c = 0; c < n; c++) {
   let piv = c;
   for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
   [M[c], M[piv]] = [M[piv], M[c]]; [rhs[c], rhs[piv]] = [rhs[piv], rhs[c]];
   const div = Math.abs(M[c][c]) > 1e-10 ? M[c][c] : 1e-10;
   for (let k = c; k < n; k++) M[c][k] /= div;
   rhs[c] /= div;
   for (let r = 0; r < n; r++) if (r !== c) {
    const f = M[r][c];
    for (let j = c; j < n; j++) M[r][j] -= f * M[c][j];
    rhs[r] -= f * rhs[c];
   }
  }
  return rhs;
 }

 function parseAgeDays(listedAt, asOfMs) {
  if (!listedAt) return null;
  const ms = Date.parse(listedAt + 'T00:00:00Z');
  return Number.isFinite(ms) ? Math.max(1, Math.round((asOfMs - ms) / DAY_MS)) : null;
 }

 function decomposePriorWeekTvl(tvlUsd, change7d) {
  const m7 = Math.max(0.35, Math.min(3.5, 1 + (change7d ?? 0) / 100));
  return { anchorTvl7dAgo: tvlUsd / m7, growthImpulseLog: Math.log(m7) };
 }

 function mapEconomicSector(cat) {
  const c = cat || 'Uncategorized';
  if (/Dexs|Derivatives|Options|Prediction|Marketplace|Synthetics/.test(c)) return 'Trading & Markets';
  if (/Lending|CDP|Collateral/.test(c)) return 'Credit & Lending';
  if (/Yield|Basis|Allocator|Curators|Liquidity Manager|Farming|^Farm$|Indexes/.test(c)) return 'Yield & Curation';
  if (/RWA|Stablecoin|Algo-Stables|Reserve Currency|CeDeFi|Payments|Card|Insurance/.test(c)) return 'RWA & Payments';
  if (WRAPPER_CATS.has(c) || /Staking Pool|^Restaking$|Anchor BTC|Decentralized BTC/.test(c)) return 'Staking & Bridges';
  return 'Infra & Chains';
 }

 function isStructuralExclusion(p) {
  if (p.category !== null && WRAPPER_CATS.has(p.category)) return 'Category: ' + p.category;
  if (VERSION_RE.test(p.name)) return 'Versioned release pool';
  if (WRAPPED_RE.test(p.name)) return 'Wrapped/staked asset product';
  return EXCHANGE_RE.test(p.name) ? 'Exchange-prefixed product' : null;
 }

 function partitionSnapshot758(snapshot) {
  const watchSet = new Set(snapshot.watchlist), brandRoots = new Map();
  for (const q of snapshot.protocols) {
   if (!recordsAnyToken(q) || (q.category !== null && WRAPPER_CATS.has(q.category))) continue;
   const pfx = q.slug.split('-')[0].toLowerCase(), sym = (q.symbol || '').toLowerCase(), gk = (q.gecko_id || '').split('-')[0].toLowerCase();
   if (pfx.length >= 3 && (pfx === sym || pfx === gk || q.slug.toLowerCase() === pfx) && !brandRoots.has(pfx)) brandRoots.set(pfx, q);
  }
  const watchlistRows = [], earlyRadarRows = [], tokenPeers = [], structuralExcluded = [], parentLinkedExcluded = [];
  for (const p of snapshot.protocols) {
   if (watchSet.has(p.slug)) watchlistRows.push(p);
   else if (recordsAnyToken(p)) tokenPeers.push(p);
   else {
    const sReason = isStructuralExclusion(p);
    if (sReason) structuralExcluded.push({ protocol: p, reason: sReason });
    else if (p.tvl_usd >= snapshot.floor_usd) parentLinkedExcluded.push({ protocol: p, reason: 'Above $50M floor, omitted by watchlist parentProtocol rule' });
    else {
     const par = brandRoots.get(p.slug.split('-')[0].toLowerCase());
     if (par) parentLinkedExcluded.push({ protocol: p, reason: `Sub-deployment of token-recorded peer ${par.name} (${par.symbol || par.gecko_id})` });
     else earlyRadarRows.push(p);
    }
   }
  }
  return { watchlistRows, earlyRadarRows, tokenPeers, structuralExcluded, parentLinkedExcluded };
 }

 function predictStarterHeuristicLog(p) {
  const g = Math.min(120, Math.max(-60, p.change_7d ?? 0)), age = p.ageDays ?? 365;
  return Math.log(Math.max(1, p.tvl_usd * 0.25 * (1 + (g / 100) * 0.5) * (0.6 + (Math.min(Math.max(age, 0), 1095) / 1095) * 0.4)));
 }

 // Huber-Ridge + Two-Level Sector/Category Empirical Bayes on log(mcap_usd / anchorTvl7dAgo)
 function fitPeerValuation(trainPeers, activeTerms) {
  const meanLogT0 = avg(trainPeers.map((r) => Math.log(r.anchorTvl7dAgo)));
  const dAges = trainPeers.filter((r) => r.ageDays !== null).map((r) => r.ageDays);
  const meanLogAge = Math.log(dAges.length ? median(dAges) : 700);
  const ys = trainPeers.map((r) => Math.log(r.mcap_usd) - Math.log(r.anchorTvl7dAgo));
  let intercept = median(ys);
  const linTerms = activeTerms.filter((t) => t !== 'hier_cat'), useHier = activeTerms.includes('hier_cat');
  let beta = new Array(linTerms.length).fill(0);
  const secOffsets = new Map(), catOffsets = new Map();
  const linFeats = (r) => linTerms.map((t) => t === 'tvl_scale' ? Math.log(r.anchorTvl7dAgo) - meanLogT0 : t === 'growth_7d' ? r.growthImpulseLog : t === 'age_maturity' ? (r.ageDays !== null ? Math.log(r.ageDays) - meanLogAge : 0) : r.valNoise);

  for (let outer = 0; outer < (useHier ? 5 : 1); outer++) {
   const offs = trainPeers.map((r) => useHier ? (secOffsets.get(r.sector) || 0) + (catOffsets.get(catOf(r)) || 0) : 0);
   const X = trainPeers.map((r) => [1, ...linFeats(r)]), p = X[0].length, w = new Array(trainPeers.length).fill(1);
   let th = [intercept, ...beta];
   for (let it = 0; it < 15; it++) {
    const A = Array.from({ length: p }, () => new Array(p).fill(0)), rhs = new Array(p).fill(0);
    for (let i = 0; i < X.length; i++) {
     const ya = ys[i] - offs[i];
     for (let j = 0; j < p; j++) { rhs[j] += w[i] * X[i][j] * ya; for (let k = 0; k < p; k++) A[j][k] += w[i] * X[i][j] * X[i][k]; }
    }
    for (let d = 1; d < p; d++) A[d][d] += linTerms[d - 1] === 'tvl_scale' ? 8.0 : linTerms[d - 1] === 'growth_7d' ? 0.5 : 35.0;
    th = solveLinearSystem(A, rhs);
    for (let i = 0; i < X.length; i++) {
     const e = Math.abs(ys[i] - (offs[i] + X[i].reduce((s, v, c) => s + v * th[c], 0)));
     w[i] = e <= 1.3 ? 1 : 1.3 / e;
    }
   }
   intercept = th[0]; beta = th.slice(1);
   if (useHier) {
    const linP = trainPeers.map((r) => intercept + linFeats(r).reduce((s, v, j) => s + v * beta[j], 0));
    const shrink = (kf, bf, clip, kp, mp) => {
     const g = new Map();
     trainPeers.forEach((r, i) => { const k = kf(r); if (!g.has(k)) g.set(k, []); g.get(k).push(Math.max(-clip, Math.min(clip, ys[i] - linP[i] - bf(r)))); });
     mp.clear();
     g.forEach((arr, k) => mp.set(k, (arr.length / (arr.length + kp)) * (0.6 * median(arr) + 0.4 * avg(arr))));
    };
    shrink((r) => r.sector, () => 0, 2.5, 8, secOffsets);
    shrink(catOf, (r) => secOffsets.get(r.sector) || 0, 2.0, 10, catOffsets);
   }
  }
  return { acceptedTerms: activeTerms, intercept, linTerms, beta, meanLogT0, meanLogAge, secOffsets: Object.fromEntries(secOffsets), catOffsets: Object.fromEntries(catOffsets), q25Offset: 0, q75Offset: 0 };
 }

 function computeImpliedValuation(p, m) {
  const { anchorTvl7dAgo, growthImpulseLog } = decomposePriorWeekTvl(p.tvl_usd, p.change_7d);
  const secCat = m.acceptedTerms.includes('hier_cat') ? (m.secOffsets[mapEconomicSector(p.category)] || 0) + (m.catOffsets[catOf(p)] || 0) : 0;
  const age = p.ageDays ?? p.age_days ?? null, tc = {};
  let linSum = 0;
  m.linTerms.forEach((t, j) => {
   const x = t === 'tvl_scale' ? Math.log(anchorTvl7dAgo) - m.meanLogT0 : t === 'growth_7d' ? growthImpulseLog : t === 'age_maturity' ? (age !== null ? Math.log(age) - m.meanLogAge : 0) : (p.valNoise || 0);
   tc[t] = x * m.beta[j]; linSum += tc[t];
  });
  const logCap = Math.log(anchorTvl7dAgo) + m.intercept + secCat + linSum, ifLaunchedCap = Math.max(100_000, Math.round(Math.exp(logCap)));
  return {
   logCap, ifLaunchedCap, anchorTvl7dAgo,
   capP25: Math.max(50_000, Math.round(Math.exp(logCap + (m.q25Offset || 0)))),
   capP75: Math.max(ifLaunchedCap, Math.round(Math.exp(logCap + (m.q75Offset || 0)))),
   intercept: m.intercept, sectorCatEb: secCat, tvlScaleLog: tc.tvl_scale || 0, growth7dLog: tc.growth_7d || 0
  };
 }

 // Separable Multiplicative Cure-Rate Survival: P(hasToken) = pi(cat_eb, ln TVL) * F(ln age)
 function fitCureRateOdds(trainRows, activeTerms) {
  const dAges = trainRows.filter((r) => r.ageDays !== null).map((r) => r.ageDays);
  const meanLogAge = Math.log(dAges.length ? median(dAges) : 600), meanLogTvl = avg(trainRows.map((r) => Math.log(r.tvl_usd))), baseRate = avg(trainRows.map((r) => r.hasToken));
  const has = (t) => activeTerms.includes(t), catLogits = new Map();
  if (has('cat_eb')) {
   const byC = new Map(), bl = Math.log(baseRate / (1 - baseRate));
   trainRows.forEach((r) => { const c = catOf(r); if (!byC.has(c)) byC.set(c, { p: 0, n: 0 }); const b = byC.get(c); b.n++; b.p += r.hasToken; });
   byC.forEach((b, c) => { const ps = (b.p + 8 * baseRate) / (b.n + 8); catLogits.set(c, Math.log(ps / (1 - ps)) - bl); });
  }
  let a0 = has('age_survival') ? 1.1 : Math.log(baseRate / (1 - baseRate)), bTvl = 0, bCh = 0, bNoise = 0, c0 = 0.4, cAge = 0.85, cMiss = 0.55;
  const n = Math.max(1, trainRows.length), lr = 0.08;
  for (let ep = 0; ep < 180; ep++) {
   let ga0 = 0, gbT = 0, gbC = 0, gbN = 0, gc0 = 0, gcA = 0, gcM = 0;
   for (const r of trainRows) {
    const xT = Math.log(r.tvl_usd) - meanLogTvl, xCh = Math.log(Math.max(1, r.chains.length)) - 0.5;
    const xA = r.ageDays !== null ? Math.log(r.ageDays) - meanLogAge : 0, isM = r.ageDays === null ? 1 : 0;
    const pi = sigmoid(a0 + (has('cat_eb') ? (catLogits.get(catOf(r)) || 0) : 0) + (has('tvl') ? bTvl * xT : 0) + (has('chains') ? bCh * xCh : 0) + (has('noise') ? bNoise * r.oddsNoise : 0));
    const F = has('age_survival') ? sigmoid(c0 + cAge * xA + cMiss * isM) : 1.0;
    const P = Math.max(1e-5, Math.min(1 - 1e-5, pi * F)), dL = (P - r.hasToken) / (P * (1 - P)), dPi = dL * F * pi * (1 - pi);
    ga0 += dPi;
    if (has('tvl')) gbT += dPi * xT;
    if (has('chains')) gbC += dPi * xCh;
    if (has('noise')) gbN += dPi * r.oddsNoise;
    if (has('age_survival')) { const dF = dL * pi * F * (1 - F); gc0 += dF; gcA += dF * xA; gcM += dF * isM; }
   }
   a0 -= lr * (ga0 + 1.5 * (a0 - 1.0)) / n;
   if (has('tvl')) bTvl -= lr * (gbT + 6.0 * bTvl) / n;
   if (has('chains')) bCh -= lr * (gbC + 12.0 * bCh) / n;
   if (has('noise')) bNoise -= lr * (gbN + 12.0 * bNoise) / n;
   if (has('age_survival')) { c0 -= lr * (gc0 + 1.5 * c0) / n; cAge = Math.max(0.05, cAge - lr * (gcA + 4.0 * cAge) / n); cMiss = Math.max(0.25, cMiss - lr * (gcM + 6.0 * (cMiss - 0.55)) / n); }
  }
  return { acceptedTerms: activeTerms, meanLogAge, meanLogTvl, a0, bTvl, bCh, bNoise, c0, cAge, cMiss, catLogits: Object.fromEntries(catLogits) };
 }

 function predictTokenIncidence(p, m) {
  const has = (t) => m.acceptedTerms.includes(t), age = p.ageDays ?? p.age_days ?? null;
  const pi = sigmoid(m.a0 + (has('cat_eb') ? (m.catLogits[catOf(p)] || 0) : 0) + (has('tvl') ? m.bTvl * (Math.log(p.tvl_usd) - m.meanLogTvl) : 0) + (has('chains') ? m.bCh * (Math.log(Math.max(1, p.chains.length)) - 0.5) : 0) + (has('noise') ? m.bNoise * (p.oddsNoise || 0) : 0));
  const F = has('age_survival') ? sigmoid(m.c0 + m.cAge * (age !== null ? Math.log(age) - m.meanLogAge : 0) + m.cMiss * (age === null ? 1 : 0)) : 1.0;
  return pi * F;
 }

 // Exact Bayes posterior given 0 tokens at age t: pi * (1 - F(t)) / (1 - pi * F(t))
 function computeConditionalLaunchOdds(p, m) {
  const age = p.ageDays ?? p.age_days ?? null;
  const pi = sigmoid(m.a0 + (m.acceptedTerms.includes('cat_eb') ? (m.catLogits[catOf(p)] || 0) : 0) + (m.acceptedTerms.includes('tvl') ? m.bTvl * (Math.log(p.tvl_usd) - m.meanLogTvl) : 0));
  const FNow = sigmoid(m.c0 + m.cAge * (age !== null ? Math.log(age) - m.meanLogAge : 0) + m.cMiss * (age === null ? 1 : 0));
  const FRef = sigmoid(m.c0 + m.cAge * (Math.log(120) - m.meanLogAge));
  const launchOdds = Math.max(0.05, Math.min(0.90, (pi * (1 - FNow)) / (1 - pi * FNow)));
  const oddsYoung = Math.max(0.05, Math.min(0.90, (pi * (1 - FRef)) / (1 - pi * FRef)));
  return { launchOdds, propensityLogEffect: Math.log(oddsYoung), ageSurvivalLogEffect: Math.log(launchOdds / oddsYoung) };
 }

 function evaluateDoubleHoldoutGate(cand, best, kind, isNoise) {
  const passed = kind === 'regression' ? (cand.cv.missFactor < best.cv.missFactor && cand.wf.missFactor < best.wf.missFactor && !isNoise) : (cand.cv.brier < best.cv.brier && cand.wf.brier < best.wf.brier && !isNoise);
  return { passed, status: isNoise ? 'REJECTED (Control)' : (passed ? 'KEPT (2/2 Passed)' : 'DROPPED (Gate)') };
 }

 const scoreRegErrors = (yT, yP) => {
  const abs = yT.map((y, i) => Math.abs(y - yP[i])), sq = yT.map((y, i) => (y - yP[i]) ** 2);
  return { missFactor: rnd(Math.exp(median(abs)), 2), mae: rnd(avg(abs)), rmse: rnd(Math.sqrt(avg(sq))) };
 };

 const scoreProbMetrics = (ys, ps) => {
  let b = 0, ll = 0;
  for (let i = 0; i < ys.length; i++) { const p = Math.max(1e-5, Math.min(1 - 1e-5, ps[i])); b += (ys[i] - p) ** 2; ll -= ys[i] * Math.log(p) + (1 - ys[i]) * Math.log(1 - p); }
  const n = Math.max(1, ys.length);
  return { brier: rnd(b / n, 4), logLoss: rnd(ll / n, 4) };
 };

 function selectExecutionRoute(chains) {
  const list = Array.isArray(chains) && chains.length ? chains : ['Ethereum'];
  for (const c of list) if (LOW_GAS_L2.has(c)) return { primaryChain: c, tier: 'L2', txGasUsd: 0.24, bridgeRoundtripUsd: 1.90 };
  for (const c of list) if (FAST_ALT_L1.has(c)) return { primaryChain: c, tier: 'Alt-L1', txGasUsd: 0.14, bridgeRoundtripUsd: 2.40 };
  if (list.includes('Ethereum')) return { primaryChain: 'Ethereum', tier: 'Ethereum L1', txGasUsd: 5.40, bridgeRoundtripUsd: 0.0 };
  if (list.includes('Bitcoin')) return { primaryChain: 'Bitcoin', tier: 'Bitcoin L1', txGasUsd: 4.20, bridgeRoundtripUsd: 3.80 };
  return { primaryChain: list[0], tier: 'Appchain', txGasUsd: 0.35, bridgeRoundtripUsd: 2.80 };
 }

 const Playbooks = {
  dex: [0.33, 10, 14, 85, 3.1, 'Provide concentrated correlated LP inside active fee tick band', 'Route bi-weekly spot swaps via native router for LP + trader cohorts', 'Pull LP liquidity in low-volatility UTC window and sweep fees'],
  deriv: [0.36, 11, 16, 95, 3.4, 'Deposit margin into perp/options vault and open hedged leg', 'Place weekly maker limit orders across funding epochs (no wash spikes)', 'Unwind hedged legs simultaneously via limit/TWAP and withdraw margin'],
  basis: [0.34, 8, 12, 55, 2.8, 'Mint synthetic/basis receipt with USDC and stake in points module', 'Deploy 20% receipt slice into partner money-market or PT/YT pool', 'Unstake receipt ahead of cooldown epoch and redeem par collateral'],
  lending: [0.30, 7, 5, 45, 2.4, 'Supply core collateral to primary market at <=50% LTV (health >=1.85)', 'Borrow correlated stable asset once (no recursive loop) to reserve', 'Repay borrowed leg from reserve and withdraw collateral in one batch'],
  curators: [0.24, 5, 4, 25, 2.0, 'Deposit base asset into curated vault and hold non-custodial shares', 'Post 20% vault shares into integrated DeFi lending/yield market', 'Queue standard withdrawal before epoch roll to avoid AMM exit spread'],
  rwa: [0.20, 5, 6, 30, 2.1, 'Subscribe yield-bearing RWA/T-bill note after checking redemption terms', 'Pair 20% note in secondary stable pool or lending market for activity', 'Execute T+3 to T+7 par issuer redemption instead of DEX market-sell'],
  infra: [0.29, 7, 8, 65, 2.3, 'Stake/commit base liquidity into core contract across settlement epochs', 'Complete secondary governance, attestation or cross-module routing', 'Trigger native unbonding queue early and sweep principal to custody']
 };

 function getCategoryPlaybook(cat) {
  const c = cat || 'Uncategorized';
  const raw = (c === 'Dexs' || c === 'Liquidity Manager') ? Playbooks.dex
   : /Derivatives|Leveraged Farming|Prediction Market|Options Vault/.test(c) ? Playbooks.deriv
   : c === 'Basis Trading' ? Playbooks.basis
   : /Lending|CDP|Collateral Markets/.test(c) ? Playbooks.lending
   : (c === 'Risk Curators' || c === 'Onchain Capital Allocator') ? Playbooks.curators
   : /RWA|CeDeFi|Payments|Insurance|Card|Stablecoin Wrapper/.test(c) ? Playbooks.rwa
   : Playbooks.infra;
  return { floatShare: raw[0], txBase: raw[1], slipBps: raw[2], carryBps: raw[3], baseHrs: raw[4], coreAct: raw[5], secAct: raw[6], exitAct: raw[7] };
 }

 function computeFarmEconomics(rowInput, capitalUsd) {
  const cap = Math.max(250, Number(capitalUsd) || 5000), route = selectExecutionRoute(rowInput.chains), play = getCategoryPlaybook(rowInput.category);
  const age = rowInput.ageDays ?? rowInput.age_days ?? 540, wks = age < 180 ? 6 : age < 420 ? 8 : age < 900 ? 10 : 12;
  const effCap = Math.pow(cap, 0.82) * Math.pow(5000, 0.18) * 1.20;
  const effPool = Math.pow(rowInput.tvl_usd + 14_000_000, 0.82) * Math.pow(35_000_000, 0.18) * ((rowInput.change_7d ?? 0) > 35 ? 1.20 : 1.0);
  const gross = rowInput.implied_value_usd * play.floatShare * Math.min(0.0012, effCap / (effPool + effCap));
  const txs = play.txBase + Math.round(wks / 2), gas = route.bridgeRoundtripUsd + txs * route.txGasUsd;
  const carry = cap * (play.slipBps / 10000) + cap * (play.carryBps / 10000) * (wks / 52), cost = gas + carry;
  const hrs = rnd(play.baseHrs + wks * 0.12, 1), net = gross - cost, netHr = net / hrs;
  const verdict = (net >= 110 && netHr >= 35) ? 'HIGH EV' : (net >= 35 && netHr >= 12) ? 'SELECTIVE' : net > 5 ? 'WATCH' : 'SKIP';
  return {
   capitalUsd: Math.round(cap), primaryChain: route.primaryChain, chainTier: route.tier, txGasUsd: route.txGasUsd,
   bridgeUsd: route.bridgeRoundtripUsd, horizonWeeks: wks, activeHours: hrs, totalTxCount: txs, grossEvUsd: Math.round(gross),
   gasBridgeUsd: rnd(gas, 2), slippageCarryUsd: rnd(carry, 2), totalCostUsd: rnd(cost, 2),
   netEvUsd: Math.round(net), netPerHrUsd: Math.round(netHr), verdict, playbook: play
  };
 }

 function fmtUsdShort(n) {
  const abs = Math.abs(n), s = n < 0 ? '-' : '';
  return abs >= 1e9 ? s + '$' + (abs / 1e9).toFixed(2) + 'B' : abs >= 1e6 ? s + '$' + (abs / 1e6).toFixed(1) + 'M' : abs >= 1e3 ? s + '$' + (abs / 1e3).toFixed(1) + 'K' : s + '$' + Math.round(abs);
 }

 function buildCostedFarmSteps(p, m, capitalUsd) {
  const e = computeFarmEconomics(m, capitalUsd), core = Math.round(e.capitalUsd * 0.8), sec = e.capitalUsd - core;
  const g7 = p.change_7d === null ? 'unreported 7d flow' : `${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}% 7d TVL`;
  const ageVal = m.ageDays ?? m.age_days, ageTxt = ageVal === null ? 'legacy unlisted start' : `${ageVal}d no-token record`;
  const alt = p.chains.length > 1 ? ` (bypassing ${p.chains.filter((c) => c !== e.primaryChain).slice(0, 2).join('/')} gas)` : ' (sole chain)';
  const maint = Math.max(2, e.totalTxCount - 4), fc = (v) => v.toLocaleString('en-US');
  return [
   `1. Wallet Setup: Isolate dedicated wallet and cap ERC-20 allowances to $${fc(e.capitalUsd)}. Cost: $${e.txGasUsd.toFixed(2)} gas. Time: 5 min.`,
   `2. Network Route: Fund $${fc(e.capitalUsd)} on ${e.primaryChain} [${e.chainTier}]${alt}. Cost: $${(e.bridgeUsd * 0.5).toFixed(2)} bridge. Time: 10 min.`,
   `3. Core TVL Leg (80% / $${fc(core)}): ${e.playbook.coreAct} (${fmtUsdShort(p.tvl_usd)} pool). Cost: $${(e.txGasUsd * 1.5 + e.slippageCarryUsd * 0.25).toFixed(2)} gas+spread. Time: 15 min.`,
   `4. Multiplier Leg (20% / $${fc(sec)}): ${e.playbook.secAct}. Cost: $${(e.txGasUsd * 1.5 + e.slippageCarryUsd * 0.20).toFixed(2)} gas+spread. Time: 20 min.`,
   `5. Active Cadence: Run ${maint} bi-weekly rebalance/claim txs across ${e.horizonWeeks} wks for multi-epoch scoring. Cost: $${(maint * e.txGasUsd).toFixed(2)} gas. Time: ${maint * 8} min.`,
   `6. Snapshot Retention: Hold across >=2 monthly cutoffs (${ageTxt}, ${Math.round(m.launch_odds * 100)}% cure-rate odds). Cost: $${(e.slippageCarryUsd * 0.30).toFixed(2)} carry drag. Time: ${e.horizonWeeks} wks hold.`,
   `7. Dilution Guard (${g7}): Check weekly inflows; pause top-ups if 7d TVL jumps >35% or drops >25%. Cost: $0.00 check. Time: 15 min.`,
   `8. Unwind & Claim: ${e.playbook.exitAct}; verify official claim URL only. Cost: $${(e.bridgeUsd * 0.5 + e.txGasUsd + e.slippageCarryUsd * 0.25).toFixed(2)} exit+slip. Time: 15 min.`,
   `9. Net EV Summary (@$${fc(e.capitalUsd)}): Gross $${e.grossEvUsd} (${fmtUsdShort(m.if_launched_cap_usd)} cap x ${Math.round(m.launch_odds * 100)}% odds) - $${e.totalCostUsd.toFixed(2)} = ${e.netEvUsd >= 0 ? '+$' + e.netEvUsd : '-$' + Math.abs(e.netEvUsd)} (${e.netPerHrUsd >= 0 ? '$' + e.netPerHrUsd : '-$' + Math.abs(e.netPerHrUsd)}/hr, ${e.verdict}). Cost: $${e.totalCostUsd.toFixed(2)} total. Time: ${e.activeHours}h active.`
  ];
 }

 function runHoldoutEval(rows, keyFn, wfRatio, fitFn, predFn, yFn, scoreFn) {
  const sorted = rows.slice().sort((a, b) => keyFn(a).localeCompare(keyFn(b)) || a.tvl_usd - b.tvl_usd || a.slug.localeCompare(b.slug));
  const folds = Array.from({ length: 10 }, () => []);
  sorted.forEach((r, i) => folds[i % 10].push(r));
  const dated = rows.filter((r) => r.listed_at !== null).sort((a, b) => a.listed_at.localeCompare(b.listed_at) || a.slug.localeCompare(b.slug));
  const cut = Math.floor(dated.length * wfRatio), wfTrain = dated.slice(0, cut), wfTest = dated.slice(cut);
  return {
   wfTrain, wfTest,
   evaluate(terms) {
    const oofY = [], oofP = [];
    folds.forEach((te, f) => {
     const m = fitFn(folds.flatMap((arr, j) => (j === f ? [] : arr)), terms);
     te.forEach((r) => { oofY.push(yFn(r)); oofP.push(predFn(r, m)); });
    });
    const mWf = fitFn(wfTrain, terms);
    return { cv: scoreFn(oofY, oofP), wf: scoreFn(wfTest.map(yFn), wfTest.map((r) => predFn(r, mWf))), oofY, oofP };
   }
  };
 }

 return {
  WRAPPER_CATS, CUSTODIAL_CATS, sigmoid, avg, rnd, catOf, median, quantile, deterministicSlugNoise,
  parseAgeDays, decomposePriorWeekTvl, recordsAnyToken, isStructuralExclusion,
  fmtUsdShort, mapEconomicSector, partitionSnapshot758, predictStarterHeuristicLog,
  fitPeerValuation, computeImpliedValuation, fitCureRateOdds, predictTokenIncidence,
  computeConditionalLaunchOdds, evaluateDoubleHoldoutGate, scoreRegErrors, scoreProbMetrics,
  runHoldoutEval, selectExecutionRoute, getCategoryPlaybook, computeFarmEconomics, buildCostedFarmSteps
 };
});
