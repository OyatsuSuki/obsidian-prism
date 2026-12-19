// Windows tasklist.exe CSV parsing & targeted two-stage /V lookup helpers (0 WMI, fail-closed)

export const WIN_ANTIGRAVITY_EXE_RE = /^antigravity\.exe$/i;
export const WIN_TASKLIST_BASE_ARGS = ['/NH', '/FO', 'CSV'];
export const WIN_TASKLIST_ANTIGRAVITY_VERBOSE_ARGS = ['/FI', 'IMAGENAME eq Antigravity.exe', '/NH', '/FO', 'CSV', '/V'];

export const WIN_TASKLIST_NO_MATCH_RE = /^(?:INFO|信息|資訊|情報|정보|INFORMACI[ÓO]N|INFORMATION|B[İI]LG[İI]|ИНФОРМАЦИЯ)[ \t]*[:：][ \t]*\S[^\r\n]*$/i;

export function formatProbeErrorCode(err) {
  if (err?.code) return String(err.code);
  if (err?.killed || err?.signal === 'SIGTERM') return 'ETIMEDOUT';
  return 'ERR';
}

export function parseCsvFields(line) {
  const s = String(line || '').trim();
  if (!s) return [];
  const fields = [];
  // Sticky matching rejects a stray quote rather than skipping to the next valid field.
  const field = /"((?:[^"]|"")*)"|([^",]*)/y;
  do {
    const match = field.exec(s);
    if (!match) return [];
    fields.push(match[1] === undefined ? match[2].trim() : match[1].replace(/""/g, '"'));
    if (field.lastIndex === s.length) break;
    if (s[field.lastIndex] !== ',') return [];
    field.lastIndex++;
  } while (field.lastIndex <= s.length);
  return fields;
}

export function decodeWindowsConsoleOutput(buf) {
  if (typeof buf === 'string') return buf;
  if (typeof buf?.byteLength !== 'number') return String(buf ?? '');
  const raw = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (raw.length === 0) return '';
  const utf8 = raw.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8;
  for (const enc of ['gb18030', 'big5', 'shift_jis', 'euc-kr']) {
    try {
      const decoded = new TextDecoder(enc, { fatal: false }).decode(raw);
      if (!decoded.includes('\uFFFD')) return decoded;
    } catch {}
  }
  try {
    return new TextDecoder('gb18030', { fatal: false }).decode(raw);
  } catch {}
  return utf8;
}

function parseTasklistBatch(raw, expected = null, columns = 5) {
  const text = decodeWindowsConsoleOutput(raw).trim();
  if (!text) return null;
  const lines = text.split(/\r?\n/);
  if (expected && lines.length === 1 && WIN_TASKLIST_NO_MATCH_RE.test(text)) return [];
  const rows = [];
  for (const line of lines) {
    const fields = parseCsvFields(line);
    const [image, pid] = fields;
    if (fields.length !== columns || !image.trim() || !/^(0|[1-9]\d*)$/.test(pid) || Number(pid) > 0xffffffff) return null;
    if (expected && (!expected.test(image) || pid === '0')) return null;
    rows.push({ line, image, pid: Number(pid) });
  }
  return rows;
}

function parseBase(raw, selfPid) {
  const rows = parseTasklistBatch(raw);
  if (!rows) return null;
  const needsTitles = rows.some(row => row.pid !== selfPid && WIN_ANTIGRAVITY_EXE_RE.test(row.image));
  return { rows, needsTitles };
}

function mergeGateCsv(base, verbose) {
  if (!base) return '';
  if (!base.needsTitles) return base.rows.map(row => row.line).join('\r\n');
  const titles = parseTasklistBatch(verbose, WIN_ANTIGRAVITY_EXE_RE, 9);
  // Missing titles must keep the original five-column blockers. A localized
  // no-match means the desktop exited between the two probes.
  if (!titles) return base.rows.map(row => row.line).join('\r\n');
  const other = base.rows.filter(row => !WIN_ANTIGRAVITY_EXE_RE.test(row.image));
  return [...other, ...titles].map(row => row.line).join('\r\n');
}

export const WIN_TASKLIST_LS_ARGS = ['/FI', 'IMAGENAME eq language_server*', '/NH', '/FO', 'CSV'];
const WIN_TASKLIST_AGY_ARGS = ['/FI', 'IMAGENAME eq agy.exe', '/NH', '/FO', 'CSV'];
const TARGETED_ARGS = [WIN_TASKLIST_LS_ARGS, WIN_TASKLIST_ANTIGRAVITY_VERBOSE_ARGS, WIN_TASKLIST_AGY_ARGS];
const BASE_OPTS = { encoding: 'buffer', windowsHide: true, timeout: 7000, maxBuffer: 8 * 1024 * 1024 };
const TARGETED_OPTS = { ...BASE_OPTS, timeout: 10000, maxBuffer: 4 * 1024 * 1024 };

function combineTargetedGateCsv([lsRaw, agRaw, agyRaw]) {
  const ls = parseTasklistBatch(lsRaw, /^language_server.*\.exe$/i);
  const ag = parseTasklistBatch(agRaw, WIN_ANTIGRAVITY_EXE_RE, 9);
  const agy = parseTasklistBatch(agyRaw, /^agy\.exe$/i);
  if (!(ls && ag && agy)) return '';
  // The gate treats empty output as a failed probe. Only synthesize a neutral
  // row after all three filters positively reported no matching processes.
  return [...ls, ...ag, ...agy].map(row => row.line).join('\r\n') || '"System Idle Process","0","Services","0","8 K"';
}

export function queryWindowsGateCsvSync(exec, selfPid) {
  const run = (args, opts = TARGETED_OPTS) =>
    exec('tasklist.exe', args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
  let base;
  try {
    base = parseBase(run(WIN_TASKLIST_BASE_ARGS, BASE_OPTS), selfPid);
  } catch (err) {
    if (formatProbeErrorCode(err) !== 'ETIMEDOUT') throw err;
    return combineTargetedGateCsv(TARGETED_ARGS.map(args => run(args)));
  }
  return mergeGateCsv(base, base?.needsTitles && run(WIN_TASKLIST_ANTIGRAVITY_VERBOSE_ARGS));
}

export async function queryWindowsGateCsvAsync(execAsync, selfPid) {
  const run = args => execAsync('tasklist.exe', args, TARGETED_OPTS);
  let base;
  try {
    base = parseBase(await execAsync('tasklist.exe', WIN_TASKLIST_BASE_ARGS, BASE_OPTS), selfPid);
  } catch (err) {
    if (formatProbeErrorCode(err) !== 'ETIMEDOUT') throw err;
    return combineTargetedGateCsv(await Promise.all(TARGETED_ARGS.map(run)));
  }
  return mergeGateCsv(base, base?.needsTitles && await run(WIN_TASKLIST_ANTIGRAVITY_VERBOSE_ARGS));
}
