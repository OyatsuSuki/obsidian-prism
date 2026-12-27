# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

The import above holds the verification and approval rules. This file covers commands, architecture, and the places where the docs disagree with the code.

## Commands

Node.js >= 22, zero npm dependencies. There is no `npm install` step, no linter, and no transpile step; the gates take the place of lint.

```bash
npm run test:gates      # architecture/security/budget/i18n gates, a few seconds
npm run test:fast       # gates + domain tests, minus the slow suites listed in scripts/run-tests.mjs
npm test                # everything
npm run version:check   # every version anchor matches package.json

node --test test/telemetry-external.test.mjs                                    # one file
node --test --test-name-pattern="Law 4" test/gates/bundle-budget.test.mjs       # one test by name

npm run workbench       # offline preview at http://127.0.0.1:4321 (PORT overrides), no host app needed
npm run inject          # one-shot injection into a running Antigravity; no daemon, lost on reload
npm run install:plugin  # deploy to ~/.gemini/config/plugins/obsidian-prism and start the daemon
node tools/install-plugin.cjs --status
npm run compat:probe -- --live   # check host selectors against the running app

node scripts/bump-version.mjs <version> [--dry-run]   # rewrites all version anchors; CHANGELOG.md needs a matching "## [<version>]" heading
```

`install:plugin` and `inject` act on the user's live Antigravity. The deployed copy under `~/.gemini/config/plugins/` is separate from this checkout, so an edit here has no visible effect until it is deployed.

Some installer and Omni migration tests load files from an old commit (`5b4d1f10`), so the full suite needs unshallow git history.

## Architecture

Obsidian Prism restyles and extends the Antigravity desktop app (Electron) from outside. It never patches `app.asar`. A Node daemon connects to the host's loopback Chrome DevTools Protocol port, compiles the browser code into expression strings, and evaluates them in the host's pages.

**Compile (Node, `src/compiler/`, `src/channels/`).** `cdp.js` is a facade that wires the `src/` modules together and re-exports them; the daemon, `inject.js`, scripts, workbench, and tests all consume it. A custom in-repo compiler minifies, mangles, and packs sources into *channels*. Channel 1 is the always-injected core: `RUNTIME_PARTS` in `src/compiler/part-preprocess.cjs` (order matters) plus `style.css` and `step-expand.css`. The other channels (Ch2–Ch15 with gaps) are declared in `src/channels/registry.cjs`, each with its files, config keys, enable predicate, health probe, and byte budget. Caching, probing, and budgets derive from that registry, and a gate rejects parallel channel tables. Builders live in `src/channels/builders-*.cjs`; every channel also needs a teardown in `channel-teardowns.cjs` so it can be removed live.

**Deliver (Node, `src/daemon/`).** `sidecars/daemon/main.mjs` is a thin entry over `PrismDaemon` in `src/daemon/index.mjs`, which composes independent subsystems. `daemon-loop.mjs` discovers the port and watches config. `session-registry.mjs` and `session-fsm.mjs` track each window's state and a per-channel circuit breaker. `channel-orchestrator.mjs` and `channel-sync-engine.mjs` mount, refresh, and tear down channels, and `session-heal.mjs` re-injects whatever the health probe finds missing.

**Run (browser, `src/frontend/`, `src/runtime/`, `vendor/*`).** These files are plain scripts concatenated into a page, so they cannot `import` or use Node APIs. They use a UMD-style wrapper that publishes a global such as `window.__agPrism*` and also sets `module.exports`, which is how tests `require` them directly. `ui-runtime.js` orchestrates the lifecycle, and `src/runtime/dom-bus.js` is the shared DOM observer and scheduler.

**Call back (browser → daemon).** Page code reaches Node through CDP bindings named `__agPrism*`. `rpc-dispatcher.mjs` authenticates the calling frame and routes each call to a service. `vendor/` is misleadingly named: it holds feature code maintained here, some of it adapted from upstream projects, often with a browser client and its Node service side by side (`thought-client.js` / `translator-service.mjs`). Usage and quota data flow from `vendor/pulse-dashboard/sidecars/panel/` through `src/daemon/telemetry-*.mjs` to the telemetry bar and Home Studio.

Imports inside `src/` only point downward: `config`, `utils` → `cdp`, `compat`, `compiler`, `channels`, `security` → `platform` → `daemon`. `daemon` and `security` use `.mjs`; the other Node directories use `.cjs`, which must not `require()` an `.mjs` file because early Node 22 releases throw.

`installer/` holds separate native installers and watchers (C# for Windows, Swift for macOS) with their own CDP clients, so changes to injection, teardown, or the install manifest may need matching edits there. Linux uses `tools/install-plugin.cjs`.

## Changes that span several files

- **Config key**: define it in `src/config/schema.cjs` and add it to `config.example.json`. If users can set it in the UI, also add it to `PRISM_SETTINGS_SCHEMA` in `src/frontend/settings-panel.js`, with strings for all locales in `src/frontend/i18n-locales.js`. List it in the owning channel's `configKeys`.
- **Deleted or renamed shipped file**: add the old path to `DEFAULT_OBSOLETE_PATHS` in `src/platform/install-manifest.cjs`; otherwise upgrades leave the stale file on users' machines.
- **File size**: new source files are capped at 800 lines / 40 KB, and the large existing files have individual ceilings in `test/gates/architecture-fitness.test.mjs`. Several sit close to their ceiling or channel budget. The gate run prints current channel sizes on its `[bundle-budget]` lines. When something does not fit, move code into a new module or another channel; squeezing source into long lines is also gated.
- **New root file**: tracked root files are allowlisted in `test/gates/repo-hygiene.test.mjs`, so put new files in a subdirectory unless the maintainer approves an addition.
- **Tests**: extend the matching domain file in `test/`. Filenames starting with a version or issue number are rejected.

## Where the docs are stale

This branch line (`release/oyatsu`, versions `x.y.z-oyatsu.N`) is a trimmed fork. `README.md` and `docs/README.zh-CN.md` still describe upstream features that were removed here: 9 UI languages, 17 channels, the periodic model picker, Chat Mode (`sidebarStudio`), project partitions, and host i18n. The code has 4 locales (`zh-CN`, `en`, `ja`, `de`) and 11 on-demand channels. Trust the registry, the schema, and the gates over the README, and check `RETIRED_KEYS` in `src/compiler/bundle-cache.cjs` before reviving a setting while porting upstream commits.

The `origin` remote is upstream (`RMvdesi/obsidian-prism`) and `fork` is the maintainer's own repository (`OyatsuSuki/obsidian-prism`), so name the remote explicitly in any approved push.
