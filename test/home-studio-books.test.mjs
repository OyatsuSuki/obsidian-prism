import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const usageCore = require(path.join(ROOT, 'src', 'frontend', 'usage-core.js'));

const HAN_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;

test('HOME_BOOKS is a curated philosophy & German Idealism library covering Fichte/Schelling/Hegel early-to-late works', () => {
  const books = usageCore.HOME_BOOKS;
  assert.ok(Array.isArray(books) && books.length >= 60, `Expected >= 60 curated books, got ${books?.length}`);

  for (let i = 1; i < books.length; i++) {
    assert.ok(
      books[i].tokens >= books[i - 1].tokens,
      `HOME_BOOKS must be sorted ascending: ${books[i - 1].key}(${books[i - 1].tokens}) > ${books[i].key}(${books[i].tokens})`
    );
  }

  const byKey = new Map(books.map((b) => [b.key, b]));
  // Fichte early / middle / late
  for (const k of ['begriff_wl', 'wl1794', 'naturrecht', 'sittenlehre', 'bestimmung', 'wl1804', 'seliges_leben', 'reden_nation']) {
    assert.ok(byKey.has(k), `Missing Fichte primary key: ${k}`);
  }
  // Schelling early / middle / late
  for (const k of ['vom_ich', 'ideen_natur', 'sti', 'darstellung', 'phil_rel', 'freiheit', 'weltalter', 'neuer_phil', 'phil_myth', 'phil_off']) {
    assert.ok(byKey.has(k), `Missing Schelling primary key: ${k}`);
  }
  // Hegel early / middle / late + verified title 《哲学科学全面教学纲要》
  for (const k of ['differenz', 'glauben_wissen', 'pdg', 'wdl', 'gpr', 'enzyklopaedie', 'weltgeschichte', 'rel_phil', 'aesthetik']) {
    assert.ok(byKey.has(k), `Missing Hegel primary key: ${k}`);
  }
  assert.equal(byKey.get('enzyklopaedie').zh, '《哲学科学全面教学纲要》');
  assert.equal(byKey.get('wdl').zh, '《逻辑科学》');
  assert.equal(byKey.get('gpr').zh, '《法权哲学原理》');

  // Verified mainland Chinese academic translations on secondary works
  assert.equal(byKey.get('henrich_kontext').zh, '亨利希《语境中的黑格尔》');
  assert.equal(byKey.get('fulda_wdl').zh, '富尔达《黑格尔〈逻辑科学〉的导论问题》');
  assert.equal(byKey.get('jaeschke_arndt').zh, '耶什克&阿恩特《康德之后的德国古典哲学》');
  assert.equal(byKey.get('hogrebe').zh, '霍格雷贝《谓述与源起》');
  assert.equal(byKey.get('jaeschke_hb').zh, '耶什克《黑格尔手册》');
  assert.equal(byKey.get('duesing_subj').zh, '杜辛《主体性与自由》');
  assert.equal(byKey.get('houlgate_being').zh, '霍尔盖特《黑格尔论存在》');

  // Original-language German token scale sanity checks
  assert.ok(byKey.get('pdg').tokens >= 350000, 'Phänomenologie German original should be >= 350k tokens');
  assert.ok(byKey.get('krv').tokens >= 450000, 'KrV German original should be >= 450k tokens');
  assert.ok(byKey.get('wdl').tokens >= 500000, 'WdL German original should be >= 500k tokens');
  assert.ok(byKey.get('schelling_sw').tokens >= 4500000, 'Schelling SW should be >= 4.5M tokens');
  assert.ok(byKey.get('hegel_gw').tokens >= 15000000, 'Hegel GW should be >= 15M tokens');

  // Critical editions & reference sets marked set:true
  for (const k of ['kant_lex', 'schelling_sw', 'hegel_twa', 'kant_aa', 'fichte_ga', 'hegel_gw', 'hwph', 'heidegger_ga', 'mega2']) {
    assert.equal(byKey.get(k)?.set, true, `Edition ${k} must be marked set:true`);
  }

  // Analytic philosophy excluded per user preference
  for (const b of books) {
    const allTitles = `${b.zh} ${b.en} ${b.de || ''}`.toLowerCase();
    for (const excluded of ['wittgenstein', 'sellars', 'mcdowell', 'tractatus', 'philosophical investigations', 'mind and world']) {
      assert.equal(allTitles.includes(excluded), false, `Analytic title "${excluded}" must be excluded (${b.key})`);
    }
  }
});

test('HOME_BOOKS supports all 4 locales (0 Han CJK in en/de, German titles, 本/套) and nextBookPick rerolls cleanly', () => {
  const books = usageCore.HOME_BOOKS;
  for (const b of books) {
    assert.ok(b.zh && !b.zh.includes('《《'), `Malformed zh title on ${b.key}: ${b.zh}`);
    assert.ok(b.ja && !b.ja.includes('『『'), `Malformed ja title on ${b.key}: ${b.ja}`);
    assert.ok(b.en && !HAN_RE.test(b.en), `en title leaked CJK on ${b.key}: ${b.en}`);
    assert.ok(b.de && !HAN_RE.test(b.de), `de title leaked CJK on ${b.key}: ${b.de}`);
  }

  const krvIdx = books.findIndex((b) => b.key === 'krv');
  const gwIdx = books.findIndex((b) => b.key === 'hegel_gw');
  const rec = [{ cascadeId: 'c1', days: { '2026-12-07': { total: 50000000, calls: 10, input: 1000, output: 1000, cacheRead: 0, cacheWrite: 0 } } }];

  const singleZh = usageCore.aggregateUsageRollup(rec, 'all', (krvIdx + 0.5) / books.length, 'zh-CN', new Date('2026-12-08T00:00:00Z'));
  assert.ok(singleZh.funBook.includes('本《纯粹理性批判》'), `Expected 本 measure word for single book, got "${singleZh.funBook}"`);

  const setZh = usageCore.aggregateUsageRollup(rec, 'all', (gwIdx + 0.5) / books.length, 'zh-CN', new Date('2026-12-08T00:00:00Z'));
  assert.ok(setZh.funBook.includes('套《黑格尔全集（GW）》'), `Expected 套 measure word for critical edition, got "${setZh.funBook}"`);

  const singleDe = usageCore.aggregateUsageRollup(rec, 'all', (krvIdx + 0.5) / books.length, 'de', new Date('2026-12-08T00:00:00Z'));
  assert.ok(singleDe.funBook.includes('Kritik der reinen Vernunft'), `Expected authentic German title, got "${singleDe.funBook}"`);
  assert.equal(HAN_RE.test(singleDe.funBook), false);

  const setJa = usageCore.aggregateUsageRollup(rec, 'all', (gwIdx + 0.5) / books.length, 'ja', new Date('2026-12-08T00:00:00Z'));
  assert.ok(setJa.funBook.includes('セット'), `Expected セット measure word in ja for set, got "${setJa.funBook}"`);

  // nextBookPick always picks a distinct eligible book
  const curPick = (krvIdx + 0.5) / books.length;
  for (const r of [0, 0.25, 0.5, 0.99]) {
    const np = usageCore.nextBookPick(50000000, curPick, r);
    assert.notEqual(Math.floor(np * books.length), krvIdx, `nextBookPick must advance away from current index (${r})`);
  }
});
