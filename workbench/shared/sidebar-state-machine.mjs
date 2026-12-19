// Studio preview only. All changes, including permission prompts, are in memory.
export const PERMISSION_PROFILES = {
  spark: { autoExecutionPolicy: 'ask', fileAccessPolicy: 'project', sandboxMode: 'isolated' },
};

export function parseView(view) {
  if (view === '/') return { ok: true, cascadeId: null };
  const match = /^\/c\/([^/]+)$/.exec(view);
  try { if (match) return { ok: true, cascadeId: decodeURIComponent(match[1]) }; } catch {}
  return { ok: false };
}

const greetings = {
  'zh-CN': ['欢迎回来', '今天想聊什么？'],
  en: ['Welcome back', 'What’s on your mind?'],
  ja: ['おかえりなさい', '今日は何を話しましょうか？'],
  de: ['Willkommen zurück', 'Was beschäftigt dich?'],
};

export function normalizeGreetingLang(lang) {
  const code = String(lang).toLowerCase().split(/[-_]/)[0];
  return code === 'zh' ? 'zh-CN' : Object.hasOwn(greetings, code) ? code : 'en';
}

export function formatHeroGreeting(lang, name) {
  const [hello, headline] = greetings[normalizeGreetingLang(lang)];
  return { eyebrow: name ? hello + ' · ' + name : hello, headline };
}

export function createStudioFixture() {
  let state, catalog, confirm, pending;
  const knowledge = () => ({ kind: 'knowledge', folderId: null, sparkProjectId: null });
  const invalid = (code = 'INVALID_ARGUMENT') => ({ ok: false, error: { code, message: code } });
  const resetSandbox = () => {
    state = {
      storeId: crypto.randomUUID(), schemaVersion: 2, rev: 0, navRev: 0, draftRev: 0,
      currentView: '/', activeMode: 'code', modeLastView: { code: '/', chat: '/' },
      chatDraft: knowledge(), assignments: Object.create(null), knowledgeFolders: [], sparkProjects: [],
    };
    catalog = { health: 'ready', items: [] };
    pending = null;
    confirm = false;
    return getState();
  };
  function getState(result) {
    const chatAssignedIds = Object.keys(state.assignments);
    const chat = catalog.items.filter(item => state.assignments[item.cascadeId]);
    const placed = field => group => ({
      ...group, items: chat.filter(item => state.assignments[item.cascadeId][field] === group.id),
    });
    const roots = chat.filter(item => state.assignments[item.cascadeId].kind === 'knowledge');
    const chatSidebar = {
      knowledge: {
        totalCount: roots.length, rootItems: roots.filter(item => !state.assignments[item.cascadeId].folderId),
        folders: state.knowledgeFolders.map(placed('folderId')),
      },
      spark: { totalCount: chat.length - roots.length, projects: state.sparkProjects.map(placed('sparkProjectId')) },
    };
    const targetMode = state.activeMode === 'code' ? 'chat' : 'code';
    const items = catalog.items.filter(item => ['blocked', 'running'].includes(item.status) &&
      Boolean(state.assignments[item.cascadeId]) === (targetMode === 'chat'));
    const backgroundBadge = items.length ? {
      targetMode, items, count: items.length, status: items.some(i => i.status === 'blocked') ? 'blocked' : 'running',
    } : null;
    const snapshot = structuredClone({ ...state, chatAssignedIds, chatSidebar, backgroundBadge });
    return { ok: true, snapshot, result: result ?? snapshot };
  }
  function navigate(mode, view) {
    state.activeMode = mode;
    state.currentView = state.modeLastView[mode] = view;
    state.navRev++;
  }
  function handleRpc({ action, payload: p = {}, storeId, baseRev }) {
    if (storeId && (storeId !== state.storeId || baseRev !== state.rev)) return invalid('STALE_STATE');
    const folder = state.knowledgeFolders.find(f => f.id === p.folderId);
    const project = state.sparkProjects.find(f => f.id === (p.sparkProjectId || p.selectionToken));
    let result = {};
    switch (action) {
      case 'switch-mode':
      case 'navigate':
      case 'open-background-task': {
        const mode = p.to || p.mode || p.targetMode || state.activeMode;
        const view = p.view || (p.cascadeId ? '/c/' + encodeURIComponent(p.cascadeId) : state.modeLastView[mode]);
        if (!['chat', 'code'].includes(mode) || !parseView(view).ok) return invalid();
        navigate(mode, view);
        break;
      }
      case 'set-chat-draft':
        if (!['knowledge', 'spark'].includes(p.draft?.kind)) return invalid();
        state.chatDraft = { ...knowledge(), ...p.draft };
        state.draftRev++;
        break;
      case 'create-knowledge-folder':
        result = { id: crypto.randomUUID(), name: String(p.name), collapsed: false };
        state.knowledgeFolders.push(result);
        break;
      case 'rename-knowledge-folder':
      case 'set-knowledge-folder-collapsed':
        if (!folder) return invalid('NOT_FOUND');
        if (p.name) folder.name = String(p.name);
        else folder.collapsed = !!p.collapsed;
        break;
      case 'delete-knowledge-folder':
      case 'unlink-spark-project':
        state.knowledgeFolders = state.knowledgeFolders.filter(f => f !== folder);
        state.sparkProjects = state.sparkProjects.filter(f => f !== project);
        for (const draft of [...Object.values(state.assignments), state.chatDraft]) {
          if ((folder && draft.folderId === folder.id) || (project && draft.sparkProjectId === project.id)) Object.assign(draft, knowledge());
        }
        break;
      case 'pick-project-directory':
      case 'create-spark-box': {
        const id = crypto.randomUUID(), name = String(p.name || p.mockDirName || 'Workspace');
        state.sparkProjects.push({ id, name, sharedWithCode: !!p.preset, collapsed: false });
        result = { selectionToken: id, displayName: name };
        break;
      }
      case 'select-spark-project':
      case 'set-spark-project-collapsed':
        if (!project) return invalid('NOT_FOUND');
        if (action === 'select-spark-project') {
          state.chatDraft = { kind: 'spark', sparkProjectId: project.id, folderId: null };
          state.draftRev++;
        } else project.collapsed = !!p.collapsed;
        break;
      case 'move-chat-session':
        if (!p.cascadeId || !p.placement) return invalid();
        state.assignments[p.cascadeId] = p.placement;
        break;
      case 'resume-chat-session':
        navigate('chat', '/c/' + encodeURIComponent(p.cascadeId));
        break;
      case 'confirm-wsl':
      case 'send-chat-first': {
        if (action === 'confirm-wsl') {
          if (!pending || pending.operationId !== p.operationId || pending.challenge !== p.challenge) return invalid();
        } else if (confirm) {
          pending = { operationId: crypto.randomUUID(), challenge: crypto.randomUUID(), message: p.message };
          return getState({ status: 'awaiting-confirmation', operationId: pending.operationId });
        }
        const cascadeId = crypto.randomUUID();
        catalog.items.unshift({ cascadeId, title: String(p.message || pending?.message).slice(0, 80), status: 'idle' });
        pending = null;
        state.assignments[cascadeId] = { ...state.chatDraft };
        navigate('chat', '/c/' + cascadeId);
        result = { cascadeId };
        break;
      }
      default: return invalid();
    }
    state.rev++;
    return getState(result);
  }
  function applyFixture(input) {
    if (input.preset === 'dual-active-background') {
      catalog.items = ['code', 'chat'].map(cascadeId => ({ cascadeId, title: cascadeId, status: 'running' }));
      state.assignments.chat = knowledge();
    }
    if (Array.isArray(input.catalog?.items)) catalog = input.catalog;
    if (input.faults) confirm = !!input.faults.requireWslConfirmation;
    state.rev++;
    return getState();
  }
  resetSandbox();
  return {
    getState, resetSandbox, applyFixture, handleRpc,
    getTrustedWslChallenge: id => pending?.operationId === id ? { challenge: pending.challenge } : null,
    getPermissionAudit: () => ({ globalPermissionWrites: 0 }),
    hostAdapter: { getCatalog: () => catalog },
  };
}
