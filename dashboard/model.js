// Pre-token valuation, Bayesian cure-rate survival, 758-protocol classifier & costed farm engine.
// Shared verbatim between Node 22 (main.ts) and offline browsers (dashboard/index.html).
(function (root, factory) {
 if (typeof module !== 'undefined' && module.exports) module.exports = factory();
 else root.RadarModel = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
 'use strict';
 const WRAPPER_CATS = new Set('Bridge,Canonical Bridge,Cross Chain Bridge,Liquid Staking,Liquid Restaking,Restaked BTC,Anchor BTC,Decentralized BTC,CEX'.split(','));
 const CUSTODIAL_CATS = new Set('CEX,Bridge,Canonical Bridge,Cross Chain Bridge'.split(','));
 const VERSION_RE = /(\s|[a-z])(V\d+(\.\d+)?|v\d+(\.\d+)?)$|\s\d+\.\d+$/;
 const WRAPPED_RE = /\b(wrapped|staked|staking)\b/i, EXCHANGE_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
 const LOW_GAS_L2 = new Set('Base,Arbitrum,Optimism,Ink,Monad,Blast,Scroll,Linea,zkSync Era,Polygon,Mantle,Berachain,Sonic,Mode,Taiko,Unichain,Plasma,Arc'.split(','));
 const FAST_ALT_L1 = new Set('Solana,Sui,Aptos,Sei,Hyperliquid L1,Stellar,Algorand,Flare,Pharos,Plume Mainnet,Tron,Binance,Avalanche,CORE,Near,Noble,Bittensor'.split(','));

 const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
 const recordsAnyToken = (p) => p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;
 const avg = (a) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
 const rnd = (v, d = 3) => Number(v.toFixed(d)), catOf = (p) => p.category || 'Uncategorized', cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

 function quantile(v, q) {
  if (!v.length) return 0;
  const s = v.slice().sort((a, b) => a - b), p = (s.length - 1) * q, l = Math.floor(p), h = Math.ceil(p);
  return l === h ? s[l] : s[l] + (s[h] - s[l]) * (p - l);
 }
 const median = (v) => quantile(v, 0.5);

 function slugNoise(tag, slug) {
  let h = 2166136261 >>> 0;
  const s = tag + ':' + slug;
  for (let i = 0; i < s.length; i++) h = Math.imul((h ^ s.charCodeAt(i)) >>> 0, 16777619) >>> 0;
  return ((h % 10000) / 5000) - 1;
 }

 function solveLinear(A, b) {
  const n = b.length, M = A.map((r) => r.slice()), x = b.slice();
  for (let c = 0; c < n; c++) {
   let p = c;
   for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
   [M[c], M[p]] = [M[p], M[c]]; [x[c], x[p]] = [x[p], x[c]];
   const d = Math.abs(M[c][c]) > 1e-10 ? M[c][c] : 1e-10;
   for (let k = c; k < n; k++) M[c][k] /= d;
   x[c] /= d;
   for (let r = 0; r < n; r++) if (r !== c) {
    const f = M[r][c];
    for (let j = c; j < n; j++) M[r][j] -= f * M[c][j];
    x[r] -= f * x[c];
   }
  }
  return x;
 }

 const parseAge = (d, refMs) => {
  const ms = d ? Date.parse(d + 'T00:00:00Z') : NaN;
  return Number.isFinite(ms) ? Math.max(1, Math.round((refMs - ms) / 86400000)) : null;
 };
 const anchorDecomp = (tvl, g7) => {
  const m7 = Math.max(0.35, Math.min(3.5, 1 + (g7 ?? 0) / 100));
  return { aTvl: tvl / m7, gLog: Math.log(m7) };
 };

 function mapSector(cat) {
  const c = cat || 'Uncategorized';
  if (/Dexs|Derivatives|Options|Prediction|Marketplace|Synthetics/.test(c)) return 'Trading & Markets';
  if (/Lending|CDP|Collateral/.test(c)) return 'Credit & Lending';
  if (/Yield|Basis|Allocator|Curators|Liquidity Manager|Farming|^Farm$|Indexes/.test(c)) return 'Yield & Curation';
  if (/RWA|Stablecoin|Algo-Stables|Reserve Currency|CeDeFi|Payments|Card|Insurance/.test(c)) return 'RWA & Payments';
  return WRAPPER_CATS.has(c) || /Staking Pool|^Restaking$/.test(c) ? 'Staking & Bridges' : 'Infra & Chains';
 }

 function structuralReason(p) {
  if (p.category !== null && WRAPPER_CATS.has(p.category)) return 'Wrapper/custody: ' + p.category;
  if (VERSION_RE.test(p.name)) return 'Versioned release pool';
  if (WRAPPED_RE.test(p.name)) return 'Wrapped/staked product';
  if (EXCHANGE_RE.test(p.name)) return 'Exchange product';
  if (Array.isArray(p.chains) && p.chains.length === 1 && (p.slug.startsWith(p.chains[0].toLowerCase().replace(/\s+/g, '-') + '-') || /^[A-Z0-9]{3,6}\s+(DEX|AMM)$/.test(p.name))) return 'Chain module on ' + p.chains[0];
  return null;
 }

 function partitionSnapshot758(snap) {
  const wSet = new Set(snap.watchlist), roots = new Map();
  for (const q of snap.protocols) {
   if (!recordsAnyToken(q)) continue;
   const pfx = q.slug.split('-')[0].toLowerCase(), sym = (q.symbol || '').toLowerCase(), gk = (q.gecko_id || '').split('-')[0].toLowerCase(), w0 = q.name.split(/\s+/)[0].toLowerCase();
   if (pfx.length >= 3 && (pfx === sym || pfx === gk || q.slug.toLowerCase() === pfx || (pfx.length >= 4 && pfx === w0)) && !roots.has(pfx)) roots.set(pfx, q);
  }
  const wl = [], er = [], tp = [], se = [], pe = [];
  for (const p of snap.protocols) {
   if (wSet.has(p.slug)) wl.push(p);
   else if (recordsAnyToken(p)) tp.push(p);
   else {
    const sr = structuralReason(p);
    if (sr) se.push({ protocol: p, reason: sr });
    else if (p.tvl_usd >= snap.floor_usd) pe.push({ protocol: p, reason: 'Above $50M floor, omitted by watchlist parentProtocol rule' });
    else {
     const par = roots.get(p.slug.split('-')[0].toLowerCase());
     if (par) pe.push({ protocol: p, reason: `Sub-pool of token peer ${par.name} (${par.symbol || par.gecko_id})` });
     else er.push(p);
    }
   }
  }
  return { watchlistRows: wl, earlyRadarRows: er, tokenPeers: tp, structuralExcluded: se, parentLinkedExcluded: pe };
 }

 const starterLog = (p) => Math.log(Math.max(1, p.tvl_usd * 0.25 * (1 + (Math.min(120, Math.max(-60, p.change_7d ?? 0)) / 100) * 0.5) * (0.6 + (Math.min(Math.max(p.ageDays ?? 365, 0), 1095) / 1095) * 0.4)));

 function fitPeerValuation(tr, terms) {
  const mT0 = avg(tr.map((r) => Math.log(r.aTvl))), dA = tr.filter((r) => r.ageDays !== null).map((r) => r.ageDays);
  const mAge = Math.log(dA.length ? median(dA) : 700), ys = tr.map((r) => Math.log(r.mcap_usd) - Math.log(r.aTvl));
  let b0 = median(ys);
  const linTerms = terms.filter((t) => t !== 'hier_cat'), useH = terms.includes('hier_cat');
  let beta = new Array(linTerms.length).fill(0);
  const secO = new Map(), catO = new Map();
  const feats = (r) => linTerms.map((t) => t === 'tvl_scale' ? Math.log(r.aTvl) - mT0 : t === 'growth_7d' ? r.gLog : t === 'age_maturity' ? (r.ageDays !== null ? Math.log(r.ageDays) - mAge : 0) : r.valNoise);

  for (let out = 0; out < (useH ? 5 : 1); out++) {
   const offs = tr.map((r) => useH ? (secO.get(r.sector) || 0) + (catO.get(catOf(r)) || 0) : 0);
   const X = tr.map((r) => [1, ...feats(r)]), p = X[0].length, w = new Array(tr.length).fill(1);
   let th = [b0, ...beta];
   for (let it = 0; it < 15; it++) {
    const A = Array.from({ length: p }, () => new Array(p).fill(0)), rhs = new Array(p).fill(0);
    for (let i = 0; i < X.length; i++) {
     const ya = ys[i] - offs[i];
     for (let j = 0; j < p; j++) { rhs[j] += w[i] * X[i][j] * ya; for (let k = 0; k < p; k++) A[j][k] += w[i] * X[i][j] * X[i][k]; }
    }
    for (let d = 1; d < p; d++) A[d][d] += linTerms[d - 1] === 'tvl_scale' ? 8 : linTerms[d - 1] === 'growth_7d' ? 0.5 : 35;
    th = solveLinear(A, rhs);
    for (let i = 0; i < X.length; i++) { const e = Math.abs(ys[i] - (offs[i] + X[i].reduce((s, v, c) => s + v * th[c], 0))); w[i] = e <= 1.3 ? 1 : 1.3 / e; }
   }
   b0 = th[0]; beta = th.slice(1);
   if (useH) {
    const lp = tr.map((r) => b0 + feats(r).reduce((s, v, j) => s + v * beta[j], 0));
    const sh = (kf, bf, cl, kp, mp) => {
     const g = new Map();
     tr.forEach((r, i) => { const k = kf(r); if (!g.has(k)) g.set(k, []); g.get(k).push(Math.max(-cl, Math.min(cl, ys[i] - lp[i] - bf(r)))); });
     mp.clear(); g.forEach((a, k) => mp.set(k, (a.length / (a.length + kp)) * (0.6 * median(a) + 0.4 * avg(a))));
    };
    sh((r) => r.sector, () => 0, 2.5, 8, secO); sh(catOf, (r) => secO.get(r.sector) || 0, 2, 10, catO);
   }
  }
  return { acceptedTerms: terms, intercept: b0, linTerms, beta, mT0, mAge, secO: Object.fromEntries(secO), catO: Object.fromEntries(catO), q25: 0, q75: 0 };
 }

 function computeImpliedValuation(p, m) {
  const { aTvl, gLog } = anchorDecomp(p.tvl_usd, p.change_7d);
  const secCat = m.acceptedTerms.includes('hier_cat') ? (m.secO[mapSector(p.category)] || 0) + (m.catO[catOf(p)] || 0) : 0;
  const age = p.ageDays ?? p.age_days ?? null, tc = {};
  let lin = 0;
  m.linTerms.forEach((t, j) => {
   const x = t === 'tvl_scale' ? Math.log(aTvl) - m.mT0 : t === 'growth_7d' ? gLog : t === 'age_maturity' ? (age !== null ? Math.log(age) - m.mAge : 0) : (p.valNoise || 0);
   tc[t] = x * m.beta[j]; lin += tc[t];
  });
  const logCap = Math.log(aTvl) + m.intercept + secCat + lin, ifLaunchedCap = Math.max(100000, Math.round(Math.exp(logCap)));
  return { logCap, ifLaunchedCap, anchorTvl7dAgo: Math.round(aTvl), capP25: Math.max(50000, Math.round(Math.exp(logCap + (m.q25 || 0)))), capP75: Math.max(ifLaunchedCap, Math.round(Math.exp(logCap + (m.q75 || 0)))), intercept: m.intercept, sectorCatEb: secCat, tvlScaleLog: tc.tvl_scale || 0, growth7dLog: tc.growth_7d || 0 };
 }

 function fitCureRateOdds(tr, terms) {
  const dA = tr.filter((r) => r.ageDays !== null).map((r) => r.ageDays), mA = Math.log(dA.length ? median(dA) : 600);
  const mT = avg(tr.map((r) => Math.log(r.tvl_usd))), base = avg(tr.map((r) => r.hasToken));
  const has = (t) => terms.includes(t), catL = new Map();
  if (has('cat_eb')) {
   const byC = new Map(), bl = Math.log(base / (1 - base));
   tr.forEach((r) => { const c = catOf(r); if (!byC.has(c)) byC.set(c, { p: 0, n: 0 }); const b = byC.get(c); b.n++; b.p += r.hasToken; });
   byC.forEach((b, c) => { const ps = (b.p + 8 * base) / (b.n + 8); catL.set(c, Math.log(ps / (1 - ps)) - bl); });
  }
  let a0 = has('age_survival') ? 1.1 : Math.log(base / (1 - base)), bTvl = 0, bCh = 0, bN = 0, c0 = 0.4, cAge = 0.85, cM = 0.55;
  const n = Math.max(1, tr.length), lr = 0.08;
  for (let ep = 0; ep < 180; ep++) {
   let ga0 = 0, gbT = 0, gbC = 0, gbN = 0, gc0 = 0, gcA = 0, gcM = 0;
   for (const r of tr) {
    const xT = Math.log(r.tvl_usd) - mT, xCh = Math.log(Math.max(1, r.chains.length)) - 0.5, xA = r.ageDays !== null ? Math.log(r.ageDays) - mA : 0, isM = r.ageDays === null ? 1 : 0;
    const pi = sigmoid(a0 + (has('cat_eb') ? (catL.get(catOf(r)) || 0) : 0) + (has('tvl') ? bTvl * xT : 0) + (has('chains') ? bCh * xCh : 0) + (has('noise') ? bN * r.oddsNoise : 0));
    const F = has('age_survival') ? sigmoid(c0 + cAge * xA + cM * isM) : 1;
    const P = Math.max(1e-5, Math.min(1 - 1e-5, pi * F)), dL = (P - r.hasToken) / (P * (1 - P)), dPi = dL * F * pi * (1 - pi);
    ga0 += dPi; if (has('tvl')) gbT += dPi * xT; if (has('chains')) gbC += dPi * xCh; if (has('noise')) gbN += dPi * r.oddsNoise;
    if (has('age_survival')) { const dF = dL * pi * F * (1 - F); gc0 += dF; gcA += dF * xA; gcM += dF * isM; }
   }
   a0 -= lr * (ga0 + 1.5 * (a0 - 1)) / n;
   if (has('tvl')) bTvl -= lr * (gbT + 6 * bTvl) / n;
   if (has('chains')) bCh -= lr * (gbC + 12 * bCh) / n;
   if (has('noise')) bN -= lr * (gbN + 12 * bN) / n;
   if (has('age_survival')) { c0 -= lr * (gc0 + 1.5 * c0) / n; cAge = Math.max(0.05, cAge - lr * (gcA + 4 * cAge) / n); cM = Math.max(0.25, cM - lr * (gcM + 6 * (cM - 0.55)) / n); }
  }
  return { t: terms, mA, mT, a0, bTvl, bCh, bN, c0, cAge, cM, catL: Object.fromEntries(catL) };
 }

 function cureParts(p, m) {
  const has = (t) => m.t.includes(t), age = p.ageDays ?? p.age_days ?? null;
  const pi = sigmoid(m.a0 + (has('cat_eb') ? (m.catL[catOf(p)] || 0) : 0) + (has('tvl') ? m.bTvl * (Math.log(p.tvl_usd) - m.mT) : 0) + (has('chains') ? m.bCh * (Math.log(Math.max(1, p.chains.length)) - 0.5) : 0) + (has('noise') ? m.bN * (p.oddsNoise || 0) : 0));
  return { pi, F: has('age_survival') ? sigmoid(m.c0 + m.cAge * (age !== null ? Math.log(age) - m.mA : 0) + m.cM * (age === null ? 1 : 0)) : 1 };
 }
 const predictTokenIncidence = (p, m) => { const { pi, F } = cureParts(p, m); return pi * F; };
 function computeConditionalLaunchOdds(p, m) {
  const { pi: rawPi, F } = cureParts(p, m), pi = Math.max(0.08, Math.min(0.95, rawPi));
  const launchOdds = Math.max(0.05, Math.min(0.90, (pi * (1 - F)) / (1 - pi * F)));
  return { launchOdds, lifetimePi: pi, propensityLogEffect: Math.log(pi), ageSurvivalLogEffect: Math.log(launchOdds / pi) };
 }

 function evaluateDoubleHoldoutGate(c, b, kind, isN) {
  const ok = kind === 'regression' ? c.cv.missFactor < b.cv.missFactor && c.wf.missFactor < b.wf.missFactor && !isN : c.cv.brier < b.cv.brier && c.wf.brier < b.wf.brier && !isN;
  return { passed: ok, status: isN ? 'REJECTED (Control)' : ok ? 'KEPT (2/2 Passed)' : 'DROPPED (Gate)' };
 }

 const scoreReg = (yT, yP) => {
  const abs = yT.map((y, i) => Math.abs(y - yP[i]));
  return { missFactor: rnd(Math.exp(median(abs)), 2), mae: rnd(avg(abs)), rmse: rnd(Math.sqrt(avg(abs.map((e) => e * e)))) };
 };
 const scoreProb = (ys, ps) => {
  let b = 0, ll = 0;
  for (let i = 0; i < ys.length; i++) { const p = Math.max(1e-5, Math.min(1 - 1e-5, ps[i])); b += (ys[i] - p) ** 2; ll -= ys[i] * Math.log(p) + (1 - ys[i]) * Math.log(1 - p); }
  return { brier: rnd(b / Math.max(1, ys.length), 4), logLoss: rnd(ll / Math.max(1, ys.length), 4) };
 };

 function routeFor(chains) {
  const ls = Array.isArray(chains) && chains.length ? chains : ['Ethereum'];
  for (const c of ls) if (LOW_GAS_L2.has(c)) return [c, 'L2', 0.24, 1.9];
  for (const c of ls) if (FAST_ALT_L1.has(c)) return [c, 'Alt-L1', 0.14, 2.4];
  if (ls.includes('Ethereum')) return ['Ethereum', 'Ethereum L1', 5.4, 0];
  return ls.includes('Bitcoin') ? ['Bitcoin', 'Bitcoin L1', 4.2, 3.8] : [ls[0], 'Appchain', 0.35, 2.8];
 }

 const planCap = (tvl, mult) => Math.max(250, Math.round((tvl >= 600e6 ? 20000 : tvl >= 150e6 ? 10000 : tvl >= 25e6 ? 5000 : 2500) * (Number(mult) || 1)));

 const PB = {
  dex: [0.33, 6, 14, 85, 'Provide concentrated correlated LP in active fee band', 'Route bi-weekly spot swaps via native router for LP+trader cohorts', 'Pull LP in low-volatility UTC window and sweep fees'],
  deriv: [0.36, 7, 16, 95, 'Deposit margin into perp/options vault and open hedged leg', 'Place weekly maker limit orders across funding epochs (no wash)', 'Unwind hedged legs via limit/TWAP and withdraw margin'],
  basis: [0.34, 5, 12, 55, 'Mint synthetic/basis receipt with USDC and stake in points module', 'Deploy 20% receipt slice into partner money-market or PT/YT pool', 'Unstake receipt ahead of cooldown and redeem par collateral'],
  lending: [0.30, 4, 5, 45, 'Supply core collateral at <=50% LTV (health factor >=1.85)', 'Borrow correlated stable asset once (no recursive loop) to reserve', 'Repay borrowed leg from reserve and withdraw collateral'],
  curators: [0.24, 3, 4, 25, 'Deposit base asset into curated vault and hold vault shares', 'Post 20% vault shares into integrated DeFi lending/yield market', 'Queue standard withdrawal before epoch roll to avoid exit spread'],
  rwa: [0.20, 3, 6, 30, 'Subscribe yield-bearing RWA/T-bill note after redemption check', 'Pair 20% note in secondary stable pool or lending market', 'Execute T+3 to T+7 par issuer redemption over DEX sell'],
  infra: [0.29, 4, 8, 65, 'Stake/commit base liquidity into core contract across epochs', 'Complete secondary governance, attestation or module routing', 'Trigger native unbonding queue early and sweep principal']
 };
 function playbookFor(cat) {
  const c = cat || 'Uncategorized';
  return (c === 'Dexs' || c === 'Liquidity Manager') ? PB.dex : /Derivatives|Leveraged Farming|Prediction Market|Options Vault/.test(c) ? PB.deriv : c === 'Basis Trading' ? PB.basis : /Lending|CDP|Collateral Markets/.test(c) ? PB.lending : (c === 'Risk Curators' || c === 'Onchain Capital Allocator') ? PB.curators : /RWA|CeDeFi|Payments|Insurance|Card|Stablecoin Wrapper/.test(c) ? PB.rwa : PB.infra;
 }

 const fmtUsdShort = (n) => {
  const a = Math.abs(n), s = n < 0 ? '-' : '';
  return a >= 1e9 ? s + '$' + (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? s + '$' + (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? s + '$' + (a / 1e3).toFixed(1) + 'K' : s + '$' + Math.round(a);
 };

 // Bottom-up supply-conserving farm economics: totalCostUsd & activeHours equal the EXACT sum of Steps 1..8
 function computeFarmEconomics(inp, scaleMult) {
  const cap = planCap(inp.tvl_usd, scaleMult), [primaryChain, chainTier, gas, br] = routeFor(inp.chains), pl = playbookFor(inp.category);
  const ageV = inp.ageDays ?? inp.age_days, wks = (ageV ?? 540) < 180 ? 6 : (ageV ?? 540) < 420 ? 8 : (ageV ?? 540) < 900 ? 10 : 12;
  const maint = pl[1] + Math.floor(wks / 4), totalTxCount = 6 + maint;
  const eC = Math.pow(cap, 0.82) * Math.pow(5000, 0.18) * 1.2, eP = Math.pow(inp.tvl_usd + 14e6, 0.82) * Math.pow(35e6, 0.18) * ((inp.change_7d ?? 0) > 35 ? 1.2 : 1);
  const grossEvUsd = Math.round(inp.implied_value_usd * pl[0] * Math.min(0.0012, eC / (eP + eC)));

  const sl = cap * (pl[2] / 10000), cy = cap * (pl[3] / 10000) * (wks / 52);
  const c1 = rnd(gas, 2), c2 = rnd(br * 0.5 + gas, 2), c3 = rnd(gas + sl * 0.4, 2), c4 = rnd(gas * 2 + sl * 0.25, 2), c5 = rnd(maint * gas, 2), c6 = rnd(cy, 2), c8 = rnd(br * 0.5 + gas + sl * 0.35, 2);
  const totalCostUsd = rnd(c1 + c2 + c3 + c4 + c5 + c6 + c8, 2);
  const gasBridgeUsd = rnd(Math.min(totalCostUsd, c1 + c2 + c5 + br * 0.5 + gas * 4), 2), slippageCarryUsd = rnd(totalCostUsd - gasBridgeUsd, 2);
  const activeMinutes = 90 + maint * 12, activeHours = rnd(activeMinutes / 60, 1);
  const netEvUsd = Math.round(grossEvUsd - totalCostUsd), netPerHrUsd = Math.round((grossEvUsd - totalCostUsd) / activeHours), flight = (inp.change_7d ?? 0) < -25;
  const verdict = !flight && netEvUsd >= 110 && netPerHrUsd >= 35 ? 'HIGH EV' : !flight && netEvUsd >= 35 && netPerHrUsd >= 12 ? 'SELECTIVE' : netEvUsd > 5 ? 'WATCH' : 'SKIP';

  const core = Math.round(cap * 0.8), fc = (v) => v.toLocaleString('en-US');
  const g7 = inp.change_7d == null ? 'unreported 7d flow' : `${inp.change_7d >= 0 ? '+' : ''}${Number(inp.change_7d).toFixed(1)}% 7d TVL`;
  const alt = Array.isArray(inp.chains) && inp.chains.length > 1 ? ` (bypassing ${inp.chains.filter((c) => c !== primaryChain).slice(0, 2).join('/')} gas)` : ' (sole chain)';
  const steps = [
   `1. Wallet Setup: Isolate wallet and cap ERC-20 allowances to $${fc(cap)}. Cost: $${c1.toFixed(2)} gas. Time: 6 min.`,
   `2. Network Route: Stage $${fc(cap)} on ${primaryChain} [${chainTier}]${alt}. Cost: $${c2.toFixed(2)} bridge+gas. Time: 12 min.`,
   `3. Core TVL (80% / $${fc(core)}): ${pl[4]} (${fmtUsdShort(inp.tvl_usd)} pool). Cost: $${c3.toFixed(2)} gas+spread. Time: 18 min.`,
   `4. Multiplier (20% / $${fc(cap - core)}): ${pl[5]}. Cost: $${c4.toFixed(2)} gas+spread. Time: 24 min.`,
   `5. Cadence: Run ${maint} bi-weekly rebalance/attest txs over ${wks} wks. Cost: $${c5.toFixed(2)} gas. Time: ${maint * 12} min.`,
   `6. Snapshot Hold: Hold across >=2 monthly cutoffs (${ageV == null ? 'legacy unlisted' : ageV + 'd no-token'}, ${((inp.launch_odds || 0.5) * 100).toFixed(1)}% odds). Cost: $${c6.toFixed(2)} carry. Time: ${wks} wks (0 min).`,
   `7. Dilution Guard (${g7}): Pause additions if 7d TVL jumps >35% or drops >25%. Cost: $0.00 check. Time: 12 min.`,
   `8. Unwind & Claim: ${pl[6]}; verify official claim URL. Cost: $${c8.toFixed(2)} exit+slip. Time: 18 min.`,
   `9. Reconciled EV (@$${fc(cap)}): Steps 1-8 sum to $${totalCostUsd.toFixed(2)} & ${activeMinutes}m (${activeHours.toFixed(1)}h); Gross $${grossEvUsd} - $${totalCostUsd.toFixed(2)} = ${netEvUsd >= 0 ? '+$' + netEvUsd : '-$' + Math.abs(netEvUsd)} (${netPerHrUsd >= 0 ? '$' + netPerHrUsd : '-$' + Math.abs(netPerHrUsd)}/hr, ${verdict}). Cost: $${totalCostUsd.toFixed(2)} total. Time: ${activeHours.toFixed(1)}h active.`
  ];
  return { capitalUsd: cap, primaryChain, chainTier, horizonWeeks: wks, activeMinutes, activeHours, totalTxCount, grossEvUsd, gasBridgeUsd, slippageCarryUsd, totalCostUsd, netEvUsd, netPerHrUsd, verdict, steps };
 }

 function runHoldoutEval(rows, keyFn, wfRatio, fitFn, predFn, yFn, scoreFn) {
  const sorted = rows.slice().sort((a, b) => cmp(keyFn(a), keyFn(b)) || a.tvl_usd - b.tvl_usd || cmp(a.slug, b.slug));
  const folds = Array.from({ length: 10 }, () => []);
  sorted.forEach((r, i) => folds[i % 10].push(r));
  const dated = rows.filter((r) => r.listed_at !== null).sort((a, b) => cmp(a.listed_at, b.listed_at) || cmp(a.slug, b.slug));
  const cut = Math.floor(dated.length * wfRatio), wfTrain = dated.slice(0, cut), wfTest = dated.slice(cut);
  return {
   wfTrain, wfTest,
   evaluate(terms) {
    const oofY = [], oofP = [];
    folds.forEach((te, f) => { const m = fitFn(folds.flatMap((a, j) => (j === f ? [] : a)), terms); te.forEach((r) => { oofY.push(yFn(r)); oofP.push(predFn(r, m)); }); });
    const mWf = fitFn(wfTrain, terms);
    return { cv: scoreFn(oofY, oofP), wf: scoreFn(wfTest.map(yFn), wfTest.map((r) => predFn(r, mWf))), oofY, oofP };
   }
  };
 }

 function runAblation(runner, baseRes, baseLbl, specs, kind) {
  const steps = [{ id: 'base', label: baseLbl, status: 'BASELINE', cv: baseRes.cv, wf: baseRes.wf }], acc = [];
  let best = baseRes;
  for (const [term, label] of specs) {
   const res = runner.evaluate([...acc, term]), g = evaluateDoubleHoldoutGate(res, best, kind, term === 'noise');
   steps.push({ id: term, label, status: g.status, cv: res.cv, wf: res.wf });
   if (g.passed) { acc.push(term); best = res; }
  }
  return { steps, acc, best };
 }

 function runDoubleHoldoutSuite(snap, scaleMult = 1) {
  const refMs = Date.parse(snap.as_of + 'T00:00:00Z'), part = partitionSnapshot758(snap);
  const enrich = (p) => Object.assign({}, p, anchorDecomp(p.tvl_usd, p.change_7d), { ageDays: parseAge(p.listed_at, refMs), hasToken: recordsAnyToken(p) ? 1 : 0, sector: mapSector(p.category), valNoise: slugNoise('nullv', p.slug), oddsNoise: slugNoise('nullo', p.slug) });
  const mcapPeers = snap.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && !CUSTODIAL_CATS.has(p.category || '')).map(enrich);
  const nw = snap.protocols.filter((p) => !(p.category !== null && WRAPPER_CATS.has(p.category))).map(enrich);

  const valR = runHoldoutEval(mcapPeers, (r) => r.sector, 0.65, fitPeerValuation, (r, m) => computeImpliedValuation(r, m).logCap, (r) => Math.log(r.mcap_usd), scoreReg);
  const sBase = { cv: scoreReg(mcapPeers.map((r) => Math.log(r.mcap_usd)), mcapPeers.map(starterLog)), wf: scoreReg(valR.wfTest.map((r) => Math.log(r.mcap_usd)), valR.wfTest.map(starterLog)), oofY: [], oofP: [] };
  const vSeq = runAblation(valR, sBase, '0. Starter Heuristic (0.25x TVL · 7d · age)', [['hier_cat', '1. Peer Anchor TVL + Sector/Cat EB'], ['tvl_scale', '2. + Concave TVL Power-Law Scale'], ['growth_7d', '3. + 7-Day TVL Growth Impulse'], ['age_maturity', '4. + Post-Launch Peer Age Shift'], ['noise', '5. + Hash Noise Control']], 'regression');
  const oofRes = vSeq.best.oofY.map((y, i) => y - vSeq.best.oofP[i]), q25 = rnd(quantile(oofRes, 0.25)), q75 = rnd(quantile(oofRes, 0.75));
  const vM = Object.assign(fitPeerValuation(mcapPeers, vSeq.acc), { q25, q75 });

  const oddsR = runHoldoutEval(nw, (r) => r.category || '', 0.7, fitCureRateOdds, predictTokenIncidence, (r) => r.hasToken, scoreProb);
  const oSeq = runAblation(oddsR, oddsR.evaluate([]), '0. Base Peer Token Incidence', [['cat_eb', '1. + Category Empirical-Bayes Priors'], ['age_survival', '2. + Unlaunched Age Survival F(t)'], ['tvl', '3. + Protocol TVL Scale Propensity'], ['chains', '4. + Multi-Chain Count Term'], ['noise', '5. + Hash Noise Control']], 'probability');
  const paired = oSeq.best.oofP.map((p, i) => ({ p, y: oSeq.best.oofY[i] })).sort((a, b) => a.p - b.p);
  const bins = Array.from({ length: 5 }, (_, b) => {
   const s = paired.slice(Math.floor((b * paired.length) / 5), Math.floor(((b + 1) * paired.length) / 5));
   return { bin: b + 1, n: s.length, predictedPct: rnd(avg(s.map((x) => x.p)) * 100, 1), observedPct: rnd(avg(s.map((x) => x.y)) * 100, 1) };
  });
  const oM = fitCureRateOdds(nw, oSeq.acc);

  const pickComps = (t) => {
   let pool = mcapPeers.filter((x) => catOf(x) === catOf(t));
   if (pool.length < 4) pool = pool.concat(mcapPeers.filter((x) => x.sector === t.sector && x.category !== t.category));
   return pool.sort((a, b) => Math.abs(Math.log(a.tvl_usd / t.tvl_usd)) - Math.abs(Math.log(b.tvl_usd / t.tvl_usd)) || cmp(a.slug, b.slug))
    .slice(0, 4).map((c) => ({ slug: c.slug, name: c.name, symbol: c.symbol || c.gecko_id || 'TOKEN', category: catOf(c), tvl_usd: c.tvl_usd, mcap_usd: c.mcap_usd, multiple: rnd(c.mcap_usd / c.tvl_usd, 2) }));
  };

  let prev = Infinity;
  const rows = [...part.watchlistRows.map((p) => [p, 'watchlist']), ...part.earlyRadarRows.map((p) => [p, 'early_radar'])].map(([p, lane]) => {
   const ep = enrich(p), vd = computeImpliedValuation(ep, vM), od = computeConditionalLaunchOdds(ep, oM), lo = rnd(od.launchOdds, 4);
   return { ep, lane, vd, lo, raw: Math.max(1000, Math.round(vd.ifLaunchedCap * lo)), factors: { baseMultipleLog: rnd(vd.intercept), sectorCatEbLog: rnd(vd.sectorCatEb), tvlScaleLog: rnd(vd.tvlScaleLog), growth7dLog: rnd(vd.growth7dLog), propensityLog: rnd(od.propensityLogEffect), ageSurvivalLog: rnd(od.ageSurvivalLogEffect) } };
  }).sort((a, b) => b.raw - a.raw || b.ep.tvl_usd - a.ep.tvl_usd || cmp(a.ep.slug, b.ep.slug)).map((it, idx) => {
   const tieDed = Math.max(0, it.raw - (prev - 1)), imp = Math.max(1, it.raw - tieDed);
   prev = imp;
   const { steps, ...econ } = computeFarmEconomics({ chains: it.ep.chains, category: catOf(it.ep), ageDays: it.ep.ageDays, change_7d: it.ep.change_7d, tvl_usd: it.ep.tvl_usd, launch_odds: it.lo, implied_value_usd: imp }, scaleMult);
   return { rank: idx + 1, slug: it.ep.slug, name: it.ep.name, lane: it.lane, category: catOf(it.ep), sector: it.ep.sector, chains: it.ep.chains, tvl_usd: it.ep.tvl_usd, anchor_tvl_usd: it.vd.anchorTvl7dAgo, change_7d: it.ep.change_7d, listed_at: it.ep.listed_at, age_days: it.ep.ageDays, if_launched_cap_usd: it.vd.ifLaunchedCap, cap_p25_usd: it.vd.capP25, cap_p75_usd: it.vd.capP75, launch_odds: it.lo, tie_deduction_usd: tieDed, implied_value_usd: imp, factors: it.factors, comparables: pickComps(it.ep), farm_econ: econ, farm_steps: steps };
  });

  const livePeers = mcapPeers.slice().sort((a, b) => b.tvl_usd - a.tvl_usd || b.mcap_usd - a.mcap_usd || cmp(a.slug, b.slug)).map((c) => ({ slug: c.slug, name: c.name, symbol: c.symbol || c.gecko_id || 'LIVE', category: catOf(c), chains: c.chains, tvl_usd: c.tvl_usd, change_7d: c.change_7d, mcap_usd: c.mcap_usd, multiple: rnd(c.mcap_usd / c.tvl_usd, 2) }));
  const excludedLedger = [
   ...part.tokenPeers.map((tp) => ({ slug: tp.slug, name: tp.name, lane: 'token_peer', category: catOf(tp), tvl_usd: tp.tvl_usd, mcap_usd: tp.mcap_usd, detail: tp.symbol ? `Records token (${tp.symbol}${tp.mcap_usd ? ', MCap ' + fmtUsdShort(tp.mcap_usd) : ''})` : `Records token (${tp.gecko_id})` })),
   ...part.structuralExcluded.map((se) => ({ slug: se.protocol.slug, name: se.protocol.name, lane: 'structural_wrapper', category: catOf(se.protocol), tvl_usd: se.protocol.tvl_usd, mcap_usd: null, detail: se.reason })),
   ...part.parentLinkedExcluded.map((pe) => ({ slug: pe.protocol.slug, name: pe.protocol.name, lane: 'parent_linked', category: catOf(pe.protocol), tvl_usd: pe.protocol.tvl_usd, mcap_usd: null, detail: pe.reason }))
  ].sort((a, b) => b.tvl_usd - a.tvl_usd || cmp(a.slug, b.slug));
  const meta = {
   as_of: snap.as_of, floor_usd: snap.floor_usd, source_label: `DefiLlama sealed snapshot (${snap.as_of} UTC)`, default_scale_mult: scaleMult,
   total_protocols: snap.protocols.length, total_accounted: rows.length + excludedLedger.length,
   watchlist_total: snap.watchlist.length, watchlist_covered: snap.watchlist.filter((w) => rows.some((r) => r.slug === w)).length,
   ranked_total: rows.length, ranked_watchlist: part.watchlistRows.length, ranked_early_radar: part.earlyRadarRows.length,
   token_peers_total: part.tokenPeers.length, clean_mcap_peers: mcapPeers.length, structural_excluded: part.structuralExcluded.length, parent_linked_excluded: part.parentLinkedExcluded.length
  };
  const cov = oofRes.filter((e) => e >= q25 && e <= q75).length;

  return {
   meta, part, mcapPeers, livePeers, excludedLedger, rows, fittedModels: { valuation: vM, odds: oM },
   validation: {
    valuation: { peerCount: mcapPeers.length, wfTrainCount: valR.wfTrain.length, wfTestCount: valR.wfTest.length, wfCutoffDate: valR.wfTrain.at(-1)?.listed_at || null, acceptedTerms: vSeq.acc, ablationSteps: vSeq.steps, finalMetrics: { cv: vSeq.best.cv, wf: vSeq.best.wf }, oofIqrCoveragePct: rnd((cov / Math.max(1, oofRes.length)) * 100, 1), q25Multiplier: rnd(Math.exp(q25), 2), q75Multiplier: rnd(Math.exp(q75), 2), intercept: rnd(vM.intercept), meanLogT0: rnd(vM.mT0), beta: vM.beta.map((b) => rnd(b)), linTerms: vM.linTerms },
    odds: { universeCount: nw.length, wfTrainCount: oddsR.wfTrain.length, wfTestCount: oddsR.wfTest.length, acceptedTerms: oSeq.acc, ablationSteps: oSeq.steps, finalMetrics: { cv: oSeq.best.cv, wf: oSeq.best.wf }, calibrationBins: bins, params: { a0: rnd(oM.a0), bTvl: rnd(oM.bTvl), c0: rnd(oM.c0), cAge: rnd(oM.cAge), mT: rnd(oM.mT), mA: rnd(oM.mA) } }
   }
  };
 }

 return { recordsAnyToken, fmtUsdShort, partitionSnapshot758, fitPeerValuation, computeImpliedValuation, fitCureRateOdds, computeConditionalLaunchOdds, evaluateDoubleHoldoutGate, runHoldoutEval, computeFarmEconomics, runDoubleHoldoutSuite };
});
