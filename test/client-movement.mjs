// Headless movement smoke test for the office canvas:
//  - walkability grid + BFS (all seats / waiting / meeting / café spots reachable)
//  - status-driven targets stay fixed (working, blocked, meeting)
//  - idle loop: wander → 30s desk rest → wander again, with no wall clipping
//  - arriving work interrupts roaming and returns the agent to its desk
//  - occasional coffee breaks are capped at MAX_CAFE concurrent agents
// Run: node test/client-movement.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const code = fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8');

let desc = null;
const sandbox = { console };
sandbox.window = sandbox;
sandbox.__ModuleLoader__ = { load(d) { desc = d; } };
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'client.js' });
assert.ok(desc, 'client module register');
// The factory only destructures React hooks at load time; no UI is rendered here.
const plugin = desc.factory(() => ({ useState() {}, useEffect() {}, useRef() {}, useCallback() {} }));
assert.ok(plugin.__test && plugin.__test.movement, 'movement test hooks exported');
const mv = plugin.__test.movement;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeAgent(id, status, extra = {}) {
  return {
    id, name: id, role: 'Writer', kind: 'subagent', teamId: 'team-1', status,
    currentTool: null, currentTask: null, lastSummary: '', lastError: null, memory: [],
    ...extra,
  };
}

function makeAnim(seed = 7) {
  return { pos: new Map(), ai: new Map(), dt: 100, rng: mulberry32(seed) };
}

function step(anim, agents, ms = 100) {
  anim.dt = ms;
  return mv.advancePositions(agents, anim);
}

function near(a, b, eps = 1) {
  return Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps;
}

// ---- 1. navigation grid: every seat / waiting / meeting / café spot is walkable and connected ----
assert.deepEqual(mv.STATIONS.length, 14);
for (const [i, st] of mv.STATIONS.entries()) {
  const seat = { x: st.x + 52, y: st.y + 74 };
  assert.ok(mv.isWalkable(seat.x, seat.y), `seat ${i} walkable`);
  assert.equal(mv.isWalkable(st.x + 52, st.y + 50), false, `desk ${i} body clearance blocks the previous overlap spot`);
  assert.equal(mv.isWalkable(st.x + 52, st.y + 20), false, `desk ${i} top is solid`);
  for (const dest of [mv.CAFE_SPOTS[0], mv.MEETING_SPOTS[0], mv.WAITING_SPOTS[0]]) {
    const route = mv.findPath(seat, dest);
    assert.ok(route && route.length > 0, `seat ${i} connected to ${dest.x},${dest.y}`);
    for (const point of route) assert.ok(mv.isWalkable(point.x, point.y), 'route points stay walkable');
  }
}
for (const spot of [...mv.CAFE_SPOTS, ...mv.MEETING_SPOTS, ...mv.WAITING_SPOTS]) {
  assert.ok(mv.isWalkable(spot.x, spot.y), `spot walkable: ${spot.x},${spot.y}`);
}
assert.ok(mv.BOSS_SEAT, 'boss seat defined');
assert.equal(mv.isWalkable(mv.BOSS_SEAT.x, mv.BOSS_SEAT.y), false, 'boss seat is behind the solid boss desk');
assert.ok(mv.findPath(mv.BOSS_SEAT, mv.CAFE_SPOTS[0]), 'boss can path out of the desk seat');
assert.equal(mv.findPath(mv.BOSS_SEAT, { x: 5, y: 5 }), null, 'cannot path into outer wall');
// A path between room doors exists (kitchen / meeting room / boss corridor).
assert.ok(mv.findPath(mv.CAFE_SPOTS[0], mv.BOSS_SEAT), 'kitchen connected to boss office');

// ---- 2. idle loop: wander, 30s lingering, 30s desk rest, repeat ----
{
  const agents = [makeAgent('w1', 'idle')];
  const anim = makeAnim(11);
  const seat = { x: mv.STATIONS[0].x + 52, y: mv.STATIONS[0].y + 74 };
  let maxDisplacement = 0;
  let sawMoveFlag = false;
  let firstRestAt = -1;
  let lingerAgainAt = -1;
  let restPhaseAfterFirst = false;
  for (let t = 0; t <= 130000; t += 100) {
    const res = step(anim, agents);
    if (res.moving.has('w1')) sawMoveFlag = true;
    const p = anim.pos.get('w1');
    assert.ok(mv.isWalkable(p.x, p.y), `idle position walkable at t=${t}: ${p.x},${p.y}`);
    maxDisplacement = Math.max(maxDisplacement, Math.hypot(p.x - seat.x, p.y - seat.y));
    const sim = anim.ai.get('w1');
    // Early test: suppress random café breaks so the plain 30/30 loop timing is observable.
    if (t === 0) { sim.cafeWant = false; sim.cafeTaken = true; }
    if (sim.phase === 'resting') {
      restPhaseAfterFirst = true;
      if (firstRestAt < 0) firstRestAt = t;
    }
    if (restPhaseAfterFirst && sim.phase === 'linger' && lingerAgainAt < 0) lingerAgainAt = t;
  }
  assert.ok(sawMoveFlag, 'idle agent walked at least once');
  assert.ok(maxDisplacement > 20, `idle agent roamed away from desk (max ${maxDisplacement.toFixed(1)}px)`);
  assert.ok(firstRestAt >= 30000 && firstRestAt <= 45000, `rest starts after ~30s linger (got ${firstRestAt}ms)`);
  assert.ok(lingerAgainAt > firstRestAt, 'linger resumes after rest');
  assert.ok(Math.abs((lingerAgainAt - firstRestAt) - 30000) <= 500, `desk rest lasts ~30s (got ${lingerAgainAt - firstRestAt}ms)`);
}

// ---- 3. working agents never wander ----
{
  const agents = [makeAgent('w2', 'working', { currentTool: 'ops_bash' })];
  const anim = makeAnim(3);
  const seat = { x: mv.STATIONS[0].x + 52, y: mv.STATIONS[0].y + 74 };
  for (let t = 0; t <= 60000; t += 100) {
    step(anim, agents);
    const p = anim.pos.get('w2');
    assert.ok(near(p, seat, 0.6), 'working agent holds desk');
    assert.equal(anim.ai.get('w2').phase, null, 'working agent has no idle phase');
  }
}

// ---- 4. real work interrupts roaming and walks home ----
{
  const agents = [makeAgent('w3', 'idle')];
  const anim = makeAnim(19);
  const seat = { x: mv.STATIONS[0].x + 52, y: mv.STATIONS[0].y + 74 };
  let movedAway = 0;
  for (let t = 0; t <= 18000; t += 100) {
    step(anim, agents);
    const sim = anim.ai.get('w3');
    if (t === 0) { sim.cafeWant = false; sim.cafeTaken = true; }
    const p = anim.pos.get('w3');
    movedAway = Math.max(movedAway, Math.hypot(p.x - seat.x, p.y - seat.y));
  }
  assert.ok(movedAway > 10, `idle agent left desk before task (${movedAway.toFixed(1)}px)`);
  agents[0].status = 'working';
  agents[0].currentTool = 'team_assign_task';
  for (let t = 0; t <= 30000; t += 100) step(anim, agents);
  const p = anim.pos.get('w3');
  const meeting = mv.MEETING_SPOTS[0];
  assert.ok(near(p, meeting, 0.6), 'working agent walked to its meeting spot');
  assert.equal(anim.ai.get('w3').phase, null, 'idle loop cancelled when work arrives');
  // Back to normal desk work.
  agents[0].currentTool = 'ops_bash';
  for (let t = 0; t <= 30000; t += 100) {
    step(anim, agents);
    assert.ok(mv.isWalkable(anim.pos.get('w3').x, anim.pos.get('w3').y));
  }
  assert.ok(near(anim.pos.get('w3'), seat, 0.6), 'agent returns to its own desk for desk work');
}

// ---- 5. blocked agents wait at fixed waiting spots (no wandering) ----
{
  const agents = [makeAgent('q1', 'blocked'), makeAgent('q2', 'blocked')];
  const anim = makeAnim(5);
  for (let t = 0; t <= 70000; t += 100) {
    step(anim, agents);
    assert.ok(near(anim.pos.get('q1'), mv.WAITING_SPOTS[0], 0.6), 'q1 waits at waiting spot 0');
    assert.ok(near(anim.pos.get('q2'), mv.WAITING_SPOTS[1], 0.6), 'q2 waits at waiting spot 1');
    assert.equal(anim.ai.get('q1').phase, null);
  }
}

// ---- 6. café breaks: occasional, capped at MAX_CAFE, stay in the café ----
{
  const agents = Array.from({ length: 5 }, (_, i) => makeAgent(`c${i}`, 'idle'));
  const anim = makeAnim(23);
  step(anim, agents);
  for (const sim of anim.ai.values()) {
    sim.cafeWant = true;
    sim.cafeTaken = false;
    sim.path = [];
    sim.pathIndex = 0;
    sim.waitMs = 100;
  }
  let maxReserved = 0;
  let sawCafe = false;
  let sawToCafe = false;
  for (let t = 0; t <= 40000; t += 100) {
    step(anim, agents);
    let reserved = 0;
    for (const [id, sim] of anim.ai) {
      const p = anim.pos.get(id);
      assert.ok(mv.isWalkable(p.x, p.y), `café walk position valid: ${p.x},${p.y}`);
      if (sim.cafeSpot != null) reserved += 1;
      if (sim.phase === 'toCafe') sawToCafe = true;
      if (sim.phase === 'cafe') {
        sawCafe = true;
        assert.ok(near(p, mv.CAFE_SPOTS[sim.cafeSpot], 0.6), 'agent stands at its café spot');
      }
    }
    maxReserved = Math.max(maxReserved, reserved);
  }
  assert.ok(sawToCafe, 'an idle agent heads to the café');
  assert.ok(sawCafe, 'an idle agent takes a café break');
  assert.ok(maxReserved <= mv.MAX_CAFE, `café capacity respected (max ${maxReserved} <= ${mv.MAX_CAFE})`);
}

// ---- 7. removed agents are cleaned up ----
{
  const agents = [makeAgent('a', 'idle'), makeAgent('b', 'working')];
  const anim = makeAnim(9);
  step(anim, agents);
  assert.ok(anim.pos.has('a') && anim.pos.has('b'));
  mv.advancePositions([agents[1]], anim);
  assert.equal(anim.pos.has('a'), false, 'removed agent position deleted');
  assert.equal(anim.ai.has('a'), false, 'removed agent sim deleted');
  assert.ok(anim.pos.has('b'));
}

// ---- 8. fixed workstation bank: 14 non-overlapping desks ----
assert.equal(mv.STATIONS.length, 14);
{
  const rects = mv.STATIONS.map((st) => ({ x: st.x - 3, y: st.y - 32, w: 110, h: 78 }));
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i], b = rects[j];
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      assert.equal(overlap, false, `desks ${i} and ${j} do not overlap`);
    }
  }
}

// ---- 9. Boss stays at the desk while working, but joins the idle loop and returns ----
{
  const agents = [makeAgent('boss-1', 'idle', { kind: 'boss', role: '主管', teamId: 'boss-1' })];
  const anim = makeAnim(31);
  let maxDisp = 0;
  for (let t = 0; t <= 15000; t += 100) {
    step(anim, agents);
    const sim = anim.ai.get('boss-1');
    if (t === 0) { sim.cafeWant = false; sim.cafeTaken = true; }
    const p = anim.pos.get('boss-1');
    assert.ok(mv.isWalkable(p.x, p.y) || near(p, mv.BOSS_SEAT, 26), 'boss idle position stays walkable (or seated behind the desk)');
    maxDisp = Math.max(maxDisp, Math.hypot(p.x - mv.BOSS_SEAT.x, p.y - mv.BOSS_SEAT.y));
  }
  assert.ok(maxDisp > 12, `idle Boss leaves his desk for a walk (${maxDisp.toFixed(1)}px)`);
  agents[0].status = 'working';
  agents[0].currentTool = 'ops_bash';
  for (let t = 0; t <= 30000; t += 100) step(anim, agents);
  assert.ok(near(anim.pos.get('boss-1'), mv.BOSS_SEAT, 0.6), 'working Boss returns to and holds the boss desk');
  assert.equal(anim.ai.get('boss-1').phase, null, 'working Boss exits idle loop');
  for (let t = 0; t <= 20000; t += 100) step(anim, agents);
  assert.ok(near(anim.pos.get('boss-1'), mv.BOSS_SEAT, 0.6), 'working Boss stays put');
}

console.log('pixel-office client movement smoke: all assertions passed');
