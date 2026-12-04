# ADR-007: Antigravity v2.38 Native UI Fusion, Aggressive Pruning & Root Convergence

- **Status**: Accepted
- **Date**: 2026-12-04
- **Branch**: `release/oyatsu`

## Context

Antigravity `v2.38.0` natively shipped several capabilities that Obsidian Prism previously maintained as custom injected DOM/WebGL layers:

1. Native brand model icons (`<img data-testid="model-selector-icon">`) in the model selector trigger and list (except `Orchestrator`).
2. Native composer-footer Context Window & Usage popover (`<button data-testid="context-usage-indicator">`) showing real Context Window breakdown (`Instructions and tools`, conversation, free) alongside 5-Hour & Weekly quota pools for Gemini and Claude/GPT.
3. Native sidebar navigation customization (`[data-testid="customize-sidebar-button"]`).
4. Native Chinese UI copy across many floating menus, tooltips, and popovers.

Keeping overlapping custom layers caused visual duplication (double brand icons, double context rings, redundant quota polling during active chats), high maintenance cost across 17 delayed channels and 9 locales, and DOM-mutation overhead on floating overlays.

## Decisions

1. **Native Model Icons + Orchestrator-Only Spark Glyph** (`src/frontend/model-glyph-crystal.js`, `src/frontend/style.css`):
   - Removed brand glyph injection for Gemini, Claude, OpenAI, DeepSeek, and ZCode; rely on native `[data-testid="model-selector-icon"]`.
   - Inject the minimal spark glyph only for `Orchestrator` (which has no native icon).
   - Adapted narrow footer collapse (`[data-t~="1"]`/`[data-t~="2"]`) and `mono` accent filter directly on `[data-testid="model-selector-icon"]`.

2. **Ch13 Telemetry Rewrite & Native Popover Fusion** (`vendor/pulse-dashboard/telemetry-bar.js`):
   - Deleted legacy `vial-core.js`, `pulse-vial-bridge.js`, `src/runtime/pulse-card-layout.js`, `vendor/pulse-dashboard/capsule-skin.js`, `vendor/pulse-dashboard/inline-fallback.js`, and config key `telemetryQuotaMode`.
   - Rewrote Ch13 as a clean, non-obfuscated, 0-`innerHTML` Shadow DOM footer bar (`< 25 KB` source, `< 18 KB` compiled) displaying only streaming session metrics (`speed` `tok/s`, `cache` `%`, optional `tokens`).
   - Disabled conversation-time quota polling (`includeQuota: false` in `MetricsStore.snapshot()`). Home Studio's Quotas tab still fetches quotas on demand (`includeQuota: true`), even when `telemetryModule === 'off'`.
   - Clicking the Prism footer bar opens Antigravity's native `[data-testid="context-usage-indicator"]` popover and appends a native-matched Prism section (`[data-ag-prism-native-telemetry="1"]`) displaying TTFT, live/peak `tok/s`, Cache %, Swarm/Subagent token share (when present), and a `/compact` quick-insert button when context `>= 80%`.

3. **Retired Redundant / High-Cost Channels (17 → 12)**:
   - Removed `sidebarNavFold`, Ch3 `sidebarStudio` (`vendor/sidebar-studio/`), Ch4.5 `swarmI18n`, Ch8 `periodicPicker` (`vendor/periodic-picker/`), Ch16 `contextMenu` (`context-menu-btw.js`), and Ch17 `projectPartitions` (`vendor/project-partitions/`).
   - Extracted `IsolatedHostI18nCoordinator` into `src/daemon/isolated-host-i18n.mjs` so Ch4 `hostI18n` `off`-mode isolated-world pause/resume remains intact without the deleted Swarm manager.

4. **Locale Narrowing (9 → 4 + `auto`) & Conservative Static-Shell Ch4 `host-i18n`**:
   - Narrowed all catalogs and schemas to `['zh-CN', 'en', 'ja', 'de']` + `'auto'` (migrating `zh-TW`/`zh-HK`/`zh-MO`/`yue` → `zh-CN`, and dropped locales → `en`).
   - Rewrote `vendor/host-i18n/host-i18n-runtime.js` from 3,069 lines down to ~530 lines (~21 KB) as a conservative static-shell whitelist: 0 `pointerenter`/`click`/`contextmenu` listeners, 0 `aria-label`/`title` mutations, never touches floating overlays/popovers/tooltips/menus/chat streams/user content; preserves WeakMap reversibility, `off`-mode reverse English restore, external-plugin yield, and blur hibernation.

5. **Architecture Consolidation & Root Convergence**:
   - Merged `src/runtime/settings-ext-beta4.js` and `src/runtime/i18n-ext-beta4.js` directly into `src/frontend/settings-panel.js` and `src/frontend/i18n-locales.js`.
   - Moved all 19 remaining root browser modules (`style.css` and 18 `.js` modules) into `src/frontend/`, leaving only `cdp.js`, `inject.js`, `remove.js`, and package metadata at the repository root.
   - Added `'.css'` to `SYNC_SRC_ALLOWED_EXTS` and registered all retired/moved paths in `DEFAULT_OBSOLETE_PATHS` for atomic 0-DIFF plugin upgrades.
   - Consolidated historical version-stamped wave tests into domain-named tests and locked `LEGACY_VERSIONED_TESTS` to empty.

## Consequences

- **Ch13 Telemetry** compiled payload shrank from ~115 KB to **~17.9 KB** (~84% smaller) with zero background quota RPCs during active conversations.
- **Ch4 `host-i18n-runtime.js`** shrank by ~83% and eliminated pointer/click hotpath listeners and floating-popover interference.
- **Repository Root** converged to 3 Node entry scripts + metadata, enforced permanently by `test/gates/repo-hygiene.test.mjs`.
- **Host Compatibility** (`src/compat/host-selectors.cjs`) explicitly locks `v2.38.0` contracts (`modelSelectorIcon`, `contextUsageIndicator`, `.agy-composer-footer`, `thinking-collapsible-trigger`).
