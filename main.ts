import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { buildDossier } from './vendor/makefun-board.ts';

interface ProtocolRecord {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

interface SnapshotData {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: ProtocolRecord[];
  watchlist: string[];
}

const BOT_ROOT = process.env.MAKEFUN_BOT_DIR
  ? resolve(process.env.MAKEFUN_BOT_DIR)
  : dirname(fileURLToPath(import.meta.url));

function parseCliArgs(argv: string[]): { inputPath: string; outputDir: string; skipDossier: boolean } {
  const defaultInputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  let inputPath = join(defaultInputDir, 'snapshot.json');
  let outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  let skipDossier = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--input' && argv[i + 1]) inputPath = resolve(argv[++i]!);
    else if (arg === '--output' && argv[i + 1]) outputDir = resolve(argv[++i]!);
    else if (arg === '--skip-dossier') skipDossier = true;
  }
  return { inputPath, outputDir: resolve(outputDir), skipDossier };
}

function ensureDirReadable(dirPath: string): void {
  if (!existsSync(dirPath)) mkdirSync(dirPath, { recursive: true, mode: 0o755 });
  try {
    chmodSync(dirPath, 0o755);
  } catch {
    // Container root mount /output is owned by root; subdirectories inside are chmoddable.
  }
}

function writePublicFile(destPath: string, data: string | Uint8Array): void {
  writeFileSync(destPath, data, { mode: 0o644 });
  chmodSync(destPath, 0o644);
}

function copyTreeClean(srcDir: string, dstDir: string): void {
  ensureDirReadable(dstDir);
  if (!existsSync(srcDir)) return;
  const entries = readdirSync(srcDir, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.'))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const entry of entries) {
    const srcPath = join(srcDir, entry.name);
    const dstPath = join(dstDir, entry.name);
    if (entry.isDirectory()) copyTreeClean(srcPath, dstPath);
    else if (entry.isFile() && statSync(srcPath).isFile()) writePublicFile(dstPath, readFileSync(srcPath));
  }
}

function calibrateAndScoreSnapshot(snapshot: SnapshotData, M: Record<string, any>, capUsd: number) {
  const asOfMs = Date.parse(snapshot.as_of + 'T00:00:00Z');
  const part = M.partitionSnapshot758(snapshot);
  const enrich = (p: ProtocolRecord) => Object.assign({}, p, M.decomposePriorWeekTvl(p.tvl_usd, p.change_7d), {
    ageDays: M.parseAgeDays(p.listed_at, asOfMs),
    hasToken: M.recordsAnyToken(p) ? 1 : 0,
    sector: M.mapEconomicSector(p.category),
    valNoise: M.deterministicSlugNoise('nullv', p.slug),
    oddsNoise: M.deterministicSlugNoise('nullo', p.slug)
  });

  const mcapPeers = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && !M.CUSTODIAL_CATS.has(p.category || '')).map(enrich);
  const nonWrap = snapshot.protocols.filter((p) => !(p.category !== null && M.WRAPPER_CATS.has(p.category))).map(enrich);

  const valR = M.runHoldoutEval(mcapPeers, (r: any) => r.sector, 0.65, M.fitPeerValuation, (r: any, m: any) => M.computeImpliedValuation(r, m).logCap, (r: any) => Math.log(r.mcap_usd), M.scoreRegErrors);
  let bestVal = {
    cv: M.scoreRegErrors(mcapPeers.map((r: any) => Math.log(r.mcap_usd)), mcapPeers.map(M.predictStarterHeuristicLog)),
    wf: M.scoreRegErrors(valR.wfTest.map((r: any) => Math.log(r.mcap_usd)), valR.wfTest.map(M.predictStarterHeuristicLog)),
    oofY: [] as number[],
    oofP: [] as number[]
  };
  const valAblation: any[] = [{ id: 'starter', label: '0. Starter Heuristic (0.25x TVL · 7d · linear age)', status: 'BASELINE', cv: bestVal.cv, wf: bestVal.wf }];
  const valAcc: string[] = [];
  for (const [term, label] of [
    ['hier_cat', '1. Peer Anchor TVL + Sector/Category EB'],
    ['tvl_scale', '2. + Concave TVL Power-Law Elasticity'],
    ['growth_7d', '3. + 7-Day TVL Growth Impulse'],
    ['age_maturity', '4. + Post-Launch Peer Age Shift'],
    ['noise', '5. + Hash Noise Control (Falsification)']
  ] as const) {
    const res = valR.evaluate([...valAcc, term]);
    const gate = M.evaluateDoubleHoldoutGate(res, bestVal, 'regression', term === 'noise');
    valAblation.push({ id: term, label, status: gate.status, cv: res.cv, wf: res.wf });
    if (gate.passed) { valAcc.push(term); bestVal = res; }
  }
  const oofRes = bestVal.oofY.map((y: number, i: number) => y - bestVal.oofP[i]!);
  const q25 = M.rnd(M.quantile(oofRes, 0.25)), q75 = M.rnd(M.quantile(oofRes, 0.75));
  const fittedVal = Object.assign(M.fitPeerValuation(mcapPeers, valAcc), { q25Offset: q25, q75Offset: q75 });

  const oddsR = M.runHoldoutEval(nonWrap, (r: any) => r.category || '', 0.70, M.fitCureRateOdds, M.predictTokenIncidence, (r: any) => r.hasToken, M.scoreProbMetrics);
  let bestOdds = oddsR.evaluate([]);
  const oddsAcc: string[] = [];
  const oddsAblation: any[] = [{ id: 'base', label: '0. Base Peer Token Incidence', status: 'BASELINE', cv: bestOdds.cv, wf: bestOdds.wf }];
  for (const [term, label] of [
    ['cat_eb', '1. + Category Empirical-Bayes Priors'],
    ['age_survival', '2. + Unlaunched Age Survival Curve F(t)'],
    ['tvl', '3. + Protocol TVL Scale Propensity'],
    ['chains', '4. + Multi-Chain Count Term'],
    ['noise', '5. + Hash Noise Control (Falsification)']
  ] as const) {
    const res = oddsR.evaluate([...oddsAcc, term]);
    const gate = M.evaluateDoubleHoldoutGate(res, bestOdds, 'probability', term === 'noise');
    oddsAblation.push({ id: term, label, status: gate.status, cv: res.cv, wf: res.wf });
    if (gate.passed) { oddsAcc.push(term); bestOdds = res; }
  }
  const paired = bestOdds.oofP.map((p: number, i: number) => ({ p, y: bestOdds.oofY[i]! })).sort((a: any, b: any) => a.p - b.p);
  const calibrationBins = Array.from({ length: 5 }, (_, b) => {
    const s = paired.slice(Math.floor((b * paired.length) / 5), Math.floor(((b + 1) * paired.length) / 5));
    return { bin: b + 1, n: s.length, predictedPct: M.rnd(M.avg(s.map((x: any) => x.p)) * 100, 1), observedPct: M.rnd(M.avg(s.map((x: any) => x.y)) * 100, 1) };
  });
  const fittedOdds = M.fitCureRateOdds(nonWrap, oddsAcc);

  const pickComps = (t: any) => {
    let pool = mcapPeers.filter((x: any) => M.catOf(x) === M.catOf(t));
    if (pool.length < 4) pool = pool.concat(mcapPeers.filter((x: any) => x.sector === t.sector && x.category !== t.category));
    return pool.sort((a: any, b: any) => Math.abs(Math.log(a.tvl_usd / t.tvl_usd)) - Math.abs(Math.log(b.tvl_usd / t.tvl_usd)) || a.slug.localeCompare(b.slug))
      .slice(0, 4).map((c: any) => ({ slug: c.slug, name: c.name, symbol: c.symbol || c.gecko_id || 'TOKEN', category: M.catOf(c), tvl_usd: c.tvl_usd, mcap_usd: c.mcap_usd, multiple: M.rnd(c.mcap_usd / c.tvl_usd, 2) }));
  };

  const scored = [
    ...part.watchlistRows.map((p: ProtocolRecord) => ({ p, lane: 'watchlist' })),
    ...part.earlyRadarRows.map((p: ProtocolRecord) => ({ p, lane: 'early_radar' }))
  ].map(({ p, lane }) => {
    const ep = enrich(p), vd = M.computeImpliedValuation(ep, fittedVal), od = M.computeConditionalLaunchOdds(ep, fittedOdds), lo = M.rnd(od.launchOdds, 4);
    return {
      ep, lane, vd, lo, rawImplied: Math.max(1000, Math.round(vd.ifLaunchedCap * lo)),
      factors: { baseMultipleLog: M.rnd(vd.intercept), sectorCatEbLog: M.rnd(vd.sectorCatEb), tvlScaleLog: M.rnd(vd.tvlScaleLog), growth7dLog: M.rnd(vd.growth7dLog), propensityLog: M.rnd(od.propensityLogEffect), ageSurvivalLog: M.rnd(od.ageSurvivalLogEffect) },
      comparables: pickComps(ep)
    };
  }).sort((a, b) => b.rawImplied - a.rawImplied || b.ep.tvl_usd - a.ep.tvl_usd || a.ep.slug.localeCompare(b.ep.slug));

  let prev = Infinity;
  const rows = scored.map((it, idx) => {
    const tieDed = Math.max(0, it.rawImplied - (prev - 1)), imp = Math.max(1, it.rawImplied - tieDed);
    prev = imp;
    const m = { chains: it.ep.chains, category: M.catOf(it.ep), ageDays: it.ep.ageDays, change_7d: it.ep.change_7d, tvl_usd: it.ep.tvl_usd, if_launched_cap_usd: it.vd.ifLaunchedCap, launch_odds: it.lo, implied_value_usd: imp };
    const e = M.computeFarmEconomics(m, capUsd);
    return {
      rank: idx + 1, slug: it.ep.slug, name: it.ep.name, lane: it.lane, category: M.catOf(it.ep), sector: it.ep.sector,
      chains: it.ep.chains, tvl_usd: it.ep.tvl_usd, change_7d: it.ep.change_7d, listed_at: it.ep.listed_at, age_days: it.ep.ageDays,
      if_launched_cap_usd: it.vd.ifLaunchedCap, cap_p25_usd: it.vd.capP25, cap_p75_usd: it.vd.capP75,
      launch_odds: it.lo, tie_deduction_usd: tieDed, implied_value_usd: imp, factors: it.factors, comparables: it.comparables,
      farm_econ: { capital_usd: e.capitalUsd, primary_chain: e.primaryChain, chain_tier: e.chainTier, horizon_weeks: e.horizonWeeks, active_hours: e.activeHours, gross_ev_usd: e.grossEvUsd, gas_bridge_usd: e.gasBridgeUsd, slippage_carry_usd: e.slippageCarryUsd, total_cost_usd: e.totalCostUsd, net_ev_usd: e.netEvUsd, net_per_hr_usd: e.netPerHrUsd, verdict: e.verdict },
      farm_steps: M.buildCostedFarmSteps(it.ep, m, capUsd)
    };
  });

  const livePeers = mcapPeers.slice().sort((a: any, b: any) => b.mcap_usd - a.mcap_usd || b.tvl_usd - a.tvl_usd).map((c: any) => ({
    slug: c.slug, name: c.name, symbol: c.symbol || c.gecko_id || 'LIVE', category: M.catOf(c),
    chains: c.chains, tvl_usd: c.tvl_usd, change_7d: c.change_7d, mcap_usd: c.mcap_usd, multiple: M.rnd(c.mcap_usd / c.tvl_usd, 2)
  }));
  const covCount = oofRes.filter((e: number) => e >= q25 && e <= q75).length;

  return {
    part, mcapPeers, livePeers, rows, fittedModels: { valuation: fittedVal, odds: fittedOdds },
    validation: {
      valuation: { peerCount: mcapPeers.length, wfTrainCount: valR.wfTrain.length, wfTestCount: valR.wfTest.length, wfCutoffDate: valR.wfTrain.at(-1)?.listed_at || null, acceptedTerms: valAcc, ablationSteps: valAblation, finalMetrics: { cv: bestVal.cv, wf: bestVal.wf }, oofIqrCoveragePct: M.rnd((covCount / Math.max(1, oofRes.length)) * 100, 1), q25Multiplier: M.rnd(Math.exp(q25), 2), q75Multiplier: M.rnd(Math.exp(q75), 2), intercept: M.rnd(fittedVal.intercept), beta: fittedVal.beta.map((b: number) => M.rnd(b)), linTerms: fittedVal.linTerms },
      odds: { universeCount: nonWrap.length, wfTrainCount: oddsR.wfTrain.length, wfTestCount: oddsR.wfTest.length, acceptedTerms: oddsAcc, ablationSteps: oddsAblation, finalMetrics: { cv: bestOdds.cv, wf: bestOdds.wf }, calibrationBins, params: { a0: M.rnd(fittedOdds.a0), bTvl: M.rnd(fittedOdds.bTvl), c0: M.rnd(fittedOdds.c0), cAge: M.rnd(fittedOdds.cAge) } }
    }
  };
}

function main(): void {
  const { inputPath, outputDir, skipDossier } = parseCliArgs(process.argv.slice(2));
  const snapshot = JSON.parse(readFileSync(inputPath, 'utf8')) as SnapshotData;

  const requireMod = createRequire(import.meta.url);
  const RadarModel = requireMod(join(BOT_ROOT, 'dashboard', 'model.js'));
  const defaultCapitalUsd = 5000;
  const { part, mcapPeers, livePeers, fittedModels, validation, rows } = calibrateAndScoreSnapshot(snapshot, RadarModel, defaultCapitalUsd);

  const excludedLedger = [
    ...part.tokenPeers.map((tp: ProtocolRecord) => ({
      slug: tp.slug, name: tp.name, lane: 'token_peer', category: tp.category || 'Uncategorized',
      tvl_usd: tp.tvl_usd, mcap_usd: tp.mcap_usd,
      detail: tp.symbol ? `Records token (${tp.symbol}${tp.mcap_usd ? ', MCap ' + RadarModel.fmtUsdShort(tp.mcap_usd) : ''})` : `Records token (${tp.gecko_id})`
    })),
    ...part.structuralExcluded.map((se: { protocol: ProtocolRecord; reason: string }) => ({
      slug: se.protocol.slug, name: se.protocol.name, lane: 'structural_wrapper', category: se.protocol.category || 'Uncategorized',
      tvl_usd: se.protocol.tvl_usd, mcap_usd: null, detail: se.reason
    })),
    ...part.parentLinkedExcluded.map((pe: { protocol: ProtocolRecord; reason: string }) => ({
      slug: pe.protocol.slug, name: pe.protocol.name, lane: 'parent_linked', category: pe.protocol.category || 'Uncategorized',
      tvl_usd: pe.protocol.tvl_usd, mcap_usd: null, detail: pe.reason
    }))
  ].sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

  const watchCovered = snapshot.watchlist.filter((w) => rows.some((r: { slug: string }) => r.slug === w)).length;
  const meta = {
    as_of: snapshot.as_of, floor_usd: snapshot.floor_usd,
    source_label: `DefiLlama sealed snapshot (${snapshot.as_of} UTC)`,
    default_capital_usd: defaultCapitalUsd,
    total_protocols: snapshot.protocols.length, total_accounted: rows.length + excludedLedger.length,
    watchlist_total: snapshot.watchlist.length, watchlist_covered: watchCovered,
    ranked_total: rows.length, ranked_watchlist: part.watchlistRows.length, ranked_early_radar: part.earlyRadarRows.length,
    token_peers_total: part.tokenPeers.length, clean_mcap_peers: mcapPeers.length,
    structural_excluded: part.structuralExcluded.length, parent_linked_excluded: part.parentLinkedExcluded.length
  };

  ensureDirReadable(outputDir);

  const boardPayload = {
    as_of: snapshot.as_of, floor_usd: snapshot.floor_usd,
    methodology: 'Huber-Ridge Two-Level Empirical Bayes Peer Cap (Anchor TVL + 7d Growth Impulse) x Separable Bayesian Cure-Rate Survival Odds (every kept term verified on 10-fold CV and temporal walk-forward)',
    meta,
    rows: rows.map((r: Record<string, unknown>) => ({
      rank: r.rank, slug: r.slug, name: r.name, implied_value_usd: r.implied_value_usd,
      if_launched_cap_usd: r.if_launched_cap_usd, cap_p25_usd: r.cap_p25_usd, cap_p75_usd: r.cap_p75_usd,
      launch_odds: r.launch_odds, lane: r.lane, category: r.category, chains: r.chains,
      tvl_usd: r.tvl_usd, change_7d: r.change_7d, listed_at: r.listed_at, farm_econ: r.farm_econ, farm_steps: r.farm_steps
    }))
  };

  writePublicFile(join(outputDir, 'board.json'), JSON.stringify(boardPayload, null, 2) + '\n');
  writePublicFile(join(outputDir, 'data.js'), 'window.RADAR_DATA = ' + JSON.stringify({ meta, fittedModels, validation, rows, livePeers, excludedLedger }) + ';\n');

  copyTreeClean(join(BOT_ROOT, 'dashboard'), join(outputDir, 'dashboard'));
  copyTreeClean(join(BOT_ROOT, 'screenshots'), join(outputDir, 'screenshots'));

  if (!skipDossier) {
    const dossierBytes = buildDossier(outputDir, { text_max_bytes: 65536 });
    writePublicFile(join(outputDir, 'dossier.json'), dossierBytes);
  }
}

main();
