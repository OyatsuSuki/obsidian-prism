// Upstream: ATtacK030130/antigrative-dashboard v0.9.1 (MIT License — Copyright (c) 2026 AG Pulse contributors)
// Integrated & adapted for Obsidian Prism under GPL-3.0-only compatibility terms.
// Isolated default data directory: ~/.gemini/antigravity/sidecar_data/obsidian-prism/telemetry (never collides with external antigravity-pulse).
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

export function platformPaths({ platform = process.platform, home = homedir(), env = process.env, dataDir = null } = {}) {
  let config, local;
  if (platform === 'win32') {
    config = env.APPDATA || join(home, 'AppData', 'Roaming');
    local = env.LOCALAPPDATA || join(home, 'AppData', 'Local');
  } else if (platform === 'darwin') {
    config = local = join(home, 'Library', 'Application Support');
  } else if (platform === 'linux') {
    config = env.XDG_CONFIG_HOME || join(home, '.config');
    local = env.XDG_DATA_HOME || join(home, '.local', 'share');
  } else throw new Error('Supported platforms: Windows, Linux, macOS');
  const settings = join(local, 'AntigravityPulse', 'settings.json');
  let saved = {};
  try { saved = JSON.parse(readFileSync(settings, 'utf8').replace(/^\uFEFF/, '')); } catch {}
  const profile = env.AG_PULSE_PROFILE || (typeof saved.profile === 'string' ? saved.profile : null) || join(config, 'Antigravity');
  const profileLog = join(profile, 'logs', 'language_server.log');
  const log = env.AG_PULSE_LOG || (platform === 'darwin' ? join(home, 'Library', 'Logs', 'Antigravity', 'language_server.log') : profileLog);
  const isolatedData =
    dataDir ||
    env.OBSIDIAN_PRISM_TELEMETRY_DIR ||
    join(home, '.gemini', 'antigravity', 'sidecar_data', 'obsidian-prism', 'telemetry');
  return {
    profile,
    log,
    logCandidates: env.AG_PULSE_LOG
      ? [log]
      : [...new Set([log, profileLog, ...(platform === 'win32' ? [join(home, '.gemini', 'antigravity', 'logs', 'language_server.log')] : [])])],
    settings,
    pluginConfig: join(home, '.gemini', 'config', 'config.json'),
    data: isolatedData,
  };
}
