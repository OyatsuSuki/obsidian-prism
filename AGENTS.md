# AGENTS.md

Architectural, security, bundle-budget, i18n, and 300Hz UX invariants are enforced by `test/gates/*` (`npm run test:gates`) and domain tests (`npm test`). Convert recurring failure modes into executable tests rather than prose.

## Verification & Immutable Gates
- Run `npm run test:gates`, `npm run version:check`, and `npm test` before reporting code complete.
- Keep `test/gates/*` thresholds, ratchets, and assertions intact unless the human maintainer explicitly approves a change.

## Operational Boundaries (Outside Automated Tests)
- **Live delivery**: Keep repo status separate from live plugin hot-sync (preserve `config.json` SHA-256, clear `.bundle-cache`, restart `.daemon.pid`, rebuild C#/Swift binaries when `installer/` changes, and verify via live CDP + `scripts/probe-host-compat.mjs --live` + `scripts/profile-live-perf.mjs`).
- **Channel placement**: Keep `Ch1` (`src/frontend/ui-runtime.js`, `src/frontend/style.css`) byte-neutral; place feature code in its on-demand channel in `src/channels/registry.cjs`.
- **Host selectors**: Probe live/snapshot DOM with `scripts/probe-host-compat.mjs` before editing selectors; register shared anchors in `src/compat/host-selectors.cjs`.
- **Remote writes**: Obtain explicit maintainer approval before any `git push`, `git tag`, GitHub Release, or issue/PR write.
