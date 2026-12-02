import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BOT_ROOT = process.env.MAKEFUN_BOT_DIR
  ? resolve(process.env.MAKEFUN_BOT_DIR)
  : resolve(dirname(fileURLToPath(import.meta.url)), '..');

const requireMod = createRequire(import.meta.url);
const RadarModel = requireMod(join(BOT_ROOT, 'dashboard', 'model.js'));

export interface ProtocolRecord {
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

export interface SnapshotData {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: ProtocolRecord[];
  watchlist: string[];
}

interface EnrichedProtocol extends ProtocolRecord {
  ageDays: number | null;
  hasToken: number;
  sector: string;
  valNoise: number;
  oddsNoise: number;
}

function deterministicNoise(seedText: string): number {
  const fnv = (s: string): number => {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) h = Math.imul((h ^ s.charCodeAt(i)) >>> 0, 16777619) >>> 0;
    return h >>> 0;
  };
  const u1 = Math.max(1e-6, fnv('a:' + seedText) / 4294967296);
  const u2 = fnv('b:' + seedText) / 4294967296;
  return Math.max(-2.5, Math.min(2.5, Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)));
}

function median(vals: number[]): number {
  if (!vals.length) return 0;
  const s = vals.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length & 1 ? s[m]! : 0.5 * (s[m - 1]! + s[m]!);
}

function quantile(vals: number[], q: number): number {
  if (!vals.length) return 0;
  const s = vals.slice().sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? s[lo]! : s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r) => r.slice());
  const rhs = b.slice();
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    }
    [M[col], M[piv]] = [M[piv]!, M[col]!];
    [rhs[col], rhs[piv]] = [rhs[piv]!, rhs[col]!];
    const div = Math.abs(M[col]![col]!) > 1e-10 ? M[col]![col]! : 1e-10;
    for (let k = col; k < n; k++) M[col]![k]! /= div;
    rhs[col]! /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r]![col]!;
      for (let j = col; j < n; j++) M[r]![j]! -= f * M[col]![j]!;
      rhs[r]! -= f * rhs[col]!;
    }
  }
  return rhs;
}

function buildHoldoutSplits(rows: EnrichedProtocol[], keyFn: (r: EnrichedProtocol) => string) {
  const sorted = rows.slice().sort((a, b) => keyFn(a).localeCompare(keyFn(b)) || a.tvl_usd - b.tvl_usd || a.slug.localeCompare(b.slug));
  const folds: EnrichedProtocol[][] = Array.from({ length: 10 }, () => []);
  sorted.forEach((r, i) => folds[i % 10]!.push(r));
  const dated = rows.filter((r) => r.listed_at !== null).sort((a, b) => a.listed_at!.localeCompare(b.listed_at!) || a.slug.localeCompare(b.slug));
  const cut = Math.floor(dated.length * 0.7);
  return { folds, wfTrain: dated.slice(0, cut), wfTest: dated.slice(cut) };
}

function fitValuationSpec(trainPeers: EnrichedProtocol[], activeTerms: string[]) {
  const datedAges = trainPeers.filter((r) => r.ageDays !== null).map((r) => r.ageDays!);
  const medAge = datedAges.length ? median(datedAges) : 900;
  const meanLogTvl = trainPeers.reduce((s, r) => s + Math.log(r.tvl_usd), 0) / Math.max(1, trainPeers.length);
  const ys = trainPeers.map((r) => Math.log((r.mcap_usd as number) / r.tvl_usd));
  let intercept = median(ys);
  const linTerms = activeTerms.filter((t) => t !== 'hier_cat');
  let beta = new Array<number>(linTerms.length).fill(0);
  const secOffsets = new Map<string, number>();
  const catOffsets = new Map<string, number>();
  const useHier = activeTerms.includes('hier_cat');

  const linFeats = (r: EnrichedProtocol): number[] => linTerms.map((t) => {
    if (t === 'tvl_concavity') return Math.log(r.tvl_usd) - meanLogTvl;
    if (t === 'chains') return Math.log(Math.max(1, r.chains.length)) - 0.7;
    if (t === 'flow_7d') return Math.log(Math.max(0.25, Math.min(5.0, 1 + (r.change_7d ?? 0) / 100)));
    if (t === 'seasoning') return r.ageDays !== null ? Math.tanh(Math.log(r.ageDays / medAge)) : 0.25;
    return t === 'noise' ? r.valNoise : 0;
  });

  for (let outer = 0; outer < (useHier ? 5 : 1); outer++) {
    const offs = trainPeers.map((r) => useHier ? (secOffsets.get(r.sector) || 0) + (catOffsets.get(r.category || 'Uncategorized') || 0) : 0);
    const X = trainPeers.map((r) => [1, ...linFeats(r)]);
    const p = X[0]!.length;
    const w = new Array<number>(trainPeers.length).fill(1);
    let theta = [intercept, ...beta];

    for (let it = 0; it < 15; it++) {
      const A = Array.from({ length: p }, () => new Array<number>(p).fill(0));
      const rhs = new Array<number>(p).fill(0);
      for (let i = 0; i < X.length; i++) {
        const yAdj = ys[i]! - offs[i]!;
        for (let j = 0; j < p; j++) {
          rhs[j]! += w[i]! * X[i]![j]! * yAdj;
          for (let k = 0; k < p; k++) A[j]![k]! += w[i]! * X[i]![j]! * X[i]![k]!;
        }
      }
      for (let d = 1; d < p; d++) A[d]![d]! += linTerms[d - 1] === 'tvl_concavity' ? 3.0 : 18.0;
      theta = solveLinearSystem(A, rhs);
      for (let i = 0; i < X.length; i++) {
        const err = Math.abs(ys[i]! - (offs[i]! + X[i]!.reduce((s, v, c) => s + v * theta[c]!, 0)));
        w[i] = err <= 1.25 ? 1 : 1.25 / err;
      }
    }
    intercept = theta[0]!;
    beta = theta.slice(1);

    if (useHier) {
      const linP = trainPeers.map((r) => intercept + linFeats(r).reduce((s, v, j) => s + v * beta[j]!, 0));
      const shrinkGroup = (keyFn: (r: EnrichedProtocol) => string, baseFn: (r: EnrichedProtocol) => number, clip: number, kPrior: number, targetMap: Map<string, number>) => {
        const groups = new Map<string, number[]>();
        trainPeers.forEach((r, i) => {
          const k = keyFn(r);
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k)!.push(Math.max(-clip, Math.min(clip, ys[i]! - linP[i]! - baseFn(r))));
        });
        targetMap.clear();
        groups.forEach((arr, k) => {
          const center = 0.6 * median(arr) + 0.4 * (arr.reduce((a, b) => a + b, 0) / arr.length);
          targetMap.set(k, (arr.length / (arr.length + kPrior)) * center);
        });
      };
      shrinkGroup((r) => r.sector, () => 0, 2.6, 8, secOffsets);
      shrinkGroup((r) => r.category || 'Uncategorized', (r) => secOffsets.get(r.sector) || 0, 2.2, 10, catOffsets);
    }
  }

  return {
    acceptedTerms: activeTerms,
    intercept,
    linTerms,
    beta,
    meanLogTvl,
    medAge,
    secOffsets: Object.fromEntries(secOffsets),
    catOffsets: Object.fromEntries(catOffsets),
    predictLogCap(r: EnrichedProtocol): number {
      return RadarModel.computeImpliedValuation(r, {
        acceptedTerms: activeTerms,
        intercept,
        linTerms,
        beta,
        meanLogTvl,
        medAge,
        secOffsets: Object.fromEntries(secOffsets),
        catOffsets: Object.fromEntries(catOffsets),
        q25Offset: 0,
        q75Offset: 0
      }).logCap;
    }
  };
}

function scoreRegErrors(yTrue: number[], yPred: number[]) {
  const abs = yTrue.map((y, i) => Math.abs(y - yPred[i]!));
  const sq = yTrue.map((y, i) => (y - yPred[i]!) ** 2);
  const n = Math.max(1, abs.length);
  return {
    missFactor: Number(Math.exp(median(abs)).toFixed(3)),
    mae: Number((abs.reduce((a, b) => a + b, 0) / n).toFixed(3)),
    rmse: Number(Math.sqrt(sq.reduce((a, b) => a + b, 0) / n).toFixed(3))
  };
}

function fitOddsSpec(trainRows: EnrichedProtocol[], activeTerms: string[]) {
  const datedAges = trainRows.filter((r) => r.ageDays !== null).map((r) => r.ageDays!);
  const medAge = datedAges.length ? median(datedAges) : 600;
  const meanLogAge = Math.log(medAge);
  const meanLogTvl = trainRows.reduce((s, r) => s + Math.log(r.tvl_usd), 0) / Math.max(1, trainRows.length);
  const baseRate = trainRows.reduce((s, r) => s + r.hasToken, 0) / Math.max(1, trainRows.length);
  const baseLogit = Math.log(baseRate / (1 - baseRate));

  const useCatEb = activeTerms.includes('cat_eb');
  const catLogits = new Map<string, number>();
  if (useCatEb) {
    const byCat = new Map<string, { pos: number; tot: number }>();
    for (const r of trainRows) {
      const c = r.category || 'Uncategorized';
      if (!byCat.has(c)) byCat.set(c, { pos: 0, tot: 0 });
      const b = byCat.get(c)!;
      b.tot++;
      b.pos += r.hasToken;
    }
    byCat.forEach((b, c) => {
      const pShrunk = (b.pos + 8 * baseRate) / (b.tot + 8);
      catLogits.set(c, Math.log(pShrunk / (1 - pShrunk)) - baseLogit);
    });
  }

  const linTerms = activeTerms.filter((t) => t !== 'cat_eb');
  const buildX = (r: EnrichedProtocol): number[] => [
    1,
    ...linTerms.map((t) => {
      if (t === 'age_hazard') return r.ageDays !== null ? Math.log(r.ageDays) - meanLogAge : 0;
      if (t === 'age_missing') return r.ageDays === null ? 1 : 0;
      if (t === 'tvl') return Math.log(r.tvl_usd) - meanLogTvl;
      if (t === 'growth_7d') return Math.asinh((r.change_7d ?? 0) / 15);
      if (t === 'chains') return Math.log(Math.max(1, r.chains.length)) - 0.5;
      return t === 'noise' ? r.oddsNoise : 0;
    })
  ];

  const X = trainRows.map(buildX);
  const p = X[0]!.length;
  const beta = new Array<number>(p).fill(0);
  beta[0] = baseLogit;

  for (let it = 0; it < 15; it++) {
    const H = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    const g = new Array<number>(p).fill(0);
    for (let i = 0; i < X.length; i++) {
      const off = useCatEb ? (catLogits.get(trainRows[i]!.category || 'Uncategorized') || 0) : 0;
      const pr = RadarModel.sigmoid(off + X[i]!.reduce((s, v, k) => s + v * beta[k]!, 0));
      const w = Math.max(1e-4, pr * (1 - pr));
      const err = trainRows[i]!.hasToken - pr;
      for (let j1 = 0; j1 < p; j1++) {
        g[j1]! += X[i]![j1]! * err;
        for (let j2 = 0; j2 < p; j2++) H[j1]![j2]! += w * X[i]![j1]! * X[i]![j2]!;
      }
    }
    for (let d = 1; d < p; d++) {
      g[d]! -= 6.0 * beta[d]!;
      H[d]![d]! += 6.0;
    }
    const step = solveLinearSystem(H, g);
    for (let u = 0; u < p; u++) beta[u]! += step[u]!;
  }

  return {
    acceptedTerms: activeTerms,
    linTerms,
    beta,
    meanLogAge,
    meanLogTvl,
    catLogits: Object.fromEntries(catLogits),
    predictIncidenceProb(r: EnrichedProtocol): number {
      const off = useCatEb ? (catLogits.get(r.category || 'Uncategorized') || 0) : 0;
      return RadarModel.sigmoid(off + buildX(r).reduce((s, v, k) => s + v * beta[k]!, 0));
    }
  };
}

function scoreProbMetrics(ys: number[], ps: number[]) {
  let brier = 0;
  let ll = 0;
  for (let i = 0; i < ys.length; i++) {
    const p = Math.max(1e-5, Math.min(1 - 1e-5, ps[i]!));
    brier += (ys[i]! - p) ** 2;
    ll -= ys[i]! * Math.log(p) + (1 - ys[i]!) * Math.log(1 - p);
  }
  const n = Math.max(1, ys.length);
  return { brier: Number((brier / n).toFixed(4)), logLoss: Number((ll / n).toFixed(4)) };
}

export function runFullCalibrationAndScore(snapshot: SnapshotData, defaultCapitalUsd = 5000) {
  const asOfMs = Date.parse(snapshot.as_of + 'T00:00:00Z');
  const part = RadarModel.partitionSnapshot758(snapshot);

  const enrich = (p: ProtocolRecord): EnrichedProtocol => ({
    ...p,
    ageDays: RadarModel.parseAgeDays(p.listed_at, asOfMs),
    hasToken: RadarModel.recordsAnyToken(p) ? 1 : 0,
    sector: RadarModel.mapEconomicSector(p.category),
    valNoise: deterministicNoise('val:' + p.slug),
    oddsNoise: deterministicNoise('odds:' + p.slug)
  });

  const cleanMcapPeers: EnrichedProtocol[] = part.tokenPeers
    .filter((p: ProtocolRecord) => p.mcap_usd !== null && p.mcap_usd > 0 && RadarModel.isStructuralExclusion(p) === null)
    .map(enrich);

  const nonWrapperUniverse: EnrichedProtocol[] = snapshot.protocols
    .filter((p) => !(p.category !== null && RadarModel.WRAPPER_CATS.has(p.category)))
    .map(enrich);

  // 1) Peer Valuation Double Held-Out Calibration
  const valSplits = buildHoldoutSplits(cleanMcapPeers, (r) => r.sector);
  const evalValTerms = (terms: string[]) => {
    const oofA: number[] = [];
    const oofP: number[] = [];
    const oofRes: number[] = [];
    valSplits.folds.forEach((te, f) => {
      const m = fitValuationSpec(valSplits.folds.flatMap((arr, j) => (j === f ? [] : arr)), terms);
      for (const row of te) {
        const y = Math.log(row.mcap_usd as number);
        const yh = m.predictLogCap(row);
        oofA.push(y);
        oofP.push(yh);
        oofRes.push(y - yh);
      }
    });
    const mWf = fitValuationSpec(valSplits.wfTrain, terms);
    return {
      cv: scoreRegErrors(oofA, oofP),
      wf: scoreRegErrors(valSplits.wfTest.map((r) => Math.log(r.mcap_usd as number)), valSplits.wfTest.map((r) => mWf.predictLogCap(r))),
      oofResiduals: oofRes
    };
  };

  const valAblation: Array<Record<string, unknown>> = [
    {
      id: 'raw_tvl',
      label: '0. Raw 1.0x TVL Table (Unmodeled)',
      status: 'BASELINE',
      cv: scoreRegErrors(cleanMcapPeers.map((r) => Math.log(r.mcap_usd as number)), cleanMcapPeers.map((r) => Math.log(r.tvl_usd))),
      wf: scoreRegErrors(valSplits.wfTest.map((r) => Math.log(r.mcap_usd as number)), valSplits.wfTest.map((r) => Math.log(r.tvl_usd)))
    }
  ];
  let bestVal = evalValTerms([]);
  valAblation.push({ id: 'const_mult', label: '1. Peer Median Multiple Intercept', status: 'KEPT', cv: bestVal.cv, wf: bestVal.wf });

  const valAccepted: string[] = [];
  for (const [term, label] of [
    ['tvl_concavity', '2. + Concave TVL Power-Law Elasticity'],
    ['hier_cat', '3. + Sector & Category Empirical Bayes'],
    ['chains', '4. + Multi-Chain Network Footprint'],
    ['flow_7d', '5. + Direct 7d Multiple Shift (Peer Cap)'],
    ['seasoning', '6. + Post-Launch Peer Age Shift'],
    ['noise', '7. + Hash Noise Control (Falsification)']
  ] as const) {
    const res = evalValTerms([...valAccepted, term]);
    const gate = RadarModel.evaluateDoubleHoldoutGate(res, bestVal, 'regression', term === 'noise');
    valAblation.push({ id: term, label, status: gate.status, cv: res.cv, wf: res.wf });
    if (gate.passed) {
      valAccepted.push(term);
      bestVal = res;
    }
  }

  const q25Offset = Number(quantile(bestVal.oofResiduals, 0.25).toFixed(3));
  const q75Offset = Number(quantile(bestVal.oofResiduals, 0.75).toFixed(3));
  const covCount = bestVal.oofResiduals.filter((e) => e >= q25Offset && e <= q75Offset).length;
  const fittedValBase = fitValuationSpec(cleanMcapPeers, valAccepted);
  const fittedVal = { ...fittedValBase, q25Offset, q75Offset };

  // 2) Conditional Launch-Odds Double Held-Out Calibration
  const oddsSplits = buildHoldoutSplits(nonWrapperUniverse, (r) => r.category || '');
  const evalOddsTerms = (terms: string[]) => {
    const oofY: number[] = [];
    const oofP: number[] = [];
    oddsSplits.folds.forEach((te, f) => {
      const m = fitOddsSpec(oddsSplits.folds.flatMap((arr, j) => (j === f ? [] : arr)), terms);
      for (const r of te) {
        oofY.push(r.hasToken);
        oofP.push(m.predictIncidenceProb(r));
      }
    });
    const mWf = fitOddsSpec(oddsSplits.wfTrain, terms);
    return {
      cv: scoreProbMetrics(oofY, oofP),
      wf: scoreProbMetrics(oddsSplits.wfTest.map((r) => r.hasToken), oddsSplits.wfTest.map((r) => mWf.predictIncidenceProb(r))),
      oofY,
      oofP
    };
  };

  let bestOdds = evalOddsTerms([]);
  let oddsAccepted: string[] = [];
  const oddsAblation: Array<Record<string, unknown>> = [
    { id: 'base_rate', label: '0. Base Peer Token Incidence', status: 'BASELINE', cv: bestOdds.cv, wf: bestOdds.wf }
  ];
  for (const [terms, label, isNoise] of [
    [['cat_eb'], '1. + Category Empirical-Bayes Priors', false],
    [['age_hazard', 'age_missing'], '2. + Unlaunched Age Survival Curve', false],
    [['tvl'], '3. + Protocol TVL Scale Term', false],
    [['growth_7d'], '4. + 7-Day TVL Momentum Term', false],
    [['chains'], '5. + Multi-Chain Count Term', false],
    [['noise'], '6. + Hash Noise Control (Falsification)', true]
  ] as Array<[string[], string, boolean]>) {
    const res = evalOddsTerms([...oddsAccepted, ...terms]);
    const gate = RadarModel.evaluateDoubleHoldoutGate(res, bestOdds, 'probability', isNoise);
    oddsAblation.push({ id: terms[0], label, status: gate.status, cv: res.cv, wf: res.wf });
    if (gate.passed) {
      oddsAccepted = [...oddsAccepted, ...terms];
      bestOdds = res;
    }
  }

  const paired = bestOdds.oofP.map((p, i) => ({ p, y: bestOdds.oofY[i]! })).sort((a, b) => a.p - b.p);
  const calibrationBins = Array.from({ length: 5 }, (_, b) => {
    const s = paired.slice(Math.floor((b * paired.length) / 5), Math.floor(((b + 1) * paired.length) / 5));
    return {
      bin: b + 1,
      n: s.length,
      predictedPct: Number(((s.reduce((a, x) => a + x.p, 0) / Math.max(1, s.length)) * 100).toFixed(1)),
      observedPct: Number(((s.reduce((a, x) => a + x.y, 0) / Math.max(1, s.length)) * 100).toFixed(1))
    };
  });
  const fittedOdds = fitOddsSpec(nonWrapperUniverse, oddsAccepted);

  // 3) Score all pre-token candidates using shared dashboard/model.js equations
  const peersByCat = new Map<string, EnrichedProtocol[]>();
  const peersBySec = new Map<string, EnrichedProtocol[]>();
  for (const peer of cleanMcapPeers) {
    const ck = peer.category || 'Uncategorized';
    if (!peersByCat.has(ck)) peersByCat.set(ck, []);
    peersByCat.get(ck)!.push(peer);
    if (!peersBySec.has(peer.sector)) peersBySec.set(peer.sector, []);
    peersBySec.get(peer.sector)!.push(peer);
  }

  const pickComparables = (target: EnrichedProtocol) => {
    let pool = (peersByCat.get(target.category || 'Uncategorized') || []).slice();
    if (pool.length < 4) pool = pool.concat((peersBySec.get(target.sector) || []).filter((x) => x.category !== target.category));
    pool.sort((a, b) => Math.abs(Math.log(a.tvl_usd / target.tvl_usd)) - Math.abs(Math.log(b.tvl_usd / target.tvl_usd)) || a.slug.localeCompare(b.slug));
    return pool.slice(0, 4).map((c) => ({
      slug: c.slug,
      name: c.name,
      symbol: c.symbol || c.gecko_id || 'TOKEN',
      category: c.category || 'Uncategorized',
      tvl_usd: c.tvl_usd,
      mcap_usd: c.mcap_usd,
      multiple: Number(((c.mcap_usd as number) / c.tvl_usd).toFixed(2))
    }));
  };

  const candidates = [
    ...part.watchlistRows.map((p: ProtocolRecord) => ({ p, lane: 'watchlist' })),
    ...part.earlyRadarRows.map((p: ProtocolRecord) => ({ p, lane: 'early_radar' }))
  ];

  const scored = candidates
    .map(({ p, lane }) => {
      const ep = enrich(p);
      const valDec = RadarModel.computeImpliedValuation(ep, fittedVal);
      const oddsDec = RadarModel.computeConditionalLaunchOdds(ep, fittedOdds);
      return {
        ep,
        lane,
        valDec,
        launchOdds: Number(oddsDec.launchOdds.toFixed(4)),
        rawImplied: Math.max(1000, Math.round(valDec.ifLaunchedCap * oddsDec.launchOdds)),
        factors: {
          baseMultipleLog: Number(valDec.intercept.toFixed(3)),
          tvlConcavityLog: Number(valDec.tvlConcavity.toFixed(3)),
          sectorCatEbLog: Number(valDec.sectorCatEb.toFixed(3)),
          chainBreadthLog: Number(valDec.chainBreadth.toFixed(3)),
          oddsBaseLog: Number(oddsDec.baseCatTvlLogEffect.toFixed(3)),
          ageHazardLog: Number(oddsDec.ageDecayLogEffect.toFixed(3)),
          growth7dLog: Number(oddsDec.growth7dLogEffect.toFixed(3))
        },
        comparables: pickComparables(ep)
      };
    })
    .sort((a, b) => b.rawImplied - a.rawImplied || b.ep.tvl_usd - a.ep.tvl_usd || a.ep.slug.localeCompare(b.ep.slug));

  let prevImplied = Infinity;
  const rows = scored.map((it, idx) => {
    const impliedValueUsd = Math.max(1, Math.min(it.rawImplied, prevImplied - 1));
    prevImplied = impliedValueUsd;
    const metrics = {
      chains: it.ep.chains,
      category: it.ep.category || 'Uncategorized',
      ageDays: it.ep.ageDays,
      change_7d: it.ep.change_7d,
      tvl_usd: it.ep.tvl_usd,
      if_launched_cap_usd: it.valDec.ifLaunchedCap,
      launch_odds: it.launchOdds,
      implied_value_usd: impliedValueUsd
    };
    const econ = RadarModel.computeFarmEconomics(metrics, defaultCapitalUsd);
    return {
      rank: idx + 1,
      slug: it.ep.slug,
      name: it.ep.name,
      lane: it.lane,
      category: it.ep.category || 'Uncategorized',
      sector: it.ep.sector,
      chains: it.ep.chains,
      tvl_usd: it.ep.tvl_usd,
      change_7d: it.ep.change_7d,
      listed_at: it.ep.listed_at,
      age_days: it.ep.ageDays,
      if_launched_cap_usd: it.valDec.ifLaunchedCap,
      cap_p25_usd: it.valDec.capP25,
      cap_p75_usd: it.valDec.capP75,
      launch_odds: it.launchOdds,
      implied_value_usd: impliedValueUsd,
      factors: it.factors,
      comparables: it.comparables,
      farm_econ: {
        capital_usd: econ.capitalUsd,
        primary_chain: econ.primaryChain,
        chain_tier: econ.chainTier,
        horizon_weeks: econ.horizonWeeks,
        active_hours: econ.activeHours,
        gross_ev_usd: econ.grossEvUsd,
        gas_bridge_usd: econ.gasBridgeUsd,
        slippage_carry_usd: econ.slippageCarryUsd,
        total_cost_usd: econ.totalCostUsd,
        net_ev_usd: econ.netEvUsd,
        net_per_hr_usd: econ.netPerHrUsd,
        verdict: econ.verdict
      },
      farm_steps: RadarModel.buildCostedFarmSteps(it.ep, metrics, defaultCapitalUsd)
    };
  });

  return {
    part,
    cleanMcapPeers,
    rows,
    validation: {
      valuation: {
        peerCount: cleanMcapPeers.length,
        wfTrainCount: valSplits.wfTrain.length,
        wfTestCount: valSplits.wfTest.length,
        wfCutoffDate: valSplits.wfTrain.at(-1)?.listed_at || null,
        acceptedTerms: valAccepted,
        ablationSteps: valAblation,
        finalMetrics: { cv: bestVal.cv, wf: bestVal.wf },
        oofIqrCoveragePct: Number(((covCount / Math.max(1, bestVal.oofResiduals.length)) * 100).toFixed(1)),
        q25Multiplier: Number(Math.exp(q25Offset).toFixed(2)),
        q75Multiplier: Number(Math.exp(q75Offset).toFixed(2)),
        intercept: Number(fittedVal.intercept.toFixed(3)),
        beta: fittedVal.beta.map((b) => Number(b.toFixed(3))),
        linTerms: fittedVal.linTerms
      },
      odds: {
        universeCount: nonWrapperUniverse.length,
        wfTrainCount: oddsSplits.wfTrain.length,
        wfTestCount: oddsSplits.wfTest.length,
        acceptedTerms: oddsAccepted,
        ablationSteps: oddsAblation,
        finalMetrics: { cv: bestOdds.cv, wf: bestOdds.wf },
        calibrationBins,
        beta: fittedOdds.beta.map((b) => Number(b.toFixed(3))),
        linTerms: fittedOdds.linTerms
      }
    }
  };
}
