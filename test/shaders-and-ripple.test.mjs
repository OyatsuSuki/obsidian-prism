import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

describe("ripple-core", () => {
  const require = createRequire(import.meta.url);
  const rippleCore = require('../src/frontend/ripple-core.js');
  const __dirname = path.dirname(fileURLToPath(import.meta.url));

  test('hash and fractalNoise are deterministic and bounded in [0, 1)', () => {
    for (let i = -20; i < 40; i++) {
      const h1 = rippleCore.hash(i, i * 3 + 7);
      const h2 = rippleCore.hash(i, i * 3 + 7);
      assert.equal(h1, h2);
      assert.ok(h1 >= 0 && h1 < 1);
      const n = rippleCore.fractalNoise(i * 0.13, i * 0.27);
      assert.ok(n >= 0 && n <= 1);
    }
  });

  test('glyphIndex stays within GLYPHS atlas bounds', () => {
    for (let t = 0; t < 10; t++) {
      for (let c = 0; c < 15; c++) {
        const idx = rippleCore.glyphIndex(c, t, t);
        assert.ok(Number.isInteger(idx));
        assert.ok(idx >= 0 && idx < rippleCore.GLYPHS.length);
      }
    }
  });

  test('createWaveField propagates disturbance and damps back to rest', () => {
    const wf = rippleCore.createWaveField(20, 15, () => 0.5);
    assert.equal(wf.active(), false);
    wf.disturb(10, 7);
    assert.equal(wf.active(), true);
    wf.advance(0.05);
    let maxH = 0;
    for (let i = 0; i < wf.height.length; i++) {
      maxH = Math.max(maxH, Math.abs(wf.height[i]));
    }
    assert.ok(maxH > 0, 'wave height should become non-zero after disturbance');
    for (let step = 0; step < 500; step++) wf.advance(0.05);
    assert.equal(wf.active(), false);
  });

  test('createWaveField handles zero-sized grids and out-of-bounds clicks safely', () => {
    const zero = rippleCore.createWaveField(0, 0);
    zero.disturb(5, 5);
    assert.equal(zero.active(), false);

    const small = rippleCore.createWaveField(4, 4, () => 0.2);
    small.disturb(-10, 99);
    assert.equal(small.active(), true);
  });

  test('parseCssColorToRgb parses hex and rgb(a) formats', () => {
    assert.deepEqual(rippleCore.parseCssColorToRgb('#4d6bfe'), [77, 107, 254]);
    assert.deepEqual(rippleCore.parseCssColorToRgb('#fff'), [255, 255, 255]);
    assert.deepEqual(rippleCore.parseCssColorToRgb('rgb(19, 22, 29)'), [19, 22, 29]);
    assert.deepEqual(rippleCore.parseCssColorToRgb('rgba(127, 166, 255, 0.8)'), [127, 166, 255]);
    assert.equal(rippleCore.parseCssColorToRgb('transparent'), null);
  });

  test('cloudClear keeps subtle atmospheric range without over-brightening idle dark matrix', () => {
    assert.ok(rippleCore.RIPPLE.idleAlphaDark > 0 && rippleCore.RIPPLE.idleAlphaDark <= 0.16);
    let min = 1;
    let max = 0;
    for (let i = 0; i < 60; i++) {
      const v = rippleCore.cloudClear(i * 47, i * 31);
      assert.ok(v >= 0.22 && v <= 1);
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    assert.ok(min < 0.35, `expected low cloud valley (< 0.35), got ${min}`);
    assert.ok(max >= min);
  });

  test('RIPPLE high-chroma Google AI four-color spectrum (dark & daylight jewel stops) meet prism optics contract', () => {
    const { RIPPLE, SPECTRUM, SPECTRUM_LIGHT, spectrumRgb } = rippleCore;
    assert.ok(RIPPLE.prismCap >= 0.7, `expected RIPPLE.prismCap >= 0.7, got ${RIPPLE.prismCap}`);
    assert.equal(RIPPLE.prismCap, 0.74);
    assert.equal(RIPPLE.auraTint, 0.48);
    assert.equal(RIPPLE.auraLift, 0.78);
    assert.equal(RIPPLE.prismTint, 0.68);
    assert.equal(RIPPLE.prismThreshold, 0.2);

    assert.deepEqual(SPECTRUM, [
      [66, 133, 244],   // Cobalt
      [155, 114, 203],  // Iris
      [234, 67, 53],    // Coral
      [251, 188, 4],    // Amber
    ]);

    assert.deepEqual(SPECTRUM_LIGHT, [
      [37, 99, 235],    // Royal Cobalt #2563EB
      [124, 58, 237],   // Iris #7C3AED
      [234, 67, 53],    // Coral #EA4335
      [217, 119, 6],    // Amber #D97706
    ]);

    const out = [0, 0, 0];
    assert.deepEqual(spectrumRgb(0, out), [66, 133, 244]);
    assert.deepEqual(spectrumRgb(0.25, out), [155, 114, 203]);
    assert.deepEqual(spectrumRgb(0.5, out), [234, 67, 53]);
    assert.deepEqual(spectrumRgb(0.75, out), [251, 188, 4]);
    assert.deepEqual(spectrumRgb(1.0, out), [66, 133, 244]);

    assert.deepEqual(spectrumRgb(0, out, false), [37, 99, 235]);
    assert.deepEqual(spectrumRgb(0.25, out, false), [124, 58, 237]);
    assert.deepEqual(spectrumRgb(0.5, out, false), [234, 67, 53]);
    assert.deepEqual(spectrumRgb(0.75, out, false), [217, 119, 6]);
    assert.deepEqual(spectrumRgb(1.0, out, false), [37, 99, 235]);
  });

  test('waves.skimmer excites fluid wake proportional to speedNorm without blowing out load or heightCap', () => {
    const wfSlow = rippleCore.createWaveField(60, 30, () => 0.5);
    const wfFast = rippleCore.createWaveField(60, 30, () => 0.5);

    wfSlow.skimmer(30, 15, 0.05);
    wfFast.skimmer(30, 15, 0.95);
    assert.equal(wfSlow.active(), true);
    assert.equal(wfFast.active(), true);

    wfSlow.advance(0.05);
    wfFast.advance(0.05);

    let slowPeak = 0;
    let fastPeak = 0;
    for (let i = 0; i < wfSlow.height.length; i++) {
      slowPeak = Math.max(slowPeak, Math.abs(wfSlow.height[i]));
      fastPeak = Math.max(fastPeak, Math.abs(wfFast.height[i]));
    }
    assert.ok(slowPeak > 0, 'slow skimmer should excite subtle fluid wake');
    assert.ok(fastPeak > slowPeak, `fast skimmer (${fastPeak}) should exceed slow skimmer (${slowPeak})`);

    for (let step = 0; step < 80; step++) {
      wfFast.skimmer(10 + (step % 40), 15, 1.0);
      if (step % 3 === 0) wfFast.advance(0.016);
    }
    let maxAfterSweep = 0;
    for (let i = 0; i < wfFast.height.length; i++) {
      maxAfterSweep = Math.max(maxAfterSweep, Math.abs(wfFast.height[i]));
    }
    assert.ok(maxAfterSweep <= rippleCore.RIPPLE.heightCap + 1e-4, `height ${maxAfterSweep} must stay within heightCap`);

    const zero = rippleCore.createWaveField(0, 0);
    zero.skimmer(5, 5, 0.8);
    assert.equal(zero.active(), false);

    wfFast.skimmer(Number.NaN, 10, 0.5);
    wfFast.disturb(20, 10, { amplitudeScale: 0.9, radiusScale: 0.85, duration: 0.24 });
    assert.equal(wfFast.active(), true);

    for (let step = 0; step < 500; step++) wfFast.advance(0.05);
    assert.equal(wfFast.active(), false);
  });

  test('createGlyphField 2D renderer renders swirling four-color aura, prism waves, and respects calmZones', () => {
    function makeMockCanvas(width, height) {
      let lastImage = null;
      const ctx2d = {
        setTransform() {},
        clearRect() {},
        fillText() {},
        getImageData(_x, _y, w, h) {
          const buf = new Uint8ClampedArray(w * h * 4);
          for (let i = 3; i < buf.length; i += 4) buf[i] = 255;
          return { width: w, height: h, data: buf };
        },
        createImageData(w, h) {
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
        },
        putImageData(img) {
          lastImage = img;
        },
      };
      return {
        width,
        height,
        get lastImage() { return lastImage; },
        ownerDocument: {
          createElement() {
            return makeMockCanvas(1, 1);
          },
        },
        getContext(type) {
          return type === '2d' ? ctx2d : null;
        },
      };
    }

    const cols = 40;
    const rows = 20;
    const { cellWidth, cellHeight } = rippleCore.RIPPLE;
    const canvas = makeMockCanvas(cols * cellWidth, rows * cellHeight);
    const waves = rippleCore.createWaveField(cols, rows, () => 0.5);
    const field = rippleCore.createGlyphField(canvas, cols, rows, waves);
    assert.equal(field.mode, '2d');

    const cx = (cols * cellWidth) / 2;
    const cy = (rows * cellHeight) / 2;
    field.draw(1000, {
      dark: true,
      ink: [146, 148, 156],
      wave: [214, 218, 228],
      aura: { x: cx, y: cy, radius: 120, strength: 1, active: true },
    }, false);

    function samplePixel(px, py) {
      const img = canvas.lastImage;
      const x = Math.max(0, Math.min(img.width - 1, Math.floor(px)));
      const y = Math.max(0, Math.min(img.height - 1, Math.floor(py)));
      const idx = (y * img.width + x) * 4;
      return [img.data[idx], img.data[idx + 1], img.data[idx + 2], img.data[idx + 3]];
    }

    const rightPx = samplePixel(cx + 35, cy);
    const topPx = samplePixel(cx, cy - 35);
    const leftPx = samplePixel(cx - 35, cy);
    const bottomPx = samplePixel(cx, cy + 35);
    const colorDiffTopBottom = Math.abs(topPx[0] - bottomPx[0]) + Math.abs(topPx[1] - bottomPx[1]) + Math.abs(topPx[2] - bottomPx[2]);
    const colorDiffLeftRight = Math.abs(leftPx[0] - rightPx[0]) + Math.abs(leftPx[1] - rightPx[1]) + Math.abs(leftPx[2] - rightPx[2]);
    assert.ok(colorDiffTopBottom > 40, `expected vertical angular spectrum variation in aura, got diff=${colorDiffTopBottom}`);
    assert.ok(colorDiffLeftRight > 40, `expected horizontal angular spectrum variation in aura, got diff=${colorDiffLeftRight}`);

    waves.skimmer(20, 10, 0.8);
    waves.advance(0.05);
    field.setCalmZones([]);
    field.draw(1200, { dark: true, ink: [146, 148, 156], wave: [214, 218, 228], aura: null }, false);
    const unmaskedAlpha = samplePixel(cx, cy)[3];

    field.setCalmZones([{ x: cx - 60, y: cy - 40, w: 120, h: 80 }]);
    field.draw(1200, { dark: true, ink: [146, 148, 156], wave: [214, 218, 228], aura: null }, false);
    const calmedAlpha = samplePixel(cx, cy)[3];
    assert.ok(calmedAlpha < unmaskedAlpha * 0.65, `expected calmZone alpha (${calmedAlpha}) < 0.65 * unmasked (${unmaskedAlpha})`);

    // Light 白底模式：清晰深石板蓝底网 + 高饱和宝石四色受激折射
    const lightWaves = rippleCore.createWaveField(cols, rows, () => 0.5);
    const lightCanvas = makeMockCanvas(cols * cellWidth, rows * cellHeight);
    const lightField = rippleCore.createGlyphField(lightCanvas, cols, rows, lightWaves);
    function sampleLight(px, py) {
      const img = lightCanvas.lastImage;
      const x = Math.max(0, Math.min(img.width - 1, Math.floor(px)));
      const y = Math.max(0, Math.min(img.height - 1, Math.floor(py)));
      const idx = (y * img.width + x) * 4;
      return [img.data[idx], img.data[idx + 1], img.data[idx + 2], img.data[idx + 3]];
    }
    lightField.draw(1000, { dark: false, ink: [85, 102, 130], wave: [37, 99, 235], aura: null }, false);
    const idleLightAlpha = sampleLight(cx, cy)[3];
    assert.ok(idleLightAlpha <= 35, `expected quiet idle light alpha <= 35, got ${idleLightAlpha}`);

    lightWaves.disturb(20, 10);
    lightWaves.advance(0.05);
    lightWaves.advance(0.05);
    lightField.draw(1100, {
      dark: false,
      ink: [85, 102, 130],
      wave: [37, 99, 235],
      aura: { x: cx, y: cy, radius: 140, strength: 1, active: true },
    }, false);
    const excitedLightPx = sampleLight(cx + 21, cy);
    const chromaSpan = Math.max(excitedLightPx[0], excitedLightPx[1], excitedLightPx[2]) - Math.min(excitedLightPx[0], excitedLightPx[1], excitedLightPx[2]);
    assert.ok(excitedLightPx[3] >= 130, `expected boosted excited light alpha >= 130, got ${excitedLightPx[3]}`);
    assert.ok(chromaSpan >= 80, `expected vivid jewel chroma span >= 80 on light theme, got ${chromaSpan} (${excitedLightPx.slice(0, 3)})`);

    lightField.setCalmZones([{ x: cx - 60, y: cy - 40, w: 120, h: 80 }]);
    lightField.draw(1100, {
      dark: false,
      ink: [85, 102, 130],
      wave: [37, 99, 235],
      aura: { x: cx, y: cy, radius: 140, strength: 1, active: true },
    }, false);
    const calmedLightAlpha = sampleLight(cx + 21, cy)[3];
    assert.ok(calmedLightAlpha < excitedLightPx[3] * 0.7, `expected light calmZone alpha (${calmedLightAlpha}) < 0.7 * excited (${excitedLightPx[3]})`);

    lightField.dispose();
    field.dispose();
  });

  test('autonomous out-of-phase Google 4-color nebula breathes over time with aura: null, zero waves, ~25fps cadence, and calmZones', () => {
    function makeMockCanvas(width, height) {
      let lastImage = null;
      const ctx2d = {
        setTransform() {},
        clearRect() {},
        fillText() {},
        getImageData(_x, _y, w, h) {
          const buf = new Uint8ClampedArray(w * h * 4);
          for (let i = 3; i < buf.length; i += 4) buf[i] = 255;
          return { width: w, height: h, data: buf };
        },
        createImageData(w, h) {
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
        },
        putImageData(img) {
          lastImage = img;
        },
      };
      return {
        width,
        height,
        get lastImage() { return lastImage; },
        ownerDocument: {
          createElement() {
            return makeMockCanvas(1, 1);
          },
        },
        getContext(type) {
          return type === '2d' ? ctx2d : null;
        },
      };
    }

    const cols = 60;
    const rows = 30;
    const { cellWidth, cellHeight } = rippleCore.RIPPLE;
    const W = cols * cellWidth;
    const H = rows * cellHeight;
    const canvas = makeMockCanvas(W, H);
    const waves = rippleCore.createWaveField(cols, rows, () => 0.5);
    assert.equal(waves.active(), false);

    const field = rippleCore.createGlyphField(canvas, cols, rows, waves);
    const basePalette = { dark: true, ink: [146, 148, 156], wave: [214, 218, 228], aura: null };

    function sampleAt(px, py) {
      const img = canvas.lastImage;
      const x = Math.max(0, Math.min(img.width - 1, Math.floor(px)));
      const y = Math.max(0, Math.min(img.height - 1, Math.floor(py)));
      const idx = (y * img.width + x) * 4;
      return [img.data[idx], img.data[idx + 1], img.data[idx + 2], img.data[idx + 3]];
    }

    assert.equal(field.needsDraw(1000, false), true);
    field.draw(1000, basePalette, false);
    assert.equal(field.needsDraw(1015, false), false, 'should throttle sub-40ms idle redraws');
    assert.equal(field.needsDraw(1042, false), true, 'should trigger smooth ~25fps redraw at >=40ms');

    const probeX = Math.round(W * 0.21);
    const probeY = Math.round(H * 0.32);
    let minAlpha = 255;
    let maxAlpha = 0;
    let maxChroma = 0;
    let peakTs = 0;

    for (let ts = 0; ts <= 12000; ts += 600) {
      field.draw(ts, basePalette, false);
      assert.equal(waves.active(), false);
      const [r, g, b, a] = sampleAt(probeX, probeY);
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (a < minAlpha) minAlpha = a;
      if (a > maxAlpha) {
        maxAlpha = a;
        peakTs = ts;
      }
      if (chroma > maxChroma) maxChroma = chroma;
    }

    assert.ok(maxChroma >= 45, `expected vivid Google 4-color nebula tinting with aura:null (chroma >= 45), got ${maxChroma}`);
    assert.ok(maxAlpha >= minAlpha + 14, `expected visible breathing brightness variation across time, got min=${minAlpha}, max=${maxAlpha}`);

    field.setCalmZones([]);
    field.draw(peakTs, basePalette, false);
    const unmaskedNebulaAlpha = sampleAt(probeX, probeY)[3];

    field.setCalmZones([{ x: probeX - 50, y: probeY - 40, w: 100, h: 80 }]);
    field.draw(peakTs, basePalette, false);
    const calmedNebulaAlpha = sampleAt(probeX, probeY)[3];
    assert.ok(
      calmedNebulaAlpha < unmaskedNebulaAlpha * 0.65,
      `expected calmZone to suppress nebula alpha (${calmedNebulaAlpha} < 0.65 * ${unmaskedNebulaAlpha})`
    );

    field.setCalmZones([]);
    field.draw(1000, basePalette, true);
    assert.equal(field.needsDraw(2500, true), false, 'reduced-motion still mode should not schedule idle redraws');
    const stillPxA = sampleAt(probeX, probeY);
    field.invalidate();
    field.draw(7500, basePalette, true);
    const stillPxB = sampleAt(probeX, probeY);
    assert.deepEqual(stillPxA, stillPxB, 'reduced-motion still mode should hold constant nebula output across timestamps');

    field.dispose();
  });

  test('mountBrandHorizonGlow draws Antigravity bottom-weighted cobalt horizon glow in 2D fallback mode and cleans up safely', () => {
    const prevForce = globalThis.__agRippleForce2D;
    globalThis.__agRippleForce2D = true;
    try {
      let lastImage = null;
      const ctx2d = {
        createImageData(w, h) {
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
        },
        putImageData(img) {
          lastImage = img;
        },
      };
      const canvas = {
        width: 0,
        height: 0,
        getContext(type) {
          return type === '2d' ? ctx2d : null;
        },
      };
      assert.equal(rippleCore.HORIZON_SPECTRUM.length, 4);
      const glow = rippleCore.mountBrandHorizonGlow(canvas);
      assert.equal(glow.mode, '2d');
      glow.resize(240, 160, 1);
      glow.draw(0, { dark: true, still: true, prismStrength: 1 });
      glow.draw(1200, { dark: true, still: false, prismStrength: 1 });
      assert.ok(lastImage, '2D fallback horizon glow should emit ImageData frame');

      const sampleRowAlpha = (rowY) => {
        let sum = 0;
        let blueDominance = 0;
        for (let x = 20; x < 220; x += 10) {
          const idx = (rowY * lastImage.width + x) * 4;
          sum += lastImage.data[idx + 3];
          blueDominance += lastImage.data[idx + 2] - lastImage.data[idx];
        }
        return { sum, blueDominance };
      };
      const topBand = sampleRowAlpha(16);
      const bottomBand = sampleRowAlpha(152);
      assert.equal(topBand.sum, 0, 'Upper region above horizon reach should stay completely transparent');
      assert.ok(bottomBand.sum > 200, `Expected visible horizon glow near bottom edge, got alpha sum ${bottomBand.sum}`);
      assert.ok(bottomBand.blueDominance > 100, 'Expected Antigravity cobalt/sky blue dominance near horizon');
      glow.dispose();
    } finally {
      if (prevForce === undefined) delete globalThis.__agRippleForce2D;
      else globalThis.__agRippleForce2D = prevForce;
    }
  });

  test('mountBrandHorizonGlow 2D supports conversation 4-state optics (idle / start surge / running prism / complete chime) while preserving home defaults', () => {
    function makeHorizon2DCanvas() {
      let lastImage = null;
      let drawCalls = 0;
      const ctx2d = {
        createImageData(w, h) {
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
        },
        putImageData(img) {
          lastImage = img;
          drawCalls++;
        },
      };
      return {
        width: 0,
        height: 0,
        get lastImage() { return lastImage; },
        get drawCalls() { return drawCalls; },
        getContext(type) {
          return type === '2d' ? ctx2d : null;
        },
      };
    }

    assert.deepEqual(rippleCore.DEFAULT_HORIZON_AURA, { reach: 0.47, prism: 0, surge: 0, speed: 1 });
    assert.equal(rippleCore.HORIZON_PRISM_STOPS.length, 5);
    const c0 = rippleCore.horizonPrismRgb(0, [0, 0, 0]);
    const c1 = rippleCore.horizonPrismRgb(1, [0, 0, 0]);
    assert.deepEqual(c0, c1, 'horizonPrismRgb loop must close seamlessly at t=0 and t=1');

    const noopGlow = rippleCore.mountBrandHorizonGlow(null);
    assert.equal(noopGlow.mode, 'none');
    assert.deepEqual(noopGlow.setAuraParams({ reach: 0.2 }), rippleCore.DEFAULT_HORIZON_AURA);
    assert.equal(noopGlow.drawStaticSnapshot({ dark: false, strength: 0.3 }), false);
    assert.equal(noopGlow.isSleeping(), true);

    const W = 240;
    const H = 200;
    const homeCanvas = makeHorizon2DCanvas();
    const homeGlow = rippleCore.mountBrandHorizonGlow(homeCanvas, { force2D: true });
    homeGlow.resize(W, H, 1);
    homeGlow.draw(2000, { dark: true, still: false, prismStrength: 1 });
    homeGlow.draw(4000, { dark: true, still: false, prismStrength: 1 });

    const convCanvas = makeHorizon2DCanvas();
    const convGlow = rippleCore.mountBrandHorizonGlow(convCanvas, { force2D: true });
    convGlow.resize(W, H, 1);

    const totalAlpha = (img, yStart = 0, yEnd = img.height) => {
      let sum = 0;
      for (let y = yStart; y < yEnd; y++) {
        for (let x = 0; x < img.width; x++) {
          sum += img.data[(y * img.width + x) * 4 + 3];
        }
      }
      return sum;
    };

    convGlow.draw(2000, true, 0.20, { reach: 0.16, prism: 0.06, surge: 0, speed: 0.55 });
    convGlow.draw(4000, true, 0.20, { reach: 0.16, prism: 0.06, surge: 0, speed: 0.55 });
    const homeTotal = totalAlpha(homeCanvas.lastImage);
    const idleTotal = totalAlpha(convCanvas.lastImage);
    assert.ok(idleTotal > 0, 'Idle conversation aura should remain subtly visible near bottom edge');
    assert.ok(idleTotal < homeTotal * 0.32, `Idle conversation aura (${idleTotal}) must be >68% weaker than home glow (${homeTotal})`);
    assert.equal(totalAlpha(convCanvas.lastImage, 0, Math.floor(H * 0.55)), 0, 'Upper 55% reading area must stay 100% transparent in idle');

    convGlow.draw(4100, true, 0.36, { reach: 0.25, prism: 0.36, surge: 0, speed: 1.15 });
    const frontRowY = Math.round(H * (1 - 0.25 * 0.92));
    const baselineFrontAlpha = totalAlpha(convCanvas.lastImage, frontRowY - 2, frontRowY + 3);

    convGlow.draw(4133, true, 0.36, { reach: 0.25, prism: 0.36, surge: 0.58, speed: 1.15 });
    const surgedFrontAlpha = totalAlpha(convCanvas.lastImage, frontRowY - 2, frontRowY + 3);
    assert.ok(surgedFrontAlpha > baselineFrontAlpha + 120, `Start surge should lift upper arc wavefront (${surgedFrontAlpha} > ${baselineFrontAlpha} + 120)`);
    assert.equal(totalAlpha(convCanvas.lastImage, 0, Math.floor(H * 0.5)), 0, 'Upper 50% reading area must remain 100% transparent even at peak start surge');

    convGlow.draw(4200, true, 0.32, { reach: 0.22, prism: 0, surge: 0, speed: 1.12 });
    const pureBlueImg = Uint8ClampedArray.from(convCanvas.lastImage.data);
    convGlow.draw(4200, true, 0.32, { reach: 0.22, prism: 0.40, surge: 0, speed: 1.12 });
    const prismImg = convCanvas.lastImage.data;
    let prismColorDelta = 0;
    for (let i = 0; i < prismImg.length; i += 4) {
      if (prismImg[i + 3] > 0) {
        prismColorDelta += Math.abs(prismImg[i] - pureBlueImg[i]) + Math.abs(prismImg[i + 1] - pureBlueImg[i + 1]);
      }
    }
    assert.ok(prismColorDelta > 2500, `Expected smooth Google 4-color prism dispersion across horizon wings, got delta=${prismColorDelta}`);

    const regionEnergy = (img, x0, x1, y0, y1) => {
      let e = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = (y * img.width + x) * 4;
          e += img.data[idx] * img.data[idx + 3];
        }
      }
      return e;
    };
    convGlow.draw(4300, true, 0.30, { reach: 0.23, prism: 0.12, surge: -0.22, speed: 0.9 });
    const earlyCenter = regionEnergy(convCanvas.lastImage, Math.floor(W * 0.4), Math.floor(W * 0.6), Math.floor(H * 0.8), H);
    const earlyFlank = regionEnergy(convCanvas.lastImage, Math.floor(W * 0.1), Math.floor(W * 0.28), Math.floor(H * 0.8), H);

    convGlow.draw(4340, true, 0.30, { reach: 0.23, prism: 0.12, surge: -0.72, speed: 0.9 });
    const lateCenter = regionEnergy(convCanvas.lastImage, Math.floor(W * 0.4), Math.floor(W * 0.6), Math.floor(H * 0.8), H);
    const lateFlank = regionEnergy(convCanvas.lastImage, Math.floor(W * 0.1), Math.floor(W * 0.28), Math.floor(H * 0.8), H);
    assert.ok(
      lateFlank / Math.max(1, lateCenter) > earlyFlank / Math.max(1, earlyCenter),
      'Complete chime ripple should expand outward from center toward lateral flanks as surge progresses from -0.22 to -0.72'
    );

    const setSnap = convGlow.setAuraParams({ reach: 0.18, prism: 0.15, speed: 0.55 });
    assert.equal(setSnap.reach, 0.18);
    assert.equal(setSnap.prism, 0.15);
    assert.equal(setSnap.speed, 0.55);
    convGlow.draw(5000, true, 0.24);
    const beforeSpeedShift = Uint8ClampedArray.from(convCanvas.lastImage.data);
    convGlow.draw(5020, true, 0.24, { reach: 0.18, prism: 0.15, speed: 1.15 });
    const afterSpeedShift = convCanvas.lastImage.data;
    let maxSingleStepJump = 0;
    for (let i = 0; i < afterSpeedShift.length; i += 4) {
      maxSingleStepJump = Math.max(maxSingleStepJump, Math.abs(afterSpeedShift[i + 3] - beforeSpeedShift[i + 3]));
    }
    assert.ok(maxSingleStepJump <= 8, `Phase accumulator should keep speed transition smooth without jump, got max alpha step=${maxSingleStepJump}`);

    const resetSnap = convGlow.setAuraParams(null);
    assert.deepEqual(resetSnap, rippleCore.DEFAULT_HORIZON_AURA);

    homeGlow.dispose();
    convGlow.dispose();
  });

  test('mountBrandHorizonGlow WebGL2 shader compiles #version 300 es prism/surge/speed uniforms and Daylight Dichroic Ink Wash', () => {
    const prevForce = globalThis.__agRippleForce2D;
    delete globalThis.__agRippleForce2D;
    try {
      const shaderSources = [];
      const uniformValues = new Map();
      let drawArraysCount = 0;
      let deletedPrograms = 0;
      const listeners = new Map();

      const mockGl = {
        VERTEX_SHADER: 0x8b31,
        FRAGMENT_SHADER: 0x8b30,
        COMPILE_STATUS: 0x8b81,
        LINK_STATUS: 0x8b82,
        COLOR_BUFFER_BIT: 0x4000,
        TRIANGLES: 0x0004,
        createShader(type) { return { type, source: '' }; },
        shaderSource(sh, src) { sh.source = src; shaderSources.push(src); },
        compileShader() {},
        getShaderParameter() { return true; },
        getShaderInfoLog() { return ''; },
        deleteShader() {},
        createProgram() { return { id: 'glow-prog' }; },
        attachShader() {},
        linkProgram() {},
        getProgramParameter() { return true; },
        getProgramInfoLog() { return ''; },
        useProgram() {},
        deleteProgram() { deletedPrograms++; },
        getUniformLocation(_prog, name) { return { name }; },
        viewport() {},
        uniform2f(loc, x, y) { if (loc) uniformValues.set(loc.name, [x, y]); },
        uniform1f(loc, v) { if (loc) uniformValues.set(loc.name, v); },
        clearColor() {},
        clear() {},
        drawArrays(_mode, _first, count) {
          if (count === 3) drawArraysCount++;
        },
      };

      const canvas = {
        width: 0,
        height: 0,
        addEventListener(evt, fn) { listeners.set(evt, fn); },
        removeEventListener(evt) { listeners.delete(evt); },
        getContext(type) { return type === 'webgl2' ? mockGl : null; },
      };

      const glow = rippleCore.mountBrandHorizonGlow(canvas);
      assert.equal(glow.mode, 'webgl2');

      const fragSrc = shaderSources.find((s) => s.includes('uniform float uPrism'));
      assert.ok(fragSrc, 'Fragment shader source should declare uPrism uniform');
      assert.equal(fragSrc, rippleCore.HORIZON_FRAGMENT_SHADER);
      assert.ok(fragSrc.startsWith('#version 300 es'), 'Fragment shader must use WebGL2 #version 300 es');
      for (const token of [
        'uniform float uReach;',
        'uniform float uPrism;',
        'uniform float uSurge;',
        'uniform float uSpeed;',
        'vec3 prismLoop(',
        'vec3 daylightInkLoop(',
        'DAY_COBALT',
        'DAY_IRIS',
        'DAY_CORAL',
        'DAY_AMBER',
        'ICE_MIST',
      ]) {
        assert.ok(fragSrc.includes(token), `Expected HORIZON_FRAGMENT_SHADER to include "${token}"`);
      }
      // 严格防退化：WebGL2 GLSL ES 3.00 源码必须 100% 纯 ASCII（防 ANGLE 编译器因非 ASCII 注释报错），且浅色分支绝不可使用 mix(vec3(1.0), ...) 冲白
      for (const src of shaderSources) {
        assert.equal(Array.from(src).every((ch) => { const cc = ch.charCodeAt(0); return cc === 9 || cc === 10 || cc === 13 || (cc >= 32 && cc <= 126); }), true, 'WebGL2 GLSL ES 3.00 shader source must contain strictly ASCII characters');
        let braces = 0;
        let parens = 0;
        for (const ch of src) {
          if (ch === '{') braces++;
          else if (ch === '}') braces--;
          else if (ch === '(') parens++;
          else if (ch === ')') parens--;
        }
        assert.equal(braces, 0, 'GLSL braces must be balanced');
        assert.equal(parens, 0, 'GLSL parentheses must be balanced');
      }
      assert.equal(fragSrc.includes('mix(vec3(1.0)'), false, 'Daylight shader must NOT dilute ink into white fog via mix(vec3(1.0), ...)');

      glow.resize(320, 180, 1);

      glow.draw(0, { dark: true, still: false, prismStrength: 1 });
      assert.equal(drawArraysCount, 1);
      assert.ok(Math.abs(uniformValues.get('uReach') - 0.47) < 1e-6);
      assert.equal(uniformValues.get('uPrism'), 0);
      assert.equal(uniformValues.get('uSurge'), 0);
      assert.equal(uniformValues.get('uSpeed'), 1);

      glow.draw(1000, true, 0.20, { reach: 0.16, prism: 0.06, surge: 0, speed: 0.55 });
      assert.equal(drawArraysCount, 2);
      assert.ok(Math.abs(uniformValues.get('uReach') - 0.16) < 1e-6);
      assert.ok(Math.abs(uniformValues.get('uPrism') - 0.06) < 1e-6);
      assert.equal(uniformValues.get('uSurge'), 0);
      assert.ok(Math.abs(uniformValues.get('uSpeed') - 0.55) < 1e-6);

      glow.draw(1016, true, 0.40, { reach: 0.25, prism: 0.36, surge: 0.54, speed: 1.15 });
      assert.equal(drawArraysCount, 3, 'Transient start surge frame at +16ms must not be dropped by throttle');
      assert.ok(Math.abs(uniformValues.get('uSurge') - 0.54) < 1e-6);
      assert.ok(Math.abs(uniformValues.get('uPrism') - 0.36) < 1e-6);

      glow.draw(1060, true, 0.28, { reach: 0.21, prism: 0.19, surge: 0, speed: 1.12 });
      assert.equal(drawArraysCount, 4);
      assert.ok(Math.abs(uniformValues.get('uReach') - 0.21) < 1e-6);
      assert.ok(Math.abs(uniformValues.get('uPrism') - 0.19) < 1e-6);
      assert.equal(uniformValues.get('uSurge'), 0);

      glow.draw(1090, false, 0.30, { reach: 0.22, prism: 0.24, surge: -0.65, speed: 0.85 });
      assert.equal(drawArraysCount, 5);
      assert.equal(uniformValues.get('uDark'), 0);
      assert.ok(Math.abs(uniformValues.get('uSurge') - (-0.65)) < 1e-6);

      assert.ok(listeners.has('webglcontextrestored'));
      listeners.get('webglcontextrestored')();
      glow.draw(1090, false, 0.30, { reach: 0.22, prism: 0.24, surge: -0.65, speed: 0.85 });
      assert.equal(drawArraysCount, 6);

      glow.dispose();
      // onContextRestored() frees the previous program before rebuilding (1), then dispose() deletes the rebuilt program (2)
      assert.equal(deletedPrograms, 2);
      assert.equal(listeners.size, 0);
    } finally {
      if (prevForce !== undefined) globalThis.__agRippleForce2D = prevForce;
    }
  });

  test('Daylight Dichroic Ink Wash renders vivid non-white jewel chroma on #F4F7FB / #F6F4EE even at low conversation strength (0.22~0.35)', () => {
    let lastImage = null;
    const canvas = {
      width: 0,
      height: 0,
      getContext(type) {
        if (type !== '2d') return null;
        return {
          createImageData(w, h) {
            return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
          },
          putImageData(img) {
            lastImage = img;
          },
        };
      },
    };

    const W = 280;
    const H = 180;
    const glow = rippleCore.mountBrandHorizonGlow(canvas, { force2D: true });
    glow.resize(W, H, 1);

    // 在苛刻的会话页低强度 strength = 0.24（浅色模式）下直接绘制静帧快照
    const rendered = glow.drawStaticSnapshot(1000, false, 0.24, { reach: 0.26, prism: 0.22, surge: 0, speed: 0.55 });
    assert.equal(rendered, true);
    assert.equal(glow.isSleeping(), true);
    assert.ok(lastImage, 'Expected 2D ImageData output for daylight static snapshot');

    // 上方阅读区必须 100% 透明
    let topAlpha = 0;
    for (let y = 0; y < Math.floor(H * 0.45); y++) {
      for (let x = 0; x < W; x++) {
        topAlpha += lastImage.data[(y * W + x) * 4 + 3];
      }
    }
    assert.equal(topAlpha, 0, 'Upper reading area must remain 100% transparent in daylight mode');

    // 采样底部地平线光带，合成到 Daylight Crystal (#F4F7FB = [244, 247, 251]) 白底上检验视觉对比度与彩墨饱和度
    const bg = [244, 247, 251];
    const rowY = H - 6;
    let maxAlpha = 0;
    let maxRawChroma = 0;
    let maxCompositeDeltaFromBg = 0;
    const sampledHues = [];

    for (let x = 24; x <= W - 24; x += 16) {
      const idx = (rowY * W + x) * 4;
      const r = lastImage.data[idx];
      const g = lastImage.data[idx + 1];
      const b = lastImage.data[idx + 2];
      const a = lastImage.data[idx + 3];
      if (a > maxAlpha) maxAlpha = a;
      if (a > 20) {
        const rawChroma = Math.max(r, g, b) - Math.min(r, g, b);
        if (rawChroma > maxRawChroma) maxRawChroma = rawChroma;
        // 严禁退化为近纯白灰雾（例如 R>235 && G>235 && B>235）
        assert.equal(r > 235 && g > 235 && b > 235, false, `Pixel at x=${x} degenerated to near-white fog: rgba(${r},${g},${b},${a})`);
        const af = a / 255;
        const compR = bg[0] * (1 - af) + r * af;
        const compG = bg[1] * (1 - af) + g * af;
        const compB = bg[2] * (1 - af) + b * af;
        const delta = Math.abs(bg[0] - compR) + Math.abs(bg[1] - compG) + Math.abs(bg[2] - compB);
        if (delta > maxCompositeDeltaFromBg) maxCompositeDeltaFromBg = delta;
        sampledHues.push([r, g, b]);
      }
    }

    assert.ok(maxAlpha >= 70, `Expected visible alpha >= 70 at conversation strength 0.24 in daylight mode, got ${maxAlpha}`);
    assert.ok(maxRawChroma >= 95, `Expected high-saturation jewel ink chroma >= 95 (not washed-out gray/white), got ${maxRawChroma}`);
    assert.ok(maxCompositeDeltaFromBg >= 65, `Expected clear visible contrast >= 65 against #F4F7FB canvas, got ${maxCompositeDeltaFromBg}`);

    // 验证横跨地平线存在多色棱镜折射梯度（左翼与右翼 RGB 明显不同）
    assert.ok(sampledHues.length >= 6);
    let maxSpanDiff = 0;
    for (let i = 0; i < sampledHues.length; i++) {
      for (let j = i + 1; j < sampledHues.length; j++) {
        const d = Math.abs(sampledHues[i][0] - sampledHues[j][0])
          + Math.abs(sampledHues[i][1] - sampledHues[j][1])
          + Math.abs(sampledHues[i][2] - sampledHues[j][2]);
        if (d > maxSpanDiff) maxSpanDiff = d;
      }
    }
    assert.ok(maxSpanDiff >= 90, `Expected multi-hue prismatic ink dispersion across horizon span, got max diff ${maxSpanDiff}`);

    // 验证动态唤醒后 isSleeping 自动解除，再次单对象调用 drawStaticSnapshot 立即重回休眠
    glow.draw(1200, false, 0.35, { reach: 0.26, prism: 0.3, surge: 0.4, speed: 1.1 });
    assert.equal(glow.isSleeping(), false);
    assert.equal(glow.drawStaticSnapshot({ dark: false, strength: 0.52, reach: 0.32, prism: 0.2 }), true);
    assert.equal(glow.isSleeping(), true);

    glow.dispose();
  });

  test('createGlyphField.triggerLiftoffBurst & busy() converge strictly to false after wave & trail decay (zero infinite rAF)', () => {
    function makeMockCanvas(width, height) {
      let lastImage = null;
      const ctx2d = {
        setTransform() {},
        clearRect() {},
        fillText() {},
        getImageData(_x, _y, w, h) {
          const buf = new Uint8ClampedArray(w * h * 4);
          for (let i = 3; i < buf.length; i += 4) buf[i] = 255;
          return { width: w, height: h, data: buf };
        },
        createImageData(w, h) {
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
        },
        putImageData(img) {
          lastImage = img;
        },
      };
      return {
        width,
        height,
        get lastImage() { return lastImage; },
        ownerDocument: {
          hidden: false,
          createElement() { return makeMockCanvas(1, 1); },
        },
        getContext(type) { return type === '2d' ? ctx2d : null; },
      };
    }

    const zeroField = rippleCore.createGlyphField(makeMockCanvas(0, 0), 0, 0, rippleCore.createWaveField(0, 0));
    assert.equal(zeroField.triggerLiftoffBurst(), false);
    assert.equal(zeroField.triggerTideSwell(), false);
    assert.equal(zeroField.busy(), false);
    assert.equal(zeroField.isSettled(), true);

    const cols = 50;
    const rows = 28;
    const { cellWidth, cellHeight } = rippleCore.RIPPLE;
    const canvas = makeMockCanvas(cols * cellWidth, rows * cellHeight);
    const waves = rippleCore.createWaveField(cols, rows, () => 0.5);
    const field = rippleCore.createGlyphField(canvas, cols, rows, waves);
    assert.equal(field.busy(), false);
    assert.equal(field.isSettled(), true);

    assert.equal(field.triggerLiftoffBurst(0.3, 0.7), true);
    assert.equal(waves.active(), true);
    assert.equal(field.busy(), true);
    assert.equal(field.isSettled(), false);

    waves.advance(0.05);
    waves.advance(0.05);

    const targetCol = Math.round(0.3 * (cols - 1));
    const targetRow = Math.round(0.7 * (rows - 1));
    let localEnergy = 0;
    let farCornerEnergy = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const h = Math.abs(waves.height[r * cols + c]);
        if (Math.abs(c - targetCol) <= 8 && Math.abs(r - targetRow) <= 6) localEnergy += h;
        if (c > cols - 6 && r < 4) farCornerEnergy += h;
      }
    }
    assert.ok(localEnergy > 2.5, `Expected strong dual-layer liftoff thrust energy near (0.3, 0.7), got ${localEnergy}`);
    assert.ok(farCornerEnergy < localEnergy * 0.01, `Wavefront should concentrate at normalized liftoff anchor (${farCornerEnergy} << ${localEnergy})`);

    field.draw(1000, { dark: true, ink: [146, 148, 156], wave: [214, 218, 228], aura: null, nebula: false, prismStrength: 0.2 }, false);
    const img = canvas.lastImage;
    let maxBurstChroma = 0;
    for (let i = 0; i < img.data.length; i += 4) {
      if (img.data[i + 3] > 40) {
        const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
        const ch = Math.max(r, g, b) - Math.min(r, g, b);
        if (ch > maxBurstChroma) maxBurstChroma = ch;
      }
    }
    assert.ok(maxBurstChroma >= 45, `Expected prism dispersion boost chroma >= 45 on liftoff burst, got ${maxBurstChroma}`);

    // 验证大跨度时间戳跳跃后单帧即可彻底衰减尾迹归零，无需数十次冗余 draw
    assert.equal(field.triggerLiftoffBurst(Number.NaN, 99), true);
    for (let step = 0; step < 520; step++) waves.advance(0.05);
    assert.equal(waves.active(), false);
    field.draw(12000, { dark: true, ink: [146, 148, 156], wave: [214, 218, 228], aura: null }, false);
    assert.equal(field.busy(), false, 'busy() must immediately settle to false once wave & glow decay elapse');
    assert.equal(field.isSettled(), true);

    // 验证无渲染上下文（headless null context）下 busy() 同样能准确归零，绝不残留 prismBurst
    const headlessWaves = rippleCore.createWaveField(20, 12, () => 0.5);
    const headlessField = rippleCore.createGlyphField({ width: 140, height: 180, ownerDocument: { hidden: false }, getContext: () => null }, 20, 12, headlessWaves);
    assert.equal(headlessField.triggerLiftoffBurst(), true);
    assert.equal(headlessField.busy(), true);
    for (let step = 0; step < 500; step++) headlessWaves.advance(0.05);
    headlessField.draw(10000, { dark: false }, false);
    assert.equal(headlessField.busy(), false, 'headless field must also decay prismBurst to 0 and report busy() === false');

    headlessField.dispose();
    field.dispose();
  });

  test('createGlyphField.triggerTideSwell excites 3 staggered horizon wave sources along bottom edge', () => {
    const cols = 60;
    const rows = 30;
    const { cellWidth, cellHeight } = rippleCore.RIPPLE;
    const mockCanvas = {
      width: cols * cellWidth,
      height: rows * cellHeight,
      ownerDocument: {
        hidden: false,
        createElement() { return mockCanvas; },
      },
      getContext() { return null; },
    };
    const waves = rippleCore.createWaveField(cols, rows, () => 0.5);
    const field = rippleCore.createGlyphField(mockCanvas, cols, rows, waves);

    assert.equal(field.triggerTideSwell(), true);
    assert.equal(waves.active(), true);

    const bandEnergy = (c0, c1, r0, r1) => {
      let sum = 0;
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) sum += Math.abs(waves.height[r * cols + c]);
      }
      return sum;
    };

    waves.advance(0.03);
    const earlyCenter = bandEnergy(27, 33, rows - 7, rows - 1);
    const earlyLeft = bandEnergy(10, 16, rows - 7, rows - 1);
    const earlyRight = bandEnergy(44, 50, rows - 7, rows - 1);
    const earlyTop = bandEnergy(0, cols - 1, 0, 6);
    assert.ok(earlyCenter > 1.0, `Expected center horizon swell to rise first, got ${earlyCenter}`);
    assert.ok(earlyLeft < earlyCenter * 0.08, `Left flank (${earlyLeft}) should remain quiet before its 0.07s stagger`);
    assert.ok(earlyRight < earlyCenter * 0.08, `Right flank (${earlyRight}) should remain quiet before its 0.14s stagger`);
    assert.ok(earlyTop < 1e-6, `Upper reading zone should stay undisturbed, got ${earlyTop}`);

    waves.advance(0.05);
    waves.advance(0.03);
    const midLeft = bandEnergy(10, 16, rows - 7, rows - 1);
    const midRight = bandEnergy(44, 50, rows - 7, rows - 1);
    assert.ok(midLeft > earlyLeft * 4 + 0.5, `Expected staggered left horizon swell to rise after 0.07s, got ${midLeft}`);
    assert.ok(midLeft > midRight * 2.2, `Left swell (${midLeft}) should lead right swell (${midRight}) before 0.14s`);

    waves.advance(0.05);
    waves.advance(0.03);
    const lateRight = bandEnergy(44, 50, rows - 7, rows - 1);
    assert.ok(lateRight > midRight * 2 + 0.5, `Expected staggered right horizon swell to rise after 0.14s, got ${lateRight}`);

    for (let step = 0; step < 500; step++) waves.advance(0.05);
    assert.equal(waves.active(), false);
    field.dispose();
  });

  test('document.hidden suppresses idle/active frame draws in both createGlyphField and mountBrandHorizonGlow', () => {
    let glyphDraws = 0;
    let glowDraws = 0;
    const docState = {
      hidden: false,
      createElement() { return makeGlyphCanvas(1, 1); },
    };

    function makeGlyphCanvas(w, h) {
      const ctx2d = {
        setTransform() {},
        clearRect() {},
        fillText() {},
        getImageData(_x, _y, iw, ih) {
          const buf = new Uint8ClampedArray(iw * ih * 4);
          for (let i = 3; i < buf.length; i += 4) buf[i] = 255;
          return { width: iw, height: ih, data: buf };
        },
        createImageData(iw, ih) {
          return { width: iw, height: ih, data: new Uint8ClampedArray(iw * ih * 4) };
        },
        putImageData() {
          glyphDraws++;
        },
      };
      return {
        width: w,
        height: h,
        ownerDocument: docState,
        getContext(type) { return type === '2d' ? ctx2d : null; },
      };
    }

    const glowCanvas = {
      width: 0,
      height: 0,
      ownerDocument: docState,
      getContext(type) {
        if (type !== '2d') return null;
        return {
          createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
          putImageData() { glowDraws++; },
        };
      },
    };

    const cols = 20, rows = 12;
    const gCanvas = makeGlyphCanvas(cols * rippleCore.RIPPLE.cellWidth, rows * rippleCore.RIPPLE.cellHeight);
    const waves = rippleCore.createWaveField(cols, rows, () => 0.5);
    const field = rippleCore.createGlyphField(gCanvas, cols, rows, waves);
    const glow = rippleCore.mountBrandHorizonGlow(glowCanvas, { force2D: true });
    glow.resize(160, 120, 1);

    const pal = { dark: true, ink: [146, 148, 156], wave: [214, 218, 228], aura: null };

    docState.hidden = true;
    field.triggerLiftoffBurst();
    waves.advance(0.04);
    assert.equal(field.needsDraw(1000, false), false, 'needsDraw must return false while document.hidden is true');
    const prevGlyphDraws = glyphDraws;
    field.draw(1000, pal, false);
    glow.draw(1000, true, 0.35, { reach: 0.25, prism: 0.3, surge: 0.5, speed: 1.1 });
    assert.equal(glyphDraws, prevGlyphDraws, 'createGlyphField.draw must skip rendering while document.hidden');
    assert.equal(glowDraws, 0, 'mountBrandHorizonGlow.draw must skip rendering while document.hidden');

    docState.hidden = false;
    assert.equal(field.needsDraw(1050, false), true);
    field.draw(1050, pal, false);
    glow.draw(1050, true, 0.35, { reach: 0.25, prism: 0.3, surge: 0.5, speed: 1.1 });
    assert.equal(glyphDraws, prevGlyphDraws + 1);
    assert.equal(glowDraws, 1);

    field.dispose();
    glow.dispose();
  });

  test('style.css enforces GPU compositor offloading, dual daylight presets (Crystal & Alabaster), and core specificity guards', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'src/frontend/style.css'), 'utf8');
    let cssBraces = 0;
    for (const ch of css) {
      if (ch === '{') cssBraces++;
      else if (ch === '}') cssBraces--;
      assert.ok(cssBraces >= 0, 'style.css must never close an unopened brace');
    }
    assert.equal(cssBraces, 0, 'style.css curly braces must be 100% balanced');

    // 1) 常驻底部输入舱与首页大面板彻底拔除 backdrop-filter，仅小面积临时浮层保留 blur(16px)
    const composerBlock = css.match(/& \.surface-composer-card\{[\s\S]*?\n\}/)?.[0] || '';
    assert.ok(composerBlock.includes('backdrop-filter:none !important'), '.surface-composer-card must force backdrop-filter:none !important');
    assert.equal(composerBlock.includes('blur('), false, '.surface-composer-card must not apply any blur()');

    const homePanelLine = css.split('\n').find((l) => l.startsWith('.ag-cs-home-panel{')) || '';
    assert.ok(homePanelLine.includes('backdrop-filter:none'), '.ag-cs-home-panel must disable backdrop-filter');
    assert.equal(homePanelLine.includes('blur('), false, '.ag-cs-home-panel must not apply blur()');

    assert.ok(css.includes('backdrop-filter:blur(16px)'), 'Transient popovers (.agy-overlay / overview-panel) should retain moderate blur(16px)');
    assert.equal(css.includes('blur(20px)'), false);
    assert.equal(css.includes('blur(24px)'), false);

    // 2) 流式吐字移除逐词 filter:blur(4px)，100% 纯 GPU 合成层属性 + 收敛侧栏无限滤镜位移
    const streamKeyframe = css.split('\n').find((l) => l.startsWith('@keyframes ag-cs-stream-chunk')) || '';
    assert.ok(streamKeyframe.includes('translate3d(0,2.5px,0)'), 'ag-cs-stream-chunk must use pure GPU translate3d(0, 2.5px, 0)');
    assert.equal(streamKeyframe.includes('filter'), false, 'ag-cs-stream-chunk must never animate filter/blur');
    assert.equal(css.includes('ag-cs-row-aurora'), false, 'Expensive background-position row-aurora loop must be removed');
    assert.equal(css.includes('ag-cs-pill-breath'), false, 'Expensive filter:brightness pill-breath loop must be removed');

    // 3) 关键特异性与防黑边防线（滚动视口禁用全屏离屏 mask-image 解锁 GPU 合成快速滚动）+ warm/claude 暖调同享 + .ag-prism-thought-raw-toggle 零闪烁保护
    assert.ok(css.includes('[data-testid="autoscroll-viewport"]{-webkit-mask-image:none !important;mask-image:none !important;}'));
    assert.ok(css.includes('&[data-ag-cs-style][data-ag-cs-style] [data-testid="thinking-collapsible-trigger"]+div{'));
    assert.ok(css.includes('&[data-ag-cs-style][data-ag-cs-style] [data-testid="thinking-collapsible-trigger"][aria-expanded="true"]+div{'));
    assert.ok(css.includes('[data-ag-cs-palette="warm"]'));
    assert.ok(css.includes('.ag-prism-thought-raw-toggle{') && css.includes('animation:none !important'));

    // 4) 双浅色白昼光学重塑（Daylight Crystal & Warm Alabaster）+ Hero C/D/E 非白扫白高饱和宝石四色
    for (const token of [
      '--sidebar:#E8EEF6 !important',
      '--background:#F4F7FB !important',
      '--ag-cs-bubble:#EAF1FB',
      'data-ag-cs-light-preset="alabaster"',
      '--sidebar:#EBE6DC !important',
      '--background:#F6F4EE !important',
      '--ag-cs-bubble:#EFECE2',
      '--ag-cs-run-core:#FFFFFF',
      '--ag-cs-run-star:#2563EB',
      '--ag-cs-thought-rule:rgba(37,99,235,.45)',
      '@keyframes ag-cs-sonar-pulse-light',
      'rgba(37,99,235,.065)',
    ]) {
      assert.ok(css.includes(token), `Expected style.css to include daylight optical token: ${token}`);
    }
    assert.equal(css.includes('rgba(255,255,255,.98)'), false, 'Light Hero C caustic must not sweep white-on-white rgba(255,255,255,.98)');

    // 5) Wave 2: 可折叠设置手风琴外壳 (.ag-cs-settings-fold-head / .ag-cs-settings-fold-body) 与「关于、Git 更新与致谢」卡片 (.ag-cs-about-box)
    for (const w2Token of [
      '.ag-cs-settings-fold-head',
      '.ag-cs-settings-fold-body',
      '.ag-cs-settings-fold-chevron',
      '.ag-cs-about-box',
      '.ag-cs-repo-chip',
      '.ag-cs-repo-sync-btn',
      '.ag-cs-about-disclaimer',
    ]) {
      assert.ok(css.includes(w2Token), `Expected Wave 2 settings/about CSS selector: ${w2Token}`);
    }
  });

  test('Wave 2: mountBrandHorizonGlow exhibits visible aurora drift and breathing amplitude across speed=0.65~1.8', () => {
    let lastImage = null;
    const canvas = {
      width: 0,
      height: 0,
      getContext(type) {
        if (type !== '2d') return null;
        return {
          createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
          putImageData(img) { lastImage = img; },
        };
      },
    };

    const W = 240;
    const H = 120;
    const glow = rippleCore.mountBrandHorizonGlow(canvas, { force2D: true });
    glow.resize(W, H, 1);

    // 1) Idle 慢呼吸流淌（speed = 0.72, frameMs = 50ms）：连续两帧像素差必须 > 0，且跨 2.4s 呈现明显明暗呼吸
    glow.draw(1000, true, 0.24, { reach: 0.5, prism: 0.12, surge: 0, speed: 0.72 });
    const idleFrame0 = Uint8ClampedArray.from(lastImage.data);
    glow.draw(1050, true, 0.24, { reach: 0.5, prism: 0.12, surge: 0, speed: 0.72 });
    const idleFrame1 = lastImage.data;
    let idleStepDelta = 0;
    for (let i = 0; i < idleFrame1.length; i++) {
      idleStepDelta += Math.abs(idleFrame1[i] - idleFrame0[i]);
    }
    assert.ok(idleStepDelta > 0, `Expected living aurora pixel drift between consecutive 50ms idle frames, got delta=${idleStepDelta}`);

    // 2) Running 极光流淌（speed = 1.45, prism = 0.70）：跨呼吸半周期采样总 alpha 振幅与横向色散游走显著可感
    let minRunAlpha = Infinity;
    let maxRunAlpha = 0;
    for (let ms = 2000; ms <= 6000; ms += 250) {
      glow.draw(ms, true, 0.34, { reach: 0.65, prism: 0.70, surge: 0, speed: 1.45 });
      let sumA = 0;
      for (let i = 3; i < lastImage.data.length; i += 4) sumA += lastImage.data[i];
      if (sumA < minRunAlpha) minRunAlpha = sumA;
      if (sumA > maxRunAlpha) maxRunAlpha = sumA;
    }
    assert.ok(
      maxRunAlpha > minRunAlpha * 1.32,
      `Expected clearly perceptible breathing amplitude (>1.32x) during running state, got min=${minRunAlpha}, max=${maxRunAlpha}`
    );

    glow.dispose();
  });

  test('Wave 1 Optics: HORIZON_FRAGMENT_SHADER & mountBrandHorizonGlow support Warm/Alabaster/Mono/Accent spectra, IGN TPDF dither, fwidth AA, HiDPI DPR, and ambientIntensity=0', () => {
    const frag = rippleCore.HORIZON_FRAGMENT_SHADER;
    for (const tok of [
      'uniform float uSpectrum;',
      'uniform float uSemantic;',
      'float ign(',
      'fwidth(dist)',
      'WARM_DARK_B',
      'DAY_TERRACOTTA',
      'MONO_DARK_HI',
    ]) {
      assert.ok(frag.includes(tok), `Expected HORIZON_FRAGMENT_SHADER to include ${tok}`);
    }

    assert.equal(rippleCore.resolveHorizonDpr(1, 0.72), 0.72);
    assert.ok(rippleCore.resolveHorizonDpr(2, 0.72) >= 1.2, 'HiDPI 2x screen should scale horizon DPR >= 1.2 for crisp halftone');

    let lastImage = null;
    let clearCalls = 0;
    const htmlEl = {
      attrs: new Map(),
      getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
    };
    const canvas = {
      width: 0,
      height: 0,
      ownerDocument: { hidden: false, documentElement: htmlEl },
      getContext(type) {
        if (type !== '2d') return null;
        return {
          clearRect() { clearCalls++; },
          createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
          putImageData(img) { lastImage = img; },
        };
      },
    };

    const W = 200;
    const H = 120;
    const glow = rippleCore.mountBrandHorizonGlow(canvas, { force2D: true });
    glow.resize(W, H, 1);

    const avgBottomRgb = () => {
      let r = 0, g = 0, b = 0, n = 0, maxChroma = 0;
      const y = H - 6;
      for (let x = 24; x <= W - 24; x += 8) {
        const i = (y * W + x) * 4;
        if (lastImage.data[i + 3] > 20) {
          const pr = lastImage.data[i], pg = lastImage.data[i + 1], pb = lastImage.data[i + 2];
          r += pr; g += pg; b += pb; n++;
          const ch = Math.max(pr, pg, pb) - Math.min(pr, pg, pb);
          if (ch > maxChroma) maxChroma = ch;
        }
      }
      return n > 0 ? { r: r / n, g: g / n, b: b / n, maxChroma } : { r: 0, g: 0, b: 0, maxChroma: 0 };
    };

    // 1) Auto-detect Warm Dark via html[data-ag-cs-palette="warm"] -> terracotta warm tone (R > B + 45)
    htmlEl.attrs.set('data-ag-cs-palette', 'warm');
    glow.drawStaticSnapshot(1000, true, 0.36, { reach: 0.45, prism: 0.4 });
    const warmDark = avgBottomRgb();
    assert.ok(warmDark.r > warmDark.b + 45, `Warm Dark horizon must render warm terracotta (R=${warmDark.r.toFixed(1)} > B=${warmDark.b.toFixed(1)} + 45)`);

    // 2) Auto-detect Warm Alabaster Light via html[data-ag-cs-light-preset="alabaster"] -> mineral terracotta ink
    htmlEl.attrs.set('data-ag-cs-palette', 'obsidian');
    htmlEl.attrs.set('data-ag-cs-light-preset', 'alabaster');
    glow.drawStaticSnapshot(1200, false, 0.36, { reach: 0.45, prism: 0.4 });
    const warmLight = avgBottomRgb();
    assert.ok(warmLight.r > warmLight.b + 55, `Warm Alabaster horizon must render warm terracotta ink (R=${warmLight.r.toFixed(1)} > B=${warmLight.b.toFixed(1)} + 55)`);

    // 3) Graphite Mono ('mono') -> restrained titanium silver-grey with zero rainbow saturation
    glow.drawStaticSnapshot(1400, true, 0.4, { reach: 0.45, prism: 0.8, spectrum: 'mono' });
    const monoDark = avgBottomRgb();
    assert.ok(monoDark.maxChroma <= 34, `Graphite Mono must suppress rainbow chroma (maxChroma=${monoDark.maxChroma} <= 34)`);

    // 4) Explicit Iris & Amber accents
    glow.drawStaticSnapshot(1500, true, 0.4, { reach: 0.45, prism: 0.5, spectrum: 'iris' });
    const irisDark = avgBottomRgb();
    assert.ok(irisDark.b > irisDark.g + 40, `Iris accent should favor violet-blue channel`);

    glow.drawStaticSnapshot(1600, true, 0.4, { reach: 0.45, prism: 0.5, spectrum: 'amber' });
    const amberDark = avgBottomRgb();
    assert.ok(amberDark.r > amberDark.b + 60, `Amber accent should favor warm gold channel`);

    // 5) ambientIntensity = 0 clears canvas and sleeps immediately at 0fps
    const prevClears = clearCalls;
    assert.equal(glow.draw(1700, true, 0.5, { ambientIntensity: 0 }), false);
    assert.equal(clearCalls, prevClears + 1);
    assert.equal(glow.isSleeping(), true);

    glow.dispose();
  });

  test('Wave 1 ConvAura: Split-Rate 300Hz VSync (~60fps paced running, 1200ms idle sleep) & 3-State 0fps Semantic Afterglow Engine', () => {
    require('../src/frontend/conv-aura.js');
    const convAuraMod = globalThis.__agPrismConvAura;
    assert.ok(convAuraMod);
    assert.equal(convAuraMod.CONV_AURA_IDLE_SLEEP_MS, 1200);
    assert.equal(convAuraMod.CONV_AURA_DECISION_BREATH_MS, 1600);
    assert.equal(convAuraMod.CONV_AURA_ERROR_MS, 900);
    assert.equal(convAuraMod.CONV_AURA_LONG_TASK_THRESHOLD_MS, 15000);
    assert.equal(convAuraMod.CONV_AURA_LONG_COMPLETE_MS, 1200);

    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevPerf = globalThis.performance;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCaf = globalThis.cancelAnimationFrame;
    const prevSetTimeout = globalThis.setTimeout;
    const prevClearTimeout = globalThis.clearTimeout;

    let nowMs = 1000;
    let windowFocused = true;
    let nextId = 1;
    const rafQueue = new Map();
    const timerQueue = new Map();
    const winListeners = new Map();

    globalThis.performance = { now: () => nowMs };
    globalThis.requestAnimationFrame = (cb) => {
      const id = nextId++;
      rafQueue.set(id, cb);
      return id;
    };
    globalThis.cancelAnimationFrame = (id) => {
      rafQueue.delete(id);
    };
    globalThis.setTimeout = (cb, ms = 0) => {
      const id = nextId++;
      timerQueue.set(id, { cb, due: nowMs + Math.max(0, Number(ms) || 0) });
      return id;
    };
    globalThis.clearTimeout = (id) => {
      timerQueue.delete(id);
    };

    function advanceSimulated300Hz(totalMs) {
      const endMs = nowMs + totalMs;
      const stepMs = 1000 / 300; // 3.333ms 300Hz display VSync!
      while (nowMs < endMs) {
        nowMs = Math.min(endMs, nowMs + stepMs);
        for (const [tid, item] of [...timerQueue.entries()]) {
          if (item.due <= nowMs) {
            timerQueue.delete(tid);
            item.cb();
          }
        }
        const rafs = [...rafQueue.entries()];
        rafQueue.clear();
        for (const [, fn] of rafs) {
          fn(nowMs);
        }
      }
    }

    let gpuDraws = 0;
    let staticSnapshots = 0;
    let clearCount = 0;
    let lastSemanticSeen = 'none';

    const mockRippleCore = {
      resolveHorizonDpr: rippleCore.resolveHorizonDpr,
      mountBrandHorizonGlow() {
        return {
          mode: 'webgl2',
          resize() {},
          invalidate() {},
          clear() { clearCount++; },
          draw(_now, _dark, _str, extra) {
            gpuDraws++;
            lastSemanticSeen = extra?.semantic || 'none';
            return true;
          },
          drawStaticSnapshot(_now, _dark, _str, extra) {
            gpuDraws++;
            staticSnapshots++;
            lastSemanticSeen = extra?.semantic || 'none';
            return true;
          },
          dispose() {},
        };
      },
    };

    function makeDomEl(tag, testId = '') {
      const attrs = new Map();
      if (testId) attrs.set('data-testid', testId);
      const children = [];
      const el = {
        tagName: tag.toUpperCase(),
        className: '',
        hidden: false,
        isConnected: true,
        parentElement: null,
        clientWidth: 800,
        clientHeight: 600,
        style: {
          setProperty(k, v) { this[k] = v; },
        },
        get firstChild() { return children[0] || null; },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        hasAttribute(k) { return attrs.has(k); },
        removeAttribute(k) { attrs.delete(k); },
        insertBefore(ch) {
          ch.parentElement = el;
          ch.isConnected = true;
          children.unshift(ch);
          return ch;
        },
        appendChild(ch) {
          ch.parentElement = el;
          ch.isConnected = true;
          children.push(ch);
          return ch;
        },
        remove() {
          el.isConnected = false;
          if (el.parentElement) {
            const arr = el.parentElement._children;
            if (arr) {
              const i = arr.indexOf(el);
              if (i >= 0) arr.splice(i, 1);
            }
          }
        },
        closest() { return null; },
        querySelectorAll() { return []; },
        _children: children,
      };
      return el;
    }

    const stageSeat = makeDomEl('div');
    const convView = makeDomEl('div', 'conversation-view');
    stageSeat.appendChild(convView);

    let runningDomActive = false;
    let decisionDomActive = false;
    const cancelNode = makeDomEl('button', 'input-cancel-button');
    const decisionCard = makeDomEl('div', 'interaction-takeover-card');

    globalThis.window = {
      devicePixelRatio: 2,
      addEventListener(evt, fn) { winListeners.set(evt, fn); },
      removeEventListener(evt) { winListeners.delete(evt); },
    };
    globalThis.document = {
      hidden: false,
      documentElement: makeDomEl('html'),
      hasFocus: () => windowFocused,
      createElement: (tag) => makeDomEl(tag),
      addEventListener() {},
      removeEventListener() {},
      querySelector: () => null,
      querySelectorAll(sel) {
        if (sel.includes('conversation-view')) return [convView];
        if (sel.includes('input-cancel-button')) return runningDomActive ? [cancelNode] : [];
        if (sel.includes('interaction-takeover-card')) return decisionDomActive ? [decisionCard] : [];
        return [];
      },
    };

    try {
      const ctl = convAuraMod.createConvAuraController({
        isDestroyed: () => false,
        isHomeRippleEnabled: () => true,
        isMotionStandardOrUltra: () => true,
        isDarkTheme: () => true,
        getMinFrameGapMs: () => 0, // Native 300Hz uncapped!
        isWindowFocused: () => windowFocused,
        rippleCore: mockRippleCore,
        setAttrIfChanged(el, k, v) { if (el.getAttribute(k) !== v) el.setAttribute(k, v); },
        runGuardedMut(fn) { return fn(); },
      });

      // 1) Mounts in idle -> settles to true 0fps after 1200ms (and ignores redundant sync() calls while settled!)
      ctl.sync();
      const inst = ctl.getInstance();
      assert.ok(inst);
      assert.equal(inst.phase, 'idle');
      assert.equal(inst.sleeping, false);

      advanceSimulated300Hz(1300);
      assert.equal(inst.sleeping, true, 'Idle aura must enter 0fps sleep after 1200ms');
      assert.equal(inst.host.getAttribute('data-aura-sleep'), '1');
      assert.equal(rafQueue.size, 0);
      assert.equal(timerQueue.size, 0);

      const drawsAtIdleSleep = gpuDraws;
      for (let i = 0; i < 8; i++) {
        nowMs += 50;
        ctl.sync();
      }
      assert.equal(gpuDraws, drawsAtIdleSleep, 'Redundant sync() must NOT wake settled 0fps idle aura');

      // 2) Split-Rate 300Hz running throttle: 'native' (minGap 0) is VSync-paced at the same ~60fps as explicit targetFps (instead of 300fps, and no longer a jittery ~30fps setTimeout path)
      runningDomActive = true;
      ctl.sync();
      assert.equal(inst.phase, 'start');
      advanceSimulated300Hz(1200); // finish 1150ms start surge -> enters steady 'running'
      assert.equal(inst.phase, 'running');

      const drawsBefore1sRun = gpuDraws;
      advanceSimulated300Hz(1000); // 300 VSync ticks on 300Hz screen!
      const runDrawsIn1s = gpuDraws - drawsBefore1sRun;
      assert.ok(
        runDrawsIn1s >= 54 && runDrawsIn1s <= 67,
        `Split-Rate VSync must pace steady running aura around ~60fps (54..67 draws/s on 300Hz), got ${runDrawsIn1s}`
      );

      // 3) Long-task-complete (>= 15s running) while window is unfocused -> 1.2s jade chime then freezes at 0fps snapshot until user pointer returns!
      advanceSimulated300Hz(14500); // total running duration > 15,000ms
      windowFocused = false;
      runningDomActive = false;
      ctl.sync();
      assert.equal(inst.phase, 'long-task-complete');
      assert.equal(lastSemanticSeen, 'long-task-complete');

      const snapsBeforeLong = staticSnapshots;
      advanceSimulated300Hz(1300); // finish 1200ms jade chime
      assert.equal(inst.sleeping, true, 'Unfocused long-task-complete must freeze at 0fps static afterglow');
      assert.equal(inst.unfocusedHold, true);
      assert.equal(staticSnapshots, snapsBeforeLong + 1);
      const drawsDuringUnfocusedHold = gpuDraws;
      advanceSimulated300Hz(3000);
      assert.equal(gpuDraws, drawsDuringUnfocusedHold, '0 extra frames while holding unfocused completion afterglow');

      // User moves pointer back into window -> fades out over 600ms and sleeps at 0fps
      windowFocused = true;
      const returnFn = winListeners.get('pointermove') || winListeners.get('focus');
      assert.ok(returnFn, 'Expected one-shot focus/pointermove wake listener');
      returnFn();
      advanceSimulated300Hz(700);
      assert.equal(inst.phase, 'idle');
      assert.equal(inst.sleeping, true);

      // 4) awaiting-decision (ask_question takeover card) -> 1.6s warm amber breath then freezes at 0fps static snapshot!
      decisionDomActive = true;
      nowMs += 250;
      ctl.sync();
      assert.equal(inst.phase, 'awaiting-decision');
      assert.equal(lastSemanticSeen, 'awaiting-decision');
      assert.equal(inst.sleeping, false);

      const snapsBeforeDec = staticSnapshots;
      advanceSimulated300Hz(1700);
      assert.equal(inst.sleeping, true, 'awaiting-decision must freeze at 0fps static amber snapshot after 1.6s');
      assert.equal(inst.decisionHolding, true);
      assert.equal(staticSnapshots, snapsBeforeDec + 1);

      const drawsWhileWaitingUser = gpuDraws;
      advanceSimulated300Hz(4000);
      ctl.sync();
      assert.equal(gpuDraws, drawsWhileWaitingUser, 'Must draw 0 extra frames while user deliberates on ask_question');

      // User answers ask_question -> clears cleanly back to 0fps
      decisionDomActive = false;
      nowMs += 250;
      ctl.sync();
      advanceSimulated300Hz(1700);
      assert.equal(inst.phase, 'idle');
      assert.equal(inst.sleeping, true);

      // 5) error-halted -> 900ms muted coral inward convergence then clears to 0fps!
      const clearsBeforeErr = clearCount;
      ctl.triggerErrorHalted(nowMs);
      assert.equal(inst.phase, 'error-halted');
      assert.equal(lastSemanticSeen, 'error-halted');
      advanceSimulated300Hz(960);
      assert.equal(inst.phase, 'idle');
      assert.equal(inst.sleeping, true);
      assert.ok(clearCount > clearsBeforeErr, 'error-halted must clear canvas to zero before 0fps sleep');

      // 6) setAmbientIntensity(0) immediately clears and sleeps at 0fps
      ctl.setAmbientIntensity(0);
      assert.equal(inst.sleeping, true);
      assert.equal(inst.sleepReason, 'ambient-zero');

      ctl.unmount();
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      globalThis.performance = prevPerf;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCaf;
      globalThis.setTimeout = prevSetTimeout;
      globalThis.clearTimeout = prevClearTimeout;
    }
  });

  test('Wave 3: createGlyphField & home-ripple-host honor accentTone (mono/iris/amber/cobalt/warm) and ambientIntensity=0 0fps sleep', () => {
    const homeRippleMod = require('../src/frontend/home-ripple-host.js');

    function make2DCanvas(width, height) {
      let lastImage = null;
      const ctx2d = {
        setTransform() {},
        clearRect() {},
        fillText() {},
        getImageData(_x, _y, w, h) {
          const buf = new Uint8ClampedArray(w * h * 4);
          for (let i = 3; i < buf.length; i += 4) buf[i] = 255;
          return { width: w, height: h, data: buf };
        },
        createImageData(w, h) {
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
        },
        putImageData(img) {
          lastImage = img;
        },
      };
      const attrs = new Map();
      return {
        width,
        height,
        className: '',
        isConnected: true,
        style: {},
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        hasAttribute: (k) => attrs.has(k),
        removeAttribute: (k) => attrs.delete(k),
        remove() { this.isConnected = false; },
        get lastImage() { return lastImage; },
        getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
        ownerDocument: {
          hidden: false,
          createElement: () => make2DCanvas(1, 1),
        },
        getContext: (type) => (type === '2d' ? ctx2d : null),
      };
    }

    const cols = 40;
    const rows = 20;
    const { cellWidth, cellHeight } = rippleCore.RIPPLE;
    const waves = rippleCore.createWaveField(cols, rows, () => 0.5);
    const cv = make2DCanvas(cols * cellWidth, rows * cellHeight);
    const field = rippleCore.createGlyphField(cv, cols, rows, waves);

    // 1) mono spectrum renders neutral silver-slate aura without high-chroma rainbow split
    const cx = (cols * cellWidth) / 2;
    const cy = (rows * cellHeight) / 2;
    field.draw(1000, {
      dark: true,
      ink: [146, 148, 156],
      wave: [214, 218, 228],
      spectrum: 'mono',
      ambientIntensity: 1,
      aura: { x: cx, y: cy, radius: 120, strength: 1, active: true },
    }, false);

    const imgMono = cv.lastImage;
    let maxMonoChroma = 0;
    for (let i = 0; i < imgMono.data.length; i += 4) {
      if (imgMono.data[i + 3] < 40) continue;
      const r = imgMono.data[i];
      const g = imgMono.data[i + 1];
      const b = imgMono.data[i + 2];
      const span = Math.max(r, g, b) - Math.min(r, g, b);
      if (span > maxMonoChroma) maxMonoChroma = span;
    }
    assert.ok(maxMonoChroma <= 42, `mono glyph field must stay neutral silver-slate (chroma <= 42), got ${maxMonoChroma}`);

    // 2) ambientIntensity: 0 disables nebula wakeup within the same glyph tick
    field.draw(2000, {
      dark: true,
      ink: [146, 148, 156],
      wave: [214, 218, 228],
      spectrum: 'default',
      ambientIntensity: 0,
      aura: { x: cx, y: cy, radius: 120, strength: 1, active: true },
    }, false);
    assert.equal(field.needsDraw(2060, false), false, 'ambientIntensity=0 must suppress 40ms nebula redraws when idle');
    field.dispose();

    // 3) home-ripple-host skips hidden glow.draw() and enters 0fps sleep when ambientIntensity=0
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevPerf = globalThis.performance;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCaf = globalThis.cancelAnimationFrame;

    let nowMs = 1000;
    let rafSeq = 1;
    const rafMap = new Map();
    let glowDraws = 0;
    let glowClears = 0;
    let lastGlowOpts = null;
    const htmlAttrs = new Map([['data-ag-cs-ambient', '0'], ['data-ag-cs-accent', 'mono']]);

    const homeNode = {
      clientWidth: 320,
      clientHeight: 180,
      children: [],
      get firstChild() { return this.children[0] || null; },
      insertBefore(n) { this.children.unshift(n); n.isConnected = true; return n; },
      querySelector: () => null,
      addEventListener() {},
      removeEventListener() {},
    };

    globalThis.performance = { now: () => nowMs };
    globalThis.window = { devicePixelRatio: 1 };
    globalThis.requestAnimationFrame = (fn) => { const id = rafSeq++; rafMap.set(id, fn); return id; };
    globalThis.cancelAnimationFrame = (id) => { rafMap.delete(id); };
    globalThis.document = {
      hidden: false,
      documentElement: {
        getAttribute: (k) => (htmlAttrs.has(k) ? htmlAttrs.get(k) : null),
      },
      querySelector: (sel) => (sel === '.agy-home' ? homeNode : null),
      addEventListener() {},
      removeEventListener() {},
      createElement(tag) {
        if (tag === 'canvas') return make2DCanvas(320, 180);
        const attrs = new Map();
        const kids = [];
        return {
          tagName: tag.toUpperCase(),
          className: '',
          isConnected: true,
          setAttribute: (k, v) => attrs.set(k, String(v)),
          getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
          hasAttribute: (k) => attrs.has(k),
          removeAttribute: (k) => attrs.delete(k),
          appendChild: (c) => { kids.push(c); c.isConnected = true; return c; },
          remove: () => {},
        };
      },
    };

    const wrappedRippleCore = {
      ...rippleCore,
      mountBrandHorizonGlow: () => ({
        mode: 'webgl2',
        resize() {},
        invalidate() {},
        clear() { glowClears++; },
        draw(_now, opts) { glowDraws++; lastGlowOpts = opts; },
        dispose() {},
      }),
    };

    try {
      const ctl = homeRippleMod.createHomeRippleController({
        rippleCore: wrappedRippleCore,
        isDestroyed: () => false,
        isAllowed: () => true,
        isDarkTheme: () => true,
        motionReduced: () => false,
        getMinFrameGapMs: () => 0,
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      });
      ctl.sync();
      // Drain rAF -> at ambient=0, intro loop must NOT keep waking, glow.draw must be 0, glow.clear must be 1!
      for (let step = 0; step < 5 && rafMap.size > 0; step++) {
        nowMs += 16;
        const [[id, fn]] = rafMap.entries();
        rafMap.delete(id);
        fn(nowMs);
      }
      assert.equal(glowDraws, 0, 'ambient=0 must skip hidden BrandHorizonGlow draw()');
      assert.equal(glowClears, 1, 'ambient=0 must clear BrandHorizonGlow once');
      assert.equal(rafMap.size, 0, 'ambient=0 home ripple must settle to 0fps immediately without intro spin');
      assert.equal(ctl.getMount().sleeping, true);

      // Switch ambient -> 0.7 and accent -> iris -> refreshTheme wakes and passes spectrum/ambient to glow
      htmlAttrs.set('data-ag-cs-ambient', '0.7');
      htmlAttrs.set('data-ag-cs-accent', 'iris');
      ctl.refreshTheme();
      assert.ok(rafMap.size > 0);
      nowMs += 16;
      {
        const [[id, fn]] = rafMap.entries();
        rafMap.delete(id);
        fn(nowMs);
      }
      assert.equal(glowDraws, 1);
      assert.equal(lastGlowOpts.ambientIntensity, 0.7);
      assert.equal(lastGlowOpts.spectrum, 'iris');

      ctl.unmount();
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      globalThis.performance = prevPerf;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCaf;
    }
  });

  test('Conv-aura wave smoothness & 450ms semantic blend: non-negative running surge, continuous flowSec across sleep/wake, clamped dtSec, and fractional uSemantic crossfade', () => {
    require(path.join(__dirname, '..', 'src/frontend/conv-aura.js'));
    const convAuraMod = globalThis.__agPrismConvAura;

    // 1) Running surge must stay >= 0 across full cycle (no sign-flipping between vertical surgeArc and horizontal chimeWave)
    for (let ms = 0; ms <= 5000; ms += 100) {
      const opt = convAuraMod.computeConvAuraOptics('running', 0, ms, false, true);
      assert.ok(opt.surge >= 0, `running surge must remain >= 0 at ms=${ms}, got ${opt.surge}`);
    }
    // focus-fade delegates color decay to ripple-core's ~450ms semMix instead of hard-snapping at p=0.7
    for (const frac of [0.1, 0.5, 0.9]) {
      const ff = convAuraMod.computeConvAuraOptics('focus-fade', 1000, 1000 + frac * 600, false, false);
      assert.equal(ff.semantic, 'none');
    }

    // 2) WebGL2 mountBrandHorizonGlow phase continuity + dtSec clamp + fractional uSemantic crossfade
    const prevForce = globalThis.__agRippleForce2D;
    delete globalThis.__agRippleForce2D;
    try {
      const uniformValues = new Map();
      let loseContextCalls = 0;
      const gl = {
        VERTEX_SHADER: 35633,
        FRAGMENT_SHADER: 35632,
        COMPILE_STATUS: 35713,
        LINK_STATUS: 35714,
        TRIANGLES: 4,
        COLOR_BUFFER_BIT: 16384,
        createShader: () => ({}),
        shaderSource() {},
        compileShader() {},
        getShaderParameter: () => true,
        createProgram: () => ({}),
        attachShader() {},
        linkProgram() {},
        getProgramParameter: () => true,
        deleteShader() {},
        deleteProgram() {},
        createVertexArray: () => ({}),
        deleteVertexArray() {},
        bindVertexArray() {},
        getUniformLocation: (_p, name) => ({ name }),
        useProgram() {},
        viewport() {},
        clearColor() {},
        clear() {},
        uniform2f() {},
        uniform1f(loc, v) { if (loc?.name) uniformValues.set(loc.name, v); },
        drawArrays() {},
        getExtension: (n) => (n === 'WEBGL_lose_context' ? { loseContext() { loseContextCalls += 1; } } : null),
      };
      const canvas = {
        width: 0,
        height: 0,
        getContext: (t) => (t === 'webgl2' ? gl : null),
        addEventListener() {},
        removeEventListener() {},
      };
      const glow = rippleCore.mountBrandHorizonGlow(canvas);
      assert.equal(glow.mode, 'webgl2');
      glow.resize(320, 120, 1);

      // Advance running phase so uTime > 12.5
      glow.draw(1000, true, 0.4, { reach: 0.22, prism: 0.7, surge: 0.03, speed: 1.45, semantic: 'none' });
      glow.draw(1200, true, 0.4, { reach: 0.22, prism: 0.7, surge: 0.03, speed: 1.45, semantic: 'none' });
      glow.draw(1400, true, 0.4, { reach: 0.22, prism: 0.7, surge: 0.03, speed: 1.45, semantic: 'none' });
      const tBeforeSleep = uniformValues.get('uTime');
      assert.ok(tBeforeSleep > 12.5, `Expected uTime > 12.5 before sleep, got ${tBeforeSleep}`);

      // Enter still sleep -> flowSec MUST NOT reset backward to 0 (uTime stays continuous!)
      glow.draw(1600, true, 0.25, { reach: 0.16, prism: 0.2, surge: 0, speed: 0.72, still: true, semantic: 'none' });
      const tDuringSleep = uniformValues.get('uTime');
      assert.ok(Math.abs(tDuringSleep - tBeforeSleep) < 1e-6, `still sleep must preserve flowSec, got ${tDuringSleep} vs ${tBeforeSleep}`);

      // Wake after 10 seconds -> dtSec must be clamped <= 0.35s (no multi-second wave teleport)
      glow.draw(11600, true, 0.4, { reach: 0.22, prism: 0.7, surge: 0.03, speed: 1.0, semantic: 'long-task-complete' });
      const tAfterWake = uniformValues.get('uTime');
      assert.ok(tAfterWake > tDuringSleep && tAfterWake - tDuringSleep <= 0.36, `Wake dtSec must clamp <= 0.35s, got delta=${tAfterWake - tDuringSleep}`);

      // First active frame entering long-task-complete must blend smoothly (3 < uSemantic < 3.98), not 1-frame snap to 3.0
      const semEnter = uniformValues.get('uSemantic');
      assert.ok(semEnter > 3.01 && semEnter < 3.98, `Expected smooth fractional uSemantic crossfade on enter, got ${semEnter}`);

      // Advance several frames -> converges toward 3.0 (full jade), then switch back to 'none' -> blends smoothly back down
      let t = 11600;
      for (let i = 0; i < 60; i++) {
        t += 32;
        glow.draw(t, true, 0.4, { reach: 0.22, prism: 0.7, surge: 0, speed: 1.0, semantic: 'long-task-complete' });
      }
      assert.ok(Math.abs(uniformValues.get('uSemantic') - 3) < 0.05, `Expected uSemantic convergence near 3, got ${uniformValues.get('uSemantic')}`);

      glow.draw(t + 32, true, 0.3, { reach: 0.18, prism: 0.4, surge: 0, speed: 0.8, semantic: 'none' });
      const semExit = uniformValues.get('uSemantic');
      assert.ok(semExit > 3.01 && semExit < 3.98, `Expected smooth fractional uSemantic crossfade on exit, got ${semExit}`);

      glow.dispose();
      assert.equal(loseContextCalls, 1, 'createHorizonGlowWebGL.dispose() must invoke WEBGL_lose_context.loseContext()');

      // 3) Verify createWebGLRenderer.dispose() also invokes WEBGL_lose_context.loseContext()
      let glyphLoseCalls = 0;
      const glGlyph = {
        ...gl,
        TEXTURE_2D: 3553,
        TEXTURE0: 33984,
        TEXTURE1: 33985,
        RGBA: 6408,
        RGBA8: 32856,
        UNSIGNED_BYTE: 5121,
        LINEAR: 9729,
        NEAREST: 9728,
        CLAMP_TO_EDGE: 33071,
        TEXTURE_MIN_FILTER: 10241,
        TEXTURE_MAG_FILTER: 10240,
        TEXTURE_WRAP_S: 10242,
        TEXTURE_WRAP_T: 10243,
        BLEND: 3042,
        SRC_ALPHA: 770,
        ONE_MINUS_SRC_ALPHA: 771,
        createTexture: () => ({}),
        deleteTexture() {},
        activeTexture() {},
        bindTexture() {},
        texParameteri() {},
        texStorage2D() {},
        texImage2D() {},
        texSubImage2D() {},
        enable() {},
        blendFunc() {},
        uniform1i() {},
        uniform3f() {},
        uniform4f() {},
        getExtension: (n) => (n === 'WEBGL_lose_context' ? { loseContext() { glyphLoseCalls += 1; } } : null),
      };
      const glyphCanvas = {
        width: 0,
        height: 0,
        ownerDocument: {
          createElement: () => ({
            width: 0,
            height: 0,
            getContext: () => ({
              setTransform() {},
              clearRect() {},
              fillText() {},
              font: '',
              fillStyle: '',
              textAlign: '',
              textBaseline: '',
            }),
          }),
        },
        getContext: (t) => (t === 'webgl2' ? glGlyph : null),
        addEventListener() {},
        removeEventListener() {},
      };
      const gField = rippleCore.createGlyphField(glyphCanvas, 16, 8);
      assert.equal(gField.mode, 'webgl2');
      gField.dispose();
      assert.equal(glyphLoseCalls, 1, 'createWebGLRenderer.dispose() must invoke WEBGL_lose_context.loseContext()');
    } finally {
      if (prevForce !== undefined) globalThis.__agRippleForce2D = prevForce;
    }
  });

  test('resize regression: dispose(true) preserves WebGL2 context across resizes, lost context never throws shader compile error, and home-ripple-host survives resize & external context loss', () => {
    const prevForce = globalThis.__agRippleForce2D;
    globalThis.__agRippleForce2D = false;
    try {
      let contextLost = false;
      let loseCalls = 0;
      let deleteProgramCalls = 0;
      let deleteTextureCalls = 0;
      const makeGl = () => ({
        VERTEX_SHADER: 35633,
        FRAGMENT_SHADER: 35632,
        COMPILE_STATUS: 35713,
        LINK_STATUS: 35714,
        COLOR_BUFFER_BIT: 16384,
        TRIANGLES: 4,
        TEXTURE_2D: 3553,
        TEXTURE0: 33984,
        TEXTURE1: 33985,
        RGBA: 6408,
        RGBA8: 32856,
        UNSIGNED_BYTE: 5121,
        LINEAR: 9729,
        NEAREST: 9728,
        CLAMP_TO_EDGE: 33071,
        TEXTURE_MIN_FILTER: 10241,
        TEXTURE_MAG_FILTER: 10240,
        TEXTURE_WRAP_S: 10242,
        TEXTURE_WRAP_T: 10243,
        isContextLost: () => contextLost,
        createShader: () => (contextLost ? null : {}),
        shaderSource() {},
        compileShader() {},
        getShaderParameter: () => !contextLost,
        getShaderInfoLog: () => '',
        deleteShader() {},
        createProgram: () => (contextLost ? null : {}),
        attachShader() {},
        linkProgram() {},
        getProgramParameter: () => !contextLost,
        getProgramInfoLog: () => '',
        useProgram() {},
        deleteProgram() { deleteProgramCalls += 1; },
        getUniformLocation: () => ({}),
        createTexture: () => ({}),
        deleteTexture() { deleteTextureCalls += 1; },
        activeTexture() {},
        bindTexture() {},
        texParameteri() {},
        texStorage2D() {},
        texImage2D() {},
        texSubImage2D() {},
        viewport() {},
        uniform1i() {},
        uniform1f() {},
        uniform2f() {},
        uniform3f() {},
        uniform4f() {},
        clearColor() {},
        clear() {},
        drawArrays() {},
        getExtension: (n) => (n === 'WEBGL_lose_context' ? { loseContext() { loseCalls += 1; contextLost = true; } } : null),
      });

      const gl = makeGl();
      const atlasCtx = {
        setTransform() {},
        clearRect() {},
        fillText() {},
        font: '',
        fillStyle: '',
        textAlign: '',
        textBaseline: '',
      };
      const canvas = {
        width: 200,
        height: 100,
        ownerDocument: {
          createElement: () => ({ width: 0, height: 0, getContext: () => atlasCtx }),
        },
        getContext: (t) => (t === 'webgl2' ? gl : null),
        addEventListener() {},
        removeEventListener() {},
      };

      // 1) Repeated resize with dispose(true) deletes GL objects but keeps context alive
      const f1 = rippleCore.createGlyphField(canvas, 16, 8);
      assert.equal(f1.mode, 'webgl2');
      f1.dispose(true);
      assert.equal(loseCalls, 0, 'dispose(true) must NOT invoke WEBGL_lose_context.loseContext()');
      assert.equal(contextLost, false);
      assert.equal(deleteProgramCalls, 1);
      assert.equal(deleteTextureCalls, 2);

      const f2 = rippleCore.createGlyphField(canvas, 24, 12);
      assert.equal(f2.mode, 'webgl2', 'recreating glyph field on resized canvas must stay in webgl2 mode');

      // 2) Final unmount dispose() (default keepContext=false) still loses context once
      f2.dispose();
      assert.equal(loseCalls, 1);
      assert.equal(contextLost, true);

      // 3) Attempting to create on a permanently lost WebGL2 canvas must never throw shader compile error
      const fLost = rippleCore.createGlyphField(canvas, 24, 12);
      assert.equal(fLost.mode, 'none', 'lost WebGL2 canvas without 2D context must degrade to mode: none without throwing');

      const glowLost = rippleCore.mountBrandHorizonGlow(canvas);
      assert.equal(glowLost.mode, 'none', 'mountBrandHorizonGlow on lost WebGL2 canvas must degrade safely');

      // 4) Shader compile failure inside createWebGL2Renderer must not throw uncaught error
      contextLost = false;
      const brokenGl = { ...makeGl(), getShaderParameter: () => false, getShaderInfoLog: () => 'simulated failure' };
      const brokenCanvas = { ...canvas, getContext: (t) => (t === 'webgl2' ? brokenGl : null) };
      const fBroken = rippleCore.createGlyphField(brokenCanvas, 16, 8);
      assert.equal(fBroken.mode, 'none', 'shader compile failure must fall back cleanly instead of throwing');

      // 5) home-ripple-host layout() calls dispose(true) across resizes and swaps canvas if context is externally lost
      const homeRippleHost = require(path.resolve(__dirname, '..', 'src/frontend/home-ripple-host.js'));
      const prevDoc = globalThis.document;
      const prevWin = globalThis.window;
      const prevRaf = globalThis.requestAnimationFrame;
      const prevCaf = globalThis.cancelAnimationFrame;
      const prevRO = globalThis.ResizeObserver;
      const prevPerf = globalThis.performance;
      try {
        let roCallback = null;
        let nextCanvasId = 0;
        const makeNode = (tag) => {
          const attrs = new Map();
          const children = [];
          let nodeLost = false;
          let nodeGl = null;
          const node = {
            tagName: tag.toUpperCase(),
            className: '',
            style: {},
            width: 0,
            height: 0,
            clientWidth: 960,
            clientHeight: 600,
            children,
            parentNode: null,
            _canvasId: tag === 'canvas' ? ++nextCanvasId : 0,
            _setLost(v) { nodeLost = v; },
            get isConnected() { return Boolean(this.parentNode); },
            get firstChild() { return children[0] || null; },
            setAttribute(k, v) { attrs.set(k, String(v)); },
            getAttribute(k) { return attrs.get(k) ?? null; },
            hasAttribute(k) { return attrs.has(k); },
            removeAttribute(k) { attrs.delete(k); },
            appendChild(ch) { ch.parentNode = this; children.push(ch); return ch; },
            insertBefore(ch, ref) {
              ch.parentNode = this;
              const i = ref ? children.indexOf(ref) : -1;
              if (i >= 0) children.splice(i, 0, ch);
              else children.push(ch);
              return ch;
            },
            replaceChild(next, old) {
              const i = children.indexOf(old);
              if (i >= 0) {
                old.parentNode = null;
                next.parentNode = this;
                children[i] = next;
              }
              return old;
            },
            replaceWith(next) {
              if (this.parentNode) this.parentNode.replaceChild(next, this);
            },
            remove() {
              if (this.parentNode) {
                const i = this.parentNode.children.indexOf(this);
                if (i >= 0) this.parentNode.children.splice(i, 1);
                this.parentNode = null;
              }
            },
            querySelector: () => null,
            getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 600 }),
            addEventListener() {},
            removeEventListener() {},
            ownerDocument: null,
            getContext(type) {
              if (type === '2d') return atlasCtx;
              if (type === 'webgl2') {
                if (!nodeGl) {
                  const base = makeGl();
                  nodeGl = {
                    ...base,
                    isContextLost: () => nodeLost,
                    createShader: () => (nodeLost ? null : {}),
                    getShaderParameter: () => !nodeLost,
                    createProgram: () => (nodeLost ? null : {}),
                    getProgramParameter: () => !nodeLost,
                    getExtension: (n) => (n === 'WEBGL_lose_context' ? { loseContext() { nodeLost = true; } } : null),
                  };
                }
                return nodeGl;
              }
              return null;
            },
          };
          return node;
        };
        const fakeDoc = {
          hidden: false,
          documentElement: makeNode('html'),
          createElement(tag) {
            const el = makeNode(tag);
            el.ownerDocument = fakeDoc;
            return el;
          },
          querySelector(sel) { return sel === '.agy-home' ? homeEl : null; },
          addEventListener() {},
          removeEventListener() {},
        };
        const homeEl = fakeDoc.createElement('div');
        homeEl.parentNode = fakeDoc.documentElement;
        const rafQueue = [];
        let rafSeq = 0;
        const flushRaf = (ts = 16) => {
          const batch = rafQueue.splice(0, rafQueue.length);
          for (const item of batch) {
            if (!item.cancelled) item.fn(ts);
          }
        };
        globalThis.document = fakeDoc;
        globalThis.window = { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} };
        globalThis.requestAnimationFrame = (fn) => {
          const id = ++rafSeq;
          rafQueue.push({ id, fn, cancelled: false });
          return id;
        };
        globalThis.cancelAnimationFrame = (id) => {
          const item = rafQueue.find((x) => x.id === id);
          if (item) item.cancelled = true;
        };
        globalThis.ResizeObserver = class { constructor(cb) { roCallback = cb; } observe() {} disconnect() {} };
        globalThis.performance = { now: () => 100 };

        let ctl = null;
        try {
          ctl = homeRippleHost.createHomeRippleController({
            rippleCore,
            isDestroyed: () => false,
            isAllowed: () => true,
            isDarkTheme: () => true,
            motionReduced: () => false,
            getMinFrameGapMs: () => 0,
            getAmbientIntensity: () => 1,
            getAccentTone: () => 'follow',
            setAttrIfChanged(el, k, v) { el.setAttribute(k, v); },
          });
          ctl.sync();
          flushRaf(100);
          const mount = ctl.getMount();
          assert.equal(mount.field.mode, 'webgl2');
          const initialCanvas = mount.canvas;

          // Trigger resize -> must keep same live WebGL2 canvas and stay in webgl2 mode
          homeEl.clientWidth = 1280;
          homeEl.clientHeight = 720;
          roCallback();
          flushRaf(120);
          assert.equal(mount.field.mode, 'webgl2', 'home-ripple-host resize must preserve WebGL2 rendering');
          assert.equal(mount.canvas, initialCanvas, 'healthy canvas should be reused on resize');
          assert.equal(mount.canvas.getContext('webgl2').isContextLost(), false);

          // Simulate external GPU context loss then resize -> must swap in fresh canvas and recover WebGL2
          mount.canvas._setLost(true);
          homeEl.clientWidth = 1440;
          homeEl.clientHeight = 800;
          roCallback();
          flushRaf(140);
          assert.notEqual(mount.canvas, initialCanvas, 'externally lost canvas must be replaced with a fresh <canvas>');
          assert.equal(mount.field.mode, 'webgl2', 'swapped fresh canvas must recover WebGL2 mode');
        } finally {
          ctl?.unmount?.();
        }
      } finally {
        if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
        if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
        if (prevRaf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = prevRaf;
        if (prevCaf === undefined) delete globalThis.cancelAnimationFrame; else globalThis.cancelAnimationFrame = prevCaf;
        if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
        if (prevPerf === undefined) delete globalThis.performance; else globalThis.performance = prevPerf;
      }
    } finally {
      if (prevForce !== undefined) globalThis.__agRippleForce2D = prevForce;
    }
  });

  test('Issue #64 WebGL2 white-screen hardening: Chromium canvas-lock true-2D fallback, glowCanvas dispose(true) & self-heal, async webglcontextlost recovery & hide-on-total-failure', () => {
    const homeRippleHost = require(path.resolve(__dirname, '..', 'src/frontend/home-ripple-host.js'));
    const prevForce = globalThis.__agRippleForce2D;
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCaf = globalThis.cancelAnimationFrame;
    const prevST = globalThis.setTimeout;
    const prevCT = globalThis.clearTimeout;
    const prevRO = globalThis.ResizeObserver;
    const prevPerf = globalThis.performance;

    globalThis.__agRippleForce2D = false;

    const make2DCtx = () => ({
      setTransform() {},
      clearRect() {},
      fillText() {},
      getImageData(_x, _y, w, h) {
        const buf = new Uint8ClampedArray(w * h * 4);
        for (let i = 3; i < buf.length; i += 4) buf[i] = 255;
        return { width: w, height: h, data: buf };
      },
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData() {},
    });

    // 1) Direct ripple-core checks: mountBrandHorizonGlow.dispose(true) preserves context, isContextLost(), onContextRestored try/catch
    {
      let lost = false;
      let loseCalls = 0;
      let buildFail = false;
      let lostNotified = 0;
      const ls = new Map();
      const gl = {
        VERTEX_SHADER: 35633, FRAGMENT_SHADER: 35632, COMPILE_STATUS: 35713, LINK_STATUS: 35714,
        COLOR_BUFFER_BIT: 16384, TRIANGLES: 4,
        isContextLost: () => lost,
        createShader: () => (buildFail ? null : {}),
        shaderSource() {}, compileShader() {},
        getShaderParameter: () => !buildFail,
        getShaderInfoLog: () => (buildFail ? 'restored-fail' : ''),
        deleteShader() {},
        createProgram: () => ({}), attachShader() {}, linkProgram() {},
        getProgramParameter: () => !buildFail, getProgramInfoLog: () => '',
        useProgram() {}, deleteProgram() {}, getUniformLocation: () => ({}),
        viewport() {}, uniform1f() {}, uniform2f() {}, clearColor() {}, clear() {}, drawArrays() {},
        getExtension: (n) => (n === 'WEBGL_lose_context' ? { loseContext() { loseCalls += 1; lost = true; } } : null),
      };
      const cv = {
        width: 320, height: 180,
        ownerDocument: { hidden: false },
        getContext: (t) => (t === 'webgl2' ? gl : null),
        addEventListener: (t, fn) => ls.set(t, fn),
        removeEventListener: (t) => ls.delete(t),
      };
      const g = rippleCore.mountBrandHorizonGlow(cv, { onContextLost: () => { lostNotified += 1; } });
      assert.equal(g.mode, 'webgl2');
      assert.equal(g.isContextLost(), false);
      lost = true;
      assert.equal(g.isContextLost(), true);
      ls.get('webglcontextlost')({ preventDefault() {} });
      assert.equal(lostNotified, 1, 'onContextLost callback must fire');
      buildFail = true;
      assert.doesNotThrow(() => ls.get('webglcontextrestored')(), 'onContextRestored must catch build() errors cleanly');
      lost = false;
      g.dispose(true);
      assert.equal(loseCalls, 0, 'mountBrandHorizonGlow.dispose(true) must NOT call loseContext()');
      assert.equal(ls.size, 0);
    }

    // 2) Full home-ripple-host harness with REAL Chromium canvas-context locking:
    // Once getContext('webgl2') is called on a canvas, subsequent getContext('2d') on that SAME canvas returns null!
    try {
      let roCallback = null;
      let nextId = 0;
      const stateCtrl = { webglFails: false, ctx2dFails: false, loseCalls: 0 };
      const timers = [];
      let timerSeq = 0;
      const rafs = [];
      let rafSeq = 0;

      const flushTimers = () => {
        const batch = timers.splice(0, timers.length);
        for (const it of batch) if (!it.cancelled) it.fn();
      };
      const flushRaf = (ts = 200) => {
        const batch = rafs.splice(0, rafs.length);
        for (const it of batch) if (!it.cancelled) it.fn(ts);
      };

      const makeLockedNode = (tag) => {
        const attrs = new Map();
        const children = [];
        const evs = new Map();
        let lockedType = null;
        let nodeLost = false;
        let nodeGl = null;
        let node2d = null;
        const node = {
          tagName: tag.toUpperCase(),
          className: '',
          style: {},
          width: 0,
          height: 0,
          clientWidth: 960,
          clientHeight: 600,
          children,
          parentNode: null,
          ownerDocument: null,
          _id: tag === 'canvas' ? ++nextId : 0,
          _setLost(v) { nodeLost = v; },
          _emit(type, ev = {}) {
            for (const fn of [...(evs.get(type) || [])]) fn({ preventDefault() {}, ...ev });
          },
          get isConnected() { return Boolean(this.parentNode); },
          get firstChild() { return children[0] || null; },
          setAttribute(k, v) { attrs.set(k, String(v)); },
          getAttribute(k) { return attrs.get(k) ?? null; },
          hasAttribute(k) { return attrs.has(k); },
          removeAttribute(k) { attrs.delete(k); },
          appendChild(ch) { ch.parentNode = this; children.push(ch); return ch; },
          insertBefore(ch, ref) {
            ch.parentNode = this;
            const i = ref ? children.indexOf(ref) : -1;
            if (i >= 0) children.splice(i, 0, ch); else children.push(ch);
            return ch;
          },
          replaceChild(next, old) {
            const i = children.indexOf(old);
            if (i >= 0) { old.parentNode = null; next.parentNode = this; children[i] = next; }
            return old;
          },
          replaceWith(next) { if (this.parentNode) this.parentNode.replaceChild(next, this); },
          remove() {
            if (this.parentNode) {
              const i = this.parentNode.children.indexOf(this);
              if (i >= 0) this.parentNode.children.splice(i, 1);
              this.parentNode = null;
            }
          },
          querySelector: () => null,
          getBoundingClientRect: () => ({ left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }),
          addEventListener(t, fn) { if (!evs.has(t)) evs.set(t, new Set()); evs.get(t).add(fn); },
          removeEventListener(t, fn) { evs.get(t)?.delete(fn); },
          getContext(type) {
            if (this.tagName !== 'CANVAS') return null;
            // Real Chromium spec: a canvas already bound to one context type returns null for any other type!
            if (lockedType && lockedType !== type) return null;
            if (type === '2d') {
              if (stateCtrl.ctx2dFails) return null;
              lockedType = '2d';
              if (!node2d) node2d = make2DCtx();
              return node2d;
            }
            if (type === 'webgl2') {
              lockedType = 'webgl2'; // Even if shader compilation fails, WebGL2 context locks the canvas!
              if (!nodeGl) {
                nodeGl = {
                  VERTEX_SHADER: 35633, FRAGMENT_SHADER: 35632, COMPILE_STATUS: 35713, LINK_STATUS: 35714,
                  COLOR_BUFFER_BIT: 16384, TRIANGLES: 4, TEXTURE_2D: 3553, TEXTURE0: 33984, TEXTURE1: 33985,
                  RGBA: 6408, RGBA8: 32856, UNSIGNED_BYTE: 5121, LINEAR: 9729, NEAREST: 9728, CLAMP_TO_EDGE: 33071,
                  TEXTURE_MIN_FILTER: 10241, TEXTURE_MAG_FILTER: 10240, TEXTURE_WRAP_S: 10242, TEXTURE_WRAP_T: 10243,
                  isContextLost: () => nodeLost,
                  createShader: () => (nodeLost || stateCtrl.webglFails ? null : {}),
                  shaderSource() {}, compileShader() {},
                  getShaderParameter: () => !(nodeLost || stateCtrl.webglFails),
                  getShaderInfoLog: () => (stateCtrl.webglFails ? 'compile-fail' : ''),
                  deleteShader() {},
                  createProgram: () => (nodeLost || stateCtrl.webglFails ? null : {}),
                  attachShader() {}, linkProgram() {},
                  getProgramParameter: () => !(nodeLost || stateCtrl.webglFails),
                  getProgramInfoLog: () => '',
                  useProgram() {}, deleteProgram() {}, getUniformLocation: () => ({}),
                  createTexture: () => ({}), deleteTexture() {}, activeTexture() {}, bindTexture() {},
                  texParameteri() {}, texStorage2D() {}, texImage2D() {}, texSubImage2D() {},
                  viewport() {}, uniform1i() {}, uniform1f() {}, uniform2f() {}, uniform3f() {}, uniform4f() {},
                  clearColor() {}, clear() {}, drawArrays() {},
                  getExtension: (n) => (n === 'WEBGL_lose_context' ? { loseContext() { stateCtrl.loseCalls += 1; nodeLost = true; } } : null),
                };
              }
              return nodeGl;
            }
            return null;
          },
        };
        return node;
      };

      const fakeDoc = {
        hidden: false,
        documentElement: makeLockedNode('html'),
        createElement(tag) {
          const el = makeLockedNode(tag);
          el.ownerDocument = fakeDoc;
          return el;
        },
        querySelector(sel) { return sel === '.agy-home' ? homeEl : null; },
        addEventListener() {},
        removeEventListener() {},
      };
      const homeEl = fakeDoc.createElement('div');
      homeEl.parentNode = fakeDoc.documentElement;

      globalThis.document = fakeDoc;
      globalThis.window = { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} };
      globalThis.requestAnimationFrame = (fn) => { const id = ++rafSeq; rafs.push({ id, fn, cancelled: false }); return id; };
      globalThis.cancelAnimationFrame = (id) => { const it = rafs.find((x) => x.id === id); if (it) it.cancelled = true; };
      globalThis.setTimeout = (fn) => { const id = ++timerSeq; timers.push({ id, fn, cancelled: false }); return id; };
      globalThis.clearTimeout = (id) => { const it = timers.find((x) => x.id === id); if (it) it.cancelled = true; };
      globalThis.ResizeObserver = class { constructor(cb) { roCallback = cb; } observe() {} disconnect() {} };
      globalThis.performance = { now: () => 200 };

      // Case A: WebGL2 shader compile fails -> Chromium locks first canvas -> host swaps fresh canvas & succeeds with true 2D!
      stateCtrl.webglFails = true;
      stateCtrl.ctx2dFails = false;
      let ctl = homeRippleHost.createHomeRippleController({
        rippleCore, isDestroyed: () => false, isAllowed: () => true, isDarkTheme: () => true,
        motionReduced: () => false, getMinFrameGapMs: () => 0, getAmbientIntensity: () => 1, getAccentTone: () => 'follow',
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      });
      ctl.sync();
      flushRaf(200);
      assert.equal(ctl.getMount().field.mode, '2d', 'locked failed WebGL2 canvas must swap to fresh canvas and recover in true 2D mode');
      assert.equal(ctl.getMount().glow.mode, '2d', 'locked failed WebGL2 glowCanvas must swap to fresh canvas and recover in true 2D mode');
      assert.notEqual(ctl.getMount().canvas.style.display, 'none');
      assert.notEqual(ctl.getMount().glowCanvas.style.display, 'none');
      ctl.unmount();

      // Case B: Both WebGL2 and 2D fail -> canvases MUST be hidden (display: none) to prevent white-screen / broken placeholder!
      stateCtrl.webglFails = true;
      stateCtrl.ctx2dFails = true;
      ctl = homeRippleHost.createHomeRippleController({
        rippleCore, isDestroyed: () => false, isAllowed: () => true, isDarkTheme: () => true,
        motionReduced: () => false, getMinFrameGapMs: () => 0, getAmbientIntensity: () => 1, getAccentTone: () => 'follow',
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      });
      ctl.sync();
      flushRaf(220);
      assert.equal(ctl.getMount().field.mode, 'none');
      assert.equal(ctl.getMount().glow.mode, 'none');
      assert.equal(ctl.getMount().canvas.style.display, 'none', 'dead ripple canvas must be hidden (0 white box)');
      assert.equal(ctl.getMount().glowCanvas.style.display, 'none', 'dead glow canvas must be hidden (0 white box)');
      ctl.unmount();

      // Case C: Healthy WebGL2 -> resize preserves glowCanvas (0 loseContext) -> async webglcontextlost hides immediately & self-heals!
      stateCtrl.webglFails = false;
      stateCtrl.ctx2dFails = false;
      stateCtrl.loseCalls = 0;
      ctl = homeRippleHost.createHomeRippleController({
        rippleCore, isDestroyed: () => false, isAllowed: () => true, isDarkTheme: () => true,
        motionReduced: () => false, getMinFrameGapMs: () => 0, getAmbientIntensity: () => 1, getAccentTone: () => 'follow',
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      });
      ctl.sync();
      flushRaf(240);
      const m = ctl.getMount();
      assert.equal(m.field.mode, 'webgl2');
      assert.equal(m.glow.mode, 'webgl2');
      const origFieldCv = m.canvas;
      const origGlowCv = m.glowCanvas;

      // Resize: neither field nor glowCanvas calls loseContext()
      homeEl.clientWidth = 1120;
      homeEl.clientHeight = 700;
      roCallback();
      flushRaf(260);
      assert.equal(stateCtrl.loseCalls, 0, 'resize must NOT call loseContext() on field or glowCanvas');
      assert.equal(m.glowCanvas, origGlowCv);

      // Async webglcontextlost on BOTH canvas and glowCanvas (simulating Ctrl+J xterm GPU preemption)
      origFieldCv._setLost(true);
      origGlowCv._setLost(true);
      origFieldCv._emit('webglcontextlost');
      origGlowCv._emit('webglcontextlost');
      assert.equal(origFieldCv.style.display, 'none', 'lost ripple canvas must hide immediately before recovery');
      assert.equal(origGlowCv.style.display, 'none', 'lost glow canvas must hide immediately before recovery');

      // Run debounced recovery timer -> swaps fresh canvases & restores WebGL2 + visibility
      flushTimers();
      flushRaf(300);
      assert.notEqual(m.canvas, origFieldCv, 'async lost ripple canvas must be swapped');
      assert.notEqual(m.glowCanvas, origGlowCv, 'async lost glow canvas must be swapped');
      assert.equal(m.field.mode, 'webgl2');
      assert.equal(m.glow.mode, 'webgl2');
      assert.notEqual(m.canvas.style.display, 'none');
      assert.notEqual(m.glowCanvas.style.display, 'none');

      // Second async webglcontextlost -> automatically falls back to true 2D on fresh canvases to break GPU fight loop!
      const secondCv = m.canvas;
      const secondGlow = m.glowCanvas;
      secondCv._setLost(true);
      secondGlow._setLost(true);
      secondCv._emit('webglcontextlost');
      secondGlow._emit('webglcontextlost');
      flushTimers();
      flushRaf(340);
      assert.equal(m.field.mode, '2d', 'repeated async context loss must automatically stabilize on true 2D fallback');
      assert.equal(m.glow.mode, '2d', 'repeated async glow context loss must stabilize on true 2D fallback');
      assert.notEqual(m.canvas.style.display, 'none');
      assert.notEqual(m.glowCanvas.style.display, 'none');

      ctl.unmount();
      assert.equal(timers.filter((t) => !t.cancelled).length, 0, 'unmount must cancel pending recovery timers');
    } finally {
      if (prevForce === undefined) delete globalThis.__agRippleForce2D; else globalThis.__agRippleForce2D = prevForce;
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
      if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
      if (prevRaf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = prevRaf;
      if (prevCaf === undefined) delete globalThis.cancelAnimationFrame; else globalThis.cancelAnimationFrame = prevCaf;
      if (prevST === undefined) delete globalThis.setTimeout; else globalThis.setTimeout = prevST;
      if (prevCT === undefined) delete globalThis.clearTimeout; else globalThis.clearTimeout = prevCT;
      if (prevRO === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = prevRO;
      if (prevPerf === undefined) delete globalThis.performance; else globalThis.performance = prevPerf;
    }
  });

  test('conv-aura darkAura tiers (subtle / balanced / vivid) scale dark chat optics monotonically while leaving light mode untouched', () => {
    require('../src/frontend/conv-aura.js');
    const { computeConvAuraOptics } = globalThis.__agPrismConvAura;
    const dSubtleIdle = computeConvAuraOptics('idle', 0, 1000, true, false, {}, 'subtle');
    const dBalIdle = computeConvAuraOptics('idle', 0, 1000, true, false, {}, 'balanced');
    const dVividIdle = computeConvAuraOptics('idle', 0, 1000, true, false, {}, 'vivid');
    assert.ok(dSubtleIdle.strength < dBalIdle.strength && dBalIdle.strength < dVividIdle.strength, 'dark idle strength must scale subtle < balanced < vivid');
    assert.ok(dSubtleIdle.prism < dBalIdle.prism && dBalIdle.prism < dVividIdle.prism, 'dark idle prism must scale subtle < balanced < vivid');

    const dSubtleRun = computeConvAuraOptics('running', 0, 1000, true, true, {}, 'subtle');
    const dBalRun = computeConvAuraOptics('running', 0, 1000, true, true, {}, 'balanced');
    const dVividRun = computeConvAuraOptics('running', 0, 1000, true, true, {}, 'vivid');
    assert.ok(dSubtleRun.strength < dBalRun.strength && dBalRun.strength < dVividRun.strength, 'dark running strength must scale subtle < balanced < vivid');

    const lSubtle = computeConvAuraOptics('idle', 0, 1000, false, false, {}, 'subtle');
    const lVivid = computeConvAuraOptics('idle', 0, 1000, false, false, {}, 'vivid');
    assert.equal(lSubtle.strength, lVivid.strength, 'light mode must be unaffected by darkAura');
    assert.equal(lSubtle.prism, lVivid.prism, 'light mode prism must be unaffected by darkAura');
  });

  test('HORIZON_FRAGMENT_SHADER eliminates direct AMBER->SKY_BLUE mixing, decouples blueLoop/prismLoop cross-mix, and supports neonLoop', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src/frontend/ripple-core.js'), 'utf8');
    assert.equal(src.includes('mix(PRISM_AMBER, SKY_BLUE'), false, 'prismLoop must fold through coral/iris instead of mixing amber directly into sky blue');
    assert.ok(src.includes('vec3 neonLoop('), 'shader must define neonLoop for Abyssal Glow style');
    assert.ok(src.includes('base=lmix(base,pCol,smoothstep(0.,.14,effPrism))'), 'PR #236: shader must blend base->pCol in linear light via lmix() and decouple hue purity from caustic luminance');
    assert.equal(rippleCore.resolveHorizonSpectrumCode(6), 6);
    assert.equal(rippleCore.resolveHorizonSpectrumCode('neon'), 6);
  });

  test('wave field separable drive matches 2D Gaussian, caps substeps per frame, and uniforms stay isolated without shared mutable return buffers', () => {
    const wf = rippleCore.createWaveField(60, 40, () => 0.5);
    wf.disturb(30, 20, { amplitudeScale: 1, radiusScale: 1 });
    // Step 1 starts at source.time=0 (sin=0); advancing 2/600s runs step 2 with non-zero drive
    wf.advance(2 / 600);
    const center = wf.height[20 * 60 + 30];
    assert.ok(center !== 0, 'center height should move after 2 steps');
    assert.ok(Math.abs(wf.height[20 * 60 + 29] - wf.height[20 * 60 + 31]) < 1e-6, 'horizontal Gaussian symmetry');
    assert.ok(Math.abs(wf.height[19 * 60 + 30] - wf.height[21 * 60 + 30]) < 1e-6, 'vertical Gaussian symmetry');

    // Verify optional substep cap: advance(0.05, 12) runs at most 12 substeps, while uncapped advance(0.05) runs all 30
    const wfCap = rippleCore.createWaveField(40, 30, () => 0.5);
    wfCap.disturb(20, 15, { amplitudeScale: 1, radiusScale: 1 });
    wfCap.advance(0.05, 12);
    const hAfterOne = wfCap.height[15 * 40 + 20];
    const wfRef = rippleCore.createWaveField(40, 30, () => 0.5);
    wfRef.disturb(20, 15, { amplitudeScale: 1, radiusScale: 1 });
    for (let i = 0; i < 12; i++) wfRef.advance(1 / 600);
    assert.ok(Math.abs(hAfterOne - wfRef.height[15 * 40 + 20]) < 1e-6, 'optional maxSteps=12 must run at most 12 substeps');

    // Calls stay isolated (no shared global mutable return buffer that could clobber dual-instance warmup)
    const pal = {
      dark: true,
      ink: [100, 110, 120],
      wave: [200, 210, 220],
      prismStrength: 0.7,
      aura: { active: true, x: 10, y: 20, radius: 180, strength: 0.8 },
      nebula: [{ x: 1, y: 2, radius: 50, strength: 0.5, hue: 0.2 }],
    };
    const p1 = rippleCore.packFieldDrawParams(pal, 1.5);
    const p2 = rippleCore.packFieldDrawParams(pal, 2.0);
    assert.notEqual(p1, p2, 'packFieldDrawParams must not alias a shared global buffer');
    assert.notEqual(p1.ink, p2.ink);
    assert.notEqual(p1.n0, p2.n0);
    assert.equal(p1.dpr, 1.5);
    assert.equal(p2.dpr, 2.0);

    const u1 = rippleCore.computeHorizonUniforms(true, 1, 0.5, 0.2, 1, 0, 0);
    const u2 = rippleCore.computeHorizonUniforms(false, 0.8, 0.4, -0.3, 1.2, 1, 1);
    assert.notEqual(u1, u2, 'computeHorizonUniforms must not alias a shared global buffer');
    assert.notEqual(u1.pre0, u2.pre0);
    assert.notEqual(u1.pre1, u2.pre1);
    assert.notEqual(u1.modes, u2.modes);
    assert.ok(u1.pre0[3] > u2.pre0[3], 'First warmup snapshot must remain uncorrupted by subsequent calls');

    // ch1-templates destroyMods disposes __agPrismRippleWorker to avoid orphan threads on reinject
    const ch1TplSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'compiler', 'ch1-templates.cjs'), 'utf8');
    assert.ok(ch1TplSrc.includes('__agPrismRippleWorker?.disposeAll?.()') || ch1TplSrc.includes('__agPrismRippleWorker)?.disposeAll?.()'));
  });

  test('ripple-worker reports probe-ready/probe-ack timeout phase diagnostics and avoids double-counting fallbacks', async () => {
    const vm = require('node:vm');
    const workerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime', 'ripple-worker.js'), 'utf8');
    const runProbeCase = async (phase) => {
      class MockOffscreenCanvas { constructor(w, h) { this.width = w; this.height = h; } }
      class MockWorker {
        constructor() { this.terminated = false; this.onmessage = null; this.onerror = null; }
        postMessage(msg) {
          if (msg.type === 'probe') {
            if (phase === 'no-ack' || phase === 'gpu-hang') {
              queueMicrotask(() => { if (!this.terminated) this.onmessage?.({ data: { type: 'probe-ready' } }); });
            }
            if (phase === 'gpu-hang') {
              queueMicrotask(() => { if (!this.terminated) this.onmessage?.({ data: { type: 'probe-ack' } }); });
            }
            if (phase === 'webgl-null') {
              queueMicrotask(() => { if (!this.terminated) this.onmessage?.({ data: { type: 'probe', ok: false, reason: 'webgl2-null' } }); });
            }
          }
        }
        terminate() { this.terminated = true; }
      }
      const sb = {
        document: { hidden: false, documentElement: { dataset: {}, getAttribute: () => null } },
        OffscreenCanvas: MockOffscreenCanvas,
        Worker: MockWorker,
        Blob: class { constructor(parts) { this.parts = parts; } },
        URL: { createObjectURL: () => 'blob:diag', revokeObjectURL() {} },
        setTimeout, clearTimeout, queueMicrotask, Promise, Math, Number, String, Boolean, Array, Object, Date, Set, Map, Error,
      };
      sb.window = sb; sb.globalThis = sb;
      vm.runInNewContext(workerSrc, sb);
      const api = sb.__agPrismRippleWorker;
      const res = await api.probeWorkerWebGL2({ timeoutMs: 25, retryDelayMs: 10 });
      return { api, res };
    };

    const c1 = await runProbeCase('no-ready');
    assert.equal(c1.api.PROBE_TIMEOUT_MS, 1500);
    assert.equal(c1.api.PROBE_RETRY_DELAY_MS, 2500);
    assert.equal(c1.res.detail, 'no-ready');
    assert.equal(c1.api.getProbeStatus().detail, 'no-ready');

    const c2 = await runProbeCase('no-ack');
    assert.equal(c2.res.detail, 'no-ack');

    const c3 = await runProbeCase('gpu-hang');
    assert.equal(c3.res.detail, 'gpu-hang');

    // Permanent non-timeout probe failure increments totalFallbacks exactly once across mountGlowWorkerWithProbe
    const c4 = await runProbeCase('webgl-null');
    assert.equal(c4.res.ok, false);
    assert.equal(c4.res.retryable, false);
    assert.equal(c4.api.getStats().totalFallbacks, 1);
    const mounted = await c4.api.mountGlowWorkerWithProbe({}, { rippleCore });
    assert.equal(mounted, null);
    assert.equal(c4.api.getStats().totalFallbacks, 1, 'Permanent probe failure must not double-count fallbacks');
  });

  test('PR #167 A-only shader anti-banding: HORIZON_FRAGMENT_SHADER uses linear-light lmix(), highp gradient precision, and 3-channel decorrelated TPDF d3 dither with balanced GLSL', () => {
    const frag = rippleCore.HORIZON_FRAGMENT_SHADER;
    assert.equal(typeof frag, 'string');
    assert.ok(frag.startsWith('#version 300 es\nprecision mediump float;'), 'must preserve WebGL2 GLSL 300 es header & default mediump');

    // 1) Linear-light lmix() helper & highp dark palette loops
    assert.ok(
      frag.includes('highp vec3 lmix(highp vec3 a,highp vec3 b,highp float f){return sqrt(max(mix(a*a,b*b,clamp(f,0.,1.)),vec3(0.)));}'),
      'must define linear-light lmix() with NaN-safe max(..., vec3(0.)) clamp'
    );
    for (const fnSig of [
      'highp vec3 blueLoop(highp float x)',
      'highp vec3 prismLoop(highp float x)',
      'highp vec3 neonLoop(highp float x)',
      'highp vec3 evalBaseDark(highp float ph)',
      'highp vec3 evalPrismDark(highp float ph)',
    ]) {
      assert.ok(frag.includes(fnSig), `must upgrade ${fnSig} to highp`);
    }
    assert.ok(frag.includes('lmix(ZENITH_BLUE,i,f)') && frag.includes('highp vec4 u=max(.5+.5*vec4(ca,sa,-ca,-sa),vec4(0.)),w=u*u*u;') && frag.includes('lmix(SKY_BLUE,PRISM_IRIS,f)'), 'palette loops must interpolate in linear light via lmix() or PR #236 linear-light cubic cosine kernel');

    // 2) highp gradient chain & preserved PR #103 early-out / halftone guards
    assert.ok(frag.includes('highp float y=uv.y/reach,yCut=y-.25*stretch;'), 'vertical gradient coords must use highp');
    assert.ok(frag.includes('highp float glow=exp(-h*h*4.)*(.76+.42*curtain)*xEdge;'), 'glow attenuation must use highp');
    assert.ok(frag.includes('highp float basePhase=') && frag.includes('highp vec3 base=sm(evalBaseDark(basePhase),basePhase);'), 'base color phase & sample must use highp');
    assert.ok(frag.includes('glow * topFeather < 0.0008') && frag.includes('dotMsk > 0.001 ? halftone('), 'PR #103 early-out and halftone guard must remain intact');

    // 3) 3-channel decorrelated TPDF d3 dither with smooth low-alpha feather & premultiplied alpha invariant
    assert.ok(frag.includes('highp float outAlpha=clamp(a+da*(1.-a),0.,1.);'), 'outAlpha must use highp');
    assert.ok(frag.includes('highp vec3 premulRgb=clamp(c,0.,1.)*a*(1.-da)+clamp(dc,0.,1.)*da;'), 'premulRgb must use highp');
    assert.ok(frag.includes('if(outAlpha>.0006){') && frag.includes('highp float dF=smoothstep(.0006,.008,outAlpha);'), 'dither must smoothly ramp above 0.0006 alpha');
    assert.ok(
      frag.includes('highp vec3 d3=vec3(ign(dp)-ign(dp.yx+vec2(11.3,27.1)),ign(dp+vec2(17.1,31.7))-ign(dp.yx+vec2(43.9,7.3)),ign(dp+vec2(53.3,13.9))-ign(dp.yx+vec2(29.7,61.1)));'),
      'must compute 3-channel decorrelated TPDF noise via 6 IGN taps'
    );
    assert.ok(
      frag.includes('premulRgb=clamp(premulRgb+d3*(1.15/255.)*dF,vec3(0.),vec3(outAlpha));'),
      'dithered premulRgb must clamp within [0, outAlpha] to preserve premultiplied alpha invariant'
    );

    // 4) Balanced GLSL delimiters & verified shader source upload via mock WebGL2 context
    let braceDepth = 0;
    let parenDepth = 0;
    for (const ch of frag) {
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth--;
      else if (ch === '(') parenDepth++;
      else if (ch === ')') parenDepth--;
      assert.ok(braceDepth >= 0 && parenDepth >= 0, 'HORIZON_FRAGMENT_SHADER delimiters must never underflow');
    }
    assert.equal(braceDepth, 0, 'HORIZON_FRAGMENT_SHADER curly braces must be balanced');
    assert.equal(parenDepth, 0, 'HORIZON_FRAGMENT_SHADER parentheses must be balanced');

    const capturedShaders = [];
    const gl = {
      VERTEX_SHADER: 35633,
      FRAGMENT_SHADER: 35632,
      COMPILE_STATUS: 35713,
      LINK_STATUS: 35714,
      TRIANGLES: 4,
      COLOR_BUFFER_BIT: 16384,
      createShader: (type) => ({ type }),
      shaderSource: (sh, src) => capturedShaders.push({ type: sh.type, src }),
      compileShader() {},
      getShaderParameter: () => true,
      createProgram: () => ({}),
      attachShader() {},
      linkProgram() {},
      getProgramParameter: () => true,
      deleteShader() {},
      deleteProgram() {},
      getUniformLocation: (_p, name) => ({ name }),
      useProgram() {},
      viewport() {},
      clearColor() {},
      clear() {},
      uniform1f() {},
      uniform2f() {},
      uniform3f() {},
      uniform4f() {},
      drawArrays() {},
      getExtension: () => ({ loseContext() {} }),
    };
    const glow = rippleCore.mountBrandHorizonGlow({ width: 320, height: 120, getContext: (t) => (t === 'webgl2' ? gl : null) });
    assert.equal(glow.mode, 'webgl2');
    const uploadedFrag = capturedShaders.find((s) => s.type === gl.FRAGMENT_SHADER);
    assert.ok(uploadedFrag && uploadedFrag.src.includes('highp vec3 lmix(') && uploadedFrag.src.includes('highp vec3 d3=vec3('));
    glow.dispose();
  });
});

describe("crystal-prism-core", () => {
  const require = createRequire(import.meta.url);
  const crystalCore = require('../src/frontend/crystal-prism-core.js');

  test('Loom splits continuously at each tick and stays within four lanes', () => {
    const { laneCountAt, laneOffsetAt } = crystalCore;
    const w = 317;
    for (const levels of [2, 3, 4, 6]) {
      for (let i = 0; i < levels; i++) {
        const n = laneCountAt(14 + (w - 28) * i / (levels - 1), w, levels);
        if (levels <= 4) assert.equal(n, i + 1);
        if (i === levels - 1) assert.equal(n, Math.min(levels, 4));
      }
      for (let x = 0; x < w; x += 0.5) {
        assert.ok(Math.abs(laneCountAt(x, w, levels) - laneCountAt(x + 0.5, w, levels)) < 0.025);
        for (let i = 0; i < 4; i++) {
          for (const auto of [true, false]) {
            const y = laneOffsetAt(i, x, w, w - 25, auto, levels);
            assert.ok(Math.abs(y) <= 6.300001);
            assert.ok(Math.abs(y - laneOffsetAt(i, x + 0.5, w, w - 25, auto, levels)) < 0.4);
          }
        }
      }
    }
    assert.equal(laneCountAt(w - 14, w), 4);
  });

  test('Auto lanes stay separated on narrow tracks and converge smoothly before the lock', () => {
    for (const w of [48, 9 / 0.17, 96, 128, 147, 25 / (1 - 0.83), 148, 220]) {
      const endX = w - 25;
      const offsets = x => [0, 1, 2, 3].map(i => crystalCore.laneOffsetAt(i, x, w, endX, true));
      const middle = offsets((10 + endX) / 2);
      assert.ok(Math.max(...middle) - Math.min(...middle) > 4, 'lanes collapsed at width ' + w);
      assert.ok(offsets(9).every(Number.isFinite));
      assert.ok(offsets(endX).every(y => Math.abs(y) < 1e-6));
      assert.ok(offsets(endX - 0.5).every(y => Math.abs(y) < 0.4), 'abrupt convergence at width ' + w);
    }
  });

  test('crystal-prism-core computeProximityFactor enforces small 105px reaction radius and smooth falloff', () => {
    assert.equal(crystalCore.PROXIMITY_RADIUS_PX, 105);
    assert.ok(crystalCore.PROXIMITY_RADIUS_PX < 220, 'Crystal prism radius must be much smaller than input box 220px');

    const w = 248;
    const h = 28;

    // Inside the capsule -> 1.0
    assert.equal(crystalCore.computeProximityFactor(124, 14, w, h), 1);

    // Far away -> 0.0
    assert.equal(crystalCore.computeProximityFactor(124, 300, w, h), 0);
    assert.equal(crystalCore.computeProximityFactor(-9999, -9999, w, h), 0);

    // Mid-range 60px outside top edge (< 105px) -> strictly in (0, 1) and monotonic
    const f60 = crystalCore.computeProximityFactor(124, -60, w, h);
    const f30 = crystalCore.computeProximityFactor(124, -30, w, h);
    assert.ok(f60 > 0 && f60 < 1, `Expected 60px distance proximity in (0,1), got ${f60}`);
    assert.ok(f30 > f60 && f30 < 1, `Expected 30px proximity (${f30}) > 60px (${f60})`);
  });

  test('crystal-prism-core evaluateDeterministicGlints emits sparse stochastic sparkles and respects reduceMotion', () => {
    const reduced = crystalCore.evaluateDeterministicGlints(12.34, true);
    const reducedLater = crystalCore.evaluateDeterministicGlints(45.67, true);
    assert.deepEqual(reduced, reducedLater, 'reduceMotion glints must stay static over time');

    let activeSlotsPeak = 0;
    for (let i = 0; i < 60; i++) {
      const glints = crystalCore.evaluateDeterministicGlints(i * 0.25, false);
      assert.equal(glints.length, 4);
      const activeCount = glints.filter((g) => g.intensity > 0.15).length;
      if (activeCount > activeSlotsPeak) activeSlotsPeak = activeCount;
      assert.ok(activeCount <= 3, `Glints should stay sparse, not uniform sweep (${activeCount} active at step ${i})`);
    }
    assert.ok(activeSlotsPeak >= 1, 'Expected at least 1 pinpoint crystal glint over 15s window');
  });

  function mockCrystalGL(uniforms, shaderSources = [], drawArrays = () => {}) {
    return {
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      LINK_STATUS: 0x8b82,
      ARRAY_BUFFER: 0x8892,
      STATIC_DRAW: 0x88e4,
      FLOAT: 0x1406,
      COLOR_BUFFER_BIT: 0x4000,
      TRIANGLE_STRIP: 0x0005,
      createShader(type) { return { type, source: '' }; },
      shaderSource(sh, src) { sh.source = src; shaderSources.push(src); },
      compileShader() {},
      getShaderParameter() { return true; },
      getShaderInfoLog() { return ''; },
      deleteShader() {},
      createProgram() { return { id: 'crystal-prog' }; },
      attachShader() {},
      linkProgram() {},
      getProgramParameter() { return true; },
      getProgramInfoLog() { return ''; },
      deleteProgram() {},
      createBuffer() { return { id: 'quad-buf' }; },
      bindBuffer() {},
      bufferData() {},
      deleteBuffer() {},
      enableVertexAttribArray() {},
      vertexAttribPointer() {},
      getUniformLocation(_p, name) { return { name }; },
      viewport() {},
      clearColor() {},
      clear() {},
      useProgram() {},
      uniform1f(loc, v) { if (loc) uniforms.set(loc.name, v); },
      uniform2f(loc, x, y) { if (loc) uniforms.set(loc.name, [x, y]); },
      uniform3f(loc, ...rgb) { uniforms.set(loc.name, rgb); },
      uniform4f(loc, a, b, c, d) { if (loc) uniforms.set(loc.name, [a, b, c, d]); },
      drawArrays,
      getExtension() { return { loseContext() {} }; },
    };
  }

  function mockCrystal2D(overrides) {
    return {
      save() {},
      restore() {},
      beginPath() {},
      roundRect() {},
      clip() {},
      createLinearGradient() { return { addColorStop() {} }; },
      createRadialGradient() { return { addColorStop() {} }; },
      fillRect() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      fill() {},
      stroke() {},
      arc() {},
      setTransform() {},
      clearRect() {},
      ...overrides,
    };
  }

  test('Auto joints in WebGL and 2D stay within half a pixel of the loom at narrow and normal widths', () => {
    const h = 28;
    for (const w of [100, 150, 317]) {
      const uniforms = new Map(), dots = [];
      const gl = mockCrystalGL(uniforms);
      const ctx = mockCrystal2D({ arc(x, y, r) { if (r === 1.7) dots.push([x, y]); } });
      for (const force2D of [false, true]) {
        const canvas = {
          getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h }),
          getContext: type => type === 'webgl2' ? gl : ctx,
        };
        const bar = crystalCore.mountCrystalPrismBar(canvas, { force2D, reduceMotion: true });
        try {
          assert.equal(bar.step(0.016), true);
          assert.equal(bar.getDebugState().rendererMode, force2D ? '2d' : 'webgl2');
        } finally { bar.dispose(); }
      }
      const joints = uniforms.get('u_glintU').map((u, i) => [u * w, uniforms.get('u_glintV')[i] * h]);
      for (const [renderer, points] of [['WebGL', joints], ['2D', dots]]) {
        assert.equal(points.length, 4);
        points.forEach(([x, y], i) => {
          const gap = Math.min(...[0, 1, 2, 3].map(lane =>
            Math.abs(h / 2 - y - crystalCore.laneOffsetAt(lane, x, w, w - 25, true))));
          assert.ok(gap <= 0.5, renderer + ' width ' + w + ' joint ' + (i + 1) + ' gap ' + gap);
        });
      }
      for (let i = 0; i < 4; i++) assert.ok(Math.abs(joints[i][0] - dots[i][0]) < 0.001);
    }
  });

  test('crystal-prism-core mountCrystalPrismBar renders zero-copy single WebGL2 pass with shader-etched lock and skips idle frames', () => {
    const prevDoc = globalThis.document;
    let extraCanvasesCreated = 0;
    let glDraws = 0;
    let twoDContextCalls = 0;
    const shaderSources = [];
    const uniforms = new Map();

    globalThis.document = {
      createElement() {
        extraCanvasesCreated++;
        throw new Error('Must not allocate offscreen glCanvas for cross-context blit');
      },
    };

    const mockGl = mockCrystalGL(uniforms, shaderSources, () => { glDraws++; });

    const canvas = {
      width: 0,
      height: 0,
      getBoundingClientRect() {
        return { left: 100, top: 200, width: 248, height: 28 };
      },
      addEventListener() {},
      removeEventListener() {},
      getContext(type) {
        if (type === 'webgl2') return mockGl;
        if (type === '2d') {
          twoDContextCalls++;
          return null;
        }
        return null;
      },
    };

    try {
      const state = { isDark: true, prismStrength: 1, ambientIntensity: 0, flowGain: 1 };
      const bar = crystalCore.mountCrystalPrismBar(canvas, {
        reduceMotion: false,
        getState: () => state,
      });
      assert.ok(bar);
      assert.equal(extraCanvasesCreated, 0, 'Zero offscreen canvases should be created');
      assert.equal(twoDContextCalls, 0, '2D context must not be requested when WebGL2 succeeds');

      const fsSrc = shaderSources.find((s) => s.includes('etchedLockMask'));
      assert.ok(fsSrc, 'WebGL2 fragment shader must embed etchedLockMask SDF');

      // Initial step renders base crystal frame
      assert.equal(bar.step(0.016), true);
      assert.equal(glDraws, 1);

      // Advance across 300 steps at 300Hz (1.0s) with pointer far away -> skips >85% of GPU draws via the 36 ms flow interval
      for (let i = 0; i < 300; i++) {
        bar.step(1 / 300);
      }
      const dbgIdle = bar.getDebugState();
      assert.equal(dbgIdle.rendererMode, 'webgl2');
      assert.equal(dbgIdle.zeroCopy, true);
      assert.ok(dbgIdle.skippedCount >= 260, `Expected >=260 skipped frames out of 300 on 300Hz idle bar, got ${dbgIdle.skippedCount}`);

      assert.ok(glDraws >= 26 && glDraws <= 29);
      assert.equal(bar.isMotionHot(), false);
      assert.equal(bar.isIdle(), false);
      assert.deepEqual(uniforms.get('u_flow'), [4, 0, 1]);
      assert.equal(uniforms.get('u_ambient'), 0);
      globalThis.document.documentElement = { dataset: { agCsPerfMode: 'performance' } };
      const beforePerf = glDraws;
      for (let i = 0; i < 300; i++) bar.step(1 / 300);
      assert.ok(Math.abs(glDraws - beforePerf - 20) <= 1, 'performance mode draws at 50 ms intervals');
      delete globalThis.document.documentElement;

      // Moving pointer near capsule wakes dispersion draws immediately
      const drawsBeforeHover = glDraws;
      bar.setPointerClient(220, 214);
      assert.equal(bar.step(0.016), true);
      assert.equal(glDraws, drawsBeforeHover + 1);
      assert.equal(bar.isIdle(), false);

      // Optical wake sweep forces draw even after pointer leaves
      bar.setPointerClient(-9999, -9999);
      for (let i = 0; i < 40; i++) bar.step(0.05);
      bar.wake();
      assert.equal(bar.getDebugState().waking, true);
      const drawsBeforeWakeStep = glDraws;
      assert.equal(bar.step(0.05), true);
      assert.equal(glDraws, drawsBeforeWakeStep + 1);
      assert.ok(uniforms.get('u_wake')[1] > 0);

      Object.assign(state, { hideLock: true, fillRatio: 0.5, levels: 3, flowGain: 0.75 });
      bar.step(0.016);
      const phase = uniforms.get('u_time');
      state.fillRatio = 1 - 14 / 248;
      bar.step(0.016);
      assert.ok(Math.abs(uniforms.get('u_time') - phase - 0.016 * 0.75 * 1.2) < 1e-6);
      assert.equal(uniforms.get('u_flow')[0], 3);
      assert.ok(uniforms.get('u_flow')[1] > 0);
      state.flowGain = 0;
      for (let i = 0; i < 20; i++) bar.step(0.016);
      assert.equal(bar.isIdle(), true);
      assert.deepEqual(uniforms.get('u_flow'), [3, 0, 0]);

      const lum = rgb => rgb.map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
      for (state.isDark of [true, false]) for (state.accentTone of ['follow', 'warm', 'cobalt', 'iris', 'amber', 'mono']) {
        for (state.fillRatio of [14 / 248, 0.5, 1 - 14 / 248]) {
          bar.step(0.016);
          for (const stop of ['u_bd0', 'u_bd1']) for (let lane = 0; lane < 4; lane++) {
            const body = lum(uniforms.get(stop)), ink = lum(uniforms.get('u_sp' + lane));
            const contrast = state.isDark ? (ink + 0.05) / (body + 0.05) : (body + 0.05) / (ink + 0.05);
            assert.ok(contrast >= 3.5, `${state.accentTone} ${stop} lane ${lane} contrast ${contrast}`);
          }
        }
      }
      bar.dispose();
    } finally {
      globalThis.document = prevDoc;
    }
  });

  test('crystal-prism-core 2D fallback with reduceMotion draws once and skips 100% of subsequent static frames', () => {
    let clears = 0;
    const ctx2d = mockCrystal2D({ clearRect() { clears++; } });
    const canvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 220, height: 28 }),
      getContext: (type) => (type === '2d' ? ctx2d : null),
    };

    const bar = crystalCore.mountCrystalPrismBar(canvas, {
      reduceMotion: true,
      force2D: true,
      getState: () => ({ isDark: false, prismStrength: 1 }),
    });
    assert.equal(bar.step(0.016), true);
    assert.equal(clears, 1);
    assert.equal(bar.isIdle(), true);

    for (let i = 0; i < 20; i++) {
      assert.equal(bar.step(0.016), false);
    }
    assert.equal(clears, 1, 'Static reduced-motion bar must draw 0 extra frames');
    assert.equal(bar.getDebugState().skippedCount, 20);
    bar.dispose();
  });

  test('crystal-prism-core & model-glyph-crystal honor accentTone (mono/cobalt/iris/amber/warm), motionLevel controls flow independently of ambientIntensity', () => {
    const modelGlyphMod = require('../src/frontend/model-glyph-crystal.js');
    assert.equal(crystalCore.resolveCrystalAccentCode('mono'), 5);
    assert.equal(crystalCore.resolveCrystalAccentCode('amber'), 4);
    assert.equal(crystalCore.resolveCrystalAccentCode('iris'), 3);
    assert.equal(crystalCore.resolveCrystalAccentCode('cobalt'), 2);
    assert.equal(crystalCore.resolveCrystalAccentCode('warm'), 1);
    assert.equal(crystalCore.resolveCrystalAccentCode('follow'), 0);

    let accent = 'mono';
    let ambient = 1, flowGain = 1;
    const pulses = [];
    const fillStyles = [];
    const ctx2d = {
      globalAlpha: 1,
      set fillStyle(v) { fillStyles.push(String(v)); },
      get fillStyle() { return '#000'; },
      strokeStyle: '#000',
      lineWidth: 1,
      save() {},
      restore() {},
      beginPath() {},
      roundRect() {},
      clip() {},
      createLinearGradient() { return { addColorStop() {} }; },
      createRadialGradient() { return { addColorStop() {} }; },
      fillRect() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      fill() {},
      stroke() {},
      arc(x, y, r) { if (r === 1.9) pulses.push(x); },
      setTransform() {},
      clearRect() {},
    };
    const canvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 220, height: 28 }),
      getContext: (type) => (type === '2d' ? ctx2d : null),
    };

    const bar = crystalCore.mountCrystalPrismBar(canvas, {
      reduceMotion: false,
      force2D: true,
      getState: () => ({ isDark: true, prismStrength: 1, accentTone: accent, ambientIntensity: ambient, flowGain }),
    });
    bar.setPointerClient(110, 14);
    assert.equal(bar.step(0.05), true);
    assert.equal(bar.getDebugState().accentCode, 5);
    assert.equal(bar.getDebugState().dispersionActive, false, 'mono accent must disable 4-color dispersion');
    assert.ok(!fillStyles.includes('#ea4335') && !fillStyles.includes('#d96570'), 'mono fallback must not paint coral/red spectrum');

    ambient = 0;
    pulses.length = 0;
    assert.equal(bar.step(0.016), true);
    assert.ok(bar.getDebugState().proximityFactor > 0);
    bar.setPointerClient(-9999, -9999);
    for (let i = 0; i < 40; i++) bar.step(0.05);
    assert.equal(bar.isIdle(), false);
    assert.equal(pulses.length, 41 * 4);
    assert.notEqual(pulses[0], pulses[4], '2D pulses move with ambient light disabled');

    flowGain = 0;
    pulses.length = 0;
    assert.equal(bar.step(0.001), true, 'remove pulses immediately when switching to subtle');
    assert.equal(pulses.length, 0);
    assert.equal(bar.isIdle(), true);
    for (let i = 0; i < 15; i++) assert.equal(bar.step(0.016), false);
    flowGain = 1;
    assert.equal(bar.step(0.001), true);
    assert.equal(bar.isIdle(), false);
    accent = 'iris';
    bar.setReduceMotion(true);
    assert.equal(bar.step(0.016), true);
    assert.equal(bar.getDebugState().accentCode, 3);
    assert.equal(bar.getDebugState().reduceMotion, true);
    assert.equal(bar.isIdle(), true);
    bar.dispose();

    // Verify model-glyph-crystal monochrome SVG switch on data-ag-cs-accent="mono"
    const prevDoc = globalThis.document;
    const htmlAttrs = new Map([['data-ag-cs-accent', 'follow'], ['data-ag-cs-ambient', '1']]);
    globalThis.document = {
      hidden: false,
      documentElement: {
        getAttribute: (k) => (htmlAttrs.has(k) ? htmlAttrs.get(k) : null),
      },
      createElement(tag) {
        const attrs = new Map();
        const children = [];
        return {
          tagName: tag.toUpperCase(),
          className: '',
          innerHTML: '',
          style: { setProperty() {} },
          children,
          get firstChild() { return children[0] || null; },
          get firstElementChild() { return children[0] || null; },
          setAttribute(k, v) { attrs.set(k, String(v)); },
          getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
          hasAttribute(k) { return attrs.has(k); },
          removeAttribute(k) { attrs.delete(k); },
          insertBefore(n) { children.unshift(n); return n; },
          appendChild(n) { children.push(n); return n; },
          querySelector(sel) {
            if (sel === '.ag-cs-model-glyph') return children.find((c) => c.className.includes('ag-cs-model-glyph')) || null;
            return null;
          },
          querySelectorAll() { return []; },
          classList: { contains: (c) => false, remove() {}, add() {} },
        };
      },
    };
    try {
      const ctl = modelGlyphMod.createModelGlyphCrystalController({
        animatedIcons: null,
        crystalPrismCore: crystalCore,
        isDestroyed: () => false,
        isComposerRestyleEnabled: () => true,
        isZh: () => true,
        isDarkTheme: () => true,
        motionReduced: () => false,
        getMinFrameGapMs: () => 0,
        canMountRealCanvas: () => false,
        getLastPointerPos: () => ({ x: -9999, y: -9999 }),
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      });
      const btn = globalThis.document.createElement('button');
      btn.setAttribute('aria-label', 'Antigravity Orchestrator');
      ctl.syncModelGlyphOnButton(btn);
      const glyph = btn.querySelector('.ag-cs-model-glyph');
      assert.equal(glyph.getAttribute('data-mono'), '0');
      assert.equal(glyph.children[0]?.children?.[0]?.children?.[0]?.getAttribute?.('fill'), '#4285F4', 'Default Orchestrator prism icon uses vibrant blue blade fill');

      htmlAttrs.set('data-ag-cs-accent', 'mono');
      ctl.syncModelGlyphOnButton(btn);
      assert.equal(glyph.getAttribute('data-mono'), '1');
      assert.equal(glyph.children[0]?.children?.[0]?.children?.[0]?.getAttribute?.('fill'), 'currentColor', 'mono accent switches Orchestrator prism icon to monochrome currentColor');
    } finally {
      globalThis.document = prevDoc;
    }
  });

  test('syncModelSelectorPanel mounts Orchestrator crystal bar when composerRestyle is false while keeping row glyphs gated', () => {
    const modelGlyphMod = require('../src/frontend/model-glyph-crystal.js');
    const prevDoc = globalThis.document;
    const htmlAttrs = new Map([
      ['data-ag-cs-accent', 'follow'],
      ['data-ag-cs-ambient', '1'],
      ['data-ag-cs-effort-slider', 'auto'],
    ]);

    function makeFakeEl(tag, initialAttrs = {}, initialClasses = [], text = '') {
      const attrs = new Map(Object.entries(initialAttrs));
      const classes = new Set(initialClasses);
      const children = [];
      const el = {
        tagName: tag.toUpperCase(),
        isConnected: true,
        parentElement: null,
        children,
        textContent: text,
        style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
        get className() { return Array.from(classes).join(' '); },
        set className(val) {
          classes.clear();
          for (const c of String(val || '').split(/\s+/).filter(Boolean)) classes.add(c);
        },
        classList: {
          add: (...cs) => cs.forEach((c) => { classes.add(c); }),
          remove: (...cs) => cs.forEach((c) => { classes.delete(c); }),
          contains: (c) => classes.has(c),
        },
        get firstChild() { return children[0] || null; },
        get firstElementChild() { return children[0] || null; },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        hasAttribute(k) { return attrs.has(k); },
        removeAttribute(k) { attrs.delete(k); },
        appendChild(n) {
          if (n.parentElement && n.parentElement !== el) n.parentElement.removeChild?.(n);
          n.parentElement = el;
          children.push(n);
          return n;
        },
        insertBefore(n, ref) {
          if (n.parentElement && n.parentElement !== el) n.parentElement.removeChild?.(n);
          n.parentElement = el;
          const idx = ref ? children.indexOf(ref) : -1;
          if (idx >= 0) children.splice(idx, 0, n);
          else children.unshift(n);
          return n;
        },
        removeChild(n) {
          const idx = children.indexOf(n);
          if (idx >= 0) {
            children.splice(idx, 1);
            n.parentElement = null;
          }
        },
        remove() {
          el.parentElement?.removeChild?.(el);
          el.isConnected = false;
        },
        addEventListener() {},
        removeEventListener() {},
        closest(sel) {
          const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
          for (let cur = el; cur; cur = cur.parentElement) {
            if (parts.some((p) => matchesSimple(cur, p))) return cur;
          }
          return null;
        },
        querySelector(sel) {
          return el.querySelectorAll(sel)[0] || null;
        },
        querySelectorAll(sel) {
          const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
          const out = [];
          const walk = (node) => {
            for (const ch of node.children) {
              if (parts.some((p) => matchesSimple(ch, p))) out.push(ch);
              walk(ch);
            }
          };
          walk(el);
          return out;
        },
      };
      return el;
    }

    function matchesSimple(el, sel) {
      if (!el || !sel) return false;
      if (sel === 'button') return el.tagName === 'BUTTON';
      if (sel === '[role="menuitem"]' || sel === '[role="option"]') {
        return `[role="${el.getAttribute('role')}"]` === sel;
      }
      if (sel === '.ces-ag-section') return el.classList.contains('ces-ag-section');
      if (sel === '.ces-track') return el.classList.contains('ces-track');
      if (sel === '.ces-tick') return el.classList.contains('ces-tick');
      if (sel === '.ces-knob') return el.classList.contains('ces-knob');
      if (sel === '.agy-overlay') return el.classList.contains('agy-overlay');
      if (sel === '.ag-cs-orch-track') return el.classList.contains('ag-cs-orch-track');
      if (sel === '.ag-cs-model-glyph' || sel === '.ag-cs-panel-row-glyph') {
        return el.classList.contains(sel.slice(1));
      }
      if (sel === '[data-ag-cs-model-overlay]') return el.hasAttribute('data-ag-cs-model-overlay');
      if (sel === '[data-testid="model-selector-panel"]') return el.getAttribute('data-testid') === 'model-selector-panel';
      if (sel === '[data-testid="orchestrator-effort-bar"]') return el.getAttribute('data-testid') === 'orchestrator-effort-bar';
      if (sel === '[data-ces-model-selected="true"]') return el.getAttribute('data-ces-model-selected') === 'true';
      if (sel === 'canvas[data-orch-crystal-canvas="true"]') {
        return el.tagName === 'CANVAS' && el.getAttribute('data-orch-crystal-canvas') === 'true';
      }
      if (sel === '.ces-ag-effort-row:not([data-testid="orchestrator-effort-bar"])') {
        return el.classList.contains('ces-ag-effort-row') && el.getAttribute('data-testid') !== 'orchestrator-effort-bar';
      }
      if (sel === '.ces-ag-effort-row[data-ag-orch-p]') {
        return el.classList.contains('ces-ag-effort-row') && el.hasAttribute('data-ag-orch-p');
      }
      return false;
    }

    const root = makeFakeEl('html');
    root.setAttribute = (k, v) => htmlAttrs.set(k, String(v));
    root.getAttribute = (k) => (htmlAttrs.has(k) ? htmlAttrs.get(k) : null);
    root.hasAttribute = (k) => htmlAttrs.has(k);
    root.removeAttribute = (k) => htmlAttrs.delete(k);

    const overlay = makeFakeEl('div', {}, ['agy-overlay']);
    const panel = makeFakeEl('div', { 'data-testid': 'model-selector-panel', 'data-ces-orch-tunable': 'true' });
    const orchRow = makeFakeEl('div', {
      role: 'menuitem',
      'data-testid': 'model-selector-orchestrator',
      'data-ces-model-selected': 'true',
    }, [], 'Orchestrator Gemini 4 Neon');
    const section = makeFakeEl('div', {}, ['ces-ag-section']);
    const effortRow = makeFakeEl('div', {}, ['ces-ag-effort-row']);
    const track = makeFakeEl('div', {}, ['ces-track']);
    const knob = makeFakeEl('div', {}, ['ces-knob']);
    track.appendChild(knob);
    for (let i = 0; i < 3; i++) track.appendChild(makeFakeEl('div', {}, ['ces-tick']));
    let fill = '14px', observer, resize, bar, state;
    track.clientWidth = 220;
    track.style.getPropertyValue = k => k === '--ces-fill' ? fill : '';
    const prevMO = globalThis.MutationObserver, prevRO = globalThis.ResizeObserver;
    globalThis.MutationObserver = class {
      constructor(fn) { this.fire = fn; }
      observe(node, options) { observer = this; this.node = node; this.options = options; }
      disconnect() { this.node = null; }
    };
    globalThis.ResizeObserver = class {
      constructor(fn) { resize = fn; }
      observe() {}
      disconnect() {}
    };
    htmlAttrs.set('data-ag-cs-ambient', '0');
    const ctx = {
      save() {}, restore() {}, beginPath() {}, roundRect() {}, clip() {}, fillRect() {}, moveTo() {}, lineTo() {},
      stroke() {}, fill() {}, arc() {}, setTransform() {}, clearRect() {},
      createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
    };
    effortRow.appendChild(track);
    section.appendChild(effortRow);
    panel.appendChild(orchRow);
    panel.appendChild(section);
    overlay.appendChild(panel);
    root.appendChild(overlay);

    globalThis.document = {
      hidden: false,
      documentElement: root,
      createElement: (tag) => makeFakeEl(tag),
      querySelector: (sel) => root.querySelector(sel),
      querySelectorAll: (sel) => root.querySelectorAll(sel),
    };

    try {
      let composerRestyle = true;
      const ctl = modelGlyphMod.createModelGlyphCrystalController({
        animatedIcons: null,
        crystalPrismCore: {
          mountCrystalPrismBar(canvas, options) {
            state = options.getState;
            canvas.getContext = () => ctx;
            canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 212, height: 27 });
            bar = crystalCore.mountCrystalPrismBar(canvas, { ...options, force2D: true });
            return bar;
          },
        },
        isDestroyed: () => false,
        isComposerRestyleEnabled: () => composerRestyle,
        isZh: () => true,
        isDarkTheme: () => true,
        motionReduced: () => htmlAttrs.get('data-ag-cs-motion') === 'off',
        getMinFrameGapMs: () => 0,
        canMountRealCanvas: () => true,
        getLastPointerPos: () => ({ x: -9999, y: -9999 }),
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      });

      // When composerRestyle is enabled, both row glyph and crystal bar mount
      ctl.syncModelSelectorPanel({ isOrchestrator: true, tier: 'high' });
      assert.ok(orchRow.querySelector('.ag-cs-panel-row-glyph'), 'Row glyph mounts when composerRestyle is true');
      assert.equal(effortRow.getAttribute('data-ag-orch-p'), '1');

      assert.equal(observer.node, track);
      assert.deepEqual(observer.options, { attributes: true, attributeFilter: ['style'] });
      assert.equal(state().levels, 3);
      for (const [mode, gain] of [['standard', 0.75], ['subtle', 0], ['ultra', 1]]) {
        htmlAttrs.set('data-ag-cs-motion', mode);
        assert.equal(state().flowGain, gain);
      }
      assert.equal(bar.getDebugState().waking, true);
      assert.equal(bar.isIdle(), false);
      htmlAttrs.set('data-ag-cs-motion', 'subtle');
      bar.step(0.016);
      assert.equal(bar.isIdle(), true);
      resize([{ target: track.querySelector('canvas[data-orch-crystal-canvas="true"]'), contentRect: { width: 220, height: 28 } }]);
      assert.equal(bar.getDebugState().width, 220);
      const drawn = bar.getDebugState().drawCount;
      observer.fire();
      assert.equal(bar.getDebugState().drawCount, drawn, 'unrelated style writes do nothing');
      fill = 'calc(14px + (100% - 28px) * 0.5)';
      observer.fire();
      assert.equal(state().fillRatio, 0.5);
      assert.equal(bar.getDebugState().drawCount, drawn + 1, 'ambient=0 redraws synchronously on fill change');
      assert.equal(bar.isIdle(), false);
      for (let i = 0; i < 15; i++) bar.step(0.016);
      assert.equal(bar.isIdle(), true);
      assert.equal(bar.step(0.016), false);

      htmlAttrs.set('data-ag-cs-motion', 'off');
      const beforeOff = bar.getDebugState().drawCount;
      fill = '14px';
      observer.fire();
      assert.equal(bar.getDebugState().drawCount, beforeOff + 1);
      assert.equal(bar.isIdle(), true);
      assert.equal(bar.step(0.016), false);

      // Disabling composerRestyle clears row glyphs while keeping the Orchestrator crystal bar mounted
      composerRestyle = false;
      ctl.syncModelSelectorPanel({ isOrchestrator: true, tier: 'high' });
      assert.equal(orchRow.querySelector('.ag-cs-panel-row-glyph'), null, 'Row glyphs stay disabled and clear when composerRestyle is false');
      assert.equal(effortRow.getAttribute('data-ag-orch-p'), '1', 'Orchestrator slider still receives crystal prism overlay when composerRestyle is false');
      assert.equal(track.classList.contains('ag-cs-orch-track'), true);
      assert.ok(track.querySelector('canvas[data-orch-crystal-canvas="true"]'), 'Crystal prism canvas mounts on Orchestrator slider track');
      assert.equal(ctl.getActiveCrystalTrack(), track);

      // Turning effortSliderModule off tears down the crystal overlay cleanly
      htmlAttrs.set('data-ag-cs-effort-slider', 'off');
      ctl.syncModelSelectorPanel({ isOrchestrator: true, tier: 'high' });
      assert.equal(observer.node, null);
      assert.equal(effortRow.hasAttribute('data-ag-orch-p'), false);
      assert.equal(track.classList.contains('ag-cs-orch-track'), false);
      assert.equal(track.querySelector('canvas[data-orch-crystal-canvas="true"]'), null);
      assert.equal(panel.querySelector('[data-testid="orchestrator-effort-bar"]'), null);
      assert.equal(ctl.getActiveCrystalTrack(), null);

      // Re-enabling effortSliderModule while composerRestyle remains false remounts cleanly, and teardownCrystalMount (destroy) leaves zero residue
      htmlAttrs.set('data-ag-cs-effort-slider', 'auto');
      ctl.syncModelSelectorPanel({ isOrchestrator: true, tier: 'high' });
      assert.equal(orchRow.querySelector('.ag-cs-panel-row-glyph'), null);
      assert.equal(effortRow.getAttribute('data-ag-orch-p'), '1');
      assert.equal(ctl.getActiveCrystalTrack(), track);

      ctl.teardownCrystalMount();
      assert.equal(observer.node, null);
      assert.equal(effortRow.hasAttribute('data-ag-orch-p'), false);
      assert.equal(track.classList.contains('ag-cs-orch-track'), false);
      assert.equal(track.querySelector('canvas[data-orch-crystal-canvas="true"]'), null);
      assert.equal(panel.querySelector('[data-testid="orchestrator-effort-bar"]'), null);
      assert.equal(root.hasAttribute('data-ag-cs-model-menu'), false);
      assert.equal(overlay.hasAttribute('data-ag-cs-model-overlay'), false);
      assert.equal(ctl.getActiveCrystalTrack(), null);
    } finally {
      globalThis.document = prevDoc;
      globalThis.MutationObserver = prevMO;
      globalThis.ResizeObserver = prevRO;
    }
  });
});

describe("prism-rim-canvas", () => {
  // prism-rim-canvas 模块域单测：主输入框全周棱镜光 vs 问答卡/排队卡底边环境棱镜反射

  const require = createRequire(import.meta.url);
  const __filename = fileURLToPath(import.meta.url);
  const ROOT = path.resolve(path.dirname(__filename), '..');
  const { createPrismRimCanvasController } = require(path.join(ROOT, 'src/frontend/prism-rim-canvas.js'));

  function createMockRimDom() {
    const attrsOf = new WeakMap();
    const makeStyle = () => {
      const map = new Map();
      return {
        setProperty(k, v) { map.set(k, String(v)); },
        getPropertyValue(k) { return map.get(k) || ''; },
        removeProperty(k) { map.delete(k); },
      };
    };
    const makeCtx = () => {
      const ops = [];
      return {
        ops,
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        lineWidth: 1,
        strokeStyle: '',
        fillStyle: '',
        clearRect(...a) { ops.push(['clearRect', ...a]); },
        beginPath() {},
        roundRect(...a) { ops.push(['roundRect', ...a]); },
        moveTo() {},
        arcTo() {},
        closePath() {},
        save() { ops.push(['save']); },
        restore() { ops.push(['restore']); },
        clip() { ops.push(['clip']); },
        translate(...a) { ops.push(['translate', ...a]); },
        fillRect(...a) { ops.push(['fillRect', ...a]); },
        stroke() { ops.push(['stroke', this.lineWidth, this.globalAlpha, this.globalCompositeOperation]); },
        createRadialGradient(...a) {
          ops.push(['radial', ...a]);
          return { addColorStop() {} };
        },
        createLinearGradient(...a) {
          ops.push(['linear', ...a]);
          return { addColorStop() {} };
        },
      };
    };
    const boxes = [];
    const makeEl = (tag, attrs = {}, rect = { left: 100, top: 200, width: 400, height: 120, right: 500, bottom: 320 }) => {
      const am = new Map(Object.entries(attrs));
      const cls = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
      const kids = [];
      const ctx = tag === 'canvas' ? makeCtx() : null;
      const el = {
        tagName: tag.toUpperCase(),
        nodeType: 1,
        isConnected: true,
        width: 0,
        height: 0,
        style: makeStyle(),
        children: kids,
        parentElement: null,
        classList: {
          contains: (c) => cls.has(c),
          add: (...a) => a.forEach((c) => { cls.add(c); }),
          remove: (...a) => a.forEach((c) => { cls.delete(c); }),
        },
        getAttribute: (k) => (am.has(k) ? am.get(k) : null),
        setAttribute: (k, v) => {
          am.set(k, String(v));
          if (k === 'class') { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => { cls.add(c); }); }
        },
        removeAttribute: (k) => am.delete(k),
        hasAttribute: (k) => am.has(k),
        get firstElementChild() { return kids[0] || null; },
        get nextElementSibling() {
          const p = el.parentElement;
          if (!p) return null;
          const i = p.children.indexOf(el);
          return i >= 0 ? p.children[i + 1] || null : null;
        },
        appendChild(c) { c.parentElement = el; kids.push(c); return c; },
        remove() { el.isConnected = false; if (el.parentElement) { const i = el.parentElement.children.indexOf(el); if (i >= 0) el.parentElement.children.splice(i, 1); } },
        querySelector: (s) => (s === '.ag-cs-prism-rim-cv' ? kids.find((k) => k.className === 'ag-cs-prism-rim-cv') || null : null),
        getBoundingClientRect: () => rect,
        getContext: () => ctx,
        _ctx: ctx,
      };
      Object.defineProperty(el, 'className', {
        get: () => Array.from(cls).join(' '),
        set: (v) => { cls.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => { cls.add(c); }); },
      });
      attrsOf.set(el, am);
      return el;
    };
    const html = makeEl('html', { 'data-ag-cs-ambient': '1', 'data-ag-cs-motion': 'ultra', 'data-ag-cs-theme': 'dark' });
    const doc = {
      hidden: false,
      documentElement: html,
      createElement: (tag) => makeEl(tag),
      getElementById: () => null,
      querySelectorAll: (sel) => {
        if (sel.includes('data-ag-cs-prism-box="1"')) return boxes.filter((b) => b.getAttribute('data-ag-cs-prism-box') === '1');
        if (sel.includes('.ag-cs-prism-rim-cv')) return boxes.map((b) => b.querySelector('.ag-cs-prism-rim-cv')).filter(Boolean);
        return [];
      },
      addEventListener() {},
      removeEventListener() {},
    };
    return { doc, html, boxes, makeEl };
  }

  test('surface-composer-card 使用全周 prism rim，interaction-takeover-card 与 queued-messages-card 统一底边环境反射', () => {
    const { doc, boxes, makeEl } = createMockRimDom();
    const prevDoc = globalThis.document;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancel = globalThis.cancelAnimationFrame;
    const prevPerf = globalThis.performance;
    const rafs = [];
    let now = 100;

    globalThis.document = doc;
    globalThis.requestAnimationFrame = (cb) => { rafs.push(cb); return rafs.length; };
    globalThis.cancelAnimationFrame = () => {};
    globalThis.performance = { now: () => now };

    const composerCard = makeEl(
      'div',
      { class: 'surface-composer-card', 'data-ag-cs-prism-box': '1' },
      { left: 100, top: 760, width: 420, height: 96, right: 520, bottom: 856 }
    );
    const tkCard = makeEl(
      'div',
      { 'data-testid': 'interaction-takeover-card', class: 'agy-takeover-frame', 'data-ag-cs-prism-box': '1', 'data-ag-cs-prism-reflect': 'bottom' },
      { left: 100, top: 100, width: 420, height: 140, right: 520, bottom: 240 }
    );
    const queuedCard = makeEl(
      'div',
      { 'data-testid': 'queued-messages-card', 'data-ag-cs-prism-box': '1', 'data-ag-cs-prism-reflect': 'bottom' },
      { left: 100, top: 300, width: 420, height: 60, right: 520, bottom: 360 }
    );
    boxes.push(composerCard, tkCard, queuedCard);

    const ctl = createPrismRimCanvasController({
      isDestroyed: () => false,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      getAmbientIntensity: () => 1,
      getAccentTone: () => 'default',
      canMountRealCanvas: () => true,
      setAttrIfChanged: (el, k, v) => { if (el.getAttribute(k) !== v) el.setAttribute(k, v); },
      runGuardedMut: (fn) => fn(),
    });

    try {
      ctl.mountNewBoxes();
      // 1) 鼠标停留在问答卡底边附近（y=210，不命中下方 queued/composer）-> 问答卡走底边环境棱镜反射（lineWidth 1.15 + 0.46x 衰减 + destination-in 线性渐变裁切）
      ctl.onPointerMove({ clientX: 260, clientY: 210, target: tkCard });
      while (rafs.length) { now += 16; rafs.shift()(now); }

      const compCv = composerCard.querySelector('.ag-cs-prism-rim-cv');
      const tkCv = tkCard.querySelector('.ag-cs-prism-rim-cv');
      const qCv = queuedCard.querySelector('.ag-cs-prism-rim-cv');
      assert.ok(compCv && tkCv && qCv, '主输入框、问答卡与排队卡均应挂载 prism rim canvas');

      const tkStroke = tkCv._ctx.ops.find((op) => op[0] === 'stroke');
      assert.ok(tkStroke, '问答卡应绘制底边环境棱镜反射 stroke');
      assert.equal(tkStroke[1], 1.15, '问答卡底边反射线宽应保持 1.15');
      assert.ok(tkStroke[2] < 0.5, '问答卡底边反射应经 0.46x 克制衰减');
      assert.equal(tkCv._ctx.ops.some((op) => op[0] === 'linear'), true, '问答卡应启用底边反射 destination-in 线性裁切');

      // 2) 鼠标移动到排队卡底边（y=358）-> 排队卡保持一致底边反射（lineWidth 1.15 + destination-in 线性渐变裁切）
      qCv._ctx.ops.length = 0;
      ctl.onPointerMove({ clientX: 260, clientY: 358, target: queuedCard });
      while (rafs.length) { now += 16; rafs.shift()(now); }
      const qStroke = qCv._ctx.ops.find((op) => op[0] === 'stroke');
      assert.ok(qStroke, '排队卡应正常绘制底边反射 stroke');
      assert.equal(qStroke[1], 1.15, '排队卡底边反射线宽应保持 1.15');
      assert.equal(qCv._ctx.ops.some((op) => op[0] === 'linear'), true, '排队卡应保留底边反射 destination-in 线性裁切');

      // 3) 鼠标停留在主输入框边缘（y=770）-> 主输入框全周光框应全强度绘制，且不触发 destination-in 裁切
      compCv._ctx.ops.length = 0;
      ctl.onPointerMove({ clientX: 260, clientY: 770, target: composerCard });
      while (rafs.length) { now += 16; rafs.shift()(now); }
      const compOps = compCv._ctx.ops;
      const compStroke = compOps.find((op) => op[0] === 'stroke');
      assert.ok(compStroke, '鼠标在主输入框边缘时必须绘制全周棱镜边框 stroke');
      assert.equal(compStroke[1], 1.45, '主输入框全周棱镜边框线宽应为 1.45');
      assert.equal(compStroke[2], 1, '主输入框全周棱镜边框不应被底边反射 0.46x 衰减');
      assert.equal(compOps.some((op) => op[0] === 'linear'), false, '主输入框全周光框不得套用 destination-in 底边渐变裁切');
    } finally {
      ctl.teardown();
      globalThis.document = prevDoc;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancel;
      globalThis.performance = prevPerf;
    }

    // style.css 共享底边反射 canvas 样式与暗/浅双主题边缘质感契约
    const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    assert.ok(
      css.includes('& .surface-composer-card>.ag-cs-prism-rim-cv,& [data-ag-cs-prism-reflect="bottom"]>.ag-cs-prism-rim-cv{'),
      'style.css 必须为 [data-ag-cs-prism-reflect="bottom"] 卡片（含问答卡与排队卡）挂载共享 .ag-cs-prism-rim-cv 定位样式'
    );
    assert.ok(
      css.includes('& :is([data-testid="interaction-takeover-card"],.agy-takeover-frame){border-color:var(--border,var(--ag-cs-border-2))!important}'),
      'style.css 必须赋予暗色问答卡与输入框呼应的边缘质感'
    );
    assert.ok(
      css.includes('border-color:rgba(15,23,42,.11)!important;box-shadow:var(--_sp),0 1px 3px rgba(15,23,42,.06)'),
      'style.css 必须赋予浅色问答卡清晰的边缘高光与质感'
    );
  });

  test('同一 surface-composer-card 节点圆角从 28px 切换为 10px/14px/6px 时，markDirty 与 invalidateMetrics 均立即同步 roundRect 半径绝不锁死旧值', () => {
    const { doc, boxes, makeEl } = createMockRimDom();
    const prevDoc = globalThis.document;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancel = globalThis.cancelAnimationFrame;
    const prevPerf = globalThis.performance;
    const prevGcs = globalThis.getComputedStyle;
    const prevDpr = globalThis.devicePixelRatio;
    const rafs = [];
    let now = 100;
    let currentCornerPx = '28px';

    globalThis.document = doc;
    globalThis.requestAnimationFrame = (cb) => { rafs.push(cb); return rafs.length; };
    globalThis.cancelAnimationFrame = () => {};
    globalThis.performance = { now: () => now };
    globalThis.devicePixelRatio = 1;
    globalThis.getComputedStyle = (el) => ({
      borderTopLeftRadius: el === composerCard ? currentCornerPx : '10px',
    });

    const composerCard = makeEl(
      'div',
      { class: 'surface-composer-card', 'data-ag-cs-prism-box': '1' },
      { left: 100, top: 760, width: 420, height: 96, right: 520, bottom: 856 }
    );
    boxes.push(composerCard);

    const ctl = createPrismRimCanvasController({
      isDestroyed: () => false,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      getAmbientIntensity: () => 1,
      getAccentTone: () => 'default',
      canMountRealCanvas: () => true,
      setAttrIfChanged: (el, k, v) => { if (el.getAttribute(k) !== v) el.setAttribute(k, v); },
      runGuardedMut: (fn) => fn(),
    });

    try {
      ctl.mountNewBoxes();
      ctl.onPointerMove({ clientX: 260, clientY: 770, target: composerCard });
      while (rafs.length) { now += 16; rafs.shift()(now); }

      const readDrawnRoundRect = () => {
        const tr = compCv._ctx.ops.find((op) => op[0] === 'translate');
        const rr = compCv._ctx.ops.find((op) => op[0] === 'roundRect');
        assert.ok(tr && rr, '应包含 translate 与 roundRect 绘制指令');
        return [tr[1] + rr[1], tr[2] + rr[2], rr[3], rr[4], rr[5]];
      };

      const compCv = composerCard.querySelector('.ag-cs-prism-rim-cv');
      assert.ok(compCv, '主输入框应挂载 prism rim canvas');
      assert.equal(compCv.width, 422, 'w 应为 rect.width + ip(2)');
      assert.equal(compCv.height, 98, 'h 应为 rect.height + ip(2)');
      assert.deepEqual(readDrawnRoundRect(), [1, 1, 420, 96, 28], '初始 Chat 复用节点应按 28px 绘制');

      // 切回 Agent 模式：同一 DOM 节点圆角变为 10px，仅触发 markDirty() -> rfBox() 必须重读 readRad(box, 10)
      currentCornerPx = '10px';
      compCv._ctx.ops.length = 0;
      ctl.markDirty();
      ctl.onPointerMove({ clientX: 264, clientY: 770, target: composerCard });
      while (rafs.length) { now += 16; rafs.shift()(now); }
      assert.deepEqual(readDrawnRoundRect(), [1, 1, 420, 96, 10], 'markDirty() 重扫描后圆角必须立即同步为 10px，绝不滞留 28px');

      // 切换 cornerStyle=soft (14px) 并调用 invalidateMetrics()，无需移动鼠标也要直接刷新重绘
      currentCornerPx = '14px';
      compCv._ctx.ops.length = 0;
      ctl.invalidateMetrics();
      while (rafs.length) { now += 16; rafs.shift()(now); }
      assert.deepEqual(readDrawnRoundRect(), [1, 1, 420, 96, 14], 'invalidateMetrics() 应立即以 14px 同心重绘');

      // 切换 cornerStyle=sharp (6px) 并调用 invalidateMetrics()
      currentCornerPx = '6px';
      compCv._ctx.ops.length = 0;
      ctl.invalidateMetrics();
      while (rafs.length) { now += 16; rafs.shift()(now); }
      assert.deepEqual(readDrawnRoundRect(), [1, 1, 420, 96, 6], 'invalidateMetrics() 应立即以 6px 同心重绘');
    } finally {
      ctl.teardown();
      globalThis.document = prevDoc;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancel;
      globalThis.performance = prevPerf;
      globalThis.getComputedStyle = prevGcs;
      globalThis.devicePixelRatio = prevDpr;
    }

    // 验证 ui-runtime.js 监听 data-ag-prism-mode 与 data-ag-cs-corners 变更时均调用 invRim()
    const uiRt = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    assert.ok(uiRt.includes('data-ag-cs-corners'), 'ui-runtime.js ROOT_ATTR_FILTER 必须包含 data-ag-cs-corners');
    assert.match(
      uiRt,
      /if\s*\(an\s*===\s*'data-ag-prism-mode'\s*\|\|\s*an\s*===\s*'data-ag-cs-corners'\)\s*\{\s*invRim\(\);/,
      'ui-runtime.js 必须在 data-ag-prism-mode 或 data-ag-cs-corners 变更时立即调用 invRim()'
    );
  });

  test('prism-rim-canvas 事件驱动矩形与圆角缓存、setTimeout 限帧、空闲 display:none 消灭幽灵合成层', () => {
    const { doc, boxes, makeEl } = createMockRimDom();
    const prevDoc = globalThis.document;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancel = globalThis.cancelAnimationFrame;
    const prevPerf = globalThis.performance;
    const prevGcs = globalThis.getComputedStyle;
    const prevDpr = globalThis.devicePixelRatio;
    const prevRo = globalThis.ResizeObserver;
    const prevSetT = globalThis.setTimeout;
    const prevClrT = globalThis.clearTimeout;
    const prevBus = globalThis.__agDomBus;
    const prevPrismBus = globalThis.__agPrismDomBus;
    delete globalThis.__agDomBus;
    delete globalThis.__agPrismDomBus;

    const rafs = [];
    const timers = new Map();
    let timerSeq = 1;
    let now = 100;
    let gcsCalls = 0;
    let rectCalls = 0;
    let curRadius = '16px';
    let roCb = null;

    globalThis.document = doc;
    globalThis.requestAnimationFrame = (cb) => { rafs.push(cb); return rafs.length; };
    globalThis.cancelAnimationFrame = () => {};
    globalThis.performance = { now: () => now };
    globalThis.devicePixelRatio = 1;
    globalThis.getComputedStyle = () => { gcsCalls++; return { borderTopLeftRadius: curRadius }; };
    globalThis.ResizeObserver = class {
      constructor(cb) { roCb = cb; }
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    globalThis.setTimeout = (fn, ms) => { const id = timerSeq++; timers.set(id, { fn, ms }); return id; };
    globalThis.clearTimeout = (id) => { timers.delete(id); };

    const baseRect = { left: 100, top: 760, width: 420, height: 96, right: 520, bottom: 856 };
    const composerCard = makeEl('div', { class: 'surface-composer-card', 'data-ag-cs-prism-box': '1' }, baseRect);
    composerCard.getBoundingClientRect = () => { rectCalls++; return baseRect; };
    boxes.push(composerCard);

    let minGap = 0;
    const ctl = createPrismRimCanvasController({
      isDestroyed: () => false,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getMinFrameGapMs: () => minGap,
      getAmbientIntensity: () => 1,
      getAccentTone: () => 'default',
      canMountRealCanvas: () => true,
      setAttrIfChanged: (el, k, v) => { if (el.getAttribute(k) !== v) el.setAttribute(k, v); },
      runGuardedMut: (fn) => fn(),
    });

    try {
      // 1) 初始挂载 canvas 默认 display:none（0x0，绝不留幽灵合成层）
      ctl.mountNewBoxes();
      const cv = composerCard.querySelector('.ag-cs-prism-rim-cv');
      assert.ok(cv);
      assert.equal(cv.width, 0);
      assert.equal(cv.style.display, 'none', 'Initial 0x0 rim canvas must start with display:none');

      // 首次激活绘制恢复 display=''，仅读取 1 次 rect 与 1 次 borderRadius
      ctl.onPointerMove({ clientX: 260, clientY: 770, target: composerCard });
      while (rafs.length) { now += 16; rafs.shift()(now); }
      assert.equal(cv.style.display, '', 'Active paint must restore display=""');
      assert.ok(cv.width > 0 && cv.height > 0);
      const rectAfterInit = rectCalls;
      const gcsAfterInit = gcsCalls;

      // 2) 有 ResizeObserver 时，盒内连续移动跨过 >64ms 不再触发定时 getBoundingClientRect 或重复 getComputedStyle
      for (let i = 1; i <= 5; i++) {
        now += 80;
        ctl.onPointerMove({ clientX: 260 + i * 8, clientY: 770, target: composerCard });
        while (rafs.length) rafs.shift()(now);
      }
      assert.equal(rectCalls, rectAfterInit, 'Timed 64ms getBoundingClientRect must stay disabled when ResizeObserver is active');
      assert.equal(gcsCalls, gcsAfterInit, 'borderRadius must stay cached across frames without redundant getComputedStyle');

      // 3) 限帧等待期间走 setTimeout，不空转 requestAnimationFrame
      minGap = 20;
      now += 4;
      ctl.onPointerMove({ clientX: 330, clientY: 770, target: composerCard });
      assert.equal(rafs.length, 1);
      rafs.shift()(now); // < minGap -> schedules setTimeout, 0 extra rAF
      assert.equal(rafs.length, 0, 'Throttled frame must NOT spin schedRaf()');
      const gapEntry = [...timers.entries()].find(([, t]) => t.ms < 100);
      assert.ok(gapEntry, 'Throttled wait must arm short setTimeout');
      timers.delete(gapEntry[0]);
      now += 22;
      gapEntry[1].fn();
      assert.equal(rafs.length, 1, 'Gap timer expiration schedules single repaint rAF');
      rafs.shift()(now);
      minGap = 0;

      // 4) 移出远区并经历 1800ms 空闲收缩：0x0 清零并设 display:none，之后远区跨越 >1500ms 移动 0 rAF、0 rect
      ctl.onPointerMove({ clientX: 10, clientY: 10, target: doc.documentElement });
      while (rafs.length) { now += 16; rafs.shift()(now); }
      const idleEntry = [...timers.entries()].find(([, t]) => t.ms === 1800);
      assert.ok(idleEntry, 'Cleared rim must arm 1800ms VRAM reclamation timer');
      timers.delete(idleEntry[0]);
      idleEntry[1].fn();
      assert.equal(cv.width, 0);
      assert.equal(cv.height, 0);
      assert.equal(cv.style.display, 'none', 'Idle 0x0 shrink must set display:none to eliminate ghost compositor layer');

      now += 2500;
      for (let i = 0; i < 6; i++) {
        now += 400;
        ctl.onPointerMove({ clientX: 10 + i * 5, clientY: 10, target: doc.documentElement });
      }
      assert.equal(rafs.length, 0, 'farIdle past 1500ms must schedule 0 rAF');
      assert.equal(rectCalls, rectAfterInit, 'farIdle past 1500ms must trigger 0 getBoundingClientRect');

      // 5) ResizeObserver 通知后失效圆角与矩形缓存，再次移入立刻恢复 display='' 并读取新圆角
      curRadius = '12px';
      roCb([]);
      ctl.onPointerMove({ clientX: 280, clientY: 770, target: composerCard });
      while (rafs.length) { now += 16; rafs.shift()(now); }
      assert.equal(cv.style.display, '', 'Re-entering box after idle shrink must restore display=""');
      assert.ok(gcsCalls > gcsAfterInit, 'ResizeObserver must refresh cached borderRadius');
      assert.ok(rectCalls > rectAfterInit, 'ResizeObserver must refresh cached rect');
    } finally {
      ctl.teardown();
      globalThis.document = prevDoc;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancel;
      globalThis.performance = prevPerf;
      globalThis.getComputedStyle = prevGcs;
      globalThis.devicePixelRatio = prevDpr;
      globalThis.ResizeObserver = prevRo;
      globalThis.setTimeout = prevSetT;
      globalThis.clearTimeout = prevClrT;
      if (prevBus === undefined) delete globalThis.__agDomBus; else globalThis.__agDomBus = prevBus;
      if (prevPrismBus === undefined) delete globalThis.__agPrismDomBus; else globalThis.__agPrismDomBus = prevPrismBus;
    }
  });

  test('prism-rim-canvas 切页回流剪枝：侧边栏清 ptr、!ptrIn 零 getComputedStyle、mountNewBoxes 零空 rAF 与 markDirty(true) 延帧', () => {
    const { doc, boxes, makeEl } = createMockRimDom();
    const prevDoc = globalThis.document;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancel = globalThis.cancelAnimationFrame;
    const prevPerf = globalThis.performance;
    const prevGcs = globalThis.getComputedStyle;
    const prevDpr = globalThis.devicePixelRatio;

    const rafs = new Map();
    let rafSeq = 1;
    let cancelledIds = [];
    let now = 200;
    let gcsCalls = 0;

    globalThis.document = doc;
    globalThis.requestAnimationFrame = (cb) => { const id = rafSeq++; rafs.set(id, cb); return id; };
    globalThis.cancelAnimationFrame = (id) => { cancelledIds.push(id); rafs.delete(id); };
    globalThis.performance = { now: () => now };
    globalThis.devicePixelRatio = 1;
    globalThis.getComputedStyle = () => { gcsCalls++; return { borderTopLeftRadius: '18px' }; };

    const sidebarRow = makeEl('div', { 'data-testid': 'conversation-row-sidebar' }, { left: 0, top: 40, width: 220, height: 34, right: 220, bottom: 74 });
    sidebarRow.closest = (sel) => (String(sel).includes('conversation-row-sidebar') ? sidebarRow : null);
    const boxA = makeEl('div', { class: 'surface-composer-card', 'data-ag-cs-prism-box': '1' }, { left: 100, top: 760, width: 420, height: 96, right: 520, bottom: 856 });
    boxes.push(boxA);

    const ctl = createPrismRimCanvasController({
      isDestroyed: () => false,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      getAmbientIntensity: () => 1,
      getAccentTone: () => 'default',
      canMountRealCanvas: () => true,
      setAttrIfChanged: (el, k, v) => { if (el.getAttribute(k) !== v) el.setAttribute(k, v); },
      runGuardedMut: (fn) => fn(),
    });

    const drainRafs = () => {
      for (const [id, cb] of [...rafs.entries()]) { rafs.delete(id); { now += 16; cb(now); } }
    };

    try {
      // 1) 初始指针未进入：mountNewBoxes() 与 rescanNow() 均应触发 0 次 getComputedStyle 且不调度空 rAF
      ctl.mountNewBoxes();
      assert.equal(gcsCalls, 0, '!ptrIn 时 mountNewBoxes() 严禁触发 getComputedStyle');
      assert.equal(rafs.size, 0, '!ptrIn 且无高亮残余时 mountNewBoxes() 严禁调度空 rAF');

      ctl.rescanNow();
      assert.equal(gcsCalls, 0, '!ptrIn 时 rescanNow() 严禁触发 getComputedStyle');

      // 2) 指针移入侧边栏行：无条件将 ptr 重置为 (-9999, -9999)
      ctl.onPointerMove({ clientX: 260, clientY: 770, target: boxA });
      drainRafs();
      assert.equal(gcsCalls, 1, '指针进入后懒读取 1 次 borderTopLeftRadius');
      ctl.onPointerMove({ clientX: 60, clientY: 50, target: sidebarRow });
      assert.deepEqual(ctl.getLastPointerPos(), { x: -9999, y: -9999 }, '进入侧边栏后必须重置 ptr 为 (-9999, -9999)');
      drainRafs(); // 清空最后一帧高亮

      // 3) 切页挂载新输入框：!ptrIn 时 0 getComputedStyle 且 0 空 rAF
      boxes.length = 0;
      const boxB = makeEl('div', { class: 'surface-composer-card', 'data-ag-cs-prism-box': '1' }, { left: 100, top: 760, width: 420, height: 96, right: 520, bottom: 856 });
      boxes.push(boxB);
      const gcsBeforeSwap = gcsCalls;
      ctl.mountNewBoxes();
      assert.equal(gcsCalls, gcsBeforeSwap, '切页挂新盒体时 !ptrIn 必须触发 0 次 getComputedStyle');
      assert.equal(rafs.size, 0, '切页且无残余高亮时 mountNewBoxes() 必须调度 0 次 rAF');

      // 4) markDirty(true) 取消已有同帧 prismRaf 并顺延至下一帧
      ctl.onPointerMove({ clientX: 260, clientY: 770, target: boxB });
      assert.equal(rafs.size, 1, '指针移入应排队 1 个 prismRaf');
      const firstId = [...rafs.keys()][0];
      cancelledIds = [];
      ctl.markDirty(true);
      assert.ok(cancelledIds.includes(firstId), 'markDirty(true) 必须取消同帧挂起 prismRaf');
      assert.equal(rafs.size, 1, 'markDirty(true) 必须重排到下一帧 rAF');

      // 执行延后帧：懒补读 1 次 borderTopLeftRadius 并正常绘制
      drainRafs();
      assert.equal(gcsCalls, gcsBeforeSwap + 1, '延后帧绘制时应懒补读一次新盒体圆角并缓存');
    } finally {
      ctl.teardown();
      globalThis.document = prevDoc;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancel;
      globalThis.performance = prevPerf;
      globalThis.getComputedStyle = prevGcs;
      globalThis.devicePixelRatio = prevDpr;
    }
  });

  test('data-ag-cs-prism-reflect="top" 对称顶部同源棱镜反射：物理光学、6套accent/mono降权、动态挂载0ms拾取与移除零泄漏、CSS降级', () => {
    const { doc, html, boxes, makeEl } = createMockRimDom();
    const prevDoc = globalThis.document;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancel = globalThis.cancelAnimationFrame;
    const prevPerf = globalThis.performance;
    const prevDpr = globalThis.devicePixelRatio;
    const prevBus = globalThis.__agDomBus;
    const prevSync = globalThis.__agPrismRimSync;

    const rafs = [];
    let now = 100;
    let dark = true;
    let accent = 'follow';
    const observedSz = new Set();
    const unsubSzCalls = [];

    globalThis.document = doc;
    globalThis.requestAnimationFrame = (cb) => { rafs.push(cb); return rafs.length; };
    globalThis.cancelAnimationFrame = () => {};
    globalThis.performance = { now: () => now };
    globalThis.devicePixelRatio = 1;
    globalThis.__agDomBus = {
      getAdaptiveDprCap: () => 1.5,
      observeSize: (el) => {
        observedSz.add(el);
        return () => { observedSz.delete(el); unsubSzCalls.push(el); };
      },
    };

    // 先挂载主输入框（在周期表上方：y=260..356）
    const composerCard = makeEl(
      'div',
      { class: 'surface-composer-card', 'data-ag-cs-prism-box': '1' },
      { left: 100, top: 260, width: 640, height: 96, right: 740, bottom: 356 }
    );
    boxes.push(composerCard);

    const ctl = createPrismRimCanvasController({
      isDestroyed: () => false,
      isDarkTheme: () => dark,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      getAmbientIntensity: () => 1,
      getAccentTone: () => accent,
      canMountRealCanvas: () => true,
      setAttrIfChanged: (el, k, v) => { if (el.getAttribute(k) !== v) el.setAttribute(k, v); },
      runGuardedMut: (fn) => fn(),
    });

    const drainRafs = () => { while (rafs.length) { now += 16; rafs.shift()(now); } };

    try {
      assert.equal(typeof globalThis.__agPrismRimSync, 'function', '初始化后必须导出轻量只读 hook __agPrismRimSync');

      // 先建立活跃指针（停留在上方输入框中部 y=320）
      ctl.mountNewBoxes();
      ctl.onPointerMove({ clientX: 420, clientY: 320, target: composerCard });
      drainRafs();

      // 1) 动态挂载周期表节点（位于输入框下方 y=366..596），通过 __agPrismRimSync() 0ms 立即拾取并渲染（无需再动鼠标）
      const scaleOps = [];
      const gradStops = [];
      const origCreateEl = doc.createElement;
      doc.createElement = (tag) => {
        const el = origCreateEl(tag);
        if (tag === 'canvas' && el._ctx) {
          const origRadial = el._ctx.createRadialGradient;
          const origLinear = el._ctx.createLinearGradient;
          el._ctx.scale = (...a) => scaleOps.push(a);
          el._ctx.createRadialGradient = (...a) => {
            origRadial(...a);
            const stops = [];
            gradStops.push({ kind: 'radial', args: a, stops });
            return { addColorStop: (o, c) => stops.push([o, c]) };
          };
          el._ctx.createLinearGradient = (...a) => {
            origLinear(...a);
            const stops = [];
            gradStops.push({ kind: 'linear', args: a, stops });
            return { addColorStop: (o, c) => stops.push([o, c]) };
          };
        }
        return el;
      };

      const topCard = makeEl(
        'div',
        { class: 'ag-pp2d-shell', 'data-ag-cs-prism-box': '1', 'data-ag-cs-prism-reflect': 'top' },
        { left: 100, top: 366, width: 640, height: 230, right: 740, bottom: 596 }
      );
      boxes.push(topCard);
      globalThis.__agPrismRimSync();
      drainRafs();

      const topCv = topCard.querySelector('.ag-cs-prism-rim-cv');
      assert.ok(topCv, '动态挂载 reflect="top" 节点后 __agPrismRimSync() 必须 0ms 立即挂载 canvas');
      assert.equal(topCard.getAttribute('data-ag-cs-prism-cv'), '1');
      assert.equal(observedSz.has(topCard), true, '新节点必须立即纳入尺寸监听');

      const strokeInit = topCv._ctx.ops.find((op) => op[0] === 'stroke');
      assert.ok(strokeInit, '无需再次移动鼠标，挂载后首帧即应绘制顶缘棱镜彩线');
      assert.equal(strokeInit[1], 1.15, '顶缘反射线宽应为 1.15*dpr');
      assert.ok(Math.abs(strokeInit[2] - 0.46) < 0.001, `距顶<=150px 时 aR 应为 0.46，实得 ${strokeInit[2]}`);
      const trStroke = topCv._ctx.ops.find((op) => op[0] === 'translate');
      assert.equal(trStroke[2], -16, '顶缘棱镜渐变圆心 y 必须位于顶外 -16*dpr');
      assert.ok(scaleOps.length >= 1 && Math.abs(scaleOps[0][1] - 16 / (240 * 1.15 * 0.72)) < 0.01, '顶部环境光晕必须以 16*dpr 高度椭圆柔和漫射');
      assert.ok(gradStops.some((g) => g.kind === 'radial' && g.stops.some(([, c]) => String(c).includes('255,255,255'))), '暗室顶部环境光晕应为柔白');

      // 确认 destination-in 线性渐变自顶向下 (0, 0) -> (0, h)
      const linOp = topCv._ctx.ops.find((op) => op[0] === 'linear');
      assert.deepEqual(linOp, ['linear', 0, 0, 0, topCv.height], '顶缘反射必须用自顶向下 0->h 线性渐变裁切');

      // 2) 同主题连续水平移动鼠标 3 次 -> 渐变 100% 复用（0 新增渐变分配）
      const gradsAfterInit = gradStops.length;
      for (let i = 1; i <= 3; i++) {
        ctl.onPointerMove({ clientX: 280 + i * 80, clientY: 306, target: composerCard });
        drainRafs();
      }
      assert.equal(gradStops.length, gradsAfterInit, '顶缘反射连续移动鼠标必须 100% 复用缓存渐变');

      // 3) 距顶 150->340px 线性衰减校验（ly = -245 -> ot = 245 -> 衰减 0.5 -> aR = 0.23）
      topCv._ctx.ops.length = 0;
      ctl.onPointerMove({ clientX: 420, clientY: 366 - 245, target: composerCard });
      drainRafs();
      const strokeMid = topCv._ctx.ops.find((op) => op[0] === 'stroke');
      assert.ok(strokeMid && Math.abs(strokeMid[2] - 0.23) < 0.005, `距顶 245px 时 aR 应衰减至 ~0.23，实得 ${strokeMid?.[2]}`);

      // 4) 超出顶外 -340px（y = 366 - 350 = 16）-> 不命中、清空画布
      topCv._ctx.ops.length = 0;
      ctl.onPointerMove({ clientX: 420, clientY: 16, target: doc.documentElement });
      drainRafs();
      assert.equal(topCv._ctx.ops.some((op) => op[0] === 'stroke'), false, '超出顶外 -340px 时不得绘制');

      // 5) mono 降权 0.58 + 昼光柔蓝环境光晕校验
      accent = 'mono';
      dark = false;
      topCv._ctx.ops.length = 0;
      gradStops.length = 0;
      ctl.onPointerMove({ clientX: 420, clientY: 310, target: composerCard });
      drainRafs();
      const strokeMono = topCv._ctx.ops.find((op) => op[0] === 'stroke');
      assert.ok(strokeMono && Math.abs(strokeMono[2] - 0.46 * 0.58) < 0.002, `mono 模式 aR 应按 0.58 降权至 ~0.2668，实得 ${strokeMono?.[2]}`);
      assert.ok(gradStops.some((g) => g.kind === 'radial' && g.stops.some(([, c]) => String(c).includes('59,130,246'))), '昼光顶部环境光晕应为柔蓝 (59,130,246)');

      // 6) rimOff() 门控（motion=off）下 invalidateMetrics 立即回收画布，且后续移动指针 0 rAF 0 绘制
      html.setAttribute('data-ag-cs-motion', 'off');
      ctl.invalidateMetrics();
      assert.equal(topCv.width, 0, 'rimOff() 时 invalidateMetrics 必须将顶部反射画布收缩为 0x0');
      ctl.onPointerMove({ clientX: 430, clientY: 310, target: composerCard });
      assert.equal(rafs.length, 0, 'rimOff() 时指针移动不得调度 rAF');
      drainRafs();
      assert.equal(topCv.width, 0, 'rimOff() 时顶部反射画布必须保持 0x0');
      html.setAttribute('data-ag-cs-motion', 'ultra');

      // 7) 关闭开始移除 data-ag-cs-prism-box（节点仍在做抽屉收拢动画）-> __agPrismRimSync() 0ms 摘除 canvas 并释放尺寸监听，零残影零泄漏
      topCard.removeAttribute('data-ag-cs-prism-box');
      globalThis.__agPrismRimSync();
      assert.equal(topCard.querySelector('.ag-cs-prism-rim-cv'), null, '移除 data-ag-cs-prism-box 后必须 0ms 摘除 canvas 防收拢残影');
      assert.equal(topCard.hasAttribute('data-ag-cs-prism-cv'), false, '移除后必须清理 data-ag-cs-prism-cv');
      assert.equal(observedSz.has(topCard), false, '移除后必须同步解绑 bus.observeSize 零泄漏');
      assert.ok(unsubSzCalls.includes(topCard), '必须实际调用 observeSize 返回的清理函数');

      // 8) 再次动态挂回并通过 markDirty()（模拟 ui-runtime 监听 data-ag-pp-open="1"）也能 0ms 自动拾取
      topCard.setAttribute('data-ag-cs-prism-box', '1');
      ctl.markDirty();
      drainRafs();
      assert.ok(topCard.querySelector('.ag-cs-prism-rim-cv'), 'markDirty() 触发时必须立即拾取新挂入的 reflect="top" 节点');
    } finally {
      ctl.teardown();
      assert.equal(globalThis.__agPrismRimSync, undefined, 'teardown() 必须清除 __agPrismRimSync 零泄漏');
      globalThis.document = prevDoc;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancel;
      globalThis.performance = prevPerf;
      globalThis.devicePixelRatio = prevDpr;
      if (prevBus === undefined) delete globalThis.__agDomBus; else globalThis.__agDomBus = prevBus;
      if (prevSync !== undefined) globalThis.__agPrismRimSync = prevSync;
    }

    // style.css 对称降级与样式契约校验（100% ASCII，0 :has(）
    const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    assert.ok(
      css.includes('& [data-ag-cs-prism-reflect="top"]:not([data-ag-cs-prism-cv="1"])::before{') &&
        css.includes('clip-path:inset(0 0 52% 0);background:radial-gradient(240px circle at var(--ag-px,-9999px) -16px,var(--_ps));mask-image:linear-gradient(180deg,#000,#000000AD 22%,#0000 48%)'),
      'style.css 必须对称补齐 [data-ag-cs-prism-reflect="top"] 无 Canvas CSS 降级'
    );
    assert.ok(
      css.includes('& [data-ag-cs-prism-reflect="top"]>.ag-cs-prism-rim-cv,& .surface-composer-card>.ag-cs-prism-rim-cv,& [data-ag-cs-prism-reflect="bottom"]>.ag-cs-prism-rim-cv{'),
      'style.css 必须为 reflect="top" 挂载共享 .ag-cs-prism-rim-cv 定位样式且不破坏既有 bottom 选择器契约'
    );
    assert.ok(
      css.includes('html[data-ag-cs-style][data-ag-cs-composer="off"] [data-ag-cs-prism-reflect="top"]>.ag-cs-prism-rim-cv'),
      'style.css 必须在 composer="off" 时同步隐藏 top 反射 canvas'
    );
    assert.equal(css.includes(':has('), false, 'style.css 必须 0 :has(');
    assert.equal(Array.from(css).some((ch) => { const cc = ch.charCodeAt(0); return cc !== 9 && cc !== 10 && cc !== 13 && (cc < 32 || cc > 126); }), false, 'style.css 必须 100% ASCII');
  });
});

describe("hardware-tier-and-gradient-cache", () => {
  // N8 模块域单测：低配硬件零风控纯标准只读自适应档位 + PR #126 纯 A 类 2D 渐变缓存与离屏可见性

  const require = createRequire(import.meta.url);
  const ROOT = path.resolve(import.meta.dirname, '..');

  const cdp = require(path.join(ROOT, 'cdp.js'));
  const schema = require(path.join(ROOT, 'src', 'config', 'schema.cjs'));
  const { createCh1Templates } = require(path.join(ROOT, 'src', 'compiler', 'ch1-templates.cjs'));
  const domBusMod = require(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'));
  const crystalCore = require(path.join(ROOT, 'src/frontend/crystal-prism-core.js'));
  const { createPrismRimCanvasController } = require(path.join(ROOT, 'src/frontend/prism-rim-canvas.js'));

  function createMockBrowserSandbox({ navigator: navObj = {}, localStorageInit = null } = {}) {
    const attrs = new Map();
    const dataset = {};
    const lsStore = new Map(Object.entries(localStorageInit || {}));
    const localStorage = {
      getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
      setItem: (k, v) => { lsStore.set(String(k), String(v)); },
      removeItem: (k) => { lsStore.delete(String(k)); },
      _dump: () => Object.fromEntries(lsStore.entries()),
    };
    const makeNode = (tag) => {
      const m = new Map();
      const kids = [];
      const cls = new Set();
      const styleMap = new Map();
      const node = {
        nodeType: 1,
        tagName: String(tag).toUpperCase(),
        id: '',
        textContent: '',
        children: kids,
        parentNode: null,
        parentElement: null,
        isConnected: true,
        dataset: tag === 'html' ? dataset : {},
        style: {
          setProperty(k, v) { styleMap.set(k, String(v)); },
          getPropertyValue(k) { return styleMap.get(k) || ''; },
          removeProperty(k) { styleMap.delete(k); },
        },
        classList: {
          contains: (c) => cls.has(c),
          add: (...a) => a.forEach((c) => { cls.add(c); }),
          remove: (...a) => a.forEach((c) => { cls.delete(c); }),
        },
        setAttribute(k, v) {
          const s = String(v);
          if (tag === 'html') {
            attrs.set(k, s);
            if (k === 'data-ag-cs-perf-mode') dataset.agCsPerfMode = s;
          } else {
            m.set(k, s);
          }
        },
        getAttribute(k) {
          if (tag === 'html') return attrs.has(k) ? attrs.get(k) : null;
          return m.has(k) ? m.get(k) : null;
        },
        hasAttribute(k) { return tag === 'html' ? attrs.has(k) : m.has(k); },
        removeAttribute(k) {
          if (tag === 'html') {
            attrs.delete(k);
            if (k === 'data-ag-cs-perf-mode') delete dataset.agCsPerfMode;
          } else {
            m.delete(k);
          }
        },
        appendChild(c) { c.parentNode = c.parentElement = node; kids.push(c); return c; },
        remove() {
          node.isConnected = false;
          if (node.parentNode) {
            const i = node.parentNode.children.indexOf(node);
            if (i >= 0) node.parentNode.children.splice(i, 1);
            node.parentNode = node.parentElement = null;
          }
        },
        querySelector: () => null,
        querySelectorAll: () => [],
        closest: () => null,
        addEventListener() {},
        removeEventListener() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800 }),
        get lastElementChild() { return kids[kids.length - 1] || null; },
      };
      return node;
    };
    const html = makeNode('html');
    const head = makeNode('head');
    const body = makeNode('body');
    body.classList.add('monaco-workbench');
    html.appendChild(head);
    html.appendChild(body);
    const byIdMap = new Map();
    const doc = {
      hidden: false,
      readyState: 'complete',
      title: 'Antigravity',
      documentElement: html,
      head,
      body,
      adoptedStyleSheets: [],
      hasFocus: () => true,
      createElement(tag) {
        const n = makeNode(tag);
        return new Proxy(n, {
          set(t, prop, val) {
            t[prop] = val;
            if (prop === 'id' && val) byIdMap.set(String(val), t);
            return true;
          },
        });
      },
      createElementNS: (_ns, tag) => makeNode(tag),
      getElementById: (id) => byIdMap.get(String(id)) || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    };
    const sb = {
      document: doc,
      location: { href: 'vscode-file://vscode-app/index.html', pathname: '/' },
      navigator: { language: 'en-US', ...navObj },
      localStorage,
      devicePixelRatio: 2,
      innerWidth: 1440,
      innerHeight: 900,
      performance: { now: () => 1000 },
      CSSStyleSheet: class { replaceSync(css) { this.cssText = css; } },
      MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
      ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
      IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
      CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
      requestAnimationFrame: () => 1,
      cancelAnimationFrame() {},
      setTimeout: () => 1,
      clearTimeout() {},
      setInterval: () => 1,
      clearInterval() {},
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => true,
      console: { log() {}, warn() {}, error() {} },
      Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, Promise, RegExp, JSON, Proxy, Error, Float32Array, Uint8Array, Uint32Array, Uint8ClampedArray, Symbol,
    };
    doc.defaultView = sb;
    sb.window = sb;
    sb.globalThis = sb;
    return { sb, doc, html, localStorage };
  }

  test('detectLowEndHardware: 保守精准识别低配机、0 误伤 8核+/8GB+ 高端机、0 OS 探针与 0 隐私外发', () => {
    // 低配硬件命中
    assert.equal(domBusMod.detectLowEndHardware({ deviceMemory: 2, hardwareConcurrency: 4 }), true);
    assert.equal(domBusMod.detectLowEndHardware({ deviceMemory: 4, hardwareConcurrency: 8 }), true, '4GB RAM 必须判定低配');
    assert.equal(domBusMod.detectLowEndHardware({ deviceMemory: 4 }), true);
    assert.equal(domBusMod.detectLowEndHardware({ hardwareConcurrency: 4 }), true, '4 核且无明确 >=8GB 内存判定低配');
    assert.equal(domBusMod.detectLowEndHardware({ hardwareConcurrency: 2, deviceMemory: 0 }), true);
    assert.equal(domBusMod.detectLowEndHardware({ navigator: { deviceMemory: 4, hardwareConcurrency: 4 } }), true);
    assert.equal(domBusMod.detectLowEndHardware({ renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))' }), true);
    assert.equal(domBusMod.detectLowEndHardware({ glRenderer: 'llvmpipe (LLVM 15.0, 256 bits)' }), true);

    // 中高端 300Hz 机型与未知环境 100% 判定 false（绝不误伤）
    assert.equal(domBusMod.detectLowEndHardware({ hardwareConcurrency: 8, deviceMemory: 8 }), false);
    assert.equal(domBusMod.detectLowEndHardware({ hardwareConcurrency: 16, deviceMemory: 8 }), false);
    assert.equal(domBusMod.detectLowEndHardware({ hardwareConcurrency: 12, deviceMemory: 16 }), false);
    assert.equal(domBusMod.detectLowEndHardware({ hardwareConcurrency: 8 }), false);
    assert.equal(domBusMod.detectLowEndHardware({ hardwareConcurrency: 4, deviceMemory: 8 }), false, '明确 >=8GB RAM 时不因低核心数误伤');
    assert.equal(domBusMod.detectLowEndHardware({}), false, '空环境保守返回 false');
    assert.equal(domBusMod.detectLowEndHardware({ deviceMemory: -2, hardwareConcurrency: 'invalid' }), false);

    // 零隐私外发 / 零 OS 探针 / 零额外 WebGL 上下文 / 零 PR #126 掉帧误判逻辑
    const domBusSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'), 'utf8');
    const ch1TplSrc = fs.readFileSync(path.join(ROOT, 'src', 'compiler', 'ch1-templates.cjs'), 'utf8');
    for (const [name, src] of [['dom-bus.js', domBusSrc], ['ch1-templates.cjs', ch1TplSrc]]) {
      assert.equal(/\b(?:child_process|execSync|execFile|spawnSync|wmic|Get-CimInstance|Get-WmiObject|powershell|reg\.exe|WScript)\b/i.test(src), false, `${name} 严禁调用任何 OS/WMI/PS 探针`);
      assert.equal(/\b(?:fetch|XMLHttpRequest|sendBeacon|WebSocket)\s*\(/.test(src), false, `${name} 严禁网络外发任何硬件信息`);
      assert.equal(/getContext\s*\(\s*['"]webgl/i.test(src), false, `${name} 严禁新建额外 WebGL 上下文抢占槽位`);
      assert.equal(/localStorage\.setItem/.test(src), false, `${name} 严禁持久化写入任何硬件信息`);
      assert.equal(/\bfEmaDt\b/.test(src), false, `${name} 严禁引入 PR #126 30Hz 掉帧误判逻辑`);
    }
  });

  test('三端 Schema 默认值零改动 + isPerformanceModeExplicit / resolveEffectivePerformanceMode / resolvePerfModeAutoTag 契约', () => {
    // Schema 默认值绝对不变
    assert.equal(cdp.DEFAULT_CONFIG.performanceMode, 'balanced');
    assert.equal(cdp.DEFAULT_CONFIG.motionLevel, 'ultra');
    assert.equal(cdp.DEFAULT_CONFIG.targetFps, '180');

    // isPerformanceModeExplicit 精准区分显式与缺省/auto
    assert.equal(schema.isPerformanceModeExplicit(null), false);
    assert.equal(schema.isPerformanceModeExplicit({}), false);
    assert.equal(schema.isPerformanceModeExplicit({ palette: 'warm' }), false);
    assert.equal(schema.isPerformanceModeExplicit({ performanceMode: '' }), false);
    assert.equal(schema.isPerformanceModeExplicit({ performanceMode: 'auto' }), false);
    assert.equal(schema.isPerformanceModeExplicit({ performanceMode: 'balanced' }), true);
    assert.equal(schema.isPerformanceModeExplicit({ performanceMode: 'quality' }), true);
    assert.equal(schema.isPerformanceModeExplicit({ performanceMode: 'performance' }), true);
    assert.equal(schema.isPerformanceModeExplicit({ performanceMode: 'eco' }), true);

    // resolveEffectivePerformanceMode 纯函数判定
    const lowEnv = { deviceMemory: 4, hardwareConcurrency: 4 };
    const highEnv = { deviceMemory: 8, hardwareConcurrency: 16 };
    assert.equal(domBusMod.resolveEffectivePerformanceMode(undefined, { explicit: false, env: lowEnv }), 'performance');
    assert.equal(domBusMod.resolveEffectivePerformanceMode('balanced', { explicit: false, env: lowEnv }), 'performance');
    assert.equal(domBusMod.resolveEffectivePerformanceMode('auto', { explicit: false, env: lowEnv }), 'performance');
    assert.equal(domBusMod.resolveEffectivePerformanceMode('balanced', { explicit: false, env: highEnv }), 'balanced');
    assert.equal(domBusMod.resolveEffectivePerformanceMode('auto', { explicit: false, env: highEnv }), 'balanced');
    // 显式偏好 100% 优先，低配机也绝不覆盖
    assert.equal(domBusMod.resolveEffectivePerformanceMode('balanced', { explicit: true, env: lowEnv }), 'balanced');
    assert.equal(domBusMod.resolveEffectivePerformanceMode('quality', { explicit: true, env: lowEnv }), 'quality');
    assert.equal(domBusMod.resolveEffectivePerformanceMode('balanced', { explicit: false, savedMode: 'balanced', env: lowEnv }), 'balanced');
    assert.equal(domBusMod.resolveEffectivePerformanceMode('balanced', { explicit: false, savedMode: 'balanced', forceAuto: true, env: lowEnv }), 'performance');

    // 真实磁盘 config.json 识别（无文件 / 无 performanceMode 键 / 显式 balanced / 显式 auto）
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-n8-cfg-'));
    try {
      const tpl = createCh1Templates({
        rootDir: tmpDir,
        pluginVersion: cdp.PLUGIN_VERSION,
        readConfig: () => ({ ...cdp.DEFAULT_CONFIG }),
        resolveCurrentBundleCodeHash: () => 'test-hash',
        detectSystemUiLocale: () => 'en-US',
      });
      // 1) 无 config.json -> 自动默认 (1)
      assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }), 1);
      assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }, null), 1);
      // 2) 老配置 config.json 无 performanceMode 键 -> 自动默认 (1)
      fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ palette: 'warm' }), 'utf8');
      assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }), 1);
      assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }, null), 1);
      // 3) 用户显式写入 performanceMode: 'balanced' -> 锁定显式 (0)
      fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ palette: 'warm', performanceMode: 'balanced' }), 'utf8');
      assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }), 0);
      assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }, null), 0);
      // 4) 用户显式写入 performanceMode: 'auto' -> 显式自动 (2)
      fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ palette: 'warm', performanceMode: 'auto' }), 'utf8');
      assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }), 2);
      assert.equal(tpl.resolvePerfModeAutoTag({ ...cdp.DEFAULT_CONFIG }, null), 2);
      // 5) 部分显式补丁 { palette: 'warm', performanceMode: 'balanced' } -> 锁定显式 (0)
      assert.equal(tpl.resolvePerfModeAutoTag({ palette: 'warm', performanceMode: 'balanced' }), 0);
      assert.equal(tpl.resolvePerfModeAutoTag({ palette: 'warm' }), 1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('端到端 Ch1 注入与 configRefresh：低配机缺省自动 performance、高端机保持 balanced、显式偏好 100% 不被覆盖', () => {
    // 1) 低配机（4GB RAM / 4 核）+ 未显式配置 performanceMode -> 自动落 performance 档
    {
      const { sb, html, localStorage } = createMockBrowserSandbox({ navigator: { deviceMemory: 4, hardwareConcurrency: 4 } });
      const expr = cdp.buildInjectExpression({ palette: 'obsidian', language: 'en' }, { noDiskCache: true });
      const res = vm.runInNewContext(expr, sb);
      assert.equal(res.status, 'ok');
      assert.equal(sb.__agPrism.getState().cfg.performanceMode, 'performance');
      assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'performance');
      assert.equal(sb.__agPrismDomBus.getPerfCaps(null, sb.document).maxFps, 60);
      assert.equal(sb.__agPrismDomBus.getPerfCaps(null, sb.document).maxDpr, 1);
      assert.equal(sb.__agPrismDomBus.getPerfCaps(null, sb.document).disableHeavyBlur, true);
      // localStorage 不含任何硬件探针键
      const lsDump = JSON.stringify(localStorage._dump());
      assert.equal(/deviceMemory|hardwareConcurrency/i.test(lsDump), false);

      // 用户随后在设置面板显式点选 balanced -> 增量刷新立刻生效且绝不被低配机覆盖
      const refBalanced = cdp.buildConfigRefreshExpression({ performanceMode: 'balanced' });
      const r1 = vm.runInNewContext(refBalanced, sb);
      assert.equal(r1.refreshed, true);
      assert.equal(sb.__agPrism.getState().cfg.performanceMode, 'balanced');
      assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'balanced');

      // 用户切换为 quality -> 同样 100% 尊重
      const refQuality = cdp.buildConfigRefreshExpression({ performanceMode: 'quality' });
      const r2 = vm.runInNewContext(refQuality, sb);
      assert.equal(r2.refreshed, true);
      assert.equal(sb.__agPrism.getState().cfg.performanceMode, 'quality');
      assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'quality');

      sb.__agPrism.destroy();
    }

    // 2) 中高端机（16 核 / 8GB+）+ 相同缺省配置 -> 保持 balanced 满血默认档
    {
      const { sb, html } = createMockBrowserSandbox({ navigator: { deviceMemory: 8, hardwareConcurrency: 16 } });
      const expr = cdp.buildInjectExpression({ palette: 'obsidian', language: 'en' }, { noDiskCache: true });
      const res = vm.runInNewContext(expr, sb);
      assert.equal(res.status, 'ok');
      assert.equal(sb.__agPrism.getState().cfg.performanceMode, 'balanced');
      assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'balanced');
      assert.equal(sb.__agPrismDomBus.getPerfCaps(null, sb.document).maxFps, 180);
      assert.equal(sb.__agPrismDomBus.getPerfCaps(null, sb.document).disableHeavyBlur, false);
      sb.__agPrism.destroy();
    }

    // 3) 低配机 + 初始显式配置 performanceMode: 'balanced' / 'quality' -> 100% 尊重不被覆盖
    for (const explicitMode of ['balanced', 'quality']) {
      const { sb, html } = createMockBrowserSandbox({ navigator: { deviceMemory: 2, hardwareConcurrency: 2 } });
      const expr = cdp.buildInjectExpression({ palette: 'obsidian', language: 'en', performanceMode: explicitMode }, { noDiskCache: true });
      const res = vm.runInNewContext(expr, sb);
      assert.equal(res.status, 'ok');
      assert.equal(sb.__agPrism.getState().cfg.performanceMode, explicitMode, `低配机上显式配置 ${explicitMode} 不得被覆盖`);
      assert.equal(html.getAttribute('data-ag-cs-perf-mode'), explicitMode);
      sb.__agPrism.destroy();
    }
  });

  test('dom-bus 保守版 getAdaptiveDprCap 与安全版 observeViewportVisibility（基于 IntersectionObserver 离屏暂停）', () => {
    const ioInstances = [];
    class MockIO {
      constructor(cb, opts) {
        this.cb = cb;
        this.opts = opts;
        this.observed = new Set();
        this.disconnected = false;
        ioInstances.push(this);
      }
      observe(el) { this.observed.add(el); }
      unobserve(el) { this.observed.delete(el); }
      disconnect() { this.disconnected = true; this.observed.clear(); }
      emit(el, isIntersecting) { this.cb([{ target: el, isIntersecting }]); }
    }
    const attrs = new Map();
    const dataset = {};
    const html = {
      nodeType: 1,
      dataset,
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'data-ag-cs-perf-mode') dataset.agCsPerfMode = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); if (k === 'data-ag-cs-perf-mode') delete dataset.agCsPerfMode; },
    };
    const win = { IntersectionObserver: MockIO, addEventListener() {}, removeEventListener() {} };
    const doc = { documentElement: html, defaultView: win, addEventListener() {}, removeEventListener() {} };
    win.document = doc;

    const bus = domBusMod.createInstance(doc, win);
    // 高端机 balanced 不收紧 DPR
    const highEnv = { deviceMemory: 8, hardwareConcurrency: 12 };
    const low4gEnv = { deviceMemory: 4, hardwareConcurrency: 4 };
    const low2gEnv = { deviceMemory: 2, hardwareConcurrency: 2 };
    assert.equal(bus.getAdaptiveDprCap(1.5, highEnv), 1.5);
    assert.equal(bus.getAdaptiveDprCap(2, highEnv), 2);
    assert.equal(bus.getAdaptiveDprCap(0.75, highEnv), 0.75);
    // 低配机保守收紧
    assert.equal(bus.getAdaptiveDprCap(1.5, low4gEnv), 1.25);
    assert.equal(bus.getAdaptiveDprCap(1.5, low2gEnv), 1);
    // performance 档位强制封顶 <= 1
    bus.applyPerformanceMode('performance', doc, win);
    assert.equal(bus.getAdaptiveDprCap(2, highEnv), 1);

    // observeViewportVisibility 去重与离屏暂停清理
    const el = { nodeType: 1, addEventListener() {}, removeEventListener() {} };
    const states = [];
    const off = bus.observeViewportVisibility(el, (vis) => states.push(vis));
    assert.equal(ioInstances.length, 1);
    assert.equal(ioInstances[0].opts?.rootMargin, '0px');
    ioInstances[0].emit(el, true);
    ioInstances[0].emit(el, true); // 重复状态去重
    ioInstances[0].emit(el, false);
    ioInstances[0].emit(el, false); // 重复状态去重
    ioInstances[0].emit(el, true);
    assert.deepEqual(states, [true, false, true]);
    off();
    assert.equal(ioInstances[0].disconnected, true, '取消订阅后应断开闲置 IntersectionObserver');
    bus.dispose(doc, win);
  });

  test('crystal-prism-core 2D Canvas 渐变按尺寸/主题缓存复用，切换尺寸或主题时自动失效重建', () => {
    let linearCreated = 0;
    let radialCreated = 0;
    let isDark = true;
    let width = 220, height = 28;
    const bodyGradients = [];
    const ctx2d = {
      globalAlpha: 1,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      save() {},
      restore() {},
      translate() {},
      beginPath() {},
      roundRect() {},
      clip() {},
      fillRect() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      fill() {},
      stroke() {},
      arc() {},
      setTransform() {},
      clearRect() {},
      createLinearGradient(x, y, endX, endY) {
        linearCreated++;
        const stops = [];
        if (x === 0 && endY === 0) bodyGradients.push({ endX, stops });
        return { addColorStop(offset, color) { stops.push([offset, color]); } };
      },
      createRadialGradient() { radialCreated += 1; return { id: `rg-${radialCreated}`, addColorStop() {} }; },
    };
    const canvas = {
      width: 0,
      height: 0,
      getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
      getContext: (type) => (type === '2d' ? ctx2d : null),
    };

    const bar = crystalCore.mountCrystalPrismBar(canvas, {
      reduceMotion: false,
      force2D: true,
      getState: () => ({ isDark, prismStrength: 1, hideLock: true, fillRatio: 0.5, ambientIntensity: 1 }),
    });

    // 首帧（含悬停 + 唤醒扫光）：创建 base + slot + gloss + wake = 4 线性渐变，spot = 1 径向渐变
    bar.setPointerClient(100, 14);
    bar.wake();
    assert.equal(bar.step(0.05), true);
    assert.equal(linearCreated, 4, '首帧应创建 base/slot/gloss/wake 共 4 个缓存线性渐变');
    assert.equal(radialCreated, 1, '首帧应创建 1 个缓存径向渐变');

    // 连续 10 帧指针移动与动画更新（尺寸、主题未变）-> 严格 0 次新增渐变分配！
    for (let i = 0; i < 10; i++) {
      bar.setPointerClient(60 + i * 10, 14);
      assert.equal(bar.step(0.05), true);
    }
    assert.equal(linearCreated, 4, '同尺寸同主题连续重绘应 100% 命中线性渐变缓存（0 新增）');
    assert.equal(radialCreated, 1, '同尺寸同主题连续重绘应 100% 命中径向渐变缓存（0 新增）');

    // 切换主题（dark -> light）-> base/slot/gloss 3 个主题渐变自动失效重建
    isDark = false;
    assert.equal(bar.step(0.05), true);
    assert.equal(linearCreated, 7, '切换暗/浅主题后 base/slot/gloss 应自动失效重建');
    assert.equal(bar.step(0.05), true);
    assert.equal(linearCreated, 7, '主题切换后再次重绘继续命中缓存');

    // 改变画布高度（28 -> 36）-> base/slot/gloss 3 个尺寸相关渐变自动失效重建
    height = 36;
    assert.equal(bar.step(0.05), true);
    assert.equal(linearCreated, 10, '画布高度变化后 base/slot/gloss 应自动失效重建');
    assert.equal(bar.step(0.05), true);
    assert.equal(linearCreated, 10, '尺寸变化后再次重绘继续命中缓存');

    const beforeResize = bodyGradients.at(-1);
    width = 136;
    assert.equal(bar.step(0.05), true);
    assert.equal(bar.step(0.05), true);
    assert.equal(linearCreated, 11, '只改变宽度时应仅重建一次横向渐变');
    assert.equal(beforeResize.endX, 220);
    assert.deepEqual(bodyGradients.at(-1), { endX: 136, stops: beforeResize.stops });
    bar.dispose();
  });

  test('prism-rim-canvas 2D 渐变按尺寸/主题缓存复用、切换失效重建及低配 DPR 收紧', () => {
    const makeCtx = () => {
      const counts = { linear: 0, radial: 0 };
      return {
        counts,
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        lineWidth: 1,
        strokeStyle: '',
        fillStyle: '',
        clearRect() {},
        beginPath() {},
        moveTo() {},
        lineTo() {},
        arcTo() {},
        closePath() {},
        save() {},
        restore() {},
        clip() {},
        translate() {},
        fillRect() {},
        fill() {},
        stroke() {},
        createRadialGradient() { counts.radial += 1; return { addColorStop() {} }; },
        createLinearGradient() { counts.linear += 1; return { addColorStop() {} }; },
      };
    };
    const boxes = [];
    const makeEl = (tag, attrs = {}, rect = { left: 100, top: 100, width: 400, height: 80, right: 500, bottom: 180 }) => {
      const am = new Map(Object.entries(attrs));
      const cls = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
      const kids = [];
      const ctx = tag === 'canvas' ? makeCtx() : null;
      const el = {
        tagName: tag.toUpperCase(),
        nodeType: 1,
        isConnected: true,
        width: 0,
        height: 0,
        style: { setProperty() {}, removeProperty() {} },
        children: kids,
        parentElement: null,
        _rect: rect,
        classList: { contains: (c) => cls.has(c), add: (...a) => a.forEach((c) => { cls.add(c); }), remove: (...a) => a.forEach((c) => { cls.delete(c); }) },
        getAttribute: (k) => (am.has(k) ? am.get(k) : null),
        setAttribute: (k, v) => { am.set(k, String(v)); if (k === 'class') { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => { cls.add(c); }); } },
        removeAttribute: (k) => am.delete(k),
        hasAttribute: (k) => am.has(k),
        get firstElementChild() { return kids[0] || null; },
        get nextElementSibling() { const p = el.parentElement; if (!p) return null; const i = p.children.indexOf(el); return i >= 0 ? p.children[i + 1] || null : null; },
        appendChild(c) { c.parentElement = el; kids.push(c); return c; },
        remove() { el.isConnected = false; },
        querySelector: (s) => (s === '.ag-cs-prism-rim-cv' ? kids.find((k) => k.className === 'ag-cs-prism-rim-cv') || null : null),
        getBoundingClientRect: () => el._rect,
        getContext: () => ctx,
        _ctx: ctx,
      };
      Object.defineProperty(el, 'className', {
        get: () => Array.from(cls).join(' '),
        set: (v) => { cls.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => { cls.add(c); }); },
      });
      return el;
    };

    const html = makeEl('html', { 'data-ag-cs-ambient': '1', 'data-ag-cs-motion': 'ultra', 'data-ag-cs-theme': 'dark' });
    const doc = {
      hidden: false,
      documentElement: html,
      createElement: (t) => makeEl(t),
      getElementById: () => null,
      querySelectorAll: (sel) => {
        if (sel.includes('data-ag-cs-prism-box="1"')) return boxes.filter((b) => b.getAttribute('data-ag-cs-prism-box') === '1');
        if (sel.includes('.ag-cs-prism-rim-cv')) return boxes.map((b) => b.querySelector('.ag-cs-prism-rim-cv')).filter(Boolean);
        return [];
      },
      addEventListener() {},
      removeEventListener() {},
    };

    const prevDoc = globalThis.document;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancel = globalThis.cancelAnimationFrame;
    const prevPerf = globalThis.performance;
    const prevDpr = globalThis.devicePixelRatio;
    const prevBus = globalThis.__agDomBus;
    const rafs = [];
    let now = 100;
    let dark = true;

    globalThis.document = doc;
    globalThis.devicePixelRatio = 2;
    globalThis.requestAnimationFrame = (cb) => { rafs.push(cb); return rafs.length; };
    globalThis.cancelAnimationFrame = () => {};
    globalThis.performance = { now: () => now };
    globalThis.__agDomBus = {
      getAdaptiveDprCap: (base) => Math.min(base, 1), // 模拟低配机 DPR=1.0 收紧
    };

    const queuedCard = makeEl(
      'div',
      { 'data-testid': 'queued-messages-card', 'data-ag-cs-prism-box': '1', 'data-ag-cs-prism-reflect': 'bottom' },
      { left: 100, top: 200, width: 400, height: 60, right: 500, bottom: 260 }
    );
    // mirror 卡面积 > 120000（600x260=156000）且远离排队卡（top=700 > 260+280），避免被排队卡指针测试误触发
    const mirrorCard = makeEl(
      'div',
      { class: 'ag-cs-home-panel', 'data-ag-cs-prism-box': '1', 'data-ag-cs-prism-mirror': '1' },
      { left: 100, top: 700, width: 600, height: 260, right: 700, bottom: 960 }
    );
    boxes.push(queuedCard, mirrorCard);

    const ctl = createPrismRimCanvasController({
      isDestroyed: () => false,
      isDarkTheme: () => dark,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      getAmbientIntensity: () => 1,
      getAccentTone: () => 'default',
      canMountRealCanvas: () => true,
      setAttrIfChanged: (el, k, v) => { if (el.getAttribute(k) !== v) el.setAttribute(k, v); },
      runGuardedMut: (fn) => fn(),
    });

    try {
      ctl.mountNewBoxes();
      // 1) 排队卡：首帧创建 2 径向 + 1 线性渐变，且采用低配 DPR=1.0（width = 400 + pad 2 = 402）
      ctl.onPointerMove({ clientX: 250, clientY: 255, target: queuedCard });
      while (rafs.length) { now += 16; rafs.shift()(now); }
      const qCv = queuedCard.querySelector('.ag-cs-prism-rim-cv');
      assert.equal(qCv.width, 402, '低配 DPR 收紧到 1.0 时 canvas 物理宽度应按 1x 分配');
      assert.equal(qCv._ctx.counts.linear, 1);
      assert.equal(qCv._ctx.counts.radial, 2);

      // 连续 5 次移动鼠标 -> 0 次新增渐变分配
      for (let i = 1; i <= 5; i++) {
        ctl.onPointerMove({ clientX: 250 + i * 15, clientY: 255, target: queuedCard });
        while (rafs.length) { now += 16; rafs.shift()(now); }
      }
      assert.equal(qCv._ctx.counts.linear, 1, '排队卡连续移动鼠标应 100% 复用 destination-in 线性渐变');
      assert.equal(qCv._ctx.counts.radial, 2, '排队卡连续移动鼠标应 100% 复用径向渐变');

      // 切换浅色主题 -> 径向渐变失效重建，高度未变线性遮罩继续复用
      dark = false;
      ctl.onPointerMove({ clientX: 300, clientY: 255, target: queuedCard });
      while (rafs.length) { now += 16; rafs.shift()(now); }
      assert.equal(qCv._ctx.counts.radial, 4, '主题切换后排队卡径向渐变应自动失效重建');
      assert.equal(qCv._ctx.counts.linear, 1, '高度未变时纯黑 alpha 线性遮罩无需重建');

      // 改变高度 -> 线性遮罩自动失效重建
      queuedCard._rect = { left: 100, top: 200, width: 400, height: 90, right: 500, bottom: 290 };
      ctl.invalidateMetrics();
      ctl.onPointerMove({ clientX: 310, clientY: 285, target: queuedCard });
      while (rafs.length) { now += 16; rafs.shift()(now); }
      assert.equal(qCv._ctx.counts.linear, 2, '卡片高度变化后线性遮罩应自动失效重建');

      // 2) mirror 卡：保留局部裁剪 210px 柔光（每帧 1 次）同时缓存 240px 外框径向渐变（首帧 2 次，后续每移动仅 +1 次而非 +2 次；切换主题时重建外框缓存）
      const mCv = mirrorCard.querySelector('.ag-cs-prism-rim-cv');
      ctl.onPointerMove({ clientX: 300, clientY: 800, target: mirrorCard });
      while (rafs.length) { now += 16; rafs.shift()(now); }
      assert.equal(mCv._ctx.counts.radial, 2, 'mirror 卡首帧应创建局部柔光 + 外框共 2 个径向渐变');
      for (let i = 1; i <= 5; i++) {
        ctl.onPointerMove({ clientX: 300 + i * 20, clientY: 800, target: mirrorCard });
        while (rafs.length) { now += 16; rafs.shift()(now); }
      }
      assert.equal(mCv._ctx.counts.radial, 7, 'mirror 卡 5 次移动鼠标外框渐变 100% 命中缓存（仅局部柔光 +5，非 +10）');
      dark = true;
      ctl.onPointerMove({ clientX: 360, clientY: 800, target: mirrorCard });
      while (rafs.length) { now += 16; rafs.shift()(now); }
      assert.equal(mCv._ctx.counts.radial, 9, 'mirror 卡切换主题后外框径向渐变应自动失效重建（+1 柔光 +1 新外框）');
    } finally {
      ctl.teardown();
      globalThis.document = prevDoc;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancel;
      globalThis.performance = prevPerf;
      if (prevDpr === undefined) delete globalThis.devicePixelRatio; else globalThis.devicePixelRatio = prevDpr;
      if (prevBus === undefined) delete globalThis.__agDomBus; else globalThis.__agDomBus = prevBus;
    }
  });

  test('原生 C# / Swift 注入器对齐 N8 __pmAuto & resolveAutoBootPerfMode、configRefresh G.__agDomBus 兜底与代码签名口径一致', () => {
    const csSrc = fs.readFileSync(path.join(ROOT, 'installer', 'common', 'CdpClient.cs'), 'utf8');
    const swiftSrc = fs.readFileSync(path.join(ROOT, 'installer', 'macos', 'Common', 'CdpClient.swift'), 'utf8');
    const ch1TplSrc = fs.readFileSync(path.join(ROOT, 'src', 'compiler', 'ch1-templates.cjs'), 'utf8');
    const signDoc = fs.readFileSync(path.join(ROOT, 'docs', 'CODE_SIGNING_POLICY.md'), 'utf8');

    // 1) ch1-templates.cjs configRefresh 补齐 (W.__agDomBus || G.__agDomBus) 并在仅 globalThis.__agDomBus 存在时正常工作
    assert.ok(
      ch1TplSrc.includes('(W.__agDomBus || G.__agDomBus)?.resolveAutoBootPerfMode?.(cfg, W)'),
      'ch1-templates.cjs configRefresh must use (W.__agDomBus || G.__agDomBus) consistently with mount wrapper'
    );
    {
      const { sb, html } = createMockBrowserSandbox({ navigator: { deviceMemory: 4, hardwareConcurrency: 4 } });
      const expr = cdp.buildInjectExpression({ palette: 'obsidian', language: 'en', performanceMode: 'balanced' }, { noDiskCache: true });
      assert.equal(vm.runInNewContext(expr, sb).status, 'ok');
      assert.equal(sb.__agPrism.getState().cfg.performanceMode, 'balanced');
      // 模拟仅 globalThis.__agDomBus 可用的上下文：移除 window 侧引用但保留 globalThis.__agDomBus
      const isolatedWin = { ...sb, __agDomBus: undefined };
      const refSandbox = {
        ...sb,
        window: isolatedWin,
        globalThis: { ...sb, __agDomBus: sb.__agDomBus },
      };
      const refAuto = cdp.buildConfigRefreshExpression({ performanceMode: 'auto' });
      const refRes = vm.runInNewContext(refAuto, refSandbox);
      assert.equal(refRes.refreshed, true);
      assert.equal(sb.__agPrism.getState().cfg.performanceMode, 'performance');
      assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'performance');
      sb.__agPrism.destroy();
    }

    // 2) C# CdpClient.cs 与 Swift CdpClient.swift 均完整实现 __pmAuto 判定与首次注入/热刷新 resolveAutoBootPerfMode 调用
    assert.ok(csSrc.includes('public static int ResolvePerfModeAutoTag(string baseDir)'));
    assert.ok(csSrc.includes('nextCfg["__pmAuto"] = pmAuto;'));
    assert.ok(csSrc.includes('initCfg["__pmAuto"] = pmAuto;'));
    assert.ok(csSrc.includes('(window.__agDomBus || globalThis.__agDomBus)?.resolveAutoBootPerfMode?.(nextCfg, window)'));
    assert.ok(csSrc.includes('(window.__agDomBus || globalThis.__agDomBus)?.resolveAutoBootPerfMode?.(bootCfg, window)'));

    assert.ok(swiftSrc.includes('static func resolvePerfModeAutoTag(baseDir: String) -> Int'));
    assert.ok(swiftSrc.includes('nextCfg["__pmAuto"] = .int(Int64(pmAuto))'));
    assert.ok(swiftSrc.includes('initCfg["__pmAuto"] = .int(Int64(pmAuto))'));
    assert.ok(swiftSrc.includes('(window.__agDomBus || globalThis.__agDomBus)?.resolveAutoBootPerfMode?.(nextCfg, window)'));
    assert.ok(swiftSrc.includes('(window.__agDomBus || globalThis.__agDomBus)?.resolveAutoBootPerfMode?.(bootCfg, window)'));

    // 3) docs/CODE_SIGNING_POLICY.md 英文声明与中文及 README 口径 100% 统一
    assert.ok(
      signDoc.includes('is planned to be provided by [SignPath.io]'),
      'CODE_SIGNING_POLICY.md English notice must state "is planned to be provided by [SignPath.io]"'
    );
    assert.equal(
      /Free code signing for official Windows release binaries of \*\*Obsidian Prism\*\* is provided by/.test(signDoc),
      false
    );
  });
});

describe("home-ripple-165hz-smooth-sleep", () => {
  const require = createRequire(import.meta.url);
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const ROOT = path.resolve(__dirname, '..');

  const rippleCore = require(path.join(ROOT, 'src/frontend/ripple-core.js'));

  test('165Hz smooth GPU draw + 500ms idle texture upload throttling (-94% idle CPU/VRAM upload, immediate wave upload)', () => {
    assert.ok(
      rippleCore.RIPPLE.nebulaFrameMs > 15 && rippleCore.RIPPLE.nebulaFrameMs <= 30,
      `Expected nebulaFrameMs in (15, 30], got ${rippleCore.RIPPLE.nebulaFrameMs}`
    );
    assert.ok(
      rippleCore.RIPPLE.idleUploadMs >= 450,
      `Expected idleUploadMs >= 450ms for -94% idle upload throttle, got ${rippleCore.RIPPLE.idleUploadMs}`
    );

    let uploads = 0;
    let draws = 0;
    const gl = {
      VERTEX_SHADER: 35633, FRAGMENT_SHADER: 35632, COMPILE_STATUS: 35713, LINK_STATUS: 35714,
      COLOR_BUFFER_BIT: 16384, TRIANGLES: 4, TEXTURE_2D: 3553, TEXTURE0: 33984, TEXTURE1: 33985,
      RGBA: 6408, RGBA8: 32856, UNSIGNED_BYTE: 5121, LINEAR: 9729, NEAREST: 9728, CLAMP_TO_EDGE: 33071,
      TEXTURE_MIN_FILTER: 10241, TEXTURE_MAG_FILTER: 10240, TEXTURE_WRAP_S: 10242, TEXTURE_WRAP_T: 10243,
      isContextLost: () => false,
      createShader: () => ({}), shaderSource() {}, compileShader() {}, getShaderParameter: () => true,
      getShaderInfoLog: () => '', deleteShader() {}, createProgram: () => ({}), attachShader() {},
      linkProgram() {}, getProgramParameter: () => true, getProgramInfoLog: () => '', useProgram() {},
      deleteProgram() {}, getUniformLocation: (_p, n) => ({ n }), createTexture: () => ({}),
      deleteTexture() {}, activeTexture() {}, bindTexture() {}, texParameteri() {}, texStorage2D() {},
      texImage2D() {}, texSubImage2D() { uploads += 1; }, viewport() {},
      uniform1i() {}, uniform1f() {}, uniform2f() {}, uniform3f() {}, uniform4f() {},
      clearColor() {}, clear() {}, drawArrays() { draws += 1; }, getExtension: () => null,
    };
    const atlasCtx = { setTransform() {}, clearRect() {}, fillText() {}, font: '', fillStyle: '', textAlign: '', textBaseline: '' };
    const canvas = {
      width: 280, height: 150,
      ownerDocument: { hidden: false, createElement: () => ({ width: 1, height: 1, getContext: () => atlasCtx }) },
      getContext: (t) => (t === 'webgl2' ? gl : null),
    };
    const waves = rippleCore.createWaveField(40, 10, () => 0.5);
    const field = rippleCore.createGlyphField(canvas, 40, 10, waves);
    assert.equal(field.mode, 'webgl2');

    const pal = { dark: true, ink: [146, 148, 156], wave: [214, 218, 228], aura: null };
    let t = 1000;
    field.draw(t, pal, false);
    const baseUploads = uploads;
    const baseDraws = draws;
    for (let i = 0; i < 10; i++) {
      t += 36.36;
      field.draw(t, pal, false);
    }
    assert.equal(draws - baseDraws, 10, 'Every 36.36ms GPU frame at 165Hz must still draw smoothly via shader analytic breath/cloud');
    assert.ok(uploads - baseUploads <= 1, `Expected <= 1 idle texSubImage2D across 363ms, got ${uploads - baseUploads}`);

    // Disturbing a wave must immediately upload cell texture on the very next frame
    waves.disturb(10, 5);
    const preWaveUploads = uploads;
    field.draw(t + 16, pal, false);
    assert.equal(uploads - preWaveUploads, 1, 'Active wave frame must immediately upload cell texture');
    field.dispose();
  });

  test('mountBrandHorizonGlow honors explicit { width: 0, height: 0 } without reading clientWidth/clientHeight', () => {
    let layoutReads = 0;
    const cv = {
      width: 0, height: 0,
      get clientWidth() { layoutReads++; return 800; },
      get clientHeight() { layoutReads++; return 400; },
      getContext: () => null,
    };
    const glow = rippleCore.mountBrandHorizonGlow(cv, { width: 0, height: 0 });
    assert.equal(layoutReads, 0, 'mountBrandHorizonGlow must not read clientWidth/clientHeight when explicit 0 dimensions are passed');
    glow.dispose();
  });

  test('home-ripple-host pause-safe clock prevents time-teleport on wake and smoothly fades cursor aura before 0fps sleep', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/frontend/home-ripple-host.js'), 'utf8');
    let now = 5000;
    let rafSeq = 1;
    const rafs = new Map();
    const fieldTimestamps = [];
    const auraStrengths = [];
    const glowTimestamps = [];

    const fakeCanvas = {
      width: 1280, height: 720, style: {}, isConnected: true,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      getContext: () => null, setAttribute() {},
    };
    const fakeHome = {
      isConnected: true, style: {}, clientWidth: 1280, clientHeight: 720,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      insertBefore() {}, appendChild() {}, addEventListener() {}, removeEventListener() {},
      querySelector: () => null, setAttribute() {}, removeAttribute() {},
    };
    const makeHostEl = () => {
      const attrs = new Map();
      return {
        style: {}, isConnected: true, className: '', children: [],
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        hasAttribute(k) { return attrs.has(k); },
        removeAttribute(k) { attrs.delete(k); },
        appendChild(c) { this.children.push(c); return c; },
        insertBefore(c) { this.children.unshift(c); return c; },
        remove() { this.isConnected = false; },
      };
    };
    const fakeDoc = {
      hidden: false,
      documentElement: { getAttribute: () => 'obsidian', classList: { contains: () => false } },
      body: { classList: { contains: () => false } },
      createElement(tag) { return tag === 'canvas' ? { ...fakeCanvas } : makeHostEl(); },
      querySelector: (sel) => (sel.includes('agy-home') ? fakeHome : null),
      querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
    };
    const sb = {
      window: null, document: fakeDoc, performance: { now: () => now },
      requestAnimationFrame(cb) { const id = rafSeq++; rafs.set(id, cb); return id; },
      cancelAnimationFrame(id) { rafs.delete(id); },
      getComputedStyle: () => ({ color: 'rgb(220,220,220)', backgroundColor: 'rgb(14,15,20)', fontFamily: 'monospace', getPropertyValue: () => '' }),
      ResizeObserver: class { observe() {} disconnect() {} },
      setTimeout: () => 0, clearTimeout() {}, Math, Number, String, Boolean, Array, Object, Map, Set,
    };
    sb.window = sb; sb.globalThis = sb;
    vm.runInNewContext(src, sb);

    const ctl = sb.__agPrismHomeRippleHost.createHomeRippleController({
      rippleCore: {
        RIPPLE: { cellWidth: 16, cellHeight: 24 },
        parseCssColorToRgb: () => null,
        createWaveField: () => ({ advance() {}, active: () => false, disturb() {}, skimmer() {}, clear() {} }),
        createGlyphField: () => ({
          mode: 'webgl2', busy: () => false, needsDraw: () => false,
          draw(ts, pal) { fieldTimestamps.push(ts); auraStrengths.push(pal?.aura?.strength ?? 0); },
          invalidate() {}, setCalmZones() {}, dispose() {},
        }),
        mountBrandHorizonGlow: () => ({
          mode: 'webgl2', resize() {},
          draw(ts) { glowTimestamps.push(ts); },
          clear() {}, invalidate() {}, dispose() {},
        }),
      },
      isDestroyed: () => false, isAllowed: () => true, isDarkTheme: () => true, motionReduced: () => false,
      getMinFrameGapMs: () => 0, getAmbientIntensity: () => 1, getAccentTone: () => 'cobalt',
      setAttrIfChanged() {}, onPointerPressMascot() {},
    });

    const flush = () => {
      const cbs = [...rafs.values()];
      rafs.clear();
      for (const cb of cbs) cb(now);
    };

    ctl.sync(fakeHome);
    flush();
    now = 8000;
    ctl.getMount().onMove({ clientX: 400, clientY: 300, pointerType: 'mouse' });
    for (let i = 0; i < 80; i++) {
      now += 16.67;
      flush();
    }
    assert.equal(ctl.getMount().sleeping, true, 'Must sleep after 1200ms stationary pointer');
    assert.equal(auraStrengths[auraStrengths.length - 1], 0, 'Final resting frame before sleep must fade cursor aura smoothly to 0');
    assert.equal(auraStrengths.some((s) => s > 0.05 && s < 0.95), true, 'Cursor aura must fade smoothly instead of hard-snapping off');

    const tsBeforeSleep = fieldTimestamps[fieldTimestamps.length - 1];
    const glowBeforeSleep = glowTimestamps[glowTimestamps.length - 1];

    now += 12000;
    ctl.getMount().onMove({ clientX: 440, clientY: 320, pointerType: 'mouse' });
    now += 16;
    flush();

    const tsAfterWake = fieldTimestamps[fieldTimestamps.length - 1];
    const glowAfterWake = glowTimestamps[glowTimestamps.length - 1];
    assert.ok(tsAfterWake - tsBeforeSleep <= 20, `Glyph field animation clock must not teleport on wake (delta=${tsAfterWake - tsBeforeSleep}ms)`);
    assert.ok(glowAfterWake - glowBeforeSleep <= 20, `Horizon glow animation clock must not teleport on wake (delta=${glowAfterWake - glowBeforeSleep}ms)`);
    ctl.unmount();
  });

  test('home-ripple-host wake() stays idempotent when paused/reduced-motion while already sleeping (0 attribute flip)', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/frontend/home-ripple-host.js'), 'utf8');
    let attrChanges = 0;
    let reduced = false;
    const hostAttrs = new Map();
    const makeHostEl = () => ({
      style: {}, isConnected: true, className: '', children: [],
      setAttribute(k, v) { if (hostAttrs.get(k) !== String(v)) { hostAttrs.set(k, String(v)); attrChanges += 1; } },
      getAttribute(k) { return hostAttrs.has(k) ? hostAttrs.get(k) : null; },
      hasAttribute(k) { return hostAttrs.has(k); },
      removeAttribute(k) { if (hostAttrs.delete(k)) attrChanges += 1; },
      appendChild(c) { this.children.push(c); return c; },
      insertBefore(c) { this.children.unshift(c); return c; },
      remove() { this.isConnected = false; },
    });
    const fakeCanvas = { width: 800, height: 400, style: {}, isConnected: true, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 400 }), getContext: () => null, getAttribute: () => null, setAttribute() {}, removeAttribute() {} };
    const fakeHome = { isConnected: true, style: {}, clientWidth: 800, clientHeight: 400, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 400 }), insertBefore() {}, appendChild() {}, addEventListener() {}, removeEventListener() {}, querySelector: () => null, getAttribute: () => null, setAttribute() {}, removeAttribute() {} };
    const fakeDoc = {
      hidden: false,
      documentElement: { getAttribute: () => null, classList: { contains: () => false } },
      body: { classList: { contains: () => false } },
      createElement: (tag) => (tag === 'canvas' ? { ...fakeCanvas } : makeHostEl()),
      querySelector: (sel) => (sel.includes('agy-home') ? fakeHome : null),
      querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
    };
    const rafs = [];
    const sb = {
      window: null, document: fakeDoc, performance: { now: () => 1000 },
      requestAnimationFrame: (cb) => { rafs.push(cb); return rafs.length; },
      cancelAnimationFrame() {},
      getComputedStyle: () => ({ color: '#fff', backgroundColor: '#000', fontFamily: 'monospace', getPropertyValue: () => '' }),
      ResizeObserver: class { observe() {} disconnect() {} },
      setTimeout: () => 0, clearTimeout() {}, Math, Number, String, Boolean, Array, Object, Map, Set,
    };
    sb.window = sb; sb.globalThis = sb;
    vm.runInNewContext(src, sb);
    const ctl = sb.__agPrismHomeRippleHost.createHomeRippleController({
      rippleCore: {
        RIPPLE: { cellWidth: 16, cellHeight: 24 }, parseCssColorToRgb: () => null,
        createWaveField: () => ({ advance() {}, active: () => false, disturb() {}, skimmer() {} }),
        createGlyphField: () => ({ mode: '2d', busy: () => false, needsDraw: () => false, draw() {}, invalidate() {}, setCalmZones() {}, dispose() {} }),
        mountBrandHorizonGlow: () => ({ mode: '2d', resize() {}, draw() {}, clear() {}, invalidate() {}, dispose() {} }),
      },
      isDestroyed: () => false, isAllowed: () => true, isDarkTheme: () => true, motionReduced: () => reduced,
      getMinFrameGapMs: () => 0, getAmbientIntensity: () => 1, getAccentTone: () => 'cobalt',
      setAttrIfChanged(el, k, v) { if (el.getAttribute(k) !== String(v)) el.setAttribute(k, String(v)); },
      onPointerPressMascot() {},
    });
    ctl.sync(fakeHome);
    while (rafs.length) rafs.shift()(1016);
    reduced = true;
    ctl.getMount().wake();
    const flipsBefore = attrChanges;
    for (let i = 0; i < 5; i++) ctl.getMount().wake();
    assert.equal(attrChanges, flipsBefore, 'repeated wake() while paused/sleeping must perform 0 data-ripple-sleep attribute flips');
    ctl.unmount();
  });
});

describe("home-glow-decouple", () => {
  const require = createRequire(import.meta.url);
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const ROOT = path.resolve(__dirname, '..');

  const cdp = require(path.join(ROOT, 'cdp.js'));
  const { createConfigStore } = require(path.join(ROOT, 'src/config/store.cjs'));
  const homeRippleHost = require(path.join(ROOT, 'src/frontend/home-ripple-host.js'));

  const CJK_RE = /[\u4E00-\u9FFF\u3400-\u4DBF]/;

  function makeMiniEl(tag, doc) {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      style: {},
      dataset: {},
      clientWidth: 960,
      clientHeight: 600,
      width: 0,
      height: 0,
      parentNode: null,
      parentElement: null,
      children: [],
      ownerDocument: doc,
      get firstChild() { return this.children[0] || null; },
      get isConnected() {
        let cur = this;
        while (cur) {
          if (cur === doc.body || cur === doc.documentElement) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(child) {
        if (child.parentNode) child.remove();
        child.parentNode = this;
        child.parentElement = this;
        this.children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (child.parentNode) child.remove();
        child.parentNode = this;
        child.parentElement = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, child);
        else this.children.push(child);
        return child;
      },
      remove() {
        if (!this.parentNode) return;
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
        this.parentNode = null;
        this.parentElement = null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: this.clientWidth || 960, height: this.clientHeight || 600 };
      },
      querySelector(sel) {
        if (sel === '.agy-home' && this.className.includes('agy-home')) return this;
        for (const ch of this.children) {
          const hit = ch.querySelector(sel);
          if (hit) return hit;
        }
        return null;
      },
      querySelectorAll() { return []; },
      closest() { return null; },
      contains(node) {
        let cur = node;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      getContext() { return null; },
    };
    return el;
  }

  function createHomeEnv() {
    const doc = {
      hidden: false,
      documentElement: null,
      body: null,
      listeners: new Map(),
      createElement(tag) { return makeMiniEl(tag, doc); },
      addEventListener(t, fn) { if (!this.listeners.has(t)) this.listeners.set(t, new Set()); this.listeners.get(t).add(fn); },
      removeEventListener(t, fn) { this.listeners.get(t)?.delete(fn); },
      querySelector(sel) { return this.body.querySelector(sel); },
      querySelectorAll() { return []; },
    };
    doc.documentElement = makeMiniEl('html', doc);
    doc.body = makeMiniEl('body', doc);
    doc.documentElement.appendChild(doc.body);
    const home = makeMiniEl('div', doc);
    home.className = 'agy-home';
    doc.body.appendChild(home);
    return { doc, home };
  }

  test('Issue #149 schema, config.example.json, registry, and legacy config migration for homeGlow', () => {
    assert.ok(cdp.CONFIG_SCHEMA.homeGlow, 'CONFIG_SCHEMA must define homeGlow');
    assert.equal(cdp.CONFIG_SCHEMA.homeGlow.type, 'boolean');
    assert.equal(cdp.CONFIG_SCHEMA.homeGlow.default, true);
    assert.equal(cdp.DEFAULT_CONFIG.homeGlow, true);

    const example = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));
    assert.equal(example.homeGlow, true, 'config.example.json must expose homeGlow: true');

    const chSettings = cdp.findChannel('settings');
    assert.ok(chSettings.configKeys.includes('homeGlow'), 'Ch9 settings channel must watch homeGlow');

    // Legacy migration in store.cjs readConfig()
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-homeglow-'));
    const cfgPath = path.join(tmpDir, 'config.json');
    const store = createConfigStore({ configFile: cfgPath });
    try {
      // 1) Legacy config with homeRipple: false and missing homeGlow -> migrates homeGlow to false
      fs.writeFileSync(cfgPath, JSON.stringify({ homeRipple: false }), 'utf8');
      store.invalidateConfigCache();
      const migrated1 = store.readConfig();
      assert.equal(migrated1.homeRipple, false);
      assert.equal(migrated1.homeGlow, false);

      // 2) Legacy config with ripple: "off" and missing homeGlow -> migrates homeGlow to false
      fs.writeFileSync(cfgPath, JSON.stringify({ ripple: 'off' }), 'utf8');
      store.invalidateConfigCache();
      const migrated2 = store.readConfig();
      assert.equal(migrated2.homeRipple, false);
      assert.equal(migrated2.homeGlow, false);

      // 3) Explicit homeRipple: false + homeGlow: true -> preserves independent glow!
      fs.writeFileSync(cfgPath, JSON.stringify({ homeRipple: false, homeGlow: true }), 'utf8');
      store.invalidateConfigCache();
      const explicit = store.readConfig();
      assert.equal(explicit.homeRipple, false);
      assert.equal(explicit.homeGlow, true);

      // 4) Explicit homeRipple: true + homeGlow: false -> preserves ripple-only!
      fs.writeFileSync(cfgPath, JSON.stringify({ homeRipple: true, homeGlow: false }), 'utf8');
      store.invalidateConfigCache();
      const rippleOnly = store.readConfig();
      assert.equal(rippleOnly.homeRipple, true);
      assert.equal(rippleOnly.homeGlow, false);

      // 5) Single-key reconcileConfigAliases({ homeRipple: false }) must NOT fabricate homeGlow: false
      const patchReconciled = cdp.reconcileConfigAliases({ homeRipple: false });
      assert.equal(Object.prototype.hasOwnProperty.call(patchReconciled, 'homeGlow'), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('Issue #149 home-ripple-host independently controls homeGlow and homeRipple with zero idle/worker overhead', () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCaf = globalThis.cancelAnimationFrame;
    const prevRO = globalThis.ResizeObserver;
    const prevMO = globalThis.MutationObserver;
    const prevPerf = globalThis.performance;
    const prevWorker = globalThis.__agPrismRippleWorker;

    const { doc } = createHomeEnv();
    let nowMs = 1000;
    let rafSeq = 0;
    const rafQueue = [];
    const flushRaf = (ts = nowMs) => {
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const item of batch) if (!item.cancelled) item.fn(ts);
    };

    const counts = {
      createWaveField: 0,
      createGlyphField: 0,
      mountManagedField: 0,
      mountBrandHorizonGlow: 0,
      mountManagedGlow: 0,
      fieldDraws: 0,
      fieldDisposes: 0,
      glowDraws: 0,
      glowDisposes: 0,
      mascotPresses: 0,
    };

    const mockCore = {
      RIPPLE: { cellWidth: 20, cellHeight: 20 },
      parseCssColorToRgb: () => null,
      createWaveField() {
        counts.createWaveField += 1;
        return { active: () => false, disturb() {}, advance() {}, skimmer() {} };
      },
      createGlyphField() {
        counts.createGlyphField += 1;
        return {
          mode: '2d',
          draw() { counts.fieldDraws += 1; },
          invalidate() {},
          needsDraw: () => false,
          busy: () => false,
          dispose() { counts.fieldDisposes += 1; },
          resize() {},
          setCalmZones() {},
        };
      },
      mountBrandHorizonGlow(canvas) {
        counts.mountBrandHorizonGlow += 1;
        return {
          mode: '2d',
          resize(w, h) { canvas.width = Math.max(1, Math.round(w)); canvas.height = Math.max(1, Math.round(h)); },
          draw() { counts.glowDraws += 1; },
          clear() {},
          invalidate() {},
          setPaused() {},
          dispose() { counts.glowDisposes += 1; },
        };
      },
    };

    globalThis.__agPrismRippleWorker = {
      mountManagedField() {
        counts.mountManagedField += 1;
        return mockCore.createGlyphField();
      },
      mountManagedGlow(opts) {
        counts.mountManagedGlow += 1;
        return mockCore.mountBrandHorizonGlow(opts.getCanvas());
      },
    };

    globalThis.document = doc;
    globalThis.window = { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} };
    globalThis.requestAnimationFrame = (fn) => { const id = ++rafSeq; rafQueue.push({ id, fn, cancelled: false }); return id; };
    globalThis.cancelAnimationFrame = (id) => { const it = rafQueue.find((x) => x.id === id); if (it) it.cancelled = true; };
    globalThis.ResizeObserver = class { observe() {} disconnect() {} };
    globalThis.MutationObserver = class { observe() {} disconnect() {} };
    globalThis.performance = { now: () => nowMs };

    let allowRipple = false;
    let allowGlow = true;
    let ctl = null;
    try {
      ctl = homeRippleHost.createHomeRippleController({
        rippleCore: mockCore,
        isDestroyed: () => false,
        isAllowed: () => allowRipple,
        isGlowAllowed: () => allowGlow,
        isConvAllowed: () => false,
        getConvLevel: () => 'off',
        isDarkTheme: () => true,
        motionReduced: () => false,
        getMinFrameGapMs: () => 0,
        getAmbientIntensity: () => 1,
        getAccentTone: () => 'follow',
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
        onPointerPressMascot: () => { counts.mascotPresses += 1; },
      });

      // Mode 1: glow-only (homeRipple=false, homeGlow=true)
      ctl.sync();
      let rm = ctl.getMount();
      assert.ok(rm, 'glow-only must mount host');
      assert.equal(rm.canvas, null, 'glow-only must NOT create ripple canvas');
      assert.ok(rm.glowCanvas, 'glow-only must create brand-glow canvas');
      assert.equal(counts.createWaveField, 0, 'glow-only must NOT create wave field');
      assert.equal(counts.createGlyphField, 0, 'glow-only must NOT create glyph field');
      assert.equal(counts.mountManagedField, 0, 'glow-only must NOT start glyph worker');
      assert.equal(counts.mountManagedGlow, 1, 'glow-only mounts glow');

      flushRaf(nowMs);
      assert.ok(counts.glowDraws >= 1, 'glow-only must render bottom glow');
      assert.equal(counts.fieldDraws, 0, 'glow-only must never draw glyph field');

      // Settle past INTRO_MS -> sleeps cleanly and mouse move causes zero rAF wakeups
      nowMs += 2000;
      flushRaf(nowMs);
      assert.equal(rm.sleeping, true, 'glow-only must enter idle sleep after intro');
      const rafBeforeMove = rafSeq;
      rm.onMove({ clientX: 200, clientY: 200, target: rm.root });
      assert.equal(rafSeq, rafBeforeMove, 'glow-only mousemove must not schedule rAF');
      rm.onPress({ button: 0, clientX: 220, clientY: 220, target: rm.root });
      assert.equal(counts.mascotPresses, 1, 'glow-only click still notifies mascot');

      // Mode 2: hot toggle to ripple-only (homeRipple=true, homeGlow=false)
      allowRipple = true;
      allowGlow = false;
      ctl.sync();
      flushRaf(nowMs);
      rm = ctl.getMount();
      assert.ok(rm.canvas, 'ripple-only must create ripple canvas');
      assert.equal(rm.glowCanvas, null, 'ripple-only must remove brand-glow canvas');
      assert.equal(counts.glowDisposes, 1, 'ripple-only must dispose previous glow');
      assert.equal(counts.createWaveField, 1, 'ripple-only creates wave field');
      assert.equal(counts.createGlyphField, 1, 'ripple-only creates glyph field');
      flushRaf(nowMs + 40);
      assert.ok(counts.fieldDraws >= 1, 'ripple-only must render glyph field');

      // Mode 3: hot toggle to both on (homeRipple=true, homeGlow=true)
      allowRipple = true;
      allowGlow = true;
      ctl.sync();
      flushRaf(nowMs + 80);
      rm = ctl.getMount();
      assert.ok(rm.canvas && rm.glowCanvas, 'both-on must have both canvases');
      assert.equal(counts.mountManagedGlow, 2, 'both-on remounts glow');

      // Mode 4: both off -> complete unmount (0 DOM, 0 resources)
      allowRipple = false;
      allowGlow = false;
      ctl.sync();
      assert.equal(ctl.getMount(), null, 'both-off must completely unmount');
      assert.equal(doc.querySelector('.ag-cs-ripple-host'), null, 'both-off removes host DOM');

      // Backward compat: omitting isGlowAllowed follows isAllowed
      let legacyOn = true;
      const legacyCtl = homeRippleHost.createHomeRippleController({
        rippleCore: mockCore,
        isDestroyed: () => false,
        isAllowed: () => legacyOn,
        isConvAllowed: () => false,
        getConvLevel: () => 'off',
        isDarkTheme: () => true,
        motionReduced: () => false,
        getMinFrameGapMs: () => 0,
        getAmbientIntensity: () => 1,
        getAccentTone: () => 'follow',
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      });
      legacyCtl.sync();
      assert.ok(legacyCtl.getMount()?.canvas && legacyCtl.getMount()?.glowCanvas, 'omitted isGlowAllowed follows isAllowed=true');
      legacyOn = false;
      legacyCtl.sync();
      assert.equal(legacyCtl.getMount(), null, 'omitted isGlowAllowed unmounts when isAllowed=false');
      legacyCtl.unmount();
    } finally {
      ctl?.unmount();
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCaf;
      globalThis.ResizeObserver = prevRO;
      globalThis.MutationObserver = prevMO;
      globalThis.performance = prevPerf;
      if (prevWorker === undefined) delete globalThis.__agPrismRippleWorker;
      else globalThis.__agPrismRippleWorker = prevWorker;
    }
  });

  test('Issue #149 4-locale i18n copy (0 CJK in non-CJK) and settings-panel homeGlow toggle row', () => {
    const i18nLocales = require(path.join(ROOT, 'src/frontend/i18n-locales.js'));
    const i18nCore = require(path.join(ROOT, 'src/frontend/i18n-core.js'));
    const settingsPanel = require(path.join(ROOT, 'src/frontend/settings-panel.js'));

    const langs = ['zh-CN', 'en', 'ja', 'de'];
    const nonCjk = new Set(['en', 'de']);
    for (const lang of langs) {
      const s = i18nLocales.getUiStrings(lang);
      assert.ok(s?.setHomeGlowTitle, `${lang} missing setHomeGlowTitle`);
      assert.ok(s?.setHomeGlowDesc, `${lang} missing setHomeGlowDesc`);
      if (nonCjk.has(lang)) {
        assert.equal(CJK_RE.test(s.setHomeGlowTitle), false, `${lang} title must have 0 CJK`);
        assert.equal(CJK_RE.test(s.setHomeGlowDesc), false, `${lang} desc must have 0 CJK`);
      }
    }

    // Verify settings-panel presets & ui-runtime integration
    const spSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/settings-panel.js'), 'utf8');
    assert.ok(spSrc.includes('homeGlow: S_T'), 'settings-panel.js schema must include homeGlow: S_T');
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    assert.ok(uiSrc.includes("'homeGlow'"), 'ui-runtime.js must include homeGlow in BT_KEYS');
    assert.ok(uiSrc.includes('isGlowAllowed:'), 'ui-runtime.js must pass isGlowAllowed to home-ripple-host');

    // Verify settings-panel renders homeGlow row directly inside effects card and persists changes
    const { createSettingsMiniDom } = require('./helpers/mini-dom.mjs');
    const { doc, dialog, panel } = createSettingsMiniDom();
    panel.className = 'p-6';
    const origQsa = doc.querySelectorAll.bind(doc);
    doc.querySelectorAll = (s) => (s === '[role="dialog"] h2' ? dialog.querySelectorAll('h2') : origQsa(s));
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const fakeWin = { document: doc };
    doc.defaultView = fakeWin;
    globalThis.document = doc;
    globalThis.window = fakeWin;
    const saved = [];
    const cfg = { ...settingsPanel.getDefaultSettingsPatch(), homeRipple: true, homeGlow: true, motionLevel: 'ultra', homeLayout: 'studio', language: 'en' };
    try {
      const syncPanel = () => settingsPanel.mountOrSyncSettingsSection({
        version: '1.0.8',
        lazyFold: false,
        getLang: () => cfg.language,
        uiText: (l) => i18nLocales.getUiStrings(l),
        isZh: () => false,
        i18nCore,
        formatSettingsSummary: () => 'summary',
        resolveSettingRowActiveValue: (k) => cfg[k],
        isSettingButtonMatch: (k, valJson, cur) => JSON.stringify(cur) === valJson,
        saveSetting: (k, v) => { cfg[k] = v; saved.push([k, v]); },
        saveSettingsBatch: (p) => Object.assign(cfg, p),
        getThoughtTranslateMode: () => 'off',
        handledGroupClicks: new WeakSet(),
        runSettingsGroupGlide: () => {},
        runGuardedMut: (fn) => fn(),
      });
      syncPanel();
      const sec = doc.getElementById('ag-cs-settings-sec');
      const glowRow = sec.querySelector('[data-ag-cs-row="homeGlow"]');
      assert.ok(glowRow, 'homeGlow row must be rendered in settings panel');
      const grp = glowRow.querySelector('.ag-cs-seg-group');
      assert.equal(grp.getAttribute('data-switch-on'), '1');
      const offBtn = glowRow.querySelector('button[data-ag-cs-ext-role="off"]');
      assert.ok(offBtn, 'homeGlow row must expose off switch button');

      offBtn.click();
      assert.deepEqual(saved, [['homeGlow', false]]);

      cfg.motionLevel = 'off';
      syncPanel();
      assert.equal(glowRow.getAttribute('data-ag-cs-dimmed'), '1');
      assert.equal(glowRow.style.opacity, '0.55');
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    }
  });
});

