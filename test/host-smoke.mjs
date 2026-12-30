// Smoke test for the Host half with a stubbed Cordis context.
// Run: node test/host-smoke.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { apply } from '../index.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-office-'));
const stateFile = path.join(tmp, 'state.json');
const mnemonDir = path.join(tmp, 'mnemon');
fs.mkdirSync(path.join(mnemonDir, 'runtime'), { recursive: true });
fs.writeFileSync(path.join(mnemonDir, 'runtime', 'memories.json'), JSON.stringify({
  version: 1,
  entries: [
    { content: 'Researcher 之前调研过像素 UI 的槽位注册方式', updated_at: '2026-12-29T10:00:00Z', target: 'memory' },
    { content: '无关的旧记忆', updated_at: '2026-12-01T10:00:00Z', target: 'user' },
  ],
}), 'utf8');

const tools = new Map();
const listeners = new Map();
let route = null;
const rootAgent = {
  id: 'root-session',
  followup(message) { calls.followup.push(message); },
  session: {
    header: { cwd: 'E:/work/proj-a' },
    ownEvents: () => [{ type: 'user/message', data: { content: [{ type: 'text', text: '帮我调研像素 UI' }] } }],
  },
};
const liveAgents = new Map([[rootAgent.id, rootAgent]]);
const calls = {
  startActivation: [],
  sendMessage: [],
  interrupt: [],
  followup: [],
  disposed: [],
};
let spawnCount = 0;

const subagents = {
  rootOf(agent) { return agent; },
  async startActivation(spec) {
    calls.startActivation.push(spec);
    spawnCount += 1;
    return {
      childId: `child-session-${spawnCount}`,
      name: spec.name || spec.label,
      messageId: 'msg-1',
      result: new Promise(() => {}),
      dispose: async () => {},
    };
  },
  async sendMessage(sender, targetId, content, options) {
    calls.sendMessage.push({ sender: sender.id, targetId, content, options });
    return 'msg-x';
  },
  interrupt(targetId, authority) {
    calls.interrupt.push({ targetId, authority });
  },
};

const ctx = {
  logger: { info() {}, warn() {} },
  effect(fn) {
    const dispose = fn();
    if (typeof dispose === 'function') calls.disposed.push(dispose);
  },
  tools: {
    register(def) {
      tools.set(def.name, def);
      return () => tools.delete(def.name);
    },
  },
  on(event, cb) {
    if (!listeners.has(event)) listeners.set(event, []);
    listeners.get(event).push(cb);
    return () => {};
  },
  webServer: {
    register(r) { route = r; return () => { route = null; }; },
  },
  get(name) {
    if (name === 'subagents') return subagents;
    if (name === 'agents') return { get(id) { return liveAgents.get(id); } };
    return undefined;
  },
};

function emit(event, ...args) {
  for (const cb of listeners.get(event) || []) cb(...args);
}

function fakeReq({ method = 'GET', url = '/', headers = {}, body } = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.url = url;
  req.headers = headers;
  req.destroy = () => {};
  if (body !== undefined) {
    setImmediate(() => {
      req.emit('data', Buffer.from(body, 'utf8'));
      req.emit('end');
    });
  }
  return req;
}

function fakeRes() {
  const res = {
    status: 0, headers: null, body: '', finished: false,
    writeHead(status, headers) { res.status = status; res.headers = headers; },
    end(body) { res.body = body || ''; res.finished = true; },
  };
  return res;
}

async function callRoute({ method = 'GET', url = '/', headers = {}, body } = {}) {
  const req = fakeReq({ method, url, headers, body });
  const res = fakeRes();
  await route.handler(req, res);
  return { status: res.status, body: res.body };
}

async function getView() {
  const r = await callRoute({ method: 'GET', url: '/pixel-office/state' });
  return JSON.parse(r.body);
}

// defaultMembers: [] keeps this harness deterministic; auto-provisioning is covered by test/auto-team-smoke.mjs
apply(ctx, { stateFile, mnemonDataDir: mnemonDir, defaultMembers: [] });

// 1. tools registered
for (const name of ['team_spawn_agent', 'team_assign_task', 'team_send_message', 'team_interrupt', 'team_remove_agent', 'team_setup', 'team_run', 'team_get_status']) {
  assert.ok(tools.has(name), `tool ${name} registered`);
}

const exec = { agent: rootAgent, signal: new AbortController().signal };

// 2. spawn
const spawned = JSON.parse(await tools.get('team_spawn_agent').execute(
  { role: 'Researcher', prompt: '调研 DSH 槽位注册', name: 'researcher' }, exec,
));
assert.equal(spawned.ok, true);
assert.equal(spawned.agentId, 'child-session-1');
assert.equal(calls.startActivation.length, 1);
assert.equal(calls.startActivation[0].provider, 'spawn');
assert.equal(calls.startActivation[0].delivery, 'parent');
assert.equal(calls.startActivation[0].parent.id, rootAgent.id);
assert.match(calls.startActivation[0].prompt[0].text, /Researcher/);

// 3. status machine
emit('agent/status', { agent: { id: 'child-session-1' }, status: 'running' });
emit('session/event', { id: 'child-session-1' }, { type: 'tool/call', data: { name: 'web_search' } });
let status = JSON.parse(await tools.get('team_get_status').execute({}, exec));
let child = status.agents.find((a) => a.id === 'child-session-1');
assert.equal(child.status, 'working');
assert.equal(child.currentTool, 'web_search');

emit('session/event', { id: 'child-session-1' }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '已完成第一轮调研' }] } } });
emit('session/event', { id: 'child-session-1' }, { type: 'tool/result', data: {} });
emit('agent/paused', { agent: { id: 'child-session-1' }, id: 'pause-1' });
status = JSON.parse(await tools.get('team_get_status').execute({}, exec));
child = status.agents.find((a) => a.id === 'child-session-1');
assert.equal(child.status, 'blocked');
assert.equal(child.lastSummary, '已完成第一轮调研');
emit('session/event', { id: 'child-session-1' }, { type: 'request/context', data: { contextWindow: 100000, model: 'deepseek-chat' } });
emit('session/event', { id: 'child-session-1' }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '第二轮回复' }] }, usage: { inputTokens: 1200, outputTokens: 300 } } });
{
  const viewNow = await getView();
  const c = viewNow.agents.find((a) => a.id === 'child-session-1');
  assert.equal(c.model, 'deepseek-chat');
  assert.equal(c.contextWindow, 100000);
  assert.equal(c.contextTokens, 1200);
  assert.equal(c.tokensIn, 1200);
  assert.equal(c.tokensOut, 300);
  assert.ok(c.toolCalls >= 1, 'tool call counter');
  assert.ok(Array.isArray(c.activity) && c.activity.some((e) => e.kind === 'tool' && /web_search/.test(e.text)), 'activity stream records tool calls');
  assert.ok(c.activity.some((e) => e.kind === 'assistant' && /已完成第一轮调研/.test(e.text)), 'activity stream records assistant text');
}

emit('agent/resumed', { agent: { id: 'child-session-1' }, id: 'pause-1' });
emit('session/event', { id: 'child-session-1' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
status = JSON.parse(await tools.get('team_get_status').execute({}, exec));
child = status.agents.find((a) => a.id === 'child-session-1');
assert.equal(child.status, 'idle');
assert.equal(status.memoryAvailable, true);

// 4. assign task
const assigned = JSON.parse(await tools.get('team_assign_task').execute({ agentId: 'researcher', task: '整理成 3 条结论' }, exec));
assert.equal(assigned.ok, true);
assert.match(assigned.memoryAnchor, /Researcher/);
assert.equal(calls.sendMessage.length, 1);
assert.equal(calls.sendMessage[0].targetId, 'child-session-1');
assert.match(calls.sendMessage[0].content[0].text, /团队任务/);

// 5. send message + interrupt
await tools.get('team_send_message').execute({ to: 'researcher', content: '补充一下来源' }, exec);
assert.equal(calls.sendMessage.length, 2);
await tools.get('team_interrupt').execute({ agentId: 'child-session-1' }, exec);
assert.equal(calls.interrupt.length, 1);
assert.equal(calls.interrupt[0].authority.kind, 'ancestor');

// 6. HTTP state + memory summary
assert.ok(route, 'route registered');
assert.equal(route.path, '/pixel-office');
let res = await callRoute({ method: 'GET', url: '/pixel-office/state' });
assert.equal(res.status, 200);
let view = JSON.parse(res.body);
const viewChild = view.agents.find((a) => a.id === 'child-session-1');
assert.ok(Array.isArray(viewChild.memory) && viewChild.memory.some((m) => /像素 UI/.test(m.content)), 'memory matched by role keyword');
assert.equal(view.memory.available, true);

// command: missing client header -> 403
res = await callRoute({ method: 'POST', url: '/pixel-office/command', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'send', to: 'child-session-1', content: 'hi' }) });
assert.equal(res.status, 403);

// command: origin mismatch -> 403
res = await callRoute({
  method: 'POST', url: '/pixel-office/command',
  headers: { 'content-type': 'application/json', 'x-pixel-office': '1', origin: 'http://evil.example', host: '127.0.0.1:3080' },
  body: JSON.stringify({ action: 'send', to: 'child-session-1', content: 'hi' }),
});
assert.equal(res.status, 403);

// command: send ok
res = await callRoute({
  method: 'POST', url: '/pixel-office/command',
  headers: { 'content-type': 'application/json', 'x-pixel-office': '1', origin: 'http://127.0.0.1:3080', host: '127.0.0.1:3080' },
  body: JSON.stringify({ action: 'send', to: 'child-session-1', content: '来自浮层的插话' }),
});
assert.equal(res.status, 200);
assert.equal(JSON.parse(res.body).ok, true);
assert.equal(calls.sendMessage.length, 3);

// command: queue to Boss uses Agent.followup and records a queue entry
res = await callRoute({
  method: 'POST', url: '/pixel-office/command',
  headers: { 'content-type': 'application/json', 'x-pixel-office': '1' },
  body: JSON.stringify({ action: 'queue', to: 'root-session', content: 'hi boss' }),
});
assert.equal(res.status, 200);
assert.equal(JSON.parse(res.body).queued, true);
assert.equal(calls.followup.length, 1);
assert.equal(calls.followup[0].role, 'user');
assert.equal(calls.followup[0].content[0].text, 'hi boss');
view = await getView();
let qEntry = view.queue.find((e) => e.to === 'root-session' && e.content === 'hi boss');
assert.ok(qEntry && qEntry.status === 'queued', 'queue entry pending');
// Boss's user/message event marks the queued entry delivered
emit('session/event', { id: 'root-session' }, { type: 'user/message', data: { content: [{ type: 'text', text: 'hi boss' }] } });
view = await getView();
qEntry = view.queue.find((e) => e.to === 'root-session' && e.content === 'hi boss');
assert.equal(qEntry.status, 'delivered');

// approval/request: tracked subagent approvals are claimed by the overlay
const approvalListener = (listeners.get('approval/request') || [])[0];
assert.ok(approvalListener, 'approval/request listener registered');
let nextCalled = 0;
const approvalDecision = approvalListener(
  { agent: { id: 'child-session-1' }, toolName: 'ops_bash', reason: '运行命令', signal: new AbortController().signal },
  () => { nextCalled += 1; return Promise.resolve('unavailable'); },
);
await new Promise((r) => setTimeout(r, 10));
view = await getView();
assert.equal(view.pendingApprovals.length, 1);
assert.equal(view.pendingApprovals[0].toolName, 'ops_bash');
res = await callRoute({
  method: 'POST', url: '/pixel-office/command',
  headers: { 'content-type': 'application/json', 'x-pixel-office': '1' },
  body: JSON.stringify({ action: 'approval', id: view.pendingApprovals[0].id, decision: 'rejected' }),
});
assert.equal(res.status, 200);
assert.equal(await approvalDecision, 'rejected');
assert.equal(nextCalled, 0, 'overlay decision did not delegate to native');
view = await getView();
assert.equal(view.pendingApprovals.length, 0);
assert.ok(view.agents.find((a) => a.id === 'child-session-1').activity.some((e) => /审批结果：ops_bash → rejected/.test(e.text)), 'approval outcome recorded');
// Boss (root) approvals are delegated to the native UI via next()
const bossApproval = approvalListener(
  { agent: { id: 'root-session' }, toolName: 'ops_bash', signal: new AbortController().signal },
  () => { nextCalled += 1; return Promise.resolve('unavailable'); },
);
assert.equal(await bossApproval, 'unavailable');
assert.equal(nextCalled, 1, 'Boss approvals delegate to native');

// command: interrupt ok
res = await callRoute({
  method: 'POST', url: '/pixel-office/command',
  headers: { 'content-type': 'application/json', 'x-pixel-office': '1' },
  body: JSON.stringify({ action: 'interrupt', agentId: 'child-session-1' }),
});
assert.equal(res.status, 200);
assert.equal(calls.interrupt.length, 2);

// command: unknown action -> 400
res = await callRoute({ method: 'POST', url: '/pixel-office/command', headers: { 'x-pixel-office': '1' }, body: JSON.stringify({ action: 'nope' }) });
assert.equal(res.status, 400);

// command: spawn from the overlay uses the live Boss root
res = await callRoute({
  method: 'POST', url: '/pixel-office/command',
  headers: { 'content-type': 'application/json', 'x-pixel-office': '1' },
  body: JSON.stringify({ action: 'spawn', teamId: 'root-session', role: 'Writer', prompt: '整理调研结论', name: 'writer' }),
});
assert.equal(res.status, 200);
const spawnedFromUi = JSON.parse(res.body);
assert.equal(spawnedFromUi.ok, true);
assert.equal(spawnedFromUi.role, 'Writer');
assert.equal(calls.startActivation.length, 2);
view = await getView();
assert.equal(view.teams.length, 1);
assert.equal(view.teams[0].id, 'root-session');
assert.equal(view.teams[0].bossId, 'root-session');
assert.equal(view.teams[0].title, '帮我调研像素 UI');
assert.equal(view.teams[0].workspace, 'proj-a');
assert.ok(view.teams[0].memberCount >= 2);
// spawn bound to a team whose Boss session is not live is rejected instead of using another team's Boss
res = await callRoute({
  method: 'POST', url: '/pixel-office/command',
  headers: { 'content-type': 'application/json', 'x-pixel-office': '1' },
  body: JSON.stringify({ action: 'spawn', teamId: 'missing-boss', role: 'Writer' }),
});
assert.equal(res.status, 409);
assert.equal(JSON.parse(res.body).error, 'team-not-live');

// command: remove from the overlay (fire member; DSH session log is not touched by this plugin)
res = await callRoute({
  method: 'POST', url: '/pixel-office/command',
  headers: { 'content-type': 'application/json', 'x-pixel-office': '1' },
  body: JSON.stringify({ action: 'remove', teamId: 'root-session', agentId: spawnedFromUi.agentId }),
});
assert.equal(res.status, 200);
view = await getView();
assert.ok(!view.agents.some((a) => a.id === spawnedFromUi.agentId), 'removed member leaves the roster');

// 7. subagent/end marks completion + celebrate
emit('subagent/end', { id: 'child-session-1', stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: '调研完成' }] });
view = JSON.parse((await callRoute({ method: 'GET', url: '/pixel-office/state' })).body);
const ended = view.agents.find((a) => a.id === 'child-session-1');
assert.equal(ended.status, 'idle');
assert.equal(ended.lastSummary, '调研完成');
assert.ok(ended.celebrateAt > 0);

// 8. agent/error -> error
emit('agent/error', { agent: { id: 'child-session-1' }, error: new Error('boom') });
view = JSON.parse((await callRoute({ method: 'GET', url: '/pixel-office/state' })).body);
assert.equal(view.agents.find((a) => a.id === 'child-session-1').status, 'error');

// 9. builtin/one-shot subagent/start events do NOT add temporary subagents to the roster
emit('subagent/start', { id: 'builtin-child', parentSessionId: 'root-session', provider: 'spawn', local: true });
view = JSON.parse((await callRoute({ method: 'GET', url: '/pixel-office/state' })).body);
assert.ok(!view.agents.some((a) => a.id === 'builtin-child'), 'temporary subagent is not a team member');

// 10. explicit hire can be removed from the roster by the Boss (fire)
const hired = JSON.parse(await tools.get('team_spawn_agent').execute({ role: 'Temp', prompt: '临时帮手' }, exec));
assert.equal(hired.ok, true);
view = await getView();
assert.ok(view.agents.some((a) => a.id === hired.agentId && a.hired === true));
const removed = JSON.parse(await tools.get('team_remove_agent').execute({ agentId: hired.agentId }, exec));
assert.equal(removed.ok, true);
view = await getView();
assert.ok(!view.agents.some((a) => a.id === hired.agentId), 'removed member leaves the roster');

// wait for debounced save, then confirm state file written
await new Promise((r) => setTimeout(r, 900));
assert.ok(fs.existsSync(stateFile), 'state file written');
const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
assert.ok(saved.agents.some((a) => a.id === 'child-session-1'));

// cleanup
for (const dispose of calls.disposed) { try { dispose(); } catch {} }
fs.rmSync(tmp, { recursive: true, force: true });
console.log('pixel-office host smoke: all assertions passed');
