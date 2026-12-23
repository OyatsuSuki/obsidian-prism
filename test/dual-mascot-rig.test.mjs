import test, { describe } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { collectNativePluginEntries } from '../scripts/build-common.mjs';
import { collectLinuxPortableEntries } from '../scripts/build-linux.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const rig = require('../src/frontend/dual-mascot-rig.js');

test('dual-mascot-rig aligns strictly with official Claude Clawd PX=3 TICK=100 DOZE_TICK=400 open geometry', () => {
  assert.equal(rig.PX, 3);
  assert.equal(rig.TICK, 100);
  assert.equal(rig.DOZE_TICK, 400);
  const grid = rig.resolveClawdStandGrid();
  assert.deepEqual(grid, rig.OFFICIAL_OPEN_REF);
});

test('Gemini purple cat shares official blocky grammar without outlines or highlight noise', () => {
  const allowedChars = new Set(['#', 's', 'o', '.', ' ']);
  for (const partName of ['ears', 'body', 'eyes', 'legs', 'paws', 'tail']) {
    const group = rig.CAT_PARTS[partName];
    assert.ok(group && typeof group === 'object', `Expected CAT_PARTS.${partName}`);
    for (const [poseKey, layer] of Object.entries(group)) {
      if (!layer || !Array.isArray(layer.rows)) continue;
      for (const row of layer.rows) {
        for (const ch of row) {
          assert.ok(
            allowedChars.has(ch),
            `Unexpected char '${ch}' in CAT_PARTS.${partName}.${poseKey}`
          );
        }
      }
    }
  }
  assert.strictEqual(rig.CAT_PARTS.legs, rig.CLAWD_PARTS.legs);
});

test('buildClipLayers supports full theater, eggs, poke/sulk, and punctuation reactions', () => {
  const theaterPoses = [
    'idle',
    'happy',
    'groom',
    'pet',
    'write',
    'peek',
    'flat',
    'polish',
    'eat',
    'eatFish',
    'chaseDot',
    'catStretch',
    'letter',
    'plant',
    'butterfly',
    'stretch',
    'spinHop',
    'chatGreet',
    'tilt',
    'wow',
    'sulk',
    'onFire',
    'cheerSticks',
    'rickroll',
    'siren',
  ];
  for (const kind of ['clawd', 'cat']) {
    for (const pose of theaterPoses) {
      const layers = rig.buildClipLayers(kind, pose, 6, { clipTick: 6, dir: 'right', blink: false });
      assert.ok(Array.isArray(layers) && layers.length >= 3, `Expected rich layers for ${kind}:${pose}`);
    }
  }

  const fireLayers = rig.buildClipLayers('clawd', 'onFire', 12, { clipTick: 12 });
  assert.ok(fireLayers.includes(rig.PROPS.mug), 'onFire should include coffee mug');
  assert.ok(fireLayers.some((l) => l && l.grounded === true && l.rows.length > 5), 'onFire should include back fire layer');

  const cheerLayers = rig.buildClipLayers('cat', 'cheerSticks', 5, { clipTick: 5 });
  assert.ok(
    cheerLayers.some((l) => l === rig.PROPS.stickLT || l === rig.PROPS.stickUp || l === rig.PROPS.stickRT),
    'cheerSticks should include glowing stick prop'
  );

  const sirenLayers = rig.buildClipLayers('clawd', 'siren', 1, { clipTick: 1 });
  assert.ok(sirenLayers.includes(rig.PROPS.sirenF), 'siren phase 1 should mount front red siren');

  assert.deepEqual(Object.keys(rig.MINI_SPRITES).sort(), ['cowboy', 'shades', 'wizard']);
  for (const id of ['cowboy', 'shades', 'wizard']) {
    assert.ok(rig.MINI_ANIM_FRAMES[id]?.walkB?.rows?.length >= 6, `Missing walkB for ${id}`);
    assert.ok(rig.MINI_ANIM_FRAMES[id]?.trick?.rows?.length >= 6, `Missing trick for ${id}`);
  }
});

test('ecosystem poses, orchestrator ice crystal, doze Zzz, and mouth layers follow blocky grammar', () => {
  const allowedChars = new Set(['#', 's', 'o', '.', ' ']);
  for (const group of [rig.CLAWD_PARTS.mouth, rig.CAT_PARTS.mouth]) {
    assert.ok(group && typeof group === 'object', 'Expected mouth parts');
    for (const layer of Object.values(group)) {
      for (const row of layer.rows) {
        for (const ch of row) {
          assert.ok(allowedChars.has(ch), `Unexpected mouth char '${ch}'`);
        }
      }
    }
  }
  assert.ok(rig.PROPS.iceCrystal?.rows?.length >= 5, 'Expected iceCrystal prop');
  assert.ok(rig.SYMS.dozeZ1?.rows?.length >= 3, 'Expected dozeZ1 symbol');

  for (const pose of ['yawn', 'wave', 'salute', 'worry', 'carry']) {
    for (const kind of ['clawd', 'cat']) {
      const layers = rig.buildClipLayers(kind, pose, 4, { clipTick: 4, crystal: kind === 'clawd' });
      assert.ok(Array.isArray(layers) && layers.length >= 3, `Expected layers for ${kind}:${pose}`);
    }
  }
  const idleCrystal = rig.buildClipLayers('clawd', 'idle', 2, { crystal: true });
  assert.ok(idleCrystal.includes(rig.PROPS.iceCrystal), 'Clawd idle with crystal=true should mount iceCrystal');
});

test('classifyPairEncounter and stepMiniCrabCorridor model bump and pass-by mechanics deterministically', () => {
  assert.equal(typeof rig.classifyPairEncounter, 'function');
  assert.equal(typeof rig.stepMiniCrabCorridor, 'function');

  const headOn = rig.classifyPairEncounter({
    xA: 100,
    yA: 0,
    walkingA: true,
    dirA: 1,
    xB: 130,
    yB: 0,
    walkingB: true,
    dirB: -1,
    contactDist: 42,
  });
  assert.deepEqual(headOn, { kind: 'bump', sign: 1 });

  const soloPass = rig.classifyPairEncounter({
    xA: 100,
    yA: 0,
    walkingA: true,
    dirA: 1,
    xB: 126,
    yB: 0,
    walkingB: false,
    dirB: -1,
    contactDist: 42,
  });
  assert.deepEqual(soloPass, { kind: 'passBy', mover: 'A', stationary: 'B', dir: 1 });

  const overtake = rig.classifyPairEncounter({
    xA: 110,
    yA: 0,
    walkingA: true,
    dirA: 1,
    xB: 124,
    yB: 0,
    walkingB: true,
    dirB: 1,
    contactDist: 42,
  });
  assert.deepEqual(overtake, { kind: 'passBy', mover: 'A', stationary: 'B', dir: 1 });

  assert.equal(
    rig.classifyPairEncounter({ xA: 100, yA: 0, walkingA: true, dirA: 1, xB: 200, yB: 0, walkingB: true, dirB: -1 }),
    null
  );

  const boundaryCrabs = [{ id: 'cowboy', x: 3, px: 3, dir: -1, speed: 5 }];
  rig.stepMiniCrabCorridor(boundaryCrabs, { minX: 2, maxX: 120, nowTick: 1 });
  assert.equal(boundaryCrabs[0].px, 2);
  assert.equal(boundaryCrabs[0].dir, 1);

  const pairCrabs = [
    { id: 'cowboy', px: 50, dir: 1, speed: 2, blinkAt: -99 },
    { id: 'shades', px: 70, dir: -1, speed: 2, blinkAt: -99 },
  ];
  const ev1 = rig.stepMiniCrabCorridor(pairCrabs, { minX: 2, maxX: 220, contactDist: 26, nowTick: 10 });
  assert.equal(ev1.length, 1);
  assert.equal(ev1[0].type, 'crabBump');

  pairCrabs[0].px = 50;
  pairCrabs[0].dir = 1;
  pairCrabs[0].cooldownTick = -1;
  pairCrabs[0].bumpUntilTick = -1;
  pairCrabs[1].px = 70;
  pairCrabs[1].dir = -1;
  pairCrabs[1].cooldownTick = -1;
  pairCrabs[1].bumpUntilTick = -1;
  const ev2 = rig.stepMiniCrabCorridor(pairCrabs, { minX: 2, maxX: 220, contactDist: 26, nowTick: 25 });
  assert.equal(ev2.length, 1);
  assert.equal(ev2[0].type, 'crabPass');
});

test('static frame cache & adaptive heartbeat: skips redundant clearRect + style.transform writes, widens doze timer to 400ms, and pauses 100% when document.hidden', async () => {
  let clearRectCount = 0;
  let transformAssignCount = 0;
  const docListeners = new Map();

  function makeElem(tag, docRef) {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    let _transform = '';
    const style = {
      display: '',
      zIndex: '',
      get transform() {
        return _transform;
      },
      set transform(v) {
        _transform = String(v);
        transformAssignCount += 1;
      },
    };
    const el = {
      tagName: String(tag).toUpperCase(),
      ownerDocument: docRef,
      clientWidth: 720,
      width: 96,
      height: 84,
      className: '',
      dataset: {},
      style,
      children,
      get firstChild() {
        return children[0] || null;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      appendChild(ch) {
        children.push(ch);
        return ch;
      },
      removeChild(ch) {
        const i = children.indexOf(ch);
        if (i >= 0) children.splice(i, 1);
        return ch;
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, right: 96, bottom: 84, width: 720, height: 84 };
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatch(type, evt = {}) {
        for (const fn of [...(listeners.get(type) || [])]) fn({ type, button: 0, preventDefault() {}, stopPropagation() {}, ...evt });
      },
      getContext(kind) {
        if (kind !== '2d') return null;
        return {
          imageSmoothingEnabled: false,
          fillStyle: '',
          save() {},
          restore() {},
          setTransform() {},
          clearRect() {
            clearRectCount += 1;
          },
          beginPath() {},
          rect() {},
          clip() {},
          translate() {},
          scale() {},
          rotate() {},
          fillRect() {},
          drawImage() {},
        };
      },
    };
    return el;
  }

  const mockDoc = {
    hidden: false,
    defaultView: {
      devicePixelRatio: 1,
      matchMedia: () => ({ matches: false }),
    },
    createElement(tag) {
      return makeElem(tag, mockDoc);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchDoc(type) {
      for (const fn of [...(docListeners.get(type) || [])]) fn({ type });
    },
  };

  const host = makeElem('div', mockDoc);
  const stage = rig.mountDualMascotStage(host, {
    camp: 'gemini',
    streaming: false,
    reducedMotion: false, // 挂载后前 2.4s 内无随机眨眼/微抖，直接测试活跃 100ms 心跳下的静态帧缓存命中
  });

  try {
    const snap0 = stage.getLayoutSnapshot();
    assert.equal(snap0.perf.timerIntervalMs, 100, 'Active heartbeat must run at 100ms');
    assert.equal(clearRectCount, 2, 'Initial mount draws both main mascots once (habitat prop uses pure CSS SVG DataURI, 0 Canvas)');
    assert.equal(transformAssignCount, 2, 'Initial mount writes initial style.transform once per mascot');

    // 等待 260ms（跨过 2 拍心跳）：因姿态、帧签名与坐标完全未变，必须 0 次 clearRect、0 次 style.transform 写入！
    await new Promise((r) => setTimeout(r, 260));
    const snapIdle = stage.getLayoutSnapshot();
    assert.equal(clearRectCount, 2, 'Unchanged idle frames must completely skip Canvas clearRect/redraw');
    assert.equal(transformAssignCount, 2, 'Stationary mascots must completely skip DOM style.transform writes');
    assert.ok(snapIdle.perf.canvasSkips >= 2, 'Must record skipped canvas redraws');
    assert.ok(snapIdle.perf.domTransformSkips >= 2, 'Must record skipped DOM transform writes');

    // 进入 dozing 打盹态 -> 定时器自动拉宽至 400ms！
    stage.triggerDemo('doze');
    const snapDoze = stage.getLayoutSnapshot();
    assert.equal(snapDoze.dozing, true);
    assert.equal(snapDoze.perf.timerIntervalMs, 400, 'Dozing state must widen heartbeat timer to 400ms');

    // 鼠标靠近舞台 -> 0ms 立即唤醒恢复 100ms 灵敏心跳！
    host.dispatch('pointerenter');
    const snapWoke = stage.getLayoutSnapshot();
    assert.equal(snapWoke.dozing, false);
    assert.equal(snapWoke.perf.timerIntervalMs, 100, 'Pointer approach must restore 100ms heartbeat in 0ms');

    // 再次进入打盹，验证打字同样瞬间唤醒 100ms
    stage.triggerDemo('doze');
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 400);
    stage.onUserType('hello!');
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 100, 'User typing must restore 100ms heartbeat in 0ms');

    // document.hidden = true -> 100% 暂停定时器（timerIntervalMs === 0）
    mockDoc.hidden = true;
    mockDoc.dispatchDoc('visibilitychange');
    const snapHidden = stage.getLayoutSnapshot();
    assert.equal(snapHidden.perf.timerPaused, true, 'document.hidden must pause heartbeat 100%');
    assert.equal(snapHidden.perf.timerIntervalMs, 0);

    const tickAtHide = snapHidden.actors[0].tick;
    await new Promise((r) => setTimeout(r, 240));
    assert.equal(stage.getLayoutSnapshot().actors[0].tick, tickAtHide, 'Zero ticks may fire while document.hidden');

    // 标签页恢复可见 -> 自动重启心跳
    mockDoc.hidden = false;
    mockDoc.dispatchDoc('visibilitychange');
    assert.equal(stage.getLayoutSnapshot().perf.timerPaused, false);
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 100);
  } finally {
    stage.dispose();
  }
});

function createInteractiveStageHarness(opts = {}) {
  const store = new Map(Object.entries(opts.initialStore || {}));
  const fillColors = new Map();

  function makeElem(tag, docRef) {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const style = {
      display: '',
      zIndex: '',
      transform: '',
      pointerEvents: '',
      cursor: '',
      touchAction: '',
    };
    const el = {
      tagName: String(tag).toUpperCase(),
      ownerDocument: docRef,
      clientWidth: opts.width || 720,
      width: 96,
      height: 84,
      className: '',
      dataset: {},
      style,
      children,
      get firstChild() {
        return children[0] || null;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      appendChild(ch) {
        children.push(ch);
        return ch;
      },
      removeChild(ch) {
        const i = children.indexOf(ch);
        if (i >= 0) children.splice(i, 1);
        return ch;
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, right: 96, bottom: 84, width: opts.width || 720, height: 84 };
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatch(type, evt = {}) {
        for (const fn of [...(listeners.get(type) || [])]) {
          fn({ type, button: 0, pointerId: 1, preventDefault() {}, stopPropagation() {}, ...evt });
        }
      },
      getContext(kind) {
        if (kind !== '2d') return null;
        return {
          imageSmoothingEnabled: false,
          _fill: '',
          get fillStyle() {
            return this._fill;
          },
          set fillStyle(v) {
            this._fill = String(v);
          },
          save() {},
          restore() {},
          setTransform() {},
          clearRect() {},
          beginPath() {},
          rect() {},
          clip() {},
          translate() {},
          scale() {},
          rotate() {},
          fillRect() {
            const key = el.dataset.miniCrab || el.className || 'canvas';
            if (!fillColors.has(key)) fillColors.set(key, new Set());
            fillColors.get(key).add(this._fill);
          },
          drawImage() {},
        };
      },
    };
    return el;
  }

  const localStorage = {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(String(k), String(v));
    },
    removeItem(k) {
      store.delete(String(k));
    },
  };

  const mockDoc = {
    hidden: false,
    defaultView: {
      ...opts.windowEvents,
      devicePixelRatio: 1,
      localStorage,
      matchMedia: () => ({ matches: false }),
    },
    createElement(tag) {
      return makeElem(tag, mockDoc);
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const host = makeElem('div', mockDoc);
  const stage = rig.mountDualMascotStage(host, {
    camp: opts.camp || 'gemini',
    mascot: opts.mascot,
    miniPileEnabled: opts.miniPileEnabled ?? true,
    reducedMotion: opts.reducedMotion ?? false,
    quietAfterMs: opts.quietAfterMs,
  });

  const findActorEl = (id) => host.children.find((c) => c.getAttribute?.('data-mascot-id') === id);
  const findMiniEl = (id) => {
    const group = host.children.find((c) => c.className === 'ag-v2-mini-pile');
    return group?.children.find((c) => c.dataset?.miniCrab === id) || null;
  };

  return { host, stage, store, fillColors, findActorEl, findMiniEl };
}

test('resolveGroundSeparation enforces >= 6px rigid-body clear gap across all 5 pets without overlap', () => {
  const crowded = [
    { id: 'cat', cx: 300, halfW: 22 },
    { id: 'clawd', cx: 300, halfW: 22 },
    { id: 'cowboy', cx: 300, halfW: 13 },
    { id: 'shades', cx: 301, halfW: 13 },
    { id: 'wizard', cx: 299, halfW: 13 },
  ];
  rig.resolveGroundSeparation(crowded, 14, 706, 6);
  const sorted = [...crowded].sort((a, b) => a.cx - b.cx);
  for (let i = 0; i < sorted.length; i++) {
    assert.ok(sorted[i].cx - sorted[i].halfW >= 13.99, 'Must stay inside left stage bound');
    assert.ok(sorted[i].cx + sorted[i].halfW <= 706.01, 'Must stay inside right stage bound');
    if (i < sorted.length - 1) {
      const gap = sorted[i + 1].cx - sorted[i].cx - (sorted[i].halfW + sorted[i + 1].halfW);
      assert.ok(gap >= 5.95, `Expected >= 6px clear gap between ${sorted[i].id} and ${sorted[i + 1].id}, got ${gap}`);
    }
  }

  // 验证真实 5 宠舞台拖拽同位松手后自动刚体推挤防重叠
  const { stage, findActorEl } = createInteractiveStageHarness({ miniPileEnabled: true, reducedMotion: true });
  try {
    const snap0 = stage.getLayoutSnapshot();
    const clawdCx = snap0.actors.find((a) => a.id === 'clawd').worldCx;
    const catCx = snap0.actors.find((a) => a.id === 'cat').worldCx;
    const catEl = findActorEl('cat');
    // 将 cat 直接拖到与 clawd 完全重合的地面位置松手
    catEl.dispatch('pointerdown', { clientX: catCx, clientY: 80 });
    catEl.dispatch('pointermove', { clientX: clawdCx, clientY: 80 });
    catEl.dispatch('pointerup', { clientX: clawdCx, clientY: 80 });

    const snap1 = stage.getLayoutSnapshot();
    const grounded = [
      ...snap1.actors.map((a) => ({ id: a.id, cx: a.worldCx, hw: 22 })),
      ...snap1.minis.map((m) => ({ id: m.id, cx: m.worldCx, hw: 13 })),
    ].sort((a, b) => a.cx - b.cx);
    for (let i = 0; i < grounded.length - 1; i++) {
      const clearGap = grounded[i + 1].cx - grounded[i].cx - (grounded[i].hw + grounded[i + 1].hw);
      assert.ok(clearGap >= 5.5, `Grounded pets ${grounded[i].id} & ${grounded[i + 1].id} must not overlap (gap=${clearGap})`);
    }
  } finally {
    stage.dispose();
  }
});

test('obstacle encounters support parabolic leapfrog (~26px peak), autoPerch hitchhike, and greetTurn reversal', async () => {
  assert.equal(rig.chooseObstacleAction({ canLeap: true, canPerch: true, roll: 0.2 }), 'leapfrog');
  assert.equal(rig.chooseObstacleAction({ canLeap: true, canPerch: true, roll: 0.55 }), 'autoPerch');
  assert.equal(rig.chooseObstacleAction({ canLeap: true, canPerch: true, roll: 0.9 }), 'greetTurn');
  assert.equal(rig.chooseObstacleAction({ canLeap: false, canPerch: false, roll: 0.1 }), 'greetTurn');

  const { stage } = createInteractiveStageHarness({ miniPileEnabled: true, reducedMotion: false });
  try {
    // (a) 抛物线撑跳越过（leapfrog）：跃起峰值约 ~26px，落地到伙伴另一侧
    stage.triggerDemo('leapfrog');
    let minArcY = 0;
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 95));
      const cat = stage.getLayoutSnapshot().actors.find((a) => a.id === 'cat');
      if (cat.y < minArcY) minArcY = cat.y;
    }
    assert.ok(minArcY <= -20 && minArcY >= -30, `Leapfrog parabolic arc peak should be ~26px, observed ${-minArcY}px`);
    const afterLeap = stage.getLayoutSnapshot();
    const catAfter = afterLeap.actors.find((a) => a.id === 'cat');
    const clawdAfter = afterLeap.actors.find((a) => a.id === 'clawd');
    assert.ok(catAfter.worldCx > clawdAfter.worldCx + 44, 'Cat must land cleanly on the far side of Clawd after leapfrog');

    // (b) 顺势跳上头顶搭便车（autoPerch）：底座散步驮着上层同步位移
    stage.triggerDemo('autoPerch');
    await new Promise((r) => setTimeout(r, 680));
    const perched = stage.getLayoutSnapshot();
    const catP = perched.actors.find((a) => a.id === 'cat');
    const clawdP = perched.actors.find((a) => a.id === 'clawd');
    assert.equal(catP.stackedOn, 'clawd', 'AutoPerch must land cat onto Clawd head');
    const startBaseCx = clawdP.worldCx;
    await new Promise((r) => setTimeout(r, 320));
    const movedSnap = stage.getLayoutSnapshot();
    const catMoved = movedSnap.actors.find((a) => a.id === 'cat');
    const clawdMoved = movedSnap.actors.find((a) => a.id === 'clawd');
    assert.notEqual(clawdMoved.worldCx, startBaseCx, 'Walking base must carry the stack forward');
    assert.equal(catMoved.worldCx, clawdMoved.worldCx, 'Perched rider must move in lockstep with walking base');

    // (c) 驻足礼貌互动后转身（greetTurn）
    stage.triggerDemo('unstack');
    const act = stage.triggerObstacle('cowboy', 'clawd', 'greetTurn');
    assert.equal(act, 'greetTurn');
    assert.equal(stage.getLayoutSnapshot().lastInteraction.type, 'greetTurn');
  } finally {
    stage.dispose();
  }
});

test('multi-tier totem stack (up to 5 tiers), pointer drag stacking, pull-out gravity settle, and vigorous side-hop dismount', async () => {
  const { stage, findMiniEl } = createInteractiveStageHarness({ miniPileEnabled: true, reducedMotion: false });
  try {
    // 1. 构建 4 层混搭图腾塔：clawd -> cowboy -> cat -> shades，再用鼠标指针拖拽 wizard 叠上第 5 层！
    assert.equal(stage.stackOnto('cowboy', 'clawd'), true);
    assert.equal(stage.stackOnto('cat', 'cowboy'), true);
    assert.equal(stage.stackOnto('shades', 'cat'), true);

    const snap4 = stage.getLayoutSnapshot();
    const shadesSnap = snap4.minis.find((m) => m.id === 'shades');
    const wizSnap0 = snap4.minis.find((m) => m.id === 'wizard');
    const wizEl = findMiniEl('wizard');

    // 模拟真实鼠标拖拽第 5 只迷你蟹 wizard 到塔顶 shades 头顶（perchY = shades.y - 16）悬停稳放松手
    const targetDropY = shadesSnap.y - 16;
    wizEl.dispatch('pointerdown', { clientX: wizSnap0.worldCx, clientY: 100 });
    wizEl.dispatch('pointermove', { clientX: shadesSnap.worldCx, clientY: 100 + targetDropY });
    await new Promise((r) => setTimeout(r, 45));
    wizEl.dispatch('pointerup', { clientX: shadesSnap.worldCx, clientY: 100 + targetDropY });

    const snap5 = stage.getLayoutSnapshot();
    assert.deepEqual(snap5.towers, [['clawd', 'cowboy', 'cat', 'shades', 'wizard']], '5-pet mode must support full 5-tier mixed totem stack');

    // 2. 抽走中间层 'cowboy'：上方 ['cat', 'shades', 'wizard'] 受重力顺滑下落补位，扣合在 'clawd' 头顶重组为 4 层塔！
    stage.pullFromStack('cowboy', 'settle');
    await new Promise((r) => setTimeout(r, 340));
    const snapSettledMid = stage.getLayoutSnapshot();
    assert.deepEqual(
      snapSettledMid.towers,
      [['clawd', 'cat', 'shades', 'wizard']],
      'Upper sub-tower must smoothly gravity-settle onto lower holder after middle pet is pulled out'
    );

    // 3. 抽走最底层底座 'clawd'：上方子塔 ['cat', 'shades', 'wizard'] 顺滑落回地面 y=0！
    stage.pullFromStack('clawd', 'settle');
    await new Promise((r) => setTimeout(r, 360));
    const snapSettledBottom = stage.getLayoutSnapshot();
    assert.deepEqual(
      snapSettledBottom.towers,
      [['cat', 'shades', 'wizard']],
      'Upper sub-tower must remain intact and settle smoothly onto ground when base is pulled out'
    );
    const catBase = snapSettledBottom.actors.find((a) => a.id === 'cat');
    assert.equal(catBase.y, 0, 'New root cat must settle cleanly on ground y=0');

    // 4. 剧烈动作（如 onFire）触发上方骑乘者轻巧侧跳落地解绑
    stage.triggerDemo('fire');
    await new Promise((r) => setTimeout(r, 450));
    const snapAfterFire = stage.getLayoutSnapshot();
    assert.deepEqual(snapAfterFire.towers, [], 'Vigorous action on base must dismount riders safely to ground');
  } finally {
    stage.dispose();
  }
});

test('three-stage chromaResonance state machine, diagonal spectrum flow, crystal ear glints, persistence, and 4-tap toggle', () => {
  // 验证对角线色相梯度与暗部体块阴影插值
  const cA = rig.evalChromaColorAt(2, 2, 0.1, false);
  const cB = rig.evalChromaColorAt(9, 6, 0.1, false);
  const cShadow = rig.evalChromaColorAt(2, 2, 0.1, true);
  assert.match(cA, /^#[0-9a-f]{6}$/);
  assert.notEqual(cA, cB, 'Chroma coat must vary diagonally across (gx + gy)');
  assert.notEqual(cA, cShadow, 'Shadow pixels must use darkened matching hue for blocky volume');

  const events = new EventTarget();
  const h1 = createInteractiveStageHarness({ miniPileEnabled: true, reducedMotion: false, windowEvents: {
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  } });
  try {
    // 搭起 3 层塔（clawd -> cowboy -> cat），但在前置编码门禁达成前连点 4 次绝不误触发
    h1.stage.stackOnto('cowboy', 'clawd');
    h1.stage.stackOnto('cat', 'cowboy');
    for (let i = 0; i < 4; i++) h1.stage.poke('cat');
    assert.equal(h1.stage.getLayoutSnapshot().chromaResonance.active, false, 'Must not awaken before both session gates');

    // 达成 Gate 1（算力调谐）+ Gate 2（编码锻造）
    h1.stage.notify('model-shift');
    h1.stage.notify('code-copied');
    const gated = h1.stage.getLayoutSnapshot().chromaResonance;
    assert.equal(gated.tuned, true);
    assert.equal(gated.forged, true);
    assert.equal(gated.active, false);

    // Gate 3：在 >=3 层叠塔态 1.8s 内连点小紫猫 4 次 -> 迸发 12 粒棱镜像素星屑并觉醒！
    for (let i = 0; i < 4; i++) h1.stage.poke('cat');
    const awakened = h1.stage.getLayoutSnapshot();
    assert.equal(awakened.chromaResonance.active, true, '4 taps in 3-tier tower after gates must awaken chromaResonance');
    assert.ok(awakened.chromaResonance.sparkCount >= 12, 'Awakening must burst >= 12 four-color prismatic sparks');
    assert.equal(h1.store.get('__op_chroma_v1'), '1', 'Must persist unlocked state to __op_chroma_v1');

    const catCanvasColors = h1.fillColors.get('ag-v2-mascot-canvas') || new Set();
    assert.ok(
      [...catCanvasColors].some((c) => c.toUpperCase() === '#FFFFFF'),
      'Chroma cat must paint pure #FFFFFF crystal ear glints'
    );

    const fx = h1.host.children.find(el => el.className === 'ag-v2-chroma-fx');
    assert.ok(fx.width > 0 && fx.height > 0);
    events.dispatchEvent(new Event('blur'));
    assert.deepEqual([fx.width, fx.height], [0, 0]);
    assert.equal(h1.stage.getLayoutSnapshot().chromaResonance.sparkCount, 0);
    for (const id of ['clawd', 'cat']) {
      const canvas = h1.findActorEl(id).children.find(el => el.className === 'ag-v2-mascot-canvas');
      assert.ok(canvas.width > 0 && canvas.height > 0, 'Blur must keep the last visible frame');
    }
    h1.stage.stepTick(1);
    assert.equal(h1.stage.getLayoutSnapshot().chromaResonance.sparkCount, 0, 'No new burst while blurred');
    assert.deepEqual([fx.width, fx.height], [0, 0]);
    events.dispatchEvent(new Event('focus'));
    assert.ok(h1.stage.getLayoutSnapshot().chromaResonance.sparkCount <= 1, 'Only a fresh trail spark may appear');

    // 验证跨会话重挂载自动恢复炫彩形态，且叠塔连点 4 次可自由切回原色紫猫
    const h2 = createInteractiveStageHarness({
      miniPileEnabled: false,
      reducedMotion: false,
      initialStore: { __op_chroma_v1: '1' },
    });
    try {
      assert.equal(h2.stage.getLayoutSnapshot().chromaResonance.active, true, 'Saved __op_chroma_v1=1 must restore on mount');
      // 双宠模式下叠成 2 层塔，连点 4 次切回原色紫猫
      h2.stage.stackOnto('cat', 'clawd');
      for (let i = 0; i < 4; i++) h2.stage.poke('cat');
      assert.equal(h2.stage.getLayoutSnapshot().chromaResonance.active, false, '4 taps in tower must toggle off back to classic purple coat');
      assert.equal(h2.store.has('__op_chroma_v1'), false, 'Toggling off must clear __op_chroma_v1');
    } finally {
      h2.stage.dispose();
    }
  } finally {
    h1.stage.dispose();
  }
});

test('#460 re-grabbing a toss and interrupting its recovery still lands the mascot', () => {
  const queue = [];
  const { stage, findActorEl } = createInteractiveStageHarness({
    mascot: 'quad', miniPileEnabled: false, windowEvents: {
      requestAnimationFrame(fn) { queue.push(fn); return queue.length; },
    },
  });
  let now = performance.now();
  const frame = () => {
    now += 16;
    for (const callback of queue.splice(0)) callback(now);
  };
  const actor = () => stage.getLayoutSnapshot().actors.find(a => a.id === 'clawd');
  const pointer = (type, clientY) => findActorEl('clawd').dispatch(type, { clientX: 480, clientY, buttons: 1 });
  try {
    pointer('pointerdown', 70);
    pointer('pointerup', 70);
    assert.equal(actor().pokeCount, 1);
    pointer('pointerdown', 70);
    pointer('pointermove', 15);
    pointer('pointerup', 15);
    frame();
    assert.ok(actor().footY < -10);
    pointer('pointerdown', 20);
    stage.stepTick(1);
    frame();
    assert.ok(actor().footY < -1);
    pointer('pointerup', 20);
    assert.equal(actor().pokeCount, 2);
    for (let i = 0; i < 120; i++) {
      frame();
      if (i % 6 === 0) stage.stepTick(1);
    }
    assert.equal(actor().y, 0);
  } finally { stage.dispose(); }
});

test('high-rate pointer dragging of mini-crabs and main actors disables CSS transition lag and writes subpixel GPU transforms directly', () => {
  const { host, stage, findMiniEl, findActorEl } = createInteractiveStageHarness({ miniPileEnabled: true, reducedMotion: false });
  try {
    let rectReadsDuringMove = 0;
    const origRect = host.getBoundingClientRect;
    host.getBoundingClientRect = () => {
      rectReadsDuringMove += 1;
      return origRect();
    };

    const miniEl = findMiniEl('cowboy');
    const snap0 = stage.getLayoutSnapshot().minis.find((m) => m.id === 'cowboy');
    miniEl.dispatch('pointerdown', { clientX: snap0.worldCx, clientY: 100 });
    rectReadsDuringMove = 0;

    // 模拟 1000Hz 电竞鼠标连续亚像素微移
    miniEl.dispatch('pointermove', { clientX: snap0.worldCx + 8.37, clientY: 91.64 });
    miniEl.dispatch('pointermove', { clientX: snap0.worldCx + 14.73, clientY: 84.28 });
    assert.equal(rectReadsDuringMove, 0, 'pointermove must perform 0 synchronous getBoundingClientRect reflows');
    assert.equal(miniEl.getAttribute('data-direct'), '1', 'Dragging mini-crab must lock data-direct="1" to bypass 180ms steps(2,end) CSS transition');
    assert.equal(miniEl.style.transition, 'none', 'Inline transition must be none during drag');
    assert.match(miniEl.style.transform, /\d+\.\d+px/, 'Subpixel coordinates must stream directly without coarse integer rounding lag');

    miniEl.dispatch('pointerup', { clientX: snap0.worldCx + 14.73, clientY: 84.28 });

    // Mascot elements must never expose hover title tooltips
    const clawdEl = findActorEl('clawd');
    const catEl = findActorEl('cat');
    assert.equal(clawdEl.getAttribute('title'), null, 'Clawd must never show hover title tooltip');
    assert.equal(catEl.getAttribute('title'), null, 'Cat must never show hover title tooltip');
    assert.equal(miniEl.getAttribute('title'), null, 'Mini crabs must never show hover title tooltip');

    // 主宠同步验证零重排与直通锁
    const catCx0 = stage.getLayoutSnapshot().actors.find((a) => a.id === 'cat').worldCx;
    catEl.dispatch('pointerdown', { clientX: catCx0, clientY: 100 });
    rectReadsDuringMove = 0;
    catEl.dispatch('pointermove', { clientX: catCx0 - 12.42, clientY: 88.15 });
    assert.equal(rectReadsDuringMove, 0, 'Actor pointermove must also perform 0 getBoundingClientRect reflows');
    assert.equal(catEl.getAttribute('data-direct'), '1');
    assert.equal(catEl.style.transition, 'none');
    catEl.dispatch('pointerup', { clientX: catCx0 - 12.42, clientY: 88.15 });
  } finally {
    stage.dispose();
  }
});

test('reducedMotion pauses idle heartbeat to 0fps (timerIntervalMs=0) and revives 100ms heartbeat on setState unfreeze', () => {
  const h = createInteractiveStageHarness({ miniPileEnabled: true, reducedMotion: false });
  try {
    assert.equal(h.stage.getLayoutSnapshot().perf.timerIntervalMs, 100);
    assert.equal(h.stage.getLayoutSnapshot().perf.timerPaused, false);

    // 切换全局禁动效 reducedMotion: true（非流式忙碌态）-> 立即停表至 0fps
    h.stage.setState({ reducedMotion: true });
    const pausedSnap = h.stage.getLayoutSnapshot();
    assert.equal(pausedSnap.reducedMotion, true);
    assert.equal(pausedSnap.perf.timerIntervalMs, 0, 'Idle reducedMotion must stop 100ms heartbeat to 0fps');
    assert.equal(pausedSnap.perf.timerPaused, true);

    // 在 reducedMotion (motionLevel='off') 下即使进入流式忙碌态，仍保持 0fps 停摆并同步一次单帧姿态
    h.stage.setState({ streaming: true });
    assert.equal(h.stage.getLayoutSnapshot().perf.timerIntervalMs, 0);
    assert.equal(h.stage.getLayoutSnapshot().perf.timerPaused, true);
    h.stage.setState({ streaming: false });
    assert.equal(h.stage.getLayoutSnapshot().perf.timerIntervalMs, 0);

    // 从 reducedMotion: true 解冻切回 false -> 立即复活 100ms 心跳，绝不僵死！
    h.stage.setState({ reducedMotion: false });
    const revivedSnap = h.stage.getLayoutSnapshot();
    assert.equal(revivedSnap.reducedMotion, false);
    assert.equal(revivedSnap.perf.timerIntervalMs, 100, 'Unfreezing reducedMotion must revive 100ms heartbeat immediately');
    assert.equal(revivedSnap.perf.timerPaused, false);
  } finally {
    h.stage.dispose();
  }
});

test('OP-1 & OP-3 regressions: streamDone error worry pose, window blur drag release, dynamic DPR resize & clean DOM dispose', () => {
  const winListeners = new Map();
  const mockWin = {
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: false }),
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      for (const fn of [...(winListeners.get(type) || [])]) fn({ type });
    },
  };
  const makeNode = (tag) => {
    const listeners = new Map();
    const attrs = new Map();
    const children = [];
    return {
      tagName: tag.toUpperCase(),
      ownerDocument: null,
      clientWidth: 720,
      width: 96,
      height: 84,
      className: '',
      dataset: {},
      style: {},
      children,
      get firstChild() { return children[0] || null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(c) { children.push(c); return c; },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); return c; },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 720, bottom: 84, width: 720, height: 84 }),
      addEventListener(t, f) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(f); },
      removeEventListener(t, f) { listeners.get(t)?.delete(f); },
      dispatch(t, ev = {}) { for (const fn of [...(listeners.get(t) || [])]) fn({ type: t, button: 0, preventDefault() {}, stopPropagation() {}, ...ev }); },
      getContext: (k) => k === '2d' ? { save() {}, restore() {}, setTransform() {}, clearRect() {}, beginPath() {}, rect() {}, clip() {}, translate() {}, scale() {}, rotate() {}, fillRect() {}, drawImage() {} } : null,
    };
  };
  const doc = {
    hidden: false,
    defaultView: mockWin,
    createElement(tag) {
      const n = makeNode(tag);
      n.ownerDocument = doc;
      return n;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const hostEl = doc.createElement('div');
  const stage = rig.mountDualMascotStage(hostEl, { miniPileEnabled: true, reducedMotion: true });

  // 1. Error termination sets 'worry' + 'sweat' instead of celebrating
  stage.notify('streamDone', { error: true });
  const errSnap = stage.getLayoutSnapshot();
  assert.ok(errSnap.actors.every((a) => a.pose === 'worry' && a.sym === 'sweat'));

  // 2. Dynamic multi-monitor DPR change resizes actor & mini-crab canvases on next render
  const catActorEl = hostEl.children.find((n) => n.getAttribute('data-mascot-id') === 'cat');
  assert.equal(catActorEl.children[0].width, 96);
  mockWin.devicePixelRatio = 2;
  stage.notify('activity');
  stage.setState({ camp: 'claude' });
  assert.equal(catActorEl.children[0].width, 192, 'Actor canvas must rescale to 2x DPR when moved across displays');

  // 3. Window blur during active drag releases dragging state and settles back to ground
  catActorEl.dispatch('pointerdown', { clientX: 600, clientY: 80 });
  catActorEl.dispatch('pointermove', { clientX: 120, clientY: 40 });
  assert.equal(catActorEl.getAttribute('data-dragging'), '1');
  mockWin.dispatch('blur');
  assert.equal(catActorEl.getAttribute('data-dragging'), null, 'Window blur must release mid-air drag lock');
  assert.equal(stage.getLayoutSnapshot().actors.find((a) => a.id === 'cat').footY, 0);

  // 4. dispose() removes all mounted DOM subtrees from hostEl (includes .ag-v2-habitat-prop)
  assert.equal(hostEl.children.length, 5);
  stage.dispose();
  assert.equal(hostEl.children.length, 0, 'dispose() must detach all stage children from hostEl');
});

test('Issue #1 & perf guard: dual mascots (cat + clawd) track side-panel push/drag-snap/close-rebound via rAF, skip unaffected pets, and pulse bar uses 0-reflow ResizeObserver tiers', async () => {
  const winListeners = new Map();
  let roCb = null, roDisconnected = false, rafQueue = [], passiveCount = 0;
  const prevRO = globalThis.ResizeObserver;
  class FakeRO {
    constructor(cb) { roCb = cb; }
    observe() {}
    disconnect() { roDisconnected = true; }
  }
  globalThis.ResizeObserver = FakeRO;
  const mockWin = {
    devicePixelRatio: 1,
    ResizeObserver: FakeRO,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame(fn) { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame() {},
    addEventListener(type, fn, opts) {
      if (opts && typeof opts === 'object' && opts.passive) passiveCount++;
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
    dispatch(type) { for (const fn of [...(winListeners.get(type) || [])]) fn({ type }); },
  };
  const flushRaf = () => { const q = rafQueue.splice(0); for (const fn of q) fn(performance.now()); };
  const makeNode = (tag) => {
    const listeners = new Map(), attrs = new Map(), children = [];
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      ownerDocument: null,
      width: 96,
      height: 84,
      className: '',
      dataset: {},
      style: {},
      children,
      get firstChild() { return children[0] || null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(c) { children.push(c); return c; },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); return c; },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 720, bottom: 84, width: 720, height: 84 }),
      addEventListener(t, f) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(f); },
      removeEventListener(t, f) { listeners.get(t)?.delete(f); },
      getContext: (k) => k === '2d' ? { save() {}, restore() {}, setTransform() {}, clearRect() {}, beginPath() {}, rect() {}, clip() {}, translate() {}, scale() {}, rotate() {}, fillRect() {}, drawImage() {} } : null,
    };
    return node;
  };
  const doc = { hidden: false, defaultView: mockWin, createElement(tag) { const n = makeNode(tag); n.ownerDocument = doc; return n; }, addEventListener() {}, removeEventListener() {} };
  const hostEl = doc.createElement('div');
  Object.setPrototypeOf(hostEl, { get clientWidth() { return 720; } });

  try {
    const stage = rig.mountDualMascotStage(hostEl, { miniPileEnabled: false, reducedMotion: true });
    assert.ok(roCb, 'Must attach ResizeObserver to stage host');
    assert.ok(passiveCount >= 3, 'Window pointer listeners must be passive');

    const snap0 = stage.getLayoutSnapshot();
    const cat0 = snap0.actors.find((a) => a.id === 'cat').x;
    const clawd0 = snap0.actors.find((a) => a.id === 'clawd').x;
    const draws0 = snap0.perf.canvasDraws;

    // 1) Side panel widens (stage shrinks 720 -> 360): BOTH cat & clawd get pushed left cleanly in a single rAF batch
    roCb([{ contentRect: { width: 520 } }]);
    roCb([{ contentRect: { width: 360 } }]);
    assert.equal(rafQueue.length, 1, 'Multiple ResizeObserver ticks in same frame must coalesce into 1 rAF');
    flushRaf();
    const snapNarrow = stage.getLayoutSnapshot();
    const catN = snapNarrow.actors.find((a) => a.id === 'cat').x;
    const clawdN = snapNarrow.actors.find((a) => a.id === 'clawd').x;
    assert.ok(catN < cat0 - 150 && clawdN < clawd0 - 150, `Both cat (${cat0}->${catN}) and clawd (${clawd0}->${clawdN}) must be pushed left`);
    assert.equal(snapNarrow.perf.canvasDraws, draws0, 'Side-panel push only updates GPU translate3d and must not trigger redundant canvasDraws');

    // 2) Dragging side panel back right (pointerdown active): BOTH follow right edge smoothly
    mockWin.dispatch('pointerdown');
    roCb([{ contentRect: { width: 500 } }]);
    flushRaf();
    const snapMid = stage.getLayoutSnapshot();
    assert.ok(snapMid.actors.find((a) => a.id === 'cat').x > catN + 80, 'cat must snap-follow right edge during drag');
    assert.ok(snapMid.actors.find((a) => a.id === 'clawd').x > clawdN + 80, 'clawd must snap-follow right edge during drag');
    assert.equal(snapMid.perf.canvasDraws, draws0, 'Side-panel drag-snap must not trigger redundant canvasDraws');

    // 3) Closing side panel (pointerup + wide jump to 720): BOTH rebound back to original right-side positions
    mockWin.dispatch('pointerup');
    roCb([{ contentRect: { width: 620 } }]);
    flushRaf();
    roCb([{ contentRect: { width: 720 } }]);
    flushRaf();
    await new Promise((r) => setTimeout(r, 340));
    const snapBack = stage.getLayoutSnapshot();
    assert.ok(Math.abs(snapBack.actors.find((a) => a.id === 'cat').x - cat0) <= 6, 'cat must rebound back to original right position');
    assert.ok(Math.abs(snapBack.actors.find((a) => a.id === 'clawd').x - clawd0) <= 6, 'clawd must rebound back to original right position');

    // 4) Clean dispose removes ResizeObserver & all passive window listeners
    stage.dispose();
    assert.equal(roDisconnected, true, 'dispose() must disconnect ResizeObserver');
    assert.equal((winListeners.get('pointerdown')?.size || 0), 0, 'dispose() must remove pointerdown listener');
  } finally {
    globalThis.ResizeObserver = prevRO;
  }

  // 5) Verify v2.38 telemetry-bar.js mounts Shadow DOM #ag-prism-pulse-bar with includeQuota:false and cleans up on destroy()
  const tbMod = require('../vendor/pulse-dashboard/telemetry-bar.js');
  const makeTbNode = (tag) => {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: String(tag).toUpperCase(),
      id: '',
      className: '',
      hidden: false,
      isConnected: true,
      parentNode: null,
      parentElement: null,
      children: [],
      textContent: '',
      get firstChild() { return this.children[0] || null; },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') this.id = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(c) { c.parentNode = el; c.parentElement = el; el.children.push(c); return c; },
      insertBefore(c, ref) {
        c.parentNode = el; c.parentElement = el;
        const idx = el.children.indexOf(ref);
        if (idx >= 0) el.children.splice(idx, 0, c);
        else el.children.push(c);
        return c;
      },
      removeChild(c) { const i = el.children.indexOf(c); if (i >= 0) el.children.splice(i, 1); c.parentNode = c.parentElement = null; return c; },
      remove() { if (el.parentNode) el.parentNode.removeChild(el); el.isConnected = false; },
      attachShadow() {
        el.shadowRoot = makeTbNode('shadow-root');
        return el.shadowRoot;
      },
      addEventListener(t, fn) { listeners.set(t, fn); },
      removeEventListener(t) { listeners.delete(t); },
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
    };
    return el;
  };
  const footer = makeTbNode('div');
  footer.className = 'agy-composer-footer';
  footer.appendChild(makeTbNode('div'));
  footer.appendChild(makeTbNode('div'));
  const pDoc = {
    hidden: false,
    documentElement: { getAttribute: () => 'zh-CN' },
    body: makeTbNode('body'),
    createElement: (tag) => makeTbNode(tag),
    querySelector: (sel) => (sel.includes('agy-composer-footer') ? footer : sel.includes('conversation-view') ? {} : null),
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const rpcInputs = [];
  const pWin = {
    document: pDoc,
    location: { href: 'http://127.0.0.1/c/11111111-2222-3333-4444-555555555555' },
    __agPrismMetricsBridge: {
      getMetrics: async (input) => {
        rpcInputs.push(input);
        return { speed: { latestTps: 68.4, cache: { hitRate: 0.91 }, tokens: { totalTokens: 42000 } } };
      },
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const ctl = tbMod.createTelemetryController({ win: pWin, doc: pDoc });
  ctl.sync({ telemetryModule: 'auto', telemetryMetrics: 'speed,cache', language: 'zh-CN' });
  await ctl.refresh(true);
  const barHost = footer.children.find((c) => c.id === 'ag-prism-pulse-bar');
  assert.ok(barHost && barHost.shadowRoot, 'telemetry-bar must mount Shadow DOM #ag-prism-pulse-bar inside composer footer');
  assert.equal(barHost.hidden, false, 'telemetry-bar must show when live speed/cache snapshot arrives');
  assert.ok(rpcInputs.length >= 1 && rpcInputs.every((i) => i.includeQuota === false), 'telemetry-bar must never poll quota (includeQuota: false)');
  ctl.destroy();
  assert.equal(footer.children.some((c) => c.id === 'ag-prism-pulse-bar'), false, 'destroy() must remove #ag-prism-pulse-bar');
});

test('Red-team regressions: wide rebound (reducedMotion=false), narrower restore order, mini tower syncTower, TIER_CSS specificity, and late/rebuild ResizeObserver rebind', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { performance } = require('node:perf_hooks');

  // Helper to mount a stage with controllable ResizeObserver + rAF
  const createStageHarness = (initW, opts = {}) => {
    let roCb = null;
    let curW = initW;
    const rafQueue = [];
    const winListeners = new Map();
    const prevRO = globalThis.ResizeObserver;
    class TestRO {
      constructor(cb) { roCb = cb; }
      observe() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = TestRO;
    const mockWin = {
      devicePixelRatio: 1,
      ResizeObserver: TestRO,
      matchMedia: () => ({ matches: false }),
      requestAnimationFrame(fn) { rafQueue.push(fn); return rafQueue.length; },
      cancelAnimationFrame() {},
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
    };
    const makeNode = (tag) => {
      const listeners = new Map(), attrs = new Map(), children = [];
      return {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        ownerDocument: null,
        width: 96,
        height: 84,
        className: '',
        dataset: {},
        style: {},
        children,
        get firstChild() { return children[0] || null; },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) ?? null; },
        removeAttribute(k) { attrs.delete(k); },
        appendChild(c) { children.push(c); return c; },
        removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); return c; },
        getBoundingClientRect: () => ({ left: 0, top: 0, right: curW, bottom: 84, width: curW, height: 84 }),
        addEventListener(t, f) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(f); },
        removeEventListener(t, f) { listeners.get(t)?.delete(f); },
        getContext: (k) => (k === '2d' ? { save() {}, restore() {}, setTransform() {}, clearRect() {}, beginPath() {}, rect() {}, clip() {}, translate() {}, scale() {}, rotate() {}, fillRect() {}, drawImage() {} } : null),
      };
    };
    const doc = {
      hidden: false,
      defaultView: mockWin,
      createElement(tag) { const n = makeNode(tag); n.ownerDocument = doc; return n; },
      addEventListener() {},
      removeEventListener() {},
    };
    const hostEl = doc.createElement('div');
    Object.setPrototypeOf(hostEl, { get clientWidth() { return curW; } });
    const stage = rig.mountDualMascotStage(hostEl, { miniPileEnabled: Boolean(opts.miniPileEnabled), reducedMotion: Boolean(opts.reducedMotion) });
    const resizeTo = (nextW) => {
      curW = nextW;
      roCb([{ contentRect: { width: nextW } }]);
      const q = rafQueue.splice(0);
      for (const fn of q) fn(performance.now());
    };
    const flushBallistic = async (steps = 90) => {
      let now = performance.now();
      for (let i = 0; i < steps && rafQueue.length > 0; i++) {
        now += 16.7;
        const q = rafQueue.splice(0);
        for (const fn of q) fn(now);
      }
    };
    const waitRebound = async (pred, maxMs = 1200) => {
      const deadline = Date.now() + maxMs;
      await new Promise((r) => setTimeout(r, 200));
      while (Date.now() < deadline) {
        await flushBallistic(100);
        if (!pred || pred(stage.getLayoutSnapshot())) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      await flushBallistic(100);
    };
    const cleanup = () => {
      stage.dispose();
      globalThis.ResizeObserver = prevRO;
    };
    return { stage, resizeTo, flushBallistic, waitRebound, cleanup };
  };

  // ① reducedMotion: false wide screen (1100 -> 360 -> 1100) rebounds accurately without stalling at 351px
  {
    const h = createStageHarness(1100, { miniPileEnabled: false, reducedMotion: false });
    try {
      const snap0 = h.stage.getLayoutSnapshot();
      const cat0 = snap0.actors.find((a) => a.id === 'cat').x;
      const clawd0 = snap0.actors.find((a) => a.id === 'clawd').x;
      assert.ok(cat0 > 950 && clawd0 > 880, `Wide stage should place mascots near right edge (cat=${cat0}, clawd=${clawd0})`);

      h.resizeTo(360);
      const snapN = h.stage.getLayoutSnapshot();
      assert.ok(snapN.actors.find((a) => a.id === 'clawd').x <= 270, 'Clawd must push left at 360px');

      // Multi-step expand with debounce reset
      h.resizeTo(700);
      await new Promise((r) => setTimeout(r, 60));
      h.resizeTo(1100);
      await h.waitRebound((s) => {
        const cb = s.actors.find((a) => a.id === 'cat').x;
        const db = s.actors.find((a) => a.id === 'clawd').x;
        return Math.abs(cb - cat0) <= 2 && Math.abs(db - clawd0) <= 2;
      });

      const snapBack = h.stage.getLayoutSnapshot();
      const catBack = snapBack.actors.find((a) => a.id === 'cat').x;
      const clawdBack = snapBack.actors.find((a) => a.id === 'clawd').x;
      assert.ok(Math.abs(catBack - cat0) <= 2, `cat must rebound accurately on 1100px wide screen (${cat0} vs ${catBack})`);
      assert.ok(Math.abs(clawdBack - clawd0) <= 2, `clawd must rebound accurately on 1100px wide screen (${clawd0} vs ${clawdBack})`);
      assert.notEqual(snapBack.lastInteraction.type, 'ballisticBump', 'Rebound flights must not mid-air bump each other');
    } finally {
      h.cleanup();
    }
  }

  // ② Restore to narrower window (720 -> 360 -> 580): no overlap and no order inversion
  {
    const h = createStageHarness(720, { miniPileEnabled: false, reducedMotion: false });
    try {
      const snap0 = h.stage.getLayoutSnapshot();
      const cat0 = snap0.actors.find((a) => a.id === 'cat').x;
      const clawd0 = snap0.actors.find((a) => a.id === 'clawd').x;
      assert.ok(cat0 > clawd0, 'Baseline gemini camp puts cat right of clawd');

      h.resizeTo(360);
      const snapN = h.stage.getLayoutSnapshot();
      const clawdN = snapN.actors.find((a) => a.id === 'clawd').x;
      h.resizeTo(580);
      await h.waitRebound((s) => {
        const c1 = s.actors.find((a) => a.id === 'cat').x;
        const d1 = s.actors.find((a) => a.id === 'clawd').x;
        return d1 > clawdN + 60 && c1 - d1 >= 56;
      });

      const snap580 = h.stage.getLayoutSnapshot();
      const cat1 = snap580.actors.find((a) => a.id === 'cat').x;
      const clawd1 = snap580.actors.find((a) => a.id === 'clawd').x;
      assert.ok(cat1 - clawd1 >= 56, `Restoring to narrower 580px must preserve >= 56px gap without order flip (cat=${cat1}, clawd=${clawd1})`);
    } finally {
      h.cleanup();
    }
  }

  // ③ Mini-crab tower push/pull syncTower keeps exact worldCx without 16px left offset
  {
    const h = createStageHarness(720, { miniPileEnabled: true, reducedMotion: true });
    try {
      assert.equal(h.stage.stackOnto('cowboy', 'clawd'), true);
      h.resizeTo(360);
      const snapN = h.stage.getLayoutSnapshot();
      const clawdN = snapN.actors.find((a) => a.id === 'clawd');
      const cowboyN = snapN.minis.find((m) => m.id === 'cowboy');
      assert.ok(Math.abs(cowboyN.worldCx - clawdN.worldCx) <= 1, `Stacked mini crab worldCx (${cowboyN.worldCx}) must match clawd worldCx (${clawdN.worldCx}) during push`);

      h.resizeTo(720);
      await h.waitRebound((s) => s.actors.find((a) => a.id === 'clawd').x > clawdN.x + 100);
      const snapR = h.stage.getLayoutSnapshot();
      const clawdR = snapR.actors.find((a) => a.id === 'clawd');
      const cowboyR = snapR.minis.find((m) => m.id === 'cowboy');
      assert.ok(Math.abs(cowboyR.worldCx - clawdR.worldCx) <= 1, `Stacked mini crab worldCx (${cowboyR.worldCx}) must match clawd worldCx (${clawdR.worldCx}) after rebound`);
    } finally {
      h.cleanup();
    }
  }

  // ④ Verify v2.38 telemetry-bar.js native Context popover fusion (TTFT / tok/s / Cache% / >=80% /compact button) and clean destroy()
  {
    const tbMod = require('../vendor/pulse-dashboard/telemetry-bar.js');
    const makeEl = (tag) => {
      const attrs = new Map();
      const el = {
        tagName: String(tag).toUpperCase(),
        id: '',
        className: '',
        textContent: '',
        isConnected: true,
        parentNode: null,
        children: [],
        get firstChild() { return this.children[0] || null; },
        setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') this.id = String(v); },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        hasAttribute(k) { return attrs.has(k); },
        removeAttribute(k) { attrs.delete(k); },
        appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
        removeChild(c) { const i = el.children.indexOf(c); if (i >= 0) el.children.splice(i, 1); c.parentNode = null; return c; },
        remove() { if (el.parentNode) el.parentNode.removeChild(el); },
        addEventListener() {},
        removeEventListener() {},
        querySelector(sel) {
          for (const c of el.children) {
            if (sel.includes('data-ag-prism-native-telemetry') && c.getAttribute('data-ag-prism-native-telemetry') === '1') return c;
            if (sel.includes('data-ag-prism-compact-btn') && c.getAttribute('data-ag-prism-compact-btn') === '1') return c;
            const sub = c.querySelector(sel);
            if (sub) return sub;
          }
          return null;
        },
        querySelectorAll: () => [],
      };
      return el;
    };
    const trigger = makeEl('button');
    trigger.setAttribute('data-testid', 'context-usage-indicator');
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', 'native-ctx-pop');
    trigger.setAttribute('aria-label', 'Context 84% used');
    const popover = makeEl('div');
    popover.id = 'native-ctx-pop';
    popover.textContent = 'Context window 84% used';

    const pDoc = {
      hidden: false,
      documentElement: { getAttribute: () => 'en' },
      body: makeEl('body'),
      createElement: (t) => makeEl(t),
      getElementById: (id) => (id === 'native-ctx-pop' ? popover : null),
      querySelector: (sel) => (sel.includes('context-usage-indicator') ? trigger : null),
      querySelectorAll: (sel) => (sel.includes('data-ag-prism-native-telemetry') ? popover.children.filter((c) => c.getAttribute('data-ag-prism-native-telemetry') === '1') : []),
      addEventListener() {},
      removeEventListener() {},
    };
    const pWin = {
      document: pDoc,
      location: { href: 'http://127.0.0.1/c/11111111-2222-3333-4444-555555555555' },
      requestAnimationFrame: (fn) => { fn(); return 1; },
      __agPrismMetricsBridge: {
        getMetrics: async () => ({ speed: { ttftSeconds: 0.42, latestTps: 75.2, peakTps: 98.0, cache: { hitRate: 0.88 } } }),
      },
      addEventListener() {},
      removeEventListener() {},
    };
    const ctl = tbMod.createTelemetryController({ win: pWin, doc: pDoc });
    try {
      ctl.sync({ telemetryModule: 'auto', telemetryPopoverStyle: 'native', language: 'en' });
      await ctl.refresh(true);
      ctl.__test.syncNativePopover();
      const sec = popover.querySelector('[data-ag-prism-native-telemetry="1"]');
      assert.ok(sec, 'telemetry-bar must fuse Prism Live Telemetry section into native context popover');
      assert.equal(sec.querySelector('[data-ag-prism-compact-btn="1"]'), null, '/compact button removed from telemetry popover');
    } finally {
      ctl.destroy();
    }
    assert.equal(popover.querySelector('[data-ag-prism-native-telemetry="1"]'), null, 'destroy() must clean up injected native popover section');
  }
});

test('Issue #2/#4/#5 regressions: RLE fillRect batching pixel-equivalence, tier-3 write animation, Cat sleep 100% static cache hit, and win-blur 0fps pause/wake', async () => {
  // 1) RLE batching significantly cuts fillRect & fillStyle calls while producing 100% identical per-pixel output
  const makeRaster = (w, h) => {
    const grid = Array.from({ length: h }, () => Array(w).fill(''));
    let fillRectCalls = 0;
    let fillStyleWrites = 0;
    let curFill = '';
    const ctx = {
      get fillStyle() { return curFill; },
      set fillStyle(v) { curFill = String(v); fillStyleWrites += 1; },
      fillRect(x, y, rw, rh) {
        fillRectCalls += 1;
        for (let py = y; py < y + rh; py++) {
          if (py < 0 || py >= h) continue;
          for (let px = x; px < x + rw; px++) {
            if (px >= 0 && px < w) grid[py][px] = curFill;
          }
        }
      },
    };
    return { grid, ctx, stats: () => ({ fillRectCalls, fillStyleWrites }) };
  };

  const drawNaive = (ctx, oxGrid, oyGrid, pxSize, palette, layers, colorResolver = null) => {
    for (const part of layers) {
      if (!part || !part.rows || !part.rows.length) continue;
      for (let ry = 0; ry < part.rows.length; ry++) {
        const row = part.rows[ry];
        for (let rx = 0; rx < row.length; rx++) {
          const ch = row[rx];
          if (ch === '.' || ch === ' ') continue;
          const gx = part.ox + rx;
          const gy = part.oy + ry;
          const color = colorResolver ? colorResolver(ch, gx, gy, palette) : palette[ch];
          if (!color) continue;
          ctx.fillStyle = color;
          ctx.fillRect((oxGrid + gx) * pxSize, (oyGrid + gy) * pxSize, pxSize, pxSize);
        }
      }
    }
  };

  let totalNaiveRects = 0;
  let totalRleRects = 0;
  let totalNaiveFills = 0;
  let totalRleFills = 0;
  for (const kind of ['clawd', 'cat']) {
    for (const pose of ['idle', 'write', 'sleep', 'walk', 'onFire', 'cheerSticks']) {
      const layers = rig.buildClipLayers(kind, pose, 3, { clipTick: 3 });
      const resolver =
        kind === 'cat' && pose === 'idle'
          ? (ch, gx, gy, pal) =>
              ch === '#'
                ? rig.evalChromaColorAt(gx, gy, 0.25, false)
                : ch === 's'
                  ? rig.evalChromaColorAt(gx, gy, 0.25, true)
                  : pal[ch]
          : null;
      const rNaive = makeRaster(96, 84);
      const rRle = makeRaster(96, 84);
      drawNaive(rNaive.ctx, 8, 17, 3, rig.PALETTES[kind], layers, resolver);
      rig.drawLayerSet(rRle.ctx, 8, 17, 3, rig.PALETTES[kind], layers, resolver);
      assert.deepEqual(rRle.grid, rNaive.grid, `RLE pixel grid must match cell-by-cell draw 100% for ${kind}:${pose}`);
      if (!resolver) {
        totalNaiveRects += rNaive.stats().fillRectCalls;
        totalRleRects += rRle.stats().fillRectCalls;
        totalNaiveFills += rNaive.stats().fillStyleWrites;
        totalRleFills += rRle.stats().fillStyleWrites;
      }
    }
  }
  for (const id of ['cowboy', 'shades', 'wizard']) {
    const layers = [rig.MINI_SPRITES[id]];
    const rNaive = makeRaster(40, 32);
    const rRle = makeRaster(40, 32);
    drawNaive(rNaive.ctx, 2, 5, 2, rig.PALETTES[id], layers);
    rig.drawLayerSet(rRle.ctx, 2, 5, 2, rig.PALETTES[id], layers);
    assert.deepEqual(rRle.grid, rNaive.grid, `RLE mini-crab pixel grid must match 100% for ${id}`);
    totalNaiveRects += rNaive.stats().fillRectCalls;
    totalRleRects += rRle.stats().fillRectCalls;
  }
  assert.ok(totalRleRects < totalNaiveRects * 0.35, `Expected >65% fillRect reduction (${totalRleRects} vs ${totalNaiveRects})`);
  assert.ok(totalRleFills < totalNaiveFills * 0.15, `Expected >85% fillStyle reduction (${totalRleFills} vs ${totalNaiveFills})`);

  // 2) Cat 'sleep' pose keeps static tail across all ticks so static frame cache hits 100%
  const sleepRef = rig.buildClipLayers('cat', 'sleep', 0);
  for (let t = 1; t <= 16; t++) {
    assert.deepEqual(
      rig.buildClipLayers('cat', 'sleep', t),
      sleepRef,
      `Cat sleep layers must not flip tail at tick=${t}`
    );
  }

  // 3) Live stage: Cached 2D context, write pose streamTier===3 frame alternation, Cat sleep 0 redraws, and win-blur 0fps pause/wake
  let getCtxCalls = 0;
  let catClears = 0;
  const winListeners = new Map();
  let moCb = null;
  let moDisconnected = false;
  const htmlAttrs = new Map();
  const mockHtml = {
    getAttribute: (k) => (htmlAttrs.has(k) ? htmlAttrs.get(k) : null),
    setAttribute(k, v) { htmlAttrs.set(k, String(v)); if (moCb) moCb([{ attributeName: k }]); },
    removeAttribute(k) { htmlAttrs.delete(k); if (moCb) moCb([{ attributeName: k }]); },
  };
  const mockWin = {
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: false }),
    MutationObserver: class {
      constructor(cb) { moCb = cb; }
      observe() {}
      disconnect() { moDisconnected = true; }
    },
    addEventListener(t, fn) {
      if (!winListeners.has(t)) winListeners.set(t, new Set());
      winListeners.get(t).add(fn);
    },
    removeEventListener(t, fn) { winListeners.get(t)?.delete(fn); },
    dispatch(t) { for (const fn of [...(winListeners.get(t) || [])]) fn({ type: t }); },
  };
  const makeEl = (tag) => {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      ownerDocument: null,
      parentNode: null,
      clientWidth: 720,
      width: 96,
      height: 84,
      className: '',
      dataset: {},
      style: {},
      children,
      get firstChild() { return children[0] || null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(c) { c.parentNode = el; children.push(c); return c; },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); return c; },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 720, bottom: 84, width: 720, height: 84 }),
      addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); },
      removeEventListener(t, fn) { listeners.get(t)?.delete(fn); },
      getContext(kind) {
        if (kind !== '2d') return null;
        getCtxCalls += 1;
        return {
          imageSmoothingEnabled: false,
          fillStyle: '',
          save() {}, restore() {}, setTransform() {},
          clearRect() {
            if (el.parentNode?.getAttribute?.('data-mascot-id') === 'cat') catClears += 1;
          },
          beginPath() {}, rect() {}, clip() {}, translate() {}, scale() {}, rotate() {}, fillRect() {}, drawImage() {},
        };
      },
    };
    return el;
  };
  const mockDoc = {
    hidden: false,
    documentElement: mockHtml,
    defaultView: mockWin,
    createElement(t) { const n = makeEl(t); n.ownerDocument = mockDoc; return n; },
    addEventListener() {},
    removeEventListener() {},
  };
  const host = mockDoc.createElement('div');
  const stage = rig.mountDualMascotStage(host, {
    camp: 'gemini',
    streaming: true,
    streamTier: 3,
    miniPileEnabled: true,
    reducedMotion: false,
  });

  try {
    const initialCtxCalls = getCtxCalls;
    assert.equal(initialCtxCalls, 5, 'Should acquire 2D context exactly once for 2 main actors + 3 mini crabs (0 habitat canvas)');

    // Verify streamTier === 3 write pose alternates frames across ticks instead of freezing on even localTick
    const seenWriteFrames = new Set([
      stage.getLayoutSnapshot().actors.find((a) => a.id === 'cat').renderCache.frameIdx,
    ]);
    await new Promise((r) => setTimeout(r, 240));
    seenWriteFrames.add(stage.getLayoutSnapshot().actors.find((a) => a.id === 'cat').renderCache.frameIdx);
    await new Promise((r) => setTimeout(r, 110));
    seenWriteFrames.add(stage.getLayoutSnapshot().actors.find((a) => a.id === 'cat').renderCache.frameIdx);
    assert.ok(seenWriteFrames.size >= 2, 'write pose at streamTier===3 must alternate frames smoothly instead of freezing');
    assert.equal(getCtxCalls, initialCtxCalls, 'Cached _ctx must avoid redundant canvas.getContext("2d") calls across ticks');

    // Enter doze sleep (stop streaming) -> Cat sleep pose hits static frame cache 100% across consecutive doze ticks
    stage.setState({ streaming: false });
    stage.triggerDemo('doze');
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 400);
    const catClearsAtSleepStart = catClears;
    const skipsAtSleepStart = stage.getLayoutSnapshot().perf.canvasSkips;
    await new Promise((r) => setTimeout(r, 860)); // ~2 doze ticks within same Zzz phase
    assert.equal(catClears, catClearsAtSleepStart, 'Cat sleep must hit static frame cache with 0 Canvas clearRect redraws');
    assert.ok(stage.getLayoutSnapshot().perf.canvasSkips >= skipsAtSleepStart + 2, 'Cat & Clawd sleep must increment canvasSkips');

    // macOS data-ag-cs-win-blur="1" -> pauses heartbeat to 0fps even from doze state, and removal restores 100ms TICK!
    mockHtml.setAttribute('data-ag-cs-win-blur', '1');
    const blurSnap = stage.getLayoutSnapshot();
    assert.equal(blurSnap.perf.timerIntervalMs, 0, 'data-ag-cs-win-blur="1" must stop mascot timer to 0fps');
    assert.equal(blurSnap.perf.timerPaused, true);
    assert.equal(blurSnap.perf.vramReclaimed, false);
    const tickAtBlur = blurSnap.actors[0].tick;
    await new Promise((r) => setTimeout(r, 230));
    assert.equal(stage.getLayoutSnapshot().actors[0].tick, tickAtBlur, 'Zero ticks may fire while data-ag-cs-win-blur="1"');

    mockHtml.removeAttribute('data-ag-cs-win-blur');
    const wokeSnap = stage.getLayoutSnapshot();
    assert.equal(wokeSnap.perf.timerIntervalMs, 100, 'Removing data-ag-cs-win-blur must immediately restore 100ms TICK');
    assert.equal(wokeSnap.perf.timerPaused, false);

    // Direct window.blur / window.focus events also pause to 0fps and wake back to 100ms TICK
    mockWin.dispatch('blur');
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 0);
    assert.equal(stage.getLayoutSnapshot().perf.timerPaused, true);
    mockWin.dispatch('focus');
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 100);
    assert.equal(stage.getLayoutSnapshot().perf.timerPaused, false);
  } finally {
    stage.dispose();
  }
  assert.equal(moDisconnected, true, 'dispose() must disconnect win-blur MutationObserver');
  assert.equal(winListeners.get('blur')?.size || 0, 0, 'dispose() must unbind window blur listeners');
  assert.equal(winListeners.get('focus')?.size || 0, 0, 'dispose() must unbind window focus listeners');
});

test('WO-MAIN-001A pixel audit: all grounded poses have maxY=9 with zero row gaps, missing sprites filled, dead frames removed, peek/letter unoccluded', () => {
  assert.equal(rig.CLAWD_PARTS.clawL.low, undefined, 'Dead frame clawL.low must be removed');
  assert.equal(rig.CLAWD_PARTS.clawR.reach2, undefined, 'Dead frame clawR.reach2 must be removed');
  for (const k of ['laser0', 'laser1', 'laser2']) {
    assert.ok(rig.PROPS[k]?.rows?.length >= 2 && rig.PROPS[k].grounded === true, `Expected grounded PROPS.${k}`);
  }
  for (const k of ['fireSpark0', 'fireSpark1', 'fireSpark2']) {
    assert.ok(rig.SYMS[k]?.rows?.length >= 3, `Expected SYMS.${k}`);
  }
  assert.equal(rig.CLAWD_PARTS.clawL.peekGrip.ox, 1);
  assert.equal(rig.CLAWD_PARTS.clawR.peekGrip.ox, 13);
  assert.equal(rig.CAT_PARTS.paws.peekGrip.ox, 1);
  assert.ok(rig.PROPS.letter.ox >= 14, 'PROPS.letter must not occlude face/eyes');

  // Cowboy trick aligned to same ground baseline maxY=5 as cowboy/shades/wizard
  for (const id of ['cowboy', 'shades', 'wizard']) {
    const base = rig.MINI_SPRITES[id];
    const trick = rig.MINI_ANIM_FRAMES[id].trick;
    assert.equal(base.oy + base.rows.length - 1, 5, `${id} base must align maxY=5`);
    assert.equal(trick.oy + trick.rows.length - 1, 5, `${id} trick must align maxY=5`);
  }

  const propSet = new Set([...Object.values(rig.PROPS), ...Object.values(rig.SYMS)]);
  const groundedPoses = [
    'idle', 'squash', 'sleep', 'walk', 'write', 'pet', 'happy', 'jiggle', 'angry', 'tilt', 'wow', 'sulk',
    'polish', 'eat', 'eatFish', 'letter', 'plant', 'butterfly', 'stretch', 'spinHop', 'onFire',
    'cheerSticks', 'rickroll', 'siren', 'chatGreet', 'lookNod', 'readAlong', 'balance', 'yawn',
    'wave', 'gaze', 'worry', 'salute', 'carry', 'yawnStretch',
  ];
  for (const kind of ['clawd', 'cat']) {
    const poses = kind === 'cat' ? [...groundedPoses, 'loaf', 'groom', 'chaseDot', 'catStretch'] : groundedPoses;
    for (const pose of poses) {
      for (const tick of [0, 1, 2, 3, 5, 7, 10, 15, 22, 26, 32]) {
        const layers = rig.buildClipLayers(kind, pose, tick, { clipTick: tick, dir: 'right' });
        const ys = new Set();
        let minY = 99;
        let maxY = -99;
        for (const l of layers) {
          if (!l || l.grounded || propSet.has(l)) continue;
          for (let ry = 0; ry < l.rows.length; ry++) {
            if (/[^. ]/.test(l.rows[ry])) {
              const y = l.oy + ry;
              ys.add(y);
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        assert.equal(maxY, 9, `${kind}:${pose}@${tick} must touch ground y=9, got ${maxY}`);
        for (let y = minY; y <= maxY; y++) {
          assert.ok(ys.has(y), `${kind}:${pose}@${tick} has horizontal row gap at y=${y}`);
        }
      }
    }
  }
});

test('WO-MAIN-001A state-machine reset, poke-2 cancel, host-sleep/blur/chat 0fps halt, and workbench demo/inspect APIs', () => {
  const rootAttrs = new Map();
  const makeEl = (tag) => {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const ctx = {
      setTransform() {}, clearRect() {}, save() {}, restore() {}, translate() {},
      scale() {}, rotate() {}, beginPath() {}, rect() {}, clip() {}, fillRect() {}, drawImage() {},
    };
    return {
      tagName: String(tag).toUpperCase(),
      clientWidth: 720, width: 96, height: 84, className: '', dataset: {},
      style: { display: '', zIndex: '', transform: '', transition: '', cursor: '' },
      children,
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(ch) { children.push(ch); ch.parentNode = this; return ch; },
      removeChild(ch) { const i = children.indexOf(ch); if (i >= 0) children.splice(i, 1); },
      addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); },
      removeEventListener(t, fn) { listeners.get(t)?.delete(fn); },
      getContext() { return ctx; },
      getBoundingClientRect() { return { left: 0, right: 96, top: 0, bottom: 84, width: 96, height: 84 }; },
    };
  };
  const doc = {
    hidden: false,
    documentElement: {
      setAttribute(k, v) { rootAttrs.set(k, String(v)); },
      getAttribute(k) { return rootAttrs.get(k) ?? null; },
      hasAttribute(k) { return rootAttrs.has(k); },
      removeAttribute(k) { rootAttrs.delete(k); },
    },
    defaultView: { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {}, requestAnimationFrame: () => 1, cancelAnimationFrame() {} },
    createElement(tag) { const n = makeEl(tag); n.ownerDocument = doc; return n; },
    addEventListener() {},
    removeEventListener() {},
  };
  const hostEl = doc.createElement('div');
  const stage = rig.mountDualMascotStage(hostEl, { miniPileEnabled: true, reducedMotion: false });

  try {
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 100);

    // 1. host-sleep pauses heartbeat to 0fps immediately
    stage.notify('host-sleep', { sleep: true });
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 0);
    assert.equal(stage.getLayoutSnapshot().perf.timerPaused, true);
    stage.notify('host-sleep', { sleep: false });
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 100);

    // 2. data-ag-cs-win-blur attribute forces 0fps on sync
    doc.documentElement.setAttribute('data-ag-cs-win-blur', '1');
    stage.notify('activity');
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 0);
    doc.documentElement.removeAttribute('data-ag-cs-win-blur');
    stage.notify('activity');
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 100);

    // 3. data-ag-prism-mode="chat" forces 0fps on sync
    doc.documentElement.setAttribute('data-ag-prism-mode', 'chat');
    stage.notify('activity');
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 0);
    doc.documentElement.removeAttribute('data-ag-prism-mode');
    stage.notify('activity');
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 100);

    // 4. Cross-interrupt cleanup & poke-2 jiggle cancels pending bounce
    stage.poke('cat');
    stage.poke('cat');
    assert.equal(stage.getLayoutSnapshot().actors.find((a) => a.id === 'cat').pose, 'jiggle');
    stage.poke('cat');
    assert.equal(stage.getLayoutSnapshot().actors.find((a) => a.id === 'cat').rot, -9);
    stage.triggerDemo('unstack');
    assert.equal(stage.getLayoutSnapshot().actors.find((a) => a.id === 'cat').rot, 0);

    // 5. All workbench demo branches + inspectPose / stepTick / listPoses
    for (const cmd of ['campSwitch', 'streamDone', 'crabRide', 'bump', 'passBy', 'theater']) {
      assert.doesNotThrow(() => stage.triggerDemo(cmd), `triggerDemo(${cmd}) must not throw`);
    }
    assert.ok(stage.listPoses().includes('chaseDot') && stage.listPoses().includes('yawnStretch'));
    const st = stage.inspectPose({ pose: 'sulk', tick: 5, mirror: true, sqW: 1, sqH: -1, ruler: true });
    assert.equal(st.pose, 'sulk');
    assert.equal(stage.stepTick(1), 6);
    stage.inspectPose({ active: false });
  } finally {
    stage.dispose();
  }
});

test('WO-MAIN-001B: 9 Slash theaters, 4 contextual links, habitat 3-mode 0fps prop, feed donut/coffee sulk-reset, and all new poses maxY=9', () => {
  // 1. All 13 new poses grounded at maxY=9 with zero row gaps
  const propSet = new Set([...Object.values(rig.PROPS), ...Object.values(rig.SYMS)]);
  const newPoses = [
    'slashPlan', 'slashGoal', 'slashBoost', 'slashTeam', 'slashBrowser', 'slashCompact',
    'slashSchedule', 'slashGrill', 'slashLearnBook', 'slashLearnBulb',
    'nightSip', 'feedDonut', 'feedCoffee',
  ];
  for (const kind of ['clawd', 'cat']) {
    for (const pose of newPoses) {
      for (const tick of [0, 1, 5, 10, 16, 20]) {
        const layers = rig.buildClipLayers(kind, pose, tick, { clipTick: tick, dir: 'right' });
        const ys = new Set();
        let minY = 99, maxY = -99;
        for (const l of layers) {
          if (!l || l.grounded || propSet.has(l)) continue;
          for (let ry = 0; ry < l.rows.length; ry++) {
            if (/[^. ]/.test(l.rows[ry])) {
              const y = l.oy + ry;
              ys.add(y);
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        assert.equal(maxY, 9, `New pose ${kind}:${pose}@${tick} must touch y=9, got ${maxY}`);
        for (let y = minY; y <= maxY; y++) assert.ok(ys.has(y), `New pose ${kind}:${pose}@${tick} gap at y=${y}`);
      }
    }
  }

  // 2. Interactive test: all 9 slash cmds, feed donut/coffee clearing sulk, habitat 3 states, contextual notifications
  let habDraws = 0;
  const makeEl = (tag) => {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    let isHab = false;
    const ctx = {
      setTransform() {}, clearRect() { if (isHab) habDraws += 1; }, save() {}, restore() {},
      translate() {}, scale() {}, rotate() {}, beginPath() {}, rect() {}, clip() {}, fillRect() {}, drawImage() {},
    };
    const node = {
      tagName: String(tag).toUpperCase(),
      clientWidth: 720, width: 96, height: 84, dataset: {},
      style: { display: '', zIndex: '', transform: '', transition: '', cursor: '' },
      children,
      set className(v) { this._cls = v; isHab = v === 'ag-v2-habitat-prop'; },
      get className() { return this._cls || ''; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(ch) { children.push(ch); ch.parentNode = this; return ch; },
      removeChild(ch) { const i = children.indexOf(ch); if (i >= 0) children.splice(i, 1); },
      addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); },
      removeEventListener(t, fn) { listeners.get(t)?.delete(fn); },
      dispatch(t, ev = {}) {
        const e = { button: 0, altKey: false, preventDefault() {}, stopPropagation() {}, ...ev };
        for (const fn of listeners.get(t) || []) fn(e);
      },
      getContext() { return ctx; },
      getBoundingClientRect() { return { left: 0, right: 96, top: 0, bottom: 84, width: 96, height: 84 }; },
    };
    return node;
  };
  const doc = {
    hidden: false,
    documentElement: { getAttribute: () => null, hasAttribute: () => false },
    defaultView: { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {}, requestAnimationFrame: () => 1, cancelAnimationFrame() {} },
    createElement(tag) { const n = makeEl(tag); n.ownerDocument = doc; return n; },
    addEventListener() {},
    removeEventListener() {},
  };
  const hostEl = doc.createElement('div');
  const stage = rig.mountDualMascotStage(hostEl, { miniPileEnabled: true, reducedMotion: true });

  try {
    const habEl = hostEl.children.find((n) => n.className === 'ag-v2-habitat-prop');
    assert.ok(habEl, 'Expected .ag-v2-habitat-prop mounted in stage');
    assert.notEqual(habEl.tagName, 'CANVAS', 'Habitat prop must use pure CSS SVG DataURI div (0 Canvas)');
    assert.equal(habDraws, 0, 'Habitat prop must perform 0 Canvas2D draws');
    assert.ok(String(habEl.style.backgroundImage || '').includes('data:image/svg+xml'), 'Habitat prop must render SVG DataURI backgroundImage');

    // Test all 9 slash commands + /swarm alias
    for (const cmd of ['plan', 'goal', 'boost', 'teamwork', 'swarm', 'browser', 'compact', 'schedule', 'grill-me', 'learn']) {
      stage.notify('slash-cmd', { cmd });
      const snap = stage.getLayoutSnapshot();
      assert.ok(snap.lastInteraction.type.startsWith('slash:'), `Expected slash interaction for /${cmd}`);
    }
    // /schedule activates 30-min hourglass watch mode on habitat prop
    assert.equal(stage.getLayoutSnapshot().habitat.mode, 'hourglass');
    assert.equal(stage.getLayoutSnapshot().habitat.scheduleActive, true);
    assert.equal(stage.setHabitatPreview('lamp'), 'lamp');
    assert.equal(stage.setHabitatPreview('cactus'), 'cactus');
    assert.equal(stage.setHabitatPreview('auto'), 'hourglass');

    // Contextual notifications: effort-tier, vial-high, aura-complete
    stage.notify('effort-tier', { tier: 'high' });
    assert.equal(stage.getLayoutSnapshot().lastInteraction.type, 'effort-tier:high');
    stage.notify('vial-high', { fraction: 0.82 });
    assert.equal(stage.getLayoutSnapshot().lastInteraction.type, 'vial-high');
    stage.notify('aura-complete', { durationMs: 20000 });
    assert.equal(stage.getLayoutSnapshot().lastInteraction.type, 'aura-complete');

    // Feed donut (contextmenu) & coffee (Alt+pointerdown) immediately clear pokeCount & sulk
    const catEl = hostEl.children.find((n) => n.getAttribute('data-mascot-id') === 'cat');
    for (let i = 0; i < 5; i++) stage.poke('cat');
    assert.equal(stage.getLayoutSnapshot().actors.find((a) => a.id === 'cat').pose, 'sulk');
    catEl.dispatch('contextmenu', { button: 2 });
    const afterDonut = stage.getLayoutSnapshot().actors.find((a) => a.id === 'cat');
    assert.equal(afterDonut.pose, 'feedDonut');
    assert.equal(afterDonut.pokeCount, 0);

    stage.poke('cat');
    assert.equal(stage.getLayoutSnapshot().actors.find((a) => a.id === 'cat').pokeCount, 1);
    catEl.dispatch('pointerdown', { button: 0, altKey: true });
    const afterCoffee = stage.getLayoutSnapshot().actors.find((a) => a.id === 'cat');
    assert.equal(afterCoffee.pose, 'feedCoffee');
    assert.equal(afterCoffee.pokeCount, 0);
  } finally {
    stage.dispose();
  }
});

function createRigMockDom(clientWidth = 760) {
  const htmlAttrs = new Map();
  const moInstances = [];
  const docListeners = new Map();
  const metrics = { fillRectCalls: 0, rafCalls: 0, cancelRafCalls: 0, activeRafIds: new Set(), nextRafId: 1 };
  const makeEl = (tag) => {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const ctx = {
      setTransform() {}, clearRect() {}, save() {}, restore() {},
      translate() {}, scale() {}, rotate() {}, beginPath() {}, rect() {}, clip() {}, drawImage() {},
      moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {}, ellipse() {},
      createLinearGradient() { return { addColorStop() {} }; },
      createRadialGradient() { return { addColorStop() {} }; },
      fillRect() { metrics.fillRectCalls += 1; },
    };
    const node = {
      tagName: String(tag).toUpperCase(),
      id: '',
      clientWidth,
      width: 96,
      height: 84,
      dataset: {},
      className: '',
      textContent: '',
      disabled: false,
      style: { display: '', zIndex: '', transform: '', transition: '', cursor: '', opacity: '' },
      children,
      parentNode: null,
      get parentElement() { return this.parentNode; },
      get isConnected() {
        let cur = this;
        while (cur) {
          if (cur === body || cur === head || cur === documentElement) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      get firstChild() { return children[0] || null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(ch) {
        if (ch.parentNode && ch.parentNode !== this) ch.parentNode.removeChild?.(ch);
        children.push(ch);
        ch.parentNode = this;
        return ch;
      },
      insertBefore(ch, ref) {
        if (ch.parentNode && ch.parentNode !== this) ch.parentNode.removeChild?.(ch);
        const idx = children.indexOf(ref);
        if (idx >= 0) children.splice(idx, 0, ch);
        else children.push(ch);
        ch.parentNode = this;
        return ch;
      },
      removeChild(ch) {
        const i = children.indexOf(ch);
        if (i >= 0) {
          children.splice(i, 1);
          ch.parentNode = null;
          for (const mo of [...moInstances]) {
            if (mo.active && mo.opts?.childList) {
              let cur = this;
              while (cur) {
                if (cur === mo.target) {
                  mo.cb([{ type: 'childList', target: this, removedNodes: [ch] }]);
                  break;
                }
                if (!mo.opts?.subtree) break;
                cur = cur.parentNode;
              }
            }
          }
        }
      },
      remove() { this.parentNode?.removeChild?.(this); },
      addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); },
      removeEventListener(t, fn) { listeners.get(t)?.delete(fn); },
      dispatchEvent(ev) {
        const set = listeners.get(ev.type);
        if (set) for (const fn of [...set]) fn(ev);
      },
      click() { this.dispatchEvent({ type: 'click', stopPropagation() {}, preventDefault() {} }); },
      getContext() { return ctx; },
      getBoundingClientRect() { return { left: 0, right: 96, top: 0, bottom: 84, width: 96, height: 84 }; },
      matchesSingle(sel) {
        const s = sel.trim();
        if (!s) return false;
        if (s.startsWith('#')) return this.id === s.slice(1);
        const m = /^(?:([a-z0-9_-]+))?(?:\.([a-z0-9_-]+))?(?:\[([^\]=]+)(?:="([^"]*)")?\])?$/i.exec(s);
        if (!m) return false;
        if (m[1] && this.tagName !== m[1].toUpperCase()) return false;
        if (m[2] && !String(this.className || '').split(/\s+/).includes(m[2])) return false;
        if (m[3]) {
          if (!this.hasAttribute(m[3])) return false;
          if (m[4] !== undefined && this.getAttribute(m[3]) !== m[4]) return false;
        }
        return true;
      },
      querySelectorAll(sel) {
        const out = [];
        const groups = sel.split(',').map((g) => g.trim().split(/\s+/).filter(Boolean));
        const matchParts = (el, parts) => {
          if (!parts.length || !el.matchesSingle(parts[parts.length - 1])) return false;
          if (parts.length === 1) return true;
          let idx = parts.length - 2;
          let p = el.parentNode;
          while (p && idx >= 0) {
            if (p.matchesSingle?.(parts[idx])) idx -= 1;
            p = p.parentNode;
          }
          return idx < 0;
        };
        const walk = (cur) => {
          for (const ch of cur.children || []) {
            if (groups.some((parts) => matchParts(ch, parts))) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matchesSingle?.(sel)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        contains(c) { return this._set.has(c); },
      },
    };
    return node;
  };
  class MockMutationObserver {
    constructor(cb) { this.cb = cb; this.active = false; this.target = null; this.opts = null; moInstances.push(this); }
    observe(target, opts = {}) { this.active = true; this.target = target; this.opts = opts; }
    disconnect() { this.active = false; }
  }
  const documentElement = {
    setAttribute(k, v) {
      htmlAttrs.set(k, String(v));
      for (const mo of [...moInstances]) if (mo.active && (!mo.target || mo.target === documentElement)) mo.cb([{ attributeName: k }]);
    },
    getAttribute(k) { return htmlAttrs.has(k) ? htmlAttrs.get(k) : null; },
    hasAttribute(k) { return htmlAttrs.has(k); },
    removeAttribute(k) {
      htmlAttrs.delete(k);
      for (const mo of [...moInstances]) if (mo.active && (!mo.target || mo.target === documentElement)) mo.cb([{ attributeName: k }]);
    },
    classList: { contains: () => false },
  };
  const head = makeEl('head');
  const body = makeEl('body');
  const doc = {
    hidden: false,
    documentElement,
    head,
    body,
    defaultView: {
      devicePixelRatio: 1,
      MutationObserver: MockMutationObserver,
      addEventListener() {},
      removeEventListener() {},
      requestAnimationFrame: () => {
        metrics.rafCalls += 1;
        const id = metrics.nextRafId++;
        metrics.activeRafIds.add(id);
        return id;
      },
      cancelAnimationFrame: (id) => {
        metrics.cancelRafCalls += 1;
        metrics.activeRafIds.delete(id);
      },
    },
    createElement(tag) { const n = makeEl(tag); n.ownerDocument = doc; return n; },
    addEventListener(t, fn) { if (!docListeners.has(t)) docListeners.set(t, new Set()); docListeners.get(t).add(fn); },
    removeEventListener(t, fn) { docListeners.get(t)?.delete(fn); },
    dispatchEvent(ev) {
      const set = docListeners.get(ev.type);
      if (set) for (const fn of [...set]) fn(ev);
    },
    getElementById(id) {
      const find = (cur) => {
        for (const ch of cur.children || []) {
          if (ch.id === id) return ch;
          const hit = find(ch);
          if (hit) return hit;
        }
        return null;
      };
      return find(head) || find(body);
    },
    querySelectorAll(sel) { return body.querySelectorAll(sel); },
    querySelector(sel) { return body.querySelector(sel); },
  };
  return { doc, html: documentElement, moInstances, metrics, docListeners };
}

test('PR #45 Quad mascot mode: GPT White Dragon & DeepSeek Whale sprites, 4-camp handoff, 7-tier stacking, hot quad toggle, and resolveMascotCamp', () => {
  assert.equal(rig.CLAWD_PARTS.clawL.low, undefined, 'CLAWD_PARTS.clawL.low invariant must remain undefined');
  assert.ok(rig.DRAGON_PARTS?.body?.stand, 'DRAGON_PARTS should be exported with body.stand');
  assert.ok(rig.WHALE_PARTS?.body?.stand, 'WHALE_PARTS should be exported with body.stand');
  assert.ok(rig.PALETTES.dragon && rig.PALETTES.whale, 'PALETTES must include dragon and whale');

  // 1. Every pose across all 4 species resolves valid palette keys and grounded maxY <= 9
  const checkPoses = ['idle', 'walk', 'happy', 'sleep', 'loaf', 'squash', 'flat', 'peek', 'angry', 'dragonFlame', 'whaleSpout', 'slashBoost'];
  for (const kind of ['clawd', 'cat', 'dragon', 'whale']) {
    const pal = rig.PALETTES[kind];
    for (const pose of checkPoses) {
      for (let t = 0; t < 4; t++) {
        const layers = rig.buildClipLayers(kind, pose, t, { clipTick: t, noShadow: pose === 'peek' });
        assert.ok(layers.length > 0, `${kind}:${pose}@${t} must emit layers`);
        let maxY = -99;
        for (const l of layers) {
          for (let r = 0; r < (l.rows || []).length; r++) {
            const row = l.rows[r];
            for (let i = 0; i < row.length; i++) {
              const ch = row[i];
              if (ch === '.' || ch === ' ') continue;
              assert.ok(pal[ch], `Missing palette key '${ch}' for ${kind}:${pose}@${t}`);
              if (!l.grounded && l.oy + r > maxY) maxY = l.oy + r;
            }
          }
        }
        if (pose !== 'peek' && pose !== 'walk') {
          assert.ok(maxY <= 9, `${kind}:${pose}@${t} exceeded ground baseline maxY=${maxY}`);
        }
      }
    }
  }

  // 2. Quad mount, 4-camp leadership, 7-tier stacking, and lossless hot toggle quad <-> dual
  const { doc } = createRigMockDom(760);
  const hostEl = doc.createElement('div');
  const stage = rig.mountDualMascotStage(hostEl, { quadEnabled: true, miniPileEnabled: true, camp: 'gpt', reducedMotion: true });
  try {
    let snap = stage.getLayoutSnapshot();
    assert.equal(snap.quadEnabled, true);
    assert.equal(snap.mascot, 'quad-minis');
    assert.equal(snap.camp, 'gpt');
    assert.deepEqual(snap.actors.map((a) => a.id), ['cat', 'clawd', 'dragon', 'whale']);
    assert.equal(hostEl.children.filter((n) => n.className === 'ag-v2-mascot-actor').length, 4);

    // Camp switch to deepseek moves whale into leader slot
    stage.setState({ camp: 'deepseek' });
    snap = stage.getLayoutSnapshot();
    assert.equal(snap.camp, 'deepseek');

    // 7-tier totem stacking across 4 mains + 3 mini crabs
    assert.equal(stage.stackOnto('cat', 'clawd'), true);
    assert.equal(stage.stackOnto('dragon', 'cat'), true);
    assert.equal(stage.stackOnto('whale', 'dragon'), true);
    assert.equal(stage.stackOnto('cowboy', 'whale'), true);
    assert.equal(stage.stackOnto('shades', 'cowboy'), true);
    assert.equal(stage.stackOnto('wizard', 'shades'), true);
    snap = stage.getLayoutSnapshot();
    assert.equal(snap.towers[0].length, 7, 'Quad + minis must support up to 7-tier totem tower');

    // Hot toggle quadEnabled -> false cleanly unmounts dragon & whale DOM
    stage.setState({ quadEnabled: false, camp: 'claude' });
    snap = stage.getLayoutSnapshot();
    assert.equal(snap.quadEnabled, false);
    assert.equal(snap.mascot, 'minis');
    assert.deepEqual(snap.actors.map((a) => a.id), ['cat', 'clawd']);
    assert.equal(hostEl.children.filter((n) => n.className === 'ag-v2-mascot-actor').length, 2);

    // Hot toggle back to true remounts dragon & whale cleanly
    stage.setState({ quadEnabled: true });
    assert.equal(hostEl.children.filter((n) => n.className === 'ag-v2-mascot-actor').length, 4);
  } finally {
    stage.dispose();
  }
  assert.equal(hostEl.children.filter((n) => n.className === 'ag-v2-mascot-actor').length, 0);

  // 3. Model camp resolver + strict parseModelLabelInfo shape preservation
  const mgc = require('../src/frontend/model-glyph-crystal.js');
  assert.equal(mgc.resolveMascotCamp('Claude Sonnet 4.6'), 'claude');
  assert.equal(mgc.resolveMascotCamp('Gemini 2.5 Pro'), 'gemini');
  assert.equal(mgc.resolveMascotCamp('GPT-5.2 (低)'), 'gpt');
  assert.equal(mgc.resolveMascotCamp('o3-mini'), 'gpt');
  assert.equal(mgc.resolveMascotCamp('DeepSeek R1'), 'deepseek');
  assert.equal(mgc.resolveMascotCamp('深度求索 V3'), 'deepseek');
  assert.deepEqual(mgc.parseModelLabelInfo('GPT-5.2 (低)'), {
    brand: 'openai',
    tier: 'low',
    isOrchestrator: false,
    camp: 'gemini',
  });
  const ctrl = mgc.createModelGlyphCrystalController({});
  const mockBtn = { nodeType: 1, textContent: 'DeepSeek R1 (高思考)', getAttribute: () => null };
  const trigInfo = ctrl.parseModelTriggerInfo(mockBtn);
  assert.equal(trigInfo.brand, 'deepseek');
  assert.equal(trigInfo.camp, 'gemini');
  assert.equal(trigInfo.mascotCamp, 'deepseek');
});

test('Custom mascot roster DSL: single-toggle 0/1 clamp, canonical folding, 3-way validation parity, 4-actor hot swap & VRAM cleanup, 520px layout, camp fallback & pure-minis r:+m', () => {
  const cdp = require('../cdp.js');
  const sp = require('../src/frontend/settings-panel.js');

  assert.equal(rig.MASCOT_MAX_PER_SPECIES, 1, 'MASCOT_MAX_PER_SPECIES must be strictly 1');
  assert.equal(rig.MASCOT_MAX_TOTAL, 4, 'MASCOT_MAX_TOTAL must be strictly 4');

  // 1. Canonical folding, legacy multi-count 0/1 clamping & bidirectional consistency across rig, settings-panel, and cdp
  const foldCases = [
    ['off', 'off'],
    ['crab', 'crab'],
    ['dual', 'crab'],
    ['minis', 'minis'],
    ['quad', 'quad'],
    ['quad-minis', 'quad-minis'],
    ['r:c0', 'off'],
    ['r:c0,k0,d0,w0', 'off'],
    ['r:c1,k1', 'crab'],
    ['r:k1,c1', 'crab'],
    ['r:c1,k1+m', 'minis'],
    ['r:w1,d1,k1,c1', 'quad'],
    ['r:w1,d1,k1,c1+m', 'quad-minis'],
    ['r:w1,d1', 'r:d1,w1'],
    ['r:c2,k1', 'crab'],
    ['r:c2,k1+m', 'minis'],
    ['r:d2,w3', 'r:d1,w1'],
    ['r:+m', 'r:+m'],
    ['r:c4,k2', 'crab'],
    ['r:c4,k2+m', 'minis'],
    ['r:c2,k2,d1,w1+m', 'quad-minis'],
  ];
  for (const [input, expected] of foldCases) {
    assert.equal(rig.isValidMascotValue(input), true, `rig must accept ${input}`);
    assert.equal(rig.normalizeMascotValue(input), expected, `rig fold mismatch for ${input}`);
    assert.equal(cdp.validateConfigEntry('mascot', input), true, `cdp must accept ${input}`);
    assert.equal(cdp.reconcileConfigAliases({ mascot: input }).mascot, expected, `cdp reconcile fold mismatch for ${input}`);
    const imp = sp.validateImportedConfigJson(JSON.stringify({ mascot: input }));
    assert.equal(imp.ok, true, `settings-panel must accept ${input}`);
    assert.equal(imp.settings.mascot, expected, `settings-panel fold mismatch for ${input}`);
  }

  // Invalid DSL inputs strictly rejected by all 3 validators
  const invalidCases = ['r:', 'r:x1', 'r:c5', 'r:c4,k3', 'r:c2,k2,d2,w1', 'r:c1,c2', 'r:c-1', 'r:c1+x', 'r:c1+m+m', 'invalid', ''];
  for (const bad of invalidCases) {
    assert.equal(rig.isValidMascotValue(bad), false, `rig must reject ${bad}`);
    assert.equal(cdp.validateConfigEntry('mascot', bad), false, `cdp must reject ${bad}`);
    assert.equal(sp.validateImportedConfigJson(JSON.stringify({ mascot: bad })).ok, false, `settings-panel must reject ${bad}`);
  }

  // 2. Legacy multi-count input clamps cleanly to 4 unique main actors + 7-tier totem stack inside 520px
  const { doc } = createRigMockDom(520);
  const hostEl = doc.createElement('div');
  const stage = rig.mountDualMascotStage(hostEl, { mascot: 'r:c2,k2,d1,w1+m', camp: 'claude', streaming: true, reducedMotion: true });
  try {
    let snap = stage.getLayoutSnapshot();
    assert.equal(snap.mascot, 'quad-minis');
    assert.deepEqual(snap.actors.map((a) => a.id), ['cat', 'clawd', 'dragon', 'whale']);

    // All 4 actors fit cleanly inside 520px stage without overflow or overlap
    const xs = snap.actors.map((a) => a.x).sort((a, b) => a - b);
    assert.ok(xs[0] >= 8, `Leftmost actor overflowed: x=${xs[0]}`);
    assert.ok(xs[xs.length - 1] <= 432, `Rightmost actor overflowed 520px stage: x=${xs[xs.length - 1]}`);
    for (let i = 1; i < xs.length; i++) {
      assert.ok(xs[i] - xs[i - 1] >= 34, `Actors overlapped at 520px: gap=${xs[i] - xs[i - 1]}`);
    }

    // Camp teamwork: Claude crab writes while others loaf/sleep
    const byId = Object.fromEntries(snap.actors.map((a) => [a.id, a]));
    assert.equal(byId.clawd.pose, 'write');
    assert.equal(byId.cat.pose, 'loaf');
    assert.equal(byId.dragon.pose, 'sleep');
    assert.equal(byId.whale.pose, 'loaf');

    // Dynamic 7-tier totem stack (4 unique mains + 3 mini crabs)
    const chain = ['cat', 'clawd', 'dragon', 'whale', 'cowboy', 'shades', 'wizard'];
    for (let i = 1; i < chain.length; i++) {
      assert.equal(stage.stackOnto(chain[i], chain[i - 1]), true, `stackOnto(${chain[i]}, ${chain[i - 1]}) should succeed`);
    }
    assert.equal(stage.getLayoutSnapshot().towers[0].length, 7, '4 mains + 3 minis must support 7-tier totem tower');

    // 3. Hot swap down to dragon+whale only: removed DOM nodes & canvases reclaimed to 0x0
    const removedEls = hostEl.children.filter((n) => ['cat', 'clawd'].includes(n.getAttribute?.('data-mascot-id')));
    assert.equal(removedEls.length, 2);
    const removedCanvases = removedEls.map((el) => el.children[0]);

    stage.setState({ mascot: 'r:d1,w1', camp: 'gemini', streaming: true });
    snap = stage.getLayoutSnapshot();
    assert.equal(snap.mascot, 'r:d1,w1');
    assert.deepEqual(snap.actors.map((a) => a.id), ['dragon', 'whale']);
    assert.equal(hostEl.children.filter((n) => n.className === 'ag-v2-mascot-actor').length, 2);
    for (const cv of removedCanvases) {
      assert.equal(cv.width, 0, 'Removed actor canvas width must be reclaimed to 0');
      assert.equal(cv.height, 0, 'Removed actor canvas height must be reclaimed to 0');
      assert.equal(cv._ctx, null, 'Removed actor canvas _ctx must be cleared');
    }

    // Absent-camp fallback: camp='gemini' with only dragon+whale triggers handoff onto dragon ('happy'),
    // and direct streaming mount with absent camp cleanly assigns 'write' to activeMainActors()[0] (dragon)
    const dOnly = Object.fromEntries(snap.actors.map((a) => [a.id, a]));
    assert.equal(dOnly.dragon.pose, 'happy', 'Camp handoff with absent camp must target fallback leader dragon');
    const hostFallback = doc.createElement('div');
    const stageFallback = rig.mountDualMascotStage(hostFallback, { mascot: 'r:d1,w1', camp: 'gemini', streaming: true, reducedMotion: true });
    try {
      const fbById = Object.fromEntries(stageFallback.getLayoutSnapshot().actors.map((a) => [a.id, a]));
      assert.equal(fbById.dragon.pose, 'write', 'Absent camp during streaming must gracefully fall back to activeMainActors()[0]');
      assert.equal(fbById.whale.pose, 'loaf');
    } finally {
      stageFallback.dispose();
    }

    // 4. Pure mini-crabs mode r:+m (0 main actors): zero errors across all interactions & notifications
    stage.setState({ mascot: 'r:+m', camp: 'claude', streaming: false });
    snap = stage.getLayoutSnapshot();
    assert.equal(snap.mascot, 'r:+m');
    assert.equal(snap.actors.length, 0);
    assert.equal(snap.miniPileEnabled, true);
    assert.equal(hostEl.children.filter((n) => n.className === 'ag-v2-mascot-actor').length, 0);

    assert.doesNotThrow(() => {
      stage.notify('send');
      stage.notify('vial-high');
      stage.notify('aura-complete');
      stage.notify('code-copied');
      stage.notify('files-changed');
      stage.notify('model-shift');
      stage.notify('effort-tier', { tier: 'high' });
      stage.notify('slash-cmd', { cmd: 'plan' });
      stage.notify('slash-cmd', { cmd: 'teamwork' });
      stage.notify('streamDone', { error: false });
      stage.notify('streamDone', { error: true });
      stage.onUserType('hello?');
      stage.onUserType('world!');
      stage.onUserType('typing');
      stage.triggerDemo('bump');
      stage.triggerDemo('stack');
      stage.triggerDemo('unstack');
      stage.triggerDemo('toss');
      stage.triggerDemo('poke');
      stage.triggerDemo('campSwitch');
      stage.triggerDemo('theater');
      stage.poke('cat');
      stage.feed('cat', 'donut');
    }, 'Pure mini-crabs mode r:+m must execute all actions with zero errors');

    // Mini crabs can still stack up to 3 tiers in r:+m mode
    assert.equal(stage.stackOnto('shades', 'cowboy'), true);
    assert.equal(stage.stackOnto('wizard', 'shades'), true);
    assert.equal(stage.getLayoutSnapshot().towers[0].length, 3);
  } finally {
    stage.dispose();
  }
});

test('Periodic picker PP_OPEN keeps 100ms breathing in balanced/quality and enforces 0fps sleep in performance/eco or win-blur', () => {
  const { doc, html } = createRigMockDom(760);
  const hostEl = doc.createElement('div');
  doc.body.appendChild(hostEl);
  const stage = rig.mountDualMascotStage(hostEl, { mascot: 'quad-minis', camp: 'gpt', reducedMotion: false });
  try {
    assert.equal(stage.getLayoutSnapshot().actors.length, 4);
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 100, 'Active quad-minis roster must tick at 100ms');

    // Open periodic picker in balanced/quality -> stays alive at 100ms (cute peek breathing/blinking preserved)
    html.setAttribute('data-ag-cs-perf-mode', 'balanced');
    html.setAttribute('data-ag-pp-open', '1');
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 100, 'Balanced mode + PP_OPEN=1 must keep mascot breathing alive');

    // Switch to performance / eco mode while PP_OPEN=1 -> immediate 0fps heartbeat pause
    html.setAttribute('data-ag-cs-perf-mode', 'performance');
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 0, 'Performance mode + PP_OPEN=1 must pause roster heartbeat to 0fps');
    assert.equal(stage.getLayoutSnapshot().perf.timerPaused, true);

    html.setAttribute('data-ag-cs-perf-mode', 'eco');
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 0, 'Eco mode + PP_OPEN=1 must pause roster heartbeat to 0fps');

    // Close periodic picker -> cleanly wakes back to 100ms
    html.removeAttribute('data-ag-pp-open');
    assert.equal(stage.getLayoutSnapshot().perf.timerIntervalMs, 100, 'Removing PP_OPEN must wake roster back to 100ms');
    html.removeAttribute('data-ag-cs-perf-mode');
  } finally {
    stage.dispose();
  }
});

test('Octopath HD-2D 16:9 Mascot Casting Stage sub-panel: Ch9 fallback when mascot=off, 5-slot pure toggles, 4 presets, 0x0 VRAM reclaim, 36 schema keys, 8-lang zero-CJK & MIT credits', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const sp = require('../src/frontend/settings-panel.js');
  const i18nLocales = require('../src/frontend/i18n-locales.js');

  // 1. Strict 45 schema keys (aligned with user-facing CONFIG_SCHEMA incl. telemetryPopoverStyle) & 5 mascot presets aligned with src/config/schema.cjs
  assert.equal(Object.keys(sp.PRISM_SETTINGS_SCHEMA).length, 45, 'PRISM_SETTINGS_SCHEMA must remain strictly 45 keys');
  assert.deepEqual([...sp.PRISM_SETTINGS_SCHEMA.mascot.allowed], ['crab', 'minis', 'quad', 'quad-minis', 'off']);

  // 2. 4-language coverage (including all stage keys), /4 cap copy, zero CJK in en/de, and 0 new keys leaked into RUNTIME_UI_KEYS
  const newKeys = [
    'optMascotCrab', 'optMascotMinis', 'optMascotQuad', 'optMascotQuadMinis', 'optMascotOff',
    'mascotRosterTitle', 'mascotRosterCount', 'mascotRosterMinis',
    'mascotSpeciesCrab', 'mascotSpeciesCat', 'mascotSpeciesDragon', 'mascotSpeciesWhale',
    'mascotStageOpenBtn', 'mascotStageTitle', 'mascotStageBackBtn', 'mascotStageHint',
    'mascotStagePresetDual', 'mascotStagePresetQuad', 'mascotStagePresetOff',
    'mascotStageMinisSlot', 'mascotStageActiveOn', 'mascotStageActiveOff',
  ];
  const runtimeKeySet = new Set(i18nLocales.RUNTIME_UI_KEYS);
  for (const k of newKeys) {
    assert.equal(runtimeKeySet.has(k), false, `New mascot settings key '${k}' must NOT be in RUNTIME_UI_KEYS`);
  }
  const CJK_RE = /[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uffef]/;
  for (const lang of ['zh-CN', 'en', 'ja', 'de']) {
    const ui = i18nLocales.getUiStrings(lang);
    assert.ok(ui.mascotRosterCount.includes('/4'), `mascotRosterCount for ${lang} must reflect /4 cap`);
    for (const k of newKeys) {
      assert.ok(typeof ui[k] === 'string' && ui[k].trim().length > 0, `Missing i18n key ${k} for ${lang}`);
      if (['en', 'de'].includes(lang)) {
        assert.equal(CJK_RE.test(ui[k]), false, `CJK leak in ${lang}.${k}: ${ui[k]}`);
      }
    }
  }

  // 3. Credits & third-party MIT attribution for wp3171216237/dsh-TUI
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const noticeTxt = fs.readFileSync(path.join(rootDir, 'NOTICE'), 'utf8');
  const thirdPartyTxt = fs.readFileSync(path.join(rootDir, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  assert.ok(noticeTxt.includes('wp3171216237/dsh-TUI'), 'NOTICE must credit wp3171216237/dsh-TUI');
  assert.ok(thirdPartyTxt.includes('wp3171216237/dsh-TUI') && thirdPartyTxt.includes('chimney'), 'THIRD_PARTY_NOTICES.md must include wp3171216237/dsh-TUI MIT notice');
  assert.ok(sp.UPSTREAM_CREDITS.some((c) => c.repo === 'wp3171216237/dsh-TUI'), 'settings-panel UPSTREAM_CREDITS must include wp3171216237/dsh-TUI');

  // 4. Interactive HD-2D Stage Sub-panel E2E test starting from mascot='off' (without Ch10 loaded, and with Mock 2D Canvas falling back safely)
  const { doc, metrics } = createRigMockDom(760);
  const dlg = doc.createElement('div');
  dlg.setAttribute('role', 'dialog');
  const panel = doc.createElement('div');
  panel.className = 'p-6';
  const anchor = doc.createElement('div');
  anchor.className = 'space-y-2';
  const h2 = doc.createElement('h2');
  h2.textContent = 'Appearance';
  anchor.appendChild(h2);
  panel.appendChild(anchor);
  dlg.appendChild(panel);
  doc.body.appendChild(dlg);

  const state = { ...sp.getDefaultSettingsPatch(), mascot: 'off' };
  const langNow = 'zh-CN';
  const prevDoc = globalThis.document;
  const prevArt = globalThis.__agPrismMascotArt;
  const prevRig = globalThis.__agDualMascotRig;
  const prevGl = globalThis.__agOctopathStageWebGL;
  delete globalThis.__agPrismMascotArt;
  delete globalThis.__agDualMascotRig;
  // Mount WebGL2 engine module into globalThis to verify strict Mock 2D Canvas rejection -> graceful 2.5D fallback
  globalThis.__agOctopathStageWebGL = require('../vendor/clawd-mascot/octopath-stage-webgl.js');
  globalThis.document = doc;
  try {
    sp.mountOrSyncSettingsSection({
      version: '1.0.8',
      lazyFold: false,
      getLang: () => langNow,
      uiText: (l) => i18nLocales.getUiStrings(l),
      formatSettingsSummary: () => 'summary',
      resolveSettingRowActiveValue: (k) => state[k],
      saveSetting: (k, v) => { state[k] = v; },
      saveSettingsBatch: (patch) => { Object.assign(state, patch); },
      getThoughtTranslateMode: () => state.thoughtTranslate,
      runGuardedMut: (fn) => fn(),
    });

    const sec = doc.getElementById(sp.SETTINGS_SEC_ID);
    assert.ok(sec && sec.__agMascotStageApi, 'Settings section must expose __agMascotStageApi');
    const stageApi = sec.__agMascotStageApi;

    const mascotRow = panel.querySelector('[data-ag-cs-row="mascot"]');
    assert.ok(mascotRow, 'Mascot settings row must render');
    const presetBtns = mascotRow.querySelectorAll('button[data-ag-cs-key="mascot"]');
    assert.equal(presetBtns.length, 4, 'Mascot row must present 4 quick preset buttons');
    const openStageBtn = mascotRow.querySelector('button[data-ag-mascot-stage-open="1"]');
    assert.ok(openStageBtn, 'Mascot row must render Open Casting Stage button');
    assert.equal(openStageBtn.children[0]?.children?.[0]?.tagName, 'SVG', 'Stage entry button must render built-in SVG spotlight icon (no emoji)');

    // Before opening stage: 0 CPU / 0 VRAM invariant
    assert.equal(stageApi.isOpen(), false);
    assert.equal(stageApi.canvas.width, 0, 'Closed stage canvas width must be 0 (0 VRAM)');
    assert.equal(stageApi.canvas.height, 0, 'Closed stage canvas height must be 0 (0 VRAM)');
    assert.equal(metrics.rafCalls, 0, 'Closed stage must schedule 0 rAF ticks');

    // Open stage while mascot='off' and Ch10 absent -> rejects fake 2D Mock as WebGL2 and renders 16:9 2.5D fallback
    openStageBtn.click();
    assert.equal(stageApi.isOpen(), true);
    assert.equal(stageApi.getBackend(), 'canvas2d', 'Mock 2D Canvas must never fool WebGL2 probe');
    assert.equal(stageApi.canvas.style.aspectRatio, '16 / 9', 'Stage canvas must use 16:9 cinematic aspect ratio');
    assert.equal(stageApi.getArtSource(), 'ch9-fallback', 'Must use built-in Ch9 fallback pixel renderer when Ch10 is absent');
    assert.ok(stageApi.canvas.width > 0 && stageApi.canvas.height > 0, 'Open stage canvas must allocate backing store');
    assert.ok(metrics.fillRectCalls > 120, `Stage must render real pixel sprites on first frame (got ${metrics.fillRectCalls} fillRects)`);
    assert.ok(metrics.activeRafIds.size >= 1, 'Open stage must run active rAF loop');

    const stageView = sec.querySelector('[data-ag-mascot-stage-view="1"]');
    assert.equal(stageView.hidden, false);

    // Stepper controls & ×2 badges must be completely removed
    assert.equal(stageView.querySelector('[data-ag-mascot-inc]'), null, 'Stepper + must be removed');
    assert.equal(stageView.querySelector('[data-ag-mascot-dec]'), null, 'Stepper - must be removed');
    assert.equal(stageView.querySelector('[data-ag-mascot-val]'), null, 'Stepper value must be removed');
    assert.equal(stageView.querySelector('[data-ag-stage-badge]'), null, 'Multi-count badge must be removed');

    const toggleBtn = (key) => stageView.querySelector(`button[data-ag-mascot-toggle="${key}"]`);
    const minisBtn = stageView.querySelector('button[data-ag-mascot-minis="1"]');
    const countEl = stageView.querySelector('[data-ag-mascot-count]');
    const stagePresets = stageView.querySelectorAll('button[data-ag-stage-preset]');
    const stagePreset = (val) => stageView.querySelector(`button[data-ag-stage-preset="${val}"]`);
    assert.equal(stagePresets.length, 4, 'Stage bottom bar must expose 4 presets');
    assert.strictEqual(toggleBtn('minis'), minisBtn, '5th toggle button must preserve data-ag-mascot-minis="1" hook');

    // Hover resting dragon slot -> spotlight pre-warms (> 0)
    stageApi.hoverSlot(2);
    assert.ok(stageApi.getSlotStates()[2].light > 0, 'Hovering resting slot must warm up spotlight');
    stageApi.hoverSlot(-1);

    // Click slot 0 (Claude Crab) -> 0 -> 1 quick toggle triggers spotlight & cheering state
    stageApi.clickSlot(0);
    assert.equal(state.mascot, 'r:c1');
    assert.equal(toggleBtn('c').getAttribute('aria-pressed'), 'true');
    assert.equal(stageApi.getSlotStates()[0].cheering, true, 'Activating slot must trigger cheering pose');
    // Click slot 0 again -> 1 -> 0 farewell & spotlight off
    stageApi.clickSlot(0);
    assert.equal(state.mascot, 'off');
    assert.equal(toggleBtn('c').getAttribute('aria-pressed'), 'false');
    assert.equal(stageApi.getSlotStates()[0].farewell, true, 'Deactivating slot must trigger farewell animation');

    // Toggle all 4 unique species on via nameplate switches -> total === 4 ('quad')
    toggleBtn('d').click();
    assert.equal(state.mascot, 'r:d1');
    assert.equal(stageApi.getSlotStates()[2].cheering, true, 'Activating GPT Dragon must trigger dragonFlame cheer');
    toggleBtn('c').click();
    toggleBtn('k').click();
    toggleBtn('w').click();
    assert.equal(state.mascot, 'quad');
    assert.equal(countEl.getAttribute('data-total'), '4');

    // Toggle 5th slot (Mini Crab Corner) -> lights up mini-crab spotlight & updates state to 'quad-minis'
    minisBtn.click();
    assert.equal(state.mascot, 'quad-minis');
    assert.equal(minisBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(stageApi.getSlotStates()[4].cheering, true, 'Activating 5th mini-crab corner must trigger mini-crab cheer');

    // Clicking stage bottom preset 'crab' syncs roster back to classic dual
    stagePreset('crab').click();
    assert.equal(state.mascot, 'crab');
    assert.equal(countEl.getAttribute('data-total'), '2');
    assert.equal(stagePreset('crab').getAttribute('aria-pressed'), 'true');

    // Clicking stage bottom preset 'quad-minis' restores all 4 + minis
    stagePreset('quad-minis').click();
    assert.equal(state.mascot, 'quad-minis');
    assert.equal(countEl.getAttribute('data-total'), '4');

    // When Ch10 mascotArt is mounted, stage automatically upgrades to full Ch10 live art renderer
    globalThis.__agPrismMascotArt = rig.mascotArt;
    stageApi.renderNow();
    assert.equal(stageApi.getArtSource(), 'ch10-rig', 'Stage must prefer live Ch10 __agPrismMascotArt when loaded');

    // document.hidden = true immediately cancels rAF and reclaims canvas to 0x0 VRAM
    const cancelsBeforeHide = metrics.cancelRafCalls;
    doc.hidden = true;
    doc.dispatchEvent({ type: 'visibilitychange' });
    assert.ok(metrics.cancelRafCalls > cancelsBeforeHide, 'document.hidden must cancel active rAF');
    assert.equal(metrics.activeRafIds.size, 0, '0 active rAF loops while document.hidden');
    assert.equal(stageApi.canvas.width, 0, 'document.hidden must reclaim stage canvas width to 0');
    assert.equal(stageApi.canvas.height, 0, 'document.hidden must reclaim stage canvas height to 0');

    // Restore visible -> canvas & rAF resume cleanly
    doc.hidden = false;
    doc.dispatchEvent({ type: 'visibilitychange' });
    assert.ok(stageApi.canvas.width > 0 && stageApi.canvas.height > 0);
    assert.ok(metrics.activeRafIds.size >= 1);

    // Press Escape -> exits stage, cancels rAF, reclaims 0x0 VRAM, restores main settings with synced summary
    const cancelsBeforeEsc = metrics.cancelRafCalls;
    doc.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.equal(stageApi.isOpen(), false);
    assert.equal(stageView.hidden, true);
    assert.ok(metrics.cancelRafCalls > cancelsBeforeEsc, 'Esc exit must cancel active rAF');
    assert.equal(metrics.activeRafIds.size, 0);
    assert.equal(stageApi.canvas.width, 0, 'Closing stage must reclaim canvas width to 0');
    assert.equal(stageApi.canvas.height, 0, 'Closing stage must reclaim canvas height to 0');
    assert.equal(mascotRow.querySelector('[data-ag-mascot-summary-count]').getAttribute('data-total'), '4');

    // Re-open & exit via Back button also cleanly reclaims VRAM
    openStageBtn.click();
    assert.equal(stageApi.isOpen(), true);
    stageView.querySelector('button[data-ag-mascot-stage-back="1"]').click();
    assert.equal(stageApi.isOpen(), false);
    assert.equal(stageApi.canvas.width, 0);
    assert.equal(metrics.activeRafIds.size, 0);

    // Scene preset 'eco' in main settings resets mascot to 'off' and syncs summary bar to 0/4
    const ecoBtn = panel.querySelector('button[data-ag-cs-preset="eco"]');
    assert.ok(ecoBtn, 'Eco scene preset button must exist');
    ecoBtn.click();
    assert.equal(state.mascot, 'off');
    assert.equal(mascotRow.querySelector('[data-ag-mascot-summary-count]').getAttribute('data-total'), '0');
    assert.equal(presetBtns.find((b) => b.getAttribute('data-ag-cs-val') === '"off"').getAttribute('aria-pressed'), 'true');
  } finally {
    if (prevArt === undefined) delete globalThis.__agPrismMascotArt;
    else globalThis.__agPrismMascotArt = prevArt;
    if (prevRig === undefined) delete globalThis.__agDualMascotRig;
    else globalThis.__agDualMascotRig = prevRig;
    if (prevGl === undefined) delete globalThis.__agOctopathStageWebGL;
    else globalThis.__agOctopathStageWebGL = prevGl;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('Octopath WebGL2 HD-2D engine: 4-FBO MRT pipeline, GL_NEAREST pixel filtering, 3D parallax & ray picking, hot-swap atlas & full WEBGL_lose_context VRAM reclaim', () => {
  const octo = require('../vendor/clawd-mascot/octopath-stage-webgl.js');
  const cdp = require('../cdp.js');

  // 1. Strict WebGL2 capability probe rejects Mock 2D contexts
  assert.equal(octo.isRealWebGL2Context({ fillRect() {}, clearRect() {} }), false);
  assert.equal(octo.isSupported({ getContext: () => ({ fillRect() {} }) }), false);

  // 2. Instrument a faithful WebGL2 mock context to verify shaders, 4 FBOs, MRT, NEAREST filtering, draw calls, and full disposal
  const counts = {
    shaders: 0, programs: 0, vaos: 0, buffers: 0, textures: 0, fbos: 0, rbos: 0,
    delShaders: 0, delPrograms: 0, delVaos: 0, delBuffers: 0, delTextures: 0, delFbos: 0, delRbos: 0,
    drawCalls: 0, drawBuffersMrt: 0, nearestFilters: 0, loseContextCalls: 0, texSubImageCalls: 0,
  };
  let idSeq = 1;
  const mockGl = {
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
    TEXTURE_2D: 0x0de1, TEXTURE0: 0x84c0, TEXTURE1: 0x84c1, TEXTURE2: 0x84c2,
    RGBA: 0x1908, UNSIGNED_BYTE: 0x1401, UNPACK_ALIGNMENT: 0x0cf5, UNPACK_FLIP_Y_WEBGL: 0x9240,
    TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
    NEAREST: 0x2600, LINEAR: 0x2601, CLAMP_TO_EDGE: 0x812f, REPEAT: 0x2901,
    FRAMEBUFFER: 0x8d40, RENDERBUFFER: 0x8d41, DEPTH_COMPONENT16: 0x81a5,
    COLOR_ATTACHMENT0: 0x8ce0, COLOR_ATTACHMENT1: 0x8ce1, DEPTH_ATTACHMENT: 0x8d00,
    FRAMEBUFFER_COMPLETE: 0x8cd5, COLOR: 0x1800, DEPTH_BUFFER_BIT: 0x0100,
    DEPTH_TEST: 0x0b71, BLEND: 0x0be2, SRC_ALPHA: 0x0302, ONE_MINUS_SRC_ALPHA: 0x0303, ONE: 1,
    createShader() { counts.shaders += 1; return { id: idSeq++ }; },
    shaderSource() {},
    compileShader() {},
    getShaderParameter() { return true; },
    deleteShader() { counts.delShaders += 1; },
    createProgram() { counts.programs += 1; return { id: idSeq++ }; },
    attachShader() {},
    linkProgram() {},
    getProgramParameter() { return true; },
    deleteProgram() { counts.delPrograms += 1; },
    getUniformLocation(_p, name) { return { name }; },
    createVertexArray() { counts.vaos += 1; return { id: idSeq++ }; },
    bindVertexArray() {},
    deleteVertexArray() { counts.delVaos += 1; },
    createBuffer() { counts.buffers += 1; return { id: idSeq++ }; },
    bindBuffer() {},
    bufferData() {},
    deleteBuffer() { counts.delBuffers += 1; },
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    createTexture() { counts.textures += 1; return { id: idSeq++ }; },
    activeTexture() {},
    bindTexture() {},
    pixelStorei() {},
    texParameteri(_t, _p, val) { if (val === 0x2600) counts.nearestFilters += 1; },
    texImage2D() {},
    texSubImage2D() { counts.texSubImageCalls += 1; },
    deleteTexture() { counts.delTextures += 1; },
    createFramebuffer() { counts.fbos += 1; return { id: idSeq++ }; },
    bindFramebuffer() {},
    framebufferTexture2D() {},
    checkFramebufferStatus() { return 0x8cd5; },
    deleteFramebuffer() { counts.delFbos += 1; },
    createRenderbuffer() { counts.rbos += 1; return { id: idSeq++ }; },
    bindRenderbuffer() {},
    renderbufferStorage() {},
    framebufferRenderbuffer() {},
    deleteRenderbuffer() { counts.delRbos += 1; },
    drawBuffers(arr) { if (Array.isArray(arr) && arr.length === 2) counts.drawBuffersMrt += 1; },
    viewport() {},
    enable() {},
    disable() {},
    depthMask() {},
    blendFunc() {},
    clearBufferfv() {},
    clear() {},
    useProgram() {},
    uniform1i() {},
    uniform2f() {},
    uniform4f() {},
    uniform4fv() {},
    uniformMatrix4fv() {},
    drawArrays() { counts.drawCalls += 1; },
    getExtension(name) {
      if (name === 'WEBGL_lose_context') {
        return { loseContext() { counts.loseContextCalls += 1; } };
      }
      return null;
    },
  };

  assert.equal(octo.isRealWebGL2Context(mockGl), true);

  const sprite2d = {
    imageSmoothingEnabled: false,
    fillStyle: '',
    clearRect() {},
    fillRect() {},
  };
  const mockDoc = {
    defaultView: { devicePixelRatio: 1.5 },
    createElement(tag) {
      return { tagName: tag.toUpperCase(), width: 0, height: 0, getContext: (k) => (k === '2d' ? sprite2d : null) };
    },
  };
  const mockCanvas = {
    width: 0,
    height: 0,
    ownerDocument: mockDoc,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }),
    getContext: (kind) => (kind === 'webgl2' ? mockGl : null),
    addEventListener() {},
    removeEventListener() {},
  };

  const inst = octo.createStage({ canvas: mockCanvas, doc: mockDoc });
  assert.ok(inst, 'WebGL2 createStage must initialize cleanly on valid WebGL2 context');
  assert.equal(counts.programs, 4, 'Must compile 4 programs (Scene MRT, FX, Blur, Composite)');
  assert.ok(counts.nearestFilters >= 10, 'Pixel textures must strictly apply gl.NEAREST');

  // Render a frame with all 5 slots & pointer parallax active
  inst.setPointer(0.8, -0.5, true);
  const slotInfos = octo.SLOT_WORLD_POS.map((sp, i) => ({
    kind: sp.kind,
    pose: i === 2 ? 'dragonFlame' : i === 3 ? 'whaleSpout' : 'idle',
    sym: null,
    cnt: 1,
    light: 1,
    cheering: i === 2,
    cheerProg: i === 2 ? 0.35 : 0,
    rippleProg: i === 2 ? 0.35 : 0,
    farewell: false,
    isHov: false,
    jumpWorld: 0.1,
    breath: false,
    blink: false,
    animTick: 3,
    clipTick: 3,
  }));
  const ok = inst.render(1000, { dt: 33, light: false, reducedMotion: false, art: rig.mascotArt, tickIdx: 6, slotInfos });
  assert.equal(ok, true);
  assert.equal(counts.fbos, 5, 'Must allocate 5 FBOs (Scene MRT + Bloom A/B + Blur A/B)');
  assert.ok(counts.drawBuffersMrt >= 2, 'Scene pass must target 2-attachment MRT (scene + emissive)');
  assert.ok(counts.drawCalls >= 40, `Expected full 3D tavern props + mascots + beams + post-FX draw calls (got ${counts.drawCalls})`);
  assert.ok(counts.texSubImageCalls >= 1, 'Dirty mascot sprites must upload via texSubImage2D');

  const st = inst.getStats();
  assert.equal(st.backend, 'webgl2');
  assert.equal(st.width, 960);
  assert.equal(st.height, 540);
  assert.equal(st.propCount, 21);
  assert.ok(st.cameraYawDeg > 0, 'Right pointer must pan camera yaw smoothly');

  // 3D ray/NDC picking hits center slot (index 2: dragon) cleanly
  assert.equal(inst.pickSlot(0.0, -0.1), 2, '3D projected picking near center must hit slot 2 (GPT Dragon)');
  assert.equal(inst.pickSlot(0.99, 0.99), -1, 'Upper-right corner sky must return -1');

  // Hot-swap external tavern-atlas-data.js if present (seamless Image decode -> gl.NEAREST upgrade)
  const fs = require('node:fs');
  const path = require('node:path');
  const atlasFile = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'vendor', 'clawd-mascot', 'tavern-atlas-data.js');
  if (fs.existsSync(atlasFile)) {
    const prevAtlas = globalThis.__agOctopathTavernAtlas;
    const prevImg = globalThis.Image;
    try {
      const atlas = require(atlasFile);
      globalThis.__agOctopathTavernAtlas = atlas;
      globalThis.Image = class MockImage {
        set src(val) {
          this._src = val;
          this.naturalWidth = val === atlas.wallDataUrl ? atlas.wallW : val === atlas.floorDataUrl ? atlas.floorW : atlas.propsW;
          this.naturalHeight = val === atlas.wallDataUrl ? atlas.wallH : val === atlas.floorDataUrl ? atlas.floorH : atlas.propsH;
          if (typeof this.onload === 'function') this.onload();
        }
      };
      const okAtlas = inst.render(1050, { dt: 33, light: false, reducedMotion: false, art: rig.mascotArt, tickIdx: 7, slotInfos });
      assert.equal(okAtlas, true);
      assert.deepEqual(inst.getStats().atlasLoaded, { wall: true, floor: true, props: true }, 'External tavern-atlas-data.js must hot-swap all 3 textures');
    } finally {
      if (prevAtlas === undefined) delete globalThis.__agOctopathTavernAtlas;
      else globalThis.__agOctopathTavernAtlas = prevAtlas;
      if (prevImg === undefined) delete globalThis.Image;
      else globalThis.Image = prevImg;
    }
  }

  // Full VRAM reclaim on dispose()
  inst.dispose();
  assert.equal(mockCanvas.width, 0);
  assert.equal(mockCanvas.height, 0);
  assert.equal(counts.loseContextCalls, 1, 'dispose() must invoke WEBGL_lose_context.loseContext()');
  assert.equal(counts.delPrograms, counts.programs, 'All WebGL programs must be deleted on dispose');
  assert.equal(counts.delFbos, counts.fbos, 'All FBOs must be deleted on dispose');
  assert.equal(counts.delTextures, counts.textures, 'All textures must be deleted on dispose');

  // Channel 9 expression embeds WebGL2 stage module and SETTINGS_REMOVE_EXPRESSION cleans globals
  const ch9Expr = cdp.buildSettingsChannelExpression();
  assert.ok(ch9Expr.includes('__agOctopathStageWebGL'), 'Channel 9 must bundle octopath-stage-webgl.js');
  assert.ok(cdp.SETTINGS_REMOVE_EXPRESSION.includes('__agOctopathStageWebGL'), 'SETTINGS_REMOVE_EXPRESSION must clean WebGL global');
});

test('Mascot Casting Stage under prefers-reduced-motion: detaching dialog immediately reclaims 0x0 VRAM and unbinds document listeners + MutationObserver', () => {
  const sp = require('../src/frontend/settings-panel.js');
  const i18nLocales = require('../src/frontend/i18n-locales.js');
  const { doc, moInstances, docListeners } = createRigMockDom(760);
  doc.defaultView.matchMedia = () => ({ matches: true });

  const dlg = doc.createElement('div');
  dlg.setAttribute('role', 'dialog');
  const panel = doc.createElement('div');
  panel.className = 'p-6';
  const anchor = doc.createElement('div');
  anchor.className = 'space-y-2';
  const h2 = doc.createElement('h2');
  h2.textContent = 'Appearance';
  anchor.appendChild(h2);
  panel.appendChild(anchor);
  dlg.appendChild(panel);
  doc.body.appendChild(dlg);

  const state = { ...sp.getDefaultSettingsPatch(), mascot: 'quad' };
  const prevDoc = globalThis.document;
  globalThis.document = doc;
  try {
    sp.mountOrSyncSettingsSection({
      version: '1.0.8',
      lazyFold: false,
      getLang: () => 'en',
      uiText: (l) => i18nLocales.getUiStrings(l),
      formatSettingsSummary: () => 'summary',
      resolveSettingRowActiveValue: (k) => state[k],
      saveSetting: (k, v) => { state[k] = v; },
      saveSettingsBatch: (patch) => { Object.assign(state, patch); },
      getThoughtTranslateMode: () => state.thoughtTranslate,
      runGuardedMut: (fn) => fn(),
    });

    const sec = doc.getElementById(sp.SETTINGS_SEC_ID);
    const stageApi = sec.__agMascotStageApi;
    const openStageBtn = panel.querySelector('button[data-ag-mascot-stage-open="1"]');
    openStageBtn.click();

    assert.equal(stageApi.isOpen(), true);
    assert.equal(stageApi.getActiveRafId(), 0, 'reducedMotion stage must not schedule continuous rAF loop');
    assert.ok(stageApi.canvas.width > 0 && stageApi.canvas.height > 0, 'reducedMotion stage must still draw initial frame');
    assert.equal(docListeners.get('keydown')?.size || 0, 1);
    assert.equal(docListeners.get('visibilitychange')?.size || 0, 1);
    assert.ok(moInstances.some((m) => m.active && m.opts?.childList), 'Detach MutationObserver must be active while stage is open');

    // Simulate React directly unmounting the settings dialog without pressing Esc or visibilitychange
    dlg.remove();

    assert.equal(stageApi.isOpen(), false, 'Detaching settings dialog must immediately close stage even under reducedMotion');
    assert.equal(stageApi.canvas.width, 0, 'Detaching dialog must immediately reclaim canvas width to 0');
    assert.equal(stageApi.canvas.height, 0, 'Detaching dialog must immediately reclaim canvas height to 0');
    assert.equal(docListeners.get('keydown')?.size || 0, 0, 'keydown listener must be unbound immediately on detach');
    assert.equal(docListeners.get('visibilitychange')?.size || 0, 0, 'visibilitychange listener must be unbound immediately on detach');
    assert.equal(moInstances.some((m) => m.active && m.opts?.childList), false, 'Detach MutationObserver must self-disconnect after cleanup');
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('PR #51 queued-messages-card roof-perch: zero bottom gap, interactive roof anchor, upper takeover clearance, zero W->R reflow, and smooth fallback on [data-ag-queued-act="1"] exit', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const vm = await import('node:vm');
  const { fileURLToPath } = await import('node:url');
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const cdp = require('../cdp.js');

  const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
  assert.ok(
    css.includes('& [data-ag-cs-crab-anchor="queued"]{position:relative !important;overflow:visible !important;}'),
    'style.css must enforce relative+visible positioning on [data-ag-cs-crab-anchor="queued"]'
  );

  const events = [];
  let tracking = false;
  const observers = [];
  const rafQueue = [];
  const timers = new Set();

  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    if (opts.id) attrs.set('id', opts.id);
    if (opts.className) attrs.set('class', opts.className);
    const styles = new Map();
    const children = [];
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      parentElement: null,
      children,
      childNodes: children,
      _text: opts.text || '',
      _rect: opts.rect || { left: 0, top: 0, width: 320, height: 40, right: 320, bottom: 40 },
      _offsetHeight: opts.offsetHeight ?? 40,
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v)); },
      get className() { return attrs.get('class') || ''; },
      set className(v) { attrs.set('class', String(v)); },
      get hidden() { return attrs.has('hidden'); },
      set hidden(v) { if (v) attrs.set('hidden', ''); else attrs.delete('hidden'); },
      get childElementCount() { return children.length; },
      get firstChild() { return children[0] || null; },
      get firstElementChild() { return children[0] || null; },
      get offsetHeight() { if (tracking) events.push({ op: 'R', kind: 'offsetHeight' }); return this._offsetHeight; },
      get textContent() { return this._text + children.map((c) => c.textContent).join(''); },
      set textContent(v) { this._text = String(v); children.length = 0; },
      get isConnected() {
        let cur = this;
        while (cur) { if (cur === html) return true; cur = cur.parentElement; }
        return false;
      },
      classList: {
        contains: (c) => (attrs.get('class') || '').split(/\s+/).filter(Boolean).includes(c),
        add: (...cs) => { const s = new Set((attrs.get('class') || '').split(/\s+/).filter(Boolean)); cs.forEach((c) => { s.add(c); }); attrs.set('class', [...s].join(' ')); },
        remove: (...cs) => { const s = new Set((attrs.get('class') || '').split(/\s+/).filter(Boolean)); cs.forEach((c) => { s.delete(c); }); attrs.set('class', [...s].join(' ')); },
      },
      style: {
        get display() { return styles.get('display') || ''; },
        set display(v) { if (v) styles.set('display', String(v)); else styles.delete('display'); },
        get visibility() { return styles.get('visibility') || ''; },
        set visibility(v) { if (v) styles.set('visibility', String(v)); else styles.delete('visibility'); },
        setProperty(k, v) { if (tracking && k === 'margin-bottom') events.push({ op: 'W', detail: k }); styles.set(String(k), String(v)); },
        getPropertyValue: (k) => styles.get(String(k)) || '',
        removeProperty(k) { if (tracking && k === 'margin-bottom') events.push({ op: 'W', detail: k }); styles.delete(String(k)); },
      },
      getBoundingClientRect() { if (tracking) events.push({ op: 'R', kind: 'rect' }); return this._rect; },
      checkVisibility() { if (tracking) events.push({ op: 'R', kind: 'checkVis' }); return !this.hidden && styles.get('display') !== 'none' && styles.get('visibility') !== 'hidden'; },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute(k, v) {
        if (tracking && ['data-ag-cs-queued', 'data-ag-cs-takeover', 'data-ag-cs-crab-anchor'].includes(k)) events.push({ op: 'W', detail: k });
        attrs.set(k, String(v));
      },
      hasAttribute: (k) => attrs.has(k),
      removeAttribute(k) {
        if (tracking && ['data-ag-cs-queued', 'data-ag-cs-takeover', 'data-ag-cs-crab-anchor'].includes(k)) events.push({ op: 'W', detail: k });
        attrs.delete(k);
      },
      appendChild(c) { if (c.parentElement) c.remove(); c.parentElement = this; children.push(c); return c; },
      insertBefore(c, ref) { if (c.parentElement) c.remove(); c.parentElement = this; const i = children.indexOf(ref); if (i >= 0) children.splice(i, 0, c); else children.push(c); return c; },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) { children.splice(i, 1); c.parentElement = null; } return c; },
      remove() { if (!this.parentElement) return; const i = this.parentElement.children.indexOf(this); if (i >= 0) this.parentElement.children.splice(i, 1); this.parentElement = null; },
      matches(sel) {
        return String(sel).split(',').map((s) => s.trim()).filter(Boolean).some((s) => {
          const leaf = s.split(/\s+/).pop();
          if (leaf.startsWith('#')) return this.id === leaf.slice(1).replace(/\\/g, '');
          if (leaf.startsWith('.')) return this.classList.contains(leaf.slice(1));
          const am = leaf.match(/^([a-zA-Z0-9_-]*)\[([^=\]]+)(?:="([^"]*)")?\]$/);
          if (am) {
            if (am[1] && this.tagName !== am[1].toUpperCase()) return false;
            return am[3] !== undefined ? this.getAttribute(am[2]) === am[3] : this.hasAttribute(am[2]);
          }
          return this.tagName === leaf.toUpperCase();
        });
      },
      closest(sel) { let c = this; while (c) { if (c.matches(sel)) return c; c = c.parentElement; } return null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (ch.matches(sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      addEventListener() {},
      removeEventListener() {},
    };
    return node;
  };

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  html.appendChild(head);
  html.appendChild(body);

  const convView = makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
  const rtcWrap = makeEl('div', { className: 'flex flex-col' });
  const takeoverWrap = makeEl('div', { className: 'relative' });
  const takeoverCard = makeEl('div', { attrs: { 'data-testid': 'interaction-takeover-card' }, text: 'Approve command' });
  takeoverWrap.appendChild(takeoverCard);
  const inputBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const queuedWrap = makeEl('div', { className: 'relative z-[1] flex flex-col gap-2 w-full mb-2' });
  const queuedCard = makeEl('div', { attrs: { 'data-testid': 'queued-messages-card' } });
  const queuedRow = makeEl('div', { text: '1 queued message' });
  queuedCard.appendChild(queuedRow);
  queuedWrap.appendChild(queuedCard);

  const composerShell = makeEl('div', { id: 'antigravity.agentSidePanelInputBox', className: 'surface-composer' });
  const card = makeEl('div', { className: 'surface-composer-card', rect: { left: 0, top: 200, width: 640, height: 96, right: 640, bottom: 296 }, offsetHeight: 96 });
  card.appendChild(makeEl('div', { className: 'agy-composer-footer' }));
  composerShell.appendChild(card);

  inputBox.appendChild(queuedWrap);
  const runningCard = makeEl('div', { attrs: { 'data-testid': 'running-items-card' }, text: 'Running' });
  inputBox.appendChild(runningCard);
  inputBox.appendChild(composerShell);
  rtcWrap.appendChild(inputBox);
  convView.appendChild(rtcWrap);
  body.appendChild(convView);

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    hasFocus: () => true,
    createElement: (t) => makeEl(t),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    console,
    document: doc,
    location: { pathname: '/conv' },
    navigator: { language: 'en-US' },
    performance: { now: () => Date.now() },
    CSS: { highlights: new Map() },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; observers.push(this); }
      observe(t, opts) { this.target = t; this.opts = opts; }
      disconnect() {}
      takeRecords() { return []; }
    },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame() {},
    getComputedStyle: (el) => ({
      display: el.style.display || 'block',
      visibility: el.style.visibility || 'visible',
      position: 'static',
      borderTopLeftRadius: '10px',
      getPropertyValue: (k) => el?.style?.getPropertyValue?.(k) || '',
    }),
    matchMedia: () => ({ matches: false }),
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 0,
    clearInterval() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener() {},
    removeEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  const flushRaf = () => { while (rafQueue.length) rafQueue.shift()(Date.now()); };

  try {
    const res = vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG, { bundleCachePath: '' }), sandbox);
    assert.equal(res.status, 'ok');

    // 1) Visible queued-messages-card becomes mascot roof anchor with zero bottom gap & full interactivity
    assert.equal(runningCard.hasAttribute('data-ag-cs-queued'), false, 'running-items-card never participates in inline clearance');
    assert.equal(runningCard.style.getPropertyValue('margin-bottom'), '');
    assert.equal(queuedWrap.hasAttribute('data-ag-cs-queued'), false, 'queued wrapper must have 0 bottom-gap attribute');
    assert.equal(queuedWrap.style.getPropertyValue('margin-bottom'), '', 'queued wrapper must have 0 inline margin-bottom');
    assert.equal(queuedCard.getAttribute('data-ag-cs-crab-anchor'), 'queued');
    assert.equal(card.hasAttribute('data-ag-cs-crab-anchor'), false);
    const crab = queuedCard.querySelector('.ag-cs-crab');
    assert.ok(crab, 'mascot stage must perch on queued-messages-card roof');
    assert.equal(crab.getAttribute('data-ag-mascot-peek'), null, 'mascot must remain interactive (non-peek) when queued card is alone');

    const mainMo = observers.find((o) => Array.isArray(o.opts?.attributeFilter) && o.opts.attributeFilter.includes('data-ag-queued-act'));
    assert.ok(mainMo, 'Main MutationObserver must observe data-ag-queued-act');

    // 2) Upper interaction-takeover-card preserves clearance above queued roof & executes zero W->R reflows
    events.length = 0;
    tracking = true;
    rtcWrap.children.unshift(takeoverWrap);
    takeoverWrap.parentElement = rtcWrap;
    mainMo.cb([{ type: 'childList', target: rtcWrap, addedNodes: [takeoverWrap], removedNodes: [] }]);
    flushRaf();
    tracking = false;
    const firstWriteIdx = events.findIndex((e) => e.op === 'W');
    const readAfterWrite = firstWriteIdx >= 0 && events.slice(firstWriteIdx + 1).some((e) => e.op === 'R');
    assert.equal(readAfterWrite, false, 'sync must perform zero layout reads after clearance/anchor writes (0 W->R)');
    assert.equal(takeoverWrap.getAttribute('data-ag-cs-takeover'), '1', 'takeover above queued card must keep clearance');
    assert.equal(queuedCard.getAttribute('data-ag-cs-crab-anchor'), 'queued');
    takeoverWrap.remove();
    mainMo.cb([{ type: 'childList', target: rtcWrap, addedNodes: [], removedNodes: [takeoverWrap] }]);
    flushRaf();

    // 3) Hardening: during [data-ag-queued-act="1"] 150ms exit animation, keep mascot anchored on queuedCard without jumping or toggling margin-bottom
    queuedRow.setAttribute('data-ag-queued-act', '1');
    mainMo.cb([{ type: 'attributes', target: queuedRow, attributeName: 'data-ag-queued-act' }]);
    flushRaf();
    assert.equal(queuedCard.getAttribute('data-ag-cs-crab-anchor'), 'queued', 'exiting queued card must hold mascot anchor until node hides/unmounts to avoid jump flicker');
    assert.equal(queuedCard.querySelector('.ag-cs-crab'), crab);
    assert.equal(queuedWrap.hasAttribute('data-ag-cs-queued'), false, 'exiting queued card must NOT jump +46px via data-ag-cs-queued');

    // 4) Clearing exit flag stays on queued roof; hiding/removing queued card returns cleanly to composer
    queuedRow.removeAttribute('data-ag-queued-act');
    mainMo.cb([{ type: 'attributes', target: queuedRow, attributeName: 'data-ag-queued-act' }]);
    flushRaf();
    assert.equal(queuedCard.getAttribute('data-ag-cs-crab-anchor'), 'queued');
    assert.equal(queuedCard.querySelector('.ag-cs-crab'), crab);

    queuedCard.hidden = true;
    mainMo.cb([{ type: 'attributes', target: queuedCard, attributeName: 'hidden' }]);
    flushRaf();
    assert.equal(card.getAttribute('data-ag-cs-crab-anchor'), 'composer', 'hidden queued card must return mascot to primary composer card');
    assert.equal(card.querySelector('.ag-cs-crab'), crab);
  } finally {
    try { sandbox.__agPrism?.destroy?.(); } catch {}
    for (const id of timers) clearTimeout(id);
  }
});

test('subtle motion [role="button"] rules exclude .ag-v2-mascot-actor and [data-no-press-spring="1"] so transform positioning is preserved on hover/active', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { fileURLToPath } = require('node:url');
  const cssPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src/frontend/style.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  const subtleStart = css.indexOf('&[data-ag-cs-motion="subtle"]{');
  assert.ok(subtleStart >= 0, 'style.css must define &[data-ag-cs-motion="subtle"]');
  const subtleEnd = css.indexOf('\n}', subtleStart);
  assert.ok(subtleEnd > subtleStart, 'subtle motion block must close cleanly');
  const subtleBlock = css.slice(subtleStart, subtleEnd);

  const lines = subtleBlock.split('\n').filter((line) => line.includes('[role="button"]'));
  assert.equal(lines.length, 2, 'expected transition override and :hover/:active transform:none rules for [role="button"] in subtle block');
  for (const line of lines) {
    assert.ok(
      line.includes('[role="button"]:not(.ag-v2-mascot-actor):not([data-no-press-spring="1"])'),
      `subtle rule must exclude mascot actors so inline translate3d is never clobbered: ${line}`
    );
  }
});

test('Issue #109 (PR #111): whale and cat keep eyes closed (loafShut) without 400ms blinking during loaf and sleep', () => {
  // 1) Pure layer check across ticks 0..15 for whale & cat in both loaf and sleep
  const whaleLoafRef = rig.buildClipLayers('whale', 'loaf', 0);
  const whaleSleepRef = rig.buildClipLayers('whale', 'sleep', 0);
  const catSleepRef = rig.buildClipLayers('cat', 'sleep', 0);

  for (let t = 0; t < 16; t++) {
    for (const pose of ['loaf', 'sleep']) {
      const wLayers = rig.buildClipLayers('whale', pose, t);
      assert.ok(wLayers.includes(rig.WHALE_PARTS.eyes.loafShut), `whale:${pose}@${t} must keep loafShut eyes`);
      assert.equal(wLayers.includes(rig.WHALE_PARTS.eyes.loafHalf), false, `whale:${pose}@${t} must not blink to loafHalf`);

      const wBlinkLayers = rig.buildClipLayers('whale', pose, t, { blink: true, blinkStage: 'closed', eyeScan: 1 });
      assert.ok(wBlinkLayers.includes(rig.WHALE_PARTS.eyes.loafShut), `whale:${pose}@${t} must ignore blink overrides`);

      const cLayers = rig.buildClipLayers('cat', pose, t);
      assert.ok(cLayers.includes(rig.CAT_PARTS.eyes.loafShut), `cat:${pose}@${t} must keep loafShut eyes`);
      assert.equal(cLayers.includes(rig.CAT_PARTS.eyes.loafHalf), false, `cat:${pose}@${t} must not blink to loafHalf`);

      const cBlinkLayers = rig.buildClipLayers('cat', pose, t, { blink: true, blinkStage: 'half', eyeScan: -1 });
      assert.ok(cBlinkLayers.includes(rig.CAT_PARTS.eyes.loafShut), `cat:${pose}@${t} must ignore blink overrides`);
    }

    // Whale loaf/sleep and cat sleep remain 100% static across ticks; cat loaf preserves slow 4-tick tail swish
    assert.deepEqual(rig.buildClipLayers('whale', 'loaf', t), whaleLoafRef, `whale:loaf@${t} layers must stay static`);
    assert.deepEqual(rig.buildClipLayers('whale', 'sleep', t), whaleSleepRef, `whale:sleep@${t} layers must stay static`);
    assert.deepEqual(rig.buildClipLayers('cat', 'sleep', t), catSleepRef, `cat:sleep@${t} layers must stay static`);

    const catLoafLayers = rig.buildClipLayers('cat', 'loaf', t);
    const expectedCatTail = Math.floor(t / 4) % 2 ? rig.CAT_PARTS.tail.loaf : rig.CAT_PARTS.tail.curl;
    assert.ok(catLoafLayers.includes(expectedCatTail), `cat:loaf@${t} must preserve gentle tail cadence`);
  }

  // Non-regression: clawd/dragon sleep keep shut eyes; loafHalf sprite remains intact for peek/catStretch
  assert.ok(rig.buildClipLayers('clawd', 'sleep', 3).includes(rig.CLAWD_PARTS.eyes.shut));
  assert.ok(rig.buildClipLayers('dragon', 'sleep', 3).includes(rig.DRAGON_PARTS.eyes.shut));
  assert.ok(rig.buildClipLayers('whale', 'peek', 3).includes(rig.WHALE_PARTS.eyes.loafHalf));
  assert.ok(rig.buildClipLayers('cat', 'catStretch', 18, { clipTick: 18 }).includes(rig.CAT_PARTS.eyes.loafHalf));

  // 2) Live stage check: non-working whale & cat loaf during streaming without tick-3 eye-blink redraw churn
  const { doc } = createRigMockDom(760);
  const hostEl = doc.createElement('div');
  doc.body.appendChild(hostEl);
  const stage = rig.mountDualMascotStage(hostEl, {
    mascot: 'quad-minis',
    camp: 'claude',
    streaming: true,
    reducedMotion: true,
  });
  try {
    const getFrames = () => {
      const byId = Object.fromEntries(stage.getLayoutSnapshot().actors.map((a) => [a.id, a]));
      return {
        whalePose: byId.whale.pose,
        catPose: byId.cat.pose,
        whaleFrame: byId.whale.renderCache.frameIdx,
        catFrame: byId.cat.renderCache.frameIdx,
      };
    };
    const f0 = getFrames();
    assert.equal(f0.whalePose, 'loaf');
    assert.equal(f0.catPose, 'loaf');
    assert.notEqual(f0.whaleFrame, null, 'whale frame cache must be populated when host is connected');
    assert.notEqual(f0.catFrame, null, 'cat frame cache must be populated when host is connected');

    // Ticks 1..3 stay within z1 window (tickIdx % 8 < 4) — no phase4===3 eye flip on either whale or cat
    for (let step = 1; step <= 3; step++) {
      stage.stepTick(1);
      const ft = getFrames();
      assert.equal(ft.whaleFrame, f0.whaleFrame, `whale loaf frame must stay steady across z1 window at tick=${step}`);
      assert.equal(ft.catFrame, f0.catFrame, `cat loaf frame must stay steady across z1 window at tick=${step}`);
    }

    // Tick 4 transitions z1 -> z2 (and cat tail curl -> loaf), then stays steady across ticks 5..7
    stage.stepTick(1);
    const f4 = getFrames();
    assert.notEqual(f4.whaleFrame, f0.whaleFrame, 'whale loaf frame should update cleanly on z1 -> z2 transition');
    assert.notEqual(f4.catFrame, f0.catFrame, 'cat loaf frame should update cleanly on z1 -> z2 transition');
    for (let step = 5; step <= 7; step++) {
      stage.stepTick(1);
      const ft = getFrames();
      assert.equal(ft.whaleFrame, f4.whaleFrame, `whale loaf frame must stay steady across z2 window at tick=${step}`);
      assert.equal(ft.catFrame, f4.catFrame, `cat loaf frame must stay steady across z2 window at tick=${step}`);
    }
  } finally {
    stage.dispose();
  }
});

test('peek 探头姿态深度（PEEK_Y=7）与输入框顶边裁切保护（不露腿穿帮、保留 z-index 8 与 pointer-events none）', () => {
  const { doc } = createRigMockDom(760);
  const hostEl = doc.createElement('div');
  doc.body.appendChild(hostEl);
  const stage = rig.mountDualMascotStage(hostEl, {
    mascot: 'quad-minis',
    camp: 'claude',
    reducedMotion: true,
  });
  try {
    stage.setState({ yieldMode: 'peek' });
    const actors = hostEl.querySelectorAll('.ag-v2-mascot-actor');
    assert.ok(actors.length >= 2, 'dual-minis 应渲染双主宠');
    for (const a of actors) {
      assert.equal(a.style.zIndex, '8', 'peek 态主宠应保持 z-index 8');
      assert.equal(a.style.pointerEvents, 'none', 'peek 态主宠应保持 pointer-events none');
      assert.match(a.style.transform || '', /translate3d\([^,]+,\s*7px,\s*0\)/, 'peek 态主宠应下沉 7px 仅露半张脸与前爪');
    }
    const minis = hostEl.querySelectorAll('.ag-v2-mini-crab-canvas');
    assert.ok(minis.length > 0, '应渲染迷你螃蟹');
    for (const mc of minis) {
      assert.equal(mc.style.zIndex, '8');
      assert.equal(mc.style.pointerEvents, 'none');
      assert.match(mc.style.transform || '', /translate3d\([^,]+,\s*2px,\s*0\)/, '迷你螃蟹应保持 +2px 轻量下沉');
    }
  } finally {
    stage.dispose();
  }

  const css = require('node:fs').readFileSync(new URL('../src/frontend/style.css', import.meta.url), 'utf8');
  const peekLine = css.split('\n').find((l) => l.startsWith('.ag-cs-crab[data-ag-mascot-peek="1"],')) || '';
  assert.ok(peekLine.includes('z-index:8 !important;'), 'peek 规则必须保留 z-index:8 !important');
  assert.ok(peekLine.includes('pointer-events:none !important;'), 'peek 规则必须保留 pointer-events:none !important');
  assert.ok(peekLine.includes('clip-path:inset(-48px -24px 8px -24px)!important;'), 'peek 规则必须通过底部 clip-path 裁切防止压过输入框顶边穿帮');
});

test('高频 setRimLight 鼠标横扫经像素/强度/方向量化防抖抑制重绘风暴，且静止态心跳跳过冗余重绘', () => {
  const { doc } = createRigMockDom(760);
  const hostEl = doc.createElement('div');
  doc.body.appendChild(hostEl);
  const stage = rig.mountDualMascotStage(hostEl, {
    mascot: 'dual',
    camp: 'gemini',
    reducedMotion: false,
  });
  try {
    const snap0 = stage.getLayoutSnapshot();
    const draws0 = snap0.perf.canvasDraws;
    const catX = snap0.actors.find((a) => a.id === 'cat').x;

    // 1) 在感知区外（距离两只主宠均 > 240px）连续高频扫过 30 次：应触发 0 次 canvasDraws
    const farX = Math.max(0, catX - 420);
    for (let i = 0; i < 30; i++) {
      stage.setRimLight({ active: true, localX: farX + (i % 6) * 3, strength: 0.7, toneKey: 'default', dark: true });
    }
    const drawsAfterFar = stage.getLayoutSnapshot().perf.canvasDraws;
    assert.equal(drawsAfterFar, draws0, 'Out-of-range (>240px) rim-light sweeps must cause 0 canvasDraws');

    // 2) 贴近双主宠上方连续 60 次细粒度横扫（每步 4px）：经量化桶防抖后总重绘次数远低于 60（无 1,561 fillRect 风暴）
    const startX = Math.max(20, catX - 160);
    for (let i = 0; i < 60; i++) {
      stage.setRimLight({ active: true, localX: startX + i * 4, strength: 0.6 + (i % 5) * 0.02, toneKey: 'default', dark: true });
    }
    const drawsAfterSweep = stage.getLayoutSnapshot().perf.canvasDraws;
    const deltaSweep = drawsAfterSweep - drawsAfterFar;
    assert.ok(deltaSweep >= 1, 'In-range rim-light sweep must still update mascot edge light');
    assert.ok(deltaSweep <= 22, `Quantized rim-light sweep across 60 moves must stay tightly bounded (<=22 draws), got ${deltaSweep}`);

    // 3) 同一量化桶内微小抖动（+/- 2px, +/- 0.01 强度）触发严格 0 次重绘
    for (let i = 0; i < 25; i++) {
      stage.setRimLight({ active: true, localX: startX + 236 + (i % 3), strength: 0.62 + (i % 2) * 0.01, toneKey: 'default', dark: true });
    }
    assert.equal(stage.getLayoutSnapshot().perf.canvasDraws, drawsAfterSweep, 'Sub-quantum jitter within same rim bucket must cause 0 redraws');

    // 4) 静止休眠态且关闭 rim-light 时，连续推进心跳应命中静态帧缓存（Zzz 窗口外 0 额外绘制，至多 1 次 Zzz 换相）
    stage.setRimLight({ active: false, localX: -9999, strength: 0, toneKey: 'default', dark: true });
    stage.triggerDemo('doze');
    const drawsBeforeDoze = stage.getLayoutSnapshot().perf.canvasDraws;
    const skipsBefore = stage.getLayoutSnapshot().perf.canvasSkips;
    stage.stepTick(1);
    stage.stepTick(1);
    stage.stepTick(1);
    const snapAfterDoze = stage.getLayoutSnapshot();
    assert.ok(snapAfterDoze.perf.canvasDraws - drawsBeforeDoze <= 2, `Stationary doze 3 ticks must cause at most 1 Zzz phase swap (<=2 draws), got ${snapAfterDoze.perf.canvasDraws - drawsBeforeDoze}`);
    assert.ok(snapAfterDoze.perf.canvasSkips >= skipsBefore + 4, 'Stationary doze ticks must hit static frame cache');
  } finally {
    stage.dispose();
  }
});

test('Issue #162: flush mini-crab stacking on large mascots, symmetric stage bounds, and grumpy wake-up on sleeping mascot click', async () => {
  // 1) Mini-crab stacking height aligns flush to host head (11px mini baseline + step === 27px clawd/cat/dragon, 24px whale)
  const hStack = createInteractiveStageHarness({ miniPileEnabled: true, reducedMotion: false });
  hStack.stage.setState({ mascot: 'quad-minis', camp: 'claude' });
  try {
    assert.equal(hStack.stage.stackOnto('cowboy', 'clawd'), true);
    assert.equal(hStack.stage.stackOnto('shades', 'whale'), true);
    const snap = hStack.stage.getLayoutSnapshot();
    const cowboy = snap.minis.find((m) => m.id === 'cowboy');
    const shades = snap.minis.find((m) => m.id === 'shades');
    assert.equal(cowboy.y, -16, 'Mini-crab on Clawd must sit flush at y=-16 (11+16=27px squashed head)');
    assert.equal(shades.y, -13, 'Mini-crab on Whale must sit flush at y=-13 (11+13=24px squashed head)');

    // Second mini-crab stacked on top of cowboy still steps by -16
    assert.equal(hStack.stage.stackOnto('wizard', 'cowboy'), true);
    const wizard = hStack.stage.getLayoutSnapshot().minis.find((m) => m.id === 'wizard');
    assert.equal(wizard.y, -32, 'Mini-crab stacked on mini-crab must step by -16 (-16-16=-32)');

    // Drag-drop mini-crab directly onto Whale head at y=-13 snaps cleanly
    hStack.stage.pullFromStack('shades', 'settle');
    const shadesFree = hStack.stage.getLayoutSnapshot().minis.find((m) => m.id === 'shades');
    const whaleSnap = hStack.stage.getLayoutSnapshot().actors.find((a) => a.id === 'whale');
    const shadesEl = hStack.findMiniEl('shades');
    shadesEl.dispatch('pointerdown', { clientX: shadesFree.worldCx, clientY: 100 });
    shadesEl.dispatch('pointermove', { clientX: whaleSnap.worldCx, clientY: 100 - 13 });
    await new Promise((r) => setTimeout(r, 40));
    shadesEl.dispatch('pointerup', { clientX: whaleSnap.worldCx, clientY: 100 - 13 });
    const afterDrop = hStack.stage.getLayoutSnapshot();
    assert.equal(afterDrop.minis.find((m) => m.id === 'shades').stackedOn, 'whale');
    assert.equal(afterDrop.minis.find((m) => m.id === 'shades').y, -13);
  } finally {
    hStack.stage.dispose();
  }

  // 2) Unified left & right boundaries between mini-crabs and main actors (including popoverRightWidth reserve)
  const hBounds = createInteractiveStageHarness({ mascot: 'dual-minis', camp: 'gemini', reducedMotion: false });
  try {
    const clawdEl = hBounds.findActorEl('clawd');
    const miniEl = hBounds.findMiniEl('cowboy');
    const snap0 = hBounds.stage.getLayoutSnapshot();
    const clawd0 = snap0.actors.find((a) => a.id === 'clawd');
    const mini0 = snap0.minis.find((m) => m.id === 'cowboy');

    clawdEl.dispatch('pointerdown', { clientX: clawd0.worldCx, clientY: 100 });
    clawdEl.dispatch('pointermove', { clientX: clawd0.worldCx - 900, clientY: 100 });
    const clawdLeft = hBounds.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd');
    assert.equal(clawdLeft.worldCx - 22, 14, 'Main actor left outer bound must align to stageBoundsX().minX=14');
    clawdEl.dispatch('pointerup', { clientX: clawd0.worldCx - 900, clientY: 100 });

    miniEl.dispatch('pointerdown', { clientX: mini0.worldCx, clientY: 100 });
    miniEl.dispatch('pointermove', { clientX: mini0.worldCx - 900, clientY: 100 });
    const miniLeft = hBounds.stage.getLayoutSnapshot().minis.find((m) => m.id === 'cowboy');
    assert.equal(miniLeft.worldCx - 13, 14, 'Mini-crab left outer bound must align to stageBoundsX().minX=14');
    miniEl.dispatch('pointerup', { clientX: mini0.worldCx - 900, clientY: 100 });

    hBounds.stage.setState({ popoverRightWidth: 140 });
    const snapBeforeRight = hBounds.stage.getLayoutSnapshot();
    const cBR = snapBeforeRight.actors.find((a) => a.id === 'clawd');
    clawdEl.dispatch('pointerdown', { clientX: cBR.worldCx, clientY: 100 });
    clawdEl.dispatch('pointermove', { clientX: cBR.worldCx + 900, clientY: 100 });
    const clawdRight = hBounds.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd');
    assert.equal(clawdRight.worldCx + 22, 550, 'Main actor right outer bound must align to stageBoundsX().maxX=550');
    clawdEl.dispatch('pointerup', { clientX: cBR.worldCx + 900, clientY: 100 });

    const mBR = hBounds.stage.getLayoutSnapshot().minis.find((m) => m.id === 'cowboy');
    miniEl.dispatch('pointerdown', { clientX: mBR.worldCx, clientY: 100 });
    miniEl.dispatch('pointermove', { clientX: mBR.worldCx + 900, clientY: 100 });
    const miniRight = hBounds.stage.getLayoutSnapshot().minis.find((m) => m.id === 'cowboy');
    assert.equal(miniRight.worldCx + 13, 550, 'Mini-crab right outer bound must align to stageBoundsX().maxX=550');
    miniEl.dispatch('pointerup', { clientX: mBR.worldCx + 900, clientY: 100 });
  } finally {
    hBounds.stage.dispose();
  }

  // 3) Clicking a sleeping mascot wakes it up with grumpy reaction ("起床气") and keeps it awake instead of falling right back asleep
  const hSleep = createInteractiveStageHarness({ miniPileEnabled: false, reducedMotion: false });
  hSleep.stage.setState({ streaming: true });
  try {
    assert.equal(hSleep.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd').pose, 'sleep');
    const clawdEl = hSleep.findActorEl('clawd');
    const clawd0 = hSleep.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd');
    clawdEl.dispatch('pointerdown', { clientX: clawd0.worldCx, clientY: 100 });
    clawdEl.dispatch('pointerup', { clientX: clawd0.worldCx, clientY: 100 });

    const snapWaking = hSleep.stage.getLayoutSnapshot();
    const clawdWaking = snapWaking.actors.find((a) => a.id === 'clawd');
    assert.equal(clawdWaking.pose, 'sulk', 'Clicking a sleeping mascot must trigger grumpy wake-up pose');
    assert.equal(clawdWaking.sym, 'vein', 'Grumpy wake-up must display vein symbol');
    assert.equal(snapWaking.lastInteraction.type, 'sleepWakeGrumpy');

    await new Promise((r) => setTimeout(r, 1250));
    const clawdAwake = hSleep.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd');
    assert.equal(clawdAwake.pose, 'idle', 'Woken mascot must stay awake instead of immediately returning to sleep');

    clawdEl.dispatch('pointerdown', { clientX: clawdAwake.worldCx, clientY: 100 });
    clawdEl.dispatch('pointerup', { clientX: clawdAwake.worldCx, clientY: 100 });
    const clawdPoke1 = hSleep.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd');
    assert.equal(clawdPoke1.pokeCount, 1, 'Follow-up click while awake must advance normal pokeCount');
    assert.equal(clawdPoke1.sym, 'spark', 'Follow-up click while awake must emit poke-1 spark symbol');

    // Also verify dozing sleep click wakes with grumpy reaction and clears dozing
    hSleep.stage.setState({ streaming: false });
    hSleep.stage.triggerDemo('doze');
    assert.equal(hSleep.stage.getLayoutSnapshot().dozing, true);
    const clawdDoze = hSleep.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd');
    clawdEl.dispatch('pointerdown', { clientX: clawdDoze.worldCx, clientY: 100 });
    clawdEl.dispatch('pointerup', { clientX: clawdDoze.worldCx, clientY: 100 });
    const snapDozeWake = hSleep.stage.getLayoutSnapshot();
    assert.equal(snapDozeWake.dozing, false, 'Clicking a dozing mascot must clear dozing state');
    assert.equal(snapDozeWake.actors.find((a) => a.id === 'clawd').pose, 'sulk');
    assert.equal(snapDozeWake.actors.find((a) => a.id === 'clawd').sym, 'vein');
    assert.equal(snapDozeWake.lastInteraction.type, 'sleepWakeGrumpy');
  } finally {
    hSleep.stage.dispose();
  }
});

test('PR #152: continuous write animation on user typing extends smoothly across camps without breaking rAF zero-redraw cache', async () => {
  // 1) Gemini camp (working actor = cat): Clawd plays & extends write animation on typing while non-clawd worker nods
  const h = createInteractiveStageHarness({ mascot: 'dual', camp: 'gemini', miniPileEnabled: false, reducedMotion: false });
  try {
    h.stage.onUserType('hello');
    h.stage.stepTick(1);
    const snap1 = h.stage.getLayoutSnapshot();
    const clawd1 = snap1.actors.find((a) => a.id === 'clawd');
    assert.equal(clawd1.pose, 'write', 'Clawd must enter write pose on typing even under gemini camp');
    assert.equal(clawd1.sym, 'note', 'Clawd typing write clip must display note symbol');

    // Extend continuously before 1200ms expires: after 800ms type again, at ~1450ms total Clawd must still be writing
    await new Promise((r) => setTimeout(r, 750));
    const drawsBeforeExtend = h.stage.getLayoutSnapshot().perf.canvasDraws;
    h.stage.onUserType(' world');
    assert.equal(
      h.stage.getLayoutSnapshot().perf.canvasDraws,
      drawsBeforeExtend,
      'Extending active write clip on typing must not force synchronous canvas redraw'
    );
    await new Promise((r) => setTimeout(r, 650));
    const clawdExtended = h.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd');
    assert.equal(clawdExtended.pose, 'write', 'Continuous typing must extend write clip past initial 1200ms window');
    assert.equal(clawdExtended.sym, 'note', 'Continuous typing must also extend note symbol cleanly');

    // Stop typing > 1250ms: Clawd returns to idle cleanly
    await new Promise((r) => setTimeout(r, 1300));
    const clawdDone = h.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd');
    assert.equal(clawdDone.pose, 'idle', 'Clawd must return to idle after typing stops');

    // Stacked Clawd does not trigger write on typing
    assert.equal(h.stage.stackOnto('clawd', 'cat'), true);
    h.stage.onUserType('stacked');
    h.stage.stepTick(1);
    assert.notEqual(h.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd').pose, 'write');
  } finally {
    h.stage.dispose();
  }

  // 2) Punctuation ? / ! cancels pending type-write and triggers tilt / wow immediately
  const hPunct = createInteractiveStageHarness({ miniPileEnabled: false, reducedMotion: false });
  try {
    hPunct.stage.onUserType('abc');
    hPunct.stage.onUserType('abc?');
    hPunct.stage.stepTick(1);
    const snapQ = hPunct.stage.getLayoutSnapshot();
    const catQ = snapQ.actors.find((a) => a.id === 'cat');
    const clawdQ = snapQ.actors.find((a) => a.id === 'clawd');
    assert.equal(catQ.pose, 'tilt', 'Question mark must trigger tilt on working actor');
    assert.equal(catQ.sym, 'q');
    assert.notEqual(clawdQ.pose, 'write', 'Question mark must cancel pending write on Clawd');
  } finally {
    hPunct.stage.dispose();
  }
});

test('Issue #175: leftReserveWidth / rightReserveWidth keep main mascots, patrol, drag, and mini crabs inside unobstructed runway', () => {
  const { doc } = createRigMockDom(680);
  const hostEl = doc.createElement('div');
  doc.body.appendChild(hostEl);
  const stage = rig.mountDualMascotStage(hostEl, {
    mascot: 'quad-minis',
    camp: 'claude',
    reducedMotion: false,
    leftReserveWidth: 320,
  });
  try {
    const snap0 = stage.getLayoutSnapshot();
    assert.equal(snap0.leftReserveWidth, 320);
    assert.equal(snap0.rightReserveWidth, 0);
    for (const a of snap0.actors) {
      assert.ok(a.worldCx - 22 >= 320, `actor ${a.id} visual left (${a.worldCx - 22}) must stay clear of leftReserveWidth=320`);
    }
    for (const mc of snap0.minis) {
      assert.ok(mc.worldCx - 13 >= 320, `mini ${mc.id} visual left (${mc.worldCx - 13}) must spawn clear of leftReserveWidth=320`);
    }

    // Patrol ticks must turn around at leftReserveWidth instead of walking into the reserved toolbar zone
    stage.triggerDemo('walk');
    for (let i = 0; i < 60; i++) stage.stepTick(1);
    const snapWalk = stage.getLayoutSnapshot();
    for (const a of snapWalk.actors) {
      assert.ok(a.worldCx - 22 >= 320, `patrolling actor ${a.id} visual left (${a.worldCx - 22}) must stay >= 320`);
    }
    for (const mc of snapWalk.minis) {
      assert.ok(mc.worldCx - 13 >= 320, `patrolling mini ${mc.id} visual left (${mc.worldCx - 13}) must stay >= 320`);
    }

    // Expanding leftReserveWidth dynamically pushes actors & minis right out of newly occupied zone
    stage.setState({ leftReserveWidth: 420 });
    const snapExpanded = stage.getLayoutSnapshot();
    assert.equal(snapExpanded.leftReserveWidth, 420);
    for (const a of snapExpanded.actors) {
      assert.ok(a.worldCx - 22 >= 420, `actor ${a.id} visual left (${a.worldCx - 22}) must shift clear of leftReserveWidth=420`);
    }
    for (const mc of snapExpanded.minis) {
      assert.ok(mc.worldCx - 13 >= 420, `mini ${mc.id} visual left (${mc.worldCx - 13}) must shift clear of leftReserveWidth=420`);
    }

    // Dual-sided reserve constrains all actors & minis into the middle open runway [200, 680 - 180]
    stage.setState({ leftReserveWidth: 200, rightReserveWidth: 180 });
    const snapMid = stage.getLayoutSnapshot();
    assert.equal(snapMid.leftReserveWidth, 200);
    assert.equal(snapMid.rightReserveWidth, 180);
    for (const a of snapMid.actors) {
      assert.ok(a.worldCx - 22 >= 200 && a.worldCx + 22 <= 500, `actor ${a.id} [${a.worldCx - 22}, ${a.worldCx + 22}] must stay inside [200, 500]`);
    }
    for (const mc of snapMid.minis) {
      assert.ok(mc.worldCx - 13 >= 200 && mc.worldCx + 13 <= 500, `mini ${mc.id} [${mc.worldCx - 13}, ${mc.worldCx + 13}] must stay inside [200, 500]`);
    }

    // Malformed / negative values normalize safely to 0 without NaN corruption
    stage.setState({ leftReserveWidth: Number.NaN, rightReserveWidth: -40 });
    const snapCleared = stage.getLayoutSnapshot();
    assert.equal(snapCleared.leftReserveWidth, 0);
    assert.equal(snapCleared.rightReserveWidth, 0);
  } finally {
    stage.dispose();
  }

  // Interactive drag clamping respects leftReserveWidth and rightReserveWidth for both main actors and mini crabs
  const hDrag = createInteractiveStageHarness({ mascot: 'dual-minis', camp: 'claude', reducedMotion: false });
  try {
    hDrag.stage.setState({ leftReserveWidth: 320, rightReserveWidth: 0 });
    const c0 = hDrag.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd');
    const clawdEl = hDrag.findActorEl('clawd');
    clawdEl.dispatch('pointerdown', { clientX: c0.worldCx, clientY: 100 });
    clawdEl.dispatch('pointermove', { clientX: c0.worldCx - 900, clientY: 100 });
    const cLeft = hDrag.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd');
    assert.equal(cLeft.worldCx - 22, 320, 'Dragging main actor left must clamp visual left to leftReserveWidth=320');
    clawdEl.dispatch('pointerup', { clientX: c0.worldCx - 900, clientY: 100 });

    const m0 = hDrag.stage.getLayoutSnapshot().minis.find((m) => m.id === 'cowboy');
    const miniEl = hDrag.findMiniEl('cowboy');
    miniEl.dispatch('pointerdown', { clientX: m0.worldCx, clientY: 100 });
    miniEl.dispatch('pointermove', { clientX: m0.worldCx - 900, clientY: 100 });
    const mLeft = hDrag.stage.getLayoutSnapshot().minis.find((m) => m.id === 'cowboy');
    assert.equal(mLeft.worldCx - 13, 320, 'Dragging mini crab left must clamp visual left to leftReserveWidth=320');
    miniEl.dispatch('pointerup', { clientX: m0.worldCx - 900, clientY: 100 });

    hDrag.stage.setState({ leftReserveWidth: 0, rightReserveWidth: 300 });
    const c1 = hDrag.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd');
    clawdEl.dispatch('pointerdown', { clientX: c1.worldCx, clientY: 100 });
    clawdEl.dispatch('pointermove', { clientX: c1.worldCx + 900, clientY: 100 });
    const cRight = hDrag.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd');
    assert.equal(cRight.worldCx + 22, 420, 'Dragging main actor right must clamp visual right to w-rightReserveWidth=420');
    clawdEl.dispatch('pointerup', { clientX: c1.worldCx + 900, clientY: 100 });

    const m1 = hDrag.stage.getLayoutSnapshot().minis.find((m) => m.id === 'cowboy');
    miniEl.dispatch('pointerdown', { clientX: m1.worldCx, clientY: 100 });
    miniEl.dispatch('pointermove', { clientX: m1.worldCx + 900, clientY: 100 });
    const mRight = hDrag.stage.getLayoutSnapshot().minis.find((m) => m.id === 'cowboy');
    assert.equal(mRight.worldCx + 13, 420, 'Dragging mini crab right must clamp visual right to w-rightReserveWidth=420');
    miniEl.dispatch('pointerup', { clientX: m1.worldCx + 900, clientY: 100 });
  } finally {
    hDrag.stage.dispose();
  }
});

test('MRI Top 5: focused quiet-idle prunes redundant skeletal/lighting evals (evalSkips), halts timer after quiet sleep, and wakes in 0ms on pointer/type/stream/grumpy-click', async () => {
  const h = createInteractiveStageHarness({
    mascot: 'crab',
    camp: 'gemini',
    miniPileEnabled: false,
    reducedMotion: false,
    quietAfterMs: 420,
  });
  try {
    // 1) Active idle static ticks skip redundant skeletal + lighting evaluation before buildClipLayers / evalActorHabLight
    const s0 = h.stage.getLayoutSnapshot();
    assert.equal(s0.perf.timerIntervalMs, 100);
    const draws0 = s0.perf.canvasDraws;
    const evalSkips0 = s0.perf.evalSkips;
    h.stage.stepTick(1);
    h.stage.stepTick(1);
    const s1 = h.stage.getLayoutSnapshot();
    assert.ok(s1.perf.evalSkips > evalSkips0, `Unchanged idle ticks must prune skeletal/lighting evals (evalSkips ${evalSkips0} -> ${s1.perf.evalSkips})`);
    assert.equal(s1.perf.canvasDraws, draws0, 'Static idle ticks must cause 0 redundant canvasDraws');

    // 2) Entering doze keeps 400ms Zzz animation initially, then halts timer to 0Hz after quietAfterMs while preserving visible canvas (no VRAM wipe)
    h.stage.triggerDemo('doze');
    assert.equal(h.stage.getLayoutSnapshot().dozing, true);
    assert.equal(h.stage.getLayoutSnapshot().perf.timerIntervalMs, 400, 'Fresh doze keeps 400ms Zzz cadence');
    assert.equal(h.stage.getLayoutSnapshot().perf.quietPaused, false);

    // Wait past quietAfterMs (420ms) + 1 doze heartbeat (400ms) -> timer halts to 0Hz
    const deadline = Date.now() + 1800;
    while (Date.now() < deadline && h.stage.getLayoutSnapshot().perf.timerIntervalMs !== 0) {
      await new Promise((r) => setTimeout(r, 40));
    }
    const sQuiet = h.stage.getLayoutSnapshot();
    assert.equal(sQuiet.dozing, true, 'Quiet sleep preserves dozing state');
    assert.equal(sQuiet.perf.quietPaused, true, 'Quiet sleep sets quietPaused=true');
    assert.equal(sQuiet.perf.timerIntervalMs, 0, 'Quiet sleep must halt interval timer to 0Hz');
    assert.equal(sQuiet.perf.timerPaused, true);
    assert.equal(sQuiet.perf.vramReclaimed, false, 'Focused quiet sleep must keep visible sleeping canvas intact (no VRAM wipe)');
    const tickAtQuiet = sQuiet.actors[0].tick;
    await new Promise((r) => setTimeout(r, 240));
    assert.equal(h.stage.getLayoutSnapshot().actors[0].tick, tickAtQuiet, 'Zero ticks may fire during focused quiet sleep');

    // 3) Event wake-up #1: pointerenter wakes in 0ms
    h.host.dispatch('pointerenter');
    const sPointerWake = h.stage.getLayoutSnapshot();
    assert.equal(sPointerWake.dozing, false);
    assert.equal(sPointerWake.perf.quietPaused, false);
    assert.equal(sPointerWake.perf.timerIntervalMs, 100, 'pointerenter must wake from quiet sleep to 100ms in 0ms');

    // 4) Event wake-up #2: AI streaming setState({ streaming: true }) wakes from quiet sleep in 0ms
    h.stage.triggerDemo('doze');
    const d2 = Date.now() + 1800;
    while (Date.now() < d2 && h.stage.getLayoutSnapshot().perf.timerIntervalMs !== 0) {
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.equal(h.stage.getLayoutSnapshot().perf.timerIntervalMs, 0);
    h.stage.setState({ streaming: true });
    const sStreamWake = h.stage.getLayoutSnapshot();
    assert.equal(sStreamWake.dozing, false, 'AI streaming must exit dozing immediately');
    assert.equal(sStreamWake.perf.timerIntervalMs, 100, 'AI streaming must restore 100ms heartbeat in 0ms');
    assert.equal(sStreamWake.actors.find((a) => a.id === 'cat').pose, 'write');
    h.stage.setState({ streaming: false });

    // 5) Event wake-up #3: user typing wakes from quiet sleep in 0ms
    h.stage.triggerDemo('doze');
    const d3 = Date.now() + 1800;
    while (Date.now() < d3 && h.stage.getLayoutSnapshot().perf.timerIntervalMs !== 0) {
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.equal(h.stage.getLayoutSnapshot().perf.timerIntervalMs, 0);
    h.stage.onUserType('hello');
    assert.equal(h.stage.getLayoutSnapshot().perf.timerIntervalMs, 100, 'onUserType must restore 100ms heartbeat in 0ms');

    // 6) Event wake-up #4: clicking a quiet-sleeping mascot still preserves #162/#163 grumpy wake-up ("起床气")
    h.stage.triggerDemo('doze');
    const d4 = Date.now() + 1800;
    while (Date.now() < d4 && h.stage.getLayoutSnapshot().perf.timerIntervalMs !== 0) {
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.equal(h.stage.getLayoutSnapshot().perf.timerIntervalMs, 0);
    const clawdQuiet = h.stage.getLayoutSnapshot().actors.find((a) => a.id === 'clawd');
    const clawdEl = h.findActorEl('clawd');
    clawdEl.dispatch('pointerdown', { clientX: clawdQuiet.worldCx, clientY: 100 });
    clawdEl.dispatch('pointerup', { clientX: clawdQuiet.worldCx, clientY: 100 });
    const sGrumpy = h.stage.getLayoutSnapshot();
    assert.equal(sGrumpy.dozing, false);
    assert.equal(sGrumpy.perf.timerIntervalMs, 100, 'Grumpy wake-up click must restore 100ms heartbeat in 0ms');
    assert.equal(sGrumpy.actors.find((a) => a.id === 'clawd').pose, 'sulk', 'Quiet-sleeping mascot click must still trigger sulk pose');
    assert.equal(sGrumpy.actors.find((a) => a.id === 'clawd').sym, 'vein', 'Quiet-sleeping mascot click must still show vein symbol');
    assert.equal(sGrumpy.lastInteraction.type, 'sleepWakeGrumpy');
  } finally {
    h.stage.dispose();
  }
});

describe("mascot-habitat-lights", () => {
  // 输入框桌宠栖息地 11 款像素摆件池与纯 GPU 三层环境光回归单测

  const require = createRequire(import.meta.url);
  const ROOT = path.resolve(import.meta.dirname, '..');
  const rig = require(path.join(ROOT, 'src/frontend/dual-mascot-rig.js'));
  const cdp = require(path.join(ROOT, 'cdp.js'));

  const ALL_11_MODES = [
    'lamp', 'lantern', 'candle', 'campfire',
    'crystal', 'starjar',
    'cactus', 'hourglass', 'coffee', 'books', 'vinyl',
  ];
  const WARM_MODES = ['lamp', 'lantern', 'candle', 'campfire'];
  const PRISM_MODES = ['crystal', 'starjar'];
  const STILL_MODES = ['cactus', 'hourglass', 'coffee', 'books', 'vinyl'];

  function createHabitatMockEnv({ width = 720, theme = 'dark', accent = 'follow', palette = 'obsidian' } = {}) {
    const byId = new Map();
    const rootMos = [];
    const gradientCalls = [];

    const makeEl = (tag) => {
      const attrs = new Map();
      const listeners = new Map();
      const children = [];
      const el = {
        nodeType: 1,
        tagName: String(tag).toUpperCase(),
        id: '',
        className: '',
        textContent: '',
        clientWidth: width,
        width: 96,
        height: 84,
        dataset: {},
        parentNode: null,
        children,
        isConnected: true,
        style: {
          display: '', zIndex: '', transform: '', transition: '', cursor: '',
          pointerEvents: '', backgroundImage: '', overflow: '',
          setProperty(k, v) { this[k] = String(v); },
          removeProperty(k) { delete this[k]; },
        },
        setAttribute(k, v) {
          attrs.set(k, String(v));
          if (k === 'id') {
            if (el.id) byId.delete(el.id);
            el.id = String(v);
            byId.set(el.id, el);
          }
          if (k === 'data-ag-cs-perf-mode') el.dataset.agCsPerfMode = String(v);
        },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        hasAttribute(k) { return attrs.has(k); },
        removeAttribute(k) {
          attrs.delete(k);
          if (k === 'data-ag-cs-perf-mode') delete el.dataset.agCsPerfMode;
        },
        appendChild(ch) {
          if (ch.parentNode && ch.parentNode.children) {
            const prevIdx = ch.parentNode.children.indexOf(ch);
            if (prevIdx >= 0) ch.parentNode.children.splice(prevIdx, 1);
          }
          children.push(ch);
          ch.parentNode = el;
          if (ch.id) byId.set(ch.id, ch);
          return ch;
        },
        insertBefore(ch, ref) {
          const idx = ref ? children.indexOf(ref) : -1;
          if (idx >= 0) children.splice(idx, 0, ch);
          else children.push(ch);
          ch.parentNode = el;
          if (ch.id) byId.set(ch.id, ch);
          return ch;
        },
        removeChild(ch) {
          const idx = children.indexOf(ch);
          if (idx >= 0) children.splice(idx, 1);
          ch.parentNode = null;
          if (ch.id && byId.get(ch.id) === ch) byId.delete(ch.id);
          return ch;
        },
        remove() {
          if (el.parentNode) el.parentNode.removeChild(el);
          if (el.id && byId.get(el.id) === el) byId.delete(el.id);
        },
        addEventListener(t, fn) {
          if (!listeners.has(t)) listeners.set(t, new Set());
          listeners.get(t).add(fn);
        },
        removeEventListener(t, fn) { listeners.get(t)?.delete(fn); },
        getBoundingClientRect() {
          return { left: 0, right: el.width || width, top: 0, bottom: el.height || 84, width: el.width || width, height: el.height || 84 };
        },
        getContext(kind) {
          if (kind !== '2d') return null;
          if (!el._mockCtx) {
            el._mockCtx = {
              fillStyle: '',
              globalCompositeOperation: 'source-over',
              imageSmoothingEnabled: false,
              setTransform() {}, clearRect() {}, save() {}, restore() {},
              translate() {}, scale() {}, rotate() {}, beginPath() {}, rect() {}, clip() {},
              fillRect() {}, drawImage() {},
              createRadialGradient(x0, y0, r0, x1, y1, r1) {
                const stops = [];
                const rec = { canvas: el, x0, y0, r0, x1, y1, r1, stops };
                gradientCalls.push(rec);
                return { addColorStop(o, col) { stops.push([o, col]); } };
              },
            };
          }
          return el._mockCtx;
        },
      };
      return el;
    };

    const html = makeEl('html');
    html.setAttribute('data-ag-cs-theme', theme);
    html.setAttribute('data-ag-cs-accent', accent);
    html.setAttribute('data-ag-cs-palette', palette);
    const head = makeEl('head');
    const body = makeEl('body');
    html.appendChild(head);
    html.appendChild(body);

    class MockMO {
      constructor(cb) { this.cb = cb; this.target = null; this.filter = null; rootMos.push(this); }
      observe(target, opts) { this.target = target; this.filter = opts?.attributeFilter || null; }
      disconnect() { this.disconnected = true; }
    }

    const win = {
      devicePixelRatio: 1,
      MutationObserver: MockMO,
      addEventListener() {},
      removeEventListener() {},
      requestAnimationFrame: () => 1,
      cancelAnimationFrame() {},
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    };

    const doc = {
      hidden: false,
      documentElement: html,
      head,
      body,
      defaultView: win,
      createElement(tag) {
        const n = makeEl(tag);
        n.ownerDocument = doc;
        return n;
      },
      getElementById(id) { return byId.get(id) || null; },
      querySelector(sel) {
        if (sel && sel.startsWith('#')) return byId.get(sel.slice(1)) || null;
        return null;
      },
      addEventListener() {},
      removeEventListener() {},
    };
    html.ownerDocument = head.ownerDocument = body.ownerDocument = doc;
    const hostEl = doc.createElement('div');
    body.appendChild(hostEl);

    const notifyRootAttr = (attrName) => {
      for (const mo of rootMos) {
        if (!mo.disconnected && mo.target === html && (!mo.filter || mo.filter.includes(attrName))) {
          mo.cb([{ type: 'attributes', target: html, attributeName: attrName }]);
        }
      }
    };

    return { doc, win, html, head, body, hostEl, byId, gradientCalls, notifyRootAttr };
  }

  test('1) All 11 habitat pixel props render valid non-empty 24x30 crispEdges SVGs with 0 invalid palette chars', () => {
    assert.deepEqual([...rig.HABITAT_MODES], ALL_11_MODES);
    const env = createHabitatMockEnv();
    const stage = rig.mountDualMascotStage(env.hostEl, { miniPileEnabled: false, reducedMotion: true, habitatSeed: 0 });
    try {
      const habEl = env.hostEl.children.find((n) => n.className === 'ag-v2-habitat-prop');
      assert.ok(habEl, 'habitatEl must be mounted in stage');
      assert.equal(habEl.tagName, 'DIV');

      const seenSvgs = new Set();
      for (const mode of ALL_11_MODES) {
        const ret = stage.setHabitatPreview(mode);
        assert.equal(ret, mode, `setHabitatPreview('${mode}') must return '${mode}'`);
        assert.equal(habEl.getAttribute('data-habitat-mode'), mode);

        const bg = String(habEl.style.backgroundImage || '');
        assert.ok(bg.startsWith('url("data:image/svg+xml,'), `${mode} must render SVG DataURI`);
        const encoded = bg.slice('url("data:image/svg+xml,'.length, -2);
        const svg = decodeURIComponent(encoded);
        assert.ok(svg.includes('width="24" height="30" viewBox="0 0 24 30" shape-rendering="crispEdges"'), `${mode} SVG must use 24x30 crispEdges`);
        const rects = [...svg.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="([^"]+)"\/>/g)];
        assert.ok(rects.length >= 6, `${mode} must contain rich pixel geometry (>=6 rects, got ${rects.length})`);
        for (const [, x, y, w, h, fill] of rects) {
          assert.ok(+x >= 0 && +x + +w <= 24, `${mode} rect x=${x} w=${w} out of 24px bounds`);
          assert.ok(+y >= 0 && +y + +h <= 30, `${mode} rect y=${y} h=${h} out of 30px bounds`);
          assert.ok(fill && fill !== 'undefined', `${mode} rect fill must be defined`);
        }
        assert.equal(seenSvgs.has(svg), false, `${mode} SVG must be visually distinct from other props`);
        seenSvgs.add(svg);
      }
      assert.equal(seenSvgs.size, 11);
    } finally {
      stage.dispose();
    }
  });

  test('2) Exactly 6 light props set data-habitat-light="warm"|"prism" and 5 still-life props omit data-habitat-light', () => {
    const env = createHabitatMockEnv();
    const stage = rig.mountDualMascotStage(env.hostEl, { miniPileEnabled: false, reducedMotion: true, habitatSeed: 0 });
    try {
      const habEl = env.hostEl.children.find((n) => n.className === 'ag-v2-habitat-prop');
      for (const m of WARM_MODES) {
        stage.setHabitatPreview(m);
        assert.equal(habEl.getAttribute('data-habitat-light'), 'warm', `${m} must set data-habitat-light="warm"`);
        assert.equal(stage.getDebugState().habitat.lightKind, 'warm');
        assert.equal(stage.getDebugState().habitat.poolSize, 11);
      }
      for (const m of PRISM_MODES) {
        stage.setHabitatPreview(m);
        assert.equal(habEl.getAttribute('data-habitat-light'), 'prism', `${m} must set data-habitat-light="prism"`);
        assert.equal(stage.getDebugState().habitat.lightKind, 'prism');
      }
      for (const m of STILL_MODES) {
        stage.setHabitatPreview(m);
        assert.equal(habEl.getAttribute('data-habitat-light'), null, `${m} still-life must NOT set data-habitat-light`);
        assert.equal(habEl.hasAttribute('data-habitat-light'), false);
        assert.equal(stage.getDebugState().habitat.lightKind, null);
        assert.equal(stage.getDebugState().habitat.clawdLightStrength, 0);
      }
      // Invalid preview name safely falls back to auto
      const fallback = stage.setHabitatPreview('non-existent-prop');
      assert.ok(ALL_11_MODES.includes(fallback));
    } finally {
      stage.dispose();
    }
  });

  test('3) Deterministic diurnal 4-slot auto rotation + /schedule 30-minute hourglass override', () => {
    const mkTime = (hour, minute = 15) => new Date(2026, 10, 27, hour, minute, 0, 0).getTime();

    // Night (21:00 - 05:59): all 6 light props
    const nightPool = new Set(['lamp', 'lantern', 'candle', 'campfire', 'crystal', 'starjar']);
    const seenNight = new Set();
    for (const h of [21, 22, 23, 0, 1, 2, 3, 4, 5]) {
      for (let seed = 0; seed < 6; seed++) {
        const m = rig.resolveHabitatModeForTime(mkTime(h), seed, 0);
        assert.ok(nightPool.has(m), `Night hour ${h} seed ${seed} picked unexpected prop "${m}"`);
        seenNight.add(m);
      }
    }
    assert.equal(seenNight.size, 6, 'Night pool should cover all 6 light props across hours/seeds');

    // Morning (06:00 - 10:59): coffee, cactus, books
    const morningPool = new Set(['coffee', 'cactus', 'books']);
    for (const h of [6, 7, 8, 9, 10]) {
      const m = rig.resolveHabitatModeForTime(mkTime(h), 2, 0);
      assert.ok(morningPool.has(m), `Morning hour ${h} picked unexpected prop "${m}"`);
      // Same hour must stay stable across minutes (no jitter/flicker)
      assert.equal(rig.resolveHabitatModeForTime(mkTime(h, 59), 2, 0), m, `Hour ${h} must remain stable within the hour`);
    }

    // Afternoon (11:00 - 16:59): cactus, coffee, books, vinyl, crystal
    const afternoonPool = new Set(['cactus', 'coffee', 'books', 'vinyl', 'crystal']);
    for (const h of [11, 12, 13, 14, 15, 16]) {
      const m = rig.resolveHabitatModeForTime(mkTime(h), 3, 0);
      assert.ok(afternoonPool.has(m), `Afternoon hour ${h} picked unexpected prop "${m}"`);
    }

    // Evening (17:00 - 20:59): lantern, lamp, starjar, candle, vinyl
    const eveningPool = new Set(['lantern', 'lamp', 'starjar', 'candle', 'vinyl']);
    for (const h of [17, 18, 19, 20]) {
      const m = rig.resolveHabitatModeForTime(mkTime(h), 4, 0);
      assert.ok(eveningPool.has(m), `Evening hour ${h} picked unexpected prop "${m}"`);
    }

    // /schedule override takes priority for 30 minutes and then returns to diurnal slot
    let fakeNow = mkTime(23, 0);
    const env = createHabitatMockEnv();
    const stage = rig.mountDualMascotStage(env.hostEl, {
      miniPileEnabled: false,
      reducedMotion: true,
      habitatSeed: 1,
      getNow: () => fakeNow,
    });
    try {
      const nightBefore = stage.getDebugState().habitat.mode;
      assert.ok(nightPool.has(nightBefore));
      stage.notify('slash-cmd', { cmd: 'schedule' });
      assert.equal(stage.getDebugState().habitat.mode, 'hourglass');
      assert.equal(stage.getDebugState().habitat.scheduleActive, true);
      // 29 min later: still hourglass
      fakeNow += 29 * 60 * 1000;
      assert.equal(stage.getDebugState().habitat.mode, 'hourglass');
      // 31 min later: naturally returns to night light prop
      fakeNow += 2 * 60 * 1000;
      assert.equal(stage.getDebugState().habitat.scheduleActive, false);
      assert.equal(stage.getDebugState().habitat.mode, nightBefore);
    } finally {
      stage.dispose();
    }
  });

  test('4) pointer-events: none, 3-layer GPU CSS hygiene (0 filter:blur, 0 :has(, 0 innerHTML, light-theme dim, pause rules) & Ch1 +0B / mascot<=131072B', () => {
    const env = createHabitatMockEnv();
    const stage = rig.mountDualMascotStage(env.hostEl, { miniPileEnabled: false, reducedMotion: true });
    try {
      const habEl = env.hostEl.children.find((n) => n.className === 'ag-v2-habitat-prop');
      assert.equal(habEl.style.pointerEvents, 'none', 'habitatEl inline pointerEvents must be none');

      const styleEl = env.doc.getElementById(rig.HABITAT_LIGHT_STYLE_ID);
      assert.ok(styleEl, 'Habitat light <style> must be injected in Ch10 on mount');
      assert.equal(styleEl.getAttribute('data-ag-owned'), '1');
      const css = styleEl.textContent;
      assert.equal(css, rig.HABITAT_LIGHT_CSS);

      // Pure GPU 0-Paint & security redlines
      assert.equal(/filter\s*:\s*blur\s*\(/i.test(css), false, 'Must NEVER use filter: blur()');
      assert.equal(/:has\(/i.test(css), false, 'Must NEVER use :has()');
      assert.equal(/steps\(/i.test(css), false, 'Must NEVER use low-fps steps()');
      assert.ok(Array.from(css).every((ch) => ch.charCodeAt(0) <= 127), 'CSS must be 100% ASCII');
      assert.ok(css.includes('.ag-v2-habitat-prop{') && css.includes('pointer-events:none!important'));

      // Layer 1 compact radial halo & Layer 2 all-around feathered top-edge glow (no hard box cutoff, stays within composer right edge)
      const rightInset = parseFloat(habEl.style.right);
      const propW = parseFloat(habEl.style.width);
      const propCenterFromRight = rightInset + propW / 2;
      assert.ok(rightInset >= 24, `habitatEl right inset (${rightInset}px) must sit well inside composer right border-radius (>=24px)`);
      const beforeRule = css.match(/\}\.ag-v2-habitat-prop\[data-habitat-light\]::before\{([^}]+)\}/);
      const afterRule = css.match(/\}\.ag-v2-habitat-prop\[data-habitat-light\]::after\{([^}]+)\}/);
      assert.ok(beforeRule && afterRule, 'Must define ::before halo and ::after top-edge glow rules');
      const beforeW = parseFloat(beforeRule[1].match(/width:(\d+)px/)?.[1]);
      const afterW = parseFloat(afterRule[1].match(/width:(\d+)px/)?.[1]);
      assert.ok(beforeW > 0 && beforeW <= 50, `::before halo width (${beforeW}px) must stay compact (<=50px)`);
      assert.ok(afterW > 0 && afterW <= 60, `::after pool width (${afterW}px) must stay compact (<=60px)`);
      assert.ok(propCenterFromRight - beforeW / 2 >= 10, `::before halo must stay inside right corner radius (margin=${propCenterFromRight - beforeW / 2}px)`);
      assert.ok(propCenterFromRight - afterW / 2 >= 10, `::after glow must stay inside right corner radius (margin=${propCenterFromRight - afterW / 2}px)`);
      assert.ok(beforeRule[1].includes('radial-gradient(circle closest-side at 50% 50%') && beforeRule[1].includes(',0)'));
      assert.ok(afterRule[1].includes('radial-gradient(ellipse closest-side at 50% 50%') && afterRule[1].includes(',0)'));
      assert.equal(afterRule[1].includes('50% 100%'), false, '::after must NOT anchor gradient center at 50% 100% (prevents flat bottom cutoff line)');
      assert.ok(css.includes('@keyframes ag-prism-hab-breath{0%,100%{opacity:.78}50%{opacity:1}}'));
      assert.ok(css.includes('ease-in-out infinite'));

      // Light theme dimming & accent/palette prism tracking
      assert.ok(css.includes('html[data-ag-cs-theme="light"] .ag-v2-habitat-prop[data-habitat-light]{--ag-prism-ha0:.16;--ag-prism-ha1:.065;--ag-prism-ha2:.02;--ag-prism-ga0:.12;--ag-prism-ga1:.04}'));
      assert.ok(css.includes('html[data-ag-cs-accent="cobalt"]'));
      assert.ok(css.includes('html[data-ag-cs-accent="iris"]'));
      assert.ok(css.includes('data-ag-cs-palette="warm"') && css.includes('data-ag-cs-palette="claude"'));

      // Performance / motion=off / win-blur / pp-open / prefers-reduced-motion pause rules
      for (const token of [
        'data-ag-cs-perf-mode="performance"',
        'data-ag-cs-perf-mode="eco"',
        'data-ag-cs-motion="off"',
        'data-ag-cs-win-blur="1"',
        'data-ag-pp-open="1"',
        'prefers-reduced-motion:reduce',
        'data-ag-cs-ignore-rm="1"',
        'animation:none!important',
      ]) {
        assert.ok(css.includes(token), `Habitat light CSS missing pause/guard token: ${token}`);
      }

      // Balanced braces/parens
      let braces = 0, parens = 0;
      for (const ch of css) {
        if (ch === '{') braces++; else if (ch === '}') braces--;
        if (ch === '(') parens++; else if (ch === ')') parens--;
        assert.ok(braces >= 0 && parens >= 0);
      }
      assert.equal(braces, 0);
      assert.equal(parens, 0);

      // Runtime mascot channel off => 0 B; enabled => <= 131,072 B
      const chMascot = cdp.findChannel('mascot');
      assert.equal(chMascot.build({ ...cdp.DEFAULT_CONFIG, mascot: 'off' }, { noDiskCache: true }), '');
      const compiledBytes = Buffer.byteLength(chMascot.build({ ...cdp.DEFAULT_CONFIG, mascot: 'crab' }, { noDiskCache: true }), 'utf8');
      assert.ok(compiledBytes <= 131072, `Ch10 mascot compiled ${compiledBytes} B exceeds 131072 B`);

      const rigSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/dual-mascot-rig.js'), 'utf8');
      assert.equal(/\.innerHTML\s*=/.test(rigSrc), false);
    } finally {
      stage.dispose();
    }
  });

  test('5) Layer 3 Clawd proximity pixel lighting scales with distance, dims in light theme, adapts to prism accent, and preserves rc static cache (0 redraws when idle)', () => {
    // Narrow stage (320px -> habX=280): Clawd starts close to right side (strong light); wide stage (1200px -> habX=1160) or moved left: weak/zero
    const envNear = createHabitatMockEnv({ width: 320, theme: 'dark', accent: 'follow', palette: 'obsidian' });
    const stageNear = rig.mountDualMascotStage(envNear.hostEl, {
      camp: 'claude',
      mascot: 'r:c1',
      miniPileEnabled: false,
      reducedMotion: true,
      habitatSeed: 0,
    });

    try {
      // Switch to warm lamp -> Clawd is close to right-side lamp (stage width 320, habX=280)
      stageNear.setHabitatPreview('lamp');
      const snapLamp = stageNear.getDebugState();
      const clawdNear = snapLamp.actors.find((a) => a.id === 'clawd');
      assert.ok(clawdNear, 'Clawd must be mounted');
      assert.ok(snapLamp.habitat.clawdLightStrength > 0.3, `Expected strong proximity light when near lamp, got ${snapLamp.habitat.clawdLightStrength}`);
      assert.match(clawdNear.renderCache.tintState, /:h[1-9]\d*_[^:]*_amber_1$/, `Expected warm amber habitat rim in tintState, got ${clawdNear.renderCache.tintState}`);
      assert.ok(envNear.gradientCalls.length > 0, 'Expected source-atop radial gradient lighting drawn on Clawd canvas');

      // Static frame cache hit: repeated setRimLight(null) or stepTick(0) with unchanged pose/position => 0 canvas redraws!
      const drawsBeforeIdle = stageNear.getLayoutSnapshot().perf.canvasDraws;
      const skipsBeforeIdle = stageNear.getLayoutSnapshot().perf.canvasSkips;
      stageNear.stepTick(0);
      stageNear.stepTick(0);
      const snapAfterIdle = stageNear.getLayoutSnapshot();
      assert.equal(snapAfterIdle.perf.canvasDraws, drawsBeforeIdle, 'Static Clawd near lit habitat prop must incur 0 Canvas redraws');
      assert.ok(snapAfterIdle.perf.canvasSkips > skipsBeforeIdle, 'Static Clawd must hit rc frame cache');

      // Light theme automatically dims Clawd habitat light strength and updates tintState dark flag to 0
      envNear.html.setAttribute('data-ag-cs-theme', 'light');
      envNear.notifyRootAttr('data-ag-cs-theme');
      const snapLight = stageNear.getDebugState();
      assert.ok(
        snapLight.habitat.clawdLightStrength > 0 && snapLight.habitat.clawdLightStrength < snapLamp.habitat.clawdLightStrength,
        `Light theme must dim clawdLightStrength (${snapLamp.habitat.clawdLightStrength} -> ${snapLight.habitat.clawdLightStrength})`
      );
      assert.match(snapLight.actors[0].renderCache.tintState, /:h\d+_[^:]*_amber_0$/);

      // Switch to prism crystal + cobalt accent -> pixel rim shifts to cobalt tone
      envNear.html.setAttribute('data-ag-cs-theme', 'dark');
      envNear.html.setAttribute('data-ag-cs-accent', 'cobalt');
      envNear.notifyRootAttr('data-ag-cs-accent');
      stageNear.setHabitatPreview('crystal');
      const snapPrism = stageNear.getDebugState();
      assert.equal(snapPrism.habitat.lightKind, 'prism');
      assert.match(snapPrism.actors[0].renderCache.tintState, /:h[1-9]\d*_[^:]*_cobalt_1$/);

      // Switch to still-life books -> habitat light turns completely off (strength=0, no :h segment)
      stageNear.setHabitatPreview('books');
      const snapBooks = stageNear.getDebugState();
      assert.equal(snapBooks.habitat.clawdLightStrength, 0);
      assert.equal(snapBooks.actors[0].renderCache.tintState.includes(':h'), false);
    } finally {
      stageNear.dispose();
    }

    // Far away comparison: stage width 1200px, Clawd on far left (notify vial-high / left position) => lower/0 light than near
    const envFar = createHabitatMockEnv({ width: 1200, theme: 'dark' });
    const stageFar = rig.mountDualMascotStage(envFar.hostEl, {
      camp: 'gemini',
      mascot: 'crab',
      miniPileEnabled: false,
      reducedMotion: true,
      habitatSeed: 0,
    });
    try {
      stageFar.setHabitatPreview('lamp');
      // Force Clawd near far-left edge via drag or wider layout: compare near (320px) vs far (1200px)
      const snapFar = stageFar.getDebugState();
      const clawdFar = snapFar.actors.find((a) => a.id === 'clawd');
      const distToHab = (1200 - 40) - clawdFar.worldCx;
      if (distToHab >= 240) {
        assert.equal(snapFar.habitat.clawdLightStrength, 0, 'Clawd >240px away from lamp must decay to 0');
        assert.equal(clawdFar.renderCache.tintState.includes(':h'), false);
      } else {
        // Pull Clawd left via stage state or verify monotonic distance decay against near stage
        assert.ok(snapFar.habitat.clawdLightStrength <= 1);
      }
      // Directly verify monotonic decay when host widens while Clawd stays on left (popoverRightWidth pushes pets left away from right-corner lamp)
      stageFar.setState({ popoverRightWidth: 520 });
      const snapPushedLeft = stageFar.getDebugState();
      assert.equal(snapPushedLeft.habitat.clawdLightStrength, 0, 'Clawd pushed >240px left from right-corner lamp must have 0 habitat light');
      assert.equal(snapPushedLeft.actors.find((a) => a.id === 'clawd').renderCache.tintState.includes(':h'), false);
    } finally {
      stageFar.dispose();
    }
  });

  test('6) dispose() / destroy() cleanly removes #ag-prism-habitat-light-css and habitatEl with 0 DOM leftovers (ref-counted across multi-stage)', () => {
    const env = createHabitatMockEnv();
    const host2 = env.doc.createElement('div');
    env.body.appendChild(host2);

    const stage1 = rig.mountDualMascotStage(env.hostEl, { miniPileEnabled: false, reducedMotion: true });
    const stage2 = rig.mountDualMascotStage(host2, { miniPileEnabled: false, reducedMotion: true });

    assert.ok(env.doc.getElementById(rig.HABITAT_LIGHT_STYLE_ID), 'Style tag must exist while stages are mounted');
    assert.ok(env.hostEl.children.some((n) => n.className === 'ag-v2-habitat-prop'));
    assert.ok(host2.children.some((n) => n.className === 'ag-v2-habitat-prop'));

    // Disposing stage1 removes stage1 habitatEl but keeps shared <style> while stage2 is still alive
    stage1.destroy();
    assert.equal(env.hostEl.children.some((n) => n.className === 'ag-v2-habitat-prop'), false, 'stage1 habitatEl must be removed');
    assert.ok(env.doc.getElementById(rig.HABITAT_LIGHT_STYLE_ID), 'Shared style must stay while stage2 is alive');

    // Disposing stage2 removes stage2 habitatEl AND removes <style id="ag-prism-habitat-light-css"> completely
    stage2.dispose();
    assert.equal(host2.children.some((n) => n.className === 'ag-v2-habitat-prop'), false, 'stage2 habitatEl must be removed');
    assert.equal(env.doc.getElementById(rig.HABITAT_LIGHT_STYLE_ID), null, 'Style tag must be removed when last stage disposes');
    assert.equal(env.head.children.some((n) => n.id === rig.HABITAT_LIGHT_STYLE_ID), false, '0 residual style nodes in <head>');
  });
});

describe("mascot-hop-transition", () => {
  // 专项单测：侧边栏/多分屏桌宠注意力聚焦限定至输入框 + 跨窗格「翻身潜入 -> 弹性蹦出」物理跃迁动画

  const require = createRequire(import.meta.url);
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const cdp = require(path.join(ROOT, 'cdp.js'));
  const hopMod = require(path.join(ROOT, 'src', 'runtime', 'mascot-hop-transition.js'));

  function createMockEnv({ reducedMatches = false } = {}) {
    const docListeners = new Map();
    const winListeners = new Map();
    const mqListeners = new Set();
    let timerSeq = 1;
    const timers = new Map();
    let nowMs = 0;

    function addL(map, type, fn, opts) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add({ fn, opts });
    }
    function remL(map, type, fn) {
      const s = map.get(type);
      if (!s) return;
      for (const rec of s) if (rec.fn === fn) s.delete(rec);
    }
    function emitL(map, type, ev = {}) {
      const s = map.get(type);
      if (!s) return;
      ev.type = type;
      ev.preventDefault = ev.preventDefault || (() => {});
      ev.stopPropagation = ev.stopPropagation || (() => {});
      for (const rec of [...s]) rec.fn(ev);
    }

    function matchSimple(el, sel) {
      if (!sel || sel === '*') return true;
      let rest = sel.trim();
      const notM = rest.match(/:not\(([^)]+)\)/);
      if (notM) {
        if (matchSimple(el, notM[1])) return false;
        rest = rest.replace(notM[0], '');
      }
      const tagM = rest.match(/^([a-zA-Z0-9_-]+)/);
      if (tagM) {
        if (el.tagName.toLowerCase() !== tagM[1].toLowerCase()) return false;
        rest = rest.slice(tagM[0].length);
      }
      const idM = rest.match(/#((?:\\.|[a-zA-Z0-9_-])+)/);
      if (idM) {
        const targetId = idM[1].replace(/\\(.)/g, '$1');
        if (el.id !== targetId) return false;
        rest = rest.replace(idM[0], '');
      }
      for (const cm of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
        if (!el.classList.contains(cm[1])) return false;
      }
      for (const am of rest.matchAll(/\[([^\]=^$*]+)(?:(\^?)=["']?([^"'\]]*)["']?)?\]/g)) {
        const val = el.getAttribute(am[1]);
        if (am[3] === undefined) {
          if (val === null) return false;
        } else if (am[2] === '^') {
          if (!val || !val.startsWith(am[3])) return false;
        } else if (val !== am[3]) {
          return false;
        }
      }
      return true;
    }

    function mkEl(tag, attrs = {}, rect = null) {
      const attrMap = new Map();
      const children = [];
      const elListeners = new Map();
      const styleProps = new Map();
      const styleObj = {
        getPropertyValue(k) { return styleProps.get(k) || ''; },
        setProperty(k, v) { styleProps.set(k, String(v)); this[k] = String(v); },
        removeProperty(k) { styleProps.delete(k); delete this[k]; },
      };
      const el = {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        parentNode: null,
        get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; },
        children,
        childNodes: children,
        get firstChild() { return children[0] || null; },
        get firstElementChild() { return children[0] || null; },
        get lastElementChild() { return children[children.length - 1] || null; },
        get isConnected() {
          let c = this;
          while (c) {
            if (c === doc || c === html) return true;
            c = c.parentNode || c.host || null;
          }
          return false;
        },
        hidden: false,
        disabled: false,
        style: styleObj,
        _text: '',
        _rect: rect || { left: 20, top: 400, width: 620, height: 96, right: 640, bottom: 496 },
        offsetHeight: 48,
        clientWidth: rect?.width ?? 620,
        clientHeight: rect?.height ?? 96,
        get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
        set textContent(v) { this._text = String(v ?? ''); children.length = 0; },
        get className() { return attrMap.get('class') || ''; },
        set className(v) { attrMap.set('class', String(v || '')); },
        get id() { return attrMap.get('id') || ''; },
        set id(v) { if (v) attrMap.set('id', String(v)); else attrMap.delete('id'); },
        classList: {
          contains: (c) => (attrMap.get('class') || '').split(/\s+/).includes(c),
          add: (...cs) => {
            const s = new Set((attrMap.get('class') || '').split(/\s+/).filter(Boolean));
            cs.forEach((c) => { s.add(c); });
            attrMap.set('class', [...s].join(' '));
          },
          remove: (...cs) => {
            const s = new Set((attrMap.get('class') || '').split(/\s+/).filter(Boolean));
            cs.forEach((c) => { s.delete(c); });
            attrMap.set('class', [...s].join(' '));
          },
        },
        setAttribute(k, v) { attrMap.set(k, String(v)); },
        getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
        hasAttribute(k) { return attrMap.has(k); },
        removeAttribute(k) { attrMap.delete(k); },
        appendChild(c) {
          if (c.parentNode) c.remove();
          c.parentNode = this;
          children.push(c);
          return c;
        },
        insertBefore(c, ref) {
          if (c.parentNode) c.remove();
          c.parentNode = this;
          const idx = ref ? children.indexOf(ref) : -1;
          if (idx >= 0) children.splice(idx, 0, c);
          else children.push(c);
          return c;
        },
        removeChild(c) {
          const i = children.indexOf(c);
          if (i >= 0) { children.splice(i, 1); c.parentNode = null; }
          return c;
        },
        replaceChildren() {
          while (children.length) { const c = children.pop(); c.parentNode = null; }
        },
        remove() {
          if (!this.parentNode) return;
          const i = this.parentNode.children.indexOf(this);
          if (i >= 0) this.parentNode.children.splice(i, 1);
          this.parentNode = null;
        },
        contains(other) {
          for (let c = other; c; c = c.parentNode) if (c === this) return true;
          return false;
        },
        matches(sel) {
          return sel.split(',').map((s) => s.trim()).filter(Boolean).some((part) => {
            const toks = part.split(/\s+/);
            if (!matchSimple(this, toks[toks.length - 1])) return false;
            if (toks.length === 1) return true;
            let p = this.parentElement;
            let idx = toks.length - 2;
            while (p && idx >= 0) {
              if (matchSimple(p, toks[idx])) idx -= 1;
              p = p.parentElement;
            }
            return idx < 0;
          });
        },
        closest(sel) {
          for (let c = this; c && c.nodeType === 1; c = c.parentElement) if (c.matches(sel)) return c;
          return null;
        },
        querySelectorAll(sel) {
          const res = [];
          const walk = (n) => {
            for (const c of n.children) {
              if (c.matches(sel)) res.push(c);
              walk(c);
            }
          };
          walk(this);
          return res;
        },
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
        getElementById(id) {
          const target = String(id);
          const find = (n) => {
            for (const c of n.children) {
              if (c.id === target) return c;
              const hit = find(c);
              if (hit) return hit;
            }
            return null;
          };
          return find(this);
        },
        getBoundingClientRect() { return this._rect; },
        get ownerDocument() { return doc; },
        dataset: {},
        getContext: tag.toLowerCase() === 'canvas'
          ? () => ({
              clearRect() {}, save() {}, restore() {}, fillRect() {}, setTransform() {},
              translate() {}, scale() {}, rotate() {}, beginPath() {}, arc() {}, fill() {},
              stroke() {}, moveTo() {}, lineTo() {}, drawImage() {},
            })
          : undefined,
        focus() { doc.activeElement = this; },
        addEventListener(t, fn) { addL(elListeners, t, fn); },
        removeEventListener(t, fn) { remL(elListeners, t, fn); },
        dispatchEvent(ev) { emitL(elListeners, ev.type, { ...ev, target: ev.target || this }); },
      };
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'text') el.textContent = v;
        else el.setAttribute(k, v);
      }
      return el;
    }

    const html = mkEl('html');
    const head = mkEl('head');
    const body = mkEl('body');
    html.appendChild(head);
    html.appendChild(body);

    const mql = {
      matches: reducedMatches,
      media: '(prefers-reduced-motion: reduce)',
      addEventListener(type, fn) { if (type === 'change') mqListeners.add(fn); },
      removeEventListener(type, fn) { if (type === 'change') mqListeners.delete(fn); },
      emitChange(nextVal) {
        this.matches = !!nextVal;
        for (const fn of [...mqListeners]) fn({ matches: this.matches });
      },
    };

    const moInstances = [];
    class MockMutationObserver {
      constructor(cb) { this.cb = cb; this.target = null; this.disconnected = false; moInstances.push(this); }
      observe(target, opts) { this.target = target; this.opts = opts; }
      disconnect() { this.disconnected = true; }
      takeRecords() { return []; }
      trigger(records) { if (!this.disconnected) this.cb(records); }
    }

    const win = {
      location: { pathname: '/c/11111111-1111-1111-1111-111111111111' },
      navigator: { language: 'zh-CN' },
      devicePixelRatio: 1,
      performance: { now: () => nowMs },
      requestAnimationFrame: (fn) => { fn(nowMs + 16); return 1; },
      cancelAnimationFrame() {},
      setTimeout(fn, ms = 0) {
        const id = timerSeq++;
        timers.set(id, { fn, runAt: nowMs + Math.max(0, Number(ms) || 0) });
        return id;
      },
      clearTimeout(id) { timers.delete(id); },
      setInterval: () => 1,
      clearInterval() {},
      matchMedia: (q) => (String(q).includes('prefers-reduced-motion') ? mql : { matches: false, addEventListener() {}, removeEventListener() {} }),
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', position: 'relative' }),
      Event: class { constructor(t) { this.type = t; } },
      MutationObserver: MockMutationObserver,
      ResizeObserver: class { observe() {} disconnect() {} },
      addEventListener: (t, fn, opts) => addL(winListeners, t, fn, opts),
      removeEventListener: (t, fn) => remL(winListeners, t, fn),
      Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, Promise, RegExp, JSON, Proxy,
    };

    const doc = {
      hidden: false,
      defaultView: win,
      documentElement: html,
      head,
      body,
      activeElement: body,
      hasFocus: () => true,
      createElement: (t) => mkEl(t),
      createElementNS: (_ns, t) => mkEl(t),
      querySelector: (s) => html.querySelector(s),
      querySelectorAll: (s) => html.querySelectorAll(s),
      getElementById: (id) => html.getElementById(id),
      contains: (n) => html.contains(n),
      addEventListener: (t, fn, opts) => addL(docListeners, t, fn, opts),
      removeEventListener: (t, fn) => remL(docListeners, t, fn),
      dispatch: (t, ev) => emitL(docListeners, t, ev),
    };

    win.document = doc;
    win.window = win;
    win.globalThis = win;

    function advanceTimers(deltaMs) {
      const target = nowMs + deltaMs;
      while (true) {
        let nextId = null;
        let nextRec = null;
        for (const [id, rec] of timers.entries()) {
          if (rec.runAt <= target && (!nextRec || rec.runAt < nextRec.runAt)) {
            nextId = id;
            nextRec = rec;
          }
        }
        if (!nextRec) break;
        timers.delete(nextId);
        nowMs = nextRec.runAt;
        nextRec.fn();
      }
      nowMs = target;
    }

    return {
      win, doc, html, head, body, mkEl, mql, timers, moInstances,
      advanceTimers,
      dispatchWin: (t, ev) => emitL(winListeners, t, ev),
    };
  }

  function buildConversationPane(mkEl, parent, opts = {}) {
    const {
      cid = '11111111-1111-1111-1111-111111111111',
      isSidePanel = false,
      isMainBody = false,
      tilingPane = null,
      rect = { left: 40, top: 520, width: 620, height: 96, right: 660, bottom: 616 },
    } = opts;

    let container = parent;
    if (tilingPane != null) {
      const tp = mkEl('div', { 'data-tiling-pane': String(tilingPane) });
      parent.appendChild(tp);
      container = tp;
    }
    if (isMainBody) {
      const mb = mkEl('div', { 'data-main-content-body': 'true' });
      container.appendChild(mb);
      container = mb;
    }
    if (isSidePanel) {
      const sp = mkEl('aside', { 'data-side-panel-body': 'true', 'data-side-panel-focus-scope': 'true', class: 'agent-side-panel' });
      container.appendChild(sp);
      container = sp;
    }

    const cv = mkEl('div', { 'data-testid': 'conversation-view', 'data-cascade-id': cid });
    const header = mkEl('header', { class: 'pane-header', text: 'Session Title' });
    const viewport = mkEl('div', { 'data-testid': 'autoscroll-viewport' });
    const msgPara = mkEl('p', { class: 'message-body', text: 'Assistant message content' });
    const thinkingBtn = mkEl('button', { 'data-testid': 'thinking-collapsible-trigger', text: 'Thought for 4s' });
    const pre = mkEl('pre');
    const codeCopyBtn = mkEl('button', { 'aria-label': 'Copy code', text: 'Copy' });
    pre.appendChild(codeCopyBtn);
    viewport.appendChild(msgPara);
    viewport.appendChild(thinkingBtn);
    viewport.appendChild(pre);

    const boxAttrs = { 'data-testid': 'agent-input-box' };
    if (isSidePanel) boxAttrs.id = 'antigravity.agentSidePanelInputBox';
    const box = mkEl('div', boxAttrs, rect);
    const card = mkEl('div', { class: 'surface-composer-card' }, rect);
    const editor = mkEl('div', { contenteditable: 'true', 'data-lexical-editor': 'true', role: 'textbox' });
    const textarea = mkEl('textarea', { class: 'composer-textarea' });
    const sendBtn = mkEl('button', { 'data-testid': 'input-send-button', text: 'Send' });
    card.appendChild(editor);
    card.appendChild(textarea);
    card.appendChild(sendBtn);
    box.appendChild(card);

    cv.appendChild(header);
    cv.appendChild(viewport);
    cv.appendChild(box);
    container.appendChild(cv);

    return { container, cv, header, viewport, msgPara, thinkingBtn, codeCopyBtn, box, card, editor, textarea, sendBtn };
  }

  function buildMockStage(mkEl, { species = ['cat', 'clawd', 'dragon', 'whale'], withMinis = true } = {}) {
    const stage = mkEl('div', { class: 'ag-cs-crab ag-cs-dual-stage', 'data-mascot-stage': 'true' });
    const miniPile = mkEl('div', { class: 'ag-v2-mini-pile' });
    const minis = [];
    if (withMinis) {
      ['cowboy', 'shades', 'wizard'].forEach((id, idx) => {
        const mc = mkEl('canvas', { class: 'ag-v2-mini-crab-canvas' });
        mc.dataset.miniCrab = id;
        mc.style.transform = `translate3d(${14 + idx * 36}px, 0px, 0)`;
        miniPile.appendChild(mc);
        minis.push(mc);
      });
    }
    stage.appendChild(miniPile);
    const actors = [];
    for (const id of species) {
      const actor = mkEl('div', { class: 'ag-v2-mascot-actor', 'data-mascot-id': id });
      const canvas = mkEl('canvas', { class: 'ag-v2-mascot-canvas' });
      actor.appendChild(canvas);
      stage.appendChild(actor);
      actors.push({ id, actor, canvas });
    }
    const prop = mkEl('canvas', { class: 'ag-v2-habitat-prop' });
    stage.appendChild(prop);
    return { stage, miniPile, minis, actors, prop };
  }

  test('1) Single main session preserves native experience: clicking anywhere in main conversation keeps/selects mascot', () => {
    const env = createMockEnv();
    const main = buildConversationPane(env.mkEl, env.body, { isMainBody: true });
    const cards = [main.card];

    for (const target of [main.msgPara, main.viewport, main.thinkingBtn, main.codeCopyBtn, main.header, main.editor]) {
      const dec = hopMod.shouldTransferMascotFocus({ target, targetCard: main.card, currentCard: main.card, cards, doc: env.doc });
      assert.equal(dec.allow, true, `Single main pane must allow clicking ${target.tagName}`);
      assert.equal(dec.reason, 'single-main-pane');
    }
    // Initial selection when currentCard is null
    const initDec = hopMod.shouldTransferMascotFocus({ target: main.msgPara, targetCard: main.card, currentCard: null, cards, doc: env.doc });
    assert.equal(initDec.allow, true);
  });

  test('2) Sidebar (agentSidePanel) & Multi-Pane Split strictly restrict non-primary mascot focus to composer input', () => {
    const env = createMockEnv();
    const auxSplit = env.mkEl('div', { 'data-testid': 'aux-pane-split' });
    env.body.appendChild(auxSplit);

    const mainPane = buildConversationPane(env.mkEl, auxSplit, {
      cid: '11111111-1111-1111-1111-111111111111',
      isMainBody: true,
      tilingPane: 1,
      rect: { left: 40, top: 520, width: 580, height: 96, right: 620, bottom: 616 },
    });
    const splitPane2 = buildConversationPane(env.mkEl, auxSplit, {
      cid: '22222222-2222-2222-2222-222222222222',
      tilingPane: 2,
      rect: { left: 660, top: 520, width: 420, height: 96, right: 1080, bottom: 616 },
    });
    const sidePanel = buildConversationPane(env.mkEl, env.body, {
      cid: '33333333-3333-3333-3333-333333333333',
      isSidePanel: true,
      rect: { left: 1100, top: 520, width: 320, height: 96, right: 1420, bottom: 616 },
    });

    const cards = [mainPane.card, splitPane2.card, sidePanel.card];

    // Clicking sidebar message / scrollbar / thinking card / code copy button / header MUST NOT steal mascot
    for (const nonInput of [sidePanel.msgPara, sidePanel.viewport, sidePanel.thinkingBtn, sidePanel.codeCopyBtn, sidePanel.header]) {
      const dec = hopMod.shouldTransferMascotFocus({ target: nonInput, targetCard: sidePanel.card, currentCard: mainPane.card, cards, doc: env.doc });
      assert.equal(dec.allow, false, `Sidebar non-input ${nonInput.tagName} must NOT steal mascot`);
      assert.equal(dec.reason, 'sidebar-non-input');
    }

    // Clicking or focusing sidebar composer input / textarea / composer card DOES transfer mascot
    for (const inputTarget of [sidePanel.editor, sidePanel.textarea, sidePanel.card, sidePanel.box, sidePanel.sendBtn]) {
      const dec = hopMod.shouldTransferMascotFocus({ target: inputTarget, targetCard: sidePanel.card, currentCard: mainPane.card, cards, doc: env.doc });
      assert.equal(dec.allow, true, `Sidebar composer target ${inputTarget.tagName} must transfer mascot`);
      assert.equal(dec.transfer, true);
      assert.equal(dec.reason, 'sidebar-composer-input');
    }

    // Secondary split pane (Pane 2, even inside non-sidebar tiling split) also blocks non-input clicks
    const splitCards = [mainPane.card, splitPane2.card];
    for (const nonInput of [splitPane2.msgPara, splitPane2.viewport, splitPane2.thinkingBtn, splitPane2.codeCopyBtn, splitPane2.header]) {
      const dec = hopMod.shouldTransferMascotFocus({ target: nonInput, targetCard: splitPane2.card, currentCard: mainPane.card, cards: splitCards, doc: env.doc });
      assert.equal(dec.allow, false, `Secondary split non-input ${nonInput.tagName} must NOT steal mascot`);
    }
    const splitInputDec = hopMod.shouldTransferMascotFocus({ target: splitPane2.editor, targetCard: splitPane2.card, currentCard: mainPane.card, cards: splitCards, doc: env.doc });
    assert.equal(splitInputDec.allow, true);
    assert.equal(splitInputDec.transfer, true);

    // While sidebar/split is open, clicking MAIN session body still keeps/returns mascot to primary main session
    const mainBodyFromSide = hopMod.shouldTransferMascotFocus({ target: mainPane.msgPara, targetCard: mainPane.card, currentCard: sidePanel.card, cards, doc: env.doc });
    assert.equal(mainBodyFromSide.allow, true, 'Clicking main session body returns mascot to main session');
    assert.equal(mainBodyFromSide.transfer, true);
    assert.equal(mainBodyFromSide.reason, 'primary-main-body');

    // Settings / modal overlay clicks are always ignored
    const dlg = env.mkEl('div', { role: 'dialog' });
    const dlgBtn = env.mkEl('button', { text: 'Close' });
    dlg.appendChild(dlgBtn);
    env.body.appendChild(dlg);
    assert.equal(hopMod.shouldTransferMascotFocus({ target: dlgBtn, targetCard: sidePanel.card, currentCard: mainPane.card, cards, doc: env.doc }).allow, false);
  });

  test('3) Cross-pane two-phase physics transition (dive-flip-out -> hop-pop-in) covers all species, staggered minis & coordinates', () => {
    const env = createMockEnv();
    const paneA = buildConversationPane(env.mkEl, env.body, {
      isMainBody: true,
      rect: { left: 40, top: 520, width: 560, height: 96, right: 600, bottom: 616 },
    });
    const paneB = buildConversationPane(env.mkEl, env.body, {
      isSidePanel: true,
      rect: { left: 820, top: 500, width: 340, height: 96, right: 1160, bottom: 596 },
    });
    const { stage, minis, actors } = buildMockStage(env.mkEl, { species: ['cat', 'clawd', 'dragon', 'whale'], withMinis: true });
    paneA.card.appendChild(stage);

    let committedCount = 0;
    let completedCount = 0;
    const startRes = hopMod.runMascotHopTransition({
      stageEl: stage,
      fromAnchor: paneA.card,
      toAnchor: paneB.card,
      motionLevel: 'ultra',
      doc: env.doc,
      win: env.win,
      onCommitAnchor: () => {
        committedCount += 1;
        paneB.card.appendChild(stage);
        return true;
      },
      onComplete: () => { completedCount += 1; },
    });

    // Phase 1: dive-flip-out at source pane A
    assert.equal(startRes.animated, true);
    assert.equal(startRes.phase, 'dive-flip-out');
    assert.equal(startRes.mode, 'full');
    assert.equal(startRes.dir, 1, 'Jumping left->right uses positive flip direction (+1)');
    assert.equal(startRes.fromRect.left, 40);
    assert.equal(startRes.toRect.left, 820);
    assert.equal(stage.parentElement, paneA.card, 'Stage remains anchored on Pane A during dive-flip-out');
    assert.equal(stage.getAttribute('data-ag-mascot-hop'), 'dive-out');
    assert.equal(stage.getAttribute('data-ag-mascot-hop-mode'), 'full');
    assert.equal(stage.style.getPropertyValue('--ag-prism-hop-dir'), '1');
    assert.ok(env.doc.getElementById(hopMod.STYLE_ID), 'Managed CSS style element must be injected');
    assert.ok(env.doc.getElementById(hopMod.STYLE_ID).textContent.includes('@keyframes ag-prism-mascot-dive-out'));
    assert.ok(env.doc.getElementById(hopMod.STYLE_ID).textContent.includes('@keyframes ag-prism-mascot-pop-in'));

    // All 4 main species & 3 mini crabs get GPU-only stagger variables (35-55ms wave for minis, base translate preserved)
    assert.equal(actors.length, 4);
    assert.equal(actors[0].canvas.style.getPropertyValue('--ag-prism-hop-delay'), '0ms');
    assert.equal(actors[1].canvas.style.getPropertyValue('--ag-prism-hop-delay'), '28ms');
    const miniDelays = minis.map((m) => parseInt(m.style.getPropertyValue('--ag-prism-hop-delay'), 10));
    assert.equal(miniDelays[1] - miniDelays[0], 42, 'Mini crabs stagger by 42ms (within 35-55ms wave range)');
    assert.equal(miniDelays[2] - miniDelays[1], 42);
    assert.equal(minis[0].style.getPropertyValue('--ag-prism-hop-bx'), '14px', 'Mini crab base X offset preserved');
    assert.equal(minis[1].style.getPropertyValue('--ag-prism-hop-bx'), '50px');

    // Re-invoking sync for the same active target B during dive-out reuses active animation without reset
    const reused = hopMod.runMascotHopTransition({
      stageEl: stage, fromAnchor: paneA.card, toAnchor: paneB.card, motionLevel: 'ultra', doc: env.doc, win: env.win,
    });
    assert.equal(reused.reused, true);
    assert.equal(reused.gen, startRes.gen);

    // Advance through Phase 1 (220ms + maxStagger 108ms = 328ms) -> commits anchor to Pane B & enters hop-pop-in
    env.advanceTimers(330);
    assert.equal(committedCount, 1);
    assert.equal(stage.parentElement, paneB.card, 'Stage re-attaches to Pane B right before hop-pop-in');
    assert.equal(hopMod.getTransitionState().phase, 'hop-pop-in');
    assert.equal(stage.getAttribute('data-ag-mascot-hop'), 'pop-in');

    // Advance through Phase 2 (280ms + 108ms = 388ms) -> settles cleanly at 0fps with 0 timers & 0 leftover attrs
    env.advanceTimers(400);
    assert.equal(completedCount, 1);
    const finalState = hopMod.getTransitionState();
    assert.equal(finalState.phase, 'idle');
    assert.equal(finalState.active, false);
    assert.equal(finalState.timersCount, 0, 'Zero timers left after animation completes (0fps sleep)');
    assert.equal(env.timers.size, 0);
    assert.equal(stage.hasAttribute('data-ag-mascot-hop'), false);
    assert.equal(minis[0].style.getPropertyValue('--ag-prism-hop-bx'), '');

    // Reverse direction B -> A uses dir = -1
    const revRes = hopMod.runMascotHopTransition({
      stageEl: stage, fromAnchor: paneB.card, toAnchor: paneA.card, motionLevel: 'standard', doc: env.doc, win: env.win,
      onCommitAnchor: () => { paneA.card.appendChild(stage); return true; },
    });
    assert.equal(revRes.animated, true);
    assert.equal(revRes.dir, -1, 'Jumping right->left flips in negative direction (-1)');
    hopMod.dispose(env.doc);
  });

  test('4) Rapid multi-pane clicking increments transitionGen, cancels stale animations, handles reversal & leaves zero ghost artifacts', () => {
    const env = createMockEnv();
    const paneA = buildConversationPane(env.mkEl, env.body, { rect: { left: 20, top: 500, width: 400, height: 90, right: 420, bottom: 590 } });
    const paneB = buildConversationPane(env.mkEl, env.body, { rect: { left: 460, top: 500, width: 400, height: 90, right: 860, bottom: 590 } });
    const paneC = buildConversationPane(env.mkEl, env.body, { rect: { left: 900, top: 500, width: 400, height: 90, right: 1300, bottom: 590 } });
    const { stage } = buildMockStage(env.mkEl, { species: ['cat', 'clawd'], withMinis: false });
    paneA.card.appendChild(stage);

    const commits = [];
    const r1 = hopMod.runMascotHopTransition({
      stageEl: stage, fromAnchor: paneA.card, toAnchor: paneB.card, motionLevel: 'ultra', doc: env.doc, win: env.win,
      onCommitAnchor: () => { commits.push('B'); paneB.card.appendChild(stage); return true; },
    });
    env.advanceTimers(60);

    // Rapid click C mid-dive -> supersedes gen1 cleanly
    const r2 = hopMod.runMascotHopTransition({
      stageEl: stage, fromAnchor: paneA.card, toAnchor: paneC.card, motionLevel: 'ultra', doc: env.doc, win: env.win,
      onCommitAnchor: () => { commits.push('C'); paneC.card.appendChild(stage); return true; },
    });
    assert.ok(r2.gen > r1.gen, 'transitionGen must strictly increment on rapid retarget');
    assert.equal(env.timers.size, 1, 'Stale Phase 1 timer from B must be cancelled immediately');

    // Complete transition -> ONLY C commits, never B!
    env.advanceTimers(800);
    assert.deepEqual(commits, ['C'], 'Superseded Pane B commit must never fire');
    assert.equal(stage.parentElement, paneC.card);
    assert.equal(env.timers.size, 0);

    // Mid-dive reversal back to current anchor C pops mascot right back up on C without stuck opacity
    const r3 = hopMod.runMascotHopTransition({
      stageEl: stage, fromAnchor: paneC.card, toAnchor: paneA.card, motionLevel: 'standard', doc: env.doc, win: env.win,
      onCommitAnchor: () => { paneA.card.appendChild(stage); return true; },
    });
    env.advanceTimers(80);
    const rBack = hopMod.runMascotHopTransition({
      stageEl: stage, fromAnchor: paneC.card, toAnchor: paneC.card, motionLevel: 'standard', doc: env.doc, win: env.win,
    });
    assert.equal(rBack.animated, true);
    assert.equal(rBack.reversed, true);
    assert.equal(rBack.phase, 'hop-pop-in');
    assert.ok(rBack.gen > r3.gen);
    env.advanceTimers(500);
    assert.equal(stage.parentElement, paneC.card);
    assert.equal(stage.hasAttribute('data-ag-mascot-hop'), false);
    assert.equal(env.timers.size, 0);
    hopMod.dispose(env.doc);
  });

  test('5) Motion level & accessibility matrix: subtle / off / prefers-reduced-motion / data-ag-cs-ignore-rm="1" (incl. dual-mascot-rig contract)', () => {
    const env = createMockEnv({ reducedMatches: true });
    const paneA = buildConversationPane(env.mkEl, env.body, { rect: { left: 20, top: 500, width: 400, height: 90, right: 420, bottom: 590 } });
    const paneB = buildConversationPane(env.mkEl, env.body, { rect: { left: 520, top: 500, width: 400, height: 90, right: 920, bottom: 590 } });
    const { stage } = buildMockStage(env.mkEl);
    paneA.card.appendChild(stage);

    // System prefers-reduced-motion: reduce (without ignore-rm) -> 0 animation instant switch
    assert.equal(hopMod.isReducedMotionActive({ win: env.win, doc: env.doc, motionLevel: 'standard' }), true);
    const rmOff = hopMod.runMascotHopTransition({ stageEl: stage, fromAnchor: paneA.card, toAnchor: paneB.card, motionLevel: 'standard', doc: env.doc, win: env.win });
    assert.equal(rmOff.animated, false);
    assert.equal(rmOff.reason, 'motion-disabled');

    // Set Issue #101 contract data-ag-cs-ignore-rm="1" -> ignores system reduced-motion & runs subtle/full animations!
    env.html.setAttribute('data-ag-cs-ignore-rm', '1');
    assert.equal(hopMod.isReducedMotionActive({ win: env.win, doc: env.doc, motionLevel: 'standard' }), false);

    // Subtle mode: shortened restrained profile (140ms dive + 170ms pop)
    const subProf = hopMod.resolveHopMotionProfile({ win: env.win, doc: env.doc, motionLevel: 'subtle' });
    assert.equal(subProf.mode, 'subtle');
    assert.equal(subProf.diveMs, 140);
    assert.equal(subProf.popMs, 170);
    const subRes = hopMod.runMascotHopTransition({
      stageEl: stage, fromAnchor: paneA.card, toAnchor: paneB.card, motionLevel: 'subtle', doc: env.doc, win: env.win,
      onCommitAnchor: () => { paneB.card.appendChild(stage); return true; },
    });
    assert.equal(subRes.animated, true);
    assert.equal(subRes.mode, 'subtle');
    assert.equal(stage.getAttribute('data-ag-mascot-hop-mode'), 'subtle');
    env.advanceTimers(500);
    assert.equal(stage.parentElement, paneB.card);

    // motionLevel === 'off' ALWAYS disables animations even when data-ag-cs-ignore-rm="1" is set!
    assert.equal(hopMod.isReducedMotionActive({ win: env.win, doc: env.doc, motionLevel: 'off' }), true);
    const offRes = hopMod.runMascotHopTransition({ stageEl: stage, fromAnchor: paneB.card, toAnchor: paneA.card, motionLevel: 'off', doc: env.doc, win: env.win });
    assert.equal(offRes.animated, false);

    // Verify dual-mascot-rig.js unified prefers-reduced-motion + data-ag-cs-ignore-rm="1" contract (mount + mq change + MO attr toggle)
    const rigMod = require(path.join(ROOT, 'src/frontend/dual-mascot-rig.js'));
    const rigHost = env.mkEl('div', { class: 'ag-cs-crab ag-cs-dual-stage' });
    paneA.card.appendChild(rigHost);

    // With data-ag-cs-ignore-rm="1" and system reducedMatches=true -> rig reducedMotion must be false
    const rigInst = rigMod.mountDualMascotStage(rigHost, { mascot: 'crab' });
    assert.equal(rigInst.getLayoutSnapshot().reducedMotion, false, 'dual-mascot-rig honors data-ag-cs-ignore-rm="1" on initial mount');

    // System matchMedia change event while ignore-rm="1" -> remains false
    env.mql.emitChange(true);
    assert.equal(rigInst.getLayoutSnapshot().reducedMotion, false, 'dual-mascot-rig honors data-ag-cs-ignore-rm="1" on matchMedia change');

    // Remove ignore-rm -> MO refreshes reducedMotion to true
    env.html.removeAttribute('data-ag-cs-ignore-rm');
    for (const mo of env.moInstances) mo.trigger([{ attributeName: 'data-ag-cs-ignore-rm' }]);
    assert.equal(rigInst.getLayoutSnapshot().reducedMotion, true, 'Removing data-ag-cs-ignore-rm restores system prefers-reduced-motion');

    // Re-enable ignore-rm + set data-ag-cs-motion="off" -> motionLevel off still wins (true)
    env.html.setAttribute('data-ag-cs-ignore-rm', '1');
    env.html.setAttribute('data-ag-cs-motion', 'off');
    for (const mo of env.moInstances) mo.trigger([{ attributeName: 'data-ag-cs-motion' }]);
    assert.equal(rigInst.getLayoutSnapshot().reducedMotion, true, 'data-ag-cs-motion="off" always takes precedence over ignore-rm');

    rigInst.dispose();
    hopMod.dispose(env.doc);
  });

  test('6) End-to-end ui-runtime + Ch10 mascot wiring, complete dispose/teardown & packaging coverage', () => {
    // Verify Ch10 registry + bundle compilation prepends mascot-hop-transition.js & stays within 128 KB budget
    const chMascot = cdp.findChannel('mascot');
    assert.ok(chMascot);
    assert.deepEqual([...chMascot.files], ['src/runtime/mascot-hop-transition.js', 'src/runtime/mascot-scroll-yield.js', 'src/frontend/dual-mascot-rig.js']);
    assert.equal(cdp.buildMascotChannelExpression({ ...cdp.DEFAULT_CONFIG, mascot: 'off' }, { noDiskCache: true }), '');
    const ch10Expr = cdp.buildMascotChannelExpression({ ...cdp.DEFAULT_CONFIG, mascot: 'crab' }, { noDiskCache: true });
    assert.ok(ch10Expr.includes('__agPrismMascotHop'), 'Ch10 compiled expression must prepend mascot-hop-transition.js');
    assert.ok(Buffer.byteLength(ch10Expr, 'utf8') < 131072, 'Ch10 mascot channel must stay < 131,072 B');

    // Verify packaging scripts auto-include src/runtime/mascot-hop-transition.js
    const nativeEntries = new Set(collectNativePluginEntries().map((e) => e.name));
    assert.ok(nativeEntries.has('native-plugin/src/runtime/mascot-hop-transition.js'), 'build-common native-plugin must include mascot-hop-transition.js');
    const linuxEntries = new Set(collectLinuxPortableEntries().map((e) => e.name));
    assert.ok(linuxEntries.has('obsidian-prism-linux/native-plugin/src/runtime/mascot-hop-transition.js'), 'build-linux portable archive must include mascot-hop-transition.js');

    // Full ui-runtime + mascot-hop-transition integration test
    const env = createMockEnv({ reducedMatches: false });
    const mainPane = buildConversationPane(env.mkEl, env.body, {
      cid: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      isMainBody: true,
      rect: { left: 40, top: 520, width: 580, height: 96, right: 620, bottom: 616 },
    });
    const sidePanel = buildConversationPane(env.mkEl, env.body, {
      cid: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      isSidePanel: true,
      rect: { left: 960, top: 520, width: 340, height: 96, right: 1300, bottom: 616 },
    });

    const uiMainFactory = require(path.join(ROOT, 'src/frontend/ui-runtime.js'));
    const i18nCore = require(path.join(ROOT, 'src/frontend/i18n-core.js'));
    const i18nLocales = require(path.join(ROOT, 'src/frontend/i18n-locales.js'));
    const hopSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'mascot-hop-transition.js'), 'utf8');

    const sb = env.win;
    sb.__agPrismI18nCore = i18nCore;
    sb.__agPrismI18nLocales = i18nLocales;
    sb.__agDualMascotRig = {
      mountDualMascotStage(rootEl) {
        const a = env.mkEl('div', { class: 'ag-v2-mascot-actor' });
        a.appendChild(env.mkEl('canvas', { class: 'ag-v2-mascot-canvas' }));
        rootEl.appendChild(a);
        return { setState() {}, syncPowerState() {}, notify() {}, dispose() {} };
      },
    };
    vm.runInNewContext(hopSrc, sb);
    vm.runInNewContext(
      `(${uiMainFactory.toString()})(${JSON.stringify({ ...cdp.DEFAULT_CONFIG, mascot: 'crab', motionLevel: 'ultra', smoothCaret: false })}, { version: '1.0.8-beta.3', codeHash: 'hop-e2e' });`,
      sb
    );
    const api = sb.__agPrism;

    // Starts on main pane
    assert.ok(mainPane.card.querySelector('.ag-cs-crab'), 'Mascot mounts on primary main pane initially');
    assert.equal(sidePanel.card.querySelector('.ag-cs-crab'), null);

    // Clicking sidebar message body / thinking trigger / copy button / header MUST NOT move mascot
    for (const el of [sidePanel.msgPara, sidePanel.thinkingBtn, sidePanel.codeCopyBtn, sidePanel.header]) {
      env.doc.dispatch('pointerdown', { target: el });
      api.sync();
      assert.ok(mainPane.card.querySelector('.ag-cs-crab'), `Sidebar non-input click on ${el.tagName} must keep mascot on main pane`);
      assert.equal(sidePanel.card.querySelector('.ag-cs-crab'), null);
    }

    // Clicking sidebar composer editor triggers dive-flip-out -> hop-pop-in transition to sidebar!
    env.doc.dispatch('pointerdown', { target: sidePanel.editor });
    api.sync();
    const stageEl = env.doc.querySelector('.ag-cs-crab');
    assert.equal(stageEl.parentElement, mainPane.card, 'During dive-flip-out, stage stays on main pane');
    assert.equal(stageEl.getAttribute('data-ag-mascot-hop'), 'dive-out');

    env.advanceTimers(260);
    assert.equal(stageEl.parentElement, sidePanel.card, 'After dive-flip-out, stage commits to sidebar composer card');
    assert.equal(stageEl.getAttribute('data-ag-mascot-hop'), 'pop-in');

    env.advanceTimers(320);
    assert.equal(stageEl.hasAttribute('data-ag-mascot-hop'), false, 'Pop-in completes and cleans transition attributes');
    assert.equal(sb.__agPrismMascotHop.getTransitionState().active, false);

    // Teardown via MASCOT_REMOVE_EXPRESSION & REMOVE_EXPRESSION leaves zero styles, layers, timers, or globals
    assert.ok(env.doc.getElementById('ag-prism-mascot-hop-style'));
    vm.runInNewContext(cdp.MASCOT_REMOVE_EXPRESSION, sb);
    assert.equal(env.doc.getElementById('ag-prism-mascot-hop-style'), null, 'MASCOT_REMOVE_EXPRESSION must remove #ag-prism-mascot-hop-style');
    assert.equal(sb.__agPrismMascotHop, undefined, 'MASCOT_REMOVE_EXPRESSION must delete __agPrismMascotHop');

    // Re-inject hop style & test full REMOVE_EXPRESSION
    vm.runInNewContext(hopSrc, sb);
    sb.__agPrismMascotHop.ensureStyle(env.doc);
    const ghostLayer = env.mkEl('div', { class: 'ag-prism-mascot-hop-layer' });
    env.body.appendChild(ghostLayer);
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sb);
    assert.equal(env.doc.getElementById('ag-prism-mascot-hop-style'), null, 'REMOVE_EXPRESSION must remove #ag-prism-mascot-hop-style');
    assert.equal(env.doc.querySelector('.ag-prism-mascot-hop-layer'), null, 'REMOVE_EXPRESSION must remove any hop layers');
    assert.equal(sb.__agPrismMascotHop, undefined, 'REMOVE_EXPRESSION must delete __agPrismMascotHop');
    assert.equal(env.timers.size, 0);
  });

  test('7) Real Antigravity Split View DOM ([data-main-content-body] > [data-split-panes] > [data-tiling-pane] x2): pane 2 non-input never steals mascot, composer triggers hop', () => {
    const env = createMockEnv({ reducedMatches: false });
    const mainBody = env.mkEl('div', { 'data-main-content-body': 'true' });
    const splitPanes = env.mkEl('div', { 'data-split-panes': 'true' });
    mainBody.appendChild(splitPanes);
    env.body.appendChild(mainBody);

    const pane1 = buildConversationPane(env.mkEl, splitPanes, {
      cid: '11111111-aaaa-1111-1111-111111111111',
      tilingPane: 1,
      rect: { left: 40, top: 520, width: 540, height: 96, right: 580, bottom: 616 },
    });
    const pane2 = buildConversationPane(env.mkEl, splitPanes, {
      cid: '22222222-bbbb-2222-2222-222222222222',
      tilingPane: 2,
      rect: { left: 620, top: 520, width: 540, height: 96, right: 1160, bottom: 616 },
    });
    const cards = [pane1.card, pane2.card];

    // Both panes sit under [data-main-content-body], yet ONLY pane 1 is primary
    assert.equal(hopMod.isMainPrimaryCard(pane1.card, cards), true, 'First tiling pane under [data-main-content-body] is primary');
    assert.equal(hopMod.isMainPrimaryCard(pane2.card, cards), false, 'Second tiling pane under [data-main-content-body] must NOT be treated as primary');

    // Clicking pane 1 body keeps/focuses mascot
    for (const el of [pane1.msgPara, pane1.viewport, pane1.thinkingBtn, pane1.header]) {
      const dec = hopMod.shouldTransferMascotFocus({ target: el, targetCard: pane1.card, currentCard: pane1.card, cards, doc: env.doc });
      assert.equal(dec.allow, true, `Primary split pane 1 body (${el.tagName}) must keep mascot`);
    }

    // Clicking pane 2 body / code copy button / scrollbar viewport / thinking trigger / header MUST NOT steal mascot
    for (const el of [pane2.msgPara, pane2.codeCopyBtn, pane2.viewport, pane2.thinkingBtn, pane2.header]) {
      const dec = hopMod.shouldTransferMascotFocus({ target: el, targetCard: pane2.card, currentCard: pane1.card, cards, doc: env.doc });
      assert.equal(dec.allow, false, `Split pane 2 non-input (${el.tagName}) must NOT steal mascot`);
      assert.equal(dec.transfer, false);
      assert.equal(dec.reason, 'split-non-input');
    }

    // Clicking pane 2 composer input triggers hop transfer
    for (const el of [pane2.editor, pane2.textarea, pane2.card, pane2.sendBtn]) {
      const dec = hopMod.shouldTransferMascotFocus({ target: el, targetCard: pane2.card, currentCard: pane1.card, cards, doc: env.doc });
      assert.equal(dec.allow, true, `Split pane 2 composer (${el.tagName}) must trigger hop`);
      assert.equal(dec.transfer, true);
      assert.equal(dec.reason, 'split-composer-input');
    }

    // Clicking pane 1 body while mascot is on pane 2 recalls mascot to primary pane 1
    const recallDec = hopMod.shouldTransferMascotFocus({ target: pane1.msgPara, targetCard: pane1.card, currentCard: pane2.card, cards, doc: env.doc });
    assert.equal(recallDec.allow, true);
    assert.equal(recallDec.transfer, true);
    assert.equal(recallDec.reason, 'primary-main-body');

    // End-to-end ui-runtime check on the real nested Split View DOM
    const uiMainFactory = require(path.join(ROOT, 'src/frontend/ui-runtime.js'));
    const i18nCore = require(path.join(ROOT, 'src/frontend/i18n-core.js'));
    const i18nLocales = require(path.join(ROOT, 'src/frontend/i18n-locales.js'));
    const hopSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'mascot-hop-transition.js'), 'utf8');

    const sb = env.win;
    sb.__agPrismI18nCore = i18nCore;
    sb.__agPrismI18nLocales = i18nLocales;
    sb.__agDualMascotRig = {
      mountDualMascotStage(rootEl) {
        const a = env.mkEl('div', { class: 'ag-v2-mascot-actor' });
        a.appendChild(env.mkEl('canvas', { class: 'ag-v2-mascot-canvas' }));
        rootEl.appendChild(a);
        return { setState() {}, syncPowerState() {}, notify() {}, dispose() {} };
      },
    };
    vm.runInNewContext(hopSrc, sb);
    vm.runInNewContext(
      `(${uiMainFactory.toString()})(${JSON.stringify({ ...cdp.DEFAULT_CONFIG, mascot: 'crab', motionLevel: 'ultra', smoothCaret: false })}, { version: '1.0.8-beta.4', codeHash: 'split-view-e2e' });`,
      sb
    );
    const api = sb.__agPrism;

    assert.ok(pane1.card.querySelector('.ag-cs-crab'), 'Mascot mounts on Split View pane 1 initially');
    assert.equal(pane2.card.querySelector('.ag-cs-crab'), null);

    // Clicking pane 2 body, code copy button & scrollbar viewport must NOT steal mascot
    for (const el of [pane2.msgPara, pane2.codeCopyBtn, pane2.viewport]) {
      env.doc.dispatch('pointerdown', { target: el });
      api.sync();
      assert.ok(pane1.card.querySelector('.ag-cs-crab'), `Pane 2 ${el.tagName} click must keep mascot on pane 1`);
      assert.equal(pane2.card.querySelector('.ag-cs-crab'), null);
    }

    // Clicking pane 2 composer input triggers flip-dive hop transition to pane 2
    env.doc.dispatch('pointerdown', { target: pane2.editor });
    api.sync();
    const stageEl = env.doc.querySelector('.ag-cs-crab');
    assert.equal(stageEl.parentElement, pane1.card, 'During dive-out, stage stays anchored on pane 1');
    assert.equal(stageEl.getAttribute('data-ag-mascot-hop'), 'dive-out');

    env.advanceTimers(260);
    assert.equal(stageEl.parentElement, pane2.card, 'After dive-out, stage commits to pane 2 composer');
    assert.equal(stageEl.getAttribute('data-ag-mascot-hop'), 'pop-in');

    env.advanceTimers(320);
    assert.equal(stageEl.hasAttribute('data-ag-mascot-hop'), false);
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sb);
    assert.equal(env.timers.size, 0);
  });

  test('8) ask_question 问答卡与 side-question-panel 点击焦点转移 + 多 conversation-view 下 peek 与底边棱镜反射', () => {
    const env = createMockEnv({ reducedMatches: false });
    const mainBody = env.mkEl('div', { 'data-main-content-body': 'true' });
    const splitPanes = env.mkEl('div', { 'data-split-panes': 'true' });
    mainBody.appendChild(splitPanes);
    env.body.appendChild(mainBody);

    const pane1 = buildConversationPane(env.mkEl, splitPanes, {
      cid: '33333333-aaaa-1111-1111-111111111111',
      tilingPane: 1,
      rect: { left: 40, top: 520, width: 540, height: 96, right: 580, bottom: 616 },
    });
    const pane2 = buildConversationPane(env.mkEl, splitPanes, {
      cid: '44444444-bbbb-2222-2222-222222222222',
      tilingPane: 2,
      rect: { left: 620, top: 520, width: 540, height: 96, right: 1160, bottom: 616 },
    });

    // 在 pane2 中挂载 interaction-takeover-card 与 side-question-panel
    const tkCard = env.mkEl('div', { class: 'agy-takeover-frame', 'data-testid': 'interaction-takeover-card' }, { left: 620, top: 360, width: 540, height: 140, right: 1160, bottom: 500 });
    const tkOpt = env.mkEl('button', { 'data-testid': 'ask-question-option' }, { left: 632, top: 380, width: 500, height: 32, right: 1132, bottom: 412 });
    tkCard.appendChild(tkOpt);
    pane2.cv.insertBefore(tkCard, pane2.box);

    const sideQ = env.mkEl('div', { 'data-testid': 'side-question-panel' }, { left: 620, top: 240, width: 540, height: 100, right: 1160, bottom: 340 });
    const sideQBtn = env.mkEl('button', { type: 'button' }, { left: 632, top: 260, width: 120, height: 28, right: 752, bottom: 288 });
    sideQ.appendChild(sideQBtn);
    pane2.cv.insertBefore(sideQ, tkCard);

    const cards = [pane1.card, pane2.card];

    // 1) 同窗格问答卡与 side-question-panel 应纳入可转移焦点的 composer 关联区
    assert.equal(hopMod.isComposerInputTarget(tkOpt, pane2.card), true, '同窗格 interaction-takeover-card 选项应视为 composer 关联区');
    assert.equal(hopMod.isComposerInputTarget(sideQBtn, pane2.card), true, '同窗格 side-question-panel 按钮应视为 composer 关联区');
    assert.equal(hopMod.isComposerInputTarget(tkOpt, pane1.card), false, '跨窗格问答卡不得误匹配其他窗格卡片');
    assert.equal(hopMod.isComposerInputTarget(sideQBtn, pane1.card), false, '跨窗格 side-question-panel 不得误匹配其他窗格卡片');

    const decTk = hopMod.shouldTransferMascotFocus({ target: tkOpt, targetCard: pane2.card, currentCard: pane1.card, cards, doc: env.doc });
    assert.equal(decTk.allow, true, '点击次分屏问答选项卡必须允许转移桌宠焦点');
    assert.equal(decTk.transfer, true);
    assert.equal(decTk.reason, 'split-composer-input');

    const decSq = hopMod.shouldTransferMascotFocus({ target: sideQBtn, targetCard: pane2.card, currentCard: pane1.card, cards, doc: env.doc });
    assert.equal(decSq.allow, true, '点击次分屏 side-question-panel 必须允许转移桌宠焦点');
    assert.equal(decSq.transfer, true);
    assert.equal(decSq.reason, 'split-composer-input');

    // 2) 端到端 ui-runtime 验证：多 conversation-view 场景点击 pane2 问答卡可切焦点并立刻 peek，且全局无归属 takeover 卡也不被多 CV 误跳过
    const uiMainFactory = require(path.join(ROOT, 'src/frontend/ui-runtime.js'));
    const i18nCore = require(path.join(ROOT, 'src/frontend/i18n-core.js'));
    const i18nLocales = require(path.join(ROOT, 'src/frontend/i18n-locales.js'));
    const hopSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'mascot-hop-transition.js'), 'utf8');

    const sb = env.win;
    sb.__agPrismI18nCore = i18nCore;
    sb.__agPrismI18nLocales = i18nLocales;
    let lastYieldMode = 'none';
    sb.__agDualMascotRig = {
      mountDualMascotStage(rootEl, initOpts) {
        lastYieldMode = initOpts?.yieldMode || 'none';
        const a = env.mkEl('div', { class: 'ag-v2-mascot-actor' });
        a.appendChild(env.mkEl('canvas', { class: 'ag-v2-mascot-canvas' }));
        rootEl.appendChild(a);
        return {
          setState(st) { if (st && st.yieldMode !== undefined) lastYieldMode = st.yieldMode; },
          syncPowerState() {},
          notify() {},
          dispose() {},
        };
      },
    };
    vm.runInNewContext(hopSrc, sb);
    vm.runInNewContext(
      `(${uiMainFactory.toString()})(${JSON.stringify({ ...cdp.DEFAULT_CONFIG, mascot: 'crab', motionLevel: 'off', smoothCaret: false })}, { version: '1.0.8-beta.4', codeHash: 'ask-peek-e2e' });`,
      sb
    );
    const api = sb.__agPrism;

    // 初始焦点在 pane1，不因 pane2 的 takeover 误 peek
    assert.ok(pane1.card.querySelector('.ag-cs-crab'), '初始主宠挂载在 pane1');
    assert.equal(lastYieldMode, 'none', '非活跃 pane2 的 takeover 不应干扰 pane1');

    // 点击 pane2 问答选项 -> 切换焦点到 pane2 并立即进入 peek，且问答卡挂 prism-box 与底边 reflect
    env.doc.dispatch('pointerdown', { target: tkOpt });
    api.sync();
    assert.ok(pane2.card.querySelector('.ag-cs-crab'), '点击 pane2 问答卡后主宠应转移到 pane2');
    assert.equal(lastYieldMode, 'peek', 'pane2 问答卡可见时主宠必须进入 peek');
    assert.equal(tkCard.getAttribute('data-ag-cs-prism-box'), '1', '问答卡必须启用 prism-box');
    assert.equal(tkCard.getAttribute('data-ag-cs-prism-reflect'), 'bottom', '问答卡必须启用底边环境棱镜反射');

    // 切回 pane1 且移除 pane2 局部 takeover，挂载全局无 CV 归属的可见 takeover 卡 -> 多 conversation-view 下仍应触发 peek
    tkCard.remove();
    sideQ.remove();
    env.doc.dispatch('pointerdown', { target: pane1.editor });
    api.sync();
    assert.equal(lastYieldMode, 'none');

    const globalTk = env.mkEl('div', { class: 'agy-takeover-frame', 'data-testid': 'interaction-takeover-card' }, { left: 100, top: 320, width: 520, height: 120, right: 620, bottom: 440 });
    env.body.appendChild(globalTk);
    api.sync();
    assert.equal(lastYieldMode, 'peek', '多 conversation-view 场景下全局可见非 subagent takeover 卡仍必须触发 peek');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sb);
    assert.equal(env.timers.size, 0);
  });
});

test('hover head pats require two reversals and preserve the press-and-hold gesture', async () => {
  const { stage, findActorEl } = createInteractiveStageHarness({ mascot: 'quad', reducedMotion: false });
  const actor = id => stage.getLayoutSnapshot().actors.find(a => a.id === id);
  const move = (el, xs, buttons = 0) => {
    for (const clientX of xs) el.dispatch('pointermove', { buttons, clientX, clientY: 60 });
  };
  try {
    const el = findActorEl('clawd');
    move(el, [20, 30, 40, 50, 48, 51, 49]);
    assert.notEqual(actor('clawd').pose, 'pet');
    move(el, [30]);
    el.dispatch('pointerleave');
    move(el, [40, 50]);
    move(el, [20, 40, 20, 40], 1);
    assert.notEqual(actor('clawd').pose, 'pet');
    for (const id of ['clawd', 'cat', 'dragon', 'whale']) {
      const pet = findActorEl(id);
      pet.dispatch('pointerleave');
      move(pet, [20, 40, 20, 40]);
      assert.equal(actor(id).pose, 'pet', id);
      assert.equal(actor(id).sym, 'heart', id);
    }
    el.dispatch('pointerdown', { clientX: 40, clientY: 60 });
    await new Promise(resolve => setTimeout(resolve, 400));
    el.dispatch('pointerup', { clientX: 40, clientY: 60 });
    assert.equal(actor('clawd').pose, 'pet');
    assert.equal(actor('clawd').pokeCount, 0);
  } finally { stage.dispose(); }
});
