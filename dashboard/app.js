(function () {
 'use strict';
 const M = window.RadarModel;
 const D = window.RADAR_DATA || (window.SNAPSHOT_DATA && M && M.runDoubleHoldoutSuite(window.SNAPSHOT_DATA, 1));
 if (!D || !M) return;

 const $ = (id) => document.getElementById(id), qsa = (s) => document.querySelectorAll(s);
 const m = D.meta, val = D.validation.valuation, odds = D.validation.odds;
 const S = { tab: 'board', scale: m.default_scale_mult || 1, lane: 'all', verdict: 'all', cat: 'all', chain: 'all', flow: 'all', minTvl: 0, q: '', sort: 'rank', dir: 'asc', slug: null, aLane: 'all', aQ: '', rows: [], parity: 0 };

 const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
 const usd = (n) => M.fmtUsdShort(n), sgn = (n) => (n >= 0 ? '+' + usd(n) : '-' + usd(Math.abs(n)));
 const hr = (n) => (n >= 0 ? '$' + n : '-$' + Math.abs(n)) + '/hr';
 const pct = (n) => (n == null ? 'n/a' : (n >= 0 ? '+' : '') + Number(n).toFixed(1) + '%');
 const vCls = (v) => (v === 'HIGH EV' ? 'v-high' : v === 'SELECTIVE' ? 'v-sel' : v === 'WATCH' ? 'v-watch' : 'v-skip');
 const rect = (x, y, w, h, f, r) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${f}"${r ? ` rx="${r}"` : ''}/>`;
 const txt = (x, y, s, sz, f, ex = '') => `<text x="${x}" y="${y}" font-size="${sz}" fill="${f}"${ex}>${s}</text>`;
 const bdg = (c, s) => `<span class="badge ${c}">${s}</span>`;
 const ths = (cs) => cs.map((c) => (c[0] === '#' ? `<th class="num">${c.slice(1)}</th>` : `<th>${c}</th>`)).join('');
 const tr = (cs, ex = '') => `<tr${ex}>` + cs.map((c) => (Array.isArray(c) ? `<td class="${c[0]}">${c[1]}</td>` : `<td>${c}</td>`)).join('') + `</tr>`;
 const tbl = (cls, cs, bd) => `<table class="${cls}"><thead><tr>${ths(cs)}</tr></thead><tbody>${bd}</tbody></table>`;

 function recomputeBrowser(r) {
  const v = M.computeImpliedValuation(r, D.fittedModels.valuation), o = M.computeConditionalLaunchOdds(r, D.fittedModels.odds);
  return Math.max(1, Math.max(1000, Math.round(v.ifLaunchedCap * Number(o.launchOdds.toFixed(4)))) - (r.tie_deduction_usd || 0));
 }

 function refreshRows() {
  let ok = 0;
  S.rows = D.rows.map((r) => {
   const bImp = recomputeBrowser(r), liveEcon = M.computeFarmEconomics(r, S.scale);
   if (bImp === r.implied_value_usd) ok++;
   return Object.assign({}, r, { browserImplied: bImp, liveEcon, liveSteps: liveEcon.steps, net_per_hr_usd: liveEcon.netPerHrUsd });
  });
  S.parity = ok;
 }

 function verifyIntegrity() {
  const mono = D.rows.every((r, i) => i === 0 || (r.implied_value_usd <= D.rows[i - 1].implied_value_usd && r.rank === i + 1));
  const vF = val.finalMetrics, oF = odds.finalMetrics;
  const items = [
   `${m.total_accounted}/${m.total_protocols} Audited (${m.ranked_total} Record No Token · ${m.token_peers_total} Live · ${m.structural_excluded + m.parent_linked_excluded} Wrappers/Pools)`,
   `${m.watchlist_covered}/${m.watchlist_total} Watchlist Floor`,
   `${S.parity}/${m.ranked_total} Code==Data Exact (${mono ? 'Ordered' : 'Check'})`,
   `10F Miss x${vF.cv.missFactor.toFixed(2)} (vs Starter x${val.ablationSteps[0].cv.missFactor.toFixed(2)}) · WF x${vF.wf.missFactor.toFixed(2)}`,
   `Cure-Rate Brier ${oF.cv.brier.toFixed(4)} · Step Sums Exact`
  ];
  $('integrityStrip').innerHTML = items.map((t) => `<span class="icheck"><i class="idot"></i>${esc(t)}</span>`).join('');
  $('metaSubtitle').textContent = `${m.source_label} · Every ranked row records no token in snapshot · Every kept term blind-tested twice (10F CV + walk-forward)`;
  $('pillAll').textContent = `All (${m.ranked_total})`; $('pillWatch').textContent = `Watchlist (${m.ranked_watchlist})`; $('pillEarly').textContent = `Early <$50M (${m.ranked_early_radar})`;
 }

 function renderKpiDeck() {
  const cnt = { 'HIGH EV': 0, SELECTIVE: 0, WATCH: 0, SKIP: 0 }, ab = val.ablationSteps, vF = val.finalMetrics, oF = odds.finalMetrics;
  S.rows.forEach((r) => { cnt[r.liveEcon.verdict] = (cnt[r.liveEcon.verdict] || 0) + 1; });
  const stack = (vs, cs) => {
   const tot = vs.reduce((a, b) => a + b, 0) || 1; let x = 0;
   return `<svg class="kpi-svg" viewBox="0 0 320 25">` + vs.map((v, i) => { const w = i === vs.length - 1 ? Math.max(2, 320 - x) : (v / tot) * 320, o = rect(x.toFixed(1), 6, w.toFixed(1), 13, cs[i]); x += w; return o; }).join('') + `</svg>`;
  };
  const miss = [['Starter', ab[0].cv.missFactor, '#9e2a2b'], ['Cat EB', ab[1].cv.missFactor, '#64748b'], ['+TVL^0.54', ab[2].cv.missFactor, '#475569'], ['+7d Fit', vF.cv.missFactor, '#086643']];
  const svgVal = `<svg class="kpi-svg" viewBox="0 0 320 25">` + miss.map(([lb, v, col], i) => rect(i * 80, 3, Math.round((v / 5.2) * 48), 7, col, 1) + txt(i * 80, 21, `${lb} x${v.toFixed(2)}`, 8.5, '#3d4856', ' class="mono"')).join('') + `</svg>`;
  const bins = odds.calibrationBins, pt = (k) => bins.map((b, i) => `${20 + i * 70},${(22 - (b[k] / 100) * 18).toFixed(1)}`).join(' ');
  const svgOdds = `<svg class="kpi-svg" viewBox="0 0 320 25"><polyline points="${pt('predictedPct')}" fill="none" stroke="#94a3b8" stroke-width="1.3" stroke-dasharray="3,2"/><polyline points="${pt('observedPct')}" fill="none" stroke="#0d6e66" stroke-width="1.9"/>` + bins.map((b, i) => `<circle cx="${20 + i * 70}" cy="${(22 - (b.observedPct / 100) * 18).toFixed(1)}" r="2.5" fill="#0d6e66"/>`).join('') + `</svg>`;
  const card = (l, r, v, note, svg) => `<div class="kpi-card"><div class="kpi-eyebrow"><span>${l}</span><span>${r}</span></div><div class="kpi-val">${v}</div><div class="kpi-note">${note}</div>${svg}</div>`;

  $('kpiDeck').innerHTML =
   card('758-Protocol Ledger', '100% Accounted', `${m.ranked_total} Record No Token`, `${m.ranked_watchlist} Watchlist · ${m.ranked_early_radar} Early · ${m.token_peers_total} Peers · ${m.structural_excluded + m.parent_linked_excluded} Excluded`, stack([m.ranked_total, m.token_peers_total, m.structural_excluded, m.parent_linked_excluded], ['#1849a9', '#0d6e66', '#94a3b8', '#d97706'])) +
   card(`Peer Cap Model (N=${val.peerCount})`, `IQR ${val.oofIqrCoveragePct}%`, `x${vF.cv.missFactor.toFixed(2)} Blind Miss`, `10F CV vs Starter x${ab[0].cv.missFactor.toFixed(2)} · Walk-Fwd x${vF.wf.missFactor.toFixed(2)}`, svgVal) +
   card('Cure-Rate Survival Odds', `N=${odds.universeCount}`, `${oF.cv.brier.toFixed(4)} Brier`, `vs ${odds.ablationSteps[0].cv.brier.toFixed(4)} base · Walk-Fwd ${oF.wf.brier.toFixed(4)} · Falls w/ Age`, svgOdds) +
   card('Plan-Sized Verdicts', `${S.scale}x Portfolio`, `${cnt['HIGH EV']} High EV · ${cnt.SELECTIVE} Selective`, `${cnt.WATCH} Watch · ${cnt.SKIP} Skip ($2.5K–$20K risk-tiered)`, stack([cnt['HIGH EV'], cnt.SELECTIVE, cnt.WATCH, cnt.SKIP], ['#086643', '#1849a9', '#d97706', '#94a3b8']));
 }

 function getFilteredRows() {
  const q = S.q.trim().toLowerCase(), dir = S.dir === 'asc' ? 1 : -1;
  return S.rows.filter((r) => (S.lane === 'all' || r.lane === S.lane) && (S.verdict === 'all' || r.liveEcon.verdict === S.verdict) && (S.cat === 'all' || r.category === S.cat) && (S.chain === 'all' || r.liveEcon.chainTier === S.chain) && (S.flow === 'all' || (r.change_7d !== null && r.change_7d >= (S.flow === 'surge' ? 5 : 0))) && r.tvl_usd >= S.minTvl && (!q || `${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q)))
   .sort((a, b) => { const va = a[S.sort], vb = b[S.sort]; return typeof va === 'string' ? (dir * va.localeCompare(String(vb)) || a.rank - b.rank) : (dir * ((va ?? -Infinity) - (vb ?? -Infinity)) || a.rank - b.rank); });
 }

 function renderBoard() {
  const rows = getFilteredRows(), maxImp = D.rows[0]?.implied_value_usd || 1;
  const active = S.lane !== 'all' || S.verdict !== 'all' || S.cat !== 'all' || S.chain !== 'all' || S.flow !== 'all' || S.minTvl > 0 || S.q.trim() !== '';
  $('resetBtn').hidden = !active;
  const ban = $('filterBanner');
  if (active) {
   const sumT = rows.reduce((s, r) => s + r.tvl_usd, 0), avgH = rows.length ? Math.round(rows.reduce((s, r) => s + r.liveEcon.netPerHrUsd, 0) / rows.length) : 0;
   const tags = [S.lane !== 'all' && ('Queue: ' + S.lane), S.verdict !== 'all' && ('Verdict: ' + S.verdict), S.cat !== 'all' && ('Cat: ' + S.cat), S.chain !== 'all' && ('Chain: ' + S.chain), S.flow !== 'all' && (S.flow === 'surge' ? '7d Flow >= +5%' : '7d Flow >= 0%'), S.minTvl > 0 && ('TVL >= ' + usd(S.minTvl)), S.q.trim() && ('Query: "' + S.q.trim() + '"')].filter(Boolean);
   ban.hidden = false;
   ban.innerHTML = `<span>Filtered Cohort: <strong>${rows.length}</strong> of ${S.rows.length} protocols recording no token (${esc(tags.join(' · '))})</span><span class="mono">Cohort TVL ${usd(sumT)} · Avg Net ${hr(avgH)} (${S.scale}x Plan)</span>`;
  } else ban.hidden = true;

  $('boardBody').innerHTML = !rows.length
   ? `<tr><td colspan="10" style="text-align:center;padding:22px;color:#667282">No protocols match active filter.</td></tr>`
   : rows.map((r) => {
    const e = r.liveEcon, gC = r.change_7d == null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
    const bW = Math.max(4, Math.min(100, Math.round(((Math.log10(Math.max(10000, r.implied_value_usd)) - 5) / (Math.log10(maxImp) - 5)) * 100)));
    return tr([
     ['num', r.rank], `<span class="p-name">${esc(r.name)}</span><span class="p-sub">${esc(e.primaryChain)}${r.chains.length > 1 ? ' +' + (r.chains.length - 1) : ''} [${esc(e.chainTier)}]</span>`,
     ['col-opt', `${bdg(r.lane === 'watchlist' ? 'b-watch' : 'b-early', r.lane === 'watchlist' ? 'WATCHLIST' : 'EARLY')}<div class="p-sub" style="margin-top:2px">${esc(r.category)}</div>`],
     ['num', `<div>${usd(r.tvl_usd)}</div><div class="p-sub ${gC}">${pct(r.change_7d)}</div>`],
     ['num col-opt', `${r.age_days === null ? 'Legacy' : r.age_days + 'd'}<div class="p-sub">${esc(r.listed_at || 'unlisted')}</div>`],
     ['num col-opt', `<div>${usd(r.if_launched_cap_usd)}</div><div class="p-sub">[${usd(r.cap_p25_usd)}–${usd(r.cap_p75_usd)}]</div>`],
     ['num', `<strong>${(r.launch_odds * 100).toFixed(0)}%</strong>`],
     ['num', `<div class="val-cell"><strong>${usd(r.implied_value_usd)}</strong><div class="val-bar-bg"><div class="val-bar-fill" style="width:${bW}%"></div></div></div>`],
     ['num', `<div class="${e.netEvUsd >= 0 ? 'pos' : 'neg'}">${sgn(e.netEvUsd)} <span class="p-sub">@${usd(e.capitalUsd)}</span></div><div class="p-sub">${hr(e.netPerHrUsd)}·${e.activeHours.toFixed(1)}h</div>`],
     bdg(vCls(e.verdict), esc(e.verdict))
    ], ` data-slug="${esc(r.slug)}"${S.slug === r.slug ? ' class="selected"' : ''}`);
   }).join('');

  const sel = S.slug ? S.rows.find((x) => x.slug === S.slug) : null;
  $('workspace').classList.toggle('with-detail', Boolean(sel)); $('detailDrawer').hidden = !sel;
  if (sel) renderDetailDrawer(sel);
 }

 function renderDetailDrawer(r) {
  const e = r.liveEcon, f = r.factors, oP = (r.launch_odds * 100).toFixed(1) + '%', ex = (v) => Math.exp(v).toFixed(2) + 'x';
  const terms = [['Peer Base Multiple', f.baseMultipleLog], ['Sector/Category EB', f.sectorCatEbLog], ['Concave TVL Scale', f.tvlScaleLog], ['7d Growth Impulse', f.growth7dLog], ['Lifetime Propensity \u03c0', f.propensityLog], ['No-Token Age Decay', f.ageSurvivalLog]];
  const svgBars = `<svg viewBox="0 0 385 100" class="svg-box" style="height:100px"><line x1="210" y1="4" x2="210" y2="96" stroke="#94a3b8"/>` + terms.map(([lbl, v], i) => {
   const y = 5 + i * 15.2, w = Math.min(82, Math.max(2, Math.abs(v) * 44));
   return txt(6, y + 9, esc(lbl), 10, '#3d4856') + rect((v >= 0 ? 210 : 210 - w).toFixed(1), y + 1, w.toFixed(1), 9, v >= 0 ? '#086643' : '#9e2a2b', 1.5) + txt(379, y + 9, `${v >= 0 ? '+' : ''}${v.toFixed(2)} (${ex(v)})`, 9.5, '#111822', ' class="mono" text-anchor="end"');
  }).join('') + `</svg>`;

  const maxB = Math.max(10, e.grossEvUsd, e.totalCostUsd, Math.abs(e.netEvUsd)), bw = (v) => Math.round((v / maxB) * 95);
  const wG = bw(e.grossEvUsd), wC = bw(e.totalCostUsd), wN = bw(Math.abs(e.netEvUsd)), nC = e.netEvUsd >= 0 ? '#086643' : '#9e2a2b';
  const svgWf = `<svg viewBox="0 0 365 50" class="svg-box" style="height:50px;margin-bottom:4px">` +
   txt(6, 14, 'Gross EV', 9.6, '#3d4856') + rect(72, 6, wG, 8.5, '#1849a9', 1.5) + txt(77 + wG, 14, '$' + e.grossEvUsd, 9.6, '#111822', ' class="mono"') +
   txt(6, 29, 'Steps 1-8', 9.6, '#3d4856') + rect(72, 21, wC, 8.5, '#9e2a2b', 1.5) + txt(77 + wC, 29, `-$${e.totalCostUsd.toFixed(2)} ($${e.gasBridgeUsd.toFixed(2)} gas + $${e.slippageCarryUsd.toFixed(2)} slip/carry)`, 9.1, '#9e2a2b', ' class="mono"') +
   txt(6, 44, 'Net Farm EV', 9.6, '#111822', ' font-weight="bold"') + rect(72, 36, wN, 8.5, nC, 1.5) + txt(77 + wN, 44, `${sgn(e.netEvUsd)} (${hr(e.netPerHrUsd)} · ${e.horizonWeeks}w / ${e.activeHours.toFixed(1)}h)`, 9.5, nC, ' font-weight="bold" class="mono"') + `</svg>`;

  const stat = (l, v1, v2, c) => `<div class="d-stat"><div><span>${l}</span> <strong>${v1}</strong></div><span${c ? ` class="${c}"` : ''}>${v2}</span></div>`;
  const stepLi = (s) => { const k = s.match(/^(.*?)\s+Cost:\s+(.*?)\.\s+Time:\s+(.*?)\.$/); return k ? `<li><span>${esc(k[1])}</span><div class="step-meta"><span class="s-cost">Cost: ${esc(k[2])}</span><span class="s-time">Time: ${esc(k[3])}</span></div></li>` : `<li><span>${esc(s)}</span></li>`; };
  const eq = `Anchor ${usd(r.anchor_tvl_usd)} \u00d7 ${ex(f.baseMultipleLog)} \u00d7 ${ex(f.sectorCatEbLog)} \u00d7 ${ex(f.tvlScaleLog)} \u00d7 ${ex(f.growth7dLog)} = ${usd(r.if_launched_cap_usd)} \u00d7 ${oP} = ${usd(r.implied_value_usd)}`;

  $('detailDrawer').innerHTML =
   `<div class="d-head"><div>${bdg(r.lane === 'watchlist' ? 'b-watch' : 'b-early', '#' + r.rank + ' · ' + (r.lane === 'watchlist' ? 'WATCHLIST' : 'EARLY'))} ${bdg(vCls(e.verdict), esc(e.verdict))}<h2 class="d-title">${esc(r.name)}</h2><span class="p-sub">${esc(r.category)} · ${esc(r.chains.slice(0, 4).join(', '))}${r.chains.length > 4 ? ' +' + (r.chains.length - 4) : ''}</span></div><button class="close-btn" id="closeDrawerBtn">Close ✕</button></div>` +
   `<div class="d-disclaimer"><span>Records no token (<code>gecko_id</code>, <code>symbol</code>, <code>mcap_usd</code> null) · ${esc(eq)}</span><strong class="mono pos">Code==$${r.browserImplied.toLocaleString('en-US')}</strong></div>` +
   `<div class="d-grid">${stat('TVL', usd(r.tvl_usd), pct(r.change_7d), (r.change_7d ?? 0) >= 0 ? 'pos' : 'neg')}${stat('Peer Cap', usd(r.if_launched_cap_usd), `${usd(r.cap_p25_usd)}–${usd(r.cap_p75_usd)}`)}${stat('Odds', oP, r.age_days === null ? 'Legacy' : r.age_days + 'd no-token')}${stat('Implied', usd(r.implied_value_usd), hr(e.netPerHrUsd))}</div>` +
   `<div class="d-mid"><div><div class="sec-title"><span>Log-Value Attribution</span><span>ln(&Delta;) &amp; Mult</span></div>${svgBars}</div><div><div class="sec-title"><span>Snapshot Live-Token Peers</span><span>MCap/TVL</span></div>` +
   tbl('peer-mini', ['Peer', '#TVL', '#MCap', '#Mult'], r.comparables.map((c) => tr([`<strong>${esc(c.name)}</strong> <span class="p-sub">${esc(c.symbol)}</span>`, ['num', usd(c.tvl_usd)], ['num', usd(c.mcap_usd)], ['num', c.multiple.toFixed(2) + 'x']])).join('')) +
   `${svgWf}</div></div><div class="sec-title"><span>9-Step Plan (@$${e.capitalUsd.toLocaleString('en-US')} on ${esc(e.primaryChain)} · ${e.totalTxCount} txs · ${e.horizonWeeks} wks · ${e.activeMinutes}m = ${e.activeHours.toFixed(1)}h)</span><span>Cost $${e.totalCostUsd.toFixed(2)} · Net ${sgn(e.netEvUsd)} (${hr(e.netPerHrUsd)})</span></div><ul class="steps-list">${r.liveSteps.map(stepLi).join('')}</ul>`;
  $('closeDrawerBtn').onclick = () => { S.slug = null; renderBoard(); };
 }

 function renderLiveView() {
  const peers = D.livePeers || [];
  $('liveView').innerHTML = `<div class="audit-card"><h2>Live-Token Peer Reference Set (N=${peers.length} Non-Custodial MCap Peers)</h2><p class="audit-sub">Protocols recording a live token in <code>snapshot.json</code> are set aside from the board and used solely to calibrate peer multiples.</p>` +
   tbl('ab-table', ['Protocol', 'Symbol', 'Category', 'Chains', '#Snapshot TVL', '#7d Flow', '#Recorded MCap', '#MCap / TVL'],
    peers.slice(0, 30).map((p) => tr([`<strong>${esc(p.name)}</strong>`, ['mono', esc(p.symbol)], esc(p.category), ['p-sub', esc(p.chains.slice(0, 3).join(', '))], ['num', usd(p.tvl_usd)], ['num ' + ((p.change_7d ?? 0) >= 0 ? 'pos' : 'neg'), pct(p.change_7d)], ['num', usd(p.mcap_usd)], ['num', p.multiple.toFixed(2) + 'x']])).join('')) + `</div>`;
 }

 function renderAuditView() {
  const bins = odds.calibrationBins, st = (s) => `<span class="${s[0] === 'K' || s[0] === 'B' ? 'st-kept' : s[0] === 'R' ? 'st-rej' : 'st-drop'}">${esc(s)}</span>`;
  const cPt = (k) => bins.map((b, i) => `${52 + i * 82},${(88 - (b[k] / 100) * 66).toFixed(1)}`).join(' ');
  const calSvg = `<svg viewBox="0 0 430 106" class="svg-box" style="height:106px;margin-top:6px">` + txt(10, 13, '5-Quintile Out-of-Fold Calibration (Dashed = Predicted · Solid = Observed)', 8.6, '#667282') +
   `<polyline fill="none" stroke="#94a3b8" stroke-width="1.4" stroke-dasharray="4,3" points="${cPt('predictedPct')}"/><polyline fill="none" stroke="#0d6e66" stroke-width="2" points="${cPt('observedPct')}"/>` +
   bins.map((b, i) => { const cx = 52 + i * 82, cy = Number((88 - (b.observedPct / 100) * 66).toFixed(1)); return `<circle cx="${cx}" cy="${cy}" r="3.2" fill="#0d6e66"/>` + txt(cx, cy - 6, `${b.predictedPct}%-&gt;${b.observedPct}%`, 7.8, '#111822', ' class="mono" text-anchor="middle"') + txt(cx, 101, `Q${b.bin} (n=${b.n})`, 7.8, '#667282', ' class="mono" text-anchor="middle"'); }).join('') + `</svg>`;
  const q = S.aQ.trim().toLowerCase(), ledger = D.excludedLedger.filter((x) => (S.aLane === 'all' || x.lane === S.aLane) && (!q || `${x.name} ${x.slug} ${x.category} ${x.detail}`.toLowerCase().includes(q)));

  $('auditView').innerHTML =
   `<div class="audit-grid"><div class="audit-card"><h2>1. Peer Valuation — Double Held-Out Ablation (N=${val.peerCount} Non-Custodial MCap Peers)</h2><p class="audit-sub">Huber-Ridge + Sector/Category EB on anchor TVL + 7d impulse. Kept only if improving both 10-fold CV and walk-forward (&lt;= ${esc(val.wfCutoffDate)}, ${val.wfTrainCount}-&gt;${val.wfTestCount}).</p>` +
   tbl('ab-table', ['Candidate Term', '#10F Miss', '#10F MAE', '#WF Miss', '#WF MAE', 'Gate Decision'], val.ablationSteps.map((s) => tr([esc(s.label), ['num', 'x' + s.cv.missFactor.toFixed(2)], ['num', s.cv.mae.toFixed(3)], ['num', 'x' + s.wf.missFactor.toFixed(2)], ['num', s.wf.mae.toFixed(3)], st(s.status)])).join('')) +
   `<div class="p-sub" style="margin-top:5px">Fitted: intercept=${val.intercept}, ${val.linTerms.map((t, i) => `${t}=${val.beta[i]}`).join(', ')}, meanLogT0=${val.meanLogT0} · OOF P25–P75: ${val.q25Multiplier}x–${val.q75Multiplier}x (IQR ${val.oofIqrCoveragePct}%).</div></div>` +
   `<div class="audit-card"><h2>2. Separable Cure-Rate Survival Model (N=${odds.universeCount} Non-Wrapper Protocols)</h2><p class="audit-sub"><code>P(hasToken) = &pi;(Cat EB, ln TVL) &times; F(ln Age)</code> tested 10-fold and older-&gt;newer (${odds.wfTrainCount}-&gt;${odds.wfTestCount}). Posterior odds at age <em>t</em>: <code>&pi;(1-F)/(1-&pi;F)</code>.</p>` +
   tbl('ab-table', ['Candidate Term', '#10F Brier', '#10F LogLoss', '#WF Brier', 'Gate Decision'], odds.ablationSteps.map((s) => tr([esc(s.label), ['num', s.cv.brier.toFixed(4)], ['num', s.cv.logLoss.toFixed(4)], ['num', s.wf.brier.toFixed(4)], st(s.status)])).join('')) +
   `<div class="p-sub" style="margin-top:4px">Fitted: a0=${odds.params.a0}, bTvl=${odds.params.bTvl} (mT=${odds.params.mT}), c0=${odds.params.c0}, cAge=${odds.params.cAge} (mA=${odds.params.mA}).</div>${calSvg}</div></div>` +
   `<div class="audit-card"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px"><div><h2>3. Complete 758-Protocol Universe Accounting Ledger</h2><p class="audit-sub" style="margin:0">Every protocol in <code>snapshot.json</code> accounted for: <strong>${m.ranked_total}</strong> Record No Token (${m.ranked_watchlist} Watchlist + ${m.ranked_early_radar} Early) + <strong>${D.excludedLedger.length}</strong> Set-Aside = <strong>${m.total_accounted}/${m.total_protocols}</strong>.</p></div><div class="pill-group" id="auditLanePills">` +
   [['all', `All Set-Aside (${D.excludedLedger.length})`], ['token_peer', `Token Peers (${m.token_peers_total})`], ['structural_wrapper', `Wrappers/Bridges/CEX (${m.structural_excluded})`], ['parent_linked', `Parent Sub-Pools (${m.parent_linked_excluded})`]].map(([k, l]) => `<button class="pill ${S.aLane === k ? 'active' : ''}" data-alane="${k}">${l}</button>`).join('') +
   `<input type="search" id="auditSearchInput" value="${esc(S.aQ)}" placeholder="Search ${D.excludedLedger.length} set-aside rows…" style="width:185px;padding:3px 7px;border:1px solid #dbd6ca;border-radius:4px"></div></div>` +
   tbl('ab-table', ['Protocol', 'Slug', 'Set-Aside Lane', 'Category', '#Snapshot TVL', 'Audit Classification Basis'], ledger.slice(0, 14).map((x) => tr([`<strong>${esc(x.name)}</strong>`, ['mono', esc(x.slug)], ['mono', esc(x.lane)], esc(x.category), ['num', usd(x.tvl_usd)], esc(x.detail)])).join('')) + `</div>`;

  qsa('#auditLanePills .pill').forEach((b) => { b.onclick = () => { S.aLane = b.dataset.alane; renderAuditView(); }; });
  $('auditSearchInput').oninput = (ev) => { S.aQ = ev.target.value; renderAuditView(); };
 }

 function syncUi() {
  qsa('.cap-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.scale) === S.scale));
  [['board', 'tabBoard'], ['live', 'tabLive'], ['audit', 'tabAudit']].forEach(([t, id]) => { $(id).classList.toggle('active', S.tab === t); $(t + 'View').hidden = S.tab !== t; });
  [['#lanePills .pill', 'lane'], ['#verdictPills .pill', 'verdict']].forEach(([sel, k]) => qsa(sel).forEach((b) => b.classList.toggle('active', b.dataset[k] === S[k])));
  $('catFilter').value = S.cat; $('chainFilter').value = S.chain; $('flowFilter').value = S.flow; $('tvlFilter').value = String(S.minTvl); $('searchInput').value = S.q;
  qsa('.radar-table th[data-sort]').forEach((th) => { th.classList.remove('sorted-asc', 'sorted-desc'); if (th.dataset.sort === S.sort) th.classList.add(S.dir === 'asc' ? 'sorted-asc' : 'sorted-desc'); });
 }

 const renderTab = () => (S.tab === 'audit' ? renderAuditView() : S.tab === 'live' ? renderLiveView() : renderBoard());
 function applyHash() {
  const h = (window.location.hash || '').replace(/^#/, '');
  Object.assign(S, { tab: 'board', lane: 'all', verdict: 'all', cat: 'all', chain: 'all', flow: 'all', minTvl: 0, q: '', sort: 'rank', dir: 'asc', slug: null });
  if (h === 'audit' || h === 'live') S.tab = h;
  else if (h.startsWith('detail=')) S.slug = decodeURIComponent(h.slice(7));
  else if (h === 'filtered') Object.assign(S, { verdict: 'HIGH EV', flow: 'pos', sort: 'net_per_hr_usd', dir: 'desc' });
 }

 const cats = new Map();
 D.rows.forEach((r) => cats.set(r.category, (cats.get(r.category) || 0) + 1));
 $('catFilter').innerHTML = `<option value="all">All Categories (${cats.size})</option>` + [...cats.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c, n]) => `<option value="${esc(c)}">${esc(c)} (${n})</option>`).join('');

 [['.cap-btn', 'scale', 1, 1], ['.tab-btn', 'tab', 0, 0], ['#lanePills .pill', 'lane', 0, 0], ['#verdictPills .pill', 'verdict', 0, 0]].forEach(([sel, k, num, full]) => qsa(sel).forEach((b) => { b.onclick = () => { S[k] = num ? Number(b.dataset[k]) : b.dataset[k]; if (full) { refreshRows(); verifyIntegrity(); renderKpiDeck(); } syncUi(); renderTab(); }; }));
 [['catFilter', 'cat', 0], ['chainFilter', 'chain', 0], ['flowFilter', 'flow', 0], ['tvlFilter', 'minTvl', 1]].forEach(([id, k, num]) => { $(id).onchange = (e) => { S[k] = num ? Number(e.target.value) : e.target.value; renderBoard(); }; });
 $('searchInput').oninput = (e) => { S.q = e.target.value; renderBoard(); };
 $('resetBtn').onclick = () => { Object.assign(S, { lane: 'all', verdict: 'all', cat: 'all', chain: 'all', flow: 'all', minTvl: 0, q: '', sort: 'rank', dir: 'asc' }); syncUi(); renderBoard(); };
 qsa('.radar-table th[data-sort]').forEach((th) => { th.onclick = () => { const k = th.dataset.sort; S.dir = S.sort === k ? (S.dir === 'asc' ? 'desc' : 'asc') : (k === 'rank' || k === 'name' || k === 'category' ? 'asc' : 'desc'); S.sort = k; syncUi(); renderBoard(); }; });
 $('boardBody').onclick = (e) => { const el = e.target.closest('tr[data-slug]'); if (el) { S.slug = S.slug === el.dataset.slug ? null : el.dataset.slug; renderBoard(); } };
 window.addEventListener('hashchange', () => { applyHash(); syncUi(); renderTab(); });

 refreshRows(); applyHash(); verifyIntegrity(); renderKpiDeck(); syncUi(); renderTab();
})();
