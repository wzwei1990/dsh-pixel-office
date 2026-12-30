/**
 * dsh-pixel-office — Host half.
 *
 * Lightweight team scheduler on top of DSH native services:
 *  - `ctx.tools`        : team_spawn_agent / team_assign_task / team_send_message /
 *                         team_interrupt / team_get_status
 *  - `ctx.subagents`    : startActivation (provider "spawn") + sendMessage + interrupt
 *  - `ctx.agents`       : live Agent lookup (for UI-initiated delivery)
 *  - `ctx.webServer`    : GET  /pixel-office/state    (office snapshot for the overlay)
 *                         POST /pixel-office/command  (overlay -> host: send / interrupt)
 *
 * No Electron, no PTY, no hive file mailboxes. Child session logs stay in DSH.
 * Team metadata is kept in memory and mirrored to a small JSON file.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const name = 'pixel-office';
export const inject = ['tools', 'webServer'];

const ROUTE_PREFIX = '/pixel-office';
const MAX_SUMMARY = 240;
const MAX_MESSAGES = 60;
const MAX_TASKS = 60;

export function apply(ctx, rawConfig = {}) {
  const config = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
  const provider = typeof config.provider === 'string' && config.provider.trim() ? config.provider.trim() : 'spawn';
  const stateFile = resolveStateFile(config);
  const DEFAULT_TEAM = [
    { role: 'Researcher', name: 'researcher', prompt: '你是团队的研究员（Researcher）：负责调研、检索资料并给出带依据的结论。先简短说明你已就位并待命，等待 Boss 派发具体任务。' },
    { role: 'Analyst', name: 'analyst', prompt: '你是团队的分析员（Analyst）：负责数据与逻辑分析并输出结论。先简短说明你已就位并待命，等待 Boss 派发具体任务。' },
    { role: 'Writer', name: 'writer', prompt: '你是团队的写作者（Writer）：负责把结论整理成清晰成稿。先简短说明你已就位并待命，等待 Boss 派发具体任务。' },
  ];
  const TEAM_PRESETS = {
    knowledge: DEFAULT_TEAM,
    software: [
      { role: 'Engineer', name: 'engineer', prompt: '你是团队的工程师（Engineer）：负责实现代码、运行命令并验证改动。先简短说明你已就位并待命，等待 Boss 派发具体任务。' },
      { role: 'Reviewer', name: 'reviewer', prompt: '你是团队的评审（Reviewer）：负责审查代码/方案的正确性、风险与边界。先简短说明你已就位并待命，等待 Boss 派发具体任务。' },
      { role: 'Tester', name: 'tester', prompt: '你是团队的测试（Tester）：负责设计并执行验证用例、复现与回归检查。先简短说明你已就位并待命，等待 Boss 派发具体任务。' },
    ],
    content: [
      { role: 'Researcher', name: 'researcher', prompt: '你是团队的调研员（Researcher）：负责搜集素材与事实依据。先简短说明你已就位并待命，等待 Boss 派发具体任务。' },
      { role: 'Writer', name: 'writer', prompt: '你是团队的写作者（Writer）：负责把素材整理成清晰成稿。先简短说明你已就位并待命，等待 Boss 派发具体任务。' },
      { role: 'Editor', name: 'editor', prompt: '你是团队的编辑（Editor）：负责校对、统一风格与事实核查。先简短说明你已就位并待命，等待 Boss 派发具体任务。' },
    ],
  };
  /**
   * Config-fixed roster: explicit `defaultMembers` array or a fixed `teamPreset`
   * (knowledge | software | content). Returns null for the default "auto" mode,
   * where the Boss model chooses the roster per task via the team_setup tool
   * (or simply assigns work to a role and the member is hired on demand).
   */
  function fixedDefaultMembers() {
    if (Array.isArray(config.defaultMembers)) return config.defaultMembers.filter((m) => m && typeof m === 'object');
    const preset = typeof config.teamPreset === 'string' ? config.teamPreset.trim().toLowerCase() : 'auto';
    if (preset === 'knowledge' || preset === 'software' || preset === 'content') return TEAM_PRESETS[preset];
    // "auto": bootstrap the default knowledge roster so a new session's office is populated
    // out of the box; the Boss model may then switch the roster per task via team_setup
    // (setup-managed members not in the new roster are replaced).
    if (preset === 'auto') return DEFAULT_TEAM;
    return null;
  }
  // Internal background sessions (e.g. dsh-mnemon idle-review owners) are not user Bosses.
  const INTERNAL_SESSION_RE = /^mnemon-(?:review-owner|review|task|run)-v\d+-[0-9a-f-]{36}$/i;
  /** bossId -> in-flight seeding promise */
  const seedingTeams = new Map();

  /** @type {{version:number, updatedAt:number, agents:any[], tasks:any[], messages:any[], queue:any[]}} */
  let state = createEmptyState();
  loadState();
  const activations = new Map();
  /** pending overlay approvals: id -> { id, agentId, agentName, toolName, reason, callId, createdAt, decide } */
  const pendingApprovals = new Map();
  let approvalSeq = 0;
  const approvalViaOverlay = config.approvalViaOverlay !== false;
  const approvalWaitMs = Number.isFinite(config.approvalWaitMs) && config.approvalWaitMs > 0 ? config.approvalWaitMs : 90000;
  const memory = createMemoryReader(typeof config.mnemonDataDir === 'string' ? config.mnemonDataDir.trim() : '');
  let saveTimer = null;
  let disposed = false;

  // ------------------------------------------------------------------ state

  function createEmptyState() {
    return { version: 1, updatedAt: 0, agents: [], tasks: [], messages: [], queue: [] };
  }

  function resolveStateFile() {
    const custom = typeof config.stateFile === 'string' ? config.stateFile.trim() : '';
    if (custom) return custom;
    return path.join(os.homedir(), '.dsh', 'pixel-office', 'state.json');
  }

  function loadState() {
    try {
      if (!fs.existsSync(stateFile)) return;
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      if (!parsed || typeof parsed !== 'object') return;
      const next = createEmptyState();
      next.agents = Array.isArray(parsed.agents) ? parsed.agents.filter(isAgentLike).map((a) => ({
        activity: [],
        contextTokens: null,
        contextWindow: null,
        tokensIn: 0,
        tokensOut: 0,
        toolCalls: 0,
        ...a,
        hired: a.hired === true,
        autoTeamSeeded: a.autoTeamSeeded === true,
        rosterManaged: a.rosterManaged === true,
        status: a.status === 'blocked' || a.status === 'error' || a.status === 'done' ? a.status : 'idle',
        currentTool: null,
        celebrateAt: 0,
        updatedAt: Date.now(),
      })).filter((a) => (a.kind === 'boss' || a.hired === true) && !INTERNAL_SESSION_RE.test(a.id)) : [];
      next.tasks = Array.isArray(parsed.tasks) ? parsed.tasks.slice(-MAX_TASKS) : [];
      next.messages = Array.isArray(parsed.messages) ? parsed.messages.slice(-MAX_MESSAGES) : [];
      next.queue = Array.isArray(parsed.queue) ? parsed.queue.slice(-MAX_MESSAGES) : [];
      next.updatedAt = Date.now();
      state = next;
    } catch (error) {
      ctx.logger?.warn?.('pixel-office: failed to read state file', error);
    }
  }

  function isAgentLike(value) {
    return !!value && typeof value === 'object' && typeof value.id === 'string' && value.id.length > 0;
  }

  function scheduleSave() {
    if (disposed) return;
    if (saveTimer !== null) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        const dir = path.dirname(stateFile);
        fs.mkdirSync(dir, { recursive: true });
        const tmp = stateFile + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
        fs.renameSync(tmp, stateFile);
      } catch (error) {
        ctx.logger?.warn?.('pixel-office: failed to write state file', error);
      }
    }, 600);
    if (typeof saveTimer.unref === 'function') saveTimer.unref();
  }

  ctx.effect(() => () => {
    disposed = true;
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = null;
  });

  function now() {
    return Date.now();
  }

  function ensureAgent(fields) {
    let agent = state.agents.find((item) => item.id === fields.id);
    if (!agent) {
      agent = {
        id: fields.id,
        name: fields.name || fields.id,
        role: fields.role || 'Agent',
        kind: fields.kind || 'subagent',
        parentId: fields.parentId || null,
        teamId: fields.teamId || fields.parentId || fields.id,
        provider: fields.provider || provider,
        model: fields.model || null,
        status: 'idle',
        currentTool: null,
        currentTask: null,
        lastSummary: '',
        lastError: null,
        celebrateAt: 0,
        teamTitle: '',
        workspaceName: '',
        hired: false,
        autoTeamSeeded: false,
        rosterManaged: false,
        activity: [],
        contextTokens: null,
        contextWindow: null,
        tokensIn: 0,
        tokensOut: 0,
        toolCalls: 0,
        createdAt: now(),
        updatedAt: now(),
      };
      state.agents.push(agent);
    } else {
      if (fields.name) agent.name = fields.name;
      if (fields.role) agent.role = fields.role;
      if (fields.kind && agent.kind !== 'boss') agent.kind = fields.kind;
      if (fields.parentId) agent.parentId = fields.parentId;
      if (fields.teamId) agent.teamId = fields.teamId;
      if (fields.provider) agent.provider = fields.provider;
      if (fields.model) agent.model = fields.model;
      if (!Array.isArray(agent.activity)) agent.activity = [];
      if (agent.contextTokens === undefined) agent.contextTokens = null;
      if (agent.contextWindow === undefined) agent.contextWindow = null;
      if (typeof agent.tokensIn !== 'number') agent.tokensIn = 0;
      if (typeof agent.tokensOut !== 'number') agent.tokensOut = 0;
      if (typeof agent.toolCalls !== 'number') agent.toolCalls = 0;
      if (typeof agent.teamTitle !== 'string') agent.teamTitle = '';
      if (typeof agent.workspaceName !== 'string') agent.workspaceName = '';
      if (fields.hired === true) agent.hired = true;
      if (typeof agent.hired !== 'boolean') agent.hired = false;
      if (typeof agent.autoTeamSeeded !== 'boolean') agent.autoTeamSeeded = false;
      if (typeof agent.rosterManaged !== 'boolean') agent.rosterManaged = false;
    }
    scheduleSave();
    return agent;
  }

  function titleOfSession(session) {
    try {
      const events = typeof session?.ownEvents === 'function'
        ? session.ownEvents()
        : (typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : []);
      for (const ev of events) {
        if (ev && ev.type === 'user/message') {
          const text = truncate(textOf(ev.data?.content), 24);
          if (text) return text;
        }
      }
    } catch {}
    return '';
  }

  function ensureBoss(agentOrId) {
    const id = typeof agentOrId === 'string' ? agentOrId : agentOrId?.id;
    if (!id) return undefined;
    if (INTERNAL_SESSION_RE.test(id)) return undefined;
    let boss = state.agents.find((item) => item.id === id);
    if (boss) {
      if (boss.kind !== 'boss') {
        boss.kind = 'boss';
        boss.role = boss.role && boss.role !== 'Agent' ? boss.role : '主管';
      }
    } else {
      boss = ensureAgent({ id, name: 'Boss', role: '主管', kind: 'boss', parentId: null, teamId: id });
      boss.teamTitle = '';
    }
    // Distinguish teams of multiple sessions: remember the Boss session's first user message and workspace folder.
    if (!boss.teamTitle || !boss.workspaceName) {
      let liveAgent = agentOrId && typeof agentOrId === 'object' ? agentOrId : null;
      if (!liveAgent) { try { liveAgent = ctx.get('agents')?.get?.(boss.id) || null; } catch {} }
      const title = titleOfSession(liveAgent?.session);
      const cwd = liveAgent?.session?.header?.cwd;
      let changed = false;
      if (!boss.teamTitle && title) { boss.teamTitle = title; changed = true; }
      if (!boss.workspaceName && typeof cwd === 'string' && cwd) {
        boss.workspaceName = String(cwd).replace(/\\/g, '/').split('/').filter(Boolean).pop() || String(cwd);
        changed = true;
      }
      if (changed) scheduleSave();
    }
    return boss;
  }

  function findAgent(reference, teamId) {
    const ref = String(reference || '').trim();
    if (!ref) return undefined;
    const lower = ref.toLowerCase();
    const matches = (agent) => agent.id === ref
      || String(agent.name || '').toLowerCase() === lower
      || String(agent.role || '').toLowerCase() === lower;
    const scoped = teamId ? state.agents.filter((agent) => agent.teamId === teamId) : state.agents;
    return scoped.find(matches) || state.agents.find(matches);
  }

  function truncate(text, max = MAX_SUMMARY) {
    const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
    return flat.length > max ? flat.slice(0, max - 1) + '…' : flat;
  }

  function errorText(error) {
    if (error instanceof Error) return error.message || String(error);
    if (error && typeof error === 'object') {
      if (typeof error.message === 'string') return error.message;
      try { return JSON.stringify(error); } catch {}
    }
    return String(error);
  }

  function textOf(content) {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content
      .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join(' ');
  }

  function recordMessage(fromId, toId, content, kind = 'message') {
    state.messages.push({ id: `m${now()}-${state.messages.length}`, from: fromId, to: toId, content: truncate(content, 180), kind, time: now() });
    if (state.messages.length > MAX_MESSAGES) state.messages = state.messages.slice(-MAX_MESSAGES);
    scheduleSave();
  }

  function createUserMessage(text) {
    return {
      id: `pixel-office-${now()}-${Math.random().toString(36).slice(2, 10)}`,
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'user' },
    };
  }

  function statusOf(agent) {
    return agent ? agent.status : 'idle';
  }

  function touch(agent, patch) {
    Object.assign(agent, patch || {});
    agent.updatedAt = now();
    state.updatedAt = agent.updatedAt;
    scheduleSave();
  }

  function pushActivity(agent, kind, text) {
    if (!agent || !text) return;
    if (!Array.isArray(agent.activity)) agent.activity = [];
    agent.activity.push({ time: now(), kind, text: truncate(text, 180) });
    if (agent.activity.length > 30) agent.activity.splice(0, agent.activity.length - 30);
  }

  // ------------------------------------------------------------ memory reader

  function extractMnemonDirFromFile(file) {
    try {
      const text = fs.readFileSync(file, 'utf8');
      const lines = text.split(/\r?\n/);
      // Prefer the dataDir that follows the dsh-mnemon row.
      for (let i = 0; i < lines.length; i += 1) {
        if (/^\s*name:\s*['"]?dsh-mnemon['"]?\s*$/.test(lines[i])) {
          for (let j = i + 1; j < Math.min(lines.length, i + 30); j += 1) {
            if (/^\s*-\s*id:/.test(lines[j])) break;
            const m = lines[j].match(/^\s*dataDir:\s*['"]?([^'"\r\n#]+?)['"]?\s*$/);
            if (m && m[1]) return m[1].trim();
          }
        }
      }
      const m = text.match(/^\s*dataDir:\s*['"]?([^'"\r\n#]+?)['"]?\s*$/m);
      return m && m[1] ? m[1].trim() : '';
    } catch {
      return '';
    }
  }

  function detectMnemonDir() {
    if (process.env.MNEMON_DATA_DIR) return process.env.MNEMON_DATA_DIR;
    const candidates = [];
    if (process.env.DSH_PROFILE_DIR) {
      candidates.push(path.join(process.env.DSH_PROFILE_DIR, 'cordis.patch.yml'));
      candidates.push(path.join(process.env.DSH_PROFILE_DIR, 'cordis.yml'));
    }
    if (process.env.DSH_PROFILE) {
      const profileDir = path.join(os.homedir(), '.dsh', 'profiles', process.env.DSH_PROFILE);
      candidates.push(path.join(profileDir, 'cordis.patch.yml'));
      candidates.push(path.join(profileDir, 'cordis.yml'));
    }
    // The Host process may not carry DSH_PROFILE* env vars: scan every profile.
    try {
      const profilesRoot = path.join(os.homedir(), '.dsh', 'profiles');
      for (const entry of fs.readdirSync(profilesRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const dir = path.join(profilesRoot, entry.name);
        candidates.push(path.join(dir, 'cordis.patch.yml'));
        candidates.push(path.join(dir, 'cordis.yml'));
      }
    } catch {}
    let firstMatch = '';
    for (const file of [...new Set(candidates)]) {
      const dir = extractMnemonDirFromFile(file);
      if (!dir) continue;
      if (fs.existsSync(path.join(dir, 'runtime', 'memories.json'))) return dir;
      if (!firstMatch) firstMatch = dir;
    }
    if (firstMatch) return firstMatch;
    const homeDefault = path.join(os.homedir(), '.mnemon');
    return fs.existsSync(path.join(homeDefault, 'runtime', 'memories.json')) ? homeDefault : '';
  }

  function createMemoryReader(configuredDir) {
    const dir = configuredDir || detectMnemonDir();
    const file = dir ? path.join(dir, 'runtime', 'memories.json') : '';
    let cache = { mtimeMs: -1, items: [] };
    function getItems() {
      if (!file) return [];
      try {
        const stat = fs.statSync(file);
        if (stat.mtimeMs !== cache.mtimeMs) {
          const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
          const entries = Array.isArray(parsed?.entries) ? parsed.entries : [];
          const items = entries
            .map((entry) => {
              const content = truncate(entry?.content, 400);
              const at = Date.parse(entry?.updated_at || entry?.created_at || '') || 0;
              return { content, contentLower: content.toLowerCase(), updatedAt: at, target: entry?.target || '' };
            })
            .filter((item) => item.content)
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .slice(0, 200)
            .map(({ content, updatedAt, target }) => ({ content, updatedAt, target }));
          cache = { mtimeMs: stat.mtimeMs, items };
        }
        return cache.items;
      } catch {
        cache = { mtimeMs: -1, items: [] };
        return cache.items;
      }
    }
    return {
      getItems,
      get available() {
        return !!file && fs.existsSync(file);
      },
      get dir() {
        return dir;
      },
    };
  }

  const MAX_MEMORY_CHARS = 120;

  function memoryFor(agent, items) {
    if (!items.length) return [];
    const keywords = [agent.name, agent.role]
      .map((value) => String(value || '').trim().toLowerCase())
      .filter((value) => value.length >= 2 && value !== 'agent' && !/^[0-9a-f-]{10,}$/i.test(value));
    let matched = keywords.length
      ? items.filter((item) => keywords.some((keyword) => item.content.toLowerCase().includes(keyword)))
      : [];
    if (matched.length === 0) matched = items.slice(0, 3);
    return matched.slice(0, 3).map((item) => ({
      content: truncate(item.content, MAX_MEMORY_CHARS),
      updatedAt: item.updatedAt,
      target: item.target,
    }));
  }

  function buildView() {
    const items = memory.getItems();
    const teamMap = new Map();
    for (const agent of state.agents) {
      const tid = agent.teamId || agent.id;
      if (!teamMap.has(tid)) teamMap.set(tid, { id: tid, bossId: null, title: '', workspace: '', memberCount: 0, working: 0, updatedAt: 0 });
      const team = teamMap.get(tid);
      if (agent.kind === 'boss') {
        team.bossId = agent.id;
        if (agent.teamTitle) team.title = agent.teamTitle;
        if (agent.workspaceName) team.workspace = agent.workspaceName;
      } else {
        team.memberCount += 1;
      }
      if (agent.status === 'working' || agent.status === 'thinking') team.working += 1;
      if ((agent.updatedAt || 0) > team.updatedAt) team.updatedAt = agent.updatedAt || 0;
    }
    const teams = [...teamMap.values()]
      .map((team) => ({ ...team, bossName: 'Boss', title: team.title || ('Boss ' + String(team.id).slice(0, 6)) }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return {
      version: 1,
      now: now(),
      memory: { available: memory.available, dir: memory.dir || null },
      teams,
      agents: state.agents.map((agent) => ({
        ...agent,
        memory: agent.kind === 'boss' ? [] : memoryFor(agent, items),
      })),
      tasks: state.tasks.slice(-20).reverse(),
      messages: state.messages.slice(-20).reverse(),
      queue: state.queue.slice(-20).map((entry) => ({ ...entry })),
      pendingApprovals: [...pendingApprovals.values()].map((entry) => ({
        id: entry.id,
        agentId: entry.agentId,
        agentName: entry.agentName,
        toolName: entry.toolName,
        reason: entry.reason,
        callId: entry.callId,
        createdAt: entry.createdAt,
      })),
      approvalMode: approvalViaOverlay ? 'overlay' : 'native',
    };
  }

  function buildToolStatus() {
    return {
      updatedAt: state.updatedAt,
      memoryAvailable: memory.available,
      agents: state.agents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        role: agent.role,
        kind: agent.kind,
        status: agent.status,
        currentTool: agent.currentTool,
        currentTask: agent.currentTask,
        lastSummary: agent.lastSummary,
        lastError: agent.lastError,
      })),
      tasks: state.tasks.slice(-10).reverse(),
      queueDepth: state.queue.length,
      pendingApprovals: [...pendingApprovals.values()].map((entry) => ({
        id: entry.id,
        agentId: entry.agentId,
        toolName: entry.toolName,
        reason: entry.reason,
      })),
    };
  }

  // --------------------------------------------------------- subagents events

  function on(payload, handler) {
    try {
      handler(payload);
    } catch (error) {
      ctx.logger?.warn?.('pixel-office: event handler failed', error);
    }
  }

  ctx.on('subagent/start', (info) => on(info, () => {
    if (!info || typeof info.id !== 'string') return;
    // Only explicit hires (team_spawn_agent / panel "add member") belong to the roster.
    // One-shot or built-in subagent runs are NOT added as members.
    const agent = state.agents.find((item) => item.id === info.id);
    if (!agent) return;
    pushActivity(agent, 'system', '开始运行');
    touch(agent, { status: 'working', currentTool: null, lastError: null });
  }));

  ctx.on('subagent/end', (info) => on(info, () => {
    if (!info || typeof info.id !== 'string') return;
    const agent = state.agents.find((item) => item.id === info.id);
    if (!agent) return;
    const summary = textOf(info.lastAssistantMessage);
    const patch = { currentTool: null, updatedAt: now() };
    if (summary) patch.lastSummary = truncate(summary);
    if (info.stopReason === 'error') {
      patch.status = 'error';
      patch.lastError = 'subagent stopped with error';
    } else {
      patch.status = 'idle';
      patch.celebrateAt = info.stopReason === 'completed' ? now() : 0;
    }
    pushActivity(agent, info.stopReason === 'error' ? 'error' : 'system', summary || `子会话结束（${info.stopReason}）`);
    touch(agent, patch);
  }));

  ctx.on('agent/status', (payload) => on(payload, () => {
    const agent = state.agents.find((item) => item.id === payload?.agent?.id);
    if (!agent) return;
    if (payload.status === 'running') {
      if (agent.status !== 'blocked' && agent.status !== 'error') {
        touch(agent, { status: 'working', currentTool: agent.currentTool, lastError: null });
      }
    } else if (payload.status === 'idle') {
      if (agent.status !== 'blocked') touch(agent, { status: 'idle', currentTool: null });
    }
  }));

  ctx.on('agent/paused', (payload) => on(payload, () => {
    const agent = state.agents.find((item) => item.id === payload?.agent?.id);
    if (!agent) return;
    pushActivity(agent, 'system', '等待审批 / 输入');
    touch(agent, { status: 'blocked' });
  }));

  ctx.on('agent/resumed', (payload) => on(payload, () => {
    const agent = state.agents.find((item) => item.id === payload?.agent?.id);
    if (!agent) return;
    pushActivity(agent, 'system', '恢复执行');
    if (agent.status === 'blocked') touch(agent, { status: 'working' });
  }));

  ctx.on('agent/error', (payload) => on(payload, () => {
    const agent = state.agents.find((item) => item.id === payload?.agent?.id);
    if (!agent) return;
    const message = truncate(errorText(payload.error), 160);
    pushActivity(agent, 'error', message);
    touch(agent, { status: 'error', lastError: message, currentTool: null });
  }));

  ctx.on('session/event', (session, event) => on({ session, event }, () => {
    const agent = state.agents.find((item) => item.id === session?.id);
    if (!agent || !event || typeof event.type !== 'string') return;
    const data = event.data;
    switch (event.type) {
      case 'tool/call':
        if (data && typeof data.name === 'string') {
          pushActivity(agent, 'tool', `using ${data.name}`);
          touch(agent, {
            status: agent.status === 'blocked' ? 'blocked' : 'working',
            currentTool: data.name,
            toolCalls: (agent.toolCalls || 0) + 1,
          });
        }
        break;
      case 'tool/result':
        touch(agent, { currentTool: null });
        break;
      case 'user/message': {
        const text = truncate(textOf(data?.content));
        if (text) {
          if (!text.startsWith('<system-reminder')) pushActivity(agent, 'user', text);
          const queued = state.queue.find((entry) => entry.to === agent.id && entry.status === 'queued' && entry.content === text);
          if (queued) {
            queued.status = 'delivered';
            queued.deliveredAt = now();
          }
          if (agent.kind === 'boss' && !agent.teamTitle) {
            agent.teamTitle = truncate(text, 24);
          }
        }
        touch(agent, { status: agent.status === 'blocked' ? 'blocked' : 'working', lastError: null });
        break;
      }
      case 'assistant/message': {
        const text = truncate(textOf(data?.message?.content));
        const source = data?.message?.source || {};
        const patch = {};
        if (text) {
          patch.lastSummary = text;
          pushActivity(agent, 'assistant', text);
        }
        if (typeof source.model === 'string' && source.model) patch.model = source.model;
        if (typeof source.provider === 'string' && source.provider) patch.provider = source.provider;
        const usage = data?.usage;
        if (usage && typeof usage.inputTokens === 'number') {
          patch.contextTokens = usage.inputTokens;
          patch.tokensIn = (agent.tokensIn || 0) + usage.inputTokens;
        }
        if (usage && typeof usage.outputTokens === 'number') {
          patch.tokensOut = (agent.tokensOut || 0) + usage.outputTokens;
        }
        if (Object.keys(patch).length) touch(agent, patch);
        break;
      }
      case 'request/context': {
        const patch = {};
        if (data && typeof data.contextWindow === 'number') patch.contextWindow = data.contextWindow;
        if (data && typeof data.model === 'string' && data.model) patch.model = data.model;
        if (Object.keys(patch).length) touch(agent, patch);
        break;
      }
      case 'turn/end': {
        const reason = data?.reason?.kind;
        if (reason === 'error') {
          const message = truncate(errorText(data?.reason?.error), 160);
          pushActivity(agent, 'error', message);
          touch(agent, { status: 'error', lastError: message, currentTool: null });
        } else if (agent.status !== 'blocked') {
          touch(agent, { status: 'idle', currentTool: null });
        }
        break;
      }
      default:
        break;
    }
  }));

  // -------------------------------------------------------------------- tools

  function requireSubagents() {
    const subagents = ctx.get('subagents');
    if (!subagents) throw new Error('pixel-office: the DSH subagents service is unavailable in this profile');
    return subagents;
  }

  function rootOf(subagents, agent) {
    try {
      return subagents.rootOf(agent);
    } catch {
      return agent;
    }
  }

  // ------------------------------------------------------- overlay approvals

  function approvalHandler(req, next) {
    try {
      if (!approvalViaOverlay) return next();
      const agent = state.agents.find((item) => item.id === req?.agent?.id);
      if (!agent || agent.kind === 'boss') return next(); // root/Boss approvals stay in DSH's native approval UI
      const toolName = typeof req.toolName === 'string' ? req.toolName : 'tool';
      const reason = typeof req.reason === 'string' ? req.reason : '';
      const id = `ap${now().toString(36)}-${++approvalSeq}`;
      return new Promise((resolve, reject) => {
        let settled = false;
        let timer = null;
        const cleanup = () => {
          if (timer !== null) clearTimeout(timer);
          pendingApprovals.delete(id);
          if (req.signal) req.signal.removeEventListener('abort', onAbort);
          scheduleSave();
        };
        const settle = (outcome) => {
          if (settled) return;
          settled = true;
          cleanup();
          pushActivity(agent, 'system', `审批结果：${toolName} → ${outcome}`);
          touch(agent, {});
          resolve(outcome);
        };
        const onAbort = () => settle('cancelled');
        const toNative = () => {
          if (settled) return;
          settled = true;
          cleanup();
          pushActivity(agent, 'system', `审批转交 DSH 原生界面：${toolName}`);
          touch(agent, {});
          Promise.resolve().then(() => next()).then(resolve, reject);
        };
        pendingApprovals.set(id, {
          id,
          agentId: agent.id,
          agentName: agent.name,
          toolName,
          reason,
          callId: req.callId,
          createdAt: now(),
          decide: (decision) => {
            if (decision !== 'allowed-once' && decision !== 'rejected') return false;
            settle(decision);
            return true;
          },
          toNative,
        });
        if (req.signal) {
          if (req.signal.aborted) { settle('cancelled'); return; }
          req.signal.addEventListener('abort', onAbort, { once: true });
        }
        timer = setTimeout(toNative, approvalWaitMs);
        if (typeof timer.unref === 'function') timer.unref();
        pushActivity(agent, 'system', `等待审批：${toolName}${reason ? ' — ' + reason : ''}`);
        touch(agent, {});
      });
    } catch (error) {
      ctx.logger?.warn?.('pixel-office: approval handler failed', error);
      return next();
    }
  }

  // Claim subagent approval requests first (prepend); everything else falls through to DSH.
  ctx.on('approval/request', (req, next) => approvalHandler(req, next), { prepend: true });

  async function spawnMember({ subagents, parent, role, prompt, name, model, signal, rosterManaged }) {
    const cleanRole = String(role || '').trim();
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanRole) throw new Error('role is required');
    if (!cleanPrompt) throw new Error('prompt is required');
    const root = rootOf(subagents, parent);
    ensureBoss(root);
    const activation = await subagents.startActivation({
      provider,
      label: cleanRole,
      ...(name ? { name } : {}),
      prompt: [{ type: 'text', text: `你是像素办公室团队的成员，角色：${cleanRole}。\n${cleanPrompt}` }],
      parent: root,
      ...(model ? { agentOptions: { model } } : {}),
      signal,
      delivery: 'parent',
    });
    // The activation result is delivered to the parent by the subagent runtime;
    // keep the promise observed so a stop never surfaces as an unhandled rejection.
    activation.result?.catch?.(() => {});
    activations.set(activation.childId, activation);

    const agent = ensureAgent({
      id: activation.childId,
      name: activation.name || name || cleanRole,
      role: cleanRole,
      kind: 'subagent',
      parentId: root.id,
      teamId: root.id,
      provider,
      model: model || null,
    });
    agent.hired = true;
    if (rosterManaged === true) agent.rosterManaged = true;
    if (!Array.isArray(agent.activity) || agent.activity.length === 0) pushActivity(agent, 'system', `加入团队 · ${cleanRole}`);
    touch(agent, { status: 'working', currentTask: truncate(cleanPrompt, 120), currentTool: null, lastError: null, celebrateAt: 0 });
    recordMessage(root.id, agent.id, cleanPrompt, 'dispatch');
    return { agent, root };
  }

  /**
   * Auto-provision the default roster for a Boss's team (once per team).
   * Skipped roles already present in the team; `skipRole` lets an explicit
   * team_spawn_agent call provide that role itself without creating a duplicate.
   */
  /** Hire the missing roles of `defs` for this team; existing same-role members are reused. */
  async function provisionMembers(subagents, rootAgent, defs, skipRole, opts) {
    const boss = ensureBoss(rootAgent);
    const created = [];
    if (!boss) return created;
    const members = () => state.agents.filter((a) => a.teamId === boss.id && a.kind !== 'boss');
    const skipKey = typeof skipRole === 'string' && skipRole.trim() ? skipRole.trim().toLowerCase() : '';
    for (const def of defs || []) {
      const role = String(def && def.role || '').trim();
      if (!role) continue;
      const key = role.toLowerCase();
      if (skipKey && key === skipKey) continue;
      if (members().some((a) => String(a.role || '').toLowerCase() === key)) continue;
      let name = typeof def.name === 'string' && def.name.trim() ? def.name.trim() : undefined;
      if (name && members().some((a) => String(a.name || '').toLowerCase() === name.toLowerCase())) name = undefined;
      const prompt = typeof def.prompt === 'string' && def.prompt.trim()
        ? def.prompt.trim()
        : `你是团队的${role}。先简短说明你已就位并待命，等待 Boss 派发具体任务。`;
      try {
        const { agent } = await spawnMember({
          subagents,
          parent: rootAgent,
          role,
          prompt,
          name,
          model: typeof def.model === 'string' && def.model.trim() ? def.model.trim() : undefined,
          signal: AbortSignal.timeout(30000),
          rosterManaged: !!(opts && opts.rosterManaged),
        });
        created.push(agent.id);
      } catch (error) {
        ctx.logger?.warn?.(`pixel-office: hire failed for ${role}: ${errorText(error)}`);
      }
    }
    if (created.length) touch(boss, {});
    return created;
  }

  /**
   * Config-fixed auto-provisioning (only when the user configured defaultMembers
   * or a fixed teamPreset). In the default "auto" mode this does nothing and the
   * Boss model chooses the roster with team_setup / role-on-demand assignment.
   */
  function ensureDefaultTeam(subagents, rootAgent, skipRole) {
    const boss = ensureBoss(rootAgent);
    if (!boss) return Promise.resolve([]);
    if (seedingTeams.has(boss.id)) return seedingTeams.get(boss.id);
    if (boss.autoTeamSeeded) return Promise.resolve([]);
    const fixed = fixedDefaultMembers();
    if (!fixed || !fixed.length) return Promise.resolve([]);
    boss.autoTeamSeeded = true;
    scheduleSave();
    const run = provisionMembers(subagents, rootAgent, fixed, skipRole, { rosterManaged: true }).finally(() => seedingTeams.delete(boss.id));
    seedingTeams.set(boss.id, run);
    return run;
  }

  function removeMember(agent, rootAgent) {
    if (!agent || agent.kind === 'boss') return false;
    // Pending approvals of a fired member go back to DSH's native UI.
    for (const entry of [...pendingApprovals.values()]) {
      if (entry.agentId === agent.id) { try { entry.toNative(); } catch {} }
    }
    try {
      const subagents = ctx.get('subagents');
      if (subagents && rootAgent) subagents.interrupt(agent.id, { kind: 'ancestor', agent: rootAgent });
    } catch {}
    const activation = activations.get(agent.id);
    activations.delete(agent.id);
    try {
      const pending = activation?.dispose?.();
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch {}
    // Roster removal only: the DSH session log stays intact.
    state.agents = state.agents.filter((item) => item.id !== agent.id);
    state.updatedAt = now();
    scheduleSave();
    return true;
  }

  function tool(name, description, parameters, execute) {
    return {
      name,
      description,
      parameters,
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
      },
      execute: async (args, exec) => {
        try {
          return await execute(args && typeof args === 'object' ? args : {}, exec);
        } catch (error) {
          throw new Error(`pixel-office ${name}: ${errorText(error)}`);
        }
      },
    };
  }

  ctx.effect(() => ctx.tools.register(tool(
    'team_spawn_agent',
    'Spawn a continuable DSH subagent for the pixel-office team. The child gets its own session (provider spawn) and stays addressable by its returned agentId or name for later team_assign_task / team_send_message / team_interrupt calls. Use this instead of the plain subagent tool when the worker should appear in the office and receive follow-ups.',
    {
      type: 'object',
      properties: {
        role: { type: 'string', description: 'Role title shown in the office, e.g. Researcher, Analyst, Writer.' },
        prompt: { type: 'string', description: 'First instruction / task for the child.' },
        name: { type: 'string', description: 'Optional model-facing name for the child (must be unique in the tree).' },
        model: { type: 'string', description: 'Optional model id override for the child.' },
      },
      required: ['role', 'prompt'],
      additionalProperties: false,
    },
    async (args, exec) => {
      const subagents = requireSubagents();
      const parent = exec.agent;
      if (!parent) throw new Error('requires a calling agent (team tools run inside an agent turn)');
      const role = String(args.role || '').trim();
      if (!role) throw new Error('role is required');
      const childName = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : undefined;
      const model = typeof args.model === 'string' && args.model.trim() ? args.model.trim() : undefined;
      const root = rootOf(subagents, parent);
      // First office use of a new Boss: auto-hire the default roster (except the role hired right now).
      await ensureDefaultTeam(subagents, root, role);
      // Same role/name already on the roster: reuse that member instead of creating a duplicate.
      const lowerRole = role.toLowerCase();
      const existing = state.agents.find((a) => a.teamId === root.id && a.kind !== 'boss'
        && (String(a.role || '').toLowerCase() === lowerRole
          || (childName && String(a.name || '').toLowerCase() === childName.toLowerCase())));
      if (existing) {
        const promptText = String(args.prompt || '').trim();
        if (promptText) {
          await subagents.sendMessage(root, existing.id, [{ type: 'text', text: promptText }], { signal: exec.signal });
          touch(existing, { status: 'working', currentTool: null, lastError: null, celebrateAt: 0 });
          recordMessage(root.id, existing.id, promptText, 'dispatch');
        }
        return JSON.stringify({
          ok: true, reused: true, agentId: existing.id, name: existing.name, role: existing.role,
          provider: existing.provider, status: existing.status,
        }, null, 2);
      }
      const { agent } = await spawnMember({
        subagents, parent, role, prompt: args.prompt, name: childName, model, signal: exec.signal,
      });
      return JSON.stringify({
        ok: true,
        reused: false,
        agentId: agent.id,
        name: agent.name,
        role: agent.role,
        provider: agent.provider,
        status: agent.status,
      }, null, 2);
    },
  )));

  ctx.effect(() => ctx.tools.register(tool(
    'team_assign_task',
    'Assign a task to an existing pixel-office team member (by agentId, name, or role). The task is delivered as a message to the child session; an idle child starts a new turn. Returns a taskId and a memoryAnchor you may persist with mnemon_remember in this same turn.',
    {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'Target member: agentId, name, or role.' },
        task: { type: 'string', description: 'The task description to send to the member.' },
        dependsOn: { type: 'array', items: { type: 'string' }, description: 'Optional task ids this task depends on (recorded only).' },
      },
      required: ['agentId', 'task'],
      additionalProperties: false,
    },
    async (args, exec) => {
      const subagents = requireSubagents();
      const parent = exec.agent;
      if (!parent) throw new Error('requires a calling agent');
      const taskText = String(args.task || '').trim();
      if (!taskText) throw new Error('task is required');
      const root = rootOf(subagents, parent);
      ensureBoss(root);
      await ensureDefaultTeam(subagents, root);
      let agent = findAgent(args.agentId, root.id);
      if (agent && agent.kind === 'boss') agent = undefined;
      if (!agent) {
        // Model-driven roster: assigning work to a new role hires that role on demand.
        const ref = String(args.agentId || '').trim();
        if (!ref || /^(boss|主管)$/i.test(ref)) throw new Error(`unknown team member: ${args.agentId}`);
        await provisionMembers(subagents, root, [{ role: ref.slice(0, 40) }], '');
        agent = state.agents.find((a) => a.teamId === root.id && a.kind !== 'boss'
          && (String(a.role || '').toLowerCase() === ref.toLowerCase() || String(a.name || '').toLowerCase() === ref.toLowerCase()));
        if (!agent) throw new Error(`unknown team member: ${args.agentId}`);
      }
      const taskId = `t${now().toString(36)}-${state.tasks.length + 1}`;
      const dependsOn = Array.isArray(args.dependsOn) ? args.dependsOn.map(String) : [];
      state.tasks.push({
        id: taskId,
        title: truncate(taskText, 160),
        agentId: agent.id,
        agentName: agent.name,
        status: 'queued',
        dependsOn,
        createdAt: now(),
        updatedAt: now(),
      });
      if (state.tasks.length > MAX_TASKS) state.tasks = state.tasks.slice(-MAX_TASKS);
      await subagents.sendMessage(root, agent.id, [{ type: 'text', text: `[团队任务 ${taskId}] ${taskText}` }], { signal: exec.signal });
      const task = state.tasks[state.tasks.length - 1];
      task.status = 'running';
      task.updatedAt = now();
      touch(agent, { status: 'working', currentTask: truncate(taskText, 120), lastError: null, celebrateAt: 0 });
      recordMessage(root.id, agent.id, taskText, 'task');
      const memoryAnchor = truncate(`Boss 派发任务 ${taskId} 给 ${agent.name}（${agent.role}）：${taskText}`, 160);
      return JSON.stringify({
        ok: true,
        taskId,
        agentId: agent.id,
        agentName: agent.name,
        dispatched: true,
        memoryAnchor,
      }, null, 2);
    },
  )));

  ctx.effect(() => ctx.tools.register(tool(
    'team_send_message',
    'Send a message (steer or follow-up) to a pixel-office team member without creating a task record. Works for idle members (starts a turn) and running members (delivered at the next step).',
    {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Target member: agentId, name, or role.' },
        content: { type: 'string', description: 'Message text.' },
      },
      required: ['to', 'content'],
      additionalProperties: false,
    },
    async (args, exec) => {
      const subagents = requireSubagents();
      const parent = exec.agent;
      if (!parent) throw new Error('requires a calling agent');
      const content = String(args.content || '').trim();
      if (!content) throw new Error('content is required');
      const root = rootOf(subagents, parent);
      ensureBoss(root);
      await ensureDefaultTeam(subagents, root);
      let agent = findAgent(args.to, root.id);
      if (agent && agent.kind === 'boss') agent = undefined;
      if (!agent) {
        const ref = String(args.to || '').trim();
        if (!ref || /^(boss|主管)$/i.test(ref)) throw new Error(`unknown team member: ${args.to}`);
        await provisionMembers(subagents, root, [{ role: ref.slice(0, 40) }], '');
        agent = state.agents.find((a) => a.teamId === root.id && a.kind !== 'boss'
          && (String(a.role || '').toLowerCase() === ref.toLowerCase() || String(a.name || '').toLowerCase() === ref.toLowerCase()));
        if (!agent) throw new Error(`unknown team member: ${args.to}`);
      }
      await subagents.sendMessage(root, agent.id, [{ type: 'text', text: content }], { signal: exec.signal });
      if (agent.status === 'idle' || agent.status === 'done') touch(agent, { status: 'working', currentTool: null, lastError: null, celebrateAt: 0 });
      recordMessage(root.id, agent.id, content, 'message');
      return JSON.stringify({ ok: true, deliveredTo: agent.id, name: agent.name }, null, 2);
    },
  )));

  ctx.effect(() => ctx.tools.register(tool(
    'team_interrupt',
    'Interrupt the current execution of a pixel-office team member. The member stays resumable and its parked inbox is preserved.',
    {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'Target member: agentId, name, or role.' },
      },
      required: ['agentId'],
      additionalProperties: false,
    },
    async (args, exec) => {
      const subagents = requireSubagents();
      const parent = exec.agent;
      if (!parent) throw new Error('requires a calling agent');
      const root = rootOf(subagents, parent);
      ensureBoss(root);
      await ensureDefaultTeam(subagents, root);
      const agent = findAgent(args.agentId, root.id);
      if (!agent || agent.kind === 'boss') throw new Error(`unknown team member: ${args.agentId}`);
      subagents.interrupt(agent.id, { kind: 'ancestor', agent: root });
      touch(agent, { status: 'idle', currentTool: null });
      return JSON.stringify({ ok: true, interrupted: agent.id, name: agent.name }, null, 2);
    },
  )));

  ctx.effect(() => ctx.tools.register(tool(
    'team_remove_agent',
    'Remove (fire) a member from the pixel-office team roster. The member disappears from the office and its activation is disposed; its DSH session log remains intact (no DSH session data is deleted), and it can be re-hired later with team_spawn_agent. Use this for members you no longer need.',
    {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'Member to remove: agentId, name, or role.' },
      },
      required: ['agentId'],
      additionalProperties: false,
    },
    async (args, exec) => {
      const subagents = requireSubagents();
      const parent = exec.agent;
      if (!parent) throw new Error('requires a calling agent');
      const root = rootOf(subagents, parent);
      ensureBoss(root);
      await ensureDefaultTeam(subagents, root);
      const agent = findAgent(args.agentId, root.id);
      if (!agent || agent.kind === 'boss') throw new Error(`unknown team member: ${args.agentId}`);
      const removedId = agent.id;
      const removedName = agent.name;
      removeMember(agent, root);
      return JSON.stringify({ ok: true, removed: removedId, name: removedName }, null, 2);
    },
  )));

  ctx.effect(() => ctx.tools.register(tool(
    'team_setup',
    'Choose and provision the team roster for THIS session/project according to the task type. Call it once at the start of a new project or when the task type changes. preset: knowledge (Researcher / Analyst / Writer) | software (Engineer / Reviewer / Tester) | content (Researcher / Writer / Editor); or omit preset and pass members [{role, name?, prompt?, model?}] for a custom roster. Existing same-role members are reused; missing roles are hired and appear in the office. After setup use team_assign_task / team_send_message to give work.',
    {
      type: 'object',
      properties: {
        preset: { type: 'string', description: 'knowledge | software | content' },
        members: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              role: { type: 'string' },
              name: { type: 'string' },
              prompt: { type: 'string' },
              model: { type: 'string' },
            },
            required: ['role'],
            additionalProperties: false,
          },
          description: 'Custom roster (overrides preset).',
        },
      },
      additionalProperties: false,
    },
    async (args, exec) => {
      const subagents = requireSubagents();
      const parent = exec.agent;
      if (!parent) throw new Error('requires a calling agent');
      const root = rootOf(subagents, parent);
      const boss = ensureBoss(root);
      let defs;
      let label;
      if (Array.isArray(args.members) && args.members.length) {
        defs = args.members.filter((m) => m && typeof m === 'object');
        label = 'custom';
      } else {
        const preset = typeof args.preset === 'string' ? args.preset.trim().toLowerCase() : '';
        if (!preset || !TEAM_PRESETS[preset]) {
          throw new Error(`unknown preset: ${preset || '(empty)'} (use knowledge | software | content, or pass members)`);
        }
        defs = TEAM_PRESETS[preset];
        label = preset;
      }
      if (seedingTeams.has(boss.id)) { try { await seedingTeams.get(boss.id); } catch {} }
      const desiredRoles = new Set(defs.map((d) => String((d && d.role) || '').trim().toLowerCase()).filter(Boolean));
      // Switching roster via team_setup replaces setup-managed members not in the new roster;
      // members hired manually (team_spawn_agent / panel add / role-on-demand) are kept.
      for (const member of [...state.agents]) {
        if (member.teamId === boss.id && member.kind !== 'boss' && member.rosterManaged === true
          && !desiredRoles.has(String(member.role || '').toLowerCase())) {
          removeMember(member, root);
        }
      }
      const created = await provisionMembers(subagents, root, defs, '', { rosterManaged: true });
      boss.autoTeamSeeded = true;
      touch(boss, {});
      const teamMembers = state.agents
        .filter((a) => a.teamId === boss.id && a.kind !== 'boss')
        .map((a) => ({ id: a.id, name: a.name, role: a.role, status: a.status }));
      return JSON.stringify({ ok: true, preset: label, created, members: teamMembers }, null, 2);
    },
  )));

  ctx.effect(() => ctx.tools.register(tool(
    'team_get_status',
    'Read the pixel-office team status: every tracked member with status (working/idle/blocked/error), current tool, current task and last summary, plus recent tasks. Read-only. On first use for a new Boss it also provisions the default team roster.',
    { type: 'object', properties: {}, additionalProperties: false },
    async (_args, exec) => {
      const parent = exec.agent;
      const subagents = ctx.get('subagents');
      if (parent && subagents) {
        const root = rootOf(subagents, parent);
        ensureBoss(root);
        await ensureDefaultTeam(subagents, root);
      }
      return JSON.stringify(buildToolStatus(), null, 2);
    },
  )));

  // -------------------------------------------------------------- HTTP routes

  function sendJson(res, status, value) {
    const body = JSON.stringify(value);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    });
    res.end(body);
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > 64 * 1024) {
          reject(new Error('body too large'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  async function runCommand(cmd) {
    const action = cmd && typeof cmd.action === 'string' ? cmd.action : '';
    const subagents = ctx.get('subagents');
    const findFromUi = (reference) => {
      const ref = String(reference || '').trim();
      if (!ref) return undefined;
      const pool = (typeof cmd.teamId === 'string' && cmd.teamId.trim())
        ? state.agents.filter((agent) => agent.teamId === cmd.teamId.trim())
        : state.agents;
      return pool.find((agent) => agent.id === ref) || pool.find((agent) => agent.name === ref);
    };

    if (action === 'ensureTeam') {
      if (!subagents) return { status: 503, body: { ok: false, error: 'subagents-unavailable' } };
      const tid = typeof cmd.teamId === 'string' ? cmd.teamId.trim() : '';
      if (!tid) return { status: 400, body: { ok: false, error: 'teamId-required' } };
      if (INTERNAL_SESSION_RE.test(tid)) return { status: 409, body: { ok: false, error: 'not-a-root' } };
      const live = ctx.get('agents')?.get?.(tid);
      if (!live) return { status: 409, body: { ok: false, error: 'team-not-live' } };
      const header = live?.session?.header;
      if (header && header.parentSession) return { status: 409, body: { ok: false, error: 'not-a-root' } };
      const existing = state.agents.find((a) => a.id === tid);
      if (existing && existing.kind !== 'boss') return { status: 409, body: { ok: false, error: 'not-a-root' } };
      try {
        const created = await ensureDefaultTeam(subagents, live);
        return { status: 200, body: { ok: true, teamId: tid, created } };
      } catch (error) {
        return { status: 502, body: { ok: false, error: errorText(error) } };
      }
    }

    if (action === 'spawn') {
      if (!subagents) return { status: 503, body: { ok: false, error: 'subagents-unavailable' } };
      const role = typeof cmd.role === 'string' ? cmd.role.trim() : '';
      if (!role) return { status: 400, body: { ok: false, error: 'role-required', message: '角色名必填' } };
      const promptText = typeof cmd.prompt === 'string' && cmd.prompt.trim()
        ? cmd.prompt.trim()
        : `你已加入像素办公室团队，角色：${role}。先简要说明你负责什么，然后待命等待 Boss 派发任务。`;
      const agentsService = ctx.get('agents');
      let root = null;
      const requestedTeam = typeof cmd.teamId === 'string' ? cmd.teamId.trim() : '';
      if (requestedTeam) {
        // The panel passes the currently selected team's Boss session id.
        root = agentsService?.get?.(requestedTeam) || null;
        if (!root) {
          return { status: 409, body: { ok: false, error: 'team-not-live', message: '该团队的 Boss 会话当前不在运行中：在该会话里发一条消息唤醒后再添加成员' } };
        }
      } else {
        for (const a of state.agents) {
          if (a.kind !== 'boss') continue;
          const live = agentsService?.get?.(a.id);
          if (live) { root = live; break; }
        }
        if (!root) {
          for (const a of state.agents) {
            const live = agentsService?.get?.(a.id);
            if (live) { root = live; break; }
          }
        }
        if (!root) {
          return { status: 409, body: { ok: false, error: 'no-live-root', message: '当前没有运行中的 Boss 会话：先在对话里调用一次 team_* 工具再添加成员' } };
        }
      }
      try {
        await ensureDefaultTeam(subagents, root, role);
        const lowerRole = role.toLowerCase();
        const existing = state.agents.find((a) => a.teamId === root.id && a.kind !== 'boss'
          && (String(a.role || '').toLowerCase() === lowerRole
            || (typeof cmd.name === 'string' && cmd.name.trim() && String(a.name || '').toLowerCase() === cmd.name.trim().toLowerCase())));
        if (existing) {
          await subagents.sendMessage(root, existing.id, [{ type: 'text', text: promptText }], { signal: AbortSignal.timeout(15000) });
          touch(existing, { status: 'working', currentTool: null, lastError: null, celebrateAt: 0 });
          recordMessage(root.id, existing.id, promptText, 'dispatch');
          return { status: 200, body: { ok: true, reused: true, agentId: existing.id, name: existing.name, role: existing.role } };
        }
        const name = typeof cmd.name === 'string' && cmd.name.trim() ? cmd.name.trim() : undefined;
        const { agent } = await spawnMember({ subagents, parent: root, role, prompt: promptText, name, signal: AbortSignal.timeout(30000) });
        return { status: 200, body: { ok: true, reused: false, agentId: agent.id, name: agent.name, role: agent.role } };
      } catch (error) {
        return { status: 502, body: { ok: false, error: errorText(error) } };
      }
    }

    if (action === 'send' || action === 'queue') {
      const target = findFromUi(cmd.to);
      const content = typeof cmd.content === 'string' ? cmd.content.trim() : '';
      if (!target) return { status: 404, body: { ok: false, error: 'agent-not-found' } };
      if (!content) return { status: 400, body: { ok: false, error: 'content-required' } };
      if (!subagents) return { status: 503, body: { ok: false, error: 'subagents-unavailable' } };
      const rootId = target.kind === 'boss' ? target.id : (target.teamId || target.parentId);
      const root = rootId ? ctx.get('agents')?.get?.(rootId) : undefined;
      if (!root) return { status: 409, body: { ok: false, error: 'root-not-live', message: 'Boss 会话当前不在运行中，无法投递消息' } };
      const queueEntry = action === 'queue' ? {
        id: `q${now().toString(36)}-${state.queue.length + 1}`,
        to: target.id,
        toName: target.name,
        content: truncate(content, 240),
        status: 'queued',
        createdAt: now(),
      } : null;
      try {
        if (target.kind === 'boss') {
          // Boss: queue a follow-up turn at DSH's inbox boundary (runs after the current turn).
          if (typeof root.followup !== 'function') return { status: 501, body: { ok: false, error: 'followup-unavailable' } };
          root.followup(createUserMessage(content));
        } else {
          await subagents.sendMessage(root, target.id, [{ type: 'text', text: content }], { signal: AbortSignal.timeout(15000) });
        }
      } catch (error) {
        return { status: 502, body: { ok: false, error: errorText(error) } };
      }
      if (queueEntry) {
        state.queue.push(queueEntry);
        if (state.queue.length > MAX_MESSAGES) state.queue = state.queue.slice(-MAX_MESSAGES);
      }
      if (target.kind !== 'boss' && (target.status === 'idle' || target.status === 'done')) {
        touch(target, { status: 'working', currentTool: null, lastError: null, celebrateAt: 0 });
      }
      recordMessage(rootId, target.id, content, queueEntry ? 'queue' : 'user-message');
      scheduleSave();
      return { status: 200, body: { ok: true, delivered: true, queued: !!queueEntry, to: target.id } };
    }

    if (action === 'approval') {
      const entry = pendingApprovals.get(String(cmd.id || ''));
      if (!entry) return { status: 404, body: { ok: false, error: 'approval-not-found' } };
      if (cmd.decision === 'native') {
        entry.toNative();
        return { status: 200, body: { ok: true, delegated: true, id: entry.id } };
      }
      if (cmd.decision !== 'allowed-once' && cmd.decision !== 'rejected') {
        return { status: 400, body: { ok: false, error: 'invalid-decision' } };
      }
      const ok = entry.decide(cmd.decision);
      if (!ok) return { status: 409, body: { ok: false, error: 'approval-already-decided' } };
      return { status: 200, body: { ok: true, decided: cmd.decision, id: entry.id } };
    }

    if (action === 'interrupt') {
      const target = findFromUi(cmd.agentId ?? cmd.to);
      if (!target) return { status: 404, body: { ok: false, error: 'agent-not-found' } };
      if (target.kind === 'boss') return { status: 409, body: { ok: false, error: 'boss-not-interruptable' } };
      if (!subagents) return { status: 503, body: { ok: false, error: 'subagents-unavailable' } };
      const rootId = target.teamId || target.parentId;
      const root = rootId ? ctx.get('agents')?.get?.(rootId) : undefined;
      if (!root) return { status: 409, body: { ok: false, error: 'root-not-live' } };
      try {
        subagents.interrupt(target.id, { kind: 'ancestor', agent: root });
      } catch (error) {
        return { status: 502, body: { ok: false, error: errorText(error) } };
      }
      touch(target, { status: 'idle', currentTool: null });
      return { status: 200, body: { ok: true, interrupted: target.id } };
    }

    if (action === 'remove') {
      const target = findFromUi(cmd.agentId ?? cmd.to);
      if (!target) return { status: 404, body: { ok: false, error: 'agent-not-found' } };
      if (target.kind === 'boss') return { status: 409, body: { ok: false, error: 'boss-not-removable' } };
      const rootId = target.teamId || target.parentId;
      const root = rootId ? ctx.get('agents')?.get?.(rootId) : undefined;
      const removedId = target.id;
      removeMember(target, root || undefined);
      return { status: 200, body: { ok: true, removed: removedId } };
    }

    return { status: 400, body: { ok: false, error: 'unknown-action' } };
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: ROUTE_PREFIX,
    auth: 'anonymous',
    handler: async (req, res) => {
      try {
        const url = new URL(req.url || '/', 'http://localhost');
        if ((url.pathname === `${ROUTE_PREFIX}/state` || url.pathname === `${ROUTE_PREFIX}/state/`) && (req.method === 'GET' || req.method === 'HEAD')) {
          sendJson(res, 200, buildView());
          return;
        }
        if (url.pathname === `${ROUTE_PREFIX}/command` && req.method === 'POST') {
          // The route is anonymous on the loopback listener, so require a header a
          // cross-site form/fetch cannot send without a CORS preflight, and check Origin.
          if (req.headers['x-pixel-office'] !== '1') {
            sendJson(res, 403, { ok: false, error: 'missing-client-header' });
            return;
          }
          const origin = req.headers.origin;
          const host = req.headers.host;
          if (typeof origin === 'string' && origin) {
            let originHost = '';
            try { originHost = new URL(origin).host; } catch {}
            if (!originHost || (typeof host === 'string' && host && originHost !== host)) {
              sendJson(res, 403, { ok: false, error: 'origin-mismatch' });
              return;
            }
          }
          let cmd;
          try {
            cmd = JSON.parse((await readBody(req)) || '{}');
          } catch {
            sendJson(res, 400, { ok: false, error: 'invalid-json' });
            return;
          }
          const result = await runCommand(cmd);
          sendJson(res, result.status, result.body);
          return;
        }
        sendJson(res, 404, { ok: false, error: 'not-found' });
      } catch (error) {
        try { sendJson(res, 500, { ok: false, error: errorText(error) }); } catch {}
      }
    },
  }));

  ctx.logger?.info?.(`pixel-office: host ready (provider=${provider}, stateFile=${stateFile})`);
}
