/**
 * dsh-pixel-office — Client half.
 *
 * A frame-wide, non-modal floating pixel office registered on `shell.overlay`.
 * React only handles the window chrome (title bar, buttons, agent card, queue input);
 * the scene itself is drawn with Canvas 2D. State comes from GET /pixel-office/state;
 * user actions go to POST /pixel-office/command.
 */
window.__ModuleLoader__.load({
  id: 'dsh-pixel-office',
  factory(require) {
    const React = require('react');
    const { useState, useEffect, useRef, useCallback } = React;
    const h = React.createElement;

    const W = 520;
    const H = 300;
    const UI_KEY = 'dsh-pixel-office:ui';
    const POLL_MS = 1000;

    const ZH = {
      title: '像素办公室',
      sub: 'PIXEL OFFICE',
      working: '工作中', thinking: '思考中', idle: '空闲', blocked: '等待审批', error: '出错', done: '完成',
      status: '状态', tool: '工具', task: '任务', memory: '最近记忆（dsh-mnemon）',
      noMemory: '暂无匹配的共享记忆',
      openSession: '打开会话', send: '发送', interrupt: '中断',
      sendPlaceholder: '给 TA 发消息…',
      queuePlaceholder: '排队一条消息…',
      queueSend: '入队',
      boss: 'Boss（主管）',
      empty: '等待 team_spawn_agent 派出第一位成员…',
      collapse: '折叠', expand: '展开',
      hintBoss: '给 Boss 的消息请直接在对话输入框发送',
      offline: '未连接到 Host 像素办公室服务',
      waitApproval: '等待审批', thinkingShort: '思考中', doneShort: '✓ 完成',
      members: '成员', sessions: '会话',
    };
    const EN = {
      title: 'Pixel office',
      sub: 'PIXEL OFFICE',
      working: 'Working', thinking: 'Thinking', idle: 'Idle', blocked: 'Waiting approval', error: 'Error', done: 'Done',
      status: 'Status', tool: 'Tool', task: 'Task', memory: 'Recent memory (dsh-mnemon)',
      noMemory: 'No matching shared memory yet',
      openSession: 'Open session', send: 'Send', interrupt: 'Interrupt',
      sendPlaceholder: 'Message this agent…',
      queuePlaceholder: 'Queue a message…',
      queueSend: 'Queue',
      boss: 'Boss',
      empty: 'Waiting for team_spawn_agent to spawn the first member…',
      collapse: 'Collapse', expand: 'Expand',
      hintBoss: 'Send Boss messages from the chat composer instead',
      offline: 'Host pixel-office service is not reachable',
      waitApproval: 'Waiting approval', thinkingShort: 'Thinking', doneShort: '✓ done',
      members: 'members', sessions: 'Sessions',
    };

    const STATUS_COLOR = {
      working: '#5ee6a8', thinking: '#7db8ff', idle: '#9a93b8',
      blocked: '#ffd166', error: '#ff6b7a', done: '#b388ff',
    };
    const STATUS_KEYS = ['working', 'thinking', 'idle', 'blocked', 'error', 'done'];
    const PALETTES = [
      { body: '#5b8def', dark: '#31447a', hair: '#3a2a1f' },
      { body: '#e07a5f', dark: '#7a3b2a', hair: '#1f1a17' },
      { body: '#3fb89a', dark: '#1f5b4d', hair: '#4a2c1c' },
      { body: '#b07ce8', dark: '#5a367d', hair: '#2a1a12' },
      { body: '#e6b450', dark: '#7d5c1c', hair: '#1c1410' },
      { body: '#e06c9f', dark: '#7a2d53', hair: '#3b2416' },
    ];
    const STATIONS = [
      { x: 196, y: 74 }, { x: 326, y: 74 }, { x: 456, y: 74 },
      { x: 196, y: 172 }, { x: 326, y: 172 }, { x: 456, y: 172 },
    ];

    function clamp(value, min, max) {
      return Math.max(min, Math.min(max, value));
    }

    function hashText(text) {
      let hash = 0;
      const str = String(text || '');
      for (let i = 0; i < str.length; i += 1) hash = (hash * 31 + str.charCodeAt(i)) | 0;
      return Math.abs(hash);
    }

    function shortName(agent) {
      const name = String(agent.name || agent.role || agent.id || '?');
      return name.length > 9 ? name.slice(0, 8) + '…' : name;
    }

    function loadBox() {
      const viewportW = typeof window === 'undefined' ? 1440 : window.innerWidth;
      const viewportH = typeof window === 'undefined' ? 900 : window.innerHeight;
      const fallback = {
        left: Math.max(12, viewportW - 470),
        top: 72,
        width: 440,
        height: 520,
        collapsed: false,
      };
      if (typeof localStorage === 'undefined') return fallback;
      try {
        const raw = localStorage.getItem(UI_KEY);
        if (!raw) return fallback;
        const saved = JSON.parse(raw);
        if (!saved || typeof saved !== 'object') return fallback;
        return {
          left: Number.isFinite(saved.left) ? saved.left : fallback.left,
          top: Number.isFinite(saved.top) ? saved.top : fallback.top,
          width: Number.isFinite(saved.width) ? clamp(saved.width, 320, 760) : fallback.width,
          height: Number.isFinite(saved.height) ? clamp(saved.height, 300, 760) : fallback.height,
          collapsed: saved.collapsed === true,
        };
      } catch {
        return fallback;
      }
    }

    function saveBox(box) {
      if (typeof localStorage === 'undefined') return;
      try {
        localStorage.setItem(UI_KEY, JSON.stringify({
          left: box.left, top: box.top, width: box.width, height: box.height, collapsed: box.collapsed,
        }));
      } catch {}
    }

    function drawWindow(g, x, y, w, h, time) {
      g.fillStyle = '#0c0a1c';
      g.fillRect(x - 2, y - 2, w + 4, h + 4);
      g.fillStyle = '#1c2a5e';
      g.fillRect(x, y, w, h);
      g.fillStyle = '#2c3f86';
      g.fillRect(x, y + Math.floor(h / 2), w, 1);
      g.fillRect(x + Math.floor(w / 2), y, 1, h);
      // a couple of slow stars
      g.fillStyle = '#cfe0ff';
      const s1 = (Math.floor(time / 900) + x) % 7;
      g.fillRect(x + 6 + s1 * 4, y + 5 + ((x + s1) % 8), 1, 1);
      g.fillRect(x + w - 10, y + h - 7, 1, 1);
    }

    function drawBossDesk(g, time) {
      // rug
      g.fillStyle = '#2a2050';
      g.fillRect(20, 58, 156, 108);
      g.fillStyle = '#332862';
      for (let i = 0; i < 7; i += 1) g.fillRect(24 + i * 22, 62, 2, 100);
      // desk
      g.fillStyle = '#4a3a7c';
      g.fillRect(34, 108, 92, 18);
      g.fillStyle = '#5d4a99';
      g.fillRect(34, 108, 92, 4);
      g.fillStyle = '#2c2350';
      g.fillRect(40, 126, 6, 12);
      g.fillRect(114, 126, 6, 12);
      // monitor
      g.fillStyle = '#0a0917';
      g.fillRect(64, 82, 32, 22);
      g.fillStyle = '#221a44';
      g.fillRect(67, 85, 26, 16);
      g.fillStyle = '#7db8ff';
      g.fillRect(69, 87, 22, 1);
      g.fillRect(69, 90, 12 + Math.floor((time / 600) % 8), 1);
      g.fillStyle = '#3a2f63';
      g.fillRect(78, 104, 4, 4);
      g.fillStyle = '#8d84b8';
      g.font = 'bold 8px ui-monospace, Menlo, Consolas, monospace';
      g.fillText('BOSS', 50, 72);
    }

    function drawWorkstation(g, x, y, agent, time, index) {
      // desk
      g.fillStyle = '#3a2f63';
      g.fillRect(x, y + 30, 50, 14);
      g.fillStyle = '#5a4a94';
      g.fillRect(x, y + 30, 50, 3);
      g.fillStyle = '#2c2350';
      g.fillRect(x + 4, y + 44, 5, 10);
      g.fillRect(x + 41, y + 44, 5, 10);
      // monitor
      g.fillStyle = '#0a0917';
      g.fillRect(x + 14, y + 10, 24, 18);
      const working = agent.status === 'working';
      g.fillStyle = working ? '#173f3a' : '#221a44';
      g.fillRect(x + 17, y + 13, 18, 12);
      if (working) {
        g.fillStyle = '#5ee6a8';
        for (let row = 0; row < 3; row += 1) {
          const len = 4 + ((hashText(agent.currentTool || agent.name) + row * 3 + Math.floor(time / 500 + index)) % 11);
          g.fillRect(x + 19, y + 15 + row * 3, len, 1);
        }
      } else if (agent.status === 'thinking') {
        g.fillStyle = '#7db8ff';
        g.fillRect(x + 19, y + 16, 4, 1);
        g.fillRect(x + 25, y + 16, 4, 1);
      } else if (agent.status === 'error') {
        g.fillStyle = '#ff6b7a';
        g.fillRect(x + 19, y + 16, 14, 2);
      }
      g.fillStyle = '#3a2f63';
      g.fillRect(x + 24, y + 28, 4, 2);
    }

    function drawCoffee(g, time) {
      // floor mat
      g.fillStyle = '#2a2050';
      g.fillRect(12, 196, 100, 82);
      // counter
      g.fillStyle = '#4a3a7c';
      g.fillRect(20, 236, 84, 16);
      g.fillStyle = '#5d4a99';
      g.fillRect(20, 236, 84, 4);
      // machine
      g.fillStyle = '#2c2350';
      g.fillRect(28, 210, 22, 26);
      g.fillStyle = '#8d84b8';
      g.fillRect(32, 214, 14, 4);
      g.fillStyle = '#ffd166';
      g.fillRect(34, 220, 2, 2);
      g.fillStyle = '#e8e4ff';
      g.fillRect(42, 224, 4, 5);
      // steam (animated)
      g.fillStyle = '#b9b2e0';
      const step = Math.floor(time / 350) % 4;
      g.fillRect(43, 206 - step * 2, 1, 3);
      g.fillRect(44 + (step % 2), 203 - step * 2, 1, 2);
      // cups
      g.fillStyle = '#e8e4ff';
      g.fillRect(70, 231, 5, 5);
      g.fillRect(80, 231, 5, 5);
      g.fillStyle = '#6d5bd0';
      g.fillRect(72, 231, 1, 2);
      g.fillRect(82, 231, 1, 2);
    }

    function drawPerson(g, x, y, agent, index, time, hitRef) {
      const status = agent.status || 'idle';
      const palette = PALETTES[hashText(agent.name + '|' + agent.role) % PALETTES.length];
      const bob = status === 'working'
        ? Math.round(Math.sin(time / 170 + index) * 1)
        : status === 'thinking'
          ? Math.round(Math.sin(time / 420 + index) * 1.4)
          : 0;
      const fx = Math.round(x);
      const fy = Math.round(y + bob);
      const blink = Math.floor(time / 380 + index) % 5 === 0;

      // shadow
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.fillRect(fx - 7, fy - 1, 14, 3);
      // legs
      g.fillStyle = palette.dark;
      g.fillRect(fx - 4, fy - 7, 3, 7);
      g.fillRect(fx + 1, fy - 7, 3, 7);
      // body
      g.fillStyle = status === 'error' && Math.floor(time / 180) % 2 === 0 ? '#ff6b7a' : palette.body;
      g.fillRect(fx - 5, fy - 16, 10, 9);
      // arms
      g.fillRect(fx - 7, fy - 15, 2, 6);
      g.fillRect(fx + 5, fy - 15, 2, 6);
      // head
      g.fillStyle = '#f2c9a0';
      g.fillRect(fx - 4, fy - 25, 8, 8);
      // hair
      g.fillStyle = palette.hair;
      g.fillRect(fx - 4, fy - 26, 8, 3);
      g.fillRect(fx - 5, fy - 25, 1, 3);
      g.fillRect(fx + 4, fy - 25, 1, 3);
      // eyes
      g.fillStyle = '#1a1426';
      if (status === 'error') {
        g.fillRect(fx - 3, fy - 22, 1, 1);
        g.fillRect(fx - 2, fy - 21, 1, 1);
        g.fillRect(fx - 3, fy - 21, 1, 1);
        g.fillRect(fx + 2, fy - 22, 1, 1);
        g.fillRect(fx + 2, fy - 21, 1, 1);
        g.fillRect(fx + 3, fy - 21, 1, 1);
      } else if (!blink) {
        g.fillRect(fx - 3, fy - 21, 1, 1);
        g.fillRect(fx + 2, fy - 21, 1, 1);
      }
      // blocked: small queue ticket
      if (status === 'blocked') {
        g.fillStyle = '#ffd166';
        g.fillRect(fx + 7, fy - 22, 6, 8);
        g.fillStyle = '#1a1426';
        g.fillRect(fx + 9, fy - 20, 2, 3);
        g.fillRect(fx + 9, fy - 16, 2, 1);
      }
      // done sparkle
      if (status === 'done' || (agent.celebrateAt && time - agent.celebrateAt < 4000)) {
        g.fillStyle = '#b388ff';
        const t = Math.floor(time / 160) % 3;
        g.fillRect(fx - 9, fy - 30 - t, 2, 2);
        g.fillRect(fx + 8, fy - 26 + t, 2, 2);
        g.fillRect(fx + 1, fy - 34 - t, 2, 2);
      }

      // bubble (tool / state)
      let bubble = '';
      if (status === 'blocked') bubble = '审批!';
      else if (status === 'thinking') bubble = '…';
      else if (status === 'error') bubble = '!';
      else if (agent.currentTool) bubble = '⚙ ' + String(agent.currentTool);
      if (bubble) {
        g.font = '8px ui-monospace, Menlo, Consolas, monospace';
        const textW = Math.ceil(g.measureText(bubble).width) + 8;
        const bx = clamp(fx - Math.floor(textW / 2), 2, W - textW - 2);
        const by = fy - 44;
        g.fillStyle = '#241c46';
        g.fillRect(bx, by, textW, 12);
        g.strokeStyle = status === 'blocked' ? '#ffd166' : status === 'error' ? '#ff6b7a' : '#7d6ad6';
        g.lineWidth = 1;
        g.strokeRect(bx + 0.5, by + 0.5, textW - 1, 11);
        g.fillStyle = '#e8e4ff';
        g.fillText(bubble, bx + 4, by + 9);
      }

      // name tag
      g.font = '8px ui-monospace, Menlo, Consolas, monospace';
      g.textAlign = 'center';
      g.fillStyle = '#cfc7f5';
      g.fillText(shortName(agent), fx, fy + 10);
      g.textAlign = 'start';

      // status dot
      g.fillStyle = STATUS_COLOR[status] || STATUS_COLOR.idle;
      g.fillRect(fx + 6, fy + 3, 3, 3);

      hitRef.current.push({ x: fx - 12, y: fy - 32, w: 24, h: 46, id: agent.id });
    }

    function drawOffice(canvas, view, hitRef) {
      const g = canvas.getContext('2d');
      if (!g) return;
      const time = performance.now();
      g.imageSmoothingEnabled = false;
      g.clearRect(0, 0, W, H);

      // wall + floor
      g.fillStyle = '#141126';
      g.fillRect(0, 0, W, 52);
      g.fillStyle = '#221b3c';
      g.fillRect(0, 52, W, 4);
      for (let y = 56; y < H; y += 22) {
        for (let x = 0; x < W; x += 26) {
          g.fillStyle = ((x / 26 + y / 22) % 2 === 0) ? '#221d3a' : '#1e1934';
          g.fillRect(x, y, 26, 22);
        }
      }
      // wall decoration
      drawWindow(g, 300, 8, 70, 28, time);
      drawWindow(g, 384, 8, 70, 28, time);
      g.fillStyle = '#6d5bd0';
      g.font = 'bold 11px ui-monospace, Menlo, Consolas, monospace';
      g.fillText('PIXEL OFFICE', 20, 22);
      g.fillStyle = '#4a3f78';
      g.fillRect(20, 28, 104, 2);

      drawBossDesk(g, time);
      drawCoffee(g, time);

      const agents = Array.isArray(view && view.agents) ? view.agents : [];
      const bosses = agents.filter((a) => a.kind === 'boss');
      const subs = agents.filter((a) => a.kind !== 'boss');

      // workstations for first 6 subagents
      subs.slice(0, 6).forEach((agent, i) => {
        drawWorkstation(g, STATIONS[i].x, STATIONS[i].y, agent, time, i);
      });

      hitRef.current = [];
      subs.slice(0, 6).forEach((agent, i) => {
        const station = STATIONS[i];
        let px = station.x + 25;
        let py = station.y + 62;
        const status = agent.status || 'idle';
        if (status === 'idle' || status === 'done') {
          px = 56 + (i % 3) * 26;
          py = 224 + Math.floor(i / 3) * 26;
        } else if (status === 'blocked') {
          px = 152 + (i % 5) * 24;
          py = 150 + Math.floor(i / 5) * 20;
        }
        drawPerson(g, px, py, agent, i + 1, time, hitRef);
      });

      bosses.slice(0, 3).forEach((boss, i) => {
        drawPerson(g, 46 + i * 30, 124, boss, 90 + i, time, hitRef);
      });

      subs.slice(6).forEach((agent, i) => {
        drawPerson(g, 150 + (i % 7) * 30, 290, agent, 200 + i, time, hitRef);
      });

      if (!agents.length) {
        g.fillStyle = '#8d84b8';
        g.font = '11px ui-monospace, Menlo, Consolas, monospace';
        g.textAlign = 'center';
        g.fillText('team_spawn_agent → 第一位成员将出现在工位上', W / 2 + 40, 164);
        g.textAlign = 'start';
      }
    }

    function PixelOffice(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => ZH[key] || key;
      const openSession = props.openSession;
      const [view, setView] = useState(null);
      const [error, setError] = useState(null);
      const [box, setBox] = useState(loadBox);
      const [collapsed, setCollapsed] = useState(() => loadBox().collapsed);
      const [selectedId, setSelectedId] = useState(null);
      const [draft, setDraft] = useState('');
      const [target, setTarget] = useState('boss');
      const [queueDraft, setQueueDraft] = useState('');
      const [notice, setNotice] = useState(null);
      const [busy, setBusy] = useState(false);
      const canvasRef = useRef(null);
      const viewRef = useRef(null);
      const hitRef = useRef([]);
      const boxRef = useRef(box);
      const collapsedRef = useRef(collapsed);
      boxRef.current = box;
      collapsedRef.current = collapsed;
      viewRef.current = view;

      // persistence
      useEffect(() => {
        saveBox({ ...box, collapsed });
      }, [box, collapsed]);

      // polling host state
      useEffect(() => {
        let alive = true;
        let timer = null;
        const tick = async () => {
          try {
            const res = await fetch('/pixel-office/state', {
              headers: { 'x-pixel-office': '1' },
              cache: 'no-store',
            });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            if (alive) { setView(data); setError(null); }
          } catch (err) {
            if (alive) setError(String((err && err.message) || err));
          }
        };
        tick();
        timer = setInterval(tick, POLL_MS);
        return () => { alive = false; clearInterval(timer); };
      }, []);

      // canvas animation loop (reads latest view through ref)
      useEffect(() => {
        let raf = 0;
        const loop = () => {
          const canvas = canvasRef.current;
          if (canvas) drawOffice(canvas, viewRef.current, hitRef);
          raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(raf);
      }, []);

      const agents = (view && Array.isArray(view.agents)) ? view.agents : [];
      const selected = selectedId ? agents.find((a) => a.id === selectedId) : null;
      const subs = agents.filter((a) => a.kind !== 'boss');

      useEffect(() => {
        if (selectedId && view && !agents.some((a) => a.id === selectedId)) setSelectedId(null);
      }, [view, selectedId]);

      const flash = useCallback((message, tone) => {
        setNotice({ message, tone: tone || 'info', at: Date.now() });
      }, []);

      useEffect(() => {
        if (!notice) return undefined;
        const timer = setTimeout(() => setNotice(null), 4000);
        return () => clearTimeout(timer);
      }, [notice]);

      const postCommand = useCallback(async (cmd) => {
        const res = await fetch('/pixel-office/command', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-pixel-office': '1' },
          body: JSON.stringify(cmd),
        });
        let data = null;
        try { data = await res.json(); } catch {}
        if (!res.ok || !data || data.ok !== true) {
          const reason = (data && (data.message || data.error)) || ('HTTP ' + res.status);
          throw new Error(String(reason));
        }
        return data;
      }, []);

      const runCommand = useCallback(async (cmd, okMessage) => {
        setBusy(true);
        try {
          await postCommand(cmd);
          if (okMessage) flash(okMessage, 'ok');
          return true;
        } catch (err) {
          flash(String((err && err.message) || err), 'error');
          return false;
        } finally {
          setBusy(false);
        }
      }, [flash, postCommand]);

      const onCanvasClick = useCallback((event) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        const cx = (event.clientX - rect.left) * scaleX;
        const cy = (event.clientY - rect.top) * scaleY;
        const boxes = hitRef.current.slice().reverse();
        const hit = boxes.find((b) => cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h);
        if (hit) setSelectedId(hit.id);
      }, []);

      const onTitlePointerDown = useCallback((event) => {
        if (event.button !== undefined && event.button !== 0) return;
        if (event.target && event.target.closest && event.target.closest('button')) return;
        event.preventDefault();
        const startX = event.clientX;
        const startY = event.clientY;
        const origin = { left: boxRef.current.left, top: boxRef.current.top };
        const move = (ev) => {
          const nextLeft = clamp(origin.left + ev.clientX - startX, 0, Math.max(0, window.innerWidth - 120));
          const nextTop = clamp(origin.top + ev.clientY - startY, 0, Math.max(0, window.innerHeight - 36));
          setBox((prev) => ({ ...prev, left: nextLeft, top: nextTop }));
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }, []);

      const onResizePointerDown = useCallback((event) => {
        event.preventDefault();
        event.stopPropagation();
        const startX = event.clientX;
        const startY = event.clientY;
        const origin = { width: boxRef.current.width, height: boxRef.current.height };
        const move = (ev) => {
          const nextWidth = clamp(origin.width + ev.clientX - startX, 320, 760);
          const nextHeight = clamp(origin.height + ev.clientY - startY, 260, 760);
          setBox((prev) => ({ ...prev, width: nextWidth, height: nextHeight }));
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }, []);

      const sendToSelected = useCallback(async () => {
        const content = draft.trim();
        if (!selected || !content) return;
        const ok = await runCommand({ action: 'send', to: selected.id, content }, '已发送');
        if (ok) setDraft('');
      }, [draft, runCommand, selected]);

      const sendQueue = useCallback(async () => {
        const content = queueDraft.trim();
        if (!content) return;
        if (target === 'boss') {
          flash(t('hintBoss'), 'error');
          return;
        }
        const ok = await runCommand({ action: 'queue', to: target, content }, '已入队并投递');
        if (ok) setQueueDraft('');
      }, [flash, queueDraft, runCommand, t, target]);

      const interruptSelected = useCallback(async () => {
        if (!selected) return;
        await runCommand({ action: 'interrupt', agentId: selected.id }, '已请求中断');
      }, [runCommand, selected]);

      const counts = { working: 0, idle: 0, blocked: 0, error: 0 };
      agents.forEach((a) => {
        const s = a.status || 'idle';
        if (s === 'working' || s === 'thinking') counts.working += 1;
        else if (s === 'blocked') counts.blocked += 1;
        else if (s === 'error') counts.error += 1;
        else counts.idle += 1;
      });

      const statusPill = (s) => h('span', {
        className: 'po-pill',
        style: { color: STATUS_COLOR[s] || STATUS_COLOR.idle, borderColor: STATUS_COLOR[s] || STATUS_COLOR.idle },
      }, t(s));

      const card = selected ? h('div', { className: 'po-card' },
        h('div', { className: 'po-card-head' },
          h('span', { className: 'po-dot', style: { background: STATUS_COLOR[selected.status] || STATUS_COLOR.idle } }),
          h('strong', { className: 'po-card-name' }, selected.name),
          h('span', { className: 'po-role' }, selected.role),
          h('button', { type: 'button', className: 'po-icon-btn', onClick: () => setSelectedId(null), 'aria-label': 'close' }, '×'),
        ),
        h('div', { className: 'po-row' },
          h('span', { className: 'po-label' }, t('status')),
          statusPill(selected.status || 'idle'),
          selected.currentTool ? h('span', { className: 'po-tool' }, '⚙ ' + selected.currentTool) : null,
        ),
        selected.currentTask ? h('div', { className: 'po-row po-muted' }, '📋 ' + selected.currentTask) : null,
        selected.lastSummary ? h('div', { className: 'po-summary' }, selected.lastSummary) : null,
        selected.lastError ? h('div', { className: 'po-error' }, selected.lastError) : null,
        h('div', { className: 'po-section' }, t('memory')),
        (selected.memory && selected.memory.length)
          ? selected.memory.map((item, i) => h('div', { key: i, className: 'po-mem-item' }, '• ' + item.content))
          : h('div', { className: 'po-muted' }, t('noMemory')),
        h('div', { className: 'po-actions' },
          h('button', {
            type: 'button', className: 'po-btn', disabled: !openSession,
            onClick: () => { if (openSession) openSession(selected.id); },
          }, t('openSession')),
          (selected.kind !== 'boss' && (selected.status === 'working' || selected.status === 'blocked' || selected.status === 'thinking'))
            ? h('button', { type: 'button', className: 'po-btn po-btn-warn', disabled: busy, onClick: interruptSelected }, t('interrupt'))
            : null,
        ),
        selected.kind === 'boss' ? null : h('div', { className: 'po-send' },
          h('input', {
            className: 'po-input', value: draft, placeholder: t('sendPlaceholder'),
            onChange: (e) => setDraft(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter') sendToSelected(); },
          }),
          h('button', { type: 'button', className: 'po-btn po-btn-primary', disabled: busy || !draft.trim(), onClick: sendToSelected }, t('send')),
        ),
      ) : null;

      return h('div', {
        className: 'po-root',
        'data-dsh-plugin': 'dsh-pixel-office',
        style: {
          left: box.left + 'px',
          top: box.top + 'px',
          width: box.width + 'px',
          height: collapsed ? 'auto' : box.height + 'px',
        },
      },
        h('style', null, CSS),
        h('div', { className: 'po-titlebar', onPointerDown: onTitlePointerDown },
          h('div', { className: 'po-brand' },
            h('span', { className: 'po-brand-mark', 'aria-hidden': true }, '▦'),
            h('span', { className: 'po-title' }, t('title')),
            h('span', { className: 'po-counts' },
              h('span', { style: { color: STATUS_COLOR.working } }, '● ' + counts.working),
              h('span', { style: { color: STATUS_COLOR.idle } }, '● ' + counts.idle),
              h('span', { style: { color: STATUS_COLOR.blocked } }, '● ' + counts.blocked),
              counts.error ? h('span', { style: { color: STATUS_COLOR.error } }, '● ' + counts.error) : null,
            ),
          ),
          h('div', { className: 'po-window-actions' },
            h('button', {
              type: 'button', className: 'po-icon-btn', title: collapsed ? t('expand') : t('collapse'),
              onClick: () => setCollapsed((v) => !v),
            }, collapsed ? '▢' : '—'),
          ),
        ),
        error ? h('div', { className: 'po-banner po-banner-error' }, t('offline') + ' · ' + error) : null,
        notice ? h('div', { className: 'po-banner ' + (notice.tone === 'error' ? 'po-banner-error' : 'po-banner-ok') }, notice.message) : null,
        collapsed ? null : h('div', { className: 'po-body' },
          h('div', { className: 'po-scene' },
            h('canvas', {
              ref: canvasRef, width: W, height: H, className: 'po-canvas',
              onClick: onCanvasClick, 'aria-label': t('title'),
            }),
          ),
          h('div', { className: 'po-queue' },
            h('select', {
              className: 'po-select', value: target, 'aria-label': t('queueSend'),
              onChange: (e) => setTarget(e.target.value),
            },
              h('option', { value: 'boss' }, t('boss')),
              subs.map((a) => h('option', { key: a.id, value: a.id }, a.name + ' · ' + a.role)),
            ),
            h('input', {
              className: 'po-input', value: queueDraft, placeholder: t('queuePlaceholder'),
              onChange: (e) => setQueueDraft(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter') sendQueue(); },
            }),
            h('button', { type: 'button', className: 'po-btn', disabled: busy || !queueDraft.trim(), onClick: sendQueue }, t('queueSend')),
          ),
          card,
          h('div', { className: 'po-footer' },
            h('span', null, t('sub') + ' · ' + agents.length + ' ' + t('members')),
            h('span', { className: 'po-mem-src' }, view && view.memory && view.memory.available ? 'mnemon: read-only' : 'mnemon: —'),
          ),
        ),
        collapsed ? null : h('div', { className: 'po-resize', onPointerDown: onResizePointerDown, title: 'resize' }),
      );
    }

    const CSS = `
.po-root {
  position: fixed;
  z-index: 60;
  display: flex; flex-direction: column;
  pointer-events: auto;
  background: #15122b;
  border: 2px solid #4a3a8a;
  border-radius: 10px;
  box-shadow: 0 12px 40px rgba(0,0,0,.5), inset 0 0 0 1px #241d4d;
  color: #e8e4ff;
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 12px;
  overflow: hidden;
  user-select: none;
  min-width: 320px;
}
.po-titlebar {
  display: flex; align-items: center; justify-content: space-between;
  padding: 6px 8px; cursor: grab;
  background: linear-gradient(180deg, #241c52, #1b1540);
  border-bottom: 1px solid #3b2f75;
  flex: none;
}
.po-brand { display: flex; align-items: center; gap: 6px; min-width: 0; }
.po-brand-mark { color: #8f7bff; font-size: 14px; line-height: 1; }
.po-title { font-weight: 700; letter-spacing: .5px; color: #f1eeff; }
.po-counts { display: flex; gap: 6px; margin-left: 6px; font-size: 10px; }
.po-window-actions { display: flex; gap: 4px; }
.po-icon-btn {
  border: 1px solid #4a3a8a; background: #1c1640; color: #cfc7f5;
  border-radius: 4px; width: 20px; height: 20px; line-height: 1;
  font: inherit; cursor: pointer; padding: 0;
}
.po-icon-btn:hover { background: #2c2360; }
.po-banner { flex: none; padding: 4px 8px; font-size: 11px; }
.po-banner-error { background: #4a1d2e; color: #ffb3bf; }
.po-banner-ok { background: #1d3d3a; color: #a9f0d8; }
.po-body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.po-scene { flex: none; background: #0d0b1e; border-bottom: 1px solid #2c2350; }
.po-canvas { display: block; width: 100%; height: auto; aspect-ratio: 520 / 300; cursor: pointer; image-rendering: pixelated; }
.po-queue { flex: none; display: flex; gap: 4px; padding: 6px; border-bottom: 1px solid #2c2350; background: #191436; align-items: center; }
.po-select, .po-input {
  font: inherit; font-size: 11px; color: #ece8ff; background: #100d24;
  border: 1px solid #3b2f75; border-radius: 4px; padding: 3px 6px; min-width: 0;
}
.po-select { max-width: 34%; }
.po-input { flex: 1; }
.po-input:focus, .po-select:focus { outline: 1px solid #8f7bff; }
.po-btn {
  font: inherit; font-size: 11px; color: #e8e4ff; background: #2a2158;
  border: 1px solid #4a3a8a; border-radius: 4px; padding: 3px 8px; cursor: pointer; white-space: nowrap;
}
.po-btn:hover:not(:disabled) { background: #382c74; }
.po-btn:disabled { opacity: .45; cursor: default; }
.po-btn-primary { background: #5b3fd0; border-color: #7f68ff; }
.po-btn-primary:hover:not(:disabled) { background: #6c4fe6; }
.po-btn-warn { background: #5a2a3a; border-color: #a14a62; }
.po-card {
  flex: 1; min-height: 0; overflow: auto; padding: 8px; display: flex; flex-direction: column; gap: 6px;
}
.po-card-head { display: flex; align-items: center; gap: 6px; }
.po-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex: none; }
.po-card-name { font-size: 13px; color: #fff; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.po-role { color: #9d92cf; font-size: 11px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.po-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.po-label { color: #9d92cf; font-size: 11px; }
.po-pill { border: 1px solid; border-radius: 999px; padding: 0 6px; font-size: 10px; line-height: 16px; }
.po-tool { color: #a9f0d8; font-size: 11px; background: #123029; border: 1px solid #23675a; border-radius: 4px; padding: 0 5px; }
.po-muted { color: #9d92cf; font-size: 11px; }
.po-summary { font-size: 11px; color: #d7d0f5; white-space: pre-wrap; word-break: break-word; line-height: 1.45; max-height: 72px; overflow: hidden; }
.po-error { font-size: 11px; color: #ffb3bf; background: #3a1724; border: 1px solid #6b2d40; border-radius: 4px; padding: 2px 6px; }
.po-section { margin-top: 4px; color: #b9a9ff; font-size: 11px; font-weight: 700; border-bottom: 1px dashed #3b2f75; padding-bottom: 2px; }
.po-mem-item { font-size: 11px; color: #cfc7f5; line-height: 1.4; word-break: break-word; }
.po-actions { display: flex; gap: 6px; margin-top: 2px; }
.po-send { display: flex; gap: 4px; margin-top: 2px; }
.po-footer { flex: none; display: flex; justify-content: space-between; gap: 8px; padding: 4px 8px; border-top: 1px solid #2c2350; color: #7d73ad; font-size: 10px; background: #110e26; }
.po-mem-src { white-space: nowrap; }
.po-resize {
  position: absolute; right: 0; bottom: 0; width: 14px; height: 14px;
  cursor: nwse-resize; background: linear-gradient(135deg, transparent 50%, #6d5bd0 50%, #6d5bd0 65%, transparent 65%, transparent 78%, #6d5bd0 78%);
}
`;

    return {
      inject: ['slots', 'locale', 'uiWorkspace'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('pixel-office', { zh: ZH, en: EN }));
        const t = ctx.locale.bind('pixel-office');
        const openSession = (sessionId) => {
          try {
            if (ctx.uiWorkspace && typeof ctx.uiWorkspace.openSession === 'function') ctx.uiWorkspace.openSession(sessionId);
          } catch (error) {
            console.warn('pixel-office: openSession failed', error);
          }
        };
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'pixel-office',
          order: 40,
          label: () => t('title'),
          inject: () => ({ openSession, t }),
        }, PixelOffice));
      },
    };
  },
});
