// Smoke test for team roster provisioning:
//  - default "auto" mode: bootstraps the default roster once, then the Boss model can switch
//    the roster per task with team_setup (setup-managed members are replaced, manual hires kept)
//  - role-on-demand: assigning work to a missing role hires it
//  - config-fixed presets, explicit defaultMembers, "none", internal-session filtering
// Run: node test/auto-team-smoke.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { apply } from '../index.js';

function makeHarness(config = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-office-auto-'));
  const tools = new Map();
  const listeners = new Map();
  let route = null;
  let spawnCount = 0;
  const calls = { startActivation: [], sendMessage: [], interrupt: [], disposed: [] };
  const liveAgents = new Map();

  const subagents = {
    rootOf(agent) { return agent; },
    async startActivation(spec) {
      calls.startActivation.push(spec);
      spawnCount += 1;
      return {
        childId: `child-${spawnCount}`,
        name: spec.name || spec.label,
        messageId: `msg-${spawnCount}`,
        result: new Promise(() => {}),
        dispose: async () => {},
      };
    },
    async sendMessage(sender, targetId, content, options) {
      calls.sendMessage.push({ sender: sender.id, targetId, content, options });
      return 'msg-x';
    },
    interrupt(targetId, authority) { calls.interrupt.push({ targetId, authority }); },
  };

  const ctx = {
    logger: { info() {}, warn() {} },
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') calls.disposed.push(dispose);
    },
    tools: { register(def) { tools.set(def.name, def); return () => tools.delete(def.name); } },
    on(event, cb) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(cb);
      return () => {};
    },
    webServer: { register(r) { route = r; return () => { route = null; }; } },
    get(name) {
      if (name === 'subagents') return subagents;
      if (name === 'agents') return { get(id) { return liveAgents.get(id); } };
      return undefined;
    },
  };

  apply(ctx, { stateFile: path.join(tmp, 'state.json'), ...config });

  function addRoot(id, { cwd, title, parentSession } = {}) {
    const agent = {
      id,
      followup() {},
      session: {
        header: { ...(cwd ? { cwd } : {}), ...(parentSession ? { parentSession } : {}) },
        ownEvents: () => (title ? [{ type: 'user/message', data: { content: [{ type: 'text', text: title }] } }] : []),
      },
    };
    liveAgents.set(id, agent);
    return agent;
  }

  function fakeReq({ method = 'GET', url = '/', headers = {}, body } = {}) {
    const req = new EventEmitter();
    req.method = method; req.url = url; req.headers = headers; req.destroy = () => {};
    if (body !== undefined) setImmediate(() => { req.emit('data', Buffer.from(body, 'utf8')); req.emit('end'); });
    return req;
  }
  async function callRoute({ method = 'GET', url = '/', headers = {}, body } = {}) {
    const res = { status: 0, headers: null, body: '', finished: false, writeHead(s, h) { this.status = s; this.headers = h; }, end(b) { this.body = b || ''; this.finished = true; } };
    await route.handler(fakeReq({ method, url, headers, body }), res);
    return { status: res.status, body: res.body };
  }
  async function command(cmd) {
    const r = await callRoute({ method: 'POST', url: '/pixel-office/command', headers: { 'content-type': 'application/json', 'x-pixel-office': '1' }, body: JSON.stringify(cmd) });
    return { status: r.status, json: JSON.parse(r.body) };
  }
  async function getView() {
    const r = await callRoute({ method: 'GET', url: '/pixel-office/state' });
    return JSON.parse(r.body);
  }
  async function cleanup() {
    for (const dispose of calls.disposed) { try { dispose(); } catch {} }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return { ctx, tools, calls, liveAgents, addRoot, command, getView, cleanup, subagents };
}

function rolesOf(view, teamId) {
  return view.agents.filter((a) => a.teamId === teamId && a.kind !== 'boss').map((a) => a.role).sort();
}

async function runTool(h, name, args, exec) {
  return JSON.parse(await h.tools.get(name).execute(args, exec));
}

// ================= Harness 1: default "auto" mode =================
const h1 = makeHarness();
const execA = { agent: h1.addRoot('session-a', { cwd: 'E:/proj-a', title: '开始项目' }), signal: new AbortController().signal };

// 1. Opening the panel on a new session bootstraps the default (knowledge) roster once.
let r = await h1.command({ action: 'ensureTeam', teamId: 'session-a' });
assert.equal(r.status, 200);
assert.equal(r.json.created.length, 3);
assert.deepEqual(h1.calls.startActivation.map((s) => s.label), ['Researcher', 'Analyst', 'Writer']);
let view = await h1.getView();
assert.equal(view.teams.find((t) => t.id === 'session-a').memberCount, 3);
assert.ok(view.agents.filter((a) => a.teamId === 'session-a' && a.kind !== 'boss').every((a) => a.hired === true && a.rosterManaged === true));
const nickOfA = (role) => view.agents.find((a) => a.teamId === 'session-a' && a.role === role).nickname;
assert.equal(nickOfA('Researcher'), '林溪');
assert.equal(nickOfA('Analyst'), '周衡');
assert.equal(nickOfA('Writer'), '苏禾');
assert.equal(view.agents.find((a) => a.teamId === 'session-a' && a.kind === 'boss').nickname, '明远');
r = await h1.command({ action: 'ensureTeam', teamId: 'session-a' });
assert.equal(r.json.created.length, 0);
assert.equal(h1.calls.startActivation.length, 3);

// 2. Boss switches to the software preset: setup-managed knowledge trio is replaced.
let setup = await runTool(h1, 'team_setup', { preset: 'software' }, execA);
assert.equal(setup.ok, true);
assert.equal(setup.preset, 'software');
assert.equal(setup.created.length, 3);
assert.deepEqual(rolesOf(await h1.getView(), 'session-a'), ['Engineer', 'Reviewer', 'Tester']);
assert.equal(h1.calls.startActivation.length, 6);
view = await h1.getView();
const teamA = view.teams.find((t) => t.id === 'session-a');
assert.equal(teamA.title, '开始项目');
assert.equal(teamA.workspace, 'proj-a');
assert.equal(teamA.memberCount, 3);
assert.equal(view.agents.find((a) => a.teamId === 'session-a' && a.role === 'Engineer').nickname, '陆川');
assert.equal(view.agents.find((a) => a.teamId === 'session-a' && a.role === 'Reviewer').nickname, '顾言');
assert.equal(view.agents.find((a) => a.teamId === 'session-a' && a.role === 'Tester').nickname, '沈星');

// 3. Calling team_setup again with the same preset creates nothing.
setup = await runTool(h1, 'team_setup', { preset: 'software' }, execA);
assert.equal(setup.created.length, 0);
assert.equal(h1.calls.startActivation.length, 6);

// 4. team_spawn_agent on an existing role reuses the member; a new role is hired manually.
const engineerId = (await h1.getView()).agents.find((a) => a.teamId === 'session-a' && a.role === 'Engineer').id;
const reuse = await runTool(h1, 'team_spawn_agent', { role: 'Engineer', prompt: '继续开发', nickname: '小川' }, execA);
assert.equal(reuse.reused, true);
assert.equal(reuse.agentId, engineerId);
assert.equal(reuse.nickname, '小川');
assert.equal(h1.calls.startActivation.length, 6);
assert.equal(h1.calls.sendMessage.length, 1);
assert.equal(h1.calls.sendMessage[0].targetId, engineerId);
assert.equal((await h1.getView()).agents.find((a) => a.id === engineerId).nickname, '小川');
const researcher = await runTool(h1, 'team_spawn_agent', { role: 'Researcher', prompt: '先调研' }, execA);
assert.equal(researcher.reused, false);
assert.equal(h1.calls.startActivation.length, 7);
// manual hires survive a later roster switch
setup = await runTool(h1, 'team_setup', { preset: 'software' }, execA);
assert.equal(setup.created.length, 0);
assert.ok(rolesOf(await h1.getView(), 'session-a').includes('Researcher'), 'manual hire kept when switching roster');

// 5. Role-on-demand: assigning work to a role that does not exist yet hires that role.
const assign = await runTool(h1, 'team_assign_task', { agentId: 'Writer', task: '整理结论' }, execA);
assert.equal(assign.dispatched, true);
view = await h1.getView();
assert.ok(view.agents.some((a) => a.teamId === 'session-a' && a.role === 'Writer' && a.hired === true));
assert.equal(view.teams.find((t) => t.id === 'session-a').memberCount, 5);
assert.ok(h1.calls.startActivation.some((s) => s.label === 'Writer'));
const sent = await runTool(h1, 'team_send_message', { to: 'Designer', content: '画个界面' }, execA);
assert.equal(sent.ok, true);
view = await h1.getView();
assert.ok(view.agents.some((a) => a.teamId === 'session-a' && a.role === 'Designer' && a.hired === true));
assert.equal(view.teams.find((t) => t.id === 'session-a').memberCount, 6);

// 6. Removing a member sticks; subsequent status calls do not re-hire it.
const removed = await runTool(h1, 'team_remove_agent', { agentId: 'Tester' }, execA);
assert.equal(removed.ok, true);
const activationsBefore = h1.calls.startActivation.length;
await runTool(h1, 'team_get_status', {}, execA);
view = await h1.getView();
assert.equal(view.teams.find((t) => t.id === 'session-a').memberCount, 5);
assert.equal(h1.calls.startActivation.length, activationsBefore);

// 7. Switching to content prunes managed Engineer/Reviewer, keeps manual hires, hires missing Editor.
setup = await runTool(h1, 'team_setup', { preset: 'content' }, execA);
assert.equal(setup.created.length, 1);
assert.deepEqual(rolesOf(await h1.getView(), 'session-a'), ['Designer', 'Editor', 'Researcher', 'Writer']);

// 8. Custom roster via team_setup.members replaces managed Editor, hires Legal, keeps manual hires.
const setupCustom = await runTool(h1, 'team_setup', { members: [{ role: 'Legal', name: 'legal', nickname: '老法' }] }, execA);
assert.equal(setupCustom.created.length, 1);
assert.deepEqual(rolesOf(await h1.getView(), 'session-a'), ['Designer', 'Legal', 'Researcher', 'Writer']);
assert.equal((await h1.getView()).agents.find((a) => a.teamId === 'session-a' && a.role === 'Legal').nickname, '老法');

// 9. Non-root / internal background sessions are rejected by ensureTeam.
h1.addRoot('sub-session', { parentSession: 'session-a', cwd: 'E:/proj-a' });
r = await h1.command({ action: 'ensureTeam', teamId: 'sub-session' });
assert.equal(r.status, 409);
assert.equal(r.json.error, 'not-a-root');
r = await h1.command({ action: 'ensureTeam', teamId: 'mnemon-review-owner-v1-00000000-0000-4000-8000-000000000000' });
assert.equal(r.status, 409);
assert.equal(r.json.error, 'not-a-root');
await h1.cleanup();

// ================= Harness 2: config-fixed preset "knowledge" =================
const h2 = makeHarness({ teamPreset: 'knowledge' });
const execB = { agent: h2.addRoot('session-b', { cwd: 'E:/proj-b', title: '调研报告' }), signal: new AbortController().signal };
r = await h2.command({ action: 'ensureTeam', teamId: 'session-b' });
assert.equal(r.status, 200);
assert.equal(r.json.created.length, 3);
assert.deepEqual(h2.calls.startActivation.map((s) => s.label), ['Researcher', 'Analyst', 'Writer']);
r = await h2.command({ action: 'ensureTeam', teamId: 'session-b' });
assert.equal(r.json.created.length, 0);
assert.equal(h2.calls.startActivation.length, 3);
const reuseB = await runTool(h2, 'team_spawn_agent', { role: 'Researcher', prompt: '再查一下' }, execB);
assert.equal(reuseB.reused, true);
await h2.cleanup();

// ================= Harness 3: config-fixed preset "software" =================
const h3 = makeHarness({ teamPreset: 'software' });
const execE = { agent: h3.addRoot('session-e', { cwd: 'E:/proj-e', title: '修 bug' }), signal: new AbortController().signal };
await h3.tools.get('team_get_status').execute({}, execE);
assert.deepEqual(rolesOf(await h3.getView(), 'session-e'), ['Engineer', 'Reviewer', 'Tester']);
assert.deepEqual(h3.calls.startActivation.map((s) => s.label), ['Engineer', 'Reviewer', 'Tester']);
await h3.cleanup();

// ================= Harness 4: "none" turns off config-fixed auto-provision; team_setup still works =================
const h4 = makeHarness({ teamPreset: 'none' });
const execF = { agent: h4.addRoot('session-f', { cwd: 'E:/proj-f', title: '无感' }), signal: new AbortController().signal };
await h4.tools.get('team_get_status').execute({}, execF);
assert.equal((await h4.getView()).teams.find((t) => t.id === 'session-f').memberCount, 0);
const setupF = await runTool(h4, 'team_setup', { preset: 'content' }, execF);
assert.equal(setupF.created.length, 3);
assert.deepEqual(rolesOf(await h4.getView(), 'session-f'), ['Editor', 'Researcher', 'Writer']);
await h4.cleanup();

// ================= Harness 5: explicit defaultMembers overrides teamPreset =================
const h5 = makeHarness({ teamPreset: 'software', defaultMembers: [{ role: 'Designer', name: 'designer', prompt: '设计' }] });
const execG = { agent: h5.addRoot('session-g', { cwd: 'E:/proj-g', title: '设计稿' }), signal: new AbortController().signal };
await h5.tools.get('team_get_status').execute({}, execG);
assert.deepEqual(rolesOf(await h5.getView(), 'session-g'), ['Designer']);
await h5.cleanup();

// ================= Harness 6: defaultMembers: [] disables config-fixed auto-hiring =================
const h6 = makeHarness({ defaultMembers: [] });
const execH = { agent: h6.addRoot('session-h', { cwd: 'E:/proj-h', title: '不自动招人' }), signal: new AbortController().signal };
await h6.tools.get('team_get_status').execute({}, execH);
assert.equal((await h6.getView()).teams.find((t) => t.id === 'session-h').memberCount, 0);
assert.equal(h6.calls.startActivation.length, 0);
await h6.cleanup();

console.log('pixel-office auto-team smoke: all assertions passed');
