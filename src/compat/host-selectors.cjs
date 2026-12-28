// Antigravity 宿主 UI 弹性选择器契约注册表（L0 纯数据与只读求值叶子模块，0 副作用、0 外部依赖）
'use strict';

const CONTRACT_TIERS = Object.freeze({ CRITICAL: 'critical', MAJOR: 'major', OPTIONAL: 'optional' });
const PROBE_STATUSES = Object.freeze({ OK: 'OK', DEGRADED: 'DEGRADED', FALLBACK_ONLY: 'FALLBACK_ONLY', BROKEN_CRITICAL: 'BROKEN_CRITICAL' });

const mkContract = (id, tier, scope, sinceHostVersion, affectedModules, primary, fallback, structural) =>
  Object.freeze({
    id,
    tier,
    scope,
    sinceHostVersion,
    affectedModules: Object.freeze(affectedModules),
    primary: Object.freeze({ selector: primary[0], description: primary[1] }),
    fallback: Object.freeze({ selector: fallback[0], description: fallback[1] }),
    structural: Object.freeze({ selector: structural[0], description: structural[1], fragile: true }),
  });

// 核心宿主 UI 契约：主锚点（稳定 data-testid/role）-> 语义降级（.agy-*）-> 结构兜底（标注 fragile: true）
const HOST_SELECTOR_CONTRACTS = Object.freeze([
  mkContract(
    'sidebarSplit', 'critical', 'shell', '2.33.0',
    ['src/frontend/style.css', 'src/frontend/ui-runtime.js', 'src/frontend/host-workbench-enhancer.js'],
    ['[data-testid="sidebar-split"]', '主侧栏分屏容器稳定测试锚点'],
    ['[data-testid="conversation-list-sidebar"], .agy-shell [data-testid="sidebar-sash"]', '会话列表侧栏或分屏拖拽条语义锚点'],
    ['.agy-shell aside, .agy-shell nav', '侧栏结构标签兜底']
  ),
  mkContract(
    'hoverCardPortal', 'optional', 'overlay', '2.34.0',
    ['src/frontend/style.css', 'src/frontend/ui-runtime.js'],
    ['[data-hover-card-popup]', '宿主 HoverCard 弹层'],
    ['.agy-overlay[role="tooltip"]', '宿主提示浮层'],
    ['[data-radix-popper-content-wrapper] [role="tooltip"]', 'Radix 提示浮层结构兜底']
  ),
  mkContract(
    'modelSelectorTrigger', 'critical', 'conversation', '2.33.0',
    ['src/frontend/ui-runtime.js', 'src/frontend/model-glyph-crystal.js', 'vendor/effort-slider/slider-coexist.js'],
    ['[data-testid="model-selector-trigger"]', '模型切换触发按钮稳定锚点'],
    ['button[aria-haspopup="menu"][aria-label*="model" i], button[aria-haspopup="listbox"][aria-label*="model" i], button[aria-label^="选择模型"], button[aria-label^="選擇模型"]', '模型触发按钮 ARIA 兜底'],
    ['.agy-composer-footer button[aria-expanded]', '输入区底栏展开按钮结构兜底']
  ),
  mkContract(
    'modelSelectorIcon', 'optional', 'conversation', '2.38.0',
    ['src/frontend/model-glyph-crystal.js', 'src/frontend/style.css'],
    ['[data-testid="model-selector-icon"]', '宿主 v2.38 原生模型彩色品牌图标锚点'],
    ['[data-testid="model-selector-trigger"] img[data-icon]', '触发器内品牌图语义兜底'],
    ['[data-testid="model-selector-trigger"] > img:first-of-type', '触发器首图结构兜底']
  ),
  mkContract(
    'modelSelectorPanel', 'optional', 'overlay', '2.33.0',
    ['src/frontend/style.css', 'src/frontend/ui-runtime.js', 'src/frontend/model-glyph-crystal.js'],
    ['[data-testid="model-selector-panel"]', '模型选择浮层面板稳定锚点'],
    ['[role="listbox"][aria-label*="model" i], .agy-fastpick', '模型列表角色或快速选择浮层语义类'],
    ['[data-radix-popper-content-wrapper] [role="menu"]', 'Radix 弹出菜单结构兜底']
  ),
  mkContract(
    'modelQuotaPanel', 'optional', 'overlay', '2.43.1',
    ['vendor/pulse-dashboard/quota-pace-view.js', 'vendor/pulse-dashboard/telemetry-bar.js'],
    ['[data-testid="model-quota-panel"]', '模型用量面板'],
    ['[data-testid="model-selector-panel"] .agy-overlay [role="group"]', '模型选择器内的配额分组'],
    ['[data-testid="model-selector-panel"] .agy-overlay .col-span-2', '用量浮层中的重置倒计时']
  ),
  mkContract(
    'composerFooter', 'major', 'conversation', '2.38.0',
    ['src/frontend/style.css', 'src/frontend/ui-runtime.js', 'vendor/pulse-dashboard/telemetry-bar.js', 'vendor/effort-slider/slider-coexist.js'],
    ['.agy-composer-footer', '输入编排器底部操作栏稳定锚点'],
    ['[data-testid="input-box-bottom-toolbar"], [data-testid="agent-input-box"] footer, [data-testid="composer-footer"], [data-testid="agent-input-footer"]', '输入底栏工具条、footer 子节点或旧版锚点'],
    ['[data-testid="agent-input-box"] > div:last-child button', '输入框末位子容器结构兜底']
  ),
  mkContract(
    'contextUsageIndicator', 'major', 'conversation', '2.38.0',
    ['vendor/pulse-dashboard/telemetry-bar.js', 'src/frontend/style.css'],
    ['[data-testid="context-usage-indicator"]', '宿主 v2.38 原生上下文与双窗口用量指示器圆环'],
    ['.agy-composer-footer button[aria-label*="Context window" i]', '底栏上下文圆环 ARIA 语义兜底'],
    ['.agy-composer-footer button[aria-haspopup="dialog"]', '底栏弹窗按钮结构兜底']
  ),
  mkContract(
    'composerEditor', 'critical', 'conversation', '2.33.0',
    ['src/frontend/style.css', 'src/frontend/ui-runtime.js', 'src/frontend/smooth-caret.js', 'vendor/prompt-suggester/suggester-client.js'],
    ['[data-testid="agent-input-box"] [contenteditable="true"]', '对话输入框可编辑区'],
    ['.agy-composer [contenteditable="true"], [role="textbox"][contenteditable="true"]', '富文本可编辑区语义兜底'],
    ['[data-testid="agent-input-box"]', '仅命中输入框容器']
  ),
  mkContract(
    'conversationView', 'critical', 'conversation', '2.33.0',
    ['src/frontend/style.css', 'src/frontend/ui-runtime.js', 'src/frontend/stream-choreography.js', 'src/frontend/conv-aura.js', 'vendor/omni-viewer/omni-client.js'],
    ['[data-testid="conversation-view"]', '主对话流容器'],
    ['.agy-conversation:not([data-testid="conversation-row-sidebar"]), [data-testid="chat-panel"]', '对话流语义类'],
    ['[data-testid="overview-panel-host"] > [data-cascade-id]:not([data-testid="conversation-row-sidebar"])', '主对话区直属会话容器']
  ),
  mkContract(
    'autoscrollViewport', 'major', 'conversation', '2.34.0',
    ['src/frontend/style.css', 'src/frontend/ui-runtime.js', 'src/frontend/host-workbench-enhancer.js'],
    ['[data-testid="autoscroll-viewport"]', '对话自动滚动视口稳定锚点'],
    ['.agy-scroll-viewport, [data-testid="conversation-view"] [data-radix-scroll-area-viewport]', 'Radix 滚动视口或语义类'],
    ['[data-testid="conversation-view"] .overflow-y-auto', 'Tailwind 纵滚类结构兜底']
  ),
  mkContract(
    'overviewPanelHost', 'major', 'conversation', '2.34.0',
    ['src/frontend/style.css', 'src/frontend/ui-runtime.js', 'vendor/omni-viewer/omni-client.js'],
    ['[data-testid="overview-panel-host"], [data-testid="overview-panel"]', '右侧概览/辅助宿主面板锚点'],
    ['[data-testid="aux-pane-split"], [data-testid="overview-panel-host-sibling"]', '辅助分屏或兄弟容器锚点'],
    ['.agy-shell aside:last-of-type', '外壳尾部侧栏结构兜底']
  ),
  mkContract(
    'chatBackdropChain', 'critical', 'shell', '2.33.0',
    ['src/frontend/style.css', 'src/frontend/ui-runtime.js', 'src/frontend/home-ripple-host.js', 'src/frontend/conv-aura.js'],
    ['.agy-shell', '宿主最外层背景链根壳体'],
    ['body.theme-standalone', 'Standalone 根主题宿主类'],
    ['.agy-layout-vars', '布局变量承载节点兜底']
  ),
  mkContract(
    'stepPlan', 'optional', 'overlay', '2.34.0',
    ['src/frontend/style.css', 'src/frontend/ui-runtime.js', 'vendor/thought-translator/thought-client.js'],
    ['[data-testid="step-plan-chip"]', '任务计划摘要'],
    ['[data-testid="step-plan"], [data-testid="agent-plan-card"], [data-testid="step-plan-item"]', '旧版任务计划卡片或步骤'],
    ['[data-testid="conversation-view"] [data-testid*="plan-step"]', '会话内计划步骤兜底']
  ),
  mkContract(
    'thinkingTrigger', 'optional', 'conversation', '2.42.0',
    ['src/frontend/style.css', 'src/frontend/ui-runtime.js', 'vendor/thought-translator/thought-client.js'],
    ['[data-testid="thinking-collapsible-trigger"]', '思考折叠按钮'],
    ['[data-testid*="thought"][aria-expanded]', '思考展开按钮'],
    ['[data-testid="conversation-view"] button[data-testid*="thinking"]', '会话内思考按钮兜底']
  ),
  mkContract(
    'mainContentBody', 'critical', 'shell', '2.33.0',
    ['src/frontend/style.css', 'src/frontend/ui-runtime.js', 'src/frontend/home-studio-panel.js', 'src/frontend/host-workbench-enhancer.js'],
    ['[data-main-content-body]', '主工作区内容主体'],
    ['[data-testid="main-content-body"]', '旧版主工作区内容主体'],
    ['.agy-shell [data-testid="overview-panel-host"] > .flex-1:first-child', '概览面板内主内容区兜底']
  ),
]);

function safeQueryAll(doc, selector) {
  if (!doc || typeof doc.querySelectorAll !== 'function' || !selector) return [];
  try {
    const list = doc.querySelectorAll(selector);
    return list ? Array.from(list) : [];
  } catch { return []; }
}

function inspectMatchGeometry(nodes) {
  let visibleCount = 0;
  let sampleRect = null;
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    if (!el || typeof el.getBoundingClientRect !== 'function') continue;
    try {
      const r = el.getBoundingClientRect();
      if (!r || typeof r.width !== 'number' || typeof r.height !== 'number') continue;
      if (r.width > 0 && r.height > 0) {
        visibleCount += 1;
        if (!sampleRect) {
          sampleRect = { x: Math.round(r.x || r.left || 0), y: Math.round(r.y || r.top || 0), width: Math.round(r.width), height: Math.round(r.height) };
        }
      }
    } catch {}
  }
  return { visibleCount, sampleRect };
}

// 纯只读评估器：仅调用 querySelectorAll 与可选 getBoundingClientRect，零 DOM 写入、零点击、零副作用
function evaluateSelectorsInDoc(doc, opts = {}) {
  const contracts = Array.isArray(opts.contracts) ? opts.contracts : HOST_SELECTOR_CONTRACTS;
  let shellOnly = !opts.strictAll && opts.snapshotShellOnly === true;
  if (opts.autoDetect && !opts.strictAll && !shellOnly) {
    const view = contracts.find((c) => c.id === 'conversationView');
    const mounted = view && [view.primary, view.fallback, view.structural].some((layer) => safeQueryAll(doc, layer?.selector).length);
    shellOnly = !mounted && !safeQueryAll(doc, '[data-testid="autoscroll-viewport"]').length &&
      (safeQueryAll(doc, '.agy-home').length > 0 || !safeQueryAll(doc, '[data-testid="agent-input-box"], [data-testid="model-selector-trigger"]').length);
  }
  const results = [];
  let primary = 0, fallback = 0, structural = 0, missing = 0, deferred = 0, brokenCritical = 0, missingMajor = 0, degradedCore = 0;

  for (let i = 0; i < contracts.length; i++) {
    const c = contracts[i];
    const pNodes = safeQueryAll(doc, c.primary?.selector);
    // 2.43 home retains an auxiliary split even when the overview host is unmounted.
    const deferOverview = shellOnly && c.id === 'overviewPanelHost';
    const fNodes = deferOverview || pNodes.length ? [] : safeQueryAll(doc, c.fallback?.selector);
    const sNodes = deferOverview || pNodes.length || fNodes.length ? [] : safeQueryAll(doc, c.structural?.selector);

    let matchedLayer = 'none', matchedNodes = [], status = 'MISSING', fragile = false, matchedSelector = '';
    if (pNodes.length > 0) {
      matchedLayer = 'primary'; matchedNodes = pNodes; status = 'OK'; matchedSelector = c.primary.selector; primary += 1;
    } else if (fNodes.length > 0) {
      matchedLayer = 'fallback'; matchedNodes = fNodes; status = 'FALLBACK_ONLY'; matchedSelector = c.fallback.selector; fallback += 1;
      if (c.tier === 'critical' || c.tier === 'major') degradedCore += 1;
    } else if (sNodes.length > 0) {
      matchedLayer = 'structural'; matchedNodes = sNodes; status = 'FALLBACK_ONLY'; fragile = c.structural?.fragile !== false;
      matchedSelector = c.structural.selector; structural += 1;
      if (c.tier === 'critical' || c.tier === 'major') degradedCore += 1;
    } else if ((shellOnly && c.scope !== 'shell') || (!opts.strictAll && c.tier === 'optional')) {
      status = 'DEFERRED_DYNAMIC'; deferred += 1;
    } else {
      status = c.tier === 'critical' ? 'BROKEN_CRITICAL' : 'MISSING'; missing += 1;
      if (c.tier === 'critical') brokenCritical += 1;
      if (c.tier === 'major') missingMajor += 1;
    }

    const geom = inspectMatchGeometry(matchedNodes);
    results.push({
      id: c.id, tier: c.tier, scope: c.scope || 'shell', status, matchedLayer, fragile,
      count: matchedNodes.length, visibleCount: geom.visibleCount, sampleRect: geom.sampleRect,
      sinceHostVersion: c.sinceHostVersion,
      affectedModules: Array.isArray(c.affectedModules) ? [...c.affectedModules] : [],
      matchedSelector,
    });
  }

  const overallStatus =
    brokenCritical > 0 ? PROBE_STATUSES.BROKEN_CRITICAL :
    missingMajor > 0 ? PROBE_STATUSES.DEGRADED : degradedCore > 0 ? PROBE_STATUSES.FALLBACK_ONLY : PROBE_STATUSES.OK;

  return {
    overallStatus,
    mode: shellOnly ? 'shell-snapshot' : 'strict',
    total: contracts.length,
    counts: { primary, fallback, structural, missing, deferred, brokenCritical, missingMajor },
    results,
  };
}

// 生成在运行中 Antigravity 主窗口通过 CDP Runtime.evaluate 执行的纯只读探针表达式（零点击、零写入、零副作用）
function buildLiveProbeExpression(contracts = HOST_SELECTOR_CONTRACTS, opts = {}) {
  // 在宿主与快照中复用同一只读求值器，避免两套判定逻辑漂移。
  const options = { contracts, autoDetect: true, snapshotShellOnly: opts.snapshotShellOnly, strictAll: opts.strictAll };
  return `(() => {
  const PROBE_STATUSES = ${JSON.stringify(PROBE_STATUSES)};
  ${safeQueryAll}
  ${inspectMatchGeometry}
  ${evaluateSelectorsInDoc}
  const report = evaluateSelectorsInDoc(document, ${JSON.stringify(options)});
  return {
    ...report, mode: report.mode === 'strict' ? 'live' : 'live-shell',
    host: {
      title: String(document.title || ''), protocol: String(location && location.protocol || ''),
      userAgent: typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '',
      prismVersion: document.documentElement ? String(document.documentElement.getAttribute('data-ag-prism') || '') : '',
    },
  };
})()`;
}

// 跨模块交互与侧栏滚动选择器共享契约（@host-compat，与 ui-runtime / mascot-hop-transition / host-workbench-enhancer / permission-icons 对齐）
const HOST_INTERACTION_SELECTORS = Object.freeze({
  runningItemsCard: '[data-testid="running-items-card"]',
  takeoverCard: '[data-testid="interaction-takeover-card"]',
  takeoverFrame: '.agy-takeover-frame',
  sideQuestionPanel: '[data-testid="side-question-panel"]',
  takeoverSurface: '[data-testid="interaction-takeover-card"], .agy-takeover-frame, [data-testid="side-question-panel"]',
  subagentConversation: '[data-testid="subagent-tab-conversation"]',
  sideQuestionConversation: '[data-testid="side-question-tab-conversation"], [data-testid="side-question-conversation"]',
  sideQuestionTabConversation: '[data-testid="side-question-tab-conversation"]',
  scrollToBottomButton: '.agy-scroll-bottom',
  autoscrollOverlayHost: '[data-autoscroll-overlay-host]',
  auxPaneSplit: '[data-testid="aux-pane-split"]',
  // 本地权限触发器与弹出菜单（style.css / host-workbench-enhancer / permission-icons 共享）
  inputBoxBottomToolbar: '[data-testid="input-box-bottom-toolbar"]',
  permissionsGlobalSettingsOption: '[data-testid="permissions-use-global-settings"], [data-testid="permissions-global-settings-option"]',
  permissionsSelectorTrigger: '[data-testid="permissions-selector-trigger"]',
  permissionsMenu: '[data-testid="permissions-menu"]',
  permissionsPresetOption: '[data-testid^="permissions-preset-option-"]',
});

module.exports = {
  CONTRACT_TIERS,
  PROBE_STATUSES,
  HOST_SELECTOR_CONTRACTS,
  HOST_INTERACTION_SELECTORS,
  evaluateSelectorsInDoc,
  buildLiveProbeExpression,
};
