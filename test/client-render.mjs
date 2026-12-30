// Headless render smoke test for the Client half: evaluates client.js in a vm
// sandbox with a minimal React hook runtime and a fake Canvas 2D context.
// Run: node test/client-render.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const code = fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8');

const view = {
  version: 1, now: Date.now(),
  memory: { available: true, dir: 'x' },
  agents: [
    { id: 'root-1', name: 'Boss', role: '主管', kind: 'boss', teamId: 'root-1', status: 'working', currentTool: 'team_spawn_agent', currentTask: null, lastSummary: '', lastError: null, memory: [] },
    {
      id: 'child-1', name: 'researcher', nickname: '林溪', role: 'Researcher', kind: 'subagent', teamId: 'root-1', status: 'working', currentTool: 'web_search',
      currentTask: '调研 DSH 槽位', lastSummary: '已完成第一轮调研', lastError: null, model: 'deepseek-chat',
      contextTokens: 12000, contextWindow: 100000,
      tokensIn: 3200, tokensOut: 400, toolCalls: 3,
      activity: [
        { time: Date.now(), kind: 'user', text: '调研 DSH 槽位' },
        { time: Date.now(), kind: 'tool', text: 'using web_search' },
        { time: Date.now(), kind: 'assistant', text: '已完成第一轮调研' },
      ],
      memory: [{ content: 'Researcher 之前调研过像素 UI', updatedAt: Date.now() }],
    },
    { id: 'child-2', name: 'analyst', role: 'Analyst', kind: 'subagent', teamId: 'root-1', status: 'blocked', currentTool: null, currentTask: null, lastSummary: '', lastError: null, memory: [] },
    { id: 'child-3', name: 'writer', role: 'Writer', kind: 'subagent', teamId: 'root-1', status: 'error', currentTool: null, currentTask: null, lastSummary: '', lastError: 'boom', memory: [] },
    { id: 'root-2', name: 'Boss', role: '主管', kind: 'boss', teamId: 'root-2', status: 'idle', currentTool: null, currentTask: null, lastSummary: '', lastError: null, memory: [] },
    { id: 'child-r2', name: 'writer2', role: 'Writer', kind: 'subagent', teamId: 'root-2', status: 'idle', currentTool: null, currentTask: null, lastSummary: '', lastError: null, memory: [] },
  ],
  tasks: [], messages: [], queue: [],
};
view.teams = [
  { id: 'root-1', bossId: 'root-1', bossName: 'Boss', title: '调研像素 UI', workspace: 'proj-a', memberCount: 3, working: 1, updatedAt: Date.now() },
  { id: 'root-2', bossId: 'root-2', bossName: 'Boss', title: '写周报', workspace: 'proj-b', memberCount: 1, working: 0, updatedAt: Date.now() - 1000 },
];
view.pendingApprovals = [{ id: 'ap1', agentId: 'child-1', agentName: 'researcher', toolName: 'ops_bash', reason: '运行命令', createdAt: Date.now() }];
view.queue = [{ id: 'q1', to: 'root-1', toName: 'Boss', content: '排队消息示例', status: 'queued', createdAt: Date.now() }];
view.tasks = [
  { id: 't1', title: '调研任务', agentId: 'child-1', agentName: 'researcher', status: 'running', dependsOn: ['t0'] },
  { id: 't0', title: '前置任务', agentId: 'root-1', agentName: 'Boss', status: 'running', dependsOn: [] },
];
view.runs = [
  { id: 'run-1', teamId: 'root-1', goal: '调研并写报告', status: 'completed', summary: '自动汇总：林溪完成调研，苏禾完成成稿。', createdAt: Date.now(), updatedAt: Date.now() },
];

function makeContext2d() {
  let deskTops = 0;
  const target = {
    measureText: (text) => ({ width: String(text).length * 5 }),
    fillRect(x, y, w, h) {
      if (w === 110 && h === 36) deskTops += 1;
    },
    __deskTops: () => deskTops,
    __resetDeskTops: () => { deskTops = 0; },
  };
  return new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop];
      return () => {};
    },
    set(obj, prop, value) { obj[prop] = value; return true; },
  });
}

function makeSandbox() {
  const sandbox = {};
  let rafCb = null;
  const fakeCtx = makeContext2d();
  const fakeCanvas = {
    width: 520, height: 300,
    getContext: () => fakeCtx,
  };
  const refs = [];
  let hookIndex = 0;
  let overrides = new Map();

  const React = {
    createElement(type, props, ...children) {
      const node = { type, props: props || {}, children: children.flat() };
      if (type === 'canvas' && props && props.ref && typeof props.ref === 'object') props.ref.current = fakeCanvas;
      return node;
    },
    useState(initial) {
      const index = hookIndex++;
      const value = overrides.has(index) ? overrides.get(index) : (typeof initial === 'function' ? initial() : initial);
      return [value, () => {}];
    },
    useEffect(fn) {
      hookIndex++;
      try { fn(); } catch (error) { throw new Error('useEffect failed: ' + error.message); }
    },
    useRef(initial) {
      const index = hookIndex++;
      if (!refs[index]) refs[index] = { current: typeof initial === 'function' ? initial() : initial };
      return refs[index];
    },
    useCallback(fn) {
      hookIndex++;
      return fn;
    },
  };

  const store = new Map();
  sandbox.window = sandbox;
  sandbox.innerWidth = 1440;
  sandbox.innerHeight = 900;
  sandbox.console = console;
  sandbox.performance = { now: () => 1234 };
  sandbox.requestAnimationFrame = (cb) => { rafCb = cb; return 1; };
  sandbox.cancelAnimationFrame = () => {};
  sandbox.setTimeout = (fn) => 1;
  sandbox.clearTimeout = () => {};
  sandbox.setInterval = () => 1;
  sandbox.clearInterval = () => {};
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => view });
  sandbox.localStorage = {
    getItem: (key) => store.has(key) ? store.get(key) : null,
    setItem: (key, value) => store.set(key, String(value)),
  };
  sandbox.document = {
    createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
  };
  sandbox.window.__ModuleLoader__ = { load(desc) { sandbox.__desc = desc; } };
  sandbox.__setOverrides = (map) => { overrides = map; };
  sandbox.__resetHooks = () => { hookIndex = 0; };
  sandbox.__runRaf = () => { if (rafCb) rafCb(); };
  sandbox.__fakeCanvas = fakeCanvas;
  sandbox.React = React;
  return sandbox;
}

const sandbox = makeSandbox();
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'client.js' });

assert.ok(sandbox.__desc, 'client registered with __ModuleLoader__');
assert.equal(sandbox.__desc.id, 'dsh-pixel-office');
const plugin = sandbox.__desc.factory((name) => {
  assert.equal(name, 'react');
  return sandbox.React;
});
assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale', 'uiWorkspace', 'layout', 'uiSession']);

// Drive apply() with a fake ctx to capture slot registrations and locale registration.
const registrations = [];
const localeCalls = [];
const fakeCtx = {
  effect(fn) { fn(); },
  locale: {
    register(ns, dicts) { localeCalls.push({ ns, dicts }); return () => {}; },
    bind(ns) { return (key) => (localeCalls[0]?.dicts?.zh?.[key] ?? key); },
  },
  uiWorkspace: { openSession(id) { fakeCtx.opened = id; } },
  layout: { selectPanel(id) { fakeCtx.selectedPanel = id; } },
  uiSession: {
    adapter: {
      current: {
        getSnapshot: () => ({ key: 'root-1' }),
        subscribe: () => () => {},
      },
    },
  },
  slots: {
    inject(name, cb) { return cb(); },
    register(options, component) { registrations.push({ options, component }); return () => {}; },
  },
};
plugin.apply(fakeCtx);
const mainReg = registrations.find((r) => r.options.name === 'main');
const sidebarReg = registrations.find((r) => r.options.name === 'sidebar.panellist');
const overlayReg = registrations.find((r) => r.options.name === 'shell.overlay');
assert.ok(mainReg && mainReg.options.key === 'pixel-office', 'main panel registered');
assert.ok(sidebarReg && sidebarReg.options.id === 'pixel-office', 'sidebar entry registered');
assert.equal(sidebarReg.options.order, 35);
assert.equal(overlayReg, undefined, 'no floating overlay registered');
assert.equal(localeCalls[0].ns, 'pixel-office');

const component = mainReg.component;
const t = (key) => localeCalls[0].dicts.zh[key] || key;
const props = mainReg.options.inject();
assert.equal(typeof props.openSession, 'function');
assert.equal(typeof props.backToConversation, 'function');
assert.equal(typeof props.subscribeCurrentSession, 'function');
(() => {
  let seen = null;
  const off = props.subscribeCurrentSession((id) => { seen = id; });
  assert.equal(seen, 'root-1', 'current session is read from uiSession.adapter.current');
  assert.equal(typeof off, 'function');
})();

function findNode(node, pred) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) { const found = findNode(item, pred); if (found) return found; }
    return null;
  }
  if (pred(node)) return node;
  for (const child of node.children || []) { const found = findNode(child, pred); if (found) return found; }
  return null;
}

function render(overrideMap) {
  sandbox.__setOverrides(overrideMap);
  sandbox.__resetHooks();
  return component(props);
}

// Render 1: no selection
let tree = render(new Map([[0, view]]));
assert.equal(tree.type, 'div');
assert.equal(tree.props.className, 'po-panel-root');
// run animation frame -> drawOffice over all agents, hit boxes recorded
sandbox.__fakeCanvas.getContext('2d').__resetDeskTops();
sandbox.__runRaf();
assert.equal(sandbox.__fakeCanvas.getContext('2d').__deskTops(), 14, 'all 14 fixed workstations are drawn even with 3 members');
const flat = JSON.stringify(strip(tree));
assert.ok(flat.includes('po-canvas'));
assert.ok(flat.includes('PIXEL OFFICE'), 'title text present');

// Render 2: with selected agent card (selectedId is the 3rd useState hook, index 2)
tree = render(new Map([[0, view], [2, 'child-1']]));
const text = JSON.stringify(strip(tree));
assert.ok(text.includes('po-card'), 'card rendered');
assert.ok(text.includes('Search'), 'current tool label shown');
assert.ok(text.includes('已完成第一轮调研'), 'last summary shown');
assert.ok(text.includes('林溪'), 'nickname shown on the member card');
assert.ok(text.includes('Researcher'), 'role remains visible under the nickname');
assert.ok(text.includes('指挥中心') || text.includes('COMMAND CENTER'), 'command center rendered');
assert.ok(text.includes('活动') && text.includes('终端') && text.includes('任务') && text.includes('记忆'), 'tabs rendered');
assert.ok(text.includes('打开会话'), 'open session button');
assert.ok(text.includes('移除成员'), 'remove member button');
assert.ok(text.includes('发送'), 'send button');
assert.ok(text.includes('待审批') && text.includes('允许一次') && text.includes('拒绝'), 'approval box rendered');
assert.ok(text.includes('工具 3'), 'stats strip rendered');
assert.ok(text.includes('调研像素 UI'), 'team title shown for the selected Boss');
assert.ok(text.includes('写周报'), 'other team listed in the team selector');
assert.ok(text.includes('proj-a') && text.includes('proj-b'), 'workspace names shown in the team selector');
assert.ok(!text.includes('writer2'), 'agents of other teams are not mixed into this team view');

// Render 3: memory tab (tab is the 4th useState hook, index 3)
tree = render(new Map([[0, view], [2, 'child-1'], [3, 'memory']]));
assert.ok(JSON.stringify(strip(tree)).includes('Researcher 之前调研过像素 UI'), 'memory item shown on memory tab');

// Render 4: terminal tab
tree = render(new Map([[0, view], [2, 'child-1'], [3, 'terminal']]));
const termText = JSON.stringify(strip(tree));
assert.ok(termText.includes('using web_search'), 'terminal shows tool activity');
assert.ok(termText.includes('已完成第一轮调研'), 'terminal shows assistant summary');

// Render 4b: tasks tab shows dependency and queue entries
tree = render(new Map([[0, view], [2, 'child-1'], [3, 'tasks']]));
const tasksText = JSON.stringify(strip(tree));
assert.ok(tasksText.includes('前置任务'), 'tasks listed');
assert.ok(tasksText.includes('依赖'), 'dependency shown');
assert.ok(tasksText.includes('排队消息示例') && tasksText.includes('排队中'), 'queue entries shown');
assert.ok(tasksText.includes('团队协作汇总') && tasksText.includes('自动汇总：林溪完成调研，苏禾完成成稿。'), 'auto team run summary shown');

// Render 5: back button returns to the conversation
tree = render(new Map([[0, view], [2, 'child-1']]));
const backBtn = findNode(tree, (n) => n.props && n.props.className === 'po-back-btn');
assert.ok(backBtn, 'back button present');
fakeCtx.selectedPanel = 'pixel-office';
backBtn.props.onClick();
assert.equal(fakeCtx.selectedPanel, null, 'back button selects conversation');
// sidebar icon is a themed svg using currentColor
const icon = sidebarReg.component({ size: 18, active: true });
assert.equal(icon.type, 'svg');
assert.equal(icon.props.width, 18);

// Render 5b: switching team (teamId is the last useState hook, index 14) shows only that team
tree = render(new Map([[0, view], [14, 'root-2']]));
const team2Text = JSON.stringify(strip(tree));
assert.ok(team2Text.includes('writer2'), 'second team members rendered after switching');
assert.ok(!team2Text.includes('researcher'), 'first team members hidden after switching');

// Render 6: empty office renders the hint and no agent cards
const emptyView = { version: 1, now: Date.now(), memory: { available: false, dir: null }, agents: [], tasks: [], messages: [], queue: [] };
tree = render(new Map([[0, emptyView]]));
sandbox.__runRaf();
const emptyText = JSON.stringify(strip(tree));
assert.ok(emptyText.includes('还没有 Boss'), 'empty hint rendered');
assert.ok(emptyText.includes('po-add-card'), 'add-agent card rendered');

// opened session delegation
fakeCtx.uiWorkspace.openSession('child-1');
assert.equal(fakeCtx.opened, 'child-1');

function strip(node) {
  if (node === null || node === undefined) return node;
  if (typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(strip);
  const out = { type: node.type, children: undefined };
  if (node.type === 'style') { out.children = []; return out; }
  if (node.props) {
    out.props = {};
    for (const [key, value] of Object.entries(node.props)) {
      if (key === 'ref' || typeof value === 'function') continue;
      if (key === 'style' && typeof value === 'object' && value) { out.props.style = '[...]'; continue; }
      if (value && typeof value === 'object') continue;
      out.props[key] = value;
    }
  }
  out.children = (node.children || []).map(strip);
  return out;
}

console.log('pixel-office client render smoke: all assertions passed');
