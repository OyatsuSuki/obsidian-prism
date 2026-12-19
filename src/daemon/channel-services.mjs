// Obsidian Prism 通道专属本地后端服务懒启停管理器（Omni / Thought / Wallpaper / Suggester，无原型 Mixin）
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { OmniServer } from '../../vendor/omni-viewer/omni-server.mjs';

export class ChannelServiceManager {
  constructor({
    rootDir = '',
    getCdp = () => null,
    log = () => {},
    onOmniServerStarted = null,
    omniExecHooks = null,
    thoughtService = null,
    wallpaperService = null,
    suggesterService = null,
  } = {}) {
    this._rootDir = rootDir;
    this._getCdp = getCdp;
    this._log = log;
    this._onOmniServerStarted = onOmniServerStarted;
    this._omniExecHooks = omniExecHooks;

    this._generation = 0;
    this._thoughtServicePromise = null;
    this.omniServer = null;
    this._omniServerPromise = null;
    this._lazyThoughtService = thoughtService;
    this._lazyWallpaperService = wallpaperService;
    this._wallpaperServicePromise = null;
    this._stopped = false;
    this._lazySuggesterService = suggesterService;
    this._suggesterServicePromise = null;
  }

  setRootDir(dir) {
    this._rootDir = dir;
  }

  markStarted() {
    this._stopped = false;
  }

  markStopping() {
    this._generation++;
    this._stopped = true;
    this._omniServerPromise = this._thoughtServicePromise = null;
    this._suggesterServicePromise = this._wallpaperServicePromise = null;
  }

  async _ensure(field, pending, create) {
    if (this._stopped) return null;
    if (this[field]) return this[field];
    if (this[pending]) return this[pending];
    const generation = this._generation;
    const task = Promise.resolve().then(create).then(async service => {
      if (this._generation !== generation || this[pending] !== task) {
        await dispose(service);
        return null;
      }
      this[field] = service;
      if (field === 'omniServer') this._onOmniServerStarted?.(service);
      return service;
    });
    this[pending] = task;
    try { return await task; }
    finally { if (this[pending] === task) this[pending] = null; }
  }

  ensureThoughtService() {
    return this._ensure('_lazyThoughtService', '_thoughtServicePromise', async () => {
      const { ThoughtTranslatorService } = await import('../../vendor/thought-translator/translator-service.mjs');
      return new ThoughtTranslatorService({ getLanguage: () => this._getCdp?.()?.readConfig?.()?.language || '' });
    });
  }

  ensureWallpaperService() {
    return this._ensure('_lazyWallpaperService', '_wallpaperServicePromise', async () => {
      const file = path.join(this._rootDir, 'vendor', 'wallpaper', 'wallpaper-service.mjs');
      if (!fs.existsSync(file)) return null;
      const mod = await import(pathToFileURL(file).href);
      return (mod.createWallpaperService || mod.default)?.({ logger: m => this._log(m) });
    });
  }

  ensureSuggesterService() {
    return this._ensure('_lazySuggesterService', '_suggesterServicePromise', async () => {
      const file = path.join(this._rootDir, 'vendor', 'prompt-suggester', 'suggester-service.mjs');
      if (!fs.existsSync(file)) return null;
      const mod = await import(pathToFileURL(file).href);
      return (mod.createPromptSuggesterService || mod.default)?.({ getTranslatorService: () => this.ensureThoughtService() });
    });
  }

  ensureOmniServer() {
    if (!this.omniServer?.running) this.omniServer = null;
    return this._ensure('omniServer', '_omniServerPromise', async () => {
      const srv = new OmniServer({ rootDir: this._rootDir, execHooks: this._omniExecHooks });
      try { await srv.start(); }
      catch (err) { await dispose(srv); throw err; }
      return srv;
    });
  }

  async stopOmniServer() {
    const server = this.omniServer;
    this.omniServer = this._omniServerPromise = null;
    await dispose(server);
  }

  async disposeAll() {
    this.markStopping();
    const services = [this.omniServer, this._lazyThoughtService, this._lazyWallpaperService, this._lazySuggesterService];
    this.omniServer = this._lazyThoughtService = this._lazyWallpaperService = this._lazySuggesterService = null;
    await Promise.all(services.map(dispose));
  }
}

async function dispose(service) {
  try { await (service?.dispose || service?.close || service?.stop)?.call(service); } catch {}
}
