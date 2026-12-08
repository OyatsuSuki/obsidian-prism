# Contributing to Obsidian Prism / 贡献指南

Before editing code or opening a PR, read [`AGENTS.md`](../AGENTS.md) and review the automated fitness gates in [`test/gates/`](../test/gates/).

## Requirements
- **Node.js >= 22.0.0** (0 external runtime npm dependencies; Node built-ins and standard Web APIs only).
- **4 Locales**: `zh-CN`, `en`, `ja`, `de` (+ `auto`), with 0 CJK in non-CJK locales.
- **On-Demand Channels**: Place new features in [`src/channels/registry.cjs`](../src/channels/registry.cjs) rather than inflating `Ch1`; disabled channels must have 0 compile, 0 inject, and 0 resident memory.
- **Tests**: Add tests to the matching domain file in `test/` (never `v1xx-*` or `issueXX-*`).

## Local Verification
```bash
npm run test:gates
npm run version:check
npm run test:fast
npm test
```

## Review & Safety Boundaries
- Never weaken `test/gates/*` assertions or minify readable source code to bypass bundle budgets.
- Never patch `app.asar`, open host SQLite databases, or introduce hidden PowerShell/WMI/COM patterns (see [`.github/SECURITY.md`](./SECURITY.md) and [`docs/CODE_SIGNING_POLICY.md`](../docs/CODE_SIGNING_POLICY.md)).
- Disclose AI assistance honestly in the PR description and personally verify every changed line.
