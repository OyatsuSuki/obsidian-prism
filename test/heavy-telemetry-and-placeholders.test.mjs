import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createScopedRendererClient } from '../src/daemon/telemetry-scope.mjs';
import { MetricsStore, fallbackQuotaFromUserStatus } from '../vendor/pulse-dashboard/sidecars/panel/store.mjs';
import { formatModelName } from '../vendor/pulse-dashboard/sidecars/panel/context.mjs';
import { trajectoryMetrics } from '../vendor/pulse-dashboard/sidecars/panel/metrics.mjs';
import { usageRecords } from '../vendor/pulse-dashboard/sidecars/panel/usage.mjs';
import { resolveContextMetrics, findPostChatCompaction } from '../vendor/pulse-dashboard/sidecars/panel/context-resolver.mjs';
import { shouldKeepSaved } from '../vendor/pulse-dashboard/sidecars/panel/history.mjs';
import { AntigravityClient } from '../vendor/pulse-dashboard/sidecars/panel/client.mjs';
import { fetchFullGeneratorMetadata } from '../src/daemon/telemetry-service.mjs';
import { TrajectoryReader } from '../vendor/pulse-dashboard/sidecars/panel/trajectory-reader.mjs';
import { RENDERER_CLOUD_SLICE_HELPERS_SRC } from '../vendor/pulse-dashboard/sidecars/panel/cloud-slice-fallback.mjs';
import { buildRendererRpcExpression, normalizeRendererTrajectory } from '../vendor/pulse-dashboard/sidecars/panel/renderer-rpc-adapter.mjs';

test('#533: all listed live 2.43.1 MODEL_PLACEHOLDER_* aliases map cleanly and unknown placeholders never leak into routedModel/usage', () => {
  const expected = {
    MODEL_PLACEHOLDER_M381: 'Gemini Flash Next',
    MODEL_PLACEHOLDER_M532: 'Gemini Neon (High)',
    MODEL_PLACEHOLDER_M533: 'Gemini Neon (Medium)',
    MODEL_PLACEHOLDER_M534: 'Gemini Neon (Low)',
    MODEL_PLACEHOLDER_M535: 'Gemini Neon (XHigh)',
    MODEL_PLACEHOLDER_M427: 'Gemini Carbon (High)',
    MODEL_PLACEHOLDER_M437: 'Gemini Carbon (Medium)',
    MODEL_PLACEHOLDER_M438: 'Gemini Carbon (Low)',
    MODEL_PLACEHOLDER_M556: 'Gemini Helium (High)',
    MODEL_PLACEHOLDER_M557: 'Gemini Helium (Medium)',
    MODEL_PLACEHOLDER_M558: 'Gemini Helium (Low)',
    MODEL_PLACEHOLDER_M559: 'Gemini Helium (XHigh)',
    MODEL_PLACEHOLDER_M525: 'Gemini Hydrogen (High)',
    MODEL_PLACEHOLDER_M526: 'Gemini Hydrogen (Medium)',
    MODEL_PLACEHOLDER_M527: 'Gemini Hydrogen (Low)',
    MODEL_PLACEHOLDER_M528: 'Gemini Hydrogen (XHigh)',
    MODEL_PLACEHOLDER_M537: 'Orchestrator (Neon)',
    MODEL_PLACEHOLDER_M667: 'Orchestrator (Carbon)',
    MODEL_PLACEHOLDER_M400: 'Claude Opus 5.5 (Low)',
    MODEL_PLACEHOLDER_M401: 'Claude Opus 5.5 (Medium)',
    MODEL_PLACEHOLDER_M402: 'Claude Opus 5.5 (High)',
    MODEL_PLACEHOLDER_M403: 'Claude Sonnet 5.5 (Low)',
    MODEL_PLACEHOLDER_M404: 'Claude Sonnet 5.5 (Medium)',
    MODEL_PLACEHOLDER_M405: 'Claude Sonnet 5.5 (High)',
  };
  for (const [raw, label] of Object.entries(expected)) {
    assert.equal(formatModelName(raw), label, raw);
  }

  // Same-model enum must not trigger false mismatch and must resolve routedModel cleanly.
  const sameRes = trajectoryMetrics({
    numTotalSteps: 2,
    numTotalGeneratorMetadata: 1,
    trajectory: {
      cascadeId: 'cid-same',
      steps: [],
      generatorMetadata: [{
        stepIndices: [1],
        chatModel: {
          selectedModel: 'Gemini Neon (XHigh)',
          responseModelFull: 'MODEL_PLACEHOLDER_M535',
          usage: { inputTokens: '100', outputTokens: '50', cacheReadTokens: '900', responseId: 'r1' },
        },
      }],
    },
  });
  assert.equal(sameRes.routedModel, 'Gemini Neon (XHigh)');
  assert.equal(sameRes.modelEnum, 'MODEL_PLACEHOLDER_M535');
  assert.equal(sameRes.routeMismatch, false);

  // Cross-core swap represented by placeholder enum IS detected accurately.
  const crossRes = trajectoryMetrics({
    numTotalSteps: 2,
    numTotalGeneratorMetadata: 1,
    trajectory: {
      cascadeId: 'cid-cross',
      steps: [],
      generatorMetadata: [{
        stepIndices: [1],
        chatModel: {
          selectedModel: 'Gemini Carbon (High)',
          responseModelFull: 'MODEL_PLACEHOLDER_M535',
          usage: { inputTokens: '100', outputTokens: '50', responseId: 'r2' },
        },
      }],
    },
  });
  assert.equal(crossRes.routedModel, 'Gemini Neon (XHigh)');
  assert.equal(crossRes.routeMismatch, true);

  // Unknown placeholder falls back to friendly modelDisplayName/selectedModel in metrics and usage.
  const unkRaw = {
    numTotalSteps: 2,
    numTotalGeneratorMetadata: 1,
    trajectory: {
      cascadeId: 'cid-unk',
      steps: [],
      generatorMetadata: [{
        stepIndices: [1],
        chatModel: {
          selectedModel: 'Gemini Future (High)',
          modelDisplayName: 'Gemini Future (High)',
          responseModelFull: 'MODEL_PLACEHOLDER_M999',
          usage: { inputTokens: '120', outputTokens: '30', responseId: 'r3' },
        },
      }],
    },
  };
  const unkMetrics = trajectoryMetrics(unkRaw);
  assert.equal(unkMetrics.routedModel, 'Gemini Future (High)');
  assert.equal(unkMetrics.modelEnum, 'MODEL_PLACEHOLDER_M999');
  assert.equal(unkMetrics.routeMismatch, false);

  const rows = usageRecords(unkRaw, 'cid-unk');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].model, 'Gemini Future (High)');

  // Cloud slice helper keeps placeholder in model_enum instead of leaking into responseModel.
  const ctx = vm.createContext({ Map, Set, Number, String, Boolean, Array, Object, Math, JSON, Date, RegExp });
  const buildCloudSliceTrajectory = vm.runInContext(`${RENDERER_CLOUD_SLICE_HELPERS_SRC}\nbuildCloudSliceTrajectory;`, ctx);
  const built = buildCloudSliceTrajectory('c1', 'c1', {}, {
    findAgentMgr: () => ({
      peek: () => ({
        getState: () => ({
          cascadeId: 'c1',
          status: 1,
          trajectorySlice: {
            totalStepsLength: 1,
            stepsInSlice: [{
              type: 2,
              status: 3,
              metadata: {
                createdAt: { seconds: 10, nanos: 0 },
                modelInfo: { modelName: 'MODEL_PLACEHOLDER_M999', displayName: 'Gemini Future' },
                modelUsage: { inputTokens: '10', outputTokens: '20', responseId: 'cr1' },
              },
            }],
          },
        }),
      }),
    }),
    projectContextWindowUsage: () => null,
    projectCompactedIndices: () => null,
    projectStepItem: (s) => s,
    mapGm: (cm, si) => ({ stepIndices: si, chatModel: cm }),
    numVal: (v) => (v == null ? undefined : Number(v)),
    numStr: (v) => (v == null ? undefined : String(v)),
    ts: () => '2026-12-25T00:00:00.000Z',
    tsSec: (v) => (v && typeof v === 'object' ? Number(v.seconds || 0) : 0),
  });
  assert.equal(built.data.trajectory.generatorMetadata[0].chatModel.responseModel, 'Gemini Future');
  assert.equal(built.data.trajectory.generatorMetadata[0].chatModel.customMetadata.model_enum, 'MODEL_PLACEHOLDER_M999');
});

test('#533: pagination advances by rawCount across filtered empty pages and aligns complete=true to unlock shouldKeepSaved', async () => {
  const mkGm = (id, cacheRead) => ({
    stepIndices: [1],
    chatModel: {
      responseModelFull: 'MODEL_PLACEHOLDER_M535',
      usage: { apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', inputTokens: '100', outputTokens: '50', cacheReadTokens: String(cacheRead), responseId: id },
    },
  });
  const seenOffsets = [];
  const pages = new Map([
    [0, { generatorMetadata: [mkGm('g1', 0)], rawCount: 2, numTotalGeneratorMetadata: 5, numTotalSteps: 2100 }],
    [2, { generatorMetadata: [], rawCount: 2, numTotalGeneratorMetadata: 5, numTotalSteps: 2100 }],
    [4, { generatorMetadata: [mkGm('g2', 900)], rawCount: 1, numTotalGeneratorMetadata: 5, numTotalSteps: 2100 }],
  ]);
  const callMock = async (method, body) => {
    if (method === 'PeekContextState') {
      return { status: 'IDLE', stepCount: 2100, contextWindowUsage: { estimatedTokensUsed: 185000, maxContextTokens: 1048576 } };
    }
    if (method === 'GetCascadeTrajectoryGeneratorMetadata') {
      seenOffsets.push(body.generatorMetadataOffset);
      return pages.get(body.generatorMetadataOffset) || { generatorMetadata: [], rawCount: 0, numTotalGeneratorMetadata: 5 };
    }
    throw new Error(`unexpected ${method}`);
  };

  // 1) AntigravityClient._getProxyTrajectory
  const client = new AntigravityClient();
  client.rendererRpc = callMock;
  client.call = callMock;
  const heavy = await client._getProxyTrajectory('cid-h', false, { summary: { stepCount: 2100 } });
  assert.deepEqual(seenOffsets, [0, 2, 4]);
  assert.equal(heavy.trajectory.generatorMetadata.length, 2);
  assert.equal(heavy.numTotalGeneratorMetadata, 2);
  const heavyMetrics = trajectoryMetrics(heavy);
  assert.equal(heavyMetrics.complete, true);
  assert.equal(heavyMetrics.cache.latestHitRate, 0.9);
  assert.equal(heavyMetrics.context.usedTokens, 185000);
  // Stale saved snapshot with 0% cache must NOT stay locked when fresh is complete.
  const staleSaved = {
    ...heavyMetrics,
    cache: { ...heavyMetrics.cache, latestHitRate: 0 },
    requests: 1,
    counts: { ...heavyMetrics.counts, output: 50 },
  };
  assert.equal(shouldKeepSaved(staleSaved, heavyMetrics), false);

  // 2) AntigravityClient._fetchMetadataOnly
  seenOffsets.length = 0;
  const metaOnly = await client._fetchMetadataOnly('cid-h');
  assert.deepEqual(seenOffsets, [0, 2, 4]);
  assert.equal(metaOnly.numTotalGeneratorMetadata, 2);

  // 3) fetchFullGeneratorMetadata (telemetry-service.mjs)
  seenOffsets.length = 0;
  const fullMeta = await fetchFullGeneratorMetadata({ call: callMock }, 'cid-h');
  assert.deepEqual(seenOffsets, [0, 2, 4]);
  assert.equal(fullMeta.numTotalGeneratorMetadata, 2);

  seenOffsets.length = 0;
  const scoped = createScopedRendererClient({
    async invokeRendererLsRpc(method, body, route) {
      assert.equal(route.scopeKey, 'ssh:box');
      assert.equal(route.strictEntry, true);
      return callMock(method, body);
    },
  }, {}, 'ssh:box');
  const scopedResult = await scoped.trajectory('cid-h', { dbSize: 51 * 1024 * 1024 });
  assert.deepEqual(seenOffsets, [0, 2, 4]);
  assert.equal(scopedResult.numTotalGeneratorMetadata, 2);
  assert.equal(scopedResult.numTotalSteps, 2100);

  // 4) TrajectoryReader
  seenOffsets.length = 0;
  const reader = new TrajectoryReader({
    discover: async () => ({ server: 'mock' }),
    call: async (method, body) => {
      if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: { 'cid-h': { status: 'IDLE', stepCount: 2, lastModifiedTime: '2026-12-25T00:00:00Z' } } };
      if (method === 'GetCascadeTrajectorySteps') return { steps: [{ type: 1 }, { type: 2 }, { type: 3 }].slice(body.stepOffset, body.stepOffset ? 3 : 2) };
      return callMock(method, body);
    },
    now: () => 1000,
  });
  const readRes = await reader.read('cid-h', { status: 'IDLE', stepCount: 0, lastModifiedTime: '2026-12-25T00:00:00Z' });
  assert.deepEqual(seenOffsets, [0, 2, 4, 5]);
  assert.equal(readRes.trajectory.generatorMetadata.length, 2);
  const reread = await reader.read('cid-h', { summary: { status: 'RUNNING', stepCount: 3 } });
  assert.equal(reread.trajectory.generatorMetadata.length, 2, 'A refresh must not append a repeated prefix');

});

test('#533: renderer-rpc-adapter exposes rawCount and aligns filtered numTotalGeneratorMetadata', async () => {
  const cascadeId = '00000000-0000-0000-0000-000000000001';
  const generatorMetadata = [
    { stepIndices: [1], chatModel: null },
    { stepIndices: [2], chatModel: { selectedModel: 'Gemini Neon', usage: { inputTokens: '10', outputTokens: '20' } } },
    { stepIndices: [3], chatModel: { usage: null } },
  ];
  const quotaInfo = { period: 'weekly', bucketId: 'week', windowDuration: { seconds: 604800n }, durationSeconds: 604800n };
  const ls = {
    getUserStatus: async () => ({ userStatus: { cascadeModelConfigData: { clientModelConfigs: [{ quotaInfo }] } } }),
    getCascadeTrajectory: async () => ({ trajectory: { generatorMetadata, steps: [{ type: 23 }] }, numTotalGeneratorMetadata: 3 }),
    getCascadeTrajectoryGeneratorMetadata: async (body) => {
      assert.equal(body.includeMessages, false);
      assert.equal(body.generatorMetadataOffset, 4);
      return { generatorMetadata, numTotalGeneratorMetadata: 7, numTotalSteps: 10 };
    },
  };
  const root = { '__reactContainer$gm': { child: { memoizedProps: { value: ls } } } };
  const ctx = vm.createContext({ document: { getElementById: () => root, querySelectorAll: () => [] }, WeakRef });
  ctx.window = ctx;
  async function run(method) {
    const expr = buildRendererRpcExpression(method, { cascadeId, generatorMetadataOffset: 4 });
    const result = await vm.runInContext(expr, ctx);
    assert.equal(result.ok, true, result.error);
    return result.data;
  }
  const page = await run('GetCascadeTrajectoryGeneratorMetadata');
  assert.equal(page.rawCount, 3);
  assert.equal(page.numTotalGeneratorMetadata, 7);
  assert.equal(page.generatorMetadata.length, 1);
  assert.equal(page.generatorMetadata[0].chatModel.selectedModel, 'Gemini Neon');
  const full = await run('GetCascadeTrajectory');
  assert.equal(full.numTotalGeneratorMetadata, 1);
  assert.equal(full.trajectory.steps[0].type, 'CORTEX_STEP_TYPE_CHECKPOINT');
  const status = await run('GetUserStatus');
  const info = status.userStatus.cascadeModelConfigData.clientModelConfigs[0].quotaInfo;
  assert.equal(info.period, 'weekly');
  assert.equal(info.bucketId, 'week');
  assert.equal(Number(info.windowDuration.seconds), 604800);
  assert.equal(info.durationSeconds, 604800);
});

test('#533: heavy circuit breaker (steps: []) keeps live contextWindowUsage and passes real totalSteps to compaction estimate', () => {
  const tok = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  const lastChatCw = { estimatedTokensUsed: 58300, maxContextTokens: 1048576 };
  const lastChatInfo = {
    index: 10,
    anchorStepIndex: null,
    maxStepIndex: null,
    checkpointIndex: 0,
    hasCw: true,
    hasValidPrompt: true,
    hasFailedStep: false,
    isCheckpointOnly: false,
    createdAt: '2026-12-25T00:00:00.000Z',
    createdMs: Date.parse('2026-12-25T00:00:00.000Z'),
    chat: { modelDisplayName: 'Gemini Neon (XHigh)', chatStartMetadata: { contextWindowMetadata: lastChatCw } },
  };
  const lastChatWithCw = { ...lastChatInfo };

  // Live cwu without lastStepIndex under omitted steps MUST NOT be dropped as cwuBeforeCompaction.
  const kept = resolveContextMetrics(
    {
      numTotalSteps: 2150,
      compactedAtStepIndices: [1840],
      contextWindowUsage: { estimatedTokensUsed: 185000, maxContextTokens: 1048576 },
    },
    { cascadeId: 'cid-heavy', generatorMetadata: [] },
    [],
    lastChatInfo,
    lastChatWithCw,
    '2026-12-25T00:01:00.000Z',
    tok,
    { effectiveModel: 'Gemini Neon (XHigh)', routedModel: 'Gemini Neon (XHigh)', modelEnum: 'MODEL_PLACEHOLDER_M535' }
  );
  assert.equal(kept.usedTokens, 185000);
  assert.equal(kept.source, 'Antigravity context window usage');

  // Provably stale cwu WITH lastStepIndex < compaction stepIndex is still rejected,
  // and real totalSteps (2150) contributes trailingTokens instead of hardcoded 0.
  const largePrevInfo = {
    ...lastChatInfo,
    chat: { modelDisplayName: 'Gemini Neon (XHigh)', chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 200000, maxContextTokens: 1048576 } } },
  };
  const staleRejected = resolveContextMetrics(
    {
      numTotalSteps: 2150,
      compactedAtStepIndices: [1840],
      contextWindowUsage: { estimatedTokensUsed: 500000, maxContextTokens: 1048576, lastStepIndex: 1800 },
    },
    { cascadeId: 'cid-heavy', generatorMetadata: [] },
    [],
    largePrevInfo,
    largePrevInfo,
    '2026-12-25T00:01:00.000Z',
    tok,
    { effectiveModel: 'Gemini Neon (XHigh)' }
  );
  const zeroStepEst = resolveContextMetrics(
    {
      compactedAtStepIndices: [1840],
      contextWindowUsage: { estimatedTokensUsed: 500000, maxContextTokens: 1048576, lastStepIndex: 1800 },
    },
    { cascadeId: 'cid-heavy', generatorMetadata: [] },
    [],
    largePrevInfo,
    largePrevInfo,
    '2026-12-25T00:01:00.000Z',
    tok,
    { effectiveModel: 'Gemini Neon (XHigh)' }
  );
  assert.equal(staleRejected.source, 'Antigravity post-compaction estimate');
  assert.ok(staleRejected.usedTokens > zeroStepEst.usedTokens, `expected trailing totalSteps (${staleRejected.usedTokens}) > 0-step (${zeroStepEst.usedTokens})`);

  // findPostChatCompaction returns safe fromIndices marker without crashing on empty steps.
  const cp = findPostChatCompaction({ numTotalSteps: 2150, compactedAtStepIndices: [2148] }, {}, [], lastChatInfo, null);
  assert.equal(cp?.stepIndex, 2148);
  assert.equal(cp?.fromIndices, true);
});

test('[TH-003] cloud trajectorySlice fallback lights up Cache%, TTFT, tok/s, routeMismatch, context% & checkpoint compaction with 0 extra RPCs', async () => {
  const cid = '11111111-2222-3333-4444-555555555555';
  let getTrajCalls = 0;
  const createdAt = { seconds: 1766620000n, nanos: 100_000_000 };
  const viewableAt = { seconds: 1766620001n, nanos: 600_000_000 }; // TTFT = 1.5s
  const finishedAt = { seconds: 1766620005n, nanos: 600_000_000 }; // streaming = 4.0s
  const sliceState = {
    cascadeId: cid,
    cloud: true,
    status: 3,
    trajectorySlice: {
      startIndex: 100,
      totalStepsLength: 102,
      stepsInSlice: [
        {
          type: 'CORTEX_STEP_TYPE_USER_INPUT',
          status: 3,
          step: { case: 'userInput', value: { text: 'SECRET PROMPT MUST NOT LEAK' } },
          metadata: { createdAt },
        },
        {
          type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          status: 3,
          step: { case: 'plannerResponse', value: { response: 'SECRET REPLY', toolCalls: [] } },
          metadata: {
            createdAt,
            viewableAt,
            finishedGeneratingAt: finishedAt,
            completedAt: finishedAt,
            requestedModel: 'Gemini 4 Neon (XHigh)',
            modelInfo: {
              apiProvider: 24,
              modelName: 'gemini-4-carbon-high',
              displayName: 'Gemini Carbon (High)',
              maxTokens: 1048576,
            },
            modelUsage: {
              apiProvider: 0,
              inputTokens: '20000',
              cacheReadTokens: '80000',
              cacheWriteTokens: '0',
              outputTokens: '400',
              thinkingOutputTokens: '100',
              responseId: 'resp-cloud-1',
            },
          },
        },
      ],
      generatorMetadatasInSlice: [],
    },
  };
  const agentMgr = {
    peek(id) {
      return id.toLowerCase() === cid ? { getState: () => sliceState } : null;
    },
    getAgentStates() { return new Map(); },
  };
  const ls = {
    async getUserStatus() { return { userStatus: {} }; },
    async getCascadeTrajectory() {
      getTrajCalls += 1;
      throw new Error('cloudproxy: GetConversation: unimplemented');
    },
  };
  const fiber = {
    memoizedProps: { value: ls },
    sibling: { memoizedProps: { value: agentMgr } },
  };
  const root = { '__reactContainer$cloud': { child: fiber } };
  const ctx = vm.createContext({
    document: { getElementById: () => root, querySelectorAll: () => [] },
    WeakRef: globalThis.WeakRef,
    WeakMap, Map, Set, Date, Object, Array, Number, String, Boolean, JSON, Promise, Math,
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;

  const passive = await vm.runInContext(buildRendererRpcExpression('GetCascadeTrajectory', { cascadeId: cid, cloudSliceOnly: true }), ctx);
  assert.equal(passive.data.cloudSliceFallback, true);
  assert.equal(getTrajCalls, 0);
  const r1 = await vm.runInContext(buildRendererRpcExpression('GetCascadeTrajectory', { cascadeId: cid }), ctx);
  assert.equal(r1.ok, true, r1.error);
  assert.equal(r1.data.cloudSliceFallback, true);
  assert.equal(getTrajCalls, 1, 'First call tries LS once then falls back in-memory');
  const serialized = JSON.stringify(r1.data);
  assert.equal(serialized.includes('SECRET'), false, 'Privacy redaction must strip prompt/reply text');

  const norm1 = normalizeRendererTrajectory(r1.data, cid);
  const m1 = trajectoryMetrics(norm1);
  assert.equal(m1.steps, 102);
  assert.ok(Math.abs(m1.cache.hitRate - 0.8) < 1e-6, `Expected 80% cache hit rate, got ${m1.cache.hitRate}`);
  assert.ok(Math.abs(m1.ttftSeconds - 1.5) < 1e-3, `Expected 1.5s TTFT, got ${m1.ttftSeconds}`);
  assert.ok(Math.abs(m1.tps - 100) < 1e-2, `Expected 100 tok/s (400/4s), got ${m1.tps}`);
  assert.equal(m1.selectedModel, 'Gemini 4 Neon (XHigh)');
  assert.equal(m1.routedModel, 'gemini-4-carbon-high');
  assert.equal(m1.routeMismatch, true);
  assert.equal(m1.context?.maxTokens, 1048576);
  assert.equal(m1.context?.usedTokens, 100300, 'input(20k) + cacheRead(80k) + nonThinkingOutput(300)');
  assert.ok(Math.abs(m1.context.usedFraction - 100300 / 1048576) < 1e-6);

  // Second poll hits cached cloud fallback map -> 0 extra RPCs
  const r2 = await vm.runInContext(buildRendererRpcExpression('GetCascadeTrajectory', {
    cascadeId: cid,
    lastStepCount: r1.data.numTotalSteps,
    lastStepSig: r1.data.lastStepSig,
  }), ctx);
  assert.equal(r2.ok, true);
  assert.equal(r2.data.unchanged, true);
  assert.equal(getTrajCalls, 1, 'Second poll must NOT make extra getCascadeTrajectory RPC');

  // Append a numeric type=23 compaction step -> post-compaction estimate kicks in
  sliceState.trajectorySlice.totalStepsLength = 103;
  sliceState.trajectorySlice.stepsInSlice.push({
    type: 23,
    status: 3,
    checkpoint: { checkpointIndex: 2, sessionSummary: 'summary text here' },
    metadata: { createdAt: { seconds: 1766620010n, nanos: 0 }, completedAt: { seconds: 1766620011n, nanos: 0 } },
  });
  const r3 = await vm.runInContext(buildRendererRpcExpression('GetCascadeTrajectory', {
    cascadeId: cid,
    lastStepCount: 102,
    lastStepSig: r1.data.lastStepSig,
  }), ctx);
  assert.equal(r3.ok, true);
  assert.equal(r3.data.unchanged, undefined);
  assert.equal(getTrajCalls, 1, 'Third poll still makes 0 extra RPCs');
  const norm3 = normalizeRendererTrajectory(r3.data, cid);
  assert.equal(norm3.trajectory.steps[2].type, 'CORTEX_STEP_TYPE_CHECKPOINT');
  const m3 = trajectoryMetrics(norm3);
  assert.equal(m3.context?.compacted, true);
  assert.equal(m3.context?.estimatedAfterCompaction, true);
});

test('#532 weekly quota <6h from reset stays weekly via known anchors & period fields and never overwrites real 5h', async (t) => {
  const now = Date.parse('2026-12-25T00:00:00.000Z');
  const atH = (h) => new Date(now + h * 3600 * 1000).toISOString();

  // Direct unit check with explicit period/windowDuration & anchor match
  const direct = fallbackQuotaFromUserStatus({
    userStatus: {
      cascadeModelConfigData: {
        clientModelConfigs: [
          { label: 'Gemini 4 Neon', quotaInfo: { remainingFraction: 0.12, resetTime: atH(2) } }, // weekly <6h!
          { label: 'Gemini 4 Carbon', quotaInfo: { remainingFraction: 0.85, resetTime: atH(4) } }, // real 5h!
          { label: 'Claude Sonnet 4.6', quotaInfo: { remainingFraction: 0.30, resetTime: atH(1.5), windowDuration: '604800s' } },
        ],
      },
    },
  }, now, { gemini: { '5h': [Date.parse(atH(4))], weekly: [Date.parse(atH(2))] } });
  const gem = direct.find((g) => g.id === 'gemini');
  const cl = direct.find((g) => g.id === 'claude');
  assert.equal(gem.windows.weekly.remaining, 0.12);
  assert.equal(gem.windows.weekly.resetAt, atH(2));
  assert.equal(gem.windows['5h'].remaining, 0.85);
  assert.equal(gem.windows['5h'].resetAt, atH(4));
  assert.equal(cl.windows.weekly.remaining, 0.30);

  // MetricsStore end-to-end: first poll has cached quotaSummary, second poll is userStatus-only
  let withSummary = true;
  const origNow = Date.now;
  Date.now = () => now;
  t.after(() => { Date.now = origNow; });
  const store = new MetricsStore({
    async discover() { return { pid: 1, mode: 'renderer-proxy' }; },
    async call() {
      return {
        userStatus: {
          email: 'q532@example.com',
          cascadeModelConfigData: {
            clientModelConfigs: [
              { label: 'Gemini 4 Neon', quotaInfo: { remainingFraction: 0.10, resetTime: atH(2) } },
              { label: 'Gemini 4 Carbon', quotaInfo: { remainingFraction: 0.82, resetTime: atH(4) } },
            ],
          },
        },
        ...(withSummary ? {
          quotaSummaryAt: now - 60000,
          quotaSummary: {
            groups: [{
              displayName: 'Gemini',
              buckets: [
                { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.15, resetTime: atH(2) },
                { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.88, resetTime: atH(4) },
              ],
            }],
          },
        } : {}),
      };
    },
  }, { background: null, transcripts: null });
  t.after(() => store.dispose());

  await store.refreshQuota(true);
  assert.equal(store.quota[0].windows.weekly.remaining, 0.15);
  assert.equal(store.quota[0].windows['5h'].remaining, 0.88);

  withSummary = false;
  await store.refreshQuota(true);
  assert.equal(store.quota[0].windows.weekly.remaining, 0.10, 'this.quota weekly anchor keeps <6h item in weekly');
  assert.equal(store.quota[0].windows['5h'].remaining, 0.82, 'real 5h window must not be overwritten');
});

test('Slow full reads open the breaker only for that conversation and renderer generation', async () => {
  let clock = 0;
  const calls = [];
  const client = new AntigravityClient({ now: () => clock });
  client.rendererRpc = async (method, body) => {
    calls.push(method);
    if (method === 'PeekContextState') return { stepCount: 12 };
    if (method === 'GetCascadeTrajectoryGeneratorMetadata') {
      assert.equal(body.includeMessages, false);
      return { generatorMetadata: [], rawCount: 3, numTotalGeneratorMetadata: 3 };
    }
    assert.equal(method, 'GetCascadeTrajectory');
    clock += 1201;
    return { trajectory: { steps: [], generatorMetadata: [] }, numTotalSteps: 12 };
  };
  await client._getProxyTrajectory('slow', true);
  const reduced = await client._getProxyTrajectory('slow', true);
  assert.equal(reduced.heavyCircuitOpen, true);
  assert.equal(reduced.numTotalGeneratorMetadata, 0);
  await client._getProxyTrajectory('other', true);
  client.resetTrajectories();
  await client._getProxyTrajectory('slow', true);
  assert.deepEqual(calls, ['GetCascadeTrajectory', 'PeekContextState', 'GetCascadeTrajectoryGeneratorMetadata',
    'GetCascadeTrajectory', 'GetCascadeTrajectory']);
});

test('Large cloud sessions without a metadata RPC fall back only to the in-memory slice', async () => {
  const entry = { pageId: 'tab', sidebarDocument: 1 };
  const calls = [];
  const scoped = createScopedRendererClient({
    async invokeRendererLsRpc(method, body) {
      calls.push(method);
      if (method === 'PeekContextState') return { stepCount: 2001 };
      if (method === 'GetCascadeTrajectoryGeneratorMetadata') throw new Error('renderer_gm_unavailable');
      return { cloudSliceFallback: body.cloudSliceOnly === true, trajectory: { steps: [], generatorMetadata: [] } };
    },
  }, entry, 'local');
  const result = await scoped.trajectory('large', { summary: { stepCount: 2001 } });
  assert.equal(result.cloudSliceFallback, true);
  assert.deepEqual(calls, ['PeekContextState', 'GetCascadeTrajectoryGeneratorMetadata', 'GetCascadeTrajectory']);
  entry.sidebarDocument++;
  calls.length = 0;
  await scoped.trajectory('large');
  assert.deepEqual(calls, ['GetCascadeTrajectory']);
});

test('A truncated metadata stream remains incomplete even when all projected counts coincide', async () => {
  const client = new AntigravityClient();
  let pages = 0;
  client.rendererRpc = async method => {
    if (method === 'PeekContextState') return { stepCount: 2100 };
    pages++;
    return { rawCount: 1, generatorMetadata: [{ chatModel: { usage: { inputTokens: 10 } } }] };
  };
  const data = await client._getProxyTrajectory('capped', false, { stepCount: 2100 });
  assert.equal(pages, 64);
  assert.equal(data.metadataIncomplete, true);
  assert.equal(trajectoryMetrics(data).complete, false);
  client.call = async () => ({ generatorMetadata: [], rawCount: 0, numTotalGeneratorMetadata: 3 });
  await assert.rejects(client._fetchMetadataOnly('capped'), /分页/);
});
