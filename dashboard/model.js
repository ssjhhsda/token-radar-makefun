// Core pre-token valuation, Bayesian cure-rate launch odds, 758-protocol classifier & costed farm engine.
// Shared verbatim between Node 22 (main.ts / lib/calibration.ts) and offline browsers (index.html).
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.RadarModel = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DAY_MS = 86_400_000;
  const WRAPPER_CATS = new Set([
    'Bridge', 'Canonical Bridge', 'Cross Chain Bridge',
    'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX', 'Stablecoin Wrapper'
  ]);
  const VERSION_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  const WRAPPED_RE = /\b(wrapped|staked|staking)\b/i;
  const EXCHANGE_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

  const LOW_GAS_L2 = new Set([
    'Base', 'Arbitrum', 'Optimism', 'Ink', 'Monad', 'Blast', 'Scroll', 'Linea',
    'zkSync Era', 'Polygon', 'Mantle', 'Berachain', 'Sonic', 'Mode', 'Taiko', 'Unichain', 'Plasma', 'Arc'
  ]);
  const FAST_ALT_L1 = new Set([
    'Solana', 'Sui', 'Aptos', 'Sei', 'Hyperliquid L1', 'Stellar', 'Algorand',
    'Flare', 'Pharos', 'Plume Mainnet', 'Tron', 'Binance', 'Avalanche', 'CORE', 'Near', 'Noble', 'Bittensor'
  ]);

  const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));

  function parseAgeDays(listedAt, asOfMs) {
    if (!listedAt) return null;
    const ms = Date.parse(listedAt + 'T00:00:00Z');
    return Number.isFinite(ms) ? Math.max(1, Math.round((asOfMs - ms) / DAY_MS)) : null;
  }

  function mapEconomicSector(category) {
    const c = category || 'Uncategorized';
    if (['Dexs', 'Derivatives', 'Options', 'Options Vault', 'Prediction Market', 'NFT Marketplace', 'OTC Marketplace', 'Interest Rate Derivatives', 'Synthetics'].includes(c)) return 'Trading & Markets';
    if (['Lending', 'CDP', 'CDP Manager', 'Uncollateralized Lending', 'Collateral Management', 'Collateral Markets'].includes(c)) return 'Credit & Lending';
    if (['Yield', 'Yield Aggregator', 'Basis Trading', 'Onchain Capital Allocator', 'Risk Curators', 'Liquidity Manager', 'Leveraged Farming', 'Farm', 'Indexes'].includes(c)) return 'Yield & Curation';
    if (['RWA', 'Stablecoin Issuer', 'Dual-Token Stablecoin', 'Algo-Stables', 'Reserve Currency', 'CeDeFi', 'Payments', 'Crypto Card Issuer', 'Insurance'].includes(c)) return 'RWA & Payments';
    if ([...WRAPPER_CATS, 'Staking Pool', 'Restaking', 'Anchor BTC', 'Decentralized BTC'].includes(c)) return 'Staking & Bridges';
    return 'Infra & Chains';
  }

  const recordsAnyToken = (p) => p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;

  function isStructuralExclusion(p) {
    if (p.category !== null && WRAPPER_CATS.has(p.category)) return 'Category: ' + p.category;
    if (VERSION_RE.test(p.name)) return 'Versioned fork suffix';
    if (WRAPPED_RE.test(p.name)) return 'Wrapped/staked asset product';
    if (EXCHANGE_RE.test(p.name)) return 'Exchange-prefixed product';
    return null;
  }

  // Partition all 758 snapshot protocols into 4 exhaustive, mutually exclusive lanes with zero hardcoded protocol names
  function partitionSnapshot758(snapshot) {
    const watchSet = new Set(snapshot.watchlist), brandRoots = new Map();
    for (const q of snapshot.protocols) {
      if (!recordsAnyToken(q) || (q.category !== null && WRAPPER_CATS.has(q.category))) continue;
      const pfx = q.slug.split('-')[0].toLowerCase();
      const sym = (q.symbol || '').toLowerCase(), gk = (q.gecko_id || '').split('-')[0].toLowerCase();
      if (pfx.length >= 3 && (pfx === sym || pfx === gk || q.slug.toLowerCase() === pfx) && !brandRoots.has(pfx)) brandRoots.set(pfx, q);
    }
    const watchlistRows = [], earlyRadarRows = [], tokenPeers = [], structuralExcluded = [], parentLinkedExcluded = [];
    for (const p of snapshot.protocols) {
      if (watchSet.has(p.slug)) { watchlistRows.push(p); continue; }
      if (recordsAnyToken(p)) { tokenPeers.push(p); continue; }
      const sReason = isStructuralExclusion(p);
      if (sReason !== null) { structuralExcluded.push({ protocol: p, reason: sReason }); continue; }
      if (p.tvl_usd >= snapshot.floor_usd) {
        parentLinkedExcluded.push({ protocol: p, reason: 'Above $50M floor, omitted by snapshot watchlist parentProtocol rule' });
        continue;
      }
      const pfx = p.slug.split('-')[0].toLowerCase();
      if (brandRoots.has(pfx)) {
        const par = brandRoots.get(pfx);
        parentLinkedExcluded.push({ protocol: p, reason: `Sibling deployment of token-recorded peer ${par.name} (${par.symbol || par.gecko_id})` });
        continue;
      }
      earlyRadarRows.push(p);
    }
    return { watchlistRows, earlyRadarRows, tokenPeers, structuralExcluded, parentLinkedExcluded };
  }

  // Strict Double Held-Out Gate: a candidate term enters the model ONLY if it improves both 10-fold CV and temporal walk-forward
  function evaluateDoubleHoldoutGate(candidateRes, currentBest, metricKind, isNoiseControl) {
    if (metricKind === 'regression') {
      const impCv = candidateRes.cv.mae < currentBest.cv.mae || (candidateRes.cv.mae === currentBest.cv.mae && candidateRes.cv.missFactor < currentBest.cv.missFactor);
      const impWf = candidateRes.wf.mae < currentBest.wf.mae || (candidateRes.wf.mae === currentBest.wf.mae && candidateRes.wf.missFactor < currentBest.wf.missFactor);
      const passed = impCv && impWf && !isNoiseControl;
      return { passed, status: isNoiseControl ? 'REJECTED (Control)' : (passed ? 'KEPT (2/2 Passed)' : 'DROPPED (Gate)') };
    }
    const passed = candidateRes.cv.brier < currentBest.cv.brier && candidateRes.wf.brier < currentBest.wf.brier && !isNoiseControl;
    return { passed, status: isNoiseControl ? 'REJECTED (Control)' : (passed ? 'KEPT (2/2 Passed)' : 'DROPPED (Gate)') };
  }

  // Evaluate fitted Huber-Ridge + Two-Level Sector/Category Empirical Bayes peer market-cap equation
  function computeImpliedValuation(protocol, fittedVal) {
    const sec = mapEconomicSector(protocol.category), cat = protocol.category || 'Uncategorized';
    const useHier = fittedVal.acceptedTerms.includes('hier_cat');
    const secOff = useHier ? (fittedVal.secOffsets[sec] || 0) : 0;
    const catOff = useHier ? (fittedVal.catOffsets[cat] || 0) : 0;
    const mult7d = Math.max(0.25, Math.min(5.0, 1 + (protocol.change_7d ?? 0) / 100));

    const tc = {};
    let linSum = 0;
    fittedVal.linTerms.forEach((t, j) => {
      let x = 0;
      if (t === 'tvl_concavity') x = Math.log(protocol.tvl_usd) - fittedVal.meanLogTvl;
      else if (t === 'chains') x = Math.log(Math.max(1, protocol.chains.length)) - 0.7;
      else if (t === 'flow_7d') x = Math.log(mult7d);
      else if (t === 'seasoning') x = protocol.ageDays !== null ? Math.tanh(Math.log(protocol.ageDays / fittedVal.medAge)) : 0.25;
      tc[t] = x * fittedVal.beta[j];
      linSum += tc[t];
    });

    const logCap = Math.log(protocol.tvl_usd) + fittedVal.intercept + secOff + catOff + linSum;
    const ifLaunchedCap = Math.max(100_000, Math.round(Math.exp(logCap)));
    return {
      logCap,
      ifLaunchedCap,
      capP25: Math.max(50_000, Math.round(Math.exp(logCap + fittedVal.q25Offset))),
      capP75: Math.max(ifLaunchedCap, Math.round(Math.exp(logCap + fittedVal.q75Offset))),
      intercept: fittedVal.intercept,
      sectorCatEb: secOff + catOff,
      tvlConcavity: tc.tvl_concavity || 0,
      chainBreadth: tc.chains || 0
    };
  }

  // Evaluate Bayesian Cure-Rate posterior launch odds given no token recorded by age t: (P_mature - P_t) / (1 - P_t)
  function computeConditionalLaunchOdds(protocol, fittedOdds) {
    const cat = protocol.category || 'Uncategorized';
    const off = fittedOdds.acceptedTerms.includes('cat_eb') ? (fittedOdds.catLogits[cat] || 0) : 0;
    const linTerms = fittedOdds.linTerms, beta = fittedOdds.beta;

    const buildX = (ageOverride, missOverride, g7Override) => [1, ...linTerms.map((t) => {
      if (t === 'age_hazard') return ageOverride !== null ? Math.log(ageOverride) - fittedOdds.meanLogAge : 0;
      if (t === 'age_missing') return missOverride;
      if (t === 'tvl') return Math.log(protocol.tvl_usd) - fittedOdds.meanLogTvl;
      if (t === 'growth_7d') return Math.asinh(g7Override / 15);
      if (t === 'chains') return Math.log(Math.max(1, protocol.chains.length)) - 0.5;
      return 0;
    })];

    const evalPosterior = (vNow, vMat) => {
      const pMat = Math.min(0.94, Math.max(0.14, sigmoid(off + vMat.reduce((s, v, k) => s + v * beta[k], 0))));
      const pCur = Math.min(pMat * 0.94, sigmoid(off + vNow.reduce((s, v, k) => s + v * beta[k], 0)));
      return Math.max(0.06, Math.min(0.90, (pMat - pCur) / (1 - pCur)));
    };

    const g7 = protocol.change_7d ?? 0, age = protocol.ageDays, miss = age === null ? 1 : 0;
    const xNow = buildX(age, miss, g7), xMat = buildX(2400, 0, g7);
    const xNowNeutral = buildX(age, miss, 0), xMatNeutral = buildX(2400, 0, 0);
    const xYoungRef = buildX(180, 0, 0);

    const oddsFull = evalPosterior(xNow, xMat);
    const oddsNoGrowth = evalPosterior(xNowNeutral, xMatNeutral);
    const oddsYoungRef = evalPosterior(xYoungRef, xMatNeutral);

    return {
      launchOdds: oddsFull,
      baseCatTvlLogEffect: Math.log(oddsYoungRef),
      ageDecayLogEffect: Math.log(oddsNoGrowth / oddsYoungRef),
      growth7dLogEffect: Math.log(oddsFull / oddsNoGrowth)
    };
  }

  function selectExecutionRoute(chains) {
    const list = Array.isArray(chains) && chains.length ? chains : ['Ethereum'];
    for (const c of list) if (LOW_GAS_L2.has(c)) return { primaryChain: c, tier: 'L2', txGasUsd: 0.26, bridgeRoundtripUsd: 2.20 };
    for (const c of list) if (FAST_ALT_L1.has(c)) return { primaryChain: c, tier: 'Alt-L1', txGasUsd: 0.16, bridgeRoundtripUsd: 2.80 };
    if (list.includes('Ethereum')) return { primaryChain: 'Ethereum', tier: 'Ethereum L1', txGasUsd: 6.20, bridgeRoundtripUsd: 0.0 };
    if (list.includes('Bitcoin')) return { primaryChain: 'Bitcoin', tier: 'Bitcoin L1', txGasUsd: 4.80, bridgeRoundtripUsd: 4.20 };
    return { primaryChain: list[0], tier: 'Appchain', txGasUsd: 0.40, bridgeRoundtripUsd: 3.10 };
  }

  const Playbooks = {
    curators: { circShareBps: 2400, txCount: 6, slippageBps: 5, carryDragAnnualBps: 85, baseHours: 2.1, primaryAction: 'Deposit core collateral into curated vault strategy and retain share receipt', secondaryAction: 'Route 15% working slice into composable money-market integration for dual points', exitNote: 'Queue vault share redemption ahead of epoch settlement to avoid instant-exit swap discounts' },
    rwa: { circShareBps: 1750, txCount: 5, slippageBps: 8, carryDragAnnualBps: 70, baseHours: 2.4, primaryAction: 'Subscribe/mint yield-bearing RWA or settlement note after verifying redemption terms', secondaryAction: 'Pair 20% of subscribed note in secondary DEX/lending pool where transferability allows', exitNote: 'Submit standard T+3 to T+7 par redemption rather than secondary AMM market-sell' },
    lending: { circShareBps: 2800, txCount: 8, slippageBps: 7, carryDragAnnualBps: 110, baseHours: 2.7, primaryAction: 'Supply primary collateral to core lending market at conservative <=55% LTV (health >=1.75)', secondaryAction: 'Borrow correlated stable/base asset once (no high-leverage looping) and park in reserve', exitNote: 'Repay borrowed leg from reserve liquidity and withdraw collateral in one batch unwind' },
    dex: { circShareBps: 3150, txCount: 11, slippageBps: 15, carryDragAnnualBps: 135, baseHours: 3.4, primaryAction: 'Provide concentrated or correlated-pair LP liquidity inside active fee-earning tick band', secondaryAction: 'Execute bi-weekly organic spot swaps via native router to register LP + taker cohorts', exitNote: 'Remove LP tokens during low-volatility UTC hours and consolidate residual dust' },
    deriv: { circShareBps: 3400, txCount: 12, slippageBps: 20, carryDragAnnualBps: 150, baseHours: 3.7, primaryAction: 'Fund margin/basis vault and hold delta-neutral hedged position across funding epochs', secondaryAction: 'Rotate modest maker limit volume weekly without wash spikes to qualify volume tiers', exitNote: 'Close hedged legs simultaneously via limit/TWAP orders and withdraw margin collateral' },
    infra: { circShareBps: 2850, txCount: 8, slippageBps: 10, carryDragAnnualBps: 115, baseHours: 2.6, primaryAction: 'Lock/stake base liquidity in core protocol module and record cross-epoch contract state', secondaryAction: 'Complete secondary ecosystem interaction (governance/attestation/routing) from same wallet', exitNote: 'Initiate native unbonding cooldown early and sweep principal back to base custody' }
  };

  function getCategoryPlaybook(category) {
    const c = category || 'Uncategorized';
    if (c === 'Risk Curators' || c === 'Onchain Capital Allocator') return Playbooks.curators;
    if (['RWA', 'CeDeFi', 'Payments', 'Insurance', 'Crypto Card Issuer'].includes(c)) return Playbooks.rwa;
    if (['Lending', 'CDP', 'Uncollateralized Lending', 'Collateral Markets'].includes(c)) return Playbooks.lending;
    if (c === 'Dexs' || c === 'Liquidity Manager') return Playbooks.dex;
    if (['Derivatives', 'Basis Trading', 'Leveraged Farming', 'Interest Rate Derivatives'].includes(c)) return Playbooks.deriv;
    return Playbooks.infra;
  }

  function computeFarmEconomics(rowInput, capitalUsd) {
    const cap = Math.max(250, Number(capitalUsd) || 5000);
    const route = selectExecutionRoute(rowInput.chains), play = getCategoryPlaybook(rowInput.category);
    const ageDays = rowInput.ageDays ?? rowInput.age_days ?? 540;
    const horizonWeeks = ageDays < 180 ? 6 : ageDays < 420 ? 8 : ageDays < 900 ? 10 : 12;
    const g7 = rowInput.change_7d ?? 0;
    const crowding = g7 > 40 ? 0.80 : g7 > 15 ? 0.92 : g7 < -15 ? 0.88 : 1.0;
    const walletShare = Math.min(0.0018, (Math.pow(cap, 0.84) / (Math.pow(Math.max(5_000_000, rowInput.tvl_usd), 0.85) * 4.35)) * crowding);
    const grossEvUsd = rowInput.implied_value_usd * (play.circShareBps / 10000) * walletShare;
    const totalTxCount = play.txCount + Math.round(horizonWeeks / 2);
    const gasBridgeUsd = route.bridgeRoundtripUsd + totalTxCount * route.txGasUsd;
    const frictionUsd = cap * (play.slippageBps / 10000) + cap * (play.carryDragAnnualBps / 10000) * (horizonWeeks / 52);
    const activeHours = Number((play.baseHours + horizonWeeks * 0.13).toFixed(1));
    const netEvUsd = grossEvUsd - gasBridgeUsd - frictionUsd, netPerHrUsd = netEvUsd / activeHours;
    const verdict = (netEvUsd >= 95 && netPerHrUsd >= 42) ? 'HIGH EV' : (netEvUsd >= 30 && netPerHrUsd >= 15) ? 'SELECTIVE' : netEvUsd > 0 ? 'WATCH' : 'SKIP';
    return {
      capitalUsd: Math.round(cap), primaryChain: route.primaryChain, chainTier: route.tier,
      horizonWeeks, activeHours, totalTxCount, grossEvUsd: Math.round(grossEvUsd),
      gasBridgeUsd: Number(gasBridgeUsd.toFixed(2)), slippageCarryUsd: Number(frictionUsd.toFixed(2)),
      totalCostUsd: Number((gasBridgeUsd + frictionUsd).toFixed(2)),
      netEvUsd: Math.round(netEvUsd), netPerHrUsd: Math.round(netPerHrUsd), verdict, playbook: play
    };
  }

  function fmtUsdShort(n) {
    const abs = Math.abs(n), sign = n < 0 ? '-' : '';
    if (abs >= 1e9) return sign + '$' + (abs / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return sign + '$' + (abs / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return sign + '$' + (abs / 1e3).toFixed(1) + 'K';
    return sign + '$' + Math.round(abs);
  }

  function buildCostedFarmSteps(protocol, rowMetrics, defaultCapitalUsd) {
    const econ = computeFarmEconomics(rowMetrics, defaultCapitalUsd);
    const coreSlice = Math.round(econ.capitalUsd * 0.85), activeSlice = econ.capitalUsd - coreSlice;
    const g7Text = protocol.change_7d === null ? 'unreported 7d flow' : `${protocol.change_7d >= 0 ? '+' : ''}${protocol.change_7d.toFixed(1)}% 7d TVL`;
    const ageVal = rowMetrics.ageDays ?? rowMetrics.age_days;
    const ageText = ageVal === null ? 'unlisted start date' : `${ageVal}d tracked with no token recorded`;
    const altNote = protocol.chains.length > 1 ? ` (routing around ${protocol.chains.filter((c) => c !== econ.primaryChain).slice(0, 2).join('/')} gas)` : ' (sole settlement network)';
    return [
      `1. Network & Funding ($${econ.capitalUsd.toLocaleString('en-US')} capital): Stage funds on ${econ.primaryChain} [${econ.chainTier}]${altNote}; est. bridge + approval $${(econ.gasBridgeUsd * 0.32).toFixed(2)}, 12 min.`,
      `2. Core TVL Anchor ($${coreSlice.toLocaleString('en-US')} / 85%): ${econ.playbook.primaryAction} into ${fmtUsdShort(protocol.tvl_usd)} pool; est. contract gas $${(econ.gasBridgeUsd * 0.18).toFixed(2)}, 15 min.`,
      `3. Composable Activity Leg ($${activeSlice.toLocaleString('en-US')} / 15%): ${econ.playbook.secondaryAction}; est. gas + spread $${(econ.slippageCarryUsd * 0.45 + econ.gasBridgeUsd * 0.22).toFixed(2)}, 20 min.`,
      `4. Epoch Retention (${econ.horizonWeeks} wks): Hold across >=2 monthly snapshot boundaries (${ageText}) with bi-weekly health & contract checks (${Math.round(econ.horizonWeeks / 2)} sessions, ~${Math.round(econ.horizonWeeks * 7)} min total).`,
      `5. Dilution & Flow Guard (${g7Text}): Monitor weekly inflows; pause top-ups if 7d TVL surges >35% (mercenary dilution) or drops >25% (liquidity exit); $0 cost, 15 min.`,
      `6. Sybil & Approval Hygiene: Operate from one aged non-custodial wallet, cap token approvals to exact deposit, and complete zero-cost attestations; gas $${(econ.gasBridgeUsd * 0.10).toFixed(2)}, 15 min.`,
      `7. Principal Unwind: ${econ.playbook.exitNote}; est. exit gas + slippage + carry friction $${(econ.slippageCarryUsd * 0.55 + econ.gasBridgeUsd * 0.18).toFixed(2)}, 15 min.`,
      `8. Net EV Ledger (@$${econ.capitalUsd.toLocaleString('en-US')}): Gross EV $${econ.grossEvUsd} (${fmtUsdShort(rowMetrics.if_launched_cap_usd)} peer cap x ${Math.round(rowMetrics.launch_odds * 100)}% odds) minus $${econ.totalCostUsd.toFixed(2)} cost over ${econ.activeHours}h = ${econ.netEvUsd >= 0 ? '+$' + econ.netEvUsd : '-$' + Math.abs(econ.netEvUsd)} (${econ.netPerHrUsd >= 0 ? '$' + econ.netPerHrUsd : '-$' + Math.abs(econ.netPerHrUsd)}/hr, ${econ.verdict}).`
    ];
  }

  return {
    WRAPPER_CATS, sigmoid, parseAgeDays, recordsAnyToken, isStructuralExclusion,
    fmtUsdShort, mapEconomicSector, partitionSnapshot758, evaluateDoubleHoldoutGate,
    computeImpliedValuation, computeConditionalLaunchOdds,
    selectExecutionRoute, getCategoryPlaybook, computeFarmEconomics, buildCostedFarmSteps
  };
});
