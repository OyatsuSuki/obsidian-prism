(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./vial-shader.js"));
  } else {
    root.__agVial2d = factory(root.__agVialShader);
  }
})(typeof globalThis !== "undefined" ? globalThis : window, function (S) {
  "use strict";
  const { TUBE_X, TUBE_OUT_R, TUBE_IN_R, LIP_Y, TOP_OUT, HEM_Y, FLOOR_OUT, FLOOR_IN, RC_OUT, RC_IN } = S;

  function traceClosedCapsule(ctx, cx, rSide, topY, botY, rTop, rBot) {
    const rt = Math.max(0, Math.min(rTop, rSide));
    const rb = Math.max(0, Math.min(rBot, rSide));
    const leftX = cx - rSide;
    const rightX = cx + rSide;
    ctx.beginPath();
    ctx.moveTo(leftX + rt, topY);
    ctx.lineTo(rightX - rt, topY);
    ctx.arcTo(rightX, topY, rightX, topY + rt, rt);
    ctx.lineTo(rightX, botY - rb);
    ctx.arcTo(rightX, botY, rightX - rb, botY, rb);
    ctx.lineTo(leftX + rb, botY);
    ctx.arcTo(leftX, botY, leftX, botY - rb, rb);
    ctx.lineTo(leftX, topY + rt);
    ctx.arcTo(leftX, topY, leftX + rt, topY, rt);
    ctx.closePath();
  }

  function traceCapsuleColumn(ctx, cx, rSide, topLeftY, topRightY, floorY, rCorner) {
    const rc = Math.max(0, Math.min(rCorner, rSide));
    const leftX = cx - rSide;
    const rightX = cx + rSide;
    const cornerStartL = Math.max(topLeftY, floorY - rc);
    const cornerStartR = Math.max(topRightY, floorY - rc);
    ctx.beginPath();
    ctx.moveTo(leftX, topLeftY);
    ctx.lineTo(leftX, cornerStartL);
    ctx.arcTo(leftX, floorY, leftX + rc, floorY, rc);
    ctx.lineTo(rightX - rc, floorY);
    ctx.arcTo(rightX, floorY, rightX, cornerStartR, rc);
    ctx.lineTo(rightX, topRightY);
    ctx.closePath();
  }

  function formatTickTokens(v) {
    if (v >= 1e6) {
      const m = v / 1e6;
      return `${Number.isInteger(m) ? m : m.toFixed(1).replace(/\.0$/, '')}M`;
    }
    if (v >= 1e3) {
      const k = Math.round(v / 100) / 10;
      return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
    }
    return String(Math.round(v));
  }

  // 右侧 512K 动态激光微刻标尺（浅色加深为清晰石板蓝灰 rgba(30, 41, 59, 0.62)）
  const drawScaleMarks = (ctx, st, curFill) => {
      const isDark = Boolean(st.isDark);
      const maxTok = Number(st.maxTokens) > 0 ? Number(st.maxTokens) : 512000;
      const tickX = TUBE_X + TUBE_OUT_R + 2.4;
      const topChamber = LIP_Y + 8;
      const botChamber = HEM_Y + 14;
      const hChamber = botChamber - topChamber;

      ctx.save();
      ctx.font = '500 9px "JetBrains Mono", "Google Sans Mono", ui-monospace, SFMono-Regular, monospace';
      ctx.textBaseline = 'middle';

      for (const subFrac of [0.125, 0.375, 0.625, 0.875]) {
        const sy = Math.round(botChamber - subFrac * hChamber);
        ctx.fillStyle = isDark ? 'rgba(168, 190, 224, 0.18)' : 'rgba(30, 41, 59, 0.24)';
        ctx.fillRect(tickX, sy - 0.4, 2.0, 0.85);
      }

      const tone = st.accentTone || 'cobalt';
      const activeCols =
        tone === 'mono'
          ? isDark ? ['#71717A', '#A1A1AA', '#E4E4E7'] : ['#3F3F46', '#52525B', '#71717A']
          : tone === 'amber'
            ? isDark ? ['#B45309', '#D97706', '#FBBF24'] : ['#92400E', '#B45309', '#D97706']
            : tone === 'iris'
              ? isDark ? ['#6D28D9', '#8B5CF6', '#C4B5FD'] : ['#5B21B6', '#7C3AED', '#9333EA']
              : [isDark ? '#2A6EE8' : '#1D4ED8', isDark ? '#3186FF' : '#2563EB', isDark ? '#5CC6FC' : '#0284C7'];
      const majorSpecs = [
        { frac: 0.25, label: formatTickTokens(maxTok * 0.25), activeCol: activeCols[0] },
        { frac: 0.5, label: formatTickTokens(maxTok * 0.5), activeCol: activeCols[1] },
        { frac: 0.75, label: formatTickTokens(maxTok * 0.75), activeCol: activeCols[2] },
      ];
      for (const item of majorSpecs) {
        const ty = Math.round(botChamber - item.frac * hChamber);
        const reached = curFill >= item.frac - 0.012;
        const lineCol = reached
          ? st.critical
            ? isDark ? '#F59E0B' : '#EA580C'
            : item.activeCol
          : isDark
            ? 'rgba(172, 194, 228, 0.28)'
            : 'rgba(30, 41, 59, 0.38)';

        if (reached) {
          ctx.fillStyle = st.critical
            ? 'rgba(234, 88, 12, 0.20)'
            : tone === 'mono'
              ? 'rgba(161, 161, 170, 0.20)'
              : tone === 'amber'
                ? 'rgba(217, 119, 6, 0.18)'
                : tone === 'iris'
                  ? 'rgba(139, 92, 246, 0.18)'
                  : isDark
                    ? 'rgba(92, 198, 252, 0.18)'
                    : 'rgba(37, 99, 235, 0.16)';
          ctx.fillRect(tickX - 0.5, ty - 1.1, 4.5, 2.2);
        }
        ctx.fillStyle = lineCol;
        ctx.fillRect(tickX, ty - 0.5, 3.5, 1.0);

        ctx.fillStyle = reached
          ? isDark
            ? 'rgba(222, 236, 252, 0.88)'
            : 'rgba(15, 23, 42, 0.90)'
          : isDark
            ? 'rgba(140, 154, 178, 0.58)'
            : 'rgba(30, 41, 59, 0.62)';
        ctx.fillText(item.label, tickX + 5.6, ty + 0.3);
      }
      ctx.restore();
    };

  function createFallback2DRenderer(phys, snapBuf) {
    // 2D 降级保底：与 WebGL2 视觉一致的白昼高硼硅折射侧壁 + 皇家钴蓝至晴空蔚蓝液柱
    const gradCache = new Map();
    const getIonCylGrad = (ctx, isDark, tone = 'cobalt') => {
      const key = `${isDark ? 'd' : 'l'}:${tone}`;
      let g = gradCache.get(key);
      if (g) return g;
      g = ctx.createLinearGradient(TUBE_X - TUBE_IN_R, 0, TUBE_X + TUBE_IN_R, 0);
      const edgeL =
        tone === 'mono'
          ? 'rgba(63, 63, 70, 0.30)'
          : tone === 'amber'
            ? 'rgba(146, 64, 14, 0.30)'
            : tone === 'iris'
              ? 'rgba(91, 33, 182, 0.30)'
              : 'rgba(30, 64, 175, 0.32)';
      const edgeD = tone === 'mono' ? 'rgba(24, 24, 27, 0.58)' : 'rgba(15, 23, 58, 0.58)';
      g.addColorStop(0.0, isDark ? edgeD : edgeL);
      g.addColorStop(0.24, 'rgba(255, 255, 255, 0.08)');
      g.addColorStop(0.5, isDark ? (tone === 'mono' ? 'rgba(228, 228, 231, 0.14)' : 'rgba(168, 220, 255, 0.14)') : 'rgba(255, 255, 255, 0.22)');
      g.addColorStop(0.82, isDark ? (tone === 'mono' ? 'rgba(24, 24, 27, 0.38)' : 'rgba(15, 23, 58, 0.38)') : (tone === 'cobalt' ? 'rgba(30, 64, 175, 0.20)' : edgeL));
      g.addColorStop(1.0, isDark ? (tone === 'mono' ? 'rgba(24, 24, 27, 0.64)' : 'rgba(15, 23, 58, 0.64)') : (tone === 'cobalt' ? 'rgba(30, 64, 175, 0.34)' : edgeL));
      gradCache.set(key, g);
      return g;
    };

    const getAirGlassGrad2D = (ctx, tone = 'cobalt') => {
      const key = `airL:${tone}`;
      let g = gradCache.get(key);
      if (g) return g;
      g = ctx.createLinearGradient(TUBE_X - TUBE_OUT_R, 0, TUBE_X + TUBE_OUT_R, 0);
      const rim =
        tone === 'mono'
          ? 'rgba(82, 82, 91, 0.28)'
          : tone === 'amber'
            ? 'rgba(146, 64, 14, 0.26)'
            : tone === 'iris'
              ? 'rgba(91, 33, 182, 0.26)'
              : 'rgba(30, 64, 175, 0.28)';
      const mid = tone === 'mono' ? 'rgba(244, 244, 245, 0.34)' : tone === 'amber' ? 'rgba(254, 243, 199, 0.32)' : 'rgba(224, 235, 250, 0.36)';
      g.addColorStop(0.0, rim);
      g.addColorStop(0.14, mid);
      g.addColorStop(0.5, tone === 'mono' ? 'rgba(244, 244, 245, 0.26)' : 'rgba(224, 235, 250, 0.28)');
      g.addColorStop(0.86, mid);
      g.addColorStop(1.0, rim);
      gradCache.set(key, g);
      return g;
    };

    const drawFallback2D = (ctx, st) => {
      const isDark = Boolean(st.isDark);
      const tone = st.accentTone || 'cobalt';
      const snap = phys.readSnapshotInto(snapBuf);
      const surfY = phys.getSurfacePixelY();
      const tilt = snap.tiltAngle;
      const slope = Math.tan(tilt) * TUBE_IN_R;
      const isClaude = st.camp === 'claude';
      const isCrit = Boolean(st.critical);
      const tCol = (m, a, i, c) => (tone === 'mono' ? m : tone === 'amber' ? a : tone === 'iris' ? i : c);
      const bladeCol = isCrit ? (isDark ? 'rgba(255, 236, 168, 0.94)' : 'rgba(234, 88, 12, 0.96)') : tCol(isDark ? 'rgba(244, 244, 245, 0.94)' : 'rgba(39, 39, 42, 0.96)', isDark ? 'rgba(253, 224, 71, 0.94)' : 'rgba(180, 83, 9, 0.96)', isDark ? 'rgba(221, 214, 254, 0.94)' : 'rgba(109, 40, 217, 0.96)', isDark ? 'rgba(176, 224, 255, 0.94)' : 'rgba(3, 105, 161, 0.96)');

      ctx.save();

      // 1. 高硼硅/暗曜石对称胶囊空气腔背衬与折射侧壁
      traceClosedCapsule(ctx, TUBE_X, TUBE_OUT_R, TOP_OUT, FLOOR_OUT, RC_OUT, RC_OUT);
      ctx.fillStyle = isDark ? (tone === 'mono' ? 'rgba(24, 24, 27, 0.14)' : 'rgba(11, 16, 30, 0.12)') : getAirGlassGrad2D(ctx, tone);
      ctx.fill();

      // 2. 连续电离能量柱
      if (surfY < FLOOR_IN - 0.5) {
        const liqGrad = ctx.createLinearGradient(TUBE_X, FLOOR_IN, TUBE_X, Math.min(FLOOR_IN - 6, surfY));
        const stops = isCrit
          ? (isDark ? [[0, 'rgba(92, 37, 9, 0.92)'], [0.38, 'rgba(189, 84, 19, 0.90)'], [0.75, 'rgba(241, 153, 18, 0.90)'], [1, 'rgba(254, 213, 79, 0.90)']] : [[0, 'rgba(124, 58, 237, 0.94)'], [0.52, 'rgba(234, 88, 12, 0.93)'], [1, 'rgba(245, 158, 11, 0.94)']])
          : tone === 'mono'
            ? (isDark ? [[0, 'rgba(24, 24, 27, 0.92)'], [0.45, 'rgba(82, 82, 91, 0.90)'], [1, 'rgba(212, 212, 216, 0.90)']] : [[0, 'rgba(39, 39, 42, 0.94)'], [0.52, 'rgba(82, 82, 91, 0.93)'], [1, 'rgba(113, 113, 122, 0.94)']])
            : tone === 'amber'
              ? (isDark ? [[0, 'rgba(69, 26, 3, 0.92)'], [0.45, 'rgba(180, 83, 9, 0.90)'], [1, 'rgba(251, 191, 36, 0.90)']] : [[0, 'rgba(146, 64, 14, 0.94)'], [0.52, 'rgba(217, 119, 6, 0.93)'], [1, 'rgba(245, 158, 11, 0.94)']])
              : tone === 'iris'
                ? (isDark ? [[0, 'rgba(46, 16, 101, 0.92)'], [0.45, 'rgba(109, 40, 217, 0.90)'], [1, 'rgba(196, 181, 253, 0.90)']] : [[0, 'rgba(91, 33, 182, 0.94)'], [0.52, 'rgba(124, 58, 237, 0.93)'], [1, 'rgba(168, 85, 247, 0.94)']])
                : isDark
                  ? [[0, 'rgba(15, 23, 58, 0.92)'], [0.36, isClaude ? 'rgba(32, 72, 180, 0.90)' : 'rgba(27, 73, 178, 0.90)'], [0.74, isClaude ? 'rgba(64, 132, 252, 0.90)' : 'rgba(49, 134, 255, 0.90)'], [1, 'rgba(92, 198, 252, 0.90)']]
                  : snap.fill >= 0.72
                    ? [[0, '#1D4ED8'], [0.55, '#4F46E5'], [1, '#7C3AED']]
                    : [[0, 'rgba(29, 78, 216, 0.94)'], [0.52, isClaude ? 'rgba(59, 102, 228, 0.93)' : 'rgba(37, 99, 235, 0.93)'], [1, 'rgba(2, 132, 199, 0.94)']];
        for (const [o, c] of stops) liqGrad.addColorStop(o, c);
        traceCapsuleColumn(ctx, TUBE_X, TUBE_IN_R, surfY - slope, surfY + slope, FLOOR_IN, RC_IN);
        ctx.fillStyle = liqGrad; ctx.fill();
        traceCapsuleColumn(ctx, TUBE_X, TUBE_IN_R, surfY - slope, surfY + slope, FLOOR_IN, RC_IN);
        ctx.fillStyle = getIonCylGrad(ctx, isDark, tone); ctx.fill();
      }

      // 3. 失重微米星尘点阵与晶莹气泡描边
      ctx.fillStyle = isDark
        ? isClaude
          ? 'rgba(182, 198, 255, 0.50)'
          : 'rgba(176, 224, 255, 0.50)'
        : 'rgba(255, 255, 255, 0.68)';
      for (let sy = surfY + 7; sy < FLOOR_IN - 6; sy += 7.5) {
        const half = Math.max(4, Math.min(TUBE_IN_R - 4, TUBE_IN_R - 3));
        for (let sx = -half + 3; sx <= half - 3; sx += 6.2) {
          if (((Math.round(sx + sy) * 37) & 3) === 0) continue;
          ctx.beginPath();
          ctx.ellipse(TUBE_X + sx, sy, 0.7, 0.7, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      for (let i = 0; i < Math.min(8, phys.bubbles.length); i++) {
        const b = phys.bubbles[i];
        if (b.y <= surfY + 2) continue;
        const br = Math.max(0.85, b.r * 0.7);
        ctx.fillStyle = isDark ? 'rgba(220, 242, 255, 0.84)' : 'rgba(240, 249, 255, 0.92)';
        ctx.beginPath();
        ctx.ellipse(TUBE_X + b.x, b.y, br, br, 0, 0, Math.PI * 2);
        ctx.fill();
        if (!isDark) {
          ctx.strokeStyle = isCrit
            ? 'rgba(194, 65, 12, 0.72)'
            : tone === 'mono'
              ? 'rgba(63, 63, 70, 0.68)'
              : tone === 'amber'
                ? 'rgba(180, 83, 9, 0.68)'
                : tone === 'iris'
                  ? 'rgba(109, 40, 217, 0.68)'
                  : 'rgba(29, 78, 216, 0.68)';
          ctx.lineWidth = 0.65;
          ctx.stroke();
        }
      }
      for (let i = 0; i < Math.min(4, phys.fallingDrops.length); i++) {
        const d = phys.fallingDrops[i];
        ctx.fillStyle = bladeCol;
        ctx.beginPath();
        ctx.ellipse(TUBE_X + d.x, d.y, d.r * 0.75, d.r * 1.15, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // 4. 3D 弯月面与色调一致的折射刀锋
      ctx.save();
      ctx.translate(TUBE_X, surfY); ctx.rotate(tilt);
      ctx.fillStyle = isCrit ? 'rgba(234, 88, 12, 0.44)' : tCol(isDark ? 'rgba(212, 212, 216, 0.32)' : 'rgba(82, 82, 91, 0.48)', isDark ? 'rgba(251, 191, 36, 0.36)' : 'rgba(217, 119, 6, 0.50)', isDark ? 'rgba(196, 181, 253, 0.36)' : 'rgba(124, 58, 237, 0.50)', isDark ? 'rgba(92, 198, 252, 0.36)' : 'rgba(2, 132, 199, 0.56)');
      ctx.beginPath(); ctx.ellipse(0, 0, TUBE_IN_R - 0.3, 4.0, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = tCol(isDark ? 'rgba(228, 228, 231, 0.42)' : 'rgba(63, 63, 70, 0.56)', isDark ? 'rgba(253, 224, 71, 0.42)' : 'rgba(180, 83, 9, 0.56)', isDark ? 'rgba(221, 214, 254, 0.44)' : 'rgba(109, 40, 217, 0.56)', isDark ? 'rgba(176, 224, 255, 0.44)' : 'rgba(29, 78, 216, 0.58)');
      ctx.lineWidth = 0.75; ctx.beginPath(); ctx.ellipse(0, 0, TUBE_IN_R - 0.3, 4.0, 0, Math.PI, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = bladeCol; ctx.lineWidth = 1.15;
      ctx.beginPath(); ctx.ellipse(0, 0, TUBE_IN_R - 0.3, 4.0, 0, 0, Math.PI); ctx.stroke();
      ctx.restore();

      // 4b. 悬停切片图例时的 1px 光学聚焦环（2D 保底与 WebGL2 一致）
      if (typeof st.hoveredSlice === 'number' && st.hoveredSlice >= 0 && surfY < FLOOR_IN - 2) {
        const rt = Array.isArray(st.ratios) ? st.ratios : [0.08, 0.27, 0.12];
        const sumR = Math.max(1e-3, (Number(rt[0]) || 0) + (Number(rt[1]) || 0) + (Number(rt[2]) || 0));
        const midFrac =
          st.hoveredSlice < 0.5
            ? ((Number(rt[0]) || 0) * 0.5) / sumR
            : st.hoveredSlice < 1.5
              ? ((Number(rt[0]) || 0) + (Number(rt[1]) || 0) * 0.5) / sumR
              : ((Number(rt[0]) || 0) + (Number(rt[1]) || 0) + (Number(rt[2]) || 0) * 0.5) / sumR;
        const colH = Math.max(12, FLOOR_IN - surfY);
        const sliceY = FLOOR_IN - colH * midFrac;
        ctx.save();
        ctx.strokeStyle = isDark ? 'rgba(176, 224, 255, 0.85)' : 'rgba(255, 255, 255, 0.92)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.ellipse(TUBE_X, sliceY, TUBE_IN_R - 0.8, 2.8, 0, 0, Math.PI);
        ctx.stroke();
        ctx.restore();
      }

      // 5. 垂直折射丝（浅色空气段冷蓝折射丝 + 水柱段晶白高光丝）与外轮廓描边
      const threadX = TUBE_X - TUBE_OUT_R * 0.72;
      const topThreadY = TOP_OUT + 16;
      const botThreadY = FLOOR_OUT - 16;
      if (isDark) {
        ctx.fillStyle = 'rgba(200, 226, 255, 0.32)';
        ctx.fillRect(threadX, topThreadY, 0.8, botThreadY - topThreadY);
      } else {
        const splitY = Math.max(topThreadY, Math.min(botThreadY, surfY));
        if (splitY > topThreadY) {
          ctx.fillStyle =
            tone === 'mono'
              ? 'rgba(82, 82, 91, 0.34)'
              : tone === 'amber'
                ? 'rgba(180, 83, 9, 0.32)'
                : tone === 'iris'
                  ? 'rgba(109, 40, 217, 0.32)'
                  : 'rgba(30, 64, 175, 0.34)';
          ctx.fillRect(threadX, topThreadY, 0.85, splitY - topThreadY);
        }
        if (botThreadY > splitY) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
          ctx.fillRect(threadX + 1.0, splitY, 0.85, botThreadY - splitY);
        }
      }

      traceClosedCapsule(ctx, TUBE_X, TUBE_OUT_R, TOP_OUT, FLOOR_OUT, RC_OUT, RC_OUT);
      ctx.strokeStyle = tCol(isDark ? 'rgba(212, 212, 216, 0.68)' : 'rgba(82, 82, 91, 0.68)', isDark ? 'rgba(251, 191, 36, 0.62)' : 'rgba(146, 64, 14, 0.68)', isDark ? 'rgba(196, 181, 253, 0.64)' : 'rgba(91, 33, 182, 0.68)', isDark ? 'rgba(172, 204, 248, 0.68)' : 'rgba(30, 64, 175, 0.68)');
      ctx.lineWidth = isDark ? 1.0 : 1.15; ctx.stroke(); ctx.restore();
    };
    return drawFallback2D;
  }

  return {
    traceClosedCapsule,
    traceCapsuleColumn,
    formatTickTokens,
    drawScaleMarks,
    createFallback2DRenderer,
  };
});
