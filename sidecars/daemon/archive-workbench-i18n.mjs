// 存储明细工作台 9 语种国际化字典、标题凭据脱敏与明细报告格式化模块
import _sl from '../../src/utils/service-locale.cjs';

const { SUPPORTED_SERVICE_LOCALES, normalizeServiceLocale } = _sl;

const DEFAULT_SUBAGENT_MAX_AGE_HOURS = 2;
const REPORT_URL_CREDENTIALS_RE = /https?:\/\/[^/\s:@]+:[^/\s@]+@/gi;
const REPORT_URL_SECRET_QUERY_RE = /([?&](?:token|auth|signature|key|secret)=)[^&\s#"']+/gi;
const REPORT_BEARER_RE = /\bBearer\s+[A-Za-z0-9._\-]{8,}\b/gi;
const REPORT_SECRET_TOKEN_RE = /(?:(?:sk|rk|pk|ak)[_-][A-Za-z0-9_\-]{6,}|AIza[A-Za-z0-9_\-]{12,}|AKIA[0-9A-Z]{12,}|xai-[A-Za-z0-9_\-]{8,}|ghp_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,})/gi;

export function sanitizeTitleForReport(raw) {
  return String(raw || '')
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(REPORT_URL_CREDENTIALS_RE, 'https://***@')
    .replace(REPORT_URL_SECRET_QUERY_RE, '$1[REDACTED]')
    .replace(REPORT_BEARER_RE, 'Bearer [REDACTED]')
    .replace(REPORT_SECRET_TOKEN_RE, '[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);
}

const STORAGE_WB_I18N = {
  'zh-CN': { summary: '存储明细与无损归档工作台', archiveOldMain: '含 >14 天旧主对话', restoreBtn: '生成离线还原脚本', refreshBtn: '刷新', restoreReadyTpl: '还原脚本就绪（{0}）：{1}（退出 Antigravity 后运行）', oldMainReadyTpl: '旧主对话归档脚本就绪（可归档 {0} 项 / {1}）：{2}（退出 Antigravity 后运行）', breakdown: '空间构成', main: '主对话', subagent: '隐藏子代理', wal: 'WAL 日志', unknown: '未索引', lsMem: '后台服务内存', archivable: '可安全归档', archSub: '已结束子代理', archOld: '>14 天旧主对话（保留最近 20 条）', topTitle: '体积 Top 5 会话（只读）', batchTitle: '历史无损归档批次', none: '暂无', hint: '安全原则：只移动不删除，支持按批次无损还原；离线脚本请在退出 Antigravity 后运行。' },
  en: { summary: 'Storage Details & Lossless Archive Workbench', archiveOldMain: 'Include >14d Main', restoreBtn: 'Offline Restore Script', refreshBtn: 'Refresh', restoreReadyTpl: 'Restore script ready ({0}): {1} (quit Antigravity first)', oldMainReadyTpl: 'Old-main archive script ready ({0} items / {1}): {2} (quit Antigravity first)', breakdown: 'Breakdown', main: 'Main', subagent: 'Subagents', wal: 'WAL', unknown: 'Unindexed', lsMem: 'Background RAM', archivable: 'Archivable', archSub: 'Finished subagents', archOld: 'Old main >14d (keeps latest 20)', topTitle: 'Top 5 Largest Conversations (Read-only)', batchTitle: 'Lossless Archive Batches', none: 'None', hint: 'Zero-loss policy: move-only with manifest.json for per-batch restore; quit Antigravity before running helper scripts.' },
  ja: { summary: 'ストレージ詳細・無損失アーカイブ管理', archiveOldMain: '>14日前の主会話も含む', restoreBtn: 'オフライン復元スクリプト', refreshBtn: '更新', restoreReadyTpl: '復元スクリプト準備完了（{0}）：{1}（Antigravity 終了後に実行）', oldMainReadyTpl: '旧主会話スクリプト準備完了（{0} 件 / {1}）：{2}（Antigravity 終了後に実行）', breakdown: '容量内訳', main: '主会話', subagent: 'サブエージェント', wal: 'WAL', unknown: '未分類', lsMem: 'バックグラウンドメモリ', archivable: '安全にアーカイブ可能', archSub: '完了済みサブエージェント', archOld: '>14日前の主会話（最新20件保持）', topTitle: '容量 Top 5 会話（参照のみ）', batchTitle: '過去の無損失アーカイブバッチ', none: 'なし', hint: '安全方針：削除せず移動のみ（manifest.json 付でバッチ別復元可）。スクリプト実行前に Antigravity を終了してください。' },
  de: { summary: 'Speicherdetails & verlustfreie Archiv-Werkbank', archiveOldMain: 'Hauptchats >14 T. einschließen', restoreBtn: 'Offline-Wiederherstellungsskript', refreshBtn: 'Aktualisieren', restoreReadyTpl: 'Wiederherstellungsskript bereit ({0}): {1} (Antigravity vorher beenden)', oldMainReadyTpl: 'Archivskript >14 T. bereit ({0} Einträge / {1}): {2} (Antigravity vorher beenden)', breakdown: 'Aufschlüsselung', main: 'Hauptchats', subagent: 'Subagenten', wal: 'WAL', unknown: 'Nicht indiziert', lsMem: 'Hintergrund-RAM', archivable: 'Archivierbar', archSub: 'Beendete Subagenten', archOld: 'Alte Hauptchats >14 T. (behält letzte 20)', topTitle: 'Top 5 größte Unterhaltungen (nur Lesen)', batchTitle: 'Verlustfreie Archivstapel', none: 'Keine', hint: 'Verlustfrei-Richtlinie: nur Verschieben mit manifest.json und stapelweiser Wiederherstellung; Antigravity vor Skriptstart schließen.' },
};

export const WORKBENCH_SUPPORTED_LANGS = SUPPORTED_SERVICE_LOCALES;

export function normalizeWorkbenchLang(lang = 'en') {
  return normalizeServiceLocale(lang, 'en');
}

export function getStorageWorkbenchLabels(lang = 'en') {
  return STORAGE_WB_I18N[normalizeWorkbenchLang(lang)] || STORAGE_WB_I18N.en;
}

function fmtSizeMb(mb) {
  const n = Number(mb) || 0;
  return n >= 1024 ? `${(n / 1024).toFixed(2)} GB` : `${n.toFixed(1)} MB`;
}

export function formatStorageDetailReport(detail = {}, lang = 'en', opts = {}) {
  const L = getStorageWorkbenchLabels(lang);
  const sanitizeTitle = typeof opts?.sanitizeTitle === 'function' ? opts.sanitizeTitle : sanitizeTitleForReport;
  const defaultSubHours = Number.isFinite(Number(opts?.defaultSubagentMaxAgeHours))
    ? Number(opts.defaultSubagentMaxAgeHours)
    : DEFAULT_SUBAGENT_MAX_AGE_HOURS;
  const lines = [];
  const unkPart = Number(detail.unknownCount) > 0 ? ` · ${L.unknown} ${detail.unknownCount} (${fmtSizeMb(detail.unknownMb)})` : '';
  const lsMemPart = Number(detail.lsMemoryMb) > 0 ? ` · ${L.lsMem} ${fmtSizeMb(detail.lsMemoryMb)}` : '';
  const subHours = Number.isFinite(Number(detail.subagentMaxAgeHours))
    ? Number(detail.subagentMaxAgeHours)
    : defaultSubHours;
  lines.push(
    `${L.breakdown}: ${fmtSizeMb(detail.totalMb)} (${detail.conversationCount || 0}) | ${L.main} ${detail.mainCount || 0} (${fmtSizeMb(detail.mainMb)}) · ${L.subagent} ${detail.subagentCount || 0} (${fmtSizeMb(detail.subagentMb)}) · ${L.wal} ${fmtSizeMb(detail.walMb)}${unkPart}${lsMemPart}`
  );
  lines.push(
    `${L.archivable}: ${L.archSub} (>${subHours}h) ${detail.archivableSubagentCount || 0} (${fmtSizeMb(detail.archivableSubagentMb)}) | ${L.archOld} ${detail.archivableOldMainCount || 0} (${fmtSizeMb(detail.archivableOldMainMb)})`
  );
  lines.push('');
  lines.push(`${L.topTitle}:`);
  const top = Array.isArray(detail.topConsumers) ? detail.topConsumers : [];
  if (top.length === 0) {
    lines.push(`  - ${L.none}`);
  } else {
    top.forEach((it, idx) => {
      const tag = it.kind === 'subagent' ? L.subagent : it.kind === 'main' ? L.main : L.unknown;
      const safeTitle = sanitizeTitle(it.title);
      const titlePart = safeTitle ? ` · ${safeTitle}` : ` · ${String(it.id || '').slice(0, 8)}`;
      const agePart = Number.isFinite(it.ageDays) ? ` · ${Math.round(it.ageDays)}d` : '';
      lines.push(`  ${idx + 1}. [${tag}] ${fmtSizeMb(it.mb)}${agePart}${titlePart}`);
    });
  }
  lines.push('');
  lines.push(`${L.batchTitle}:`);
  const batches = Array.isArray(detail.batches) ? detail.batches : [];
  if (batches.length === 0) {
    lines.push(`  - ${L.none}`);
  } else {
    batches.forEach((b) => {
      const ts = b.createdAt ? ` · ${String(b.createdAt).slice(0, 16).replace('T', ' ')}` : '';
      lines.push(`  - ${b.batchName} (${b.movedCount || 0} / ${fmtSizeMb(b.movedMb)} · ${b.status || 'completed'}${ts})`);
    });
  }
  lines.push('');
  lines.push(L.hint);
  return lines.join('\n');
}
