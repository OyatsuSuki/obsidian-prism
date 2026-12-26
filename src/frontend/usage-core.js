(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.__agCsUsageCore = factory();
})(typeof globalThis < 'u' ? globalThis : window, () => {
  const fin = Number.isFinite, isA = Array.isArray, M = Math, mx = M.max, mn = M.min, fl = M.floor, rd = M.round, S = String;
  const isS = (v) => typeof v === 'string', isN = (v) => typeof v === 'number', isB = (v) => typeof v === 'bigint';
  const numOr = (v) => (isB(v) ? Number(v) : v), isObj = (v) => !!(v && typeof v === 'object');
  const toNum = (v) => { const n = isN(v) || isB(v) || isS(v) ? Number(v) : 0; return fin(n) ? n : 0; };
  const L4 = 'zh-CN,en,ja,de'.split(',');
  const resolveLang = (l) => {
    if (l === true) return 'zh-CN';
    const lo = S(l || '').trim().toLowerCase();
    return !lo ? 'en' : /^(?:yue|zh)(?:$|[-_])/.test(lo) ? 'zh-CN' : lo.match(/^(en|ja|de)(?:$|[-_])/)?.[1] || 'en';
  };
  const pick4 = (arr, l) => { const i = L4.indexOf(resolveLang(l)); return arr[i >= 0 ? i : 1] ?? arr[1]; };
  const HOME_RANGES = 'all|0|全部,All,全期間,Alle;30d|30|30 天,30d,30日間,30T;7d|7|7 天,7d,7日間,7T'.split(';').map((s) => {
    const [id, d, ls] = s.split('|'), a = ls.split(',');
    return { id, days: +d, labelZh: a[0], labelEn: a[1], labels: Object.fromEntries(L4.map((k, i) => [k, a[i]])) };
  });

  const wrapTitle = (s, l, r) => (s.includes(l) ? s : l + s + r);
  const HOME_BOOKS = `aufklaerung|5.8|什么是启蒙？|啓蒙とは何か|What Is Enlightenment?|Was ist Aufklärung?
phil_rel|41|哲学与宗教|哲学と宗教|Philosophy and Religion|Philosophie und Religion
begriff_wl|45|论知识学或所谓哲学的概念|知識学の概念について|Concerning the Concept of the Wissenschaftslehre|Über den Begriff der Wissenschaftslehre
meditations|52|第一哲学沉思集|省察|Meditations on First Philosophy|Meditationen über die Erste Philosophie
gms|55|道德形而上学奠基|人倫の形而上学の基礎づけ|Groundwork of the Metaphysics of Morals|Grundlegung zur Metaphysik der Sitten
vom_ich|70|论自我作为哲学的本原|哲学の原理としての自我|Of the I as Principle of Philosophy|Vom Ich als Princip der Philosophie
freiheit|72|论人类自由的本质（自由论）|人間的自由の本質|Essence of Human Freedom|Freiheitsschrift
darstellung|78|对我的哲学体系的阐述|私の哲学体系の叙述|Presentation of My System|Darstellung meines Systems
differenz|86|费希特与谢林哲学体系的差异|差異論文|Difference Between Fichte's and Schelling's System|Differenzschrift
hogrebe|92|霍格雷贝《谓述与源起》|ホーグレーベ『述定と起源』|Hogrebe: Predication and Genesis|Hogrebe: Prädikation und Genesis
bestimmung|98|人的使命|人間の使命|The Vocation of Man|Die Bestimmung des Menschen
roedl_sco|98|罗德尔《自我意识与客观性》|レードル『自己意識と客観性』|Rödl: Self-Consciousness and Objectivity|Rödl: Selbstbewusstsein und Objektivität
glauben_wissen|99|信仰与知识|信仰と知|Faith and Knowledge|Glauben und Wissen
henrich_kontext|112|亨利希《语境中的黑格尔》|ヘンリッヒ『文脈のなかのヘーゲル』|Henrich: Hegel in Context|Henrich: Hegel im Kontext
weltalter|115|世界时代|世界年代|The Ages of the World|Die Weltalter
seliges_leben|119|极乐生活指南|浄福なる生への導き|The Way Towards the Blessed Life|Die Anweisung zum seligen Leben
kpv|123|实践理性批判|実践理性批判|Critique of Practical Reason|Kritik der praktischen Vernunft
neuer_phil|143|近代哲学史|近世哲学史|On the History of Modern Philosophy|Zur Geschichte der neueren Philosophie
reden_nation|148|对德意志民族的演讲|ドイツ国民に告ぐ|Addresses to the German Nation|Reden an die deutsche Nation
gpr|151|法权哲学原理|法の哲学|Elements of the Philosophy of Right|Grundlinien der Philosophie des Rechts
pippin_idealism|153|皮平《黑格尔的观念论》|ピピン『ヘーゲルの観念論』|Pippin: Hegel's Idealism|Pippin: Hegels Idealismus
ethica|164|伦理学|エチカ|Spinoza's Ethics|Spinozas Ethik
wl1794|168|全部知识学的基础（1794）|全知識学の基礎|Science of Knowledge (1794)|Grundlage der gesamten Wissenschaftslehre
bowman_neg|170|鲍曼《黑格尔与绝对否定性的形而上学》|ボウマン『ヘーゲルと絶対的否定性の形而上学』|Bowman: Hegel and Absolute Negativity|Bowman: Hegel und absolute Negativität
wl1804|193|1804年知识学（第二讲）|1804年の知識学|The Science of Knowing (1804)|Die Wissenschaftslehre (1804)
enzyklopaedie|197|哲学科学全面教学纲要|エンツュクロペディー|Encyclopaedia of the Philosophical Sciences|Enzyklopädie der philosophischen Wissenschaften
henrich_bkh|206|亨利希《在康德与黑格尔之间》|ヘンリッヒ『カントとヘーゲルのあいだ』|Henrich: Between Kant and Hegel|Henrich: Zwischen Kant und Hegel
fulda_wdl|207|富尔达《黑格尔〈逻辑科学〉的导论问题》|フルダ『ヘーゲル論理学序論の問題』|Fulda: Introducing Hegel's Logic|Fulda: Einleitung in Hegels Logik
buchheim|209|布赫海姆《万中之一》|ブッフハイム『万有の一』|Buchheim: One of All|Buchheim: Eins von Allem
sittenlehre|230|伦理学体系|道徳論の体系|The System of Ethics|Das System der Sittenlehre
sti|230|先验唯心论体系|超越論的観念論の体系|System of Transcendental Idealism|System des transzendentalen Idealismus
ideen_natur|235|一种自然哲学的理念|自然哲学の理念|Ideas for a Philosophy of Nature|Ideen zu einer Philosophie der Natur
duesing_subj|236|杜辛《主体性与自由》|デュージング『主観性と自由』|Düsing: Subjectivity and Freedom|Düsing: Subjektivität und Freiheit
republic|250|理想国|国家|The Republic|Politeia
foerster25|256|福斯特《哲学的二十五年》|フェルスター『哲学の25年』|Förster: The Twenty-Five Years of Philosophy|Förster: Die 25 Jahre der Philosophie
metaphysics|258|形而上学|形而上学|Aristotle's Metaphysics|Aristoteles' Metaphysik
naturrecht|262|自然法权基础|自然法の基礎|Foundations of Natural Right|Grundlage des Naturrechts
treatise|300|人性论|人間本性論|A Treatise of Human Nature|Traktat über die menschliche Natur
kuj|308|判断力批判|判断力批判|Critique of the Power of Judgment|Kritik der Urteilskraft
phil_kunst|318|艺术哲学|芸術の哲学|The Philosophy of Art|Philosophie der Kunst
weltgeschichte|338|世界历史哲学讲演录|歴史哲学講義|Lectures on World History|Vorlesungen über die Philosophie der Weltgeschichte
suz|373|存在与时间|存在と時間|Being and Time|Sein und Zeit
gabriel_mythos|379|加布里尔《神话中的人》|ガブリエル『神話のなかの人間』|Gabriel: Der Mensch im Mythos
pdg|385|精神现象学|精神現象学|Phenomenology of Spirit|Phänomenologie des Geistes
wum|420|真理与方法|真理と方法|Truth and Method|Wahrheit und Methode
brandom_trust|447|布兰顿《信任的精神》|ブランダム『信頼の精神』|Brandom: A Spirit of Trust
krv|492|纯粹理性批判|純粋理性批判|Critique of Pure Reason|Kritik der reinen Vernunft
houlgate_being|520|霍尔盖特《黑格尔论存在》|ホウルゲイト『存在をめぐるヘーゲル』|Houlgate: Hegel on Being
junge_hegel|536|卢卡奇《青年黑格尔》|ルカーチ『若きヘーゲル』|Lukács: The Young Hegel|Lukács: Der junge Hegel
wdl|560|逻辑科学|大論理学|Science of Logic|Wissenschaft der Logik
rel_phil|574|宗教哲学讲演录|宗教哲学講義|Lectures on the Philosophy of Religion|Vorlesungen über die Philosophie der Religion
jaeschke_arndt|616|耶什克&阿恩特《康德之后的德国古典哲学》|イェシュケ＝アルント『カント以後のドイツ古典哲学』|Jaeschke & Arndt: Classical German Philosophy|Jaeschke & Arndt: Klassische Deutsche Philosophie
phil_myth|656|神话哲学|神話の哲学|Philosophy of Mythology|Philosophie der Mythologie
lu|676|逻辑研究|論理学研究|Logical Investigations|Logische Untersuchungen
phil_off|697|启示哲学|啓示の哲学|Philosophy of Revelation|Philosophie der Offenbarung
jaeschke_hb|792|耶什克《黑格尔手册》|イェシュケ『ヘーゲル・ハンドブック』|Jaeschke: Hegel Handbook|Jaeschke: Hegel-Handbuch
aesthetik|918|美学讲演录|美学講義|Lectures on Fine Art|Vorlesungen über die Ästhetik
kapital|1800|资本论（全三卷）|資本論（全3巻）|Capital (Vols. I–III)|Das Kapital (Bd. I–III)
kant_lex|*3430|康德词典（Kant-Lexikon）|カント事典|the Kant-Lexikon|das Kant-Lexikon
schelling_sw|*4960|谢林全集（SW）|シェリング全集（SW）|Schelling's Sämmtliche Werke|Schellings Sämmtliche Werke
hegel_twa|*5800|黑格尔著作集（20卷）|ヘーゲル著作集（全20巻）|Hegel's Werke in 20 Bänden|Hegels Werke in 20 Bänden
kant_aa|*11500|康德全集（AA）|カント全集（AA）|Kant's Akademie-Ausgabe|Kants Akademie-Ausgabe
fichte_ga|*13300|费希特全集（GA）|フィヒテ全集（GA）|Fichte's Gesamtausgabe (GA)|Fichtes Gesamtausgabe (GA)
hegel_gw|*16800|黑格尔全集（GW）|ヘーゲル全集（GW）|Hegel's Gesammelte Werke (GW)|Hegels Gesammelte Werke (GW)
hwph|*20000|哲学历史词典（HWPh）|哲学歴史辞典（HWPh）|Historisches Wörterbuch der Philosophie
heidegger_ga|*30800|海德格尔全集（GA）|ハイデッガー全集（GA）|Heidegger's Gesamtausgabe (GA)|Heideggers Gesamtausgabe (GA)
mega2|*56000|马克思恩格斯全集（MEGA²）|マルクス＝エンゲルス全集（MEGA²）|Marx-Engels-Gesamtausgabe (MEGA²)`.split('\n').map((row) => {
    const [key, tk, z0, j0, en, de] = row.split('|'), set = tk[0] === '*';
    return { key, tokens: rd(+(set ? tk.slice(1) : tk) * 1000), set, zh: wrapTitle(z0, '《', '》'), ja: wrapTitle(j0, '『', '』'), en, de: de || en };
  });

  const hBkT = (b, l) => (!b ? '' : (l = resolveLang(l), l === 'zh-CN' ? b.zh : l === 'ja' ? b.ja || b.en : l === 'de' ? b.de || b.en : b.en));
  const pad2 = (v) => (v < 10 ? '0' + v : S(v));
  const hDayK = (date) => { const d = date instanceof Date ? date : new Date(numOr(date)); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
  const hRngS = (days, now) => { if (!days) return null; const s = now ? new Date(now.getTime()) : new Date(); s.setHours(0, 0, 0, 0); s.setDate(s.getDate() - days + 1); return hDayK(s); };
  const fmtHC = (c) => S(rd(toNum(c))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fmtHH = (hour, langOrZh) => {
    const h = ((fl(toNum(hour)) % 24) + 24) % 24, h12 = h % 12 || 12, pm = h >= 12 ? 1 : 0, l = resolveLang(langOrZh);
    if (l === 'de') return h + ' Uhr';
    if (l === 'en') return h12 + (pm ? ' PM' : ' AM');
    const [a, b, s] = pick4(['上午 |下午 | 点', '', '午前 |午後 | 時', ''], l).split('|');
    return (pm ? b : a) + h12 + s;
  };
  const tsToMs = (ts) => {
    if (!ts) return 0;
    if (isN(ts)) return fin(ts) ? ts : 0;
    if (isS(ts) || isB(ts)) {
      const p = isS(ts) ? Date.parse(ts) : NaN;
      if (p > 0) return p;
      const n = toNum(ts);
      return n > 0 ? (n > 1e11 ? n : n * 1000) : 0;
    }
    const s = toNum(ts.seconds);
    return s > 0 ? s * 1000 + fl(toNum(ts.nanos) / 1e6) : 0;
  };
  const PH_RE = /^model_placeholder_/i;
  const ROLLUP_ALIAS = {
    model_openai_gpt_oss_120b_medium: 'GPT-OSS 120B (Medium)',
    ...Object.fromEntries(
      '318,319,320:Gemini 3.8 Flash:High,Medium,Low|381:Gemini Flash Next:|427,437,438:Gemini Carbon:High,Medium,Low|532,533,534,535:Gemini Neon:High,Medium,Low,XHigh|556,557,558,559:Gemini Helium:High,Medium,Low,XHigh|525,526,527,528:Gemini Hydrogen:High,Medium,Low,XHigh|537,667:Orchestrator:Neon,Carbon|400,401,402:Claude Opus 5.5:Low,Medium,High|403,404,405:Claude Sonnet 5.5:Low,Medium,High|35:Claude Sonnet 4.6:Thinking|26:Claude Opus 4.6:Thinking'
        .split('|')
        .flatMap((row) => {
          const [ids, base, effs] = row.split(':'), es = effs.split(',');
          return ids.split(',').map((id, i) => [`model_placeholder_m${id}`, es[i] ? `${base} (${es[i]})` : base]);
        })
    ),
  };
  const capW = (w) => (w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : '');
  const fmtEff = (e) => (!e || e === 'n' || e === 'tiered' || e === 'default' ? '' : e === 'xhigh' ? 'XHigh' : e === 'extra-high' ? 'Extra High' : capW(e));
  const normRollupModel = (raw) => {
    const t = S(raw || '').trim();
    if (!t) return 'Unknown';
    const al = ROLLUP_ALIAS[t.toLowerCase()];
    if (typeof al === 'string') return al;
    if (PH_RE.test(t)) return 'Unknown';
    const cl = t.replace(/\s*\[\s*\d+(?:\.\d+)?\s*[km](?:-context)?\s*\]/ig, '').trim();
    const n = cl.toLowerCase().replace(/^model[-_]+(?!placeholder)/, '').replace(/(\d)[._-](\d)/g, '$1.$2').replace(/[\s()_]+/g, '-').replace(/(?:^|-)tiered(?=-|$)/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
    let m = n.match(/^gemini-(3(?:\.\d+)?|2\.5)-(flash-lite|flash|pro|ultra|lite)(?:-(n|xhigh|extra-high|extra|high|medium|low|thinking|default))?(?:-[a-z])?$/);
    if (m) { const f = m[2].split('-').map(capW).join(' '), e = fmtEff(m[3]); return `Gemini ${m[1]} ${f}${e ? ` (${e})` : ''}`; }
    m = n.match(/^gemini-(?:4-)?(neon|carbon|argon|hydrogen|helium|pro|flash(?:-next)?|ultra|lite)(?:-(?:[a-z]-)?(xhigh|extra-high|extra|high|medium|low|thinking|default|n)(?:-[a-z])?|-[a-z])?$/);
    if (m) { const e = fmtEff(m[2]); return `Gemini ${m[1].split('-').map(capW).join(' ')}${e ? ` (${e})` : ''}`; }
    m = n.match(/^gemini-4(?:\.\d+)?(?:-(n|xhigh|extra-high|extra|high|medium|low|thinking|default))?$/);
    if (m) { const e = fmtEff(m[1]); return `Gemini 4${e ? ` (${e})` : ''}`; }
    m = n.match(/^(?:gemini-pro-)?orchestrator(?:-(neon|carbon|argon|hydrogen|helium))?$/);
    if (m) return `Orchestrator${m[1] ? ` (${capW(m[1])})` : ''}`;
    m = n.match(/^claude-(sonnet|opus|haiku)-(\d+(?:\.\d+)?)(?:-(thinking|extra-high|xhigh|high|medium|low|max))?(?:-\d{8})?$/);
    if (m) { const e = fmtEff(m[3]); return `Claude ${capW(m[1])} ${m[2]}${e ? ` (${e})` : ''}`; }
    return t;
  };

  const cleanM = (val) => {
    const m = val?.model;
    for (const raw of [val?.responseModelFull, val?.responseModel, val?.modelDisplayName, val?.selectedModel, val?.modelName, m]) {
      const s = S(raw || '').trim();
      if (s && (!PH_RE.test(s) || ROLLUP_ALIAS[s.toLowerCase()])) return raw === m && /^\d+$/.test(s) ? 'Model #' + s : s;
    }
    return 'unknown';
  };
  const eqId = (a, b) => !!(a && b && S(a).trim().toLowerCase() === S(b).trim().toLowerCase());
  const pickS = (...a) => S(a.find(Boolean) || '').trim();
  const isSub = (sum, selfId) => {
    if (!isObj(sum)) return false;
    const s = pickS(selfId, sum.cascadeId, sum.id), m = sum.trajectoryMetadata || {}, p = pickS(m.parentConversationId, sum.parentConversationId, sum.parentId), r = pickS(m.rootConversationId, sum.rootConversationId, sum.rootId);
    return !!((p && !eqId(p, s)) || (s && r && !eqId(r, s)) || toNum(m.nestingDepth) > 0 || (sum.subagent === true && !eqId(p, s) && !eqId(r, s)));
  };
  const normWs = (raw) => { let s = S(raw || '').trim(); if (!s) return ''; try { s = decodeURIComponent(s.replace(/^file:\/\//i, '')); } catch {} return s.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || ''; };
  const extWs = (sum, traj) => {
    if (isS(sum?.workspace) && sum.workspace.trim()) return normWs(sum.workspace);
    const tm = sum?.trajectoryMetadata, ws = sum?.workspaces || tm?.workspaces || traj?.metadata?.workspaces, f = isA(ws) ? ws[0] : null;
    return normWs(f?.workspaceFolderAbsoluteUri || f?.gitRootAbsoluteUri || f?.uri || f?.path || sum?.workspaceUri || sum?.workspacePath || tm?.workspaceUri || '');
  };
  const extPar = (sum, traj, selfId) => {
    const s = pickS(selfId, sum?.cascadeId, sum?.id, traj?.cascadeId), tm = sum?.trajectoryMetadata, p = pickS(tm?.parentConversationId, sum?.parentConversationId, sum?.parentId, traj?.metadata?.parentConversationId);
    if (p) return eqId(p, s) ? '' : p;
    const r = pickS(tm?.rootConversationId, sum?.rootConversationId, sum?.rootId);
    return r && s && !eqId(r, s) ? r : '';
  };

  const M_KEYS = 'input,output,cacheRead,cacheWrite,total,calls'.split(',');
  const mkMod = () => Object.fromEntries(M_KEYS.map((k) => [k, 0]));
  const mkDay = () => ({ ...mkMod(), hours: new Array(24).fill(0), models: {} });
  const addHrs = (t, s) => {
    if (isA(s)) for (let h = 0; h < 24; h++) t[h] += toNum(s[h]);
    else if (s) for (const k in s) { const h = +k; if (h >= 0 && h < 24) t[h] += toNum(s[k]); }
  };

  const hGrid = (dayTotalsMap, nowDate) => {
    const today = nowDate ? new Date(nowDate.getTime()) : new Date();
    today.setHours(0, 0, 0, 0);
    const start = new Date(today);
    start.setDate(start.getDate() - 181);
    start.setDate(start.getDate() - start.getDay());
    const cells = [];
    let peak = 0;
    for (const cur = new Date(start); cur <= today; cur.setDate(cur.getDate() + 1)) {
      const key = hDayK(cur), tokens = toNum(dayTotalsMap[key]);
      if (tokens > peak) peak = tokens;
      cells.push({ date: key, tokens, level: 0 });
    }
    for (const c of cells) if (c.tokens > 0 && peak > 0) c.level = mx(1, mn(5, M.ceil((c.tokens / peak) * 5)));
    return { cells, peak };
  };

  const L4_T = `你的 Token 用量相当于 {c} {u}{t}。|You've used ~{c}× the tokens in {t}.|消費トークン数は{t} {c} {u}分に相当します。|Verbraucht: ~{c}× die Token von {t}.
预计 {e}后耗尽|Est. empty in {e}|約{e}で枯渇予測|Leer in ~{e}
{e}后重置 · 预计结余 {p}%|Resets in {e} · Est. {p}% left|{e}後に更新 · 予測残 {p}%|Reset in {e} · Ca. {p}%
模型配额|Quota Pool|クォータ|Kontingent
即将刷新|Refreshing|間もなく更新|Aktualisiert
提前耗尽|Depleting early|早期枯渇予測|Bald erschöpft
配速偏紧|Burning fast|消費やや速め|Hoher Verbrauch
配额充裕|On track|ペース良好|Im Plan
待命充裕|Standby|待機中|Bereit
偏快|Fast|速め|Schnell
正常|On pace|適正|Im Takt
偏慢|Slow|緩やか|Langsam
应余 {p}%|Exp {p}%|目安 {p}%|Soll {p}%`.split('\n').map((s) => s.split('|'));
  const t4 = (i, l) => pick4(L4_T[i], l);

  // ── v0.9.1 Quota Pools, Argon Weekly Allowance & Linear Depletion Forecast ──
  const Q_AR = /argon|wtu/i, Q_CL = /claude|anthropic|gpt|openai/i, Q_GM = /gemini|google|neon|carbon|hydrogen|helium|(?:^|[^a-z0-9])m(?:427|535)(?![a-z0-9])|orchestrator/i;
  const qKindOf = (s, fb) => (!fb && Q_AR.test(s) ? 'gemini-argon' : Q_CL.test(s) ? 'claude' : Q_GM.test(s) ? 'gemini' : fb && Q_AR.test(s) ? 'gemini-argon' : '');
  const quotaGroupKind = (g) => (!isObj(g) ? 'other' : qKindOf([g.id, g.groupId, g.name, g.label, g.displayName, g.windows?.['5h']?.id || g.fiveHour?.id, g.windows?.weekly?.id || g.weekly?.id].join(' ')) || (g.description && qKindOf(g.description, 1)) || 'other');
  const Q_KIND_LBL = { 'gemini-argon': 'Gemini (Argon)', claude: 'Claude / GPT', gemini: 'Gemini' };
  const quotaRemaining = (b) => {
    if (!isObj(b) || b.available === false || b.disabled === true) return null;
    if (b.expired === true) return 1;
    const r = numOr(b.remaining ?? b.remainingFraction), n = isN(r) ? r : isS(r) && r.trim() ? Number(r) : NaN;
    return fin(n) ? mx(0, mn(1, n)) : null;
  };
  const quotaWindows = (g) => (isObj(g) ? [['5h', g.windows?.['5h'] || g.fiveHour], ['weekly', g.windows?.weekly || g.weekly]].filter(([, b]) => b && quotaRemaining(b) !== null) : []);
  const ETA_U = '天|小时|分|分钟|,d|h|m|m| ,日|時間|分|分|,T|Std|m|m| '.split(',');
  const fmtEtaSec = (s, l) => {
    const d = fl(s / 86400), h = fl((s % 86400) / 3600), m = fl((s % 3600) / 60), u = pick4(ETA_U, l).split('|');
    return d > 0 ? `${d}${u[0]}${u[4]}${h}${u[1]}` : h > 0 ? `${h}${u[1]}${u[4]}${m}${u[2]}` : `${mx(1, m)}${u[3]}`;
  };
  const shortEta = (ms, l) => { l = resolveLang(l); const v = numOr(ms); return v > 0 && fin(v) ? fmtEtaSec(mx(1, rd(v / 1000)), l) : t4(4, l); };
  const paceOf = (r, e, d) => (r <= .01 && e > .02) || d <= -.05 ? 'fast' : d >= .05 ? 'slow' : 'on_track';
  const quotaForecast = (bucket, windowKey, nowMs = Date.now()) => {
    const rem = quotaRemaining(bucket);
    if (rem === null) return null;
    const now = numOr(nowMs), spanMs = windowKey === 'weekly' ? 6048e5 : 18e6, r0 = numOr(bucket?.resetAt ?? bucket?.resetTime);
    const resetMs = isN(r0) ? (r0 > 1e11 ? r0 : r0 * 1000) : (tsToMs(r0) || NaN);
    const leftMs = fin(resetMs) ? mx(0, mn(spanMs, resetMs - now)) : 0;
    const expectedRemaining = leftMs && leftMs < spanMs && (rem < .995 || leftMs < spanMs * .98) ? +(leftMs / spanMs).toFixed(4) : null;
    const paceDelta = expectedRemaining === null ? null : +(rem - expectedRemaining).toFixed(4);
    const paceTrend = expectedRemaining === null ? 'idle' : paceOf(rem, expectedRemaining, paceDelta);
    const mk = (endRemaining, forecastDrop, willExhaust, exhaustInMs, paceRatio, status) => ({
      window: windowKey, remaining: rem, endRemaining, forecastDrop, willExhaust, exhaustInMs, paceRatio, status,
      resetAtMs: fin(resetMs) ? resetMs : null, resetInMs: leftMs, expectedRemaining, paceDelta, paceTrend,
    });
    if (!leftMs) return mk(rem, 0, false, null, 0, rem < 1 ? 'ok' : 'idle');
    const elapsedMs = spanMs - leftMs, used = 1 - rem;
    if (used < 0.005 || elapsedMs < 18e4) return mk(rem, 0, rem <= 0.005, rem <= 0.005 ? 0 : null, 0, rem <= 0.005 ? 'exhaust' : 'idle');
    const burn = used / mx(elapsedMs, windowKey === 'weekly' ? 72e5 : 9e5), endRem = mx(0, mn(rem, rem - burn * leftMs));
    const pace = used / mx(.02, elapsedMs / spanMs), toZero = rem / burn;
    const exh = rem <= 0.01 || (toZero < leftMs * 0.95 && used >= 0.06);
    return mk(endRem, mx(0, rem - endRem), exh, fin(toZero) && exh ? mx(0, rd(toZero)) : null, +pace.toFixed(2), exh ? 'exhaust' : pace > 1.18 && used >= 0.05 ? 'tight' : used < 0.01 ? 'idle' : 'ok');
  };
  const quotaPaceMeta = (fc, l) => {
    if (!fin(fc?.expectedRemaining)) return null;
    const rem = fc.remaining, exp = fc.expectedRemaining;
    const delta = fc.paceDelta ?? +(rem - exp).toFixed(4), trend = paceOf(rem, exp, delta);
    const sev = trend === 'fast' ? (rem <= 0.15 || delta <= -0.2 ? 2 : 1) : 0;
    const label = t4(trend === 'fast' ? 9 : trend === 'slow' ? 11 : 10, l);
    const remPct = rd(rem * 100), expPct = rd(exp * 100), signedDiff = remPct - expPct, diffPct = M.abs(signedDiff);
    const expectedText = t4(12, l).replace('{p}', S(expPct));
    const diffTag = signedDiff && trend !== 'on_track' ? ` (${signedDiff > 0 ? '+' : ''}${signedDiff}%)` : '';
    const full = `${expectedText} · ${label}${diffTag}`;
    return { expectedRemaining: exp, expectedPct: expPct, remainingPct: remPct, delta, signedDiff, diffPct, trend, sev, onFill: exp <= rem, label, expectedText, detail: expectedText, full };
  };
  const durSec = (d) => (!d ? 0 : isObj(d) ? toNum(d.seconds) + toNum(d.nanos) / 1e9 : toNum(d));
  const tsSec = (ts) => (!ts ? 0 : isS(ts) ? (fin(Date.parse(ts)) ? Date.parse(ts) / 1000 : toNum(ts)) : durSec(ts));
  const Q_IDX = { exhaust: 5, tight: 6, ok: 7, idle: 8 };

  return {
    HOME_HEAT_WEEKS: 26, HOME_HEAT_RAMP: [8, 28, 52, 76, 100], HOME_HEAT_STEPS: 5, HOME_CHART_DAYS: 30, HOME_MODEL_ROWS: 6, HOME_RANGES, HOME_BOOKS,
    resolveLang, homeBookTitle: hBkT, nextBookPick: (t, p, r = M.random()) => { let e = 0, n = HOME_BOOKS.length; while (e < n && HOME_BOOKS[e].tokens <= toNum(t)) e++; if (e < 2) return p; let c = mn(e - 1, mx(0, fl(toNum(p) * n))), x = fl(mx(0, mn(0.999999, r)) * (e - 1)); return ((x >= c ? x + 1 : x) + 0.5) / n; }, homeDayKey: hDayK, homeRangeStart: hRngS, formatHomeCount: fmtHC, formatHomeHour: fmtHH,
    isSubagentSummary: isSub, extractWorkspaceId: extWs, homeHeatGrid: hGrid, quotaGroupKind, quotaRemaining, quotaWindows, shortEta, quotaForecast, quotaPaceMeta, durSec, tsSec,
    analyzeTrajectoryForUsage: (t0, s0, cid) => {
      const t = t0?.response?.trajectory || t0?.trajectory || t0 || {}, st = isA(t.steps) ? t.steps : [], gmL = isA(t.generatorMetadata) ? t.generatorMetadata : [], sTm = new Map();
      for (let i = 0; i < st.length; i++) { const ms = tsToMs(st[i]?.metadata?.createdAt || st[i]?.createdAt); if (ms > 0) sTm.set(i, ms); }
      const cMs = tsToMs(s0?.createdTime) || tsToMs(t?.metadata?.createdAt) || 0, lMs = tsToMs(s0?.lastModifiedTime) || 0, fbMs = lMs || cMs || 0;
      const span = mx(1, toNum(s0?.stepCount ?? t0?.numTotalSteps ?? st.length ?? 1)), days = {};
      let calls = 0;
      for (const gm of gmL) {
        const val = gm?.metadata?.value || gm?.chatModel, u = val && (val.usage || val.retryInfos?.[val.retryInfos.length - 1]?.usage || gm?.usage);
        if (!u) continue;
        const i0 = toNum(u.inputTokens), cr = toNum(u.cacheReadTokens), cw = toNum(u.cacheWriteTokens), o0 = toNum(u.outputTokens), tot = i0 + cr + cw + o0;
        if (tot <= 0 && !i0 && !o0) continue;
        calls += 1;
        const sI = isA(gm.stepIndices) ? gm.stepIndices : [];
        let ts = 0;
        for (const idx of sI) if ((ts = sTm.get(numOr(idx)) || 0)) break;
        if (!ts) {
          const cm = tsToMs(val?.chatStartMetadata?.createdAt);
          ts = cm > 0 ? cm : !st.length && cMs > 0 && lMs > cMs && sI.length > 0 ? rd(cMs + mn(1, mx(0, toNum(sI[0]) / span)) * (lMs - cMs)) : fbMs;
        }
        if (!ts) continue;
        const d = new Date(ts), day = days[hDayK(d)] ||= mkDay(), mod = day.models[cleanM(val)] ||= mkMod();
        for (const o of [day, mod]) { o.calls += 1; o.input += i0; o.output += o0; o.cacheRead += cr; o.cacheWrite += cw; o.total += tot; }
        day.hours[d.getHours()] = (day.hours[d.getHours()] || 0) + 1;
      }
      return {
        cascadeId: S(cid || t.cascadeId || ''),
        stepCount: mx(toNum(s0?.stepCount), toNum(t0?.numTotalSteps), st.length),
        lastModifiedSec: toNum(s0?.lastModifiedSec) || toNum(s0?.lastModifiedTime?.seconds) || (lMs > 0 ? fl(lMs / 1000) : 0),
        gmCount: toNum(t0?.numTotalGeneratorMetadata ?? gmL.length),
        subagent: isSub(s0, cid), workspace: extWs(s0, t), parentId: extPar(s0, t, cid), calls, days,
      };
    },
    mergeUsageRecordDelta: (b0, d0, nm = {}) => {
      if (!b0?.days) return d0;
      const days = {};
      for (const src of [b0.days, d0?.days]) {
        for (const dk in src || {}) {
          const dd = src[dk];
          if (!dd) continue;
          const dst = days[dk] ||= mkDay();
          for (const k of M_KEYS) dst[k] += toNum(dd[k]);
          addHrs(dst.hours, dd.hours);
          for (const mk in dd.models || {}) if (dd.models[mk]) { const dm = dst.models[mk] ||= mkMod(); for (const k of M_KEYS) dm[k] += toNum(dd.models[mk][k]); }
        }
      }
      const cid = S(nm.cascadeId ?? d0?.cascadeId ?? b0.cascadeId ?? '');
      const p = S(nm.parentId ?? d0?.parentId ?? b0.parentId ?? '').trim(), r = S(nm.rootId ?? d0?.rootId ?? b0.rootId ?? '').trim();
      const sp = eqId(p, cid) || (!p && eqId(r, cid)), bp = eqId(b0.parentId, cid) || (!b0.parentId && eqId(b0.rootId || b0.rootConversationId, cid));
      return {
        cascadeId: cid, stepCount: toNum(nm.stepCount ?? d0?.stepCount ?? b0.stepCount ?? 0),
        lastModifiedSec: toNum(nm.lastModifiedSec ?? d0?.lastModifiedSec ?? b0.lastModifiedSec ?? 0),
        gmCount: toNum(nm.gmCount ?? d0?.gmCount ?? b0.gmCount ?? 0),
        subagent: sp ? false : Boolean(nm.subagent ?? d0?.subagent ?? (bp ? false : b0.subagent)),
        workspace: S(nm.workspace ?? d0?.workspace ?? b0.workspace ?? ''), parentId: sp ? '' : p, calls: toNum(b0.calls) + toNum(d0?.calls), days,
      };
    },
    aggregateUsageRollup: (recs, rId, bPk, zh, nowD, opts = {}) => {
      const list = isA(recs) ? recs : [], rObj = HOME_RANGES.find((r) => r.id === rId) || HOME_RANGES[0], st0 = hRngS(rObj.days, nowD);
      const inR = (d) => st0 === null || d >= st0, wsF = isS(opts?.workspace) && opts.workspace && opts.workspace !== 'all' ? opts.workspace : '', incA = opts?.includeArchived !== false;
      const byId = new Map();
      for (const r of list) if (r?.cascadeId) byId.set(r.cascadeId, r);
      const walk = (rec, fn) => { for (let c = rec, h = 0; c && h < 5; h++) { const v = fn(c); if (v) return v; if (!c.parentId || eqId(c.parentId, c.cascadeId)) break; c = byId.get(c.parentId); } return ''; };

      let totT = 0, mT = 0, subT = 0, totC = 0, totIn = 0, totCR = 0, hasA = false;
      const cc = [0, 0, 0, 0], sets = [new Set(), new Set(), new Set(), new Set()], actD = new Set();
      const hrs = new Array(24).fill(0), mTot = {}, dTot = {}, dMod = {}, wsM = {};

      for (let i = 0; i < list.length; i++) {
        const rec = list[i];
        if (!rec?.days) continue;
        const rid = rec.cascadeId || S(i), isC = !!rec._cold, cN = isC ? mx(1, toNum(rec._sc || 1)) : 1;
        const bump = (idx) => (isC ? (cc[idx] += cN) : sets[idx].add(rid));
        const isS0 = !!(rec.subagent && !eqId(rec.parentId, rec.cascadeId) && (rec.parentId || !eqId(rec.rootId || rec.rootConversationId, rec.cascadeId)));
        const isA0 = !!walk(rec, (c) => c.archived);
        if (!isS0 && isA0) hasA = true;
        const wsId = S(walk(rec, (c) => c.workspace) || ''), dKs = Object.keys(rec.days), okW = !wsF || wsId === wsF;
        if (!isS0 && isA0 && okW && dKs.some((dk) => inR(dk) && (toNum(rec.days[dk]?.total) > 0 || toNum(rec.days[dk]?.calls) > 0))) bump(2);
        if (!incA && isA0) continue;

        const wsE = wsId ? (wsM[wsId] ||= { id: wsId, tokens: 0, s: new Set(), c: 0 }) : null;
        let hitS = false, hitW = false;
        const cMod = isC && !isS0 ? new Set() : null;
        for (const dk of dKs) {
          const day = rec.days[dk];
          if (!day) continue;
          const dT = toNum(day.total), dC = toNum(day.calls), okR = inR(dk);
          if (wsE && okR) { wsE.tokens += dT; if (!isS0 && (dT > 0 || dC > 0)) isC ? (!hitW && (wsE.c += cN, hitW = true)) : wsE.s.add(rid); }
          if (!okW) continue;
          dTot[dk] = (dTot[dk] || 0) + dT;
          if (day.models) { const dm = dMod[dk] ||= {}; for (const mId in day.models) { const nm = normRollupModel(mId); dm[nm] = (dm[nm] || 0) + toNum(day.models[mId].total); } }
          if (!okR) continue;
          if (dT > 0 || dC > 0) { if (dk !== '1970-01-01') actD.add(dk); if (!hitS) { hitS = true; if (isS0) bump(3); else { bump(0); if (!isA0) bump(1); } } }
          totT += dT;
          if (isS0) subT += dT; else mT += dT;
          totC += dC;
          const dCR = toNum(day.cacheRead);
          totIn += toNum(day.input) + dCR + toNum(day.cacheWrite);
          totCR += dCR;
          addHrs(hrs, day.hours);
          for (const mId in day.models || {}) {
            const md = day.models[mId], nm = normRollupModel(mId), en = mTot[nm] ||= { id: nm, ...mkMod(), tokens: 0, subagentTokens: 0, s: new Set(), c: 0 }, mt = toNum(md.total);
            for (const k of M_KEYS) if (k !== 'total') en[k] += toNum(md[k]);
            en.tokens += mt;
            if (isS0) en.subagentTokens += mt;
            else if (cMod) { if (!cMod.has(nm)) { cMod.add(nm); en.c += cN; } }
            else en.s.add(rid);
          }
        }
      }

      let bH = 0, hS = 0;
      for (let h = 0; h < 24; h++) { hS += hrs[h]; if (hrs[h] > hrs[bH]) bH = h; }
      const models = Object.values(mTot).map(({ s, c, ...m }) => { const inp = m.input + m.cacheRead + m.cacheWrite; return { ...m, cacheHitRate: inp > 0 ? m.cacheRead / inp : null, sessions: s.size + c }; }).sort((a, b) => b.tokens - a.tokens || b.calls - a.calls || a.id.localeCompare(b.id));
      const workspaces = Object.values(wsM).map((w) => ({ id: w.id, tokens: w.tokens, sessions: w.s.size + w.c })).filter((w) => w.tokens > 0 || w.sessions > 0).sort((a, b) => b.tokens - a.tokens || a.id.localeCompare(b.id));

      let funBook = null;
      if (totT > 0) {
        const pk = isN(bPk) && fin(bPk) ? mx(0, mn(0.999999, bPk)) : 0.07;
        let idx = mn(HOME_BOOKS.length - 1, fl(pk * HOME_BOOKS.length));
        while (idx >= 0 && totT < HOME_BOOKS[idx].tokens) idx -= 1;
        if (idx >= 0) { const b = HOME_BOOKS[idx], l = resolveLang(zh), u = l === 'ja' ? (b.set ? 'セット' : '冊') : (b.set ? '套' : '本'); funBook = t4(0, l).replace('{c}', fmtHC(mx(1, rd(totT / b.tokens)))).replace('{u}', u).replace('{t}', hBkT(b, l)); }
      }
      const cSt = hRngS(rObj.days > 0 && rObj.days < 30 ? rObj.days : 30, nowD);
      return {
        sessions: sets[0].size + cc[0], activeSessions: sets[1].size + cc[1], archivedSessions: sets[2].size + cc[2], hasArchived: hasA, subagentSessions: sets[3].size + cc[3],
        calls: totC, tokens: totT, mainTokens: mT, subagentTokens: subT, totalInput: totIn, cacheReadTokens: totCR,
        cacheHitRate: totIn > 0 ? totCR / totIn : null, activeDays: actD.size,
        peakHour: hS > 0 ? fmtHH(bH, zh) : null, model: models[0]?.id || null,
        grid: hGrid(dTot, nowD), funBook, models,
        modelDays: Object.keys(dMod).filter((dk) => dk >= cSt).sort().map((dk) => ({ date: dk, models: dMod[dk] })),
        workspaces,
      };
    },
    homeRangeLabel: (r, l) => ((r = isS(r) ? HOME_RANGES.find((x) => x.id === r) || HOME_RANGES[0] : r) ? (r.labels && (r.labels[resolveLang(l)] ?? r.labels.en)) || r.labelEn || '' : ''),
    formatCompactTokens: (c) => { const v = toNum(c); for (const [b, u] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']]) { const s = rd((v / b) * 10) / 10; if (s >= 1) return s + u; } return S(rd(v)); },
    homeShortDateFormat: (l) => new Intl.DateTimeFormat(pick4('zh-CN,en-US,ja-JP,de-DE'.split(','), l), { month: 'short', day: 'numeric' }),
    homeShortDate: (f, d) => { const p = S(d || '').split('-'); return p.length === 3 ? f.format(new Date(+p[0], +p[1] - 1, +p[2])) : S(d || ''); },
    quotaGroupLabel: (g, l) => Q_KIND_LBL[quotaGroupKind(g)] || S(g?.name || g?.id || '').trim() || t4(3, l),
    chooseQuotaGroup: (groups, models, sid) => {
      const list = isA(groups) ? groups.filter(isObj) : [];
      if (!list.length) return null;
      if (sid) { const hit = list.find((g) => g.id === sid || g.name === sid); if (hit) return hit; }
      const byK = (k) => list.find((g) => quotaGroupKind(g) === k), ms = (isA(models) ? models.join(' ') : S(models || '')).toLowerCase();
      return (/argon/.test(ms) ? byK('gemini-argon') || byK('gemini') : /claude|anthropic|sonnet|opus|haiku|gpt|openai|o1|o3|o4/.test(ms) ? byK('claude') : /gemini|carbon|hydrogen|helium|(?:^|[^a-z0-9])m(?:427|535)(?![a-z0-9])|neon|orchestrator|pro|flash/.test(ms) ? byK('gemini') || byK('gemini-argon') : null) || list.find((g) => quotaWindows(g).length > 0) || list[0];
    },
    groupQuotaPace: (group, langOrZh, nowMs = Date.now()) => {
      const l = resolveLang(langOrZh), forecasts = quotaWindows(group).map(([wk, b]) => quotaForecast(b, wk, nowMs)).filter(Boolean);
      let primary = null;
      for (const f of forecasts) if (!primary || Q_IDX[f.status] < Q_IDX[primary.status]) primary = f;
      const status = primary ? primary.status : 'idle';
      const det = !primary ? '' : primary.willExhaust && primary.exhaustInMs !== null ? t4(1, l).replace('{e}', shortEta(primary.exhaustInMs, l)) : primary.resetInMs > 0 ? t4(2, l).replace('{e}', shortEta(primary.resetInMs, l)).replace('{p}', S(rd(primary.endRemaining * 100))) : '';
      return { status, label: t4(Q_IDX[status] ?? 8, l), detail: det, primary, forecasts };
    },
    axisMax: (peak) => {
      const p = numOr(peak);
      if (!(p > 0)) return 0;
      const m = 10 ** fl(M.log10(p)), s = p / m;
      return (s <= 1 ? 1 : s <= 2 ? 2 : s <= 2.5 ? 2.5 : s <= 5 ? 5 : 10) * m;
    },
    homeChartTicks: (widths, axisW, gap = 8, colGap = 2) => {
      const n = widths.length, col = n && axisW > 0 ? (axisW - colGap * (n - 1)) / n : 0;
      if (!(col > 0)) return [];
      const w0 = mx(0, ...widths), need = w0 + gap + mx(0, (w0 - col) / 2);
      let step = 1;
      while (step < n && step * (col + colGap) < need) step += 1;
      const boxes = [], kept = [];
      for (let i = n - 1; i >= 0; i -= step) boxes.unshift({ index: i, left: mn(mx(i * (col + colGap) + (col - widths[i]) / 2, 0), mx(axisW - widths[i], 0)) });
      for (let i = boxes.length - 1; i >= 0; i--) if (!kept[0] || boxes[i].left + widths[boxes[i].index] + gap <= kept[0].left) kept.unshift(boxes[i]);
      return kept;
    },
    createHomeModelColours: () => {
      const assigned = new Map();
      return (ids) => {
        const out = {};
        for (const id of [...new Set(ids)].sort()) {
          if (assigned.has(id)) { out[id] = assigned.get(id); continue; }
          const used = new Set(assigned.values());
          let h = 2166136261;
          for (let i = 0; i < id.length; i++) h = M.imul(h ^ id.charCodeAt(i), 16777619);
          let c = (h >>> 0) % 10;
          while (used.size < 10 && used.has(c)) c = (c + 1) % 10;
          assigned.set(id, c); out[id] = c;
        }
        return out;
      };
    },
    fmtK: (n) => { const v = toNum(n); return v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : S(rd(v)); },
    fmtInt: (n) => toNum(n).toLocaleString(),
    fmtPct: (p, d = 1) => toNum(p).toFixed(d) + '%',
    fmtSec: (s) => { const v = toNum(s); return v <= 0 ? '—' : v < 1 ? rd(v * 1000) + 'ms' : v.toFixed(1) + 's'; },
    fmtResetTime: (ts, l, nowS) => { const n0 = numOr(nowS), sec = (isObj(ts) ? tsSec(ts) : toNum(ts)) - (isN(n0) ? n0 : Date.now() / 1000); return sec <= 0 ? t4(4, l) : fmtEtaSec(sec, resolveLang(l)); },
  };
});
