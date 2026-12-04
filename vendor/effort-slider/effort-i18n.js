// Obsidian Prism — Effort Slider Settings 4-Locale Dictionary (UMD, 0 CJK in non-CJK locales)
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && typeof module.exports === 'object') module.exports = api;
  if (root && typeof root === 'object') root.__agEffortSliderI18n = api;
  if (typeof globalThis === 'object' && globalThis) globalThis.__agEffortSliderI18n = api;
  if (typeof window === 'object' && window) window.__agEffortSliderI18n = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var KEYS = [
    'motionLbl', 'fastLbl', 'fastHint', 'quickLbl', 'quickHint', 'fullLbl', 'fullHint',
    'ticksLbl', 'hiLbl', 'hiHint', 'dimLbl', 'dimHint', 'hidLbl', 'hidHint',
    'copyBtn', 'copiedBtn', 'resetBtn', 'closeBtn',
  ];

  function pack(vals) {
    var out = {};
    for (var i = 0; i < KEYS.length; i += 1) out[KEYS[i]] = vals[i];
    return Object.freeze(out);
  }

  var EFFORT_SETTINGS_I18N = Object.freeze({
    'zh-CN': pack([
      '动画效果',
      '快速动画', '拨过 1/3 即切档 · ~70ms 快速吸附',
      '简洁动画', '无过渡 · 直接跳档',
      '完整动画', '匀变速追赶 + 星尘渐亮',
      '已到达档位的刻度点',
      '亮白显示', '默认 · 已滑过档位高亮',
      '与未到达同色', '所有刻度点保持柔和半透明',
      '隐藏', '不显示任何刻度点',
      '复制诊断', '已复制', '恢复默认', '关闭',
    ]),
    en: pack([
      'Animation',
      'Fast', 'Snaps after 1/3 travel (~70ms)',
      'Instant', 'No transition, immediate jump',
      'Full', 'Smooth physics catch-up + starfield',
      'Reached Tick Marks',
      'Bright', 'Default: highlight reached ticks',
      'Muted', 'Keep all ticks softly muted',
      'Hidden', 'Hide all tick marks',
      'Copy Debug', 'Copied', 'Reset', 'Close',
    ]),
    ja: pack([
      'アニメーション',
      '高速', '1/3 で素早く吸着 (~70ms)',
      '即時', 'トランジションなしで即切替',
      'フル', '滑らかな物理追従 + スターダスト',
      '到達済み目盛り',
      'ハイライト', '既定 · 到達済み目盛りを強調表示',
      '控えめ', 'すべての目盛りを半透明で統一',
      '非表示', '目盛りを表示しない',
      '診断コピー', 'コピー済', 'リセット', '閉じる',
    ]),
    de: pack([
      'Animation',
      'Schnell', 'Rastet nach 1/3 Weg ein (~70 ms)',
      'Sofort', 'Ohne Übergang, direkter Sprung',
      'Voll', 'Sanfte Physik + Sternenstaub',
      'Erreichte Skalenpunkte',
      'Hell', 'Standard: erreichte Punkte hervorheben',
      'Dezent', 'Alle Punkte einheitlich dezent',
      'Ausblenden', 'Alle Skalenpunkte ausblenden',
      'Diagnose', 'Kopiert', 'Zurücksetzen', 'Schließen',
    ]),
  });

  function getPack(lang) {
    return EFFORT_SETTINGS_I18N[lang] || EFFORT_SETTINGS_I18N.en;
  }

  return Object.freeze({
    EFFORT_SETTINGS_I18N: EFFORT_SETTINGS_I18N,
    getPack: getPack,
  });
});
