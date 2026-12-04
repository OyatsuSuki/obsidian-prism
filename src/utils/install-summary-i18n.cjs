// tools/install-plugin.cjs 自检摘要 4 语格式化器（L0 纯 CJS，支持单语切换与向后兼容双语输出）
'use strict';

const {
  resolveServiceLocale,
  detectSystemServiceLocale,
  formatTemplate,
} = require('./service-locale.cjs');

const INSTALL_SUMMARY_I18N = Object.freeze({
  'zh-CN': {
    header: '================ Obsidian Prism 安装自检摘要 ================',
    prefix: '[中文] ',
    pluginDir: '插件目录: {dir}',
    statusLine: '后台守护: {daemon} | 已连接窗口: {attached} | 思考翻译模块: {thought} | 壁纸通道(Ch7): {wallpaper} | 独立Watcher: {watcher}',
    daemonRunning: '运行中 (PID {pid})',
    daemonStopped: '未启动',
    ready: '已就绪',
    missing: '缺失',
    watcherInstalled: '已安装',
    watcherNotInstalled: '未安装(原生Sidecar/源码模式)',
    shortcuts: '快捷方式 --remote-debugging-port=0: 本次新补齐 {patched} 个，已就绪 {already} 个{shadowPart}{skippedPart}。',
    shadowPart: '（含 {count} 个 XDG 影子覆写，零 root 权限，卸载自动撤回）',
    skippedPart: '，权限不足跳过 {count} 个（系统目录需管理员权限或安全拦截）',
    registryWarn: '提示: 未能自动写入 ~/.gemini/config/config.json（目标可能为符号链接或只读），请确认 plugins["obsidian-prism"].enabled 为 true。',
    shortcutsErr: '快捷方式维护提示（非致命）: {error}',
    launcherLinux: 'Linux 无损桌面启动器已就绪: {path}（可从应用菜单一键带参启动，零修改 Antigravity 本体与 app.asar）。',
    launcherMac: 'macOS 无损启动器已就绪: {path}（可拖进 Dock 一键带参启动，零修改 Antigravity.app 本体）。',
    launcherErr: '{os} 无损启动器提示（非致命）: {error}',
    thoughtOff: '提示: 思考过程翻译默认处于关闭态 (off, 0 B 注入)，请打开 Antigravity「设置 -> 外观 -> Obsidian Prism」手动开启「机器翻译」或「AI 流式转译」。',
    thoughtOn: '思考过程翻译当前模式: {mode}（如翻译异常，可在设置卡片点击「一键诊断」排查）。',
    bareWarn: '重要提醒: 检测到当前 Antigravity 为无调试端口裸启实例（常见于客户端在线更新后），请关闭并通过已修补的桌面/应用菜单快捷方式重新打开 Antigravity 一次即可自动激活！',
    healthy: '当前未检测到裸启冲突；随时可运行 `node tools/install-plugin.cjs --status` 复核插件状态。',
  },
  en: {
    header: '================ Obsidian Prism Self-Check Summary ================',
    prefix: '[EN] ',
    pluginDir: 'Plugin Dir: {dir}',
    statusLine: 'Daemon: {daemon} | Attached Windows: {attached} | ThoughtTranslator: {thought} | Wallpaper(Ch7): {wallpaper} | Watcher: {watcher}',
    daemonRunning: 'alive (PID {pid})',
    daemonStopped: 'stopped',
    ready: 'ready',
    missing: 'missing',
    watcherInstalled: 'installed',
    watcherNotInstalled: 'not-installed',
    shortcuts: 'Shortcuts --remote-debugging-port=0: patched {patched}, already ready {already}{shadowPart}{skippedPart}.',
    shadowPart: ' (including {count} user-level XDG shadow override(s), rootless, reverted on uninstall)',
    skippedPart: ', skipped {count} due to permissions (system directory or security policy)',
    registryWarn: 'Note: Could not update ~/.gemini/config/config.json automatically (symlink or read-only). Ensure plugins["obsidian-prism"].enabled is true.',
    shortcutsErr: 'Shortcut maintenance note (non-fatal): {error}',
    launcherLinux: 'Linux lossless launcher ready: {path} (1-click XDG launch without modifying Antigravity or app.asar).',
    launcherMac: 'macOS lossless launcher ready: {path} (pin to Dock for 1-click launch without modifying Antigravity.app).',
    launcherErr: '{os} launcher note (non-fatal): {error}',
    thoughtOff: 'Note: Thought Translator is OFF by default (0 B injected). Enable Machine or AI streaming mode in Settings -> Appearance -> Obsidian Prism.',
    thoughtOn: 'Thought Translator mode: {mode} (use the 1-click Diagnose bar in Settings if translation fails).',
    bareWarn: 'Action Required: Antigravity is currently running bare without --remote-debugging-port=0 (common after an in-app update). Close and relaunch Antigravity once via a patched shortcut or launcher to activate.',
    healthy: 'Status healthy. Run `node tools/install-plugin.cjs --status` anytime to verify.',
  },
  ja: {
    header: '================ Obsidian Prism インストール自己診断サマリー ================',
    prefix: '[JA] ',
    pluginDir: 'プラグインディレクトリ: {dir}',
    statusLine: 'デーモン: {daemon} | 接続ウィンドウ: {attached} | 思考翻訳: {thought} | 壁紙(Ch7): {wallpaper} | Watcher: {watcher}',
    daemonRunning: '稼働中 (PID {pid})',
    daemonStopped: '停止',
    ready: '準備完了',
    missing: '欠落',
    watcherInstalled: 'インストール済み',
    watcherNotInstalled: '未インストール',
    shortcuts: 'ショートカット --remote-debugging-port=0: 新規適用 {patched} 件、設定済み {already} 件{shadowPart}{skippedPart}。',
    shadowPart: '（XDG シャドウ上書き {count} 件を含む・root 不要・アンインストール時自動復元）',
    skippedPart: '、権限不足で {count} 件スキップ',
    registryWarn: '注意: ~/.gemini/config/config.json を自動更新できませんでした。plugins["obsidian-prism"].enabled が true か確認してください。',
    shortcutsErr: 'ショートカット保守メモ（非致命的）: {error}',
    launcherLinux: 'Linux 無損失デスクトップランチャー準備完了: {path}（app.asar 無改変）。',
    launcherMac: 'macOS 無損失ランチャー準備完了: {path}（Dock に固定してワンクリック起動可）。',
    launcherErr: '{os} ランチャーメモ（非致命的）: {error}',
    thoughtOff: '補足: 思考プロセス翻訳は既定でオフ (0 B) です。設定 -> 外観 -> Obsidian Prism から有効化できます。',
    thoughtOn: '思考プロセス翻訳モード: {mode}（問題時は設定のワンクリック診断をご利用ください）。',
    bareWarn: '要対応: Antigravity が --remote-debugging-port=0 なしで起動中です。一度終了し、修正済みショートカットまたはランチャーから再起動してください。',
    healthy: '正常です。`node tools/install-plugin.cjs --status` でいつでも状態を確認できます。',
  },
  de: {
    header: '================ Obsidian Prism Selbsttest-Zusammenfassung ================',
    prefix: '[DE] ',
    pluginDir: 'Plugin-Verzeichnis: {dir}',
    statusLine: 'Daemon: {daemon} | Verbundene Fenster: {attached} | Übersetzer: {thought} | Hintergrund(Ch7): {wallpaper} | Watcher: {watcher}',
    daemonRunning: 'aktiv (PID {pid})',
    daemonStopped: 'gestoppt',
    ready: 'bereit',
    missing: 'fehlt',
    watcherInstalled: 'installiert',
    watcherNotInstalled: 'nicht installiert',
    shortcuts: 'Verknüpfungen --remote-debugging-port=0: {patched} ergänzt, {already} bereits bereit{shadowPart}{skippedPart}.',
    shadowPart: ' (inkl. {count} XDG-Benutzer-Override(s), ohne Root, bei Deinstallation rückgängig)',
    skippedPart: ', {count} wegen fehlender Rechte übersprungen',
    registryWarn: 'Hinweis: ~/.gemini/config/config.json konnte nicht automatisch aktualisiert werden. Prüfe, ob plugins["obsidian-prism"].enabled auf true steht.',
    shortcutsErr: 'Verknüpfungshinweis (nicht kritisch): {error}',
    launcherLinux: 'Verlustfreier Linux-Starter bereit: {path} (ohne Änderung an Antigravity oder app.asar).',
    launcherMac: 'Verlustfreier macOS-Starter bereit: {path} (für 1-Klick-Start ins Dock ziehen).',
    launcherErr: '{os}-Starter-Hinweis (nicht kritisch): {error}',
    thoughtOff: 'Hinweis: Die Gedankenübersetzung ist standardmäßig aus (0 B). Aktiviere sie unter Einstellungen -> Erscheinungsbild -> Obsidian Prism.',
    thoughtOn: 'Gedankenübersetzungsmodus: {mode} (bei Problemen 1-Klick-Diagnose in den Einstellungen nutzen).',
    bareWarn: 'Aktion erforderlich: Antigravity läuft ohne --remote-debugging-port=0. Schließe es und starte es einmal über eine aktualisierte Verknüpfung neu.',
    healthy: 'Status in Ordnung. Mit `node tools/install-plugin.cjs --status` jederzeit erneut prüfbar.',
  },
});

function buildLocaleSummaryLines(lang, ctx, includePrefix) {
  const d = INSTALL_SUMMARY_I18N[lang] || INSTALL_SUMMARY_I18N.en;
  const p = includePrefix ? d.prefix : '';
  const daemonText = ctx.daemonAlive ? formatTemplate(d.daemonRunning, { pid: ctx.daemonPid }) : d.daemonStopped;
  const shadowPart = ctx.shadowCount > 0 ? formatTemplate(d.shadowPart, { count: ctx.shadowCount }) : '';
  const skippedPart = ctx.skippedCount > 0 ? formatTemplate(d.skippedPart, { count: ctx.skippedCount }) : '';
  const lines = [
    p + formatTemplate(d.pluginDir, { dir: ctx.targetDir }),
    p + formatTemplate(d.statusLine, {
      daemon: daemonText,
      attached: ctx.attachedCount,
      thought: ctx.hasThoughtTranslator ? d.ready : d.missing,
      wallpaper: ctx.hasWallpaperChannel ? d.ready : d.missing,
      watcher: ctx.watcherInstalled ? d.watcherInstalled : d.watcherNotInstalled,
    }),
    p + formatTemplate(d.shortcuts, {
      patched: ctx.patchedCount,
      already: ctx.alreadySetCount,
      shadowPart,
      skippedPart,
    }),
  ];
  if (ctx.registrySynced === false) {
    lines.push(p + d.registryWarn);
  }
  if (ctx.shortcutsError) {
    lines.push(p + formatTemplate(d.shortcutsErr, { error: ctx.shortcutsError }));
  }
  if (ctx.launcherCreated && ctx.launcherPath) {
    lines.push(p + formatTemplate(ctx.isLinuxLauncher ? d.launcherLinux : d.launcherMac, { path: ctx.launcherPath }));
  }
  if (ctx.launcherError) {
    lines.push(p + formatTemplate(d.launcherErr, { os: ctx.isLinuxLauncher ? 'Linux' : 'macOS', error: ctx.launcherError }));
  }
  lines.push(
    p + (ctx.thoughtMode === 'off' ? d.thoughtOff : formatTemplate(d.thoughtOn, { mode: ctx.thoughtMode }))
  );
  lines.push(p + (ctx.needsRelaunch ? d.bareWarn : d.healthy));
  return lines;
}

function formatInstallSelfCheckSummaryLocalized(res, opts = {}) {
  const sc = (res && res.selfCheck) || {};
  const ctx = {
    targetDir: res?.targetDir || opts?.defaultTargetDir || '',
    daemonAlive: Boolean(res?.daemon?.pidVerified || res?.daemon?.started),
    daemonPid: res?.daemon?.pid || '?',
    patchedCount: Array.isArray(res?.shortcuts?.patched) ? res.shortcuts.patched.length : 0,
    alreadySetCount: Array.isArray(res?.shortcuts?.alreadySet) ? res.shortcuts.alreadySet.length : 0,
    skippedCount: Array.isArray(res?.shortcuts?.skipped) ? res.shortcuts.skipped.length : 0,
    shadowCount: Array.isArray(res?.shortcuts?.shadowCreated) ? res.shortcuts.shadowCreated.length : 0,
    attachedCount: Array.isArray(res?.live?.attachedPages) ? res.live.attachedPages.length : 0,
    hasThoughtTranslator: Boolean(sc.hasThoughtTranslator),
    hasWallpaperChannel: Boolean(sc.hasWallpaperChannel),
    watcherInstalled: Boolean(sc.watcherInstalled),
    thoughtMode: sc.thoughtTranslateMode || 'off',
    isLinuxLauncher: Boolean(res?.launcher?.desktopPath),
    launcherCreated: Boolean(res?.launcher?.created),
    launcherPath: res?.launcher?.desktopPath || res?.launcher?.appPath || null,
    launcherError: res?.launcher?.error || '',
    shortcutsError: res?.shortcuts?.error || '',
    registrySynced: res?.registrySynced,
    needsRelaunch: Boolean(sc.bareAntigravityRunning || sc.needsHostRelaunch),
  };

  const envObj = opts && opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const explicitLang =
    (typeof opts?.lang === 'string' && opts.lang.trim()) ||
    (typeof opts?.locale === 'string' && opts.locale.trim()) ||
    (typeof res?.lang === 'string' && res.lang.trim()) ||
    (typeof envObj?.AG_PRISM_LANG === 'string' && envObj.AG_PRISM_LANG.trim()) ||
    '';
  const hasExplicitEnv = Boolean(opts && opts.env && typeof opts.env === 'object');
  const shouldSingleLocale = Boolean(explicitLang || opts?.autoLocale || hasExplicitEnv);

  if (shouldSingleLocale) {
    const lang = explicitLang
      ? resolveServiceLocale({ lang: explicitLang, env: envObj, systemLocale: opts?.systemLocale }, 'en')
      : detectSystemServiceLocale({ env: envObj, systemLocale: opts?.systemLocale, fallback: 'en' });
    const d = INSTALL_SUMMARY_I18N[lang] || INSTALL_SUMMARY_I18N.en;
    return [
      '',
      d.header,
      ...buildLocaleSummaryLines(lang, ctx, false),
      '==================================================================================',
    ].join('\n');
  }

  // 无参数兼容模式：同时输出完整的中文与英文自检摘要（补齐所有 EN 缺失条目，兼容既有测试）
  return [
    '',
    '================ Obsidian Prism 安装自检摘要 / Self-Check Summary ================',
    ...buildLocaleSummaryLines('zh-CN', ctx, true),
    ...buildLocaleSummaryLines('en', ctx, true),
    '==================================================================================',
  ].join('\n');
}

module.exports = {
  INSTALL_SUMMARY_I18N,
  formatInstallSelfCheckSummaryLocalized,
};
