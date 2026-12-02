(function () {
  'use strict';

  const DATA = window.RADAR_DATA, MODEL = window.RadarModel;
  if (!DATA || !MODEL) return;

  const $ = (id) => document.getElementById(id);
  const state = {
    tab: 'board', capitalUsd: DATA.meta.default_capital_usd || 5000,
    lane: 'all', verdict: 'all', category: 'all', chainTier: 'all', minTvl: 0, search: '',
    sortKey: 'rank', sortDir: 'asc', selectedSlug: null, auditLane: 'all', auditSearch: '', rows: []
  };

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtUsd = (n) => MODEL.fmtUsdShort(n);
  const fmtSigned = (n) => (n >= 0 ? '+' + fmtUsd(n) : '-' + fmtUsd(Math.abs(n)));
  const fmtHr = (n) => (n >= 0 ? '$' + n : '-$' + Math.abs(n)) + '/hr';
  const fmtPct = (n) => (n === null || n === undefined ? 'n/a' : (n >= 0 ? '+' : '') + Number(n).toFixed(1) + '%');
  const verdictCls = (v) => (v === 'HIGH EV' ? 'v-high' : v === 'SELECTIVE' ? 'v-sel' : v === 'WATCH' ? 'v-watch' : 'v-skip');

  function recomputeLiveEconomics() {
    state.rows = DATA.rows.map((r) => {
      const econ = MODEL.computeFarmEconomics(r, state.capitalUsd);
      const steps = MODEL.buildCostedFarmSteps({ chains: r.chains, change_7d: r.change_7d, tvl_usd: r.tvl_usd }, r, state.capitalUsd);
      return Object.assign({}, r, { liveEcon: econ, liveSteps: steps, net_per_hr_usd: econ.netPerHrUsd });
    });
  }

  function verifyIntegrity() {
    const m = DATA.meta, val = DATA.validation.valuation, odds = DATA.validation.odds;
    let monotonic = true;
    for (let i = 1; i < DATA.rows.length; i++) {
      if (DATA.rows[i].implied_value_usd > DATA.rows[i - 1].implied_value_usd || DATA.rows[i].rank !== i + 1) monotonic = false;
    }
    const checks = [
      `${m.total_accounted}/${m.total_protocols} Protocols Audited`,
      `${m.watchlist_covered}/${m.watchlist_total} Watchlist Covered`,
      `${m.ranked_total} Ranked (${m.ranked_watchlist} Watchlist + ${m.ranked_early_radar} Early · 0 Traded / 0 Wrappers)`,
      `Ranks 1..${m.ranked_total} ${monotonic ? 'Strictly Ordered' : 'Check'}`,
      `10F Blind Miss x${val.finalMetrics.cv.missFactor.toFixed(2)} (vs Raw TVL x${val.ablationSteps[0].cv.missFactor.toFixed(2)}) · Walk-Fwd x${val.finalMetrics.wf.missFactor.toFixed(2)}`,
      `Odds Brier ${odds.finalMetrics.cv.brier.toFixed(4)} · Noise Controls Rejected`
    ];
    $('integrityStrip').innerHTML = checks.map((t) => `<span class="icheck"><i class="idot"></i>${esc(t)}</span>`).join('');
    $('metaSubtitle').textContent = `${m.source_label} · Watchlist floor $${(m.floor_usd / 1e6).toFixed(0)}M · Every model term tested held-out twice (10-fold CV + temporal walk-forward)`;
  }

  function renderKpiDeck() {
    const m = DATA.meta, val = DATA.validation.valuation, odds = DATA.validation.odds;
    const counts = { 'HIGH EV': 0, SELECTIVE: 0, WATCH: 0, SKIP: 0 };
    for (const r of state.rows) counts[r.liveEcon.verdict] = (counts[r.liveEcon.verdict] || 0) + 1;

    const tot = m.total_protocols;
    const wR = (m.ranked_total / tot) * 260, wP = (m.token_peers_total / tot) * 260, wS = (m.structural_excluded / tot) * 260;
    const svgUni = `<svg class="kpi-svg" viewBox="0 0 260 20"><rect x="0" y="4" width="${wR.toFixed(1)}" height="10" fill="#1849a9"/><rect x="${wR.toFixed(1)}" y="4" width="${wP.toFixed(1)}" height="10" fill="#0d6e66"/><rect x="${(wR + wP).toFixed(1)}" y="4" width="${wS.toFixed(1)}" height="10" fill="#94a3b8"/><rect x="${(wR + wP + wS).toFixed(1)}" y="4" width="${Math.max(2, 260 - wR - wP - wS).toFixed(1)}" height="10" fill="#d97706"/></svg>`;

    const missSteps = [val.ablationSteps[0].cv.missFactor, val.ablationSteps[1].cv.missFactor, val.ablationSteps[2].cv.missFactor, val.finalMetrics.cv.missFactor];
    const svgVal = `<svg class="kpi-svg" viewBox="0 0 260 22">${missSteps.map((v, i) => {
      const w = Math.round((v / 6.0) * 150), y = i * 5.2 + 1, col = i === 3 ? '#086643' : i === 0 ? '#9e2a2b' : '#64748b';
      return `<rect x="0" y="${y}" width="${w}" height="3.8" fill="${col}" rx="1"/><text x="${w + 5}" y="${y + 3.6}" font-size="6.5" font-family="monospace" fill="#3f4a59">x${v.toFixed(2)}</text>`;
    }).join('')}</svg>`;

    const bins = odds.calibrationBins;
    const pts = bins.map((b, i) => `${16 + i * 56},${(20 - (b.observedPct / 100) * 17).toFixed(1)}`).join(' ');
    const pPred = bins.map((b, i) => `${16 + i * 56},${(20 - (b.predictedPct / 100) * 17).toFixed(1)}`).join(' ');
    const svgOdds = `<svg class="kpi-svg" viewBox="0 0 260 22"><polyline points="${pPred}" fill="none" stroke="#94a3b8" stroke-width="1.3" stroke-dasharray="3,2"/><polyline points="${pts}" fill="none" stroke="#0d6e66" stroke-width="1.8"/>${bins.map((b, i) => `<circle cx="${16 + i * 56}" cy="${(20 - (b.observedPct / 100) * 17).toFixed(1)}" r="2.2" fill="#0d6e66"/>`).join('')}</svg>`;

    const rTot = state.rows.length;
    const vW = [counts['HIGH EV'], counts.SELECTIVE, counts.WATCH, counts.SKIP].map((c) => (c / rTot) * 260);
    const svgVer = `<svg class="kpi-svg" viewBox="0 0 260 20"><rect x="0" y="4" width="${vW[0].toFixed(1)}" height="10" fill="#086643"/><rect x="${vW[0].toFixed(1)}" y="4" width="${vW[1].toFixed(1)}" height="10" fill="#1849a9"/><rect x="${(vW[0] + vW[1]).toFixed(1)}" y="4" width="${vW[2].toFixed(1)}" height="10" fill="#d97706"/><rect x="${(vW[0] + vW[1] + vW[2]).toFixed(1)}" y="4" width="${Math.max(1, vW[3]).toFixed(1)}" height="10" fill="#94a3b8"/></svg>`;

    const card = (l, r, valTxt, note, svg) => `<div class="kpi-card"><div class="kpi-eyebrow"><span>${l}</span><span>${r}</span></div><div class="kpi-val">${valTxt}</div><div class="kpi-note">${note}</div>${svg}</div>`;
    $('kpiDeck').innerHTML =
      card('758-Protocol Ledger', '100% Accounted', `${m.ranked_total} Pre-Token Ranked`, `${m.ranked_watchlist} Watchlist · ${m.ranked_early_radar} Early · ${m.token_peers_total} Peers · ${m.structural_excluded + m.parent_linked_excluded} Excluded`, svgUni) +
      card(`Peer Cap Model (N=${val.peerCount})`, `IQR ${val.oofIqrCoveragePct}%`, `x${val.finalMetrics.cv.missFactor.toFixed(2)} Blind Miss`, `10F CV vs x${val.ablationSteps[0].cv.missFactor.toFixed(2)} raw TVL · Walk-Fwd x${val.finalMetrics.wf.missFactor.toFixed(2)}`, svgVal) +
      card('Cure-Rate Launch Odds', `N=${odds.universeCount}`, `${odds.finalMetrics.cv.brier.toFixed(4)} Brier`, `vs ${odds.ablationSteps[0].cv.brier.toFixed(4)} base · Older-&gt;newer ${odds.finalMetrics.wf.brier.toFixed(4)} · Calibrated`, svgOdds) +
      card('Costed Verdicts', `@$${state.capitalUsd.toLocaleString('en-US')} Cap`, `${counts['HIGH EV']} High EV · ${counts.SELECTIVE} Selective`, `${counts.WATCH} Watch · ${counts.SKIP} Skip (net of gas, slippage &amp; carry)`, svgVer);
  }

  function populateCategories() {
    const cats = new Map();
    for (const r of DATA.rows) cats.set(r.category, (cats.get(r.category) || 0) + 1);
    const sorted = [...cats.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    $('catFilter').innerHTML = `<option value="all">All Categories (${cats.size})</option>` + sorted.map(([c, n]) => `<option value="${esc(c)}">${esc(c)} (${n})</option>`).join('');
  }

  function getFilteredRows() {
    const q = state.search.trim().toLowerCase();
    const out = state.rows.filter((r) => {
      if (state.lane !== 'all' && r.lane !== state.lane) return false;
      if (state.verdict !== 'all' && r.liveEcon.verdict !== state.verdict) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chainTier !== 'all' && r.liveEcon.chainTier !== state.chainTier) return false;
      if (state.minTvl > 0 && r.tvl_usd < state.minTvl) return false;
      return !q || `${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q);
    });
    const dir = state.sortDir === 'asc' ? 1 : -1, k = state.sortKey;
    return out.sort((a, b) => {
      let va = a[k], vb = b[k];
      if (typeof va === 'string') return dir * va.localeCompare(String(vb)) || a.rank - b.rank;
      return dir * ((va ?? -Infinity) - (vb ?? -Infinity)) || a.rank - b.rank;
    });
  }

  const isFilteredActive = () => state.lane !== 'all' || state.verdict !== 'all' || state.category !== 'all' || state.chainTier !== 'all' || state.minTvl > 0 || state.search.trim() !== '';

  function renderBoard() {
    const rows = getFilteredRows(), maxImp = DATA.rows[0]?.implied_value_usd || 1, active = isFilteredActive();
    $('resetBtn').hidden = !active;
    const banner = $('filterBanner');
    if (active) {
      const sumTvl = rows.reduce((s, r) => s + r.tvl_usd, 0);
      const meanHr = rows.length ? Math.round(rows.reduce((s, r) => s + r.liveEcon.netPerHrUsd, 0) / rows.length) : 0;
      const tags = [];
      if (state.lane !== 'all') tags.push(state.lane === 'watchlist' ? 'Queue: Watchlist' : 'Queue: Early (<$50M)');
      if (state.verdict !== 'all') tags.push('Verdict: ' + state.verdict);
      if (state.category !== 'all') tags.push('Category: ' + state.category);
      if (state.chainTier !== 'all') tags.push('Execution: ' + state.chainTier);
      if (state.minTvl > 0) tags.push('TVL >= ' + fmtUsd(state.minTvl));
      if (state.search.trim()) tags.push('Query: "' + state.search.trim() + '"');
      banner.hidden = false;
      banner.innerHTML = `<span>Filtered Cohort: <strong>${rows.length}</strong> of ${state.rows.length} pre-token protocols (${esc(tags.join(' · '))})</span><span class="mono">Cohort TVL ${fmtUsd(sumTvl)} · Avg Net ${fmtHr(meanHr)} @$${state.capitalUsd.toLocaleString('en-US')}</span>`;
    } else banner.hidden = true;

    $('boardBody').innerHTML = !rows.length
      ? `<tr><td colspan="10" style="text-align:center;padding:24px;color:#697586">No pre-token protocols match the active filter combination.</td></tr>`
      : rows.map((r) => {
          const e = r.liveEcon, g7Cls = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
          const barPct = Math.max(4, Math.min(100, Math.round(((Math.log10(Math.max(10000, r.implied_value_usd)) - 5) / (Math.log10(maxImp) - 5)) * 100)));
          const extra = r.chains.length > 1 ? ` +${r.chains.length - 1}` : '';
          return `<tr data-slug="${esc(r.slug)}"${state.selectedSlug === r.slug ? ' class="selected"' : ''}>` +
            `<td class="num">${r.rank}</td>` +
            `<td><span class="p-name">${esc(r.name)}</span><span class="p-sub">${esc(e.primaryChain)}${extra} [${esc(e.chainTier)}]</span></td>` +
            `<td class="col-opt"><span class="badge ${r.lane === 'watchlist' ? 'b-watch' : 'b-early'}">${r.lane === 'watchlist' ? 'WATCHLIST' : 'EARLY'}</span><div class="p-sub" style="margin-top:2px">${esc(r.category)}</div></td>` +
            `<td class="num"><div>${fmtUsd(r.tvl_usd)}</div><div class="p-sub ${g7Cls}">${fmtPct(r.change_7d)}</div></td>` +
            `<td class="num col-opt">${r.age_days === null ? 'Unlisted' : r.age_days + 'd'}<div class="p-sub">${esc(r.listed_at || 'no date')}</div></td>` +
            `<td class="num col-opt"><div>${fmtUsd(r.if_launched_cap_usd)}</div><div class="p-sub">[${fmtUsd(r.cap_p25_usd)}–${fmtUsd(r.cap_p75_usd)}]</div></td>` +
            `<td class="num"><strong>${Math.round(r.launch_odds * 100)}%</strong></td>` +
            `<td class="num"><div class="val-cell"><strong>${fmtUsd(r.implied_value_usd)}</strong><div class="val-bar-bg"><div class="val-bar-fill" style="width:${barPct}%"></div></div></div></td>` +
            `<td class="num"><div class="${e.netEvUsd >= 0 ? 'pos' : 'neg'}">${fmtSigned(e.netEvUsd)}</div><div class="p-sub">${fmtHr(e.netPerHrUsd)} · ${e.activeHours}h</div></td>` +
            `<td><span class="badge ${verdictCls(e.verdict)}">${esc(e.verdict)}</span></td></tr>`;
        }).join('');

    const activeRow = state.selectedSlug ? state.rows.find((x) => x.slug === state.selectedSlug) : null;
    $('workspace').classList.toggle('with-detail', Boolean(activeRow));
    $('detailDrawer').hidden = !activeRow;
    if (activeRow) renderDetailDrawer(activeRow);
  }

  function renderDetailDrawer(r) {
    const e = r.liveEcon, f = r.factors;
    const terms = [
      ['Peer Base Multiple', f.baseMultipleLog], ['Concave TVL Scale', f.tvlConcavityLog],
      ['Sector/Category EB', f.sectorCatEbLog], ['Multi-Chain Footprint', f.chainBreadthLog],
      ['Category/TVL Odds', f.oddsBaseLog], ['No-Token Age Decay', f.ageHazardLog], ['7d Flow Momentum', f.growth7dLog]
    ];
    const svgBars = `<svg viewBox="0 0 490 112" class="svg-box" style="height:112px"><line x1="275" y1="6" x2="275" y2="106" stroke="#94a3b8" stroke-width="1"/>` +
      terms.map(([lbl, v], i) => {
        const y = 7 + i * 14.2, w = Math.min(145, Math.max(2, Math.abs(v) * 56)), x = v >= 0 ? 275 : 275 - w;
        const txt = `${v >= 0 ? '+' : ''}${v.toFixed(2)} (${Math.exp(v).toFixed(2)}x)`;
        return `<text x="8" y="${y + 8.5}" font-size="9.5" fill="#3f4a59">${esc(lbl)}</text><rect x="${x.toFixed(1)}" y="${y + 1}" width="${w.toFixed(1)}" height="8.5" fill="${v >= 0 ? '#086643' : '#9e2a2b'}" rx="1.5"/><text x="482" y="${y + 8.5}" font-size="9" fill="#121820" font-family="monospace" text-anchor="end">${txt}</text>`;
      }).join('') + `</svg>`;

    const maxB = Math.max(10, e.grossEvUsd, e.totalCostUsd, Math.abs(e.netEvUsd));
    const wG = Math.round((e.grossEvUsd / maxB) * 175), wC = Math.round((e.totalCostUsd / maxB) * 175), wN = Math.round((Math.abs(e.netEvUsd) / maxB) * 175);
    const netCol = e.netEvUsd >= 0 ? '#086643' : '#9e2a2b';
    const svgWf = `<svg viewBox="0 0 490 48" class="svg-box" style="height:48px;margin-bottom:5px">` +
      `<text x="8" y="14" font-size="9.5" fill="#3f4a59">Gross Airdrop EV</text><rect x="112" y="6" width="${wG}" height="9" fill="#1849a9" rx="1.5"/><text x="${117 + wG}" y="14" font-size="9.5" font-family="monospace" fill="#121820">$${e.grossEvUsd}</text>` +
      `<text x="8" y="28" font-size="9.5" fill="#3f4a59">Gas + Carry Drag</text><rect x="112" y="20" width="${wC}" height="9" fill="#9e2a2b" rx="1.5"/><text x="${117 + wC}" y="28" font-size="9.5" font-family="monospace" fill="#9e2a2b">-$${e.totalCostUsd.toFixed(2)} ($${e.gasBridgeUsd.toFixed(2)} gas + $${e.slippageCarryUsd.toFixed(2)} carry)</text>` +
      `<text x="8" y="42" font-size="9.5" font-weight="bold" fill="#121820">Net Farm EV</text><rect x="112" y="34" width="${wN}" height="9" fill="${netCol}" rx="1.5"/><text x="${117 + wN}" y="42" font-size="9.5" font-weight="bold" font-family="monospace" fill="${netCol}">${fmtSigned(e.netEvUsd)} (${fmtHr(e.netPerHrUsd)} · ${e.horizonWeeks}w / ${e.activeHours}h)</text></svg>`;

    const stat = (lbl, v1, v2, cls) => `<div class="d-stat"><div><span>${lbl}</span> <strong>${v1}</strong></div><span${cls ? ' class="' + cls + '"' : ''}>${v2}</span></div>`;
    $('detailDrawer').innerHTML =
      `<div class="d-head"><div><span class="badge ${r.lane === 'watchlist' ? 'b-watch' : 'b-early'}">#${r.rank} · ${r.lane === 'watchlist' ? 'WATCHLIST' : 'EARLY RADAR'}</span> <span class="badge ${verdictCls(e.verdict)}">${esc(e.verdict)}</span><h2 class="d-title">${esc(r.name)}</h2> <span class="p-sub">${esc(r.category)} · ${esc(r.chains.slice(0, 4).join(', '))}${r.chains.length > 4 ? ' +' + (r.chains.length - 4) : ''}</span></div><button type="button" class="close-btn" id="closeDrawerBtn">Close ✕</button></div>` +
      `<div class="d-disclaimer">DefiLlama snapshot records no token (<code>gecko_id</code>, <code>symbol</code> &amp; <code>mcap_usd</code> null). Implied value = peer-calibrated cap if launched today &times; conditional launch odds.</div>` +
      `<div class="d-grid">` +
      stat('TVL', fmtUsd(r.tvl_usd), fmtPct(r.change_7d), (r.change_7d ?? 0) >= 0 ? 'pos' : 'neg') +
      stat('Peer Cap', fmtUsd(r.if_launched_cap_usd), `${fmtUsd(r.cap_p25_usd)}–${fmtUsd(r.cap_p75_usd)}`) +
      stat('Odds', Math.round(r.launch_odds * 100) + '%', r.age_days === null ? 'Unlisted' : r.age_days + 'd no-token') +
      stat('Implied', fmtUsd(r.implied_value_usd), fmtHr(e.netPerHrUsd)) + `</div>` +
      `<div class="d-mid"><div><div class="sec-title"><span>Log-Value Attribution</span><span>ln(&Delta;) &amp; Mult</span></div>${svgBars}</div>` +
      `<div><div class="sec-title"><span>Snapshot Comparable Peers</span><span>MCap/TVL</span></div>` +
      `<table class="peer-mini"><thead><tr><th>Peer</th><th class="num">TVL</th><th class="num">MCap</th><th class="num">Mult</th></tr></thead><tbody>` +
      r.comparables.map((c) => `<tr><td><strong>${esc(c.name)}</strong> <span class="p-sub">${esc(c.symbol)}</span></td><td class="num mono">${fmtUsd(c.tvl_usd)}</td><td class="num mono">${fmtUsd(c.mcap_usd)}</td><td class="num mono">${c.multiple.toFixed(2)}x</td></tr>`).join('') +
      `</tbody></table>${svgWf}</div></div>` +
      `<div class="sec-title"><span>8-Step Costed Farm Plan (@$${state.capitalUsd.toLocaleString('en-US')} on ${esc(e.primaryChain)} · ${e.totalTxCount} txs · ${e.horizonWeeks} wks · ${e.activeHours}h active)</span><span>Net ${fmtSigned(e.netEvUsd)} (${fmtHr(e.netPerHrUsd)})</span></div>` +
      `<ul class="steps-list">${r.liveSteps.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`;

    $('closeDrawerBtn').onclick = () => { state.selectedSlug = null; renderBoard(); };
  }

  const statusSpan = (st) => `<span class="${st.startsWith('KEPT') || st === 'BASELINE' ? 'st-kept' : st.startsWith('REJECTED') ? 'st-rej' : 'st-drop'}">${esc(st)}</span>`;

  function renderAuditView() {
    const val = DATA.validation.valuation, odds = DATA.validation.odds, m = DATA.meta, bins = odds.calibrationBins;
    const calSvg = `<svg viewBox="0 0 420 106" class="svg-box" style="height:106px;margin-top:7px"><text x="10" y="14" font-size="8.8" fill="#697586">5-Bin Out-of-Fold Calibration (Dashed = Ideal 45° Diagonal)</text><line x1="45" y1="94" x2="385" y2="20" stroke="#94a3b8" stroke-width="1" stroke-dasharray="4,3"/><polyline fill="none" stroke="#0d6e66" stroke-width="2" points="${bins.map((b) => `${(45 + (b.predictedPct / 100) * 340).toFixed(1)},${(94 - (b.observedPct / 100) * 74).toFixed(1)}`).join(' ')}"/>` +
      bins.map((b, idx) => {
        const cx = (45 + (b.predictedPct / 100) * 340).toFixed(1), cy = (94 - (b.observedPct / 100) * 74).toFixed(1);
        const ty = idx % 2 === 1 ? Number(cy) + 11 : Number(cy) - 5;
        return `<circle cx="${cx}" cy="${cy}" r="3.2" fill="#0d6e66"/><text x="${cx}" y="${ty}" font-size="8.2" font-family="monospace" text-anchor="middle" fill="#121820">${b.predictedPct}%-&gt;${b.observedPct}%</text>`;
      }).join('') + `</svg>`;

    const q = state.auditSearch.trim().toLowerCase();
    const ledger = DATA.excludedLedger.filter((x) => (state.auditLane === 'all' || x.lane === state.auditLane) && (!q || `${x.name} ${x.slug} ${x.category} ${x.detail}`.toLowerCase().includes(q)));

    $('auditView').innerHTML =
      `<div class="audit-grid"><div class="audit-card"><h2>1. Peer Valuation — Double Held-Out Ablation (N=${val.peerCount} Clean MCap Peers)</h2>` +
      `<p class="audit-sub">Huber-Ridge + Two-Level Sector/Category Empirical Bayes on <code>log(mcap_usd / tvl_usd)</code>. Terms are kept only when improving both 10-fold CV and temporal walk-forward (&lt;= ${esc(val.wfCutoffDate)}, N=${val.wfTrainCount} -&gt; newer N=${val.wfTestCount}).</p>` +
      `<table class="ab-table"><thead><tr><th>Candidate Term</th><th class="num">10F Miss</th><th class="num">10F MAE</th><th class="num">WF Miss</th><th class="num">WF MAE</th><th>Gate Decision</th></tr></thead><tbody>` +
      val.ablationSteps.map((s) => `<tr><td>${esc(s.label)}</td><td class="num">x${s.cv.missFactor.toFixed(2)}</td><td class="num">${s.cv.mae.toFixed(3)}</td><td class="num">x${s.wf.missFactor.toFixed(2)}</td><td class="num">${s.wf.mae.toFixed(3)}</td><td>${statusSpan(s.status)}</td></tr>`).join('') +
      `</tbody></table><div class="p-sub" style="margin-top:7px">Kept weights: intercept=${val.intercept}, ${val.linTerms.map((t, i) => `${t}=${val.beta[i]}`).join(', ')} · OOF P25/P75 band: ${val.q25Multiplier}x–${val.q75Multiplier}x (coverage ${val.oofIqrCoveragePct}%).</div></div>` +
      `<div class="audit-card"><h2>2. Token-Odds &amp; Cure-Rate Survival Model (N=${odds.universeCount} Non-Wrapper Peers)</h2>` +
      `<p class="audit-sub">L2 Logistic + Category EB incidence tested on 10-fold CV and older-&gt;newer cohorts (${odds.wfTrainCount} -&gt; ${odds.wfTestCount}). Posterior odds given no token at age <em>t</em> follow <code>(P_mature - P_t) / (1 - P_t)</code>.</p>` +
      `<table class="ab-table"><thead><tr><th>Candidate Term</th><th class="num">10F Brier</th><th class="num">10F LogLoss</th><th class="num">WF Brier</th><th>Gate Decision</th></tr></thead><tbody>` +
      odds.ablationSteps.map((s) => `<tr><td>${esc(s.label)}</td><td class="num">${s.cv.brier.toFixed(4)}</td><td class="num">${s.cv.logLoss.toFixed(4)}</td><td class="num">${s.wf.brier.toFixed(4)}</td><td>${statusSpan(s.status)}</td></tr>`).join('') +
      `</tbody></table>${calSvg}</div></div>` +
      `<div class="audit-card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px"><div><h2>3. Complete 758-Protocol Universe Accounting Ledger</h2>` +
      `<p class="audit-sub" style="margin:0">Every protocol in <code>snapshot.json</code> accounted for: <strong>${m.ranked_total}</strong> Ranked (${m.ranked_watchlist} Watchlist + ${m.ranked_early_radar} Early) + <strong>${DATA.excludedLedger.length}</strong> Set-Aside = <strong>${m.total_accounted}/${m.total_protocols}</strong>.</p></div>` +
      `<div class="pill-group" id="auditLanePills">` +
      [['all', `All Set-Aside (${DATA.excludedLedger.length})`], ['token_peer', `Token Peers (${m.token_peers_total})`], ['structural_wrapper', `Wrappers/Bridges/CEX (${m.structural_excluded})`], ['parent_linked', `Parent Sub-Deployments (${m.parent_linked_excluded})`]]
        .map(([k, lbl]) => `<button type="button" class="pill ${state.auditLane === k ? 'active' : ''}" data-alane="${k}">${lbl}</button>`).join('') +
      `<input type="search" id="auditSearchInput" value="${esc(state.auditSearch)}" placeholder="Filter 583 non-ranked…" style="padding:3px 7px;border:1px solid #dcd7cc;border-radius:4px"></div></div>` +
      `<table class="ab-table"><thead><tr><th>Protocol</th><th>Slug</th><th>Set-Aside Lane</th><th>Category</th><th class="num">Snapshot TVL</th><th>Audit Classification Basis</th></tr></thead><tbody>` +
      ledger.slice(0, 22).map((x) => `<tr><td><strong>${esc(x.name)}</strong></td><td class="mono">${esc(x.slug)}</td><td class="mono">${esc(x.lane)}</td><td>${esc(x.category)}</td><td class="num">${fmtUsd(x.tvl_usd)}</td><td>${esc(x.detail)}</td></tr>`).join('') +
      `</tbody></table><div class="p-sub" style="margin-top:6px">Showing top ${Math.min(22, ledger.length)} of ${ledger.length} matching set-aside protocols sorted by TVL descending.</div></div>`;

    document.querySelectorAll('#auditLanePills .pill').forEach((btn) => { btn.onclick = () => { state.auditLane = btn.dataset.alane; renderAuditView(); }; });
    $('auditSearchInput').oninput = (ev) => { state.auditSearch = ev.target.value; renderAuditView(); };
  }

  function syncToolbarUi() {
    document.querySelectorAll('.cap-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.cap) === state.capitalUsd));
    $('tabBoard').classList.toggle('active', state.tab === 'board');
    $('tabAudit').classList.toggle('active', state.tab === 'audit');
    $('boardView').hidden = state.tab !== 'board';
    $('auditView').hidden = state.tab !== 'audit';
    document.querySelectorAll('#lanePills .pill').forEach((b) => b.classList.toggle('active', b.dataset.lane === state.lane));
    document.querySelectorAll('#verdictPills .pill').forEach((b) => b.classList.toggle('active', b.dataset.verdict === state.verdict));
    $('catFilter').value = state.category;
    $('chainFilter').value = state.chainTier;
    $('tvlFilter').value = String(state.minTvl);
    $('searchInput').value = state.search;
    document.querySelectorAll('.radar-table th[data-sort]').forEach((th) => {
      th.classList.remove('sorted-asc', 'sorted-desc');
      if (th.dataset.sort === state.sortKey) th.classList.add(state.sortDir === 'asc' ? 'sorted-asc' : 'sorted-desc');
    });
  }

  function applyHashPreset() {
    const h = (window.location.hash || '').replace(/^#/, '');
    state.tab = 'board'; state.lane = 'all'; state.verdict = 'all'; state.category = 'all';
    state.chainTier = 'all'; state.minTvl = 0; state.search = ''; state.sortKey = 'rank'; state.sortDir = 'asc'; state.selectedSlug = null;
    if (!h || h === 'board') return;
    if (h === 'audit') { state.tab = 'audit'; return; }
    if (h.startsWith('detail=')) { state.selectedSlug = decodeURIComponent(h.slice(7)); return; }
    if (h === 'filtered') {
      state.verdict = 'HIGH EV';
      state.sortKey = 'net_per_hr_usd'; state.sortDir = 'desc';
    }
  }

  function wireEvents() {
    document.querySelectorAll('.cap-btn').forEach((btn) => {
      btn.onclick = () => { state.capitalUsd = Number(btn.dataset.cap); recomputeLiveEconomics(); syncToolbarUi(); renderKpiDeck(); if (state.tab === 'board') renderBoard(); };
    });
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.onclick = () => { state.tab = btn.dataset.tab; syncToolbarUi(); if (state.tab === 'audit') renderAuditView(); else renderBoard(); };
    });
    document.querySelectorAll('#lanePills .pill').forEach((btn) => { btn.onclick = () => { state.lane = btn.dataset.lane; syncToolbarUi(); renderBoard(); }; });
    document.querySelectorAll('#verdictPills .pill').forEach((btn) => { btn.onclick = () => { state.verdict = btn.dataset.verdict; syncToolbarUi(); renderBoard(); }; });
    $('catFilter').onchange = (e) => { state.category = e.target.value; renderBoard(); };
    $('chainFilter').onchange = (e) => { state.chainTier = e.target.value; renderBoard(); };
    $('tvlFilter').onchange = (e) => { state.minTvl = Number(e.target.value); renderBoard(); };
    $('searchInput').oninput = (e) => { state.search = e.target.value; renderBoard(); };
    $('resetBtn').onclick = () => {
      state.lane = 'all'; state.verdict = 'all'; state.category = 'all'; state.chainTier = 'all';
      state.minTvl = 0; state.search = ''; state.sortKey = 'rank'; state.sortDir = 'asc';
      syncToolbarUi(); renderBoard();
    };
    document.querySelectorAll('.radar-table th[data-sort]').forEach((th) => {
      th.onclick = () => {
        const k = th.dataset.sort;
        if (state.sortKey === k) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        else { state.sortKey = k; state.sortDir = k === 'rank' || k === 'name' || k === 'category' ? 'asc' : 'desc'; }
        syncToolbarUi(); renderBoard();
      };
    });
    $('boardBody').onclick = (e) => {
      const tr = e.target.closest('tr[data-slug]');
      if (!tr) return;
      state.selectedSlug = state.selectedSlug === tr.dataset.slug ? null : tr.dataset.slug;
      renderBoard();
    };
    window.addEventListener('hashchange', () => { applyHashPreset(); syncToolbarUi(); if (state.tab === 'audit') renderAuditView(); else renderBoard(); });
  }

  populateCategories();
  recomputeLiveEconomics();
  applyHashPreset();
  verifyIntegrity();
  renderKpiDeck();
  syncToolbarUi();
  wireEvents();
  if (state.tab === 'audit') renderAuditView();
  else renderBoard();
})();
