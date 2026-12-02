import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { buildDossier } from './vendor/makefun-board.ts';
import { runFullCalibrationAndScore, type ProtocolRecord, type SnapshotData } from './lib/calibration.ts';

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
    if (arg === '--input' && argv[i + 1]) {
      inputPath = resolve(argv[++i]!);
    } else if (arg === '--output' && argv[i + 1]) {
      outputDir = resolve(argv[++i]!);
    } else if (arg === '--skip-dossier') {
      skipDossier = true;
    }
  }
  return { inputPath, outputDir: resolve(outputDir), skipDossier };
}

function ensureDirReadable(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true, mode: 0o755 });
  }
  try {
    chmodSync(dirPath, 0o755);
  } catch {
    // Root-owned /output mount point in container cannot be chmodded by 65534; subdirectories can.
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
    if (entry.isDirectory()) {
      copyTreeClean(srcPath, dstPath);
    } else if (entry.isFile() && statSync(srcPath).isFile()) {
      const raw = readFileSync(srcPath);
      writePublicFile(dstPath, raw);
    }
  }
}

function main(): void {
  const { inputPath, outputDir, skipDossier } = parseCliArgs(process.argv.slice(2));
  const snapshot = JSON.parse(readFileSync(inputPath, 'utf8')) as SnapshotData;

  const requireMod = createRequire(import.meta.url);
  const RadarModel = requireMod(join(BOT_ROOT, 'dashboard', 'model.js'));
  const defaultCapitalUsd = 5000;
  const { part, cleanMcapPeers, validation, rows } = runFullCalibrationAndScore(snapshot, defaultCapitalUsd);

  const excludedLedger = [
    ...part.tokenPeers.map((tp: ProtocolRecord) => ({
      slug: tp.slug,
      name: tp.name,
      lane: 'token_peer',
      category: tp.category || 'Uncategorized',
      tvl_usd: tp.tvl_usd,
      mcap_usd: tp.mcap_usd,
      detail: tp.symbol
        ? `Records token (${tp.symbol}${tp.mcap_usd ? ', MCap ' + RadarModel.fmtUsdShort(tp.mcap_usd) : ''})`
        : `Records token (${tp.gecko_id})`
    })),
    ...part.structuralExcluded.map((se: { protocol: ProtocolRecord; reason: string }) => ({
      slug: se.protocol.slug,
      name: se.protocol.name,
      lane: 'structural_wrapper',
      category: se.protocol.category || 'Uncategorized',
      tvl_usd: se.protocol.tvl_usd,
      mcap_usd: null,
      detail: se.reason
    })),
    ...part.parentLinkedExcluded.map((pe: { protocol: ProtocolRecord; reason: string }) => ({
      slug: pe.protocol.slug,
      name: pe.protocol.name,
      lane: 'parent_linked',
      category: pe.protocol.category || 'Uncategorized',
      tvl_usd: pe.protocol.tvl_usd,
      mcap_usd: null,
      detail: pe.reason
    }))
  ].sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

  const watchCovered = snapshot.watchlist.filter((w) => rows.some((r: { slug: string }) => r.slug === w)).length;
  const meta = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    source_label: `DefiLlama frozen snapshot (${snapshot.as_of} UTC)`,
    default_capital_usd: defaultCapitalUsd,
    total_protocols: snapshot.protocols.length,
    total_accounted: rows.length + excludedLedger.length,
    watchlist_total: snapshot.watchlist.length,
    watchlist_covered: watchCovered,
    ranked_total: rows.length,
    ranked_watchlist: part.watchlistRows.length,
    ranked_early_radar: part.earlyRadarRows.length,
    token_peers_total: part.tokenPeers.length,
    token_peers_with_mcap: part.tokenPeers.filter((p: ProtocolRecord) => p.mcap_usd !== null && p.mcap_usd > 0).length,
    clean_mcap_peers: cleanMcapPeers.length,
    structural_excluded: part.structuralExcluded.length,
    parent_linked_excluded: part.parentLinkedExcluded.length
  };

  if (existsSync(outputDir)) {
    // Ensure output subdirectories are writable before writing fresh artifacts
    ensureDirReadable(outputDir);
  } else {
    mkdirSync(outputDir, { recursive: true, mode: 0o755 });
  }

  const boardPayload = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    methodology: 'Huber-Ridge Two-Level Empirical Bayes Peer Cap x Bayesian Cure-Rate Conditional Launch Odds (every kept term verified on both 10-fold CV and temporal walk-forward)',
    meta,
    rows: rows.map((r: Record<string, unknown>) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      implied_value_usd: r.implied_value_usd,
      if_launched_cap_usd: r.if_launched_cap_usd,
      cap_p25_usd: r.cap_p25_usd,
      cap_p75_usd: r.cap_p75_usd,
      launch_odds: r.launch_odds,
      lane: r.lane,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      farm_econ: r.farm_econ,
      farm_steps: r.farm_steps
    }))
  };

  writePublicFile(join(outputDir, 'board.json'), JSON.stringify(boardPayload, null, 2) + '\n');

  const dashboardDataPayload = {
    meta,
    validation,
    rows,
    excludedLedger
  };
  writePublicFile(join(outputDir, 'data.js'), 'window.RADAR_DATA = ' + JSON.stringify(dashboardDataPayload) + ';\n');

  copyTreeClean(join(BOT_ROOT, 'dashboard'), join(outputDir, 'dashboard'));
  copyTreeClean(join(BOT_ROOT, 'screenshots'), join(outputDir, 'screenshots'));

  if (!skipDossier) {
    const dossierBytes = buildDossier(outputDir, { text_max_bytes: 65536 });
    writePublicFile(join(outputDir, 'dossier.json'), dossierBytes);
  }
}

main();
