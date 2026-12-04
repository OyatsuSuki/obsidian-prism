// 存储守卫、遥测与离线无损归档 4 语面向用户消息词典（L0 纯 CJS，合并 CLI 词典，单文件严格 <= 40 KB）
'use strict';

const { SUPPORTED_SERVICE_LOCALES, createMessageResolver } = require('./service-locale.cjs');
const { ARCHIVE_CLI_MESSAGES } = require('./service-messages-archive-cli.cjs');

const STORAGE_CORE_MESSAGES = Object.freeze({
  'zh-CN': {
    archiveInProgress: '已有归档或还原任务正在执行，请勿重复触发。',
    hostBusyArchive: '检测到 AI 正在生成或 Swarm 任务运行中，请等待空闲后再执行归档并重启。',
    hostBusyRestore: '检测到 AI 正在生成或 Swarm 任务运行中，请等待空闲后再执行无损还原并重启。',
    noArchiveBatch: '未找到任何历史归档批次。',
    batchNotFound: '未找到指定归档批次: {batchName}',
    actionFailed: '操作失败',
    waitingMainWindow: '等待 Antigravity 主窗口连接',
    rendererTelemetryUnavailable: 'Antigravity 渲染器遥测通道暂不可用',
    archiveLocked: '已有另一个归档/还原进程正在执行（锁文件存在：{lockPath}）。若确认无运行中进程，可手动移除该锁文件后重试。',
    noCatalogIndex: '未找到会话分类索引（无法区分隐藏子代理与主对话）。请在 Antigravity 运行时先执行 --prepare 或在设置面板点击「生成归档脚本」刷新索引。',
    lsRunningArchive: '检测到 language_server 正在运行（或进程状态无法确认）。为防止损坏数据，请先完全退出 Antigravity，再运行归档脚本！',
    noArchivableItems: '当前没有符合归档条件的旧子代理或过期会话，无需移动。',
    rollbackFailed: '部分会话三件套回滚失败，请按 manifest.json 中的 partialSplits 核对文件位置。',
    abortedHostRestart: '归档途中检测到 Antigravity/language_server 启动，已立即中止剩余移动；已完成部分可通过 --restore latest 还原。',
    lsRunningRestore: '检测到 Antigravity/language_server 正在运行（或状态无法确认）。请先完全退出 Antigravity，再执行一键还原。',
    manualQuitCdp: '当前无法通过本机 CDP 自动关闭 Antigravity，请先手动完全退出 Antigravity 后重试。',
    manualQuitShort: '请手动完全退出 Antigravity 后重试。',
    manualQuitNoMove: '当前无法通过本机 CDP 自动关闭 Antigravity，请先手动完全退出 Antigravity 后重试（未移动任何文件）。',
    hostExitTimeout: '等待 Antigravity 与 language_server 退出超时，已安全中止，未移动任何文件。',
    restartedDuringSettle: '静置等待期间检测到 Antigravity 重新启动，已安全中止。',
    restartedDuringRecheck: '二次复检期间检测到 Antigravity 重新启动，已安全中止。',
    watcherRequiredWin32Sidecar: 'Windows Sidecar 运行在 Antigravity 不可脱离的 Job Object 中；请先安装并启动 Obsidian Prism Watcher，或在完全退出 Antigravity 后运行离线归档助手。',
  },
  en: {
    archiveInProgress: 'An archive or restore task is already in progress. Please do not trigger it again.',
    hostBusyArchive: 'AI generation or Swarm tasks are active. Please wait until idle before archiving and restarting.',
    hostBusyRestore: 'AI generation or Swarm tasks are active. Please wait until idle before restoring and restarting.',
    noArchiveBatch: 'No historical archive batches were found.',
    batchNotFound: 'Archive batch not found: {batchName}',
    actionFailed: 'Action failed',
    waitingMainWindow: 'Waiting for Antigravity main window connection',
    rendererTelemetryUnavailable: 'Antigravity renderer telemetry channel is temporarily unavailable',
    archiveLocked: 'Another archive/restore process is already running (lock file exists: {lockPath}). Remove the lock file manually if no process is active and retry.',
    noCatalogIndex: 'Conversation catalog index not found (cannot distinguish subagents from main chats). Run --prepare while Antigravity is running or click Generate Archive Script in Settings first.',
    lsRunningArchive: 'language_server is still running (or process state could not be verified). Quit Antigravity completely before running the archive script.',
    noArchivableItems: 'No eligible old subagents or expired conversations to archive.',
    rollbackFailed: 'Rollback failed for some conversation files. Check partialSplits in manifest.json to verify file locations.',
    abortedHostRestart: 'Detected Antigravity/language_server starting mid-archive and aborted remaining moves. Completed items can be restored via --restore latest.',
    lsRunningRestore: 'Antigravity/language_server is still running (or state could not be verified). Quit Antigravity completely before restoring.',
    manualQuitCdp: 'Unable to close Antigravity automatically via local CDP. Please quit Antigravity completely and retry.',
    manualQuitShort: 'Please quit Antigravity completely and retry.',
    manualQuitNoMove: 'Unable to close Antigravity automatically via local CDP. Please quit Antigravity completely and retry (no files were moved).',
    hostExitTimeout: 'Timed out waiting for Antigravity and language_server to exit. Aborted safely; no files were moved.',
    restartedDuringSettle: 'Detected Antigravity restarting during the settle wait. Aborted safely.',
    restartedDuringRecheck: 'Detected Antigravity restarting during the second safety check. Aborted safely.',
    watcherRequiredWin32Sidecar: 'Windows sidecar runs inside Antigravity\'s non-breakaway Job Object; install Obsidian Prism Watcher or run the offline archive helper after quitting Antigravity.',
  },
  ja: {
    archiveInProgress: 'アーカイブまたは復元タスクが既に実行中です。重複実行しないでください。',
    hostBusyArchive: 'AI 生成または Swarm タスクが実行中です。アイドル状態になってからアーカイブと再起動を行ってください。',
    hostBusyRestore: 'AI 生成または Swarm タスクが実行中です。アイドル状態になってから無損失復元と再起動を行ってください。',
    noArchiveBatch: '過去のアーカイブバッチが見つかりません。',
    batchNotFound: '指定されたアーカイブバッチが見つかりません: {batchName}',
    actionFailed: '操作に失敗しました',
    waitingMainWindow: 'Antigravity メインウィンドウの接続を待機中',
    rendererTelemetryUnavailable: 'Antigravity レンダラーのテレメトリチャネルは一時的に利用できません',
    archiveLocked: '別のアーカイブ/復元プロセスが実行中です（ロックファイル: {lockPath}）。実行中プロセスがないことを確認した上でロックファイルを削除し再試行してください。',
    noCatalogIndex: '会話分類インデックスが見つかりません。Antigravity 実行中に --prepare を実行するか、設定パネルからアーカイブスクリプトを生成してインデックスを更新してください。',
    lsRunningArchive: 'language_server が実行中（または状態未確認）です。データ破損を防ぐため、Antigravity を完全に終了してから実行してください。',
    noArchivableItems: 'アーカイブ対象となる古いサブエージェントや期限切れ会話はありません。',
    rollbackFailed: '一部会話ファイルのロールバックに失敗しました。manifest.json の partialSplits を確認してください。',
    abortedHostRestart: 'アーカイブ中に Antigravity/language_server の起動を検知したため中断しました。移動済み分は --restore latest で復元できます。',
    lsRunningRestore: 'Antigravity/language_server が実行中（または状態未確認）です。完全に終了してから復元を実行してください。',
    manualQuitCdp: 'ローカル CDP 経由で Antigravity を自動終了できませんでした。手動で完全に終了してから再試行してください。',
    manualQuitShort: 'Antigravity を完全に終了してから再試行してください。',
    manualQuitNoMove: 'ローカル CDP 経由で Antigravity を自動終了できませんでした。手動で完全に終了してから再試行してください（ファイルは未移動）。',
    hostExitTimeout: 'Antigravity と language_server の終了待機がタイムアウトしました。安全に中断し、ファイルは移動していません。',
    restartedDuringSettle: '待機中に Antigravity の再起動を検知したため安全に中断しました。',
    restartedDuringRecheck: '再確認中に Antigravity の再起動を検知したため安全に中断しました。',
    watcherRequiredWin32Sidecar: 'Windows Sidecar は Antigravity の分離不可 Job Object 内で動作しています。Obsidian Prism Watcher を導入するか、Antigravity を完全終了してからオフラインアーカイブ補助を実行してください。',
  },
  de: {
    archiveInProgress: 'Eine Archivierungs- oder Wiederherstellungsaufgabe läuft bereits. Bitte nicht erneut auslösen.',
    hostBusyArchive: 'KI-Generierung oder Swarm-Aufgaben laufen noch. Bitte im Leerlauf erneut archivieren und neu starten.',
    hostBusyRestore: 'KI-Generierung oder Swarm-Aufgaben laufen noch. Bitte im Leerlauf erneut wiederherstellen und neu starten.',
    noArchiveBatch: 'Keine historischen Archivstapel gefunden.',
    batchNotFound: 'Archivstapel nicht gefunden: {batchName}',
    actionFailed: 'Aktion fehlgeschlagen',
    waitingMainWindow: 'Warten auf Verbindung zum Antigravity-Hauptfenster',
    rendererTelemetryUnavailable: 'Antigravity-Renderer-Telemetriekanal ist vorübergehend nicht verfügbar',
    archiveLocked: 'Ein weiterer Archivierungs-/Wiederherstellungsprozess läuft bereits (Sperrdatei: {lockPath}). Entferne die Sperrdatei manuell, falls kein Prozess aktiv ist, und versuche es erneut.',
    noCatalogIndex: 'Gesprächskatalog-Index nicht gefunden. Führe --prepare bei laufendem Antigravity aus oder erzeuge das Archivskript in den Einstellungen.',
    lsRunningArchive: 'language_server läuft noch (oder der Status konnte nicht geprüft werden). Beende Antigravity vollständig vor dem Archivieren.',
    noArchivableItems: 'Keine geeigneten alten Subagenten oder abgelaufenen Unterhaltungen zum Archivieren vorhanden.',
    rollbackFailed: 'Rollback für einige Unterhaltungsdateien fehlgeschlagen. Prüfe partialSplits in manifest.json.',
    abortedHostRestart: 'Start von Antigravity/language_server während der Archivierung erkannt; Vorgang abgebrochen. Bereits verschobene Daten lassen sich per --restore latest wiederherstellen.',
    lsRunningRestore: 'Antigravity/language_server läuft noch (oder Status unklar). Bitte Antigravity vor der Wiederherstellung vollständig beenden.',
    manualQuitCdp: 'Antigravity konnte nicht automatisch über lokales CDP beendet werden. Bitte manuell vollständig schließen und erneut versuchen.',
    manualQuitShort: 'Bitte Antigravity vollständig beenden und erneut versuchen.',
    manualQuitNoMove: 'Antigravity konnte nicht automatisch über lokales CDP beendet werden. Bitte manuell schließen und erneut versuchen (keine Dateien verschoben).',
    hostExitTimeout: 'Zeitüberschreitung beim Warten auf das Beenden von Antigravity und language_server. Sicher abgebrochen; keine Dateien verschoben.',
    restartedDuringSettle: 'Neustart von Antigravity während der Ruhephase erkannt. Sicher abgebrochen.',
    restartedDuringRecheck: 'Neustart von Antigravity bei der zweiten Sicherheitsprüfung erkannt. Sicher abgebrochen.',
    watcherRequiredWin32Sidecar: 'Der Windows-Sidecar läuft im nicht verlassbaren Job Object von Antigravity; installiere den Obsidian Prism Watcher oder starte den Offline-Archivhelfer nach dem Beenden von Antigravity.',
  },
});

const STORAGE_MESSAGES = Object.freeze(
  Object.fromEntries(
    SUPPORTED_SERVICE_LOCALES.map((loc) => [
      loc,
      Object.freeze({ ...STORAGE_CORE_MESSAGES[loc], ...ARCHIVE_CLI_MESSAGES[loc] }),
    ])
  )
);

const getStorageMessage = createMessageResolver(STORAGE_MESSAGES);

function sanitizeBatchEchoText(text) {
  return String(text || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[&|<>^%!"]/g, '');
}

module.exports = {
  STORAGE_MESSAGES,
  getStorageMessage,
  sanitizeBatchEchoText,
};
