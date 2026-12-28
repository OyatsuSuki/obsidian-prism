// Home Studio 分层存储：localStorage <80KB 热窗+冷折叠 + 异步 IndexedDB 全量账本
(function (G) {
  'use strict';
  if (!G) return;
  const LS_CHAR_BUDGET = 72000, COLD_PREFIX = '__ag_cold__:', IDB_STORE = 'scopes';
  const K = 'calls,total,input,output,cacheRead,cacheWrite'.split(','), O = Object;
  const ok = (k) => k && !/^(?:__proto__|constructor|prototype)$/.test(k);
  const ks = (o) => (o ? O.keys(o).filter(ok) : []);
  const tn = (v) => { const n = typeof v === 'number' || typeof v === 'bigint' || typeof v === 'string' ? Number(v) : 0; return Number.isFinite(n) ? n : 0; };
  const isColdId = (id, r) => !!(r?._cold || (typeof id === 'string' && id.startsWith(COLD_PREFIX)));
  const getLs = () => (typeof localStorage < 'u' && localStorage) || G.localStorage || null;
  const getIdb = () => { try { return (typeof indexedDB < 'u' && indexedDB) || G.indexedDB || null; } catch { return null; } };
  const addTok = (d, s) => { for (let i = 0, k, v; i < 6; i++) if ((v = tn(s?.[k = K[i]])) > 0 || i < 2) d[k] = (d[k] || 0) + v; };
  const addMH = (d, s) => {
    for (const k of ks(s.hours)) { const h = +k, v = tn(s.hours[k]); if (h >= 0 && h < 24 && v > 0) (d.hours ||= {})[h] = (d.hours[h] || 0) + v; }
    for (const mk of ks(s.models)) if (s.models[mk]) addTok((d.models ||= {})[mk] ||= { calls: 0, total: 0 }, s.models[mk]);
  };
  const mergeDay = (days, dk, s, mhOnly, slim) => {
    if (!s || typeof s !== 'object' || !ok(dk)) return;
    const d = days[dk] ||= { calls: 0, total: 0 };
    if (!mhOnly) addTok(d, s);
    if (!slim) addMH(d, s);
  };
  const compactRecord = (id, r) => {
    if (!r?.days) return null;
    const o = { ...r, cascadeId: String(r.cascadeId || id || ''), lastModifiedSec: tn(r.lastModifiedSec), days: {} };
    for (const k of O.keys(o)) { const v = o[k]; if (!ok(k) || v === undefined || ((k === 'dbMtimeSec' || k === 'dbSize') && tn(v) <= 0)) delete o[k]; else if (typeof v === 'bigint') o[k] = tn(v); }
    for (const dk of ks(r.days)) mergeDay(o.days, dk, r.days[dk]);
    return o;
  };
  const buildTieredLocalPayload = (map, opts = {}) => {
    const maxR = Math.max(1, tn(opts.maxRecords) || 4000), hotMax = Math.max(1, tn(opts.hotMax) || 120), budget = Math.max(4096, tn(opts.charBudget) || LS_CHAR_BUDGET);
    const real = [], coldIn = [];
    for (const e of map instanceof Map ? map : O.entries(map || {})) if (ok(e[0]) && e[1]?.days) (isColdId(e[0], e[1]) ? coldIn : real).push(e);
    const byRec = (a, b) => tn(b[1].lastModifiedSec) - tn(a[1].lastModifiedSec);
    if (real.length > maxR) real.sort((a, b) => (a[1].subagent ? 1 : 0) - (b[1].subagent ? 1 : 0) || byRec(a, b));
    else real.sort(byRec);
    const kept = real.slice(0, maxR), over = real.slice(maxR);
    if (over.length) kept.sort(byRec);
    const fullEntries = kept.map(([id, r]) => [id, compactRecord(id, r)]), evictedIds = over.map((e) => e[0]);
    const now = Date.now(), cut = new Date(now - 185 * 864e5).toISOString().slice(0, 10), cut30 = new Date(now - 32 * 864e5).toISOString().slice(0, 10);
    let json = '{}', hotCount = 0, coldCount = 0;
    const addC = (cm, r, cCut, mWs, slimOld) => {
      const ws = mWs ? '' : String(r.workspace || ''), arch = !!r.archived, sub = !!r.subagent, bk = `${ws}\0${+arch}\0${+sub}`;
      let b = cm.get(bk);
      if (!b) cm.set(bk, b = { cascadeId: COLD_PREFIX + cm.size, lastModifiedSec: 0, subagent: sub, workspace: ws, calls: 0, days: {}, _cold: 1, _sc: 0, ...(arch ? { archived: true } : null) });
      b.lastModifiedSec = Math.max(b.lastModifiedSec, tn(r.lastModifiedSec));
      b._sc += r._cold ? Math.max(1, tn(r._sc || 1)) : 1;
      b.calls += tn(r.calls);
      for (const dk of ks(r.days)) {
        if (cCut && dk < cCut) mergeDay(b.days, '1970-01-01', r.days[dk]);
        else if (slimOld && dk < cut30) { mergeDay(b.days, dk, r.days[dk], 0, 1); mergeDay(b.days, '1970-01-01', r.days[dk], 1, 0); }
        else mergeDay(b.days, dk, r.days[dk]);
      }
    };
    for (const t of [hotMax, 48, 16, 4, 0, -1]) {
      const tk = Math.min(Math.max(0, t), fullEntries.length), out = {}, cm = new Map(), cCut = t < 0 ? '9999' : t < hotMax ? cut : '', mWs = t <= 4, slimOld = t >= 0 && t < hotMax;
      for (let i = 0; i < fullEntries.length; i++) { const e = fullEntries[i]; i < tk ? (out[e[0]] = e[1]) : addC(cm, e[1], cCut, mWs, slimOld); }
      for (const e of coldIn) addC(cm, e[1], cCut, mWs, slimOld);
      for (const b of cm.values()) out[b.cascadeId] = b;
      hotCount = tk; coldCount = cm.size;
      if ((json = JSON.stringify(out)).length <= budget) break;
    }
    return { json, fullEntries, evictedIds, hotCount, coldCount, hasColdBuckets: coldIn.length > 0 || coldCount > 0 };
  };

  let dbP = null;
  const idbOp = async (key, full) => {
    const idb = getIdb(), rw = !!full, fb = rw ? false : null;
    if (!idb?.open) return fb;
    const db = await (dbP ||= new Promise((ok) => {
      try {
        const q = idb.open('ag-prism-usage-v1', 1);
        q.onupgradeneeded = () => { try { q.result.objectStoreNames?.contains?.(IDB_STORE) || q.result.createObjectStore(IDB_STORE); } catch {} };
        q.onsuccess = () => ok(q.result || null);
        q.onerror = () => ok(dbP = null);
      } catch { ok(dbP = null); }
    }));
    return db ? new Promise((ok) => {
      try {
        const tx = db.transaction(IDB_STORE, rw ? 'readwrite' : 'readonly'), st = tx.objectStore(IDB_STORE), k = String(key || '');
        if (rw) { st.put({ v: 1, records: O.fromEntries(full) }, k); tx.oncomplete = () => ok(true); tx.onerror = tx.onabort = () => ok(false); }
        else { const q = st.get(k); q.onsuccess = () => ok(q.result?.records || null); q.onerror = () => ok(null); }
      } catch { ok(fb); }
    }) : fb;
  };

  const createScopeCacheStore = (recs, scopeKey, fixRec, hasReal, isDead, onHyd) => {
    let dirty = false, healed = false, hasCold = false, seq = 0, tm = 0, idle = 0;
    const x = () => { if (tm) tm = (G.clearTimeout?.(tm), 0); if (idle) { try { G.cancelIdleCallback?.(idle); } catch {} idle = 0; } };
    const dropCold = () => { if (!hasCold) return false; for (const [k, v] of recs) if (isColdId(k, v)) recs.delete(k); return !(hasCold = false); };
    const f = (sc, blk, lf) => {
      x();
      if ((sc === 'local' && blk) || (!recs.size && !lf) || (!dirty && !healed)) return false;
      try {
        const ls = getLs(), k = ls && scopeKey(sc);
        if (!k) return false;
        const p = buildTieredLocalPayload(recs);
        for (const id of p.evictedIds) recs.delete(id);
        ls.setItem(k, p.json);
        dirty = healed = false;
        if (!hasCold && p.fullEntries.length && getIdb()) void idbOp(k, p.fullEntries);
        return true;
      } catch { return false; }
    };
    return {
      x, f, m: () => { dirty = true; }, h: () => healed, d: () => dirty,
      n: () => { let n = 0; for (const [k, r] of recs) n += isColdId(k, r) ? Math.max(1, tn(r?._sc || 1)) : 1; return n; },
      l: (sc, getSc) => {
        recs.clear(); dirty = healed = hasCold = false;
        const k = scopeKey(sc);
        try {
          const s = getLs()?.getItem(k), raw = s && JSON.parse(s);
          if (raw && typeof raw === 'object') {
            for (const id of ks(raw)) {
              const r = raw[id];
              if (!r?.days) continue;
              const c = isColdId(id, r), cr = c ? r : fixRec(id, r);
              if (c) hasCold = true; else if (cr !== r) healed = true;
              recs.set(id, cr);
            }
            if (s.length > LS_CHAR_BUDGET) dirty = true;
          }
        } catch {}
        if (getIdb()) {
          const q = ++seq;
          void idbOp(k).then((ir) => {
            if (isDead() || q !== seq || getSc() !== sc || !ir) return;
            let chg = 0;
            for (const id of ks(ir)) {
              const raw = ir[id];
              if (!raw?.days || isColdId(id, raw)) continue;
              if (!chg) chg = dropCold() ? 2 : 1;
              const cr = fixRec(id, raw), cur = recs.get(id);
              if (!cur || (!hasReal(cur) && hasReal(cr)) || tn(cr.lastModifiedSec) > tn(cur.lastModifiedSec)) { recs.set(id, cr); chg = 2; }
            }
            if (chg > 1) onHyd?.();
          }).catch(() => {});
        }
        return recs.size > 0;
      },
      s: (getSt) => {
        const s0 = getSt();
        if (s0[0] === 'local' && s0[1]) return;
        if (isDead() || typeof G.setTimeout !== 'function') return f(...s0);
        x();
        tm = G.setTimeout(() => { tm = 0; const r = () => { idle = 0; if (!isDead()) f(...getSt()); }; if (!isDead()) idle = G.requestIdleCallback ? G.requestIdleCallback(r, { timeout: 2500 }) : (r(), 0); }, 1200);
      },
      c: (bRecs) => {
        if (!hasCold || !bRecs?.length) return false;
        let mx = 0;
        for (const [k, v] of recs) if (isColdId(k, v)) mx = Math.max(mx, tn(v.lastModifiedSec));
        return bRecs.some((h) => h?.archived || (h?.record?.days && mx > 0 && tn(h.record.lastModifiedSec) <= mx)) && dropCold() ? (dirty = true) : false;
      },
    };
  };

  const pH = (s) => s.split(' ').map((p) => p.split('/').map((x) => '#' + x));
  // Gemini 前 6 个与 Claude 前 4 个两两可辨（OKLab 色差：常规视觉 >=15，色弱 >=7）
  const [P_GM, P_CL, P_GP, P_DS, P_OV] = '4E85E8/0642A5 59DB8D/0DAC60 D096FF/9051BE 8CD7FE/019FD5 AE59B4/6C0A73 0CA59A/00776F|E9A800/7E5900 E86868/810018 FEBFC3/C23B53 A07D00/B38C02|84CC16/4D7C0F A3E635/65A30D 4ADE80/16A34A 5EEAD4/0F766E|A78BFA/7C3AED E879F9/C026D3 C084FC/9333EA F472B6/DB2777|94A3B8/475569 C4B5FD/6D28D9 38BDF8/0284C7 EC4899/BE185D FB923C/EA580C FACC15/CA8A04 14B8A6/115E59 D1D5DB/6B7280'.split('|').map(pH);
  const MODEL_CAMP_PALETTES = { gemini: P_GM, claude: P_CL, gpt: P_GP, deepseek: P_DS }, MODEL_ALL_FALLBACKS = [...P_OV, ...P_GM, ...P_CL, ...P_GP, ...P_DS];
  const detectModelCamp = (id) => { const s = String(id || '').toLowerCase(); return /gemini|palm|bard/.test(s) ? 'gemini' : /claude|anthropic|opus|sonnet|haiku/.test(s) ? 'claude' : /gpt|openai|codex|chatgpt|\bo[134](?:-|\b)/.test(s) ? 'gpt' : /deepseek/.test(s) ? 'deepseek' : 'other'; };
  const hslToHex = (hDeg, sPct, lPct) => {
    const h = (((hDeg % 360) + 360) % 360) / 360, s = sPct / 100, l = lPct / 100, q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const ch = (t) => { const k = t < 0 ? t + 1 : t > 1 ? t - 1 : t; return Math.round((k < 1 / 6 ? p + (q - p) * 6 * k : k < 0.5 ? q : k < 2 / 3 ? p + (q - p) * (2 / 3 - k) * 6 : p) * 255).toString(16).padStart(2, '0').toUpperCase(); };
    return '#' + ch(h + 1 / 3) + ch(h) + ch(h - 1 / 3);
  };
  const resolveHomeModelColours = (ids) => {
    const usedD = new Set(), usedL = new Set(), out = O.create(null);
    for (const id of [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean))].sort()) {
      const camp = detectModelCamp(id);
      let picked = [...(MODEL_CAMP_PALETTES[camp] || []), ...MODEL_ALL_FALLBACKS].find((p) => !usedD.has(p[0]) && !usedL.has(p[1])) || null;
      if (!picked) {
        let h = 2166136261;
        for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
        for (let st = 0, bH = (h >>> 0) % 360; st < 360; st++) {
          const hue = (bH + st * 137.508) % 360, dH = hslToHex(hue, 76, st % 2 ? 54 : 64), lH = hslToHex(hue, 72, st % 2 ? 34 : 42);
          if (!usedD.has(dH) && !usedL.has(lH)) { picked = [dH, lH]; break; }
        }
      }
      usedD.add(picked[0]); usedL.add(picked[1]);
      out[id] = { dark: picked[0], light: picked[1], camp };
    }
    return out;
  };

  // 「基座 (后缀)」拆成基座与子项，子项键为 `基座|后缀`；extra / extra high 并入 xhigh
  const TIERS = 'thinking max xhigh high medium low minimal'.split(' ');
  // 0-6 为已知档位，7 为其他后缀（如规划模型），8 为未标注
  const tierRank = (t) => { const i = TIERS.indexOf(t.toLowerCase()); return i < 0 ? (t ? 7 : 8) : i; };
  const groupOf = (key) => key.split('|')[0];
  const groupHomeModels = (models, days) => {
    const groups = new Map(), refs = new Map();
    const refOf = (raw) => {
      if (!refs.has(raw)) {
        const m = /^(.+?) \(([^()]+)\)$/.exec(raw), id = m ? m[1] : raw, tier = m ? m[2].replace(/^extra( high)?$/i, 'XHigh') : '', key = id + '|' + tier;
        const g = groups.get(id) || { id, tokens: 0, subs: [] };
        let s = g.subs.find((x) => x.id === key);
        if (!s) g.subs.push(s = { id: key, tier, tokens: 0 });
        groups.set(id, g);
        refs.set(raw, [g, s]);
      }
      return refs.get(raw);
    };
    for (const m of models) for (const o of refOf(m.id)) {
      for (const k of ['tokens', 'input', 'output', 'cacheRead', 'cacheWrite', 'subagentTokens', 'sessions']) o[k] = tn(o[k]) + tn(m[k]);
      o.inp = o.input + o.cacheRead + o.cacheWrite;
    }
    const cols = days.map(({ date, models }) => {
      const by = new Map();
      let total = 0;
      for (const raw of O.keys(models || {})) {
        const v = tn(models[raw]);
        total += v;
        for (const o of refOf(raw)) by.set(o.id, (by.get(o.id) || 0) + v);
      }
      return { date, total, by };
    });
    const list = [...groups.values()].sort((a, b) => b.tokens - a.tokens || a.id.localeCompare(b.id));
    for (const g of list) {
      const n = g.subs.length;
      g.multi = n > 1;
      g.subs.sort((a, b) => tierRank(a.tier) - tierRank(b.tier) || a.tier.localeCompare(b.tier)).forEach((s, i) => { s.step = 1 - i / (n - 1 || 1); });
    }
    return { groups: list, cols };
  };

  // 选中态只有一个键：空 / 基座 / 基座|后缀。选中即展开，Escape 逐级退回
  const bindModelHighlight = ({ chartEl, listEl, cols, rowItems, rowCls, segCls, getSelected, setSelected, setAttrIfChanged, runGuardedMut, fmtTok }) => {
    let shown;
    const setFlag = (el, attr, on) => {
      if (on) setAttrIfChanged(el, attr, '1');
      else if (el?.hasAttribute?.(attr)) el.removeAttribute(attr);
    };
    const under = (key, sel) => key === sel || groupOf(key) === sel;
    const applyHl = (next) => {
      if (next === shown) return;
      shown = next;
      const on = !!next, pin = getSelected(), open = groupOf(pin);
      const subs = rowItems.filter(it => it.sub && groupOf(it.id) === next);
      const label = next.includes('|') ? groupOf(next) + ' · ' + rowItems.find(it => it.id === next)?.name : next;
      const mark = (el, hit) => { setFlag(el, 'data-hl', on && hit); setFlag(el, 'data-ag-dim', on && !hit); };
      runGuardedMut(() => {
        for (const el of [chartEl, listEl]) if (el) setFlag(el, 'data-ag-hl', on);
        for (const c of cols) {
          const tok = c.by.get(next) || 0, parts = subs.filter((it) => c.by.get(it.id)).map((it) => it.name + ' ' + fmtTok(c.by.get(it.id)));
          setFlag(c.el, 'data-ag-dim', on && !tok);
          c.el.title = `${c.label} · ${on ? `${label}: ${fmtTok(tok)} / ` : ''}${fmtTok(c.total)}${parts.length ? '\n' + parts.join(' · ') : ''}`;
          for (const [key, seg, multi] of c.segs) {
            mark(seg, under(key, next));
            setFlag(seg, 'data-ag-ramp', multi && groupOf(key) === open);
          }
        }
        for (const { id, el, sw, box } of rowItems) {
          const hit = under(id, next) || id === groupOf(next);
          mark(el, hit); mark(sw, hit);
          setFlag(el, 'data-selected', id === pin);
          setAttrIfChanged(el, box ? 'aria-expanded' : 'aria-pressed', String(id === (box ? open : pin)));
          if (box) box.hidden = id !== open;
        }
      });
    };
    const select = (next) => { setSelected(next); shown = null; applyHl(next); };
    const pick = (key) => {
      const cur = getSelected(), g = groupOf(key);
      select(key === g ? (groupOf(cur) === g ? '' : g) : cur === key ? g : key);
    };
    const keyAt = (ev, cls) => ev.target?.closest?.('.' + cls)?.getAttribute('data-key');
    listEl.addEventListener('click', (ev) => { const key = keyAt(ev, rowCls); if (key) pick(key); });
    listEl.addEventListener('keydown', (ev) => {
      const key = keyAt(ev, rowCls), cur = getSelected(), g = groupOf(cur);
      if (ev.key === 'Escape' && cur) {
        if (cur === g) rowItems.find((it) => it.id === g)?.el.focus?.();
        select(cur === g ? '' : g);
      } else if (key && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); pick(key); }
    });
    listEl.addEventListener('mouseover', (ev) => {
      const key = keyAt(ev, rowCls), cur = getSelected();
      if (key) applyHl(!cur || groupOf(key) === cur ? key : cur);
    });
    listEl.addEventListener('mouseleave', () => { applyHl(getSelected()); });
    chartEl?.addEventListener('click', (ev) => {
      const key = keyAt(ev, segCls);
      if (key) pick(ev.target.hasAttribute('data-ag-ramp') ? key : groupOf(key));
      else if (getSelected()) select('');
    });
    applyHl(getSelected());
  };

  const mergeSummaryMeta = (existing, incoming, extractMeta, sid) => {
    const merged = { ...existing };
    const incomingMeta = extractMeta(incoming, sid);
    const existingMeta = extractMeta(merged, sid);
    if (incoming.workspace && !merged.workspaces) merged.workspace ||= incoming.workspace;
    if (incomingMeta.u.length) merged.workspaces ||= incomingMeta.u;
    if (incomingMeta.parentId && !existingMeta.parentId) merged.parentId = incomingMeta.parentId;
    if (incoming.dbMtimeSec > 0) merged.dbMtimeSec ||= incoming.dbMtimeSec;
    if (incoming.dbSize > 0) merged.dbSize ||= incoming.dbSize;
    if (incoming.diskUnchanged) merged.diskUnchanged = true;
    if (!existingMeta.stepCount && incomingMeta.stepCount > 0) merged.stepCount = incomingMeta.stepCount;
    return merged;
  };

  const pub = { isColdId, createScopeCacheStore, resolveHomeModelColours, groupHomeModels, tierRank, bindModelHighlight, mergeSummaryMeta };
  if (typeof module === 'object' && module.exports) module.exports = { ...pub, LS_CHAR_BUDGET, COLD_PREFIX, compactRecord, buildTieredLocalPayload, idbReadScope: (k) => idbOp(k), idbWriteScope: (k, full) => idbOp(k, full || []), resetIdbHandle: () => { dbP = null; } };
  G.__agPrismHomeStorage = pub;
})(typeof globalThis < 'u' ? globalThis : window);
