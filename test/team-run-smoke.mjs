// Smoke test for automatic team collaboration and summary (team_run):
//  - task DAG validation (cycles / unknown dependencies)
//  - ready tasks auto-dispatch; downstream waits for upstream
//  - completed dependency outputs are injected into downstream prompts
//  - all tasks done -> automatic summarizer dispatch -> consolidated summary stored/returned
//  - summarize:false returns the compiled results without another model turn
// Run: node test/team-run-smoke.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { apply } from '../index.js';

function makeHarness(config = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-office-run-'));
  const tools = new Map();
  const listeners = new Map();
  const sections = [];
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
    inject(names, cb) {
      if (!names.includes('systemPrompt')) return;
      const promptCtx = {
        systemPrompt: {
          section(definition) {
            sections.push(definition);
            return () => {
              const index = sections.indexOf(definition);
              if (index >= 0) sections.splice(index, 1);
            };
          },
        },
      };
      const dispose = cb(promptCtx);
      if (typeof dispose === 'function') calls.disposed.push(dispose);
    },
    get(name) {
      if (name === 'subagents') return subagents;
      if (name === 'agents') return { get(id) { return liveAgents.get(id); } };
      return undefined;
    },
  };

  apply(ctx, { stateFile: path.join(tmp, 'state.json'), defaultMembers: [], ...config });

  function addRoot(id, { cwd, title } = {}) {
    const agent = {
      id,
      followup() {},
      session: {
        header: { ...(cwd ? { cwd } : {}) },
        ownEvents: () => (title ? [{ type: 'user/message', data: { content: [{ type: 'text', text: title }] } }] : []),
      },
    };
    liveAgents.set(id, agent);
    return agent;
  }
  function emit(event, ...args) {
    for (const cb of listeners.get(event) || []) cb(...args);
  }
  async function preStep(payload, messages) {
    const callbacks = listeners.get('agent/pre-step') || [];
    let index = 0;
    const next = async () => (index < callbacks.length ? callbacks[index++](payload, next) : { kind: 'enter', messages });
    return next();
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
  async function getView() {
    const r = await callRoute({ method: 'GET', url: '/pixel-office/state' });
    return JSON.parse(r.body);
  }
  async function command(cmd) {
    const r = await callRoute({ method: 'POST', url: '/pixel-office/command', headers: { 'content-type': 'application/json', 'x-pixel-office': '1' }, body: JSON.stringify(cmd) });
    return { status: r.status, json: JSON.parse(r.body) };
  }
  async function cleanup() {
    for (const dispose of calls.disposed) { try { dispose(); } catch {} }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return { ctx, tools, calls, liveAgents, addRoot, command, getView, cleanup, emit, sections, preStep };
}

async function runTool(h, name, args, exec) {
  return JSON.parse(await h.tools.get(name).execute(args, exec));
}
const flush = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(check, label, timeout = 2000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = check();
    if (value && typeof value.then === 'function') {
      if (await value) return;
    } else if (value) return;
    await flush(10);
  }
  throw new Error('timed out waiting for ' + label);
}

const h = makeHarness();
const root = h.addRoot('session-run', { cwd: 'E:/proj-run', title: '实现登录功能' });
const exec = { agent: root, signal: new AbortController().signal };
const setup = await runTool(h, 'team_setup', { preset: 'software' }, exec);
assert.equal(setup.ok, true);
let view = await h.getView();
const idByRole = Object.fromEntries(view.agents.filter((a) => a.teamId === 'session-run' && a.kind !== 'boss').map((a) => [a.role, a.id]));

// 0. Default Boss delegation rule: system prompt for root Boss only, not subagents / internal sessions.
const ruleSection = h.sections.find((s) => s.name === 'plugin:dsh-pixel-office:delegation-rule');
assert.ok(ruleSection, 'delegation rule section registered');
const rootRule = ruleSection.text({ session: { id: 'session-run', header: { cwd: 'E:/proj-run' } } });
assert.match(rootRule, /team_run/);
assert.match(rootRule, /当前团队：.*Engineer/);
assert.equal(ruleSection.text({ session: { id: 'child-1', header: { origin: 'subagent', parentSession: 'session-run' } } }), '', 'subagent gets no delegation rule');
assert.equal(ruleSection.text({ session: { id: 'mnemon-review-owner-v1-00000000-0000-4000-8000-000000000000', header: {} } }), '', 'internal session gets no delegation rule');
const hRuleOff = makeHarness({ delegationRule: false });
assert.equal(hRuleOff.sections.length, 0, 'delegation rule can be disabled by config');
await hRuleOff.cleanup();

// 0b. Quiet standby: auto-provisioned members' initial settlement notice does not wake the Boss.
{
  const hQuiet = makeHarness();
  const rootQ = hQuiet.addRoot('session-q', { cwd: 'E:/proj-q', title: '静默待命' });
  const execQ = { agent: rootQ, signal: new AbortController().signal };
  await runTool(hQuiet, 'team_setup', { preset: 'software' }, execQ);
  const vq = await hQuiet.getView();
  const quietMembers = vq.agents.filter((a) => a.teamId === 'session-q' && a.kind !== 'boss');
  assert.ok(quietMembers.every((a) => a.quietSettlements === 1), 'auto-provisioned members start with a quiet initial settlement');
  const explicitHire = await runTool(hQuiet, 'team_spawn_agent', { role: 'Legal', prompt: '直接完成一份合同审查' }, execQ);
  assert.equal((await hQuiet.getView()).agents.find((a) => a.id === explicitHire.agentId).quietSettlements, 0, 'explicit task hire keeps native completion notification');
  const engineerQ = quietMembers.find((a) => a.role === 'Engineer');
  const testerQ = quietMembers.find((a) => a.role === 'Tester');
  const sessionQ = { id: 'session-q', header: { cwd: 'E:/proj-q' }, ownEvents: () => [] };
  const settlement = (senderSessionId, id) => ({ id, role: 'user', content: [{ type: 'text', text: 'Background subagent finished.' }], source: { kind: 'subagent-settled', form: 'notice', senderSessionId, stopReason: 'completed' } });
  const first = await hQuiet.preStep({ agent: { id: 'session-q', session: sessionQ }, turn: 1, step: 1 }, [settlement(engineerQ.id, 'notice-1')]);
  assert.equal(first.kind, 'reject', 'quiet standby settlement does not trigger a Boss turn');
  assert.equal((await hQuiet.getView()).agents.find((a) => a.id === engineerQ.id).quietSettlements, 0);
  // A later settlement from the same member is a real task completion and is preserved.
  const second = await hQuiet.preStep({ agent: { id: 'session-q', session: sessionQ }, turn: 2, step: 1 }, [settlement(engineerQ.id, 'notice-2')]);
  assert.equal(second.kind, 'enter', 'real completion settlement is not filtered');
  assert.equal(second.messages.length, 1);
  assert.equal(second.messages[0].id, 'notice-2');
  // Mixed batch: quiet notice is dropped, the genuine user message survives.
  const userMsg = { id: 'user-1', role: 'user', content: [{ type: 'text', text: '继续处理' }], source: { kind: 'user' } };
  const mixed = await hQuiet.preStep({ agent: { id: 'session-q', session: sessionQ }, turn: 3, step: 1 }, [userMsg, settlement(testerQ.id, 'notice-3')]);
  assert.equal(mixed.kind, 'enter');
  assert.deepEqual(mixed.messages.map((m) => m.id), ['user-1']);
  await hQuiet.cleanup();
}

async function finishTurn(agentId, text) {
  h.emit('session/event', { id: agentId }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] }, usage: { inputTokens: 10, outputTokens: 5 }, source: { model: 'mock-model' } } });
  h.emit('session/event', { id: agentId }, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
  await flush();
}
// Finish the initial "stand by" turn of the three software members; they are now idle and ready.
for (const id of Object.values(idByRole)) await finishTurn(id, '已就位待命');
view = await h.getView();
assert.ok(view.agents.filter((a) => a.teamId === 'session-run' && a.kind !== 'boss').every((a) => a.status === 'idle'), 'initial standby turns finished');

// 1. invalid DAGs are rejected before spawning tasks
await assert.rejects(
  () => h.tools.get('team_run').execute({ goal: 'bad', tasks: [{ id: 'a', task: 'a', dependsOn: ['b'] }, { id: 'b', task: 'b', dependsOn: ['a'] }] }, exec),
  /cycle/,
);
await assert.rejects(
  () => h.tools.get('team_run').execute({ goal: 'bad', tasks: [{ id: 'a', task: 'a', dependsOn: ['missing'] }] }, exec),
  /unknown task/,
);

// 2. start a real DAG run (promise resolves only after the auto summary)
const beforeMessages = h.calls.sendMessage.length;
const runPromise = h.tools.get('team_run').execute({
  goal: '实现并验证登录功能',
  tasks: [
    { id: 'impl', title: '实现登录', task: '在 src/auth.js 实现登录接口', assignee: 'Engineer' },
    { id: 'review', title: '评审登录', task: '评审实现并指出风险', assignee: 'Reviewer', dependsOn: ['impl'] },
    { id: 'test', title: '测试登录', task: '为登录写并运行测试', assignee: 'Tester', dependsOn: ['impl'] },
  ],
}, exec);
await waitFor(() => h.calls.sendMessage.slice(beforeMessages).some((m) => m.targetId === idByRole.Engineer), 'Engineer initial task');
let newMessages = h.calls.sendMessage.slice(beforeMessages);
assert.equal(newMessages.length, 1, 'only the root task is dispatched first');
assert.match(newMessages[0].content[0].text, /\[团队任务/);
assert.match(newMessages[0].content[0].text, /实现并验证登录功能/);
assert.match(newMessages[0].content[0].text, /src\/auth\.js/);

// Engineer finishes -> Reviewer and Tester are dispatched with the upstream output injected
await finishTurn(idByRole.Engineer, 'IMPL_OUTPUT: 登录接口已实现于 src/auth.js');
await waitFor(() => {
  const msgs = h.calls.sendMessage.slice(beforeMessages);
  return msgs.some((m) => m.targetId === idByRole.Reviewer) && msgs.some((m) => m.targetId === idByRole.Tester);
}, 'Reviewer + Tester dispatch');
newMessages = h.calls.sendMessage.slice(beforeMessages);
const reviewerTask = newMessages.find((m) => m.targetId === idByRole.Reviewer);
const testerTask = newMessages.find((m) => m.targetId === idByRole.Tester);
assert.match(reviewerTask.content[0].text, /IMPL_OUTPUT: 登录接口已实现于 src\/auth\.js/, 'review sees upstream implementation');
assert.match(testerTask.content[0].text, /IMPL_OUTPUT: 登录接口已实现于 src\/auth\.js/, 'test sees upstream implementation');
assert.equal(newMessages.filter((m) => /汇总请求/.test(m.content[0].text)).length, 0, 'no summary before tasks finish');

// finish the tasks one by one; after the last one the Host auto-dispatches a summary request
await finishTurn(idByRole.Tester, 'TEST_OUTPUT: 8/8 测试通过');
await finishTurn(idByRole.Reviewer, 'REVIEW_OUTPUT: 评审通过，无明显风险');
await waitFor(() => h.calls.sendMessage.slice(beforeMessages).some((m) => /团队协作汇总请求/.test(m.content[0].text)), 'automatic summary dispatch');
newMessages = h.calls.sendMessage.slice(beforeMessages);
const summaryCall = newMessages.find((m) => /团队协作汇总请求/.test(m.content[0].text));
assert.ok([idByRole.Engineer, idByRole.Reviewer, idByRole.Tester].includes(summaryCall.targetId), 'summary request goes to a teammate');
const summaryPrompt = summaryCall.content[0].text;
for (const piece of ['IMPL_OUTPUT: 登录接口已实现于 src/auth.js', 'REVIEW_OUTPUT: 评审通过，无明显风险', 'TEST_OUTPUT: 8/8 测试通过']) {
  assert.ok(summaryPrompt.includes(piece), 'summary input includes task result: ' + piece.slice(0, 24));
}
assert.equal(summaryCall.content[0].text.includes('自动汇总最终正文'), false);

// summarizer replies -> run completes, summary returned and persisted
await finishTurn(summaryCall.targetId, '自动汇总最终正文：登录功能已实现、评审通过、8/8 测试通过，无阻塞风险。');
const result = JSON.parse(await runPromise);
assert.equal(result.ok, true);
assert.equal(result.status, 'completed');
assert.equal(result.summarySource, 'agent');
assert.match(result.summary, /自动汇总最终正文/);
assert.equal(result.tasks.length, 3);
assert.deepEqual(result.tasks.map((t) => t.status), ['completed', 'completed', 'completed']);
assert.match(result.tasks.find((t) => t.title === '实现登录').output, /IMPL_OUTPUT/);
view = await h.getView();
assert.equal(view.runs.length, 1);
assert.equal(view.runs[0].status, 'completed');
assert.match(view.runs[0].summary, /自动汇总最终正文/);
const status = await runTool(h, 'team_get_status', {}, exec);
assert.equal(status.runs[0].summary, result.summary);

// 3. summarize:false returns compiled results without another model turn
const beforeFast = h.calls.sendMessage.length;
const fastPromise = h.tools.get('team_run').execute({
  goal: '检查构建',
  tasks: [{ id: 'build', title: '构建验证', task: '运行构建并汇报结果', assignee: 'Engineer' }],
  summarize: false,
}, exec);
await waitFor(() => h.calls.sendMessage.slice(beforeFast).some((m) => m.targetId === idByRole.Engineer), 'fast run dispatch');
await finishTurn(idByRole.Engineer, 'BUILD_OUTPUT: 构建通过');
const fastResult = JSON.parse(await fastPromise);
assert.equal(fastResult.ok, true);
assert.equal(fastResult.status, 'completed');
assert.equal(fastResult.summarySource, 'compiled');
assert.match(fastResult.summary, /BUILD_OUTPUT: 构建通过/);

// 4. background run (wait:false) returns immediately; team_get_status exposes completion
const beforeBg = h.calls.sendMessage.length;
const bgResult = await runTool(h, 'team_run', {
  goal: '后台测试', tasks: [{ id: 'bg', title: '后台工作', task: '做一个后台任务', assignee: 'Tester' }], summarize: false, wait: false,
}, exec);
assert.equal(bgResult.ok, true);
assert.equal(bgResult.dispatched, true);
await waitFor(() => h.calls.sendMessage.slice(beforeBg).some((m) => m.targetId === idByRole.Tester), 'background dispatch');
await finishTurn(idByRole.Tester, 'BG_OUTPUT: 后台完成');
await waitFor(async () => {
  const v = await h.getView();
  return v.runs.find((r) => r.id === bgResult.runId && r.status === 'completed');
}, 'background run completion');
view = await h.getView();
const bgRun = view.runs.find((r) => r.id === bgResult.runId);
assert.match(bgRun.summary, /BG_OUTPUT: 后台完成/);

await h.cleanup();
console.log('pixel-office team-run smoke: all assertions passed');
