import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { checkVersionSync } from '../../scripts/bump-version.mjs';
import { WORKBENCH_I18N } from '../../vendor/omni-viewer/workbench-page.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const i18nCore = require(path.join(ROOT, 'src', 'frontend', 'i18n-core.js'));
const i18nLocales = require(path.join(ROOT, 'src', 'frontend', 'i18n-locales.js'));

const CANONICAL_4_LOCALES = ['zh-CN', 'en', 'ja', 'de'];
const NON_CJK_LOCALES = ['en', 'de'];
const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
const FORBIDDEN_TERM_RE = /八方旅人|octopath/i;

function listRepoFiles() {
  try {
    const out = execFileSync('git', ['ls-files'], {
      cwd: ROOT,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s && fs.existsSync(path.join(ROOT, s)));
  } catch {
    return [];
  }
}

test('Law 9a: Full 4-locale completeness (zh-CN/en/ja/de), 0 CJK in non-CJK locales, legacy zh-TW/yue->zh-CN and dropped->en migration', () => {
  // 1) Core i18n-core.js + i18n-locales.js
  assert.deepEqual(
    i18nCore.LANG_OPTIONS.map((o) => o.id),
    CANONICAL_4_LOCALES,
    'i18n-core LANG_OPTIONS must match the canonical 4 locales'
  );
  assert.equal(i18nCore.normalizeLanguage('yue', 'en'), 'zh-CN');
  assert.equal(i18nCore.normalizeLanguage('zh-yue', 'en'), 'zh-CN');
  assert.equal(i18nCore.normalizeLanguage('zh-TW', 'en'), 'zh-CN');
  assert.equal(i18nCore.normalizeLanguage('ko-KR', 'en'), 'en');
  assert.equal(i18nCore.normalizeLanguage('fr-FR', 'en'), 'en');
  assert.equal(i18nCore.normalizeLanguage('tr-TR', 'en'), 'en');

  const zhKeys = Object.keys(i18nLocales.getUiStrings('zh-CN'));
  for (const loc of CANONICAL_4_LOCALES) {
    const dict = i18nLocales.getUiStrings(loc);
    for (const k of zhKeys) {
      const rawVal = dict[k];
      const rendered = typeof rawVal === 'function' ? String(rawVal(3, 5)) : rawVal;
      assert.ok(typeof rendered === 'string' && rendered.length > 0, `i18n-locales[${loc}].${k} must be non-empty`);
      if (NON_CJK_LOCALES.includes(loc)) {
        assert.equal(
          CJK_RE.test(rendered),
          false,
          `i18n-locales[${loc}].${k} must contain 0 CJK chars: "${rendered}"`
        );
      }
    }
  }

  // 2) Omni Workbench 4-column table
  for (const [k, row] of Object.entries(WORKBENCH_I18N)) {
    assert.equal(row.length, CANONICAL_4_LOCALES.length, `WORKBENCH_I18N.${k} must have exactly 4 locale columns`);
    for (let i = 0; i < CANONICAL_4_LOCALES.length; i++) {
      const loc = CANONICAL_4_LOCALES[i];
      assert.ok(typeof row[i] === 'string' && row[i].length > 0, `WORKBENCH_I18N.${k}[${loc}] must be non-empty`);
      if (NON_CJK_LOCALES.includes(loc)) {
        assert.equal(CJK_RE.test(row[i]), false, `WORKBENCH_I18N.${k}[${loc}] must contain 0 CJK chars: "${row[i]}"`);
      }
    }
  }

  // 3) Workbench studio UI has no dropped locale dropdown options
  const studioHtml = fs.readFileSync(path.join(ROOT, 'workbench/studio.html'), 'utf8');
  for (const dropped of ['yue', 'zh-TW', 'ko', 'es', 'fr', 'tr']) {
    assert.equal(new RegExp(`value="${dropped}"`, 'i').test(studioHtml), false, `workbench/studio.html must not expose ${dropped} dropdown option`);
  }
});

test('Law 9b: Zero forbidden third-party game terms across all user-facing docs, metadata, UI copy, locales & src/', () => {
  const tracked = listRepoFiles();
  // Legacy internal physical filename & teardown global bridge symbols preserved solely for backward-compatible loading/cleanup
  const LEGACY_INTERNAL_SYMBOL_RE = /octopath-stage-webgl\.js|__agOctopath(?:StageWebGL|TavernAtlas)\b/g;
  const userFacingTargets = new Set([
    'README.md',
    'README.en.md',
    'CHANGELOG.md',
    'CITATION.cff',
    'package.json',
    'plugin.json',
    'src/frontend/i18n-core.js',
    'src/frontend/i18n-locales.js',
    'src/frontend/settings-panel.js',
    'src/frontend/ui-runtime.js',
    'src/frontend/home-studio-panel.js',
    'vendor/omni-viewer/workbench-page.mjs',
  ]);
  for (const rel of tracked) {
    if (
      rel.startsWith('src/') ||
      rel.startsWith('docs/') ||
      rel.startsWith('.github/') ||
      rel.startsWith('installer/') ||
      (rel.startsWith('vendor/host-i18n/') && rel.endsWith('.json')) ||
      (rel.startsWith('workbench/') && rel.endsWith('.html'))
    ) {
      userFacingTargets.add(rel);
    }
  }

  const hits = [];
  for (const rel of [...userFacingTargets].sort()) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    if (!/\.(?:md|json|mjs|cjs|js|html|cff|cs|swift|txt|yml|yaml|manifest)$/i.test(rel)) continue;
    const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      const scrubbed = line.replace(LEGACY_INTERNAL_SYMBOL_RE, '');
      if (FORBIDDEN_TERM_RE.test(scrubbed)) {
        hits.push(`${rel}:${idx + 1}: ${line.trim().slice(0, 100)}`);
      }
    });
  }

  assert.deepEqual(hits, [], `Forbidden terminology detected in user-facing/src files:\n${hits.join('\n')}`);
});

test('Law 3: Single version SSOT (package.json#version) matches all static anchors & CHANGELOG hygiene', () => {
  const result = checkVersionSync(ROOT);
  assert.equal(
    result.ok,
    true,
    `Version SSOT sync failed (${result.version}):\n${result.errors.join('\n')}`
  );
  assert.ok(result.checked.length >= 15, `Expected >= 15 version anchors verified, got ${result.checked.length}`);
});
