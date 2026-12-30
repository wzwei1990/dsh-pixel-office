/**
 * dsh-pixel-office — Client half.
 *
 * A "pixel office + command center" main panel opened from the left sidebar
 * (`sidebar.panellist` entry + `main` key `pixel-office`, same mechanism as the
 * memory-system panel). React handles the chrome (header, tabs, agent cards,
 * queue, add-agent dialog); the office scene is drawn with Canvas 2D.
 * Host state comes from GET /pixel-office/state; user actions go to
 * POST /pixel-office/command.
 */
window.__ModuleLoader__.load({
  id: 'dsh-pixel-office',
  factory(require) {
    const React = require('react');
    const { useState, useEffect, useRef, useCallback } = React;
    const h = React.createElement;

    const W = 960;
    const H = 600;
    const POLL_MS = 1000;

    const ZH = {
      title: '像素办公室', sub: 'PIXEL OFFICE',
      back: '返回会话',
      working: '工作中', thinking: '思考中', idle: '空闲', blocked: '等待审批', error: '出错', done: '完成',
      commandCenter: '指挥中心', runsFloor: '主管正在调度全局',
      tabActivity: '活动', tabTerminal: '终端', tabTasks: '任务', tabMemory: '记忆',
      status: '状态', tool: '工具', task: '任务', memory: '最近记忆（dsh-mnemon）',
      noMemory: '暂无匹配的共享记忆',
      emptyFeed: '暂无活动',
      emptyTasks: '暂无任务',
      openSession: '打开会话', send: '发送', interrupt: '中断',
      removeMember: '移除成员', removeHint: '从办公室名册移除（不删除 DSH 会话记录）',
      sendPlaceholder: '给 TA 发消息…',
      queueLabel: '消息队列', queuePlaceholder: '排队一条消息…', queueSend: '发送 →',
      boss: 'Boss（主管）', members: '成员',
      emptyHint: '等待 team_spawn_agent 派出第一位成员…',
      noMembersHint: '团队还没有成员：让 Boss 用 team_setup 按任务组队（knowledge/software/content），或点「+ 添加成员」',
      collapse: '折叠', expand: '展开',
      hintBoss: '给 Boss 的消息请在对话输入框发送',
      offline: '未连接到 Host 像素办公室服务',
      waitingApproval: '等待审批', thinkingBubble: 'thinking…', doneBubble: '✓ 完成',
      addAgent: '+ 添加成员', addTitle: '添加团队成员', roleLabel: '角色',
      rolePlaceholder: '例如 Researcher', nameLabel: '昵称（可选）', namePlaceholder: '例如 小林、阿研',
      promptLabel: '初始任务', promptPlaceholder: '先说明你负责什么，然后待命等待 Boss 派发任务',
      confirmAdd: '派出', cancel: '取消', adding: '派出中…',
      noBoss: '还没有 Boss：先在对话里调用一次 team_* 工具',
      memoryOn: 'memory · mnemon', memoryOff: 'memory · —',
      ctxLabel: 'ctx', defaultModel: '默认模型', since: '更新于',
      pin: '置顶', unpin: '取消置顶',
      team: '团队',
      approvals: '待审批', allowOnce: '允许一次', reject: '拒绝', nativeApproval: '交给 DSH 原生审批',
      statTools: '工具', statTasks: '任务', statQueued: '排队',
      runsSection: '团队协作汇总', runRunning: '执行中', runSummarizing: '汇总中', runCompleted: '已完成', runFailed: '有失败',
      deps: '依赖', queueSection: '队列（QUEUE）', queueQueued: '排队中', queueDelivered: '已送达',
    };
    const EN = {
      title: 'Pixel office', sub: 'PIXEL OFFICE',
      back: 'Back to chat',
      working: 'Working', thinking: 'Thinking', idle: 'Idle', blocked: 'Waiting approval', error: 'Error', done: 'Done',
      commandCenter: 'COMMAND CENTER', runsFloor: 'runs the floor',
      tabActivity: 'Activity', tabTerminal: 'Terminal', tabTasks: 'Tasks', tabMemory: 'Memory',
      status: 'Status', tool: 'Tool', task: 'Task', memory: 'Recent memory (dsh-mnemon)',
      noMemory: 'No matching shared memory yet',
      emptyFeed: 'No activity yet',
      emptyTasks: 'No tasks yet',
      openSession: 'Open session', send: 'Send', interrupt: 'Interrupt',
      removeMember: 'Remove member', removeHint: 'Remove from the office roster (DSH session log is kept)',
      sendPlaceholder: 'Message this agent…',
      queueLabel: 'QUEUE', queuePlaceholder: 'Queue a message…', queueSend: 'send →',
      boss: 'Boss', members: 'members',
      emptyHint: 'Waiting for team_spawn_agent to spawn the first member…',
      noMembersHint: 'No members yet: ask Boss to call team_setup (knowledge/software/content) or click "+ add agent"',
      collapse: 'Collapse', expand: 'Expand',
      hintBoss: 'Send Boss messages from the chat composer instead',
      offline: 'Host pixel-office service is not reachable',
      waitingApproval: 'awaiting approval', thinkingBubble: 'thinking…', doneBubble: '✓ done',
      addAgent: '+ add agent', addTitle: 'Add team member', roleLabel: 'Role',
      rolePlaceholder: 'e.g. Researcher', nameLabel: 'Nickname (optional)', namePlaceholder: 'e.g. Alex',
      promptLabel: 'First task', promptPlaceholder: 'Say what you own, then stand by for Boss tasks',
      confirmAdd: 'Spawn', cancel: 'Cancel', adding: 'Spawning…',
      noBoss: 'No Boss yet: call a team_* tool from chat first',
      memoryOn: 'memory · mnemon', memoryOff: 'memory · —',
      ctxLabel: 'ctx', defaultModel: 'default model', since: 'updated',
      pin: 'Pin on top', unpin: 'Unpin',
      team: 'Team',
      approvals: 'Pending approval', allowOnce: 'Allow once', reject: 'Reject', nativeApproval: 'Use DSH approval UI',
      statTools: 'tools', statTasks: 'tasks', statQueued: 'queued',
      runsSection: 'TEAM RUNS', runRunning: 'running', runSummarizing: 'summarising', runCompleted: 'completed', runFailed: 'failed',
      deps: 'depends on', queueSection: 'QUEUE', queueQueued: 'queued', queueDelivered: 'delivered',
    };

    const STATUS_COLOR = {
      working: '#2f9e6f', thinking: '#3f7dd9', idle: '#9a8f6a',
      blocked: '#c98a1c', error: '#d9534f', done: '#7a5cd6',
    };
    const STATUS_BG = {
      working: '#f4e3b8', thinking: '#e2ecfb', idle: '#efe8d2',
      blocked: '#fbe9c4', error: '#f8d9d6', done: '#ebe2fb',
    };
    const TABS = ['activity', 'terminal', 'tasks', 'memory'];
    const TAB_LABEL = { activity: 'tabActivity', terminal: 'tabTerminal', tasks: 'tabTasks', memory: 'tabMemory' };
    const PALETTES = [
      { body: '#4d6fb8', dark: '#2c3f6e', hair: '#2a1f17', skin: '#f1c8a0' },
      { body: '#c8623e', dark: '#6f3220', hair: '#17130f', skin: '#e9b98d' },
      { body: '#2f8f78', dark: '#1c5446', hair: '#4a2c1c', skin: '#f3cfae' },
      { body: '#8a5fc4', dark: '#49307a', hair: '#241712', skin: '#e8bb93' },
      { body: '#c59a3a', dark: '#6f5220', hair: '#1d1510', skin: '#f1c8a0' },
      { body: '#c05783', dark: '#6f2c49', hair: '#3b2416', skin: '#edc19a' },
    ];
    const STATIONS = [
      // main open-plan bank: two rows of five
      { x: 14, y: 340 }, { x: 146, y: 340 }, { x: 278, y: 340 }, { x: 410, y: 340 }, { x: 542, y: 340 },
      { x: 14, y: 472 }, { x: 146, y: 472 }, { x: 278, y: 472 }, { x: 410, y: 472 }, { x: 542, y: 472 },
      // annex by the window: two rows of two
      { x: 668, y: 96 }, { x: 812, y: 96 }, { x: 668, y: 246 }, { x: 812, y: 246 },
    ];
    const TOOL_NAMES = {
      ops_bash: 'Bash', team_spawn_agent: 'Agent', team_assign_task: 'Agent', team_send_message: 'Message',
      team_interrupt: 'Interrupt', team_get_status: 'Status', web_search: 'Search', web_fetch: 'Fetch',
      read_file: 'Read', apply_patch: 'Edit', edit: 'Edit', write: 'Write', browser_use: 'Browser',
    };

    function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
    function hashText(text) {
      let hash = 0;
      const str = String(text || '');
      for (let i = 0; i < str.length; i += 1) hash = (hash * 31 + str.charCodeAt(i)) | 0;
      return Math.abs(hash);
    }
    function displayName(agent) {
      return String((agent && (agent.nickname || agent.name)) || (agent && agent.role) || (agent && agent.id) || '?');
    }
    function shortName(agent, max = 10) {
      const name = displayName(agent);
      return name.length > max ? name.slice(0, max - 1) + '…' : name;
    }
    function toolLabel(name) {
      if (!name) return '';
      return TOOL_NAMES[name] || String(name).replace(/^ops_/, '').replace(/^team_/, '').replace(/_/g, ' ');
    }
    function fmtTokens(n) {
      if (typeof n !== 'number' || !isFinite(n)) return '';
      if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, '') + 'm';
      if (n >= 1000) return Math.round(n / 1000) + 'k';
      return String(n);
    }
    function fmtTime(ts) {
      if (!ts) return '';
      const d = new Date(ts);
      const p = (v) => String(v).padStart(2, '0');
      return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    }
    function elapsed(ts) {
      if (!ts) return '';
      const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
      if (s < 60) return s + 's';
      if (s < 3600) return Math.floor(s / 60) + 'm';
      return Math.floor(s / 3600) + 'h' + Math.floor((s % 3600) / 60) + 'm';
    }

    // ------------------------------------------------------------ canvas helpers

    function roundRect(g, x, y, w, h, r) {
      const rr = Math.min(r, w / 2, h / 2);
      g.beginPath();
      g.moveTo(x + rr, y);
      g.arcTo(x + w, y, x + w, y + h, rr);
      g.arcTo(x + w, y + h, x, y + h, rr);
      g.arcTo(x, y + h, x, y, rr);
      g.arcTo(x, y, x + w, y, rr);
      g.closePath();
    }

    function drawTag(g, cx, y, text, bg, fg) {
      g.font = 'bold 9px ui-monospace, Menlo, Consolas, monospace';
      const w = Math.ceil(g.measureText(text).width) + 12;
      const x = Math.round(cx - w / 2);
      g.fillStyle = bg || '#241c16';
      roundRect(g, x, y, w, 15, 3);
      g.fill();
      g.fillStyle = fg || '#f6f0dd';
      g.fillText(text, x + 6, y + 11);
      return { x, y, w, h: 15 };
    }

    function drawBubble(g, cx, bottomY, text, accent) {
      g.font = 'bold 9px ui-monospace, Menlo, Consolas, monospace';
      const w = Math.ceil(g.measureText(text).width) + 14;
      const h = 16;
      const x = clamp(Math.round(cx - w / 2), 8, W - w - 8);
      const y = bottomY - h;
      g.fillStyle = '#f7f1e0';
      roundRect(g, x, y, w, h, 3);
      g.fill();
      g.strokeStyle = accent || '#1e1b16';
      g.lineWidth = 1.5;
      roundRect(g, x + 0.75, y + 0.75, w - 1.5, h - 1.5, 3);
      g.stroke();
      g.fillStyle = '#241f19';
      g.fillText(text, x + 7, y + 11.5);
      // tail
      g.fillStyle = '#f7f1e0';
      g.beginPath();
      g.moveTo(cx - 4, y + h - 1);
      g.lineTo(cx + 4, y + h - 1);
      g.lineTo(cx, y + h + 5);
      g.closePath();
      g.fill();
      g.strokeStyle = accent || '#1e1b16';
      g.beginPath();
      g.moveTo(cx - 4, y + h - 1);
      g.lineTo(cx, y + h + 5);
      g.lineTo(cx + 4, y + h - 1);
      g.stroke();
    }

    function drawWindow(g, x, y, w, h) {
      g.fillStyle = '#1e1b16';
      g.fillRect(x - 2, y - 2, w + 4, h + 4);
      g.fillStyle = '#8fb7d6';
      g.fillRect(x, y, w, h);
      g.fillStyle = '#c9e2ee';
      g.fillRect(x, y, w, 5);
      g.fillStyle = '#1e1b16';
      g.fillRect(x + Math.floor(w / 2) - 1, y, 2, h);
      g.fillRect(x, y + Math.floor(h / 2) - 1, w, 2);
    }

    function drawPlant(g, x, y) {
      g.fillStyle = '#2b4a35';
      g.fillRect(x - 7, y, 14, 10);
      g.fillStyle = '#3f7c4f';
      g.fillRect(x - 10, y - 14, 6, 12);
      g.fillRect(x + 4, y - 16, 6, 14);
      g.fillStyle = '#4f9a62';
      g.fillRect(x - 4, y - 20, 8, 16);
      g.fillStyle = '#1e1b16';
      g.fillRect(x - 7, y + 9, 14, 2);
    }

    function drawDesk(g, st) {
      const { x, y } = st;
      // desk top
      g.fillStyle = '#1e1b16';
      g.fillRect(x - 3, y - 3, 110, 36);
      g.fillStyle = '#d8a763';
      g.fillRect(x, y, 104, 30);
      g.fillStyle = '#e8bd80';
      g.fillRect(x, y, 104, 4);
      // legs
      g.fillStyle = '#1e1b16';
      g.fillRect(x + 2, y + 33, 8, 10);
      g.fillRect(x + 94, y + 33, 8, 10);
      // monitor
      g.fillStyle = '#1e1b16';
      g.fillRect(x + 32, y - 32, 40, 30);
      g.fillStyle = '#20353c';
      g.fillRect(x + 35, y - 29, 34, 22);
      // empty/idle monitors stay dark; drawScreen() lights the active ones
      g.fillStyle = '#35515a';
      g.fillRect(x + 38, y - 26, 3, 3);
      // keyboard
      g.fillStyle = '#f1e8d4';
      g.fillRect(x + 38, y + 8, 28, 7);
      g.fillStyle = '#1e1b16';
      g.fillRect(x + 40, y + 10, 3, 2);
      g.fillRect(x + 45, y + 10, 3, 2);
      g.fillRect(x + 50, y + 10, 3, 2);
      g.fillRect(x + 55, y + 10, 3, 2);
      // phone / mug
      g.fillStyle = '#1e1b16';
      g.fillRect(x + 8, y + 8, 14, 9);
      g.fillStyle = '#e8bd80';
      g.fillRect(x + 10, y + 10, 10, 5);
      g.fillStyle = '#f1e8d4';
      g.fillRect(x + 80, y + 6, 7, 8);
    }

    function drawChair(g, x, y) {
      g.fillStyle = '#1e1b16';
      g.fillRect(x, y, 16, 14);
      g.fillStyle = '#b9814d';
      g.fillRect(x + 2, y + 2, 12, 10);
    }

    function drawScreen(g, st, agent, time) {
      const status = agent.status || 'idle';
      if (status !== 'working' && status !== 'thinking' && status !== 'error') return;
      const x = st.x + 35;
      const y = st.y - 29;
      let bg = '#20353c';
      let ink = '#9fd6c8';
      if (status === 'error') { bg = '#4a2320'; ink = '#ffb3a8'; }
      else if (status === 'thinking') { bg = '#1f3148'; ink = '#9fc4f0'; }
      else {
        const tool = String(agent.currentTool || '');
        if (/team_/.test(tool)) { bg = '#3c3117'; ink = '#f0d488'; }
        else if (/search|fetch|web|browser/.test(tool)) { bg = '#1f3a48'; ink = '#9fd6e8'; }
        else { bg = '#1d3d33'; ink = '#9fe8c8'; }
      }
      g.fillStyle = bg;
      g.fillRect(x, y, 34, 22);
      g.fillStyle = ink;
      for (let row = 0; row < 3; row += 1) {
        const len = 8 + ((hashText(agent.currentTool || agent.name) + row * 5 + Math.floor(time / 500)) % 22);
        g.fillRect(x + 3, y + 4 + row * 6, Math.min(28, len), 2);
      }
    }

    function drawSparkles(g, x, y, time, seed) {
      const colors = ['#ffd76a', '#fff3c4', '#ffb86b', '#b388ff'];
      for (let k = 0; k < 5; k += 1) {
        const phase = ((time / 260) + seed * 1.7 + k * 1.3) % 5;
        if (phase > 3.4) continue;
        const ang = (k / 5) * Math.PI * 2 + seed;
        const rad = 14 + phase * 6;
        g.fillStyle = colors[k % colors.length];
        g.fillRect(Math.round(x + Math.cos(ang) * rad - 1), Math.round(y + Math.sin(ang) * rad * 0.7 - 1), 2, 2);
      }
    }

    function drawPerson(g, fx, fy, agent, index, time, walking) {
      const palette = PALETTES[hashText(agent.name + '|' + agent.role) % PALETTES.length];
      const status = agent.status || 'idle';
      const blink = Math.floor(time / 380 + index) % 5 === 0;
      const step = walking ? (Math.floor(time / 110) % 2 === 0 ? 2 : -2) : 0;
      const x = Math.round(fx);
      const y = Math.round(fy);
      g.fillStyle = 'rgba(20,18,14,0.35)';
      g.fillRect(x - 10, y - 2, 20, 4);
      // legs
      g.fillStyle = palette.dark;
      g.fillRect(x - 6, y - 10, 4, 10 + (step > 0 ? 1 : 0));
      g.fillRect(x + 2, y - 10, 4, 10 + (step < 0 ? 1 : 0));
      g.fillStyle = '#1e1b16';
      g.fillRect(x - 6, y - 2, 5, 2);
      g.fillRect(x + 2, y - 2, 5, 2);
      // body
      g.fillStyle = status === 'error' && Math.floor(time / 200) % 2 === 0 ? '#d9534f' : palette.body;
      g.fillRect(x - 8, y - 25, 16, 15);
      // collar / belt
      g.fillStyle = palette.dark;
      g.fillRect(x - 8, y - 12, 16, 2);
      g.fillStyle = '#f1e8d4';
      g.fillRect(x - 3, y - 25, 6, 3);
      // arms
      g.fillStyle = palette.body;
      g.fillRect(x - 11, y - 24, 3, 11);
      g.fillRect(x + 8, y - 24, 3, 11);
      g.fillStyle = palette.skin;
      g.fillRect(x - 11, y - 14, 3, 3);
      g.fillRect(x + 8, y - 14, 3, 3);
      // head
      g.fillStyle = palette.skin;
      g.fillRect(x - 7, y - 39, 14, 14);
      // hair (3 styles by index)
      g.fillStyle = palette.hair;
      const style = index % 3;
      g.fillRect(x - 8, y - 41, 16, 5);
      if (style === 0) { g.fillRect(x - 8, y - 37, 3, 7); g.fillRect(x + 5, y - 37, 3, 7); }
      else if (style === 1) { g.fillRect(x - 8, y - 37, 5, 4); }
      else { g.fillRect(x - 8, y - 37, 3, 9); g.fillRect(x + 5, y - 37, 3, 9); g.fillRect(x - 2, y - 43, 6, 3); }
      // eyes
      g.fillStyle = '#1b1712';
      if (status === 'error') {
        g.fillRect(x - 5, y - 34, 2, 2); g.fillRect(x + 3, y - 34, 2, 2);
        g.fillRect(x - 4, y - 33, 1, 1);
      } else if (!blink) {
        g.fillRect(x - 4, y - 33, 2, 2);
        g.fillRect(x + 2, y - 33, 2, 2);
      }
      // mouth (open when working)
      g.fillStyle = '#7a4632';
      if (status === 'blocked') g.fillRect(x - 2, y - 29, 4, 2);
      else if (status === 'working' && Math.floor(time / 300 + index) % 2 === 0) g.fillRect(x - 2, y - 29, 3, 2);
    }

    function drawBossMonitor(g) {
      g.fillStyle = '#1e1b16';
      g.fillRect(150, 122, 42, 32);
      g.fillStyle = '#20353c';
      g.fillRect(153, 125, 36, 24);
      g.fillStyle = '#9fd6c8';
      g.fillRect(156, 128, 16, 2);
      g.fillRect(156, 133, 26, 2);
      g.fillRect(156, 138, 12, 2);
    }

    function drawBossDesk(g) {
      g.fillStyle = '#1e1b16';
      g.fillRect(48, 160, 166, 50);
      g.fillStyle = '#d8a763';
      g.fillRect(52, 164, 158, 42);
      g.fillStyle = '#e8bd80';
      g.fillRect(52, 164, 158, 5);
      g.fillStyle = '#1e1b16';
      g.fillRect(60, 206, 10, 8);
      g.fillRect(192, 206, 10, 8);
      // phone + papers
      g.fillStyle = '#1e1b16';
      g.fillRect(64, 176, 18, 11);
      g.fillStyle = '#f1e8d4';
      g.fillRect(66, 178, 14, 7);
      g.fillStyle = '#efe8d6';
      g.fillRect(172, 176, 26, 16);
      g.fillStyle = '#c9b98f';
      g.fillRect(175, 180, 20, 1);
      g.fillRect(175, 184, 14, 1);
      // mug
      g.fillStyle = '#f1e8d4';
      g.fillRect(96, 174, 9, 10);
      g.fillStyle = '#7a5a3a';
      g.fillRect(98, 176, 5, 2);
    }

    // -------------------------------------------------------------- scene layout

    function drawRoomWalls(g) {
      // base floor: green checker tiles with dotted grid
      g.fillStyle = '#7fae9b';
      g.fillRect(6, 6, W - 12, H - 12);
      const T = 24;
      for (let y = 6, ry = 0; y < H - 6; y += T, ry += 1) {
        for (let x = 6, rx = 0; x < W - 6; x += T, rx += 1) {
          if ((rx + ry) % 2 === 0) {
            g.fillStyle = '#78a692';
            g.fillRect(x, y, T, T);
          }
          g.fillStyle = 'rgba(40,70,60,0.35)';
          g.fillRect(x + T / 2 - 1, y + T / 2 - 1, 2, 2);
        }
      }
      // dark outer frame
      g.strokeStyle = '#1b1712';
      g.lineWidth = 8;
      g.strokeRect(6, 6, W - 12, H - 12);
      // top wall with windows
      g.fillStyle = '#efe8d6';
      g.fillRect(10, 10, W - 20, 46);
      g.fillStyle = '#1b1712';
      g.fillRect(10, 54, W - 20, 4);
      g.fillRect(10, 10, W - 20, 4);
      [150, 300, 520, 740, 850].forEach((x) => drawWindow(g, x, 20, 54, 26));
      // wall clock
      g.fillStyle = '#1b1712';
      g.beginPath(); g.arc(72, 33, 11, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#f7f1e0';
      g.beginPath(); g.arc(72, 33, 8, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#1b1712';
      g.fillRect(71, 28, 2, 6);
      g.fillRect(72, 33, 5, 2);
    }

    function drawBossOffice(g) {
      // wood floor + planks
      g.fillStyle = '#c99c68';
      g.fillRect(6, 52, 254, 248);
      g.fillStyle = '#b38553';
      for (let y = 70; y < 300; y += 22) g.fillRect(6, y, 254, 1);
      for (let x = 40; x < 260; x += 44) g.fillRect(x, 52, 1, 248);
      // rug
      g.fillStyle = '#7a5a3a';
      g.fillRect(36, 142, 190, 74);
      g.fillStyle = '#95714a';
      g.fillRect(42, 148, 178, 62);
      // right wall with door gap (y 196..244)
      g.fillStyle = '#efe8d6';
      g.fillRect(252, 52, 10, 146);
      g.fillRect(252, 246, 10, 56);
      // bottom wall (open at corridor? solid)
      g.fillRect(6, 294, 256, 8);
      g.fillStyle = '#1b1712';
      g.fillRect(252, 52, 2, 146); g.fillRect(260, 52, 2, 146);
      g.fillRect(252, 246, 2, 56); g.fillRect(260, 246, 2, 56);
      g.fillRect(6, 294, 256, 2); g.fillRect(6, 300, 256, 2);
      // door frame hint
      g.fillStyle = '#8a6a45';
      g.fillRect(256, 196, 2, 48);
      // filing cabinet top-left
      g.fillStyle = '#1b1712';
      g.fillRect(12, 66, 34, 46);
      g.fillStyle = '#cfc4ab';
      g.fillRect(15, 69, 28, 40);
      g.fillStyle = '#1b1712';
      g.fillRect(19, 78, 20, 2);
      g.fillRect(19, 88, 20, 2);
      g.fillRect(19, 98, 20, 2);
      // plant
      drawPlant(g, 238, 250);
      // calendar on wall
      g.fillStyle = '#f7f1e0';
      g.fillRect(60, 56, 26, 28);
      g.fillStyle = '#c95b4a';
      g.fillRect(60, 56, 26, 7);
      g.fillStyle = '#1b1712';
      g.fillRect(63, 68, 4, 4); g.fillRect(71, 68, 4, 4); g.fillRect(79, 68, 4, 4);
      g.fillRect(63, 76, 4, 4); g.fillRect(71, 76, 4, 4);
    }

    function drawMeetingRoom(g) {
      // walls: left gap y 150..200, bottom gap x 430..486
      g.fillStyle = '#efe8d6';
      g.fillRect(292, 52, 8, 98);
      g.fillRect(292, 200, 8, 50);
      g.fillRect(300, 244, 130, 8);
      g.fillRect(486, 244, 158, 8);
      g.fillRect(644, 52, 8, 200);
      g.fillStyle = '#1b1712';
      g.lineWidth = 2;
      g.strokeRect(292, 52, 8, 98);
      g.strokeRect(292, 200, 8, 50);
      g.strokeRect(300, 244, 130, 8);
      g.strokeRect(486, 244, 158, 8);
      g.strokeRect(644, 52, 8, 200);
      // long table
      g.fillStyle = '#1b1712';
      g.fillRect(362, 106, 214, 74);
      g.fillStyle = '#b9814d';
      g.fillRect(366, 110, 206, 66);
      g.fillStyle = '#d39b62';
      g.fillRect(366, 110, 206, 6);
      // laptop / papers / plant on table
      g.fillStyle = '#1b1712';
      g.fillRect(486, 122, 30, 20);
      g.fillStyle = '#f1e8d4';
      g.fillRect(489, 125, 24, 14);
      g.fillStyle = '#efe8d6';
      g.fillRect(404, 128, 26, 16);
      g.fillStyle = '#c9b98f';
      g.fillRect(407, 132, 18, 1);
      drawPlant(g, 560, 168);
      // chairs top row
      [384, 446, 508].forEach((x) => drawChair(g, x, 82));
      // chairs bottom row
      [384, 446, 508].forEach((x) => drawChair(g, x, 196));
      // side chairs
      drawChair(g, 338, 136);
      drawChair(g, 592, 136);
      // plant in corner
      drawPlant(g, 630, 232);
    }

    function drawKitchen(g) {
      // tile floor
      for (let y = 336, ry = 0; y < 592; y += 24, ry += 1) {
        for (let x = 706, rx = 0; x < 952; x += 24, rx += 1) {
          g.fillStyle = (rx + ry) % 2 === 0 ? '#e8e0cc' : '#dcd3bc';
          g.fillRect(x, y, 24, 24);
          g.fillStyle = 'rgba(120,108,84,0.28)';
          g.fillRect(x + 11, y + 11, 2, 2);
        }
      }
      // walls: top and left with door gap (y 430..486)
      g.fillStyle = '#efe8d6';
      g.fillRect(696, 330, 258, 8);
      g.fillRect(696, 330, 8, 100);
      g.fillRect(696, 486, 8, 108);
      g.fillStyle = '#1b1712';
      g.strokeRect(696, 330, 258, 8);
      g.strokeRect(696, 330, 8, 100);
      g.strokeRect(696, 486, 8, 108);
      // counter along top
      g.fillStyle = '#1b1712';
      g.fillRect(736, 360, 124, 46);
      g.fillStyle = '#cfc4ab';
      g.fillRect(740, 364, 116, 38);
      g.fillStyle = '#a89b7f';
      g.fillRect(740, 364, 116, 5);
      // coffee machine
      g.fillStyle = '#1b1712';
      g.fillRect(752, 344, 34, 46);
      g.fillStyle = '#4a4f57';
      g.fillRect(756, 348, 26, 38);
      g.fillStyle = '#9fd6c8';
      g.fillRect(762, 352, 14, 5);
      g.fillStyle = '#caa23c';
      g.fillRect(762, 362, 4, 4);
      g.fillStyle = '#f7f1e0';
      g.fillRect(770, 376, 6, 8);
      // fridge
      g.fillStyle = '#1b1712';
      g.fillRect(896, 352, 48, 96);
      g.fillStyle = '#b9e4cd';
      g.fillRect(900, 356, 40, 88);
      g.fillStyle = '#1b1712';
      g.fillRect(900, 398, 40, 2);
      g.fillRect(934, 372, 3, 18);
      g.fillRect(934, 410, 3, 18);
      // shelf
      g.fillStyle = '#1b1712';
      g.fillRect(884, 462, 56, 42);
      g.fillStyle = '#e2d7bd';
      g.fillRect(888, 466, 48, 34);
      g.fillStyle = '#c95b4a'; g.fillRect(892, 470, 8, 10);
      g.fillStyle = '#c59a3a'; g.fillRect(903, 470, 8, 10);
      g.fillStyle = '#4d6fb8'; g.fillRect(914, 470, 8, 10);
      g.fillStyle = '#2f8f78'; g.fillRect(925, 470, 8, 10);
      g.fillStyle = '#1b1712';
      g.fillRect(888, 484, 48, 2);
      g.fillStyle = '#c95b4a'; g.fillRect(892, 488, 10, 8);
      g.fillStyle = '#c59a3a'; g.fillRect(906, 488, 10, 8);
      // water cooler
      g.fillStyle = '#1b1712';
      g.fillRect(712, 520, 22, 46);
      g.fillStyle = '#dfe6dd';
      g.fillRect(715, 523, 16, 40);
      g.fillStyle = '#8fb7d6';
      g.fillRect(718, 508, 10, 14);
      // cups on counter
      g.fillStyle = '#f7f1e0';
      g.fillRect(800, 370, 6, 7);
      g.fillRect(810, 370, 6, 7);
      g.fillRect(820, 370, 6, 7);
    }

    // ------------------------------------------------------------------ movement
    // Ported from Munder Difflin's office simulation (pathfinding.ts +
    // Character.ts + OfficeFloor.tsx):
    //   * a tile grid + 4-direction BFS for every walk (no wall clipping);
    //   * working / thinking / error agents stay at their station, blocked agents
    //     walk to a waiting spot, meeting tool calls gather at the meeting room;
    //   * idle (and done) agents run the "Idle 30/30 loop": roam for 30s (pause
    //     1–4s, pick a random nearby walkable tile, walk at 48px/s), then walk
    //     back to their own desk and rest for 30s, repeating;
    //   * occasionally an idle agent takes a coffee/café break (max 2 at once);
    //   * any real work state interrupts the idle loop immediately and sends the
    //     agent back to its task target.
    const TILE = 8; // walls are 8px thick, so a sampling grid must be <= 8px to avoid tunneling
    const MOVE_SPEED = 48; // px/s (same pixel speed as Munder: 48px/s at 16px tiles)
    const IDLE_LINGER_MS = 30000;
    const DESK_REST_MS = 30000;
    const WANDER_RADIUS_TILES = 12; // ~96px reach (Munder: 6 tiles × 16px)
    const MAX_CAFE = 2;
    const BOSS_SEAT = { x: 131, y: 170 };
    // Stand-up point just behind the boss desk; the final 24px into the seat
    // goes behind the desk (the sprite is drawn before the desk front).
    const BOSS_APPROACH = { x: 131, y: 146 };
    const MEETING_SPOTS = [{ x: 392, y: 232 }, { x: 446, y: 232 }, { x: 500, y: 232 }, { x: 560, y: 232 }];
    // Waiting spots along the open strip south of the main desk bank.
    const WAITING_SPOTS = [
      { x: 132, y: 568 }, { x: 258, y: 578 }, { x: 396, y: 572 }, { x: 528, y: 568 }, { x: 620, y: 572 },
    ];
    // Café / break-room spots in the kitchen (open floor below the counter).
    const CAFE_SPOTS = [{ x: 744, y: 444 }, { x: 792, y: 460 }, { x: 840, y: 444 }];
    const WALK_RECTS = (() => {
      const rects = [
        // outer shell / top wall
        { x: 0, y: 0, w: W, h: 60 }, { x: 0, y: 594, w: W, h: 6 },
        { x: 0, y: 0, w: 16, h: H }, { x: W - 16, y: 0, w: 16, h: H },
        // boss office walls (door gap y 198..246 on the right)
        { x: 252, y: 52, w: 10, h: 146 }, { x: 252, y: 246, w: 10, h: 56 }, { x: 6, y: 294, w: 256, h: 8 },
        // boss desk + filing cabinet
        { x: 40, y: 154, w: 182, h: 70 }, { x: 8, y: 62, w: 42, h: 54 },
        // meeting room walls (left gap y 150..200, bottom gap x 430..486)
        { x: 292, y: 52, w: 8, h: 98 }, { x: 292, y: 200, w: 8, h: 50 },
        { x: 292, y: 244, w: 138, h: 8 }, { x: 486, y: 244, w: 166, h: 8 },
        { x: 644, y: 52, w: 8, h: 200 },
        // kitchen walls (door gap y 430..486 on the left)
        { x: 696, y: 330, w: 258, h: 8 }, { x: 696, y: 330, w: 8, h: 100 }, { x: 696, y: 486, w: 8, h: 108 },
        // kitchen furniture: counter + coffee machine, fridge, shelf, water cooler
        { x: 732, y: 342, w: 132, h: 68 }, { x: 892, y: 348, w: 54, h: 104 },
        { x: 880, y: 458, w: 62, h: 50 }, { x: 708, y: 504, w: 30, h: 56 },
        // meeting table + chairs (table expanded for body clearance below it)
        { x: 350, y: 96, w: 240, h: 120 },
        { x: 384, y: 82, w: 16, h: 14 }, { x: 446, y: 82, w: 16, h: 14 }, { x: 508, y: 82, w: 16, h: 14 },
        { x: 384, y: 196, w: 16, h: 14 }, { x: 446, y: 196, w: 16, h: 14 }, { x: 508, y: 196, w: 16, h: 14 },
        { x: 338, y: 136, w: 16, h: 14 }, { x: 592, y: 136, w: 16, h: 14 },
        // plants
        { x: 634, y: 276, w: 28, h: 38 }, { x: 226, y: 228, w: 24, h: 36 },
        { x: 268, y: 552, w: 24, h: 36 }, { x: 648, y: 552, w: 24, h: 36 },
      ];
      // Characters are ~20px wide and ~40px tall above the feet anchor; reserve
      // side + below-desk clearance so bodies never walk through desk tops.
      STATIONS.forEach((st) => rects.push({ x: st.x - 11, y: st.y - 32, w: 126, h: 102 }));
      return rects;
    })();
    const WALK_COLS = Math.floor(W / TILE);
    const WALK_ROWS = Math.floor(H / TILE);
    const meetingTools = /^(team_send_message|team_interrupt|team_assign_task)$/;

    function isWalkable(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      if (x < TILE / 2 || x > W - TILE / 2 || y < TILE / 2 || y > H - TILE / 2) return false;
      for (const r of WALK_RECTS) {
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return false;
      }
      return true;
    }

    function tileKey(tx, ty) { return ty * WALK_COLS + tx; }

    function tileCenter(tx, ty) {
      return { x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 };
    }

    function nearestWalkableTile(tx, ty) {
      if (tx < 0 || ty < 0 || tx >= WALK_COLS || ty >= WALK_ROWS) return null;
      const center = tileCenter(tx, ty);
      if (isWalkable(center.x, center.y)) return { tx, ty };
      for (let radius = 1; radius <= 4; radius += 1) {
        for (let dy = -radius; dy <= radius; dy += 1) {
          for (let dx = -radius; dx <= radius; dx += 1) {
            const nx = tx + dx;
            const ny = ty + dy;
            if (nx < 0 || ny < 0 || nx >= WALK_COLS || ny >= WALK_ROWS) continue;
            const c = tileCenter(nx, ny);
            if (isWalkable(c.x, c.y)) return { tx: nx, ty: ny };
          }
        }
      }
      return null;
    }

    // 4-direction BFS on the walkability grid, returning tile centers plus the
    // exact final pixel target (same contract as Munder's findPath).
    function findPath(from, to) {
      if (!from || !to) return null;
      // The boss "seat" sits behind the desk (inside its collision rect). Route
      // to the stand-up point just behind the desk, then step into the seat.
      if (Math.abs(to.x - BOSS_SEAT.x) < 0.5 && Math.abs(to.y - BOSS_SEAT.y) < 0.5) {
        if (Math.hypot(to.x - from.x, to.y - from.y) <= 0.5) return [];
        const approach = findPath(from, BOSS_APPROACH);
        if (!approach) return null;
        return [...approach, { x: BOSS_SEAT.x, y: BOSS_SEAT.y }];
      }
      if (!isWalkable(to.x, to.y)) return null;
      const start = nearestWalkableTile(Math.floor(from.x / TILE), Math.floor(from.y / TILE));
      const goal = nearestWalkableTile(Math.floor(to.x / TILE), Math.floor(to.y / TILE));
      if (!start || !goal) return null;
      if (start.tx === goal.tx && start.ty === goal.ty) {
        const d = Math.hypot(to.x - from.x, to.y - from.y);
        return d > 0.5 ? [{ x: to.x, y: to.y }] : [];
      }
      const startKey = tileKey(start.tx, start.ty);
      const goalKey = tileKey(goal.tx, goal.ty);
      const parents = new Int32Array(WALK_COLS * WALK_ROWS).fill(-1);
      const seen = new Uint8Array(WALK_COLS * WALK_ROWS);
      const queue = [startKey];
      seen[startKey] = 1;
      let head = 0;
      const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
      let found = false;
      while (head < queue.length) {
        const current = queue[head++];
        const cx = current % WALK_COLS;
        const cy = Math.floor(current / WALK_COLS);
        for (const [dx, dy] of dirs) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= WALK_COLS || ny >= WALK_ROWS) continue;
          const nk = tileKey(nx, ny);
          if (seen[nk]) continue;
          const center = tileCenter(nx, ny);
          if (!isWalkable(center.x, center.y)) continue;
          seen[nk] = 1;
          parents[nk] = current;
          if (nk === goalKey) { found = true; break; }
          queue.push(nk);
        }
        if (found) break;
      }
      if (!seen[goalKey]) return null;
      const tiles = [];
      let cur = goalKey;
      while (cur !== startKey) {
        tiles.push(cur);
        cur = parents[cur];
        if (cur < 0) return null;
      }
      tiles.reverse();
      const path = tiles.map((key) => tileCenter(key % WALK_COLS, Math.floor(key / WALK_COLS)));
      path[path.length - 1] = { x: to.x, y: to.y };
      return path;
    }

    function seatTarget(i) {
      const st = STATIONS[(Number.isFinite(i) ? i : 0) % STATIONS.length];
      return { x: st.x + 52, y: st.y + 74 };
    }

    function isMeetingAgent(agent) {
      return !!(agent && agent.status === 'working' && agent.currentTool && meetingTools.test(agent.currentTool));
    }

    function fixedTargetFor(agent, subIndex, blockedIndex) {
      if (agent.kind === 'boss') return { x: BOSS_SEAT.x, y: BOSS_SEAT.y };
      if ((agent.status || 'idle') === 'blocked') {
        const s = WAITING_SPOTS[blockedIndex % WAITING_SPOTS.length];
        return { x: s.x, y: s.y };
      }
      if (isMeetingAgent(agent)) {
        const s = MEETING_SPOTS[Math.max(0, subIndex) % MEETING_SPOTS.length];
        return { x: s.x, y: s.y };
      }
      return seatTarget(subIndex);
    }

    function computeTargets(agents) {
      const targets = new Map();
      const subs = agents.filter((a) => a.kind !== 'boss');
      const indexById = new Map(subs.map((a, i) => [a.id, i]));
      const blockedById = new Map();
      let blockedCount = 0;
      agents.forEach((a) => {
        if (a.kind !== 'boss' && (a.status || 'idle') === 'blocked') blockedById.set(a.id, blockedCount++);
      });
      agents.forEach((a) => {
        const i = a.kind === 'boss' ? 0 : (indexById.get(a.id) ?? 0);
        targets.set(a.id, fixedTargetFor(a, i, blockedById.get(a.id) ?? 0));
      });
      return targets;
    }

    function waitDelay(rng, initial) {
      return initial ? 500 + Math.floor(rng() * 2000) : 1000 + Math.floor(rng() * 3000);
    }

    function chooseWanderTarget(pos, rng) {
      const curTx = Math.max(0, Math.min(WALK_COLS - 1, Math.floor(pos.x / TILE)));
      const curTy = Math.max(0, Math.min(WALK_ROWS - 1, Math.floor(pos.y / TILE)));
      for (let attempt = 0; attempt < 14; attempt += 1) {
        const dx = Math.floor(rng() * (WANDER_RADIUS_TILES * 2 + 1)) - WANDER_RADIUS_TILES;
        const dy = Math.floor(rng() * (WANDER_RADIUS_TILES * 2 + 1)) - WANDER_RADIUS_TILES;
        const tx = curTx + dx;
        const ty = curTy + dy;
        if ((dx === 0 && dy === 0) || tx < 0 || ty < 0 || tx >= WALK_COLS || ty >= WALK_ROWS) continue;
        const target = tileCenter(tx, ty);
        if (!isWalkable(target.x, target.y)) continue;
        const path = findPath(pos, target);
        if (path && path.length) return { target, path };
      }
      return null;
    }

    function pickCafeSpot(selfId, sims, rng) {
      const used = new Set();
      let active = 0;
      for (const [id, sim] of sims) {
        if (id === selfId || !sim || sim.cafeSpot == null) continue;
        active += 1;
        used.add(sim.cafeSpot);
      }
      if (active >= MAX_CAFE) return -1;
      const available = [];
      for (let i = 0; i < CAFE_SPOTS.length; i += 1) {
        if (!used.has(i) && isWalkable(CAFE_SPOTS[i].x, CAFE_SPOTS[i].y)) available.push(i);
      }
      if (!available.length) return -1;
      return available[Math.floor(rng() * available.length) % available.length];
    }

    // Consume the whole frame's movement budget across waypoints (no per-frame
    // speed loss on turns, matching Munder's advanceAlongPath).
    function followPath(pos, sim, dtMs) {
      if (!sim.path.length || sim.pathIndex >= sim.path.length) return { moved: false, arrived: false };
      let budget = (MOVE_SPEED * Math.max(0, dtMs)) / 1000;
      let moved = false;
      while (budget > 0 && sim.pathIndex < sim.path.length) {
        const waypoint = sim.path[sim.pathIndex];
        const dx = waypoint.x - pos.x;
        const dy = waypoint.y - pos.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= budget || dist < 0.001) {
          pos.x = waypoint.x;
          pos.y = waypoint.y;
          budget -= dist;
          sim.pathIndex += 1;
          moved = true;
        } else {
          pos.x += (dx / dist) * budget;
          pos.y += (dy / dist) * budget;
          budget = 0;
          moved = true;
        }
      }
      if (sim.pathIndex >= sim.path.length) {
        sim.path = [];
        sim.pathIndex = 0;
        return { moved, arrived: true };
      }
      return { moved, arrived: false };
    }

    function advancePositions(agents, anim) {
      const targets = computeTargets(agents);
      const moving = new Set();
      if (!anim.ai) anim.ai = new Map();
      const sims = anim.ai;
      const rng = typeof anim.rng === 'function' ? anim.rng : Math.random;
      const dtMs = Math.max(0, Number(anim.dt) || 0);
      const subs = agents.filter((a) => a.kind !== 'boss');
      const subIndex = new Map(subs.map((a, i) => [a.id, i]));
      const present = new Set(agents.map((a) => a.id));

      for (const agent of agents) {
        const id = agent.id;
        const isBoss = agent.kind === 'boss';
        const target = targets.get(id) || BOSS_SEAT;
        let pos = anim.pos.get(id);
        if (!pos) {
          pos = { x: target.x, y: target.y };
          anim.pos.set(id, pos);
        }
        let sim = sims.get(id);
        if (!sim) {
          sim = {
            idleActive: false, phase: null, lingerMs: 0, waitMs: 0, phaseTimer: 0,
            cafeDuration: 0, cafeSpot: null, cafeWant: false, cafeTaken: false,
            anchorKey: '', path: [], pathIndex: 0,
          };
          sims.set(id, sim);
        }

        const goFixed = () => {
          sim.idleActive = false;
          sim.phase = null;
          sim.lingerMs = 0;
          sim.cafeSpot = null;
          sim.cafeWant = false;
          sim.cafeTaken = false;
          const key = target.x + ',' + target.y;
          if (sim.anchorKey !== key) {
            sim.anchorKey = key;
            sim.path = findPath(pos, target) || [];
            sim.pathIndex = 0;
          }
          const res = followPath(pos, sim, dtMs);
          if (res.moved) moving.add(id);
        };

        const status = agent.status || 'idle';
        const idleLike = status === 'idle' || status === 'done';
        if (!idleLike) {
          goFixed();
          continue;
        }

        // Entering the idle loop (between tasks): start with the "linger" phase.
        if (!sim.idleActive) {
          sim.idleActive = true;
          sim.anchorKey = '';
          sim.phase = 'linger';
          sim.lingerMs = 0;
          sim.phaseTimer = 0;
          sim.waitMs = waitDelay(rng, true);
          sim.cafeSpot = null;
          sim.cafeWant = rng() < 0.35;
          sim.cafeTaken = false;
          sim.path = [];
          sim.pathIndex = 0;
        }

        const seat = isBoss ? { x: BOSS_SEAT.x, y: BOSS_SEAT.y } : seatTarget(subIndex.get(id) ?? 0);
        switch (sim.phase) {
          case 'linger': {
            sim.lingerMs += dtMs;
            if (sim.lingerMs >= IDLE_LINGER_MS) {
              // 30s of wandering is over: walk home and rest at the desk.
              sim.phase = 'toDesk';
              sim.path = findPath(pos, seat) || [];
              sim.pathIndex = 0;
              const res = followPath(pos, sim, dtMs);
              if (res.moved) moving.add(id);
              if (res.arrived || !sim.path.length) {
                sim.phase = 'resting';
                sim.phaseTimer = 0;
              }
              break;
            }
            if (sim.path.length) {
              const res = followPath(pos, sim, dtMs);
              if (res.moved) moving.add(id);
              if (res.arrived) sim.waitMs = waitDelay(rng, false);
              break;
            }
            sim.waitMs -= dtMs;
            if (sim.waitMs > 0) break;
            if (sim.cafeWant && !sim.cafeTaken) {
              sim.cafeTaken = true;
              const spotIndex = pickCafeSpot(id, sims, rng);
              if (spotIndex >= 0) {
                const path = findPath(pos, CAFE_SPOTS[spotIndex]);
                if (path) {
                  sim.cafeSpot = spotIndex;
                  sim.phase = 'toCafe';
                  sim.path = path;
                  sim.pathIndex = 0;
                  break;
                }
              }
              sim.waitMs = waitDelay(rng, false);
              break;
            }
            {
              const pick = chooseWanderTarget(pos, rng);
              if (pick) {
                sim.path = pick.path;
                sim.pathIndex = 0;
              } else {
                sim.waitMs = waitDelay(rng, false);
              }
            }
            break;
          }
          case 'toCafe': {
            if (!sim.path.length) {
              sim.phase = 'cafe';
              sim.phaseTimer = 0;
              sim.cafeDuration = 8000 + rng() * 6000;
              break;
            }
            const res = followPath(pos, sim, dtMs);
            if (res.moved) moving.add(id);
            if (res.arrived) {
              sim.phase = 'cafe';
              sim.phaseTimer = 0;
              sim.cafeDuration = 8000 + rng() * 6000;
            }
            break;
          }
          case 'cafe': {
            sim.phaseTimer += dtMs;
            if (sim.phaseTimer >= sim.cafeDuration) {
              sim.cafeSpot = null;
              sim.phase = 'linger';
              sim.path = [];
              sim.pathIndex = 0;
              sim.waitMs = waitDelay(rng, false);
            }
            break;
          }
          case 'toDesk': {
            if (!sim.path.length) {
              sim.phase = 'resting';
              sim.phaseTimer = 0;
              break;
            }
            const res = followPath(pos, sim, dtMs);
            if (res.moved) moving.add(id);
            if (res.arrived) {
              sim.phase = 'resting';
              sim.phaseTimer = 0;
            }
            break;
          }
          case 'resting': {
            sim.phaseTimer += dtMs;
            if (sim.phaseTimer >= DESK_REST_MS) {
              sim.phase = 'linger';
              sim.lingerMs = 0;
              sim.waitMs = waitDelay(rng, false);
              sim.cafeWant = rng() < 0.35;
              sim.cafeTaken = false;
              sim.path = [];
              sim.pathIndex = 0;
            }
            break;
          }
          default: {
            sim.phase = 'linger';
            sim.lingerMs = 0;
            sim.waitMs = waitDelay(rng, true);
            break;
          }
        }
      }

      for (const id of [...anim.pos.keys()]) if (!present.has(id)) anim.pos.delete(id);
      for (const id of [...sims.keys()]) if (!present.has(id)) sims.delete(id);
      return { targets, moving };
    }

    function bubbleText(agent, t) {
      const status = agent.status || 'idle';
      if (status === 'blocked') return t('waitingApproval');
      if (status === 'thinking') return t('thinkingBubble');
      if (status === 'error') return t('error');
      if (status === 'done') return t('doneBubble');
      if (agent.currentTool) return 'using ' + toolLabel(agent.currentTool);
      return '';
    }

    function statusBubble(agent, t) {
      return bubbleText(agent, t);
    }

    function drawOffice(canvas, view, anim, hitRef, t) {
      const g = canvas.getContext('2d');
      if (!g) return;
      const time = performance.now();
      let dt = anim.last ? Math.min(100, time - anim.last) : 16;
      anim.last = time;
      anim.dt = dt;
      g.imageSmoothingEnabled = false;
      g.clearRect(0, 0, W, H);
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';

      drawRoomWalls(g);
      drawBossOffice(g);
      drawMeetingRoom(g);
      drawKitchen(g);

      const agents = Array.isArray(view && view.agents) ? view.agents : [];
      const bosses = agents.filter((a) => a.kind === 'boss');
      const subs = agents.filter((a) => a.kind !== 'boss');

      // fixed row of 14 workstations (like Munder Difflin): every desk is always
      // drawn, occupied or not; only desks with a member get a live screen.
      STATIONS.forEach((st, i) => {
        drawDesk(g, st);
        const agent = subs[i];
        if (agent) drawScreen(g, st, agent, time);
      });
      // plants around the open area
      drawPlant(g, 648, 300);
      drawPlant(g, 280, 574);
      drawPlant(g, 660, 574);

      const { moving } = advancePositions(agents, anim);
      hitRef.current = [];

      // boss area: monitor behind, sprite, then desk front, then bubble/tag
      drawBossMonitor(g);
      bosses.forEach((boss, i) => {
        const p = anim.pos.get(boss.id) || { x: 131, y: 170 };
        drawPerson(g, p.x, p.y, boss, 90 + i, time, moving.has(boss.id));
        if (boss.celebrateAt && time - boss.celebrateAt < 4000) drawSparkles(g, p.x, p.y - 30, time, i);
      });
      drawBossDesk(g);
      bosses.forEach((boss, i) => {
        const p = anim.pos.get(boss.id) || { x: 131, y: 170 };
        const bubble = statusBubble(boss, t);
        if (bubble) drawBubble(g, p.x, p.y - 46, bubble, STATUS_COLOR[boss.status] || '#1e1b16');
        const tag = drawTag(g, p.x, p.y + 20, shortName(boss, 12), '#241c16', '#f6f0dd');
        hitRef.current.push({ x: p.x - 16, y: p.y - 46, w: 32, h: 88, id: boss.id });
      });

      // subagents (draw non-working first so working ones stand on top)
      const order = subs.slice().sort((a, b) => {
        const score = (x) => (x.status === 'working' || x.status === 'thinking' ? 1 : 0);
        return score(a) - score(b);
      });
      for (const agent of order) {
        const index = subs.indexOf(agent);
        const p = anim.pos.get(agent.id);
        if (!p) continue;
        drawPerson(g, p.x, p.y, agent, index + 1, time, moving.has(agent.id));
        if (agent.celebrateAt && time - agent.celebrateAt < 4000) drawSparkles(g, p.x, p.y - 30, time, index + 3);
        const bubble = statusBubble(agent, t);
        if (bubble) drawBubble(g, p.x, p.y - 46, bubble, STATUS_COLOR[agent.status] || '#1e1b16');
        drawTag(g, p.x, p.y + 4, shortName(agent), '#241c16', '#f6f0dd');
        hitRef.current.push({ x: p.x - 16, y: p.y - 46, w: 32, h: 64, id: agent.id });
      }

      // empty state hint
      if (!agents.length) {
        g.fillStyle = '#f6f0dd';
        g.font = 'bold 13px ui-monospace, Menlo, Consolas, monospace';
        g.textAlign = 'center';
        g.fillText(t('emptyHint'), 430, 440);
        g.textAlign = 'left';
      }
    }

    function drawAvatar(canvas, agent) {
      const g = canvas.getContext('2d');
      if (!g) return;
      g.clearRect(0, 0, 48, 56);
      if (!agent) return;
      g.imageSmoothingEnabled = false;
      g.save();
      g.translate(0, 12);
      drawPerson(g, 24, 44, agent, hashText(agent.name) % 3, 0, false);
      g.restore();
    }

    // ------------------------------------------------------------- react pieces

    function Avatar({ agent, size }) {
      const ref = useRef(null);
      const sig = agent ? [agent.id, agent.name, agent.nickname, agent.role, agent.status, agent.kind].join('|') : '';
      useEffect(() => {
        if (ref.current) drawAvatar(ref.current, agent);
      }, [sig]);
      const w = size || 44;
      return h('canvas', {
        ref, width: 48, height: 56,
        style: { width: w + 'px', height: Math.round(w * 56 / 48) + 'px', display: 'block', imageRendering: 'pixelated', flex: 'none' },
      });
    }

    function PixelOffice(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => ZH[key] || key;
      const openSession = props.openSession;
      const backToConversation = props.backToConversation;
      const [view, setView] = useState(null);
      const [error, setError] = useState(null);
      const [selectedId, setSelectedId] = useState(null);
      const [tab, setTab] = useState('activity');
      const [queueTarget, setQueueTarget] = useState('boss');
      const [queueDraft, setQueueDraft] = useState('');
      const [draft, setDraft] = useState('');
      const [notice, setNotice] = useState(null);
      const [busy, setBusy] = useState(false);
      const [addOpen, setAddOpen] = useState(false);
      const [addRole, setAddRole] = useState('');
      const [addName, setAddName] = useState('');
      const [addPrompt, setAddPrompt] = useState('');
      const [addError, setAddError] = useState(null);
      const [teamId, setTeamId] = useState(() => {
        try { return (typeof localStorage !== 'undefined' && localStorage.getItem('dsh-pixel-office:team')) || null; } catch { return null; }
      });
      const [currentSessionId, setCurrentSessionId] = useState(null);
      const canvasRef = useRef(null);
      const viewRef = useRef(null);
      const posRef = useRef({ pos: new Map(), last: 0, dt: 16 });
      const hitRef = useRef([]);
      const terminalRef = useRef(null);
      const ensuredRef = useRef(new Set());
      viewRef.current = view;
      const tRef = useRef(t);
      tRef.current = t;

      useEffect(() => {
        let alive = true;
        let timer = null;
        const tick = async () => {
          try {
            const res = await fetch('/pixel-office/state', { headers: { 'x-pixel-office': '1' }, cache: 'no-store' });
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

      useEffect(() => {
        let raf = 0;
        const loop = () => {
          const canvas = canvasRef.current;
          if (canvas) drawOffice(canvas, viewRef.current, posRef.current, hitRef, tRef.current);
          raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(raf);
      }, []);

      useEffect(() => {
        try {
          if (typeof localStorage !== 'undefined') {
            if (teamId) localStorage.setItem('dsh-pixel-office:team', teamId);
            else if (typeof localStorage.removeItem === 'function') localStorage.removeItem('dsh-pixel-office:team');
          }
        } catch {}
      }, [teamId]);

      useEffect(() => {
        if (typeof props.subscribeCurrentSession !== 'function') return undefined;
        return props.subscribeCurrentSession((id) => setCurrentSessionId(id || null));
      }, []);

      useEffect(() => {
        if (!currentSessionId) return;
        const teamList = (view && Array.isArray(view.teams)) ? view.teams : [];
        if (teamList.some((tm) => tm.id === currentSessionId)) setTeamId(currentSessionId);
      }, [currentSessionId, view]);

      const allAgents = (view && Array.isArray(view.agents)) ? view.agents : [];
      const rawTeams = (view && Array.isArray(view.teams)) ? view.teams : [];
      // Only show teams with members, or the current session's own team (even if still empty).
      const teams = rawTeams.filter((tm) => (tm.memberCount || 0) > 0 || tm.id === currentSessionId);
      const effectiveTeamId = (teamId && teams.some((tm) => tm.id === teamId)) ? teamId : (teams.length ? teams[0].id : null);
      const agents = effectiveTeamId ? allAgents.filter((a) => a.teamId === effectiveTeamId) : (teams.length ? [] : allAgents);
      const currentTeam = teams.find((tm) => tm.id === effectiveTeamId) || null;
      viewRef.current = view ? { ...view, agents } : view;

      // New session opened in the office panel: ask the Host to provision the default roster once.
      useEffect(() => {
        if (!currentSessionId) return;
        const list = (view && Array.isArray(view.teams)) ? view.teams : [];
        if (list.some((tm) => tm.id === currentSessionId)) return;
        if (ensuredRef.current.has(currentSessionId)) return;
        ensuredRef.current.add(currentSessionId);
        let alive = true;
        (async () => {
          try {
            const res = await fetch('/pixel-office/command', {
              method: 'POST',
              headers: { 'content-type': 'application/json', 'x-pixel-office': '1' },
              body: JSON.stringify({ action: 'ensureTeam', teamId: currentSessionId }),
            });
            if (!alive) return;
            if (!res.ok) {
              const data = await res.json().catch(() => null);
              if (data && (data.error === 'not-a-root' || data.error === 'subagents-unavailable')) return;
              ensuredRef.current.delete(currentSessionId);
            }
          } catch {
            ensuredRef.current.delete(currentSessionId);
          }
        })();
        return () => { alive = false; };
      }, [currentSessionId, view]);
      const bosses = agents.filter((a) => a.kind === 'boss');
      const subs = agents.filter((a) => a.kind !== 'boss');
      const boss = bosses[0] || null;
      const selected = selectedId ? agents.find((a) => a.id === selectedId) : null;
      const active = selected || boss || subs[0] || null;

      useEffect(() => {
        if (selectedId && view && !agents.some((a) => a.id === selectedId)) setSelectedId(null);
      }, [view, selectedId]);

      useEffect(() => {
        if (tab === 'terminal' && terminalRef.current) terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
      }, [tab, active && active.id, active && active.activity && active.activity.length]);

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

      const selectAgent = useCallback((agent) => {
        setSelectedId(agent.id);
        if (agent.kind !== 'boss') setQueueTarget(agent.id);
      }, []);

      const onCanvasClick = useCallback((event) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const sx = canvas.width / rect.width;
        const sy = canvas.height / rect.height;
        const cx = (event.clientX - rect.left) * sx;
        const cy = (event.clientY - rect.top) * sy;
        const hit = hitRef.current.slice().reverse().find((b) => cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h);
        if (hit) {
          const agent = (viewRef.current && viewRef.current.agents || []).find((a) => a.id === hit.id);
          if (agent) selectAgent(agent);
        }
      }, [selectAgent]);

      const sendToSelected = useCallback(async () => {
        const content = draft.trim();
        if (!active || !content || active.kind === 'boss') return;
        const ok = await runCommand({ action: 'send', to: active.id, content }, '已发送');
        if (ok) setDraft('');
      }, [active, draft, runCommand]);

      const sendQueue = useCallback(async () => {
        const content = queueDraft.trim();
        if (!content) return;
        const ok = await runCommand({ action: 'queue', to: queueTarget, content }, '已排队');
        if (ok) setQueueDraft('');
      }, [queueDraft, queueTarget, runCommand]);

      const openAdd = useCallback(() => {
        setAddOpen(true);
        setAddError(null);
      }, []);
      const submitAdd = useCallback(async () => {
        const role = addRole.trim();
        if (!role) { setAddError(t('roleLabel') + ' *'); return; }
        setBusy(true);
        setAddError(null);
        try {
          await postCommand({
            action: 'spawn', teamId: effectiveTeamId || undefined,
            role, nickname: addName.trim() || undefined, prompt: addPrompt.trim() || undefined,
          });
          setAddOpen(false);
          setAddRole('');
          setAddName('');
          setAddPrompt('');
          flash('已派出 ' + role, 'ok');
        } catch (err) {
          setAddError(String((err && err.message) || err));
        } finally {
          setBusy(false);
        }
      }, [addName, addPrompt, addRole, effectiveTeamId, flash, postCommand, t]);

      const counts = { working: 0, idle: 0, blocked: 0, error: 0 };
      agents.forEach((a) => {
        const s = a.status || 'idle';
        if (s === 'working' || s === 'thinking') counts.working += 1;
        else if (s === 'blocked') counts.blocked += 1;
        else if (s === 'error') counts.error += 1;
        else counts.idle += 1;
      });
      const totals = { tokensIn: 0, tokensOut: 0, toolCalls: 0 };
      agents.forEach((a) => {
        totals.tokensIn += a.tokensIn || 0;
        totals.tokensOut += a.tokensOut || 0;
        totals.toolCalls += a.toolCalls || 0;
      });
      const teamAgentIds = new Set(agents.map((a) => a.id));
      const inTeam = (id) => !effectiveTeamId || teamAgentIds.has(id);
      const taskList = ((view && Array.isArray(view.tasks)) ? view.tasks : []).filter((task) => inTeam(task.agentId));
      const queueList = ((view && Array.isArray(view.queue)) ? view.queue : []).filter((entry) => inTeam(entry.to));
      const pendingApprovals = ((view && Array.isArray(view.pendingApprovals)) ? view.pendingApprovals : []).filter((ap) => inTeam(ap.agentId));
      const agentById = new Map(agents.map((a) => [a.id, a]));
      const labelFor = (id, fallback) => {
        const found = id ? agentById.get(id) : null;
        return found ? displayName(found) : (fallback || id || '');
      };

      const statusText = (s) => t(s || 'idle');
      const statusPill = (s) => h('span', {
        className: 'po-pill',
        style: { color: STATUS_COLOR[s] || STATUS_COLOR.idle, background: STATUS_BG[s] || STATUS_BG.idle },
      }, t(s || 'idle'));

      // ---------- command center pieces ----------
      const activity = (active && Array.isArray(active.activity)) ? active.activity : [];
      const renderFeed = () => {
        if (tab === 'activity') {
          if (!activity.length) return h('div', { className: 'po-empty' }, t('emptyFeed'));
          return activity.slice().reverse().map((item, i) => h('div', { key: i, className: 'po-feed-row', 'data-kind': item.kind },
            h('span', { className: 'po-time' }, fmtTime(item.time)),
            h('span', { className: 'po-feed-text' }, item.text),
          ));
        }
        if (tab === 'terminal') {
          const lines = activity.map((item, i) => {
            const prefix = item.kind === 'tool' ? '$ ' : item.kind === 'assistant' ? '> ' : item.kind === 'user' ? '« ' : item.kind === 'error' ? '! ' : '• ';
            return h('div', { key: i, className: 'po-term-line', 'data-kind': item.kind }, prefix + item.text);
          });
          return h('div', { className: 'po-terminal', ref: terminalRef },
            h('div', { className: 'po-term-line po-term-muted' }, '# ' + (active ? displayName(active) + ' · ' + (active.role || '') : '')),
            lines.length ? lines : h('div', { className: 'po-term-line po-term-muted' }, t('emptyFeed')),
            active && active.lastSummary ? h('div', { className: 'po-term-line po-term-summary' }, '> ' + active.lastSummary) : null,
          );
        }
        if (tab === 'tasks') {
          const nodes = [];
          const runList = ((view && Array.isArray(view.runs)) ? view.runs : []).filter((run) => inTeam(run.teamId || run.bossId));
          const runStatus = (s) => s === 'completed' ? t('runCompleted')
            : s === 'failed' ? t('runFailed')
            : s === 'summarizing' ? t('runSummarizing') : t('runRunning');
          if (runList.length) {
            nodes.push(h('div', { key: 'runs-head', className: 'po-section' }, t('runsSection')));
            runList.slice().reverse().forEach((run, i) => nodes.push(h('div', { key: run.id || i, className: 'po-run' },
              h('div', { className: 'po-run-head' },
                h('span', { className: 'po-task-status', 'data-status': run.status === 'failed' ? 'error' : (run.status === 'completed' ? 'done' : 'running') }, runStatus(run.status)),
                h('span', { className: 'po-run-goal' }, run.goal || ''),
              ),
              run.summary
                ? h('div', { className: 'po-run-summary' }, run.summary)
                : h('div', { className: 'po-empty' }, run.status === 'summarizing' ? t('runSummarizing') : t('runRunning')),
            )));
          }
          if (!taskList.length) nodes.push(h('div', { key: 'empty-tasks', className: 'po-empty' }, t('emptyTasks')));
          else taskList.forEach((task) => nodes.push(h('div', { key: task.id, className: 'po-task' },
            h('div', { className: 'po-task-row' },
              h('span', { className: 'po-task-status', 'data-status': task.status }, task.status),
              h('span', { className: 'po-task-title' }, task.title),
              h('span', { className: 'po-task-meta' }, labelFor(task.agentId, task.agentName)),
            ),
            (task.dependsOn && task.dependsOn.length)
              ? h('div', { className: 'po-task-deps' }, '↳ ' + t('deps') + ': ' + task.dependsOn.map((dep) => {
                const depTask = taskList.find((item) => item.id === dep);
                return depTask ? depTask.id + ' ' + depTask.title.slice(0, 18) : dep;
              }).join(' · '))
              : null,
          )));
          nodes.push(h('div', { key: 'queue-head', className: 'po-section' }, t('queueSection')));
          if (!queueList.length) nodes.push(h('div', { key: 'empty-queue', className: 'po-empty' }, '—'));
          else queueList.slice().reverse().forEach((entry, i) => nodes.push(h('div', { key: entry.id || i, className: 'po-queue-item', 'data-status': entry.status },
            h('span', { className: 'po-task-status', 'data-status': entry.status === 'queued' ? 'running' : 'done' }, entry.status === 'queued' ? t('queueQueued') : t('queueDelivered')),
            h('span', { className: 'po-task-title' }, entry.content),
            h('span', { className: 'po-task-meta' }, labelFor(entry.to, entry.toName)),
          )));
          return nodes;
        }
        // memory
        const mem = active && Array.isArray(active.memory) ? active.memory : [];
        if (!mem.length) return h('div', { className: 'po-empty' }, t('noMemory'));
        return mem.map((m, i) => h('div', { key: i, className: 'po-mem-item' },
          h('div', null, m.content),
          h('div', { className: 'po-mem-time' }, fmtTime(m.updatedAt)),
        ));
      };

      const renderCard = (agent) => {
        const isActive = active && active.id === agent.id;
        const model = agent.model || agent.provider || t('defaultModel');
        const tool = agent.currentTool ? toolLabel(agent.currentTool) : (agent.currentTask || (agent.kind === 'boss' ? t('runsFloor') : t('idle')));
        const ctxRatio = (typeof agent.contextTokens === 'number' && typeof agent.contextWindow === 'number' && agent.contextWindow > 0)
          ? clamp(agent.contextTokens / agent.contextWindow, 0, 1) : 0;
        return h('div', {
          key: agent.id, className: 'po-card' + (isActive ? ' is-active' : ''),
          onClick: () => selectAgent(agent),
          title: model,
        },
          h('div', { className: 'po-card-avatar' }, h(Avatar, { agent, size: 40 })),
          h('div', { className: 'po-card-body' },
            h('div', { className: 'po-card-name-row' },
              h('span', { className: 'po-card-name' }, displayName(agent)),
              agent.kind === 'boss' ? h('span', { className: 'po-role-badge' }, 'BOSS') : null,
              h('span', { className: 'po-pill po-pill-sm', style: { color: STATUS_COLOR[agent.status] || STATUS_COLOR.idle, background: STATUS_BG[agent.status] || STATUS_BG.idle } }, statusText(agent.status)),
            ),
            agent.kind === 'boss' ? h('div', { className: 'po-card-line po-card-team' }, '⛺ ' + (currentTeam ? currentTeam.title : '')) : null,
            agent.kind !== 'boss' ? h('div', { className: 'po-card-line po-card-role-line' }, '◇ ' + (agent.role || '')) : null,
            h('div', { className: 'po-card-line' }, '◈ ' + model),
            h('div', { className: 'po-card-line po-card-tool' }, tool),
            ctxRatio > 0
              ? h('div', { className: 'po-card-ctx' },
                  h('div', { className: 'po-ctx-bar' }, h('div', { className: 'po-ctx-fill', style: { width: Math.max(2, Math.round(ctxRatio * 100)) + '%' } })),
                  h('span', null, t('ctxLabel') + ' ' + fmtTokens(agent.contextTokens) + '/' + fmtTokens(agent.contextWindow)),
                )
              : null,
          ),
          h('div', { className: 'po-card-time' }, elapsed(agent.updatedAt || agent.createdAt)),
        );
      };

      const activeDetail = active ? h('div', { className: 'po-detail' },
        h('div', { className: 'po-detail-row' },
          h('span', { className: 'po-detail-name' }, displayName(active)),
          h('span', { className: 'po-detail-role' }, active.role || ''),
          statusPill(active.status),
          active.currentTool ? h('span', { className: 'po-tool-chip' }, '⚙ ' + toolLabel(active.currentTool)) : null,
        ),
        active.lastError ? h('div', { className: 'po-error' }, active.lastError) : null,
        active.kind !== 'boss' ? h('div', { className: 'po-detail-actions' },
          h('button', { type: 'button', className: 'po-btn', onClick: () => { if (openSession) openSession(active.id); } }, t('openSession')),
          (active.status === 'working' || active.status === 'blocked' || active.status === 'thinking')
            ? h('button', { type: 'button', className: 'po-btn po-btn-warn', disabled: busy, onClick: () => runCommand({ action: 'interrupt', agentId: active.id }, '已请求中断') }, t('interrupt'))
            : null,
          h('button', {
            type: 'button', className: 'po-btn po-btn-warn', disabled: busy, title: t('removeHint'),
            onClick: () => runCommand({ action: 'remove', teamId: effectiveTeamId, agentId: active.id }, '已移除 ' + displayName(active)),
          }, t('removeMember')),
          h('input', {
            className: 'po-input po-detail-input', value: draft, placeholder: t('sendPlaceholder'),
            onChange: (e) => setDraft(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter') sendToSelected(); },
          }),
          h('button', { type: 'button', className: 'po-btn po-btn-primary', disabled: busy || !draft.trim(), onClick: sendToSelected }, t('send')),
        ) : null,
      ) : null;

      const modal = addOpen ? h('div', { className: 'po-modal-mask', onClick: (e) => { if (e.target === e.currentTarget) setAddOpen(false); } },
        h('div', { className: 'po-modal' },
          h('div', { className: 'po-modal-title' }, t('addTitle')),
          addError ? h('div', { className: 'po-error' }, addError) : null,
          h('label', { className: 'po-field' }, h('span', null, t('roleLabel')),
            h('input', { className: 'po-input', value: addRole, placeholder: t('rolePlaceholder'), onChange: (e) => setAddRole(e.target.value), autoFocus: true })),
          h('label', { className: 'po-field' }, h('span', null, t('nameLabel')),
            h('input', { className: 'po-input', value: addName, placeholder: t('namePlaceholder'), onChange: (e) => setAddName(e.target.value) })),
          h('label', { className: 'po-field' }, h('span', null, t('promptLabel')),
            h('textarea', { className: 'po-textarea', rows: 3, value: addPrompt, placeholder: t('promptPlaceholder'), onChange: (e) => setAddPrompt(e.target.value) })),
          h('div', { className: 'po-modal-actions' },
            h('button', { type: 'button', className: 'po-btn', disabled: busy, onClick: () => setAddOpen(false) }, t('cancel')),
            h('button', { type: 'button', className: 'po-btn po-btn-primary', disabled: busy || !addRole.trim(), onClick: submitAdd }, busy ? t('adding') : t('confirmAdd')),
          ),
        )) : null;

      const approvalBox = pendingApprovals.length ? h('div', { className: 'po-approvals' },
        pendingApprovals.map((ap) => h('div', { key: ap.id, className: 'po-approval' },
          h('div', { className: 'po-approval-head' }, '⚠ ' + t('approvals') + ' · ' + labelFor(ap.agentId, ap.agentName) + ' · ' + ap.toolName),
          ap.reason ? h('div', { className: 'po-approval-reason' }, ap.reason) : null,
          h('div', { className: 'po-approval-actions' },
            h('button', { type: 'button', className: 'po-btn po-btn-go', disabled: busy, onClick: () => runCommand({ action: 'approval', id: ap.id, decision: 'allowed-once' }, '已允许一次') }, t('allowOnce')),
            h('button', { type: 'button', className: 'po-btn po-btn-warn', disabled: busy, onClick: () => runCommand({ action: 'approval', id: ap.id, decision: 'rejected' }, '已拒绝') }, t('reject')),
            h('button', { type: 'button', className: 'po-btn', disabled: busy, onClick: () => runCommand({ action: 'approval', id: ap.id, decision: 'native' }, '已交给 DSH 原生审批') }, t('nativeApproval')),
          ),
        )),
      ) : null;
      const statbar = h('div', { className: 'po-stats' },
        h('span', null, '↑ ' + fmtTokens(totals.tokensIn)),
        h('span', null, '↓ ' + fmtTokens(totals.tokensOut)),
        h('span', null, t('statTools') + ' ' + totals.toolCalls),
        h('span', null, t('statTasks') + ' ' + taskList.length),
        h('span', null, t('statQueued') + ' ' + queueList.filter((e) => e.status === 'queued').length),
      );

      return h('div', {
        className: 'po-panel-root',
        'data-dsh-plugin': 'dsh-pixel-office',
      },
        h('style', null, CSS),
        h('div', { className: 'po-panel-header' },
          h('button', {
            type: 'button', className: 'po-back-btn',
            onClick: () => { if (typeof backToConversation === 'function') backToConversation(); },
          }, '‹ ' + t('back')),
          h('div', { className: 'po-brand' },
            h('span', { className: 'po-brand-mark', 'aria-hidden': true }, '▦'),
            h('span', { className: 'po-panel-title' }, t('title')),
            h('span', { className: 'po-sub' }, t('sub')),
            h('span', { className: 'po-counts' },
              h('span', { style: { color: '#2f9e6f' } }, '● ' + counts.working),
              h('span', { style: { color: '#9a8f6a' } }, '● ' + counts.idle),
              h('span', { style: { color: '#c98a1c' } }, '● ' + counts.blocked),
              counts.error ? h('span', { style: { color: '#d9534f' } }, '● ' + counts.error) : null,
            ),
          ),
          h('div', { className: 'po-header-right' },
            teams.length > 1
              ? h('select', {
                  className: 'po-team-select', value: effectiveTeamId || '',
                  onChange: (e) => setTeamId(e.target.value), title: t('team'),
                }, teams.map((tm) => h('option', { key: tm.id, value: tm.id }, (tm.workspace ? tm.workspace + ' · ' : '') + (tm.title || tm.bossName) + ' · ' + tm.memberCount + ' ' + t('members'))))
              : (teams.length === 1 ? h('span', { className: 'po-team-label', title: t('team') }, '⛺ ' + (teams[0].title || teams[0].bossName)) : null),
            h('span', { className: 'po-header-stat' }, '↑ ' + fmtTokens(totals.tokensIn) + '  ↓ ' + fmtTokens(totals.tokensOut)),
            h('span', { className: 'po-header-stat' }, t('statTools') + ' ' + totals.toolCalls + ' · ' + t('statTasks') + ' ' + taskList.length),
          ),
        ),
        error ? h('div', { className: 'po-banner po-banner-error' }, t('offline') + ' · ' + error) : null,
        notice ? h('div', { className: 'po-banner ' + (notice.tone === 'error' ? 'po-banner-error' : 'po-banner-ok') }, notice.message) : null,
        h('div', { className: 'po-main' },
          h('div', { className: 'po-left' },
            h('div', { className: 'po-scene' },
              h('canvas', {
                ref: canvasRef, width: W, height: H, className: 'po-canvas',
                onClick: onCanvasClick, 'aria-label': t('title'),
              }),
              h('div', { className: 'po-memory-badge' }, view && view.memory && view.memory.available ? t('memoryOn') : t('memoryOff')),
            ),
            h('div', { className: 'po-cards' },
              agents.map(renderCard),
              h('div', { className: 'po-add-card', onClick: openAdd, role: 'button', tabIndex: 0 },
                h('span', { className: 'po-add-plus' }, '＋'),
                h('span', null, t('addAgent')),
              ),
              !agents.length ? h('div', { className: 'po-cards-empty' }, t('noBoss')) : null,
              (agents.length > 0 && !subs.length) ? h('div', { className: 'po-cards-empty' }, t('noMembersHint')) : null,
            ),
          ),
          h('div', { className: 'po-cc' },
            h('div', { className: 'po-cc-head' },
              h('div', { className: 'po-cc-avatar' }, h(Avatar, { agent: boss || active, size: 34 })),
              h('div', { className: 'po-cc-titles' },
                h('div', { className: 'po-cc-title' }, t('commandCenter')),
                h('div', { className: 'po-cc-sub' },
                  active ? h('span', null, (active.kind === 'boss' && currentTeam ? displayName(active) + ' · ' + currentTeam.title : displayName(active)) + ' · ' + statusText(active.status) + (active.currentTool ? ' · ' + toolLabel(active.currentTool) : '')) : h('span', null, t('runsFloor')),
                ),
              ),
            ),
            approvalBox,
            statbar,
            h('div', { className: 'po-tabs' },
              TABS.map((key) => h('button', {
                key, type: 'button', className: 'po-tab' + (tab === key ? ' is-active' : ''),
                onClick: () => setTab(key),
              }, t(TAB_LABEL[key]))),
            ),
            h('div', { className: 'po-panel' }, renderFeed()),
            activeDetail,
            h('div', { className: 'po-queue' },
              h('div', { className: 'po-queue-head' },
                h('span', { className: 'po-queue-label' }, t('queueLabel')),
                h('select', {
                  className: 'po-select', value: queueTarget,
                  onChange: (e) => setQueueTarget(e.target.value),
                },
                  h('option', { value: 'boss' }, t('boss')),
                  subs.map((a) => h('option', { key: a.id, value: a.id }, a.name + ' · ' + (a.role || ''))),
                ),
              ),
              h('div', { className: 'po-queue-row' },
                h('textarea', {
                  className: 'po-textarea po-queue-textarea', rows: 2, value: queueDraft,
                  placeholder: t('queuePlaceholder'),
                  onChange: (e) => setQueueDraft(e.target.value),
                  onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendQueue(); } },
                }),
                h('button', {
                  type: 'button', className: 'po-btn po-btn-primary po-queue-send',
                  disabled: busy || !queueDraft.trim(),
                  onClick: sendQueue,
                }, t('queueSend')),
              ),
            ),
          ),
        ),
        modal,
      );
    }

    const CSS = `
.po-panel-root {
  width: 100%; height: 100%; min-height: 0; display: flex; flex-direction: column;
  background: #f6f1e0; color: #241f19;
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; font-size: 12px;
  overflow: hidden; user-select: none; box-sizing: border-box;
}
.po-panel-header {
  flex: none; display: flex; align-items: center; gap: 10px; padding: 8px 12px;
  background: #f6f1e0; border-bottom: 2px solid #1b1712;
}
.po-back-btn {
  font: inherit; font-size: 12px; font-weight: 700; color: #241f19; background: #fffaf0;
  border: 1.5px solid #8a7442; border-radius: 6px; padding: 5px 10px; cursor: pointer; white-space: nowrap;
}
.po-back-btn:hover { background: #f3e6c4; border-color: #1b1712; }
.po-panel-title { font-weight: 800; letter-spacing: .5px; color: #1b1712; font-size: 15px; }
.po-header-right { margin-left: auto; display: flex; gap: 10px; font-size: 10.5px; color: #6b5f47; white-space: nowrap; }
.po-header-stat { white-space: nowrap; }
.po-team-select {
  font: inherit; font-size: 10.5px; color: #241f19; background: #fffaf0;
  border: 1.5px solid #8a7442; border-radius: 5px; padding: 2px 6px; max-width: 280px;
}
.po-team-label { color: #6b5f47; font-size: 10.5px; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.po-card-team { color: #8a5a12; }
.po-card-role-line { color: #8a5a12; }
.po-brand { display: flex; align-items: center; gap: 8px; min-width: 0; }
.po-brand-mark { color: #d9a33a; font-size: 15px; line-height: 1; }
.po-sub { font-size: 10px; letter-spacing: 2px; color: #8a7442; }
.po-counts { display: flex; gap: 6px; margin-left: 8px; font-size: 10px; }
.po-window-actions { display: flex; gap: 4px; }
.po-icon-btn {
  border: 1px solid #6b5a3a; background: #2a2318; color: #f6f1e0;
  border-radius: 4px; width: 22px; height: 20px; line-height: 1; font: inherit; cursor: pointer; padding: 0;
}
.po-icon-btn:hover { background: #3a3122; }
.po-banner { flex: none; padding: 4px 10px; font-size: 11px; }
.po-banner-error { background: #5a1f24; color: #ffd7da; }
.po-banner-ok { background: #1e4a3a; color: #c8f3dd; }
.po-main { flex: 1; min-height: 0; display: flex; gap: 0; }
.po-left { flex: 1; min-width: 0; display: flex; flex-direction: column; background: #d9cfb8; }
.po-scene { position: relative; flex: 1; min-height: 0; background: #1b1712; padding: 0; display: flex; align-items: center; justify-content: center; overflow: hidden; }
.po-canvas { display: block; width: auto; height: auto; max-width: 100%; max-height: 100%; aspect-ratio: 960 / 600; object-fit: contain; cursor: pointer; image-rendering: pixelated; background: #1b1712; flex: none; }
.po-memory-badge {
  position: absolute; left: 10px; bottom: 10px; background: #f7f1e0; color: #241f19;
  border: 1.5px solid #1b1712; border-radius: 4px; padding: 3px 8px; font-size: 10px; pointer-events: none;
}
.po-cards { flex: none; display: flex; gap: 8px; padding: 8px; overflow-x: auto; background: #e9e1c9; border-top: 2px solid #b7a67e; align-items: stretch; }
.po-card {
  flex: none; width: 196px; display: flex; gap: 6px; padding: 6px; cursor: pointer;
  background: #f6f1e0; border: 1.5px solid #b7a67e; border-radius: 6px; position: relative;
}
.po-card:hover { border-color: #8a7442; }
.po-card.is-active { border-color: #1b1712; box-shadow: 0 0 0 1.5px #1b1712 inset; background: #fffaf0; }
.po-card-avatar { flex: none; width: 42px; height: 48px; background: #efe6cf; border: 1px solid #c9b98f; border-radius: 4px; display: flex; align-items: center; justify-content: center; overflow: hidden; }
.po-card-body { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
.po-card-name-row { display: flex; align-items: center; gap: 4px; min-width: 0; }
.po-card-name { font-weight: 800; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 84px; }
.po-role-badge { background: #c99a2e; color: #1b1712; font-size: 8px; font-weight: 800; padding: 1px 4px; border-radius: 2px; letter-spacing: .5px; }
.po-pill { display: inline-block; font-size: 9px; font-weight: 700; padding: 0 5px; border-radius: 3px; line-height: 15px; white-space: nowrap; }
.po-pill-sm { font-size: 8px; line-height: 13px; padding: 0 4px; margin-left: auto; }
.po-card-line { font-size: 10px; color: #6b5f47; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.po-card-tool { color: #3a3323; }
.po-card-ctx { display: flex; flex-direction: column; gap: 2px; margin-top: 1px; }
.po-ctx-bar { height: 4px; background: #e4d9bd; border-radius: 2px; overflow: hidden; }
.po-ctx-fill { height: 100%; background: #3fa78a; }
.po-card-ctx span { font-size: 8px; color: #8a7c5e; }
.po-card-time { position: absolute; right: 6px; bottom: 4px; font-size: 8px; color: #9a8c6c; }
.po-add-card {
  flex: none; min-width: 92px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
  border: 1.5px dashed #8a7442; border-radius: 6px; color: #4a3f2a; cursor: pointer; padding: 8px; background: transparent; font-size: 11px;
}
.po-add-card:hover { background: #f6f1e0; border-style: solid; }
.po-add-plus { font-size: 20px; line-height: 1; color: #6b5a3a; }
.po-cards-empty { align-self: center; font-size: 10px; color: #8a7c5e; padding: 0 8px; line-height: 1.45; min-width: 140px; max-width: 300px; white-space: normal; }
.po-cc { flex: none; width: 330px; display: flex; flex-direction: column; min-height: 0; background: #f6f1e0; border-left: 2px solid #1b1712; }
.po-cc-head { flex: none; display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-bottom: 2px solid #1b1712; background: #efe7d2; }
.po-cc-avatar { width: 38px; height: 42px; background: #f6f1e0; border: 1.5px solid #1b1712; border-radius: 4px; display: flex; align-items: center; justify-content: center; overflow: hidden; }
.po-cc-titles { min-width: 0; }
.po-cc-title { font-weight: 800; font-size: 13px; letter-spacing: 1px; }
.po-cc-sub { font-size: 10px; color: #6b5f47; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.po-tabs { flex: none; display: flex; border-bottom: 1.5px solid #b7a67e; background: #efe7d2; }
.po-tab {
  flex: 1; font: inherit; font-size: 11px; font-weight: 700; padding: 6px 0; background: #efe7d2; color: #6b5f47;
  border: none; border-right: 1px solid #d6c9a8; cursor: pointer;
}
.po-tab:last-child { border-right: none; }
.po-tab.is-active { background: #f6f1e0; color: #1b1712; box-shadow: inset 0 -2px 0 #c99a2e; }
.po-tab:hover { background: #f9f3e2; }
.po-panel { flex: 1; min-height: 90px; overflow-y: auto; padding: 8px 10px; font-size: 11px; line-height: 1.5; background: #fffaf0; }
.po-empty { color: #9a8c6c; font-size: 11px; padding: 6px 0; }
.po-feed-row { display: flex; gap: 6px; padding: 1px 0; }
.po-time { color: #a2936f; font-size: 9px; flex: none; padding-top: 1px; }
.po-feed-text { word-break: break-word; }
.po-feed-row[data-kind="tool"] .po-feed-text { color: #216e52; }
.po-feed-row[data-kind="assistant"] .po-feed-text { color: #241f19; }
.po-feed-row[data-kind="user"] .po-feed-text { color: #8a5a12; }
.po-feed-row[data-kind="system"] .po-feed-text { color: #7a6f55; }
.po-feed-row[data-kind="error"] .po-feed-text { color: #b3392f; }
.po-terminal { font-size: 10.5px; line-height: 1.55; color: #2b2418; max-height: 100%; overflow-y: auto; }
.po-term-line { white-space: pre-wrap; word-break: break-word; }
.po-term-line[data-kind="tool"] { color: #216e52; }
.po-term-line[data-kind="assistant"] { color: #241f19; }
.po-term-line[data-kind="user"] { color: #8a5a12; }
.po-term-line[data-kind="error"] { color: #b3392f; }
.po-term-line[data-kind="system"] { color: #7a6f55; }
.po-term-muted { color: #9a8c6c; }
.po-term-summary { margin-top: 6px; padding-top: 4px; border-top: 1px dashed #d6c9a8; color: #4a3f2a; }
.po-task { padding: 3px 0; border-bottom: 1px dashed #e4d9bd; }
.po-task-row { display: flex; align-items: baseline; gap: 6px; }
.po-task-deps { font-size: 9px; color: #8a7c5e; padding-left: 4px; margin-top: 2px; word-break: break-word; }
.po-queue-item { display: flex; align-items: baseline; gap: 6px; padding: 3px 0; border-bottom: 1px dashed #e4d9bd; }
.po-queue-item[data-status="queued"] .po-task-title { color: #6b5f47; }
.po-section { margin-top: 8px; padding-top: 4px; border-top: 1.5px solid #d6c9a8; color: #6b5f47; font-size: 9.5px; font-weight: 800; letter-spacing: 1px; }
.po-stats { flex: none; display: flex; flex-wrap: wrap; gap: 8px; padding: 4px 10px; background: #fffaf0; border-bottom: 1.5px solid #d6c9a8; font-size: 9.5px; color: #6b5f47; }
.po-approvals { flex: none; display: flex; flex-direction: column; gap: 5px; padding: 6px 8px; background: #fbe9c4; border-bottom: 1.5px solid #c98a1c; }
.po-approval { background: #fffaf0; border: 1.5px solid #c98a1c; border-radius: 5px; padding: 5px 7px; display: flex; flex-direction: column; gap: 4px; }
.po-approval-head { font-weight: 800; font-size: 11px; color: #7a4d0c; }
.po-approval-reason { font-size: 10px; color: #4a3f2a; word-break: break-word; }
.po-approval-actions { display: flex; gap: 4px; flex-wrap: wrap; }
.po-btn-go { background: #d9f0e4; border-color: #1f6b4f; color: #14503b; }
.po-btn-go:hover:not(:disabled) { background: #c3e8d6; border-color: #14503b; }
.po-task-status { flex: none; font-size: 8px; font-weight: 800; padding: 1px 4px; border-radius: 2px; background: #efe7d2; color: #6b5f47; text-transform: uppercase; }
.po-task-status[data-status="running"] { background: #d9f0e4; color: #1f6b4f; }
.po-run { display: flex; flex-direction: column; gap: 4px; padding: 6px 7px; border: 1px solid #d6c9a8; border-radius: 4px; background: #fffaf0; }
.po-run-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
.po-run-goal { font-size: 11px; font-weight: 700; color: #241f19; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.po-run-summary { font-size: 10.5px; line-height: 1.45; color: #3a3323; white-space: pre-wrap; word-break: break-word; max-height: 180px; overflow: auto; }
.po-task-title { flex: 1; word-break: break-word; }
.po-task-meta { flex: none; font-size: 9px; color: #9a8c6c; }
.po-mem-item { padding: 4px 0; border-bottom: 1px dashed #e4d9bd; word-break: break-word; }
.po-mem-time { font-size: 9px; color: #9a8c6c; }
.po-detail { flex: none; border-top: 1.5px solid #b7a67e; padding: 6px 10px; background: #efe7d2; display: flex; flex-direction: column; gap: 5px; }
.po-detail-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.po-detail-name { font-weight: 800; font-size: 12px; }
.po-detail-role { color: #6b5f47; font-size: 10px; }
.po-tool-chip { font-size: 9px; font-weight: 700; background: #d9f0e4; color: #1f6b4f; border-radius: 3px; padding: 1px 5px; }
.po-detail-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.po-error { font-size: 10px; color: #8f2d26; background: #f8d9d6; border-radius: 3px; padding: 2px 6px; word-break: break-word; }
.po-btn {
  font: inherit; font-size: 10.5px; font-weight: 700; color: #241f19; background: #f6f1e0;
  border: 1.5px solid #8a7442; border-radius: 4px; padding: 3px 8px; cursor: pointer; white-space: nowrap;
}
.po-btn:hover:not(:disabled) { background: #fffaf0; border-color: #1b1712; }
.po-btn:disabled { opacity: .45; cursor: default; }
.po-btn-primary { background: #c99a2e; border-color: #1b1712; color: #1b1712; }
.po-btn-primary:hover:not(:disabled) { background: #d9a93a; }
.po-btn-warn { background: #f1d9d6; border-color: #b0564e; color: #7a2a24; }
.po-input, .po-textarea, .po-select {
  font: inherit; font-size: 10.5px; color: #241f19; background: #fffaf0;
  border: 1.5px solid #c9b98f; border-radius: 4px; padding: 3px 6px; min-width: 0;
}
.po-input:focus, .po-textarea:focus, .po-select:focus { outline: 1.5px solid #c99a2e; border-color: #1b1712; }
.po-select { max-width: 150px; }
.po-detail-input { flex: 1; min-width: 90px; }
.po-queue { flex: none; border-top: 2px solid #1b1712; padding: 6px 10px 8px; background: #efe7d2; display: flex; flex-direction: column; gap: 5px; }
.po-queue-head { display: flex; align-items: center; gap: 6px; }
.po-queue-label { font-weight: 800; font-size: 11px; letter-spacing: 1px; }
.po-queue-row { display: flex; gap: 5px; align-items: stretch; }
.po-queue-textarea { flex: 1; resize: none; min-height: 38px; font-size: 10.5px; }
.po-queue-send { align-self: flex-end; padding: 5px 10px; }
.po-footer-old { display: none; }
.po-resize {
  position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: nwse-resize;
  background: linear-gradient(135deg, transparent 50%, #8a7442 50%, #8a7442 62%, transparent 62%, transparent 76%, #8a7442 76%);
}
.po-field { display: flex; flex-direction: column; gap: 3px; font-size: 11px; font-weight: 700; color: #4a3f2a; }
.po-field .po-input, .po-field .po-textarea { font-weight: 400; }
.po-textarea { resize: vertical; width: 100%; box-sizing: border-box; }
.po-modal-mask { position: absolute; inset: 0; background: rgba(20,16,10,.45); display: flex; align-items: center; justify-content: center; z-index: 5; }
.po-modal { width: 340px; max-width: 90%; background: #f6f1e0; border: 2px solid #1b1712; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 8px; box-shadow: 0 10px 30px rgba(0,0,0,.4); }
.po-modal-title { font-weight: 800; font-size: 13px; letter-spacing: .5px; }
.po-modal-actions { display: flex; justify-content: flex-end; gap: 6px; margin-top: 2px; }
@media (max-width: 980px) {
  .po-main { flex-direction: column; overflow: auto; }
  .po-left { min-height: 420px; }
  .po-scene { min-height: 320px; }
  .po-cc { width: 100%; border-left: none; border-top: 2px solid #1b1712; }
  .po-header-right { display: none; }
}
@media (max-width: 900px) {
  .po-cc { width: 280px; }
  .po-card { width: 172px; }
}
`;

    function OfficePanelIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 16;
      const active = !!(props && props.active);
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: active ? 2 : 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, style: { display: 'block' },
      },
        h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2, fill: active ? 'currentColor' : 'none', fillOpacity: active ? 0.16 : 0 }),
        h('path', { d: 'M3 9h18' }),
        h('path', { d: 'M9 20V9' }),
        h('rect', { x: 5.2, y: 11.5, width: 1.8, height: 1.8, fill: 'currentColor', stroke: 'none' }),
        h('rect', { x: 12, y: 11.5, width: 6, height: 1.8, fill: 'currentColor', stroke: 'none' }),
        h('rect', { x: 12, y: 15, width: 4, height: 1.8, fill: 'currentColor', stroke: 'none' }),
      );
    }

    const __test = {
      movement: {
        TILE, MOVE_SPEED, IDLE_LINGER_MS, DESK_REST_MS, WANDER_RADIUS_TILES, MAX_CAFE,
        STATIONS, CAFE_SPOTS, MEETING_SPOTS, WAITING_SPOTS, BOSS_SEAT, WALK_RECTS,
        isWalkable, findPath, advancePositions,
      },
    };

    return {
      __test,
      inject: ['slots', 'locale', 'uiWorkspace', 'layout', 'uiSession'],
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
        const backToConversation = () => {
          try {
            if (ctx.layout && typeof ctx.layout.selectPanel === 'function') ctx.layout.selectPanel(null);
          } catch (error) {
            console.warn('pixel-office: back to conversation failed', error);
          }
        };
        const subscribeCurrentSession = (cb) => {
          try {
            const source = ctx.uiSession?.adapter?.current;
            if (!source || typeof source.subscribe !== 'function' || typeof source.getSnapshot !== 'function') return () => {};
            const read = () => {
              const snap = source.getSnapshot();
              return (snap && (snap.key || snap.sessionId)) || null;
            };
            cb(read());
            return source.subscribe(() => cb(read()));
          } catch {
            return () => {};
          }
        };
        // Left-menu entry (same pattern as the memory system panel): sidebar icon + main panel.
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: 'pixel-office',
          inject: () => ({ openSession, backToConversation, subscribeCurrentSession, t }),
        }, PixelOffice));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: 'pixel-office', order: 35, label: () => t('title'),
        }, OfficePanelIcon));
      },
    };
  },
});
