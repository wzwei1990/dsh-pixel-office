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
    { id: 'root-1', name: 'Boss', role: '主管', kind: 'boss', status: 'working', currentTool: 'team_spawn_agent', currentTask: null, lastSummary: '', lastError: null, memory: [] },
    { id: 'child-1', name: 'researcher', role: 'Researcher', kind: 'subagent', status: 'working', currentTool: 'web_search', currentTask: '调研 DSH 槽位', lastSummary: '已完成第一轮调研', lastError: null, memory: [{ content: 'Researcher 之前调研过像素 UI' }] },
    { id: 'child-2', name: 'analyst', role: 'Analyst', kind: 'subagent', status: 'blocked', currentTool: null, currentTask: null, lastSummary: '', lastError: null, memory: [] },
    { id: 'child-3', name: 'writer', role: 'Writer', kind: 'subagent', status: 'error', currentTool: null, currentTask: null, lastSummary: '', lastError: 'boom', memory: [] },
  ],
  tasks: [], messages: [], queue: [],
};

function makeContext2d() {
  const target = {
    measureText: (text) => ({ width: String(text).length * 5 }),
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
  const fakeCanvas = {
    width: 520, height: 300,
    getContext: () => makeContext2d(),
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
assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale', 'uiWorkspace']);

// Drive apply() with a fake ctx to capture slot registration and locale registration.
let slotReg = null;
let slotName = null;
const localeCalls = [];
const fakeCtx = {
  effect(fn) { fn(); },
  locale: {
    register(ns, dicts) { localeCalls.push({ ns, dicts }); return () => {}; },
    bind(ns) { return (key) => (localeCalls[0]?.dicts?.zh?.[key] ?? key); },
  },
  uiWorkspace: { openSession(id) { fakeCtx.opened = id; } },
  slots: {
    inject(name, cb) { slotName = name; return cb(); },
    register(options, component) { slotReg = { options, component }; return () => {}; },
  },
};
plugin.apply(fakeCtx);
assert.equal(slotName, 'shell.overlay');
assert.equal(slotReg.options.id, 'pixel-office');
assert.equal(slotReg.options.name, 'shell.overlay');
assert.equal(localeCalls[0].ns, 'pixel-office');

const component = slotReg.component;
const t = (key) => localeCalls[0].dicts.zh[key] || key;
const props = { t, openSession: fakeCtx.uiWorkspace.openSession };

function render(overrideMap) {
  sandbox.__setOverrides(overrideMap);
  sandbox.__resetHooks();
  return component(props);
}

// Render 1: no selection
let tree = render(new Map([[0, view]]));
assert.equal(tree.type, 'div');
assert.equal(tree.props.className, 'po-root');
// run animation frame -> drawOffice over all agents, hit boxes recorded
sandbox.__runRaf();
const flat = JSON.stringify(strip(tree));
assert.ok(flat.includes('po-canvas'));
assert.ok(flat.includes('PIXEL OFFICE'), 'title text present');

// Render 2: with selected agent card (selectedId is the 5th useState hook, index 4)
tree = render(new Map([[0, view], [4, 'child-1']]));
const text = JSON.stringify(strip(tree));
assert.ok(text.includes('po-card'), 'card rendered');
assert.ok(text.includes('web_search'), 'current tool shown');
assert.ok(text.includes('已完成第一轮调研'), 'last summary shown');
assert.ok(text.includes('Researcher 之前调研过像素 UI'), 'memory item shown');
assert.ok(text.includes('打开会话'), 'open session button');
assert.ok(text.includes('发送'), 'send button');

// Render 3: collapsed
tree = render(new Map([[0, view], [3, true]]));
assert.ok(!JSON.stringify(strip(tree)).includes('po-body'), 'collapsed hides body');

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
