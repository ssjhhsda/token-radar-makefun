(function () {
 'use strict';
 const DATA = window.RADAR_DATA, M = window.RadarModel;
 if (!DATA || !M) return;

 const $ = (id) => document.getElementById(id), qsa = (s) => document.querySelectorAll(s);
 const S = { tab: 'board', cap: DATA.meta.default_capital_usd || 5000, lane: 'all', verdict: 'all', cat: 'all', chain: 'all', minTvl: 0, q: '', sort: 'rank', dir: 'asc', slug: null, aLane: 'all', aQ: '', rows: [], parity: 0 };

 const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
 const usd = (n) => M.fmtUsdShort(n), sgn = (n) => (n >= 0 ? '+' + usd(n) : '-' + usd(Math.abs(n)));
 const hr = (n) => (n >= 0 ? '$' + n : '-$' + Math.abs(n)) + '/hr';
 const pct = (n) => (n == null ? 'n/a' : (n >= 0 ? '+' : '') + Number(n).toFixed(1) + '%');
 const vCls = (v) => (v === 'HIGH EV' ? 'v-high' : v === 'SELECTIVE' ? 'v-sel' : v === 'WATCH' ? 'v-watch' : 'v-skip');
 const rect = (x, y, w, h, f, r) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${f}"${r ? ` rx="${r}"` : ''}/>`;
 const tbl = (cls, hd, bd) => `<table class="${cls}"><thead><tr>${hd}</tr></thead><tbody>${bd}</tbody></table>`;

 function recomputeRowInBrowser(r) {
  const v = M.computeImpliedValuation(r, DATA.fittedModels.valuation), o = M.computeConditionalLaunchOdds(r, DATA.fittedModels.odds);
  return Math.max(1, Math.max(1000, Math.round(v.ifLaunchedCap * Number(o.launchOdds.toFixed(4)))) - (r.tie_deduction_usd || 0));
 }

 function refreshRows() {
  let ok = 0;
  S.rows = DATA.rows.map((r) => {
   const bImp = recomputeRowInBrowser(r);
   if (bImp === r.implied_value_usd) ok++;
   const liveEcon = M.computeFarmEconomics(r, S.cap);
   const liveSteps = M.buildCostedFarmSteps({ chains: r.chains, change_7d: r.change_7d, tvl_usd: r.tvl_usd }, r, S.cap);
   return Object.assign({}, r, { browserImplied: bImp, liveEcon, liveSteps, net_per_hr_usd: liveEcon.netPerHrUsd });
  });
  S.parity = ok;
 }

 function verifyIntegrity() {
  const m = DATA.meta, val = DATA.validation.valuation, odds = DATA.validation.odds;
  const mono = DATA.rows.every((r, i) => i === 0 || (r.implied_value_usd <= DATA.rows[i - 1].implied_value_usd && r.rank === i + 1));
  const items = [
   `${m.total_accounted}/${m.total_protocols} Audited (${m.ranked_total} Ranked · ${m.token_peers_total} Live · ${m.structural_excluded + m.parent_linked_excluded} Wrappers/Pools)`,
   `${m.watchlist_covered}/${m.watchlist_total} Watchlist Floor`,
   `${S.parity}/${m.ranked_total} Code==Data Exact (${mono ? 'Strictly Ordered' : 'Check'})`,
   `10F Miss x${val.finalMetrics.cv.missFactor.toFixed(2)} (vs Starter x${val.ablationSteps[0].cv.missFactor.toFixed(2)}) · Walk-Fwd x${val.finalMetrics.wf.missFactor.toFixed(2)}`,
   `Cure-Rate Brier ${odds.finalMetrics.cv.brier.toFixed(4)} · Noise Rejected`
  ];
  $('integrityStrip').innerHTML = items.map((t) => `<span class="icheck"><i class="idot"></i>${esc(t)}</span>`).join('');
  $('metaSubtitle').textContent = `${m.source_label} · Floor $${(m.floor_usd / 1e6).toFixed(0)}M · Every term blind-tested twice (10F CV + walk-forward)`;
 }

 function renderKpiDeck() {
  const m = DATA.meta, val = DATA.validation.valuation, odds = DATA.validation.odds, cnt = { 'HIGH EV': 0, SELECTIVE: 0, WATCH: 0, SKIP: 0 };
  S.rows.forEach((r) => { cnt[r.liveEcon.verdict] = (cnt[r.liveEcon.verdict] || 0) + 1; });
  const stack = (vs, cs) => {
   const tot = vs.reduce((a, b) => a + b, 0) || 1;
   let x = 0;
   return `<svg class="kpi-svg" viewBox="0 0 260 22">` + vs.map((v, i) => { const w = i === vs.length - 1 ? Math.max(1.5, 260 - x) : (v / tot) * 260, o = rect(x.toFixed(1), 5, w.toFixed(1), 11, cs[i]); x += w; return o; }).join('') + `</svg>`;
  };
  const miss = [val.ablationSteps[0].cv.missFactor, val.ablationSteps[1].cv.missFactor, val.ablationSteps[2].cv.missFactor, val.finalMetrics.cv.missFactor];
  const svgVal = `<svg class="kpi-svg" viewBox="0 0 260 28">` + miss.map((v, i) => {
   const w = Math.round((v / 5.2) * 155), y = i * 6.5 + 1.5;
   return rect(0, y, w, 4.4, i === 3 ? '#086643' : i === 0 ? '#9e2a2b' : '#64748b', 1) + `<text x="${w + 5}" y="${y + 4.2}" font-size="6.8" class="mono" fill="#3d4856">x${v.toFixed(2)}</text>`;
  }).join('') + `</svg>`;
  const bins = odds.calibrationBins, pt = (k) => bins.map((b, i) => `${16 + i * 56},${(21 - (b[k] / 100) * 18).toFixed(1)}`).join(' ');
  const svgOdds = `<svg class="kpi-svg" viewBox="0 0 260 24"><polyline points="${pt('predictedPct')}" fill="none" stroke="#94a3b8" stroke-width="1.3" stroke-dasharray="3,2"/><polyline points="${pt('observedPct')}" fill="none" stroke="#0d6e66" stroke-width="1.8"/>` + bins.map((b, i) => `<circle cx="${16 + i * 56}" cy="${(21 - (b.observedPct / 100) * 18).toFixed(1)}" r="2.2" fill="#0d6e66"/>`).join('') + `</svg>`;
  const card = (l, r, v, note, svg) => `<div class="kpi-card"><div class="kpi-eyebrow"><span>${l}</span><span>${r}</span></div><div class="kpi-val">${v}</div><div class="kpi-note">${note}</div>${svg}</div>`;

  $('kpiDeck').innerHTML =
   card('758-Protocol Ledger', '100% Accounted', `${m.ranked_total} Pre-Token Ranked`, `${m.ranked_watchlist} Watchlist · ${m.ranked_early_radar} Early · ${m.token_peers_total} Peers · ${m.structural_excluded + m.parent_linked_excluded} Excluded`, stack([m.ranked_total, m.token_peers_total, m.structural_excluded, m.parent_linked_excluded], ['#1849a9', '#0d6e66', '#94a3b8', '#d97706'])) +
   card(`Peer Cap Model (N=${val.peerCount})`, `IQR ${val.oofIqrCoveragePct}%`, `x${val.finalMetrics.cv.missFactor.toFixed(2)} Blind Miss`, `10F CV vs Starter x${val.ablationSteps[0].cv.missFactor.toFixed(2)} · Walk-Fwd x${val.finalMetrics.wf.missFactor.toFixed(2)}`, svgVal) +
   card('Cure-Rate Survival Odds', `N=${odds.universeCount}`, `${odds.finalMetrics.cv.brier.toFixed(4)} Brier`, `vs ${odds.ablationSteps[0].cv.brier.toFixed(4)} base · Walk-Fwd ${odds.finalMetrics.wf.brier.toFixed(4)} · Falls w/ Age`, svgOdds) +
   card('Costed Verdicts', `@$${S.cap.toLocaleString('en-US')} Cap`, `${cnt['HIGH EV']} High EV · ${cnt.SELECTIVE} Selective`, `${cnt.WATCH} Watch · ${cnt.SKIP} Skip (net of gas, bridge &amp; carry)`, stack([cnt['HIGH EV'], cnt.SELECTIVE, cnt.WATCH, cnt.SKIP], ['#086643', '#1849a9', '#d97706', '#94a3b8']));
 }

 function getFilteredRows() {
  const q = S.q.trim().toLowerCase(), dir = S.dir === 'asc' ? 1 : -1;
  return S.rows.filter((r) => (S.lane === 'all' || r.lane === S.lane) && (S.verdict === 'all' || r.liveEcon.verdict === S.verdict) && (S.cat === 'all' || r.category === S.cat) && (S.chain === 'all' || r.liveEcon.chainTier === S.chain) && r.tvl_usd >= S.minTvl && (!q || `${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q)))
   .sort((a, b) => { const va = a[S.sort], vb = b[S.sort]; return typeof va === 'string' ? (dir * va.localeCompare(String(vb)) || a.rank - b.rank) : (dir * ((va ?? -Infinity) - (vb ?? -Infinity)) || a.rank - b.rank); });
 }

 function renderBoard() {
  const rows = getFilteredRows(), maxImp = DATA.rows[0]?.implied_value_usd || 1;
  const active = S.lane !== 'all' || S.verdict !== 'all' || S.cat !== 'all' || S.chain !== 'all' || S.minTvl > 0 || S.q.trim() !== '';
  $('resetBtn').hidden = !active;
  const ban = $('filterBanner');
  if (active) {
   const sumTvl = rows.reduce((s, r) => s + r.tvl_usd, 0), meanHr = rows.length ? Math.round(rows.reduce((s, r) => s + r.liveEcon.netPerHrUsd, 0) / rows.length) : 0;
   const tags = [S.lane !== 'all' && (S.lane === 'watchlist' ? 'Queue: Watchlist' : 'Queue: Early (<$50M)'), S.verdict !== 'all' && ('Verdict: ' + S.verdict), S.cat !== 'all' && ('Category: ' + S.cat), S.chain !== 'all' && ('Chain: ' + S.chain), S.minTvl > 0 && ('TVL >= ' + usd(S.minTvl)), S.q.trim() && ('Query: "' + S.q.trim() + '"')].filter(Boolean);
   ban.hidden = false;
   ban.innerHTML = `<span>Filtered Cohort: <strong>${rows.length}</strong> of ${S.rows.length} pre-token protocols (${esc(tags.join(' · '))})</span><span class="mono">Cohort TVL ${usd(sumTvl)} · Avg Net ${hr(meanHr)} @$${S.cap.toLocaleString('en-US')}</span>`;
  } else ban.hidden = true;

  $('boardBody').innerHTML = !rows.length
   ? `<tr><td colspan="10" style="text-align:center;padding:22px;color:#667282">No pre-token protocols match the active filter.</td></tr>`
   : rows.map((r) => {
    const e = r.liveEcon, gCls = r.change_7d == null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
    const barW = Math.max(4, Math.min(100, Math.round(((Math.log10(Math.max(10000, r.implied_value_usd)) - 5) / (Math.log10(maxImp) - 5)) * 100)));
    return `<tr data-slug="${esc(r.slug)}"${S.slug === r.slug ? ' class="selected"' : ''}><td class="num">${r.rank}</td><td><span class="p-name">${esc(r.name)}</span><span class="p-sub">${esc(e.primaryChain)}${r.chains.length > 1 ? ' +' + (r.chains.length - 1) : ''} [${esc(e.chainTier)}]</span></td><td class="col-opt"><span class="badge ${r.lane === 'watchlist' ? 'b-watch' : 'b-early'}">${r.lane === 'watchlist' ? 'WATCHLIST' : 'EARLY'}</span><div class="p-sub" style="margin-top:2px">${esc(r.category)}</div></td><td class="num"><div>${usd(r.tvl_usd)}</div><div class="p-sub ${gCls}">${pct(r.change_7d)}</div></td><td class="num col-opt">${r.age_days === null ? 'Legacy' : r.age_days + 'd'}<div class="p-sub">${esc(r.listed_at || 'unlisted')}</div></td><td class="num col-opt"><div>${usd(r.if_launched_cap_usd)}</div><div class="p-sub">[${usd(r.cap_p25_usd)}–${usd(r.cap_p75_usd)}]</div></td><td class="num"><strong>${Math.round(r.launch_odds * 100)}%</strong></td><td class="num"><div class="val-cell"><strong>${usd(r.implied_value_usd)}</strong><div class="val-bar-bg"><div class="val-bar-fill" style="width:${barW}%"></div></div></div></td><td class="num"><div class="${e.netEvUsd >= 0 ? 'pos' : 'neg'}">${sgn(e.netEvUsd)}</div><div class="p-sub">${hr(e.netPerHrUsd)}·${e.activeHours}h</div></td><td><span class="badge ${vCls(e.verdict)}">${esc(e.verdict)}</span></td></tr>`;
   }).join('');

  const sel = S.slug ? S.rows.find((x) => x.slug === S.slug) : null;
  $('workspace').classList.toggle('with-detail', Boolean(sel));
  $('detailDrawer').hidden = !sel;
  if (sel) renderDetailDrawer(sel);
 }

 function renderDetailDrawer(r) {
  const e = r.liveEcon, f = r.factors;
  const terms = [['Peer Base Multiple', f.baseMultipleLog], ['Sector/Category EB', f.sectorCatEbLog], ['Concave TVL Scale', f.tvlScaleLog], ['7d Growth Impulse', f.growth7dLog], ['Cat/TVL Propensity', f.propensityLog], ['No-Token Age Survival', f.ageSurvivalLog]];
  const svgBars = `<svg viewBox="0 0 490 98" class="svg-box" style="height:98px"><line x1="275" y1="5" x2="275" y2="93" stroke="#94a3b8" stroke-width="1"/>` + terms.map(([lbl, v], i) => {
   const y = 6 + i * 14.6, w = Math.min(145, Math.max(2, Math.abs(v) * 56));
   return `<text x="8" y="${y + 8.5}" font-size="9.5" fill="#3d4856">${esc(lbl)}</text>${rect((v >= 0 ? 275 : 275 - w).toFixed(1), y + 1, w.toFixed(1), 8.5, v >= 0 ? '#086643' : '#9e2a2b', 1.5)}<text x="482" y="${y + 8.5}" font-size="9" fill="#111822" class="mono" text-anchor="end">${v >= 0 ? '+' : ''}${v.toFixed(2)} (${Math.exp(v).toFixed(2)}x)</text>`;
  }).join('') + `</svg>`;

  const maxB = Math.max(10, e.grossEvUsd, e.totalCostUsd, Math.abs(e.netEvUsd)), bw = (v) => Math.round((v / maxB) * 165);
  const wG = bw(e.grossEvUsd), wC = bw(e.totalCostUsd), wN = bw(Math.abs(e.netEvUsd)), nCol = e.netEvUsd >= 0 ? '#086643' : '#9e2a2b';
  const svgWf = `<svg viewBox="0 0 490 46" class="svg-box" style="height:46px;margin-bottom:4px"><text x="8" y="13" font-size="9.2" fill="#3d4856">Gross Airdrop EV</text>${rect(110, 5, wG, 8.5, '#1849a9', 1.5)}<text x="${115 + wG}" y="13" font-size="9.2" class="mono" fill="#111822">$${e.grossEvUsd}</text><text x="8" y="27" font-size="9.2" fill="#3d4856">Gas + Carry Drag</text>${rect(110, 19, wC, 8.5, '#9e2a2b', 1.5)}<text x="${115 + wC}" y="27" font-size="9.2" class="mono" fill="#9e2a2b">-$${e.totalCostUsd.toFixed(2)} ($${e.gasBridgeUsd.toFixed(2)} gas + $${e.slippageCarryUsd.toFixed(2)} carry)</text><text x="8" y="41" font-size="9.2" font-weight="bold" fill="#111822">Net Farm EV</text>${rect(110, 33, wN, 8.5, nCol, 1.5)}<text x="${115 + wN}" y="41" font-size="9.2" font-weight="bold" class="mono" fill="${nCol}">${sgn(e.netEvUsd)} (${hr(e.netPerHrUsd)} · ${e.horizonWeeks}w / ${e.activeHours}h)</text></svg>`;

  const stat = (l, v1, v2, c) => `<div class="d-stat"><div><span>${l}</span> <strong>${v1}</strong></div><span${c ? ` class="${c}"` : ''}>${v2}</span></div>`;
  const stepLi = (s) => { const m = s.match(/^(.*?)\s+Cost:\s+(.*?)\.\s+Time:\s+(.*?)\.$/); return m ? `<li><span>${esc(m[1])}</span><div class="step-meta"><span class="s-cost">Cost: ${esc(m[2])}</span><span class="s-time">Time: ${esc(m[3])}</span></div></li>` : `<li><span>${esc(s)}</span></li>`; };
  const pTxt = r.browserImplied === r.implied_value_usd ? `RadarModel recomputed: $${r.browserImplied.toLocaleString('en-US')} == board.json` : 'Check';

  $('detailDrawer').innerHTML =
   `<div class="d-head"><div><span class="badge ${r.lane === 'watchlist' ? 'b-watch' : 'b-early'}">#${r.rank} · ${r.lane === 'watchlist' ? 'WATCHLIST' : 'EARLY'}</span> <span class="badge ${vCls(e.verdict)}">${esc(e.verdict)}</span><h2 class="d-title">${esc(r.name)}</h2><span class="p-sub">${esc(r.category)} · ${esc(r.chains.slice(0, 4).join(', '))}${r.chains.length > 4 ? ' +' + (r.chains.length - 4) : ''}</span></div><button type="button" class="close-btn" id="closeDrawerBtn">Close ✕</button></div>` +
   `<div class="d-disclaimer"><span>Snapshot records no token (<code>gecko_id</code>, <code>symbol</code> &amp; <code>mcap_usd</code> null).</span><strong class="mono pos">${esc(pTxt)}</strong></div>` +
   `<div class="d-grid">${stat('TVL', usd(r.tvl_usd), pct(r.change_7d), (r.change_7d ?? 0) >= 0 ? 'pos' : 'neg')}${stat('Peer Cap', usd(r.if_launched_cap_usd), `${usd(r.cap_p25_usd)}–${usd(r.cap_p75_usd)}`)}${stat('Odds', Math.round(r.launch_odds * 100) + '%', r.age_days === null ? 'Legacy' : r.age_days + 'd no-token')}${stat('Implied', usd(r.implied_value_usd), hr(e.netPerHrUsd))}</div>` +
   `<div class="d-mid"><div><div class="sec-title"><span>Log-Value Attribution</span><span>ln(&Delta;) &amp; Mult</span></div>${svgBars}</div><div><div class="sec-title"><span>Snapshot Live-Token Peers</span><span>MCap/TVL</span></div>` +
   tbl('peer-mini', '<th>Peer</th><th class="num">TVL</th><th class="num">MCap</th><th class="num">Mult</th>', r.comparables.map((c) => `<tr><td><strong>${esc(c.name)}</strong> <span class="p-sub">${esc(c.symbol)}</span></td><td class="num">${usd(c.tvl_usd)}</td><td class="num">${usd(c.mcap_usd)}</td><td class="num">${c.multiple.toFixed(2)}x</td></tr>`).join('')) +
   `${svgWf}</div></div><div class="sec-title"><span>9-Step Costed Farm Plan (@$${S.cap.toLocaleString('en-US')} on ${esc(e.primaryChain)} · ${e.totalTxCount} txs · ${e.horizonWeeks} wks · ${e.activeHours}h active)</span><span>Net ${sgn(e.netEvUsd)} (${hr(e.netPerHrUsd)})</span></div><ul class="steps-list">${r.liveSteps.map(stepLi).join('')}</ul>`;
  $('closeDrawerBtn').onclick = () => { S.slug = null; renderBoard(); };
 }

 function renderLiveView() {
  const peers = DATA.livePeers || [];
  $('liveView').innerHTML = `<div class="audit-card"><h2>Live-Token Peer Reference Set (N=${peers.length} Non-Custodial Protocols Recording Market Caps)</h2><p class="audit-sub">Protocols whose token already trades in <code>snapshot.json</code> are set aside from the pre-token board and used solely to calibrate peer multiples.</p>` +
   tbl('ab-table', '<th>Protocol</th><th>Symbol</th><th>Category</th><th>Chains</th><th class="num">Snapshot TVL</th><th class="num">7d Flow</th><th class="num">Recorded MCap</th><th class="num">MCap / TVL</th>',
    peers.slice(0, 30).map((p) => `<tr><td><strong>${esc(p.name)}</strong></td><td class="mono">${esc(p.symbol)}</td><td>${esc(p.category)}</td><td class="p-sub">${esc(p.chains.slice(0, 3).join(', '))}</td><td class="num">${usd(p.tvl_usd)}</td><td class="num ${(p.change_7d ?? 0) >= 0 ? 'pos' : 'neg'}">${pct(p.change_7d)}</td><td class="num">${usd(p.mcap_usd)}</td><td class="num">${p.multiple.toFixed(2)}x</td></tr>`).join('')) + `</div>`;
 }

 function renderAuditView() {
  const val = DATA.validation.valuation, odds = DATA.validation.odds, m = DATA.meta, bins = odds.calibrationBins;
  const st = (s) => `<span class="${s.startsWith('KEPT') || s === 'BASELINE' ? 'st-kept' : s.startsWith('REJECTED') ? 'st-rej' : 'st-drop'}">${esc(s)}</span>`;
  const cPt = (k) => bins.map((b, i) => `${52 + i * 82},${(88 - (b[k] / 100) * 66).toFixed(1)}`).join(' ');
  const calSvg = `<svg viewBox="0 0 430 106" class="svg-box" style="height:106px;margin-top:6px"><text x="10" y="13" font-size="8.6" fill="#667282">5-Quintile Out-of-Fold Calibration (Dashed = Predicted · Solid = Observed)</text><polyline fill="none" stroke="#94a3b8" stroke-width="1.4" stroke-dasharray="4,3" points="${cPt('predictedPct')}"/><polyline fill="none" stroke="#0d6e66" stroke-width="2" points="${cPt('observedPct')}"/>` +
   bins.map((b, i) => { const cx = 52 + i * 82, cy = Number((88 - (b.observedPct / 100) * 66).toFixed(1)); return `<circle cx="${cx}" cy="${cy}" r="3.2" fill="#0d6e66"/><text x="${cx}" y="${cy - 6}" font-size="7.8" class="mono" text-anchor="middle" fill="#111822">${b.predictedPct}%-&gt;${b.observedPct}%</text><text x="${cx}" y="101" font-size="7.8" class="mono" text-anchor="middle" fill="#667282">Q${b.bin} (n=${b.n})</text>`; }).join('') + `</svg>`;
  const q = S.aQ.trim().toLowerCase(), ledger = DATA.excludedLedger.filter((x) => (S.aLane === 'all' || x.lane === S.aLane) && (!q || `${x.name} ${x.slug} ${x.category} ${x.detail}`.toLowerCase().includes(q)));

  $('auditView').innerHTML =
   `<div class="audit-grid"><div class="audit-card"><h2>1. Peer Valuation — Double Held-Out Ablation (N=${val.peerCount} Non-Custodial MCap Peers)</h2><p class="audit-sub">Huber-Ridge + Two-Level Sector/Category EB on anchor TVL + 7d growth impulse. Kept only if improving both 10-fold CV and walk-forward (&lt;= ${esc(val.wfCutoffDate)}, ${val.wfTrainCount}-&gt;${val.wfTestCount}).</p>` +
   tbl('ab-table', '<th>Candidate Term</th><th class="num">10F Miss</th><th class="num">10F MAE</th><th class="num">WF Miss</th><th class="num">WF MAE</th><th>Gate Decision</th>', val.ablationSteps.map((s) => `<tr><td>${esc(s.label)}</td><td class="num">x${s.cv.missFactor.toFixed(2)}</td><td class="num">${s.cv.mae.toFixed(3)}</td><td class="num">x${s.wf.missFactor.toFixed(2)}</td><td class="num">${s.wf.mae.toFixed(3)}</td><td>${st(s.status)}</td></tr>`).join('')) +
   `<div class="p-sub" style="margin-top:6px">Fitted weights: intercept=${val.intercept}, ${val.linTerms.map((t, i) => `${t}=${val.beta[i]}`).join(', ')} · OOF P25–P75: ${val.q25Multiplier}x–${val.q75Multiplier}x (IQR coverage ${val.oofIqrCoveragePct}%).</div></div>` +
   `<div class="audit-card"><h2>2. Separable Cure-Rate Survival Model (N=${odds.universeCount} Non-Wrapper Protocols)</h2><p class="audit-sub"><code>P(hasToken) = &pi;(Cat EB, ln TVL) &times; F(ln Age)</code> tested 10-fold and older-&gt;newer (${odds.wfTrainCount}-&gt;${odds.wfTestCount}). Posterior odds given no token at age <em>t</em> follow <code>&pi;(1-F)/(1-&pi;F)</code>.</p>` +
   tbl('ab-table', '<th>Candidate Term</th><th class="num">10F Brier</th><th class="num">10F LogLoss</th><th class="num">WF Brier</th><th>Gate Decision</th>', odds.ablationSteps.map((s) => `<tr><td>${esc(s.label)}</td><td class="num">${s.cv.brier.toFixed(4)}</td><td class="num">${s.cv.logLoss.toFixed(4)}</td><td class="num">${s.wf.brier.toFixed(4)}</td><td>${st(s.status)}</td></tr>`).join('')) + `${calSvg}</div></div>` +
   `<div class="audit-card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px"><div><h2>3. Complete 758-Protocol Universe Accounting Ledger</h2><p class="audit-sub" style="margin:0">Every protocol in <code>snapshot.json</code> accounted for: <strong>${m.ranked_total}</strong> Ranked (${m.ranked_watchlist} Watchlist + ${m.ranked_early_radar} Early) + <strong>${DATA.excludedLedger.length}</strong> Set-Aside = <strong>${m.total_accounted}/${m.total_protocols}</strong>.</p></div><div class="pill-group" id="auditLanePills">` +
   [['all', `All Set-Aside (${DATA.excludedLedger.length})`], ['token_peer', `Token Peers (${m.token_peers_total})`], ['structural_wrapper', `Wrappers/Bridges/CEX (${m.structural_excluded})`], ['parent_linked', `Parent Sub-Pools (${m.parent_linked_excluded})`]].map(([k, l]) => `<button type="button" class="pill ${S.aLane === k ? 'active' : ''}" data-alane="${k}">${l}</button>`).join('') +
   `<input type="search" id="auditSearchInput" value="${esc(S.aQ)}" placeholder="Search 583 set-aside rows…" style="width:190px;padding:3px 7px;border:1px solid #dbd6ca;border-radius:4px"></div></div>` +
   tbl('ab-table', '<th>Protocol</th><th>Slug</th><th>Set-Aside Lane</th><th>Category</th><th class="num">Snapshot TVL</th><th>Audit Classification Basis</th>', ledger.slice(0, 14).map((x) => `<tr><td><strong>${esc(x.name)}</strong></td><td class="mono">${esc(x.slug)}</td><td class="mono">${esc(x.lane)}</td><td>${esc(x.category)}</td><td class="num">${usd(x.tvl_usd)}</td><td>${esc(x.detail)}</td></tr>`).join('')) + `</div>`;

  qsa('#auditLanePills .pill').forEach((b) => { b.onclick = () => { S.aLane = b.dataset.alane; renderAuditView(); }; });
  $('auditSearchInput').oninput = (ev) => { S.aQ = ev.target.value; renderAuditView(); };
 }

 function syncUi() {
  qsa('.cap-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.cap) === S.cap));
  [['board', 'tabBoard'], ['live', 'tabLive'], ['audit', 'tabAudit']].forEach(([t, id]) => { $(id).classList.toggle('active', S.tab === t); $(t + 'View').hidden = S.tab !== t; });
  qsa('#lanePills .pill').forEach((b) => b.classList.toggle('active', b.dataset.lane === S.lane));
  qsa('#verdictPills .pill').forEach((b) => b.classList.toggle('active', b.dataset.verdict === S.verdict));
  $('catFilter').value = S.cat; $('chainFilter').value = S.chain; $('tvlFilter').value = String(S.minTvl); $('searchInput').value = S.q;
  qsa('.radar-table th[data-sort]').forEach((th) => { th.classList.remove('sorted-asc', 'sorted-desc'); if (th.dataset.sort === S.sort) th.classList.add(S.dir === 'asc' ? 'sorted-asc' : 'sorted-desc'); });
 }

 const renderTab = () => (S.tab === 'audit' ? renderAuditView() : S.tab === 'live' ? renderLiveView() : renderBoard());
 function applyHash() {
  const h = (window.location.hash || '').replace(/^#/, '');
  Object.assign(S, { tab: 'board', lane: 'all', verdict: 'all', cat: 'all', chain: 'all', minTvl: 0, q: '', sort: 'rank', dir: 'asc', slug: null });
  if (h === 'audit' || h === 'live') S.tab = h;
  else if (h.startsWith('detail=')) S.slug = decodeURIComponent(h.slice(7));
  else if (h === 'filtered') Object.assign(S, { verdict: 'HIGH EV', minTvl: 20000000, sort: 'net_per_hr_usd', dir: 'desc' });
 }

 const cats = new Map();
 DATA.rows.forEach((r) => cats.set(r.category, (cats.get(r.category) || 0) + 1));
 $('catFilter').innerHTML = `<option value="all">All Categories (${cats.size})</option>` + [...cats.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c, n]) => `<option value="${esc(c)}">${esc(c)} (${n})</option>`).join('');

 qsa('.cap-btn').forEach((b) => { b.onclick = () => { S.cap = Number(b.dataset.cap); refreshRows(); verifyIntegrity(); syncUi(); renderKpiDeck(); renderTab(); }; });
 qsa('.tab-btn').forEach((b) => { b.onclick = () => { S.tab = b.dataset.tab; syncUi(); renderTab(); }; });
 qsa('#lanePills .pill').forEach((b) => { b.onclick = () => { S.lane = b.dataset.lane; syncUi(); renderBoard(); }; });
 qsa('#verdictPills .pill').forEach((b) => { b.onclick = () => { S.verdict = b.dataset.verdict; syncUi(); renderBoard(); }; });
 $('catFilter').onchange = (e) => { S.cat = e.target.value; renderBoard(); };
 $('chainFilter').onchange = (e) => { S.chain = e.target.value; renderBoard(); };
 $('tvlFilter').onchange = (e) => { S.minTvl = Number(e.target.value); renderBoard(); };
 $('searchInput').oninput = (e) => { S.q = e.target.value; renderBoard(); };
 $('resetBtn').onclick = () => { Object.assign(S, { lane: 'all', verdict: 'all', cat: 'all', chain: 'all', minTvl: 0, q: '', sort: 'rank', dir: 'asc' }); syncUi(); renderBoard(); };
 qsa('.radar-table th[data-sort]').forEach((th) => { th.onclick = () => { const k = th.dataset.sort; S.dir = S.sort === k ? (S.dir === 'asc' ? 'desc' : 'asc') : (k === 'rank' || k === 'name' || k === 'category' ? 'asc' : 'desc'); S.sort = k; syncUi(); renderBoard(); }; });
 $('boardBody').onclick = (e) => { const tr = e.target.closest('tr[data-slug]'); if (tr) { S.slug = S.slug === tr.dataset.slug ? null : tr.dataset.slug; renderBoard(); } };
 window.addEventListener('hashchange', () => { applyHash(); syncUi(); renderTab(); });

 refreshRows(); applyHash(); verifyIntegrity(); renderKpiDeck(); syncUi(); renderTab();
})();
