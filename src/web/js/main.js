// Entry point: wires the views to the host events and the topbar controls
import { $, $$, bridge, emit, on, toast } from './util.js';
import { data, loadData } from './data.js';
import { loadState, save, state, labels } from './state.js';
import { MapView } from './mapview.js';
import { TasksView, applyQuestEvent } from './tasksview.js';
import { ItemsView } from './itemsview.js';
import { SettingsView } from './settingsview.js';

const mapView = new MapView();
const taskView = new TasksView();
new ItemsView();
const settingsView = new SettingsView();

const pendingQuests = [];
let loading = null,
  liveMode = null;
import { isCurrent } from './util.js';
import { refreshMaps } from './eftarkov.js';

// ---------- navigation ----------

function switchView(name) {
  if (switching) return;
  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  if (name === 'map') setTimeout(() => mapView.resize(), 0);
  if (name === 'settings') settingsView.render();
}
$$('#nav button').forEach((b) => b.addEventListener('click', () => switchView(b.dataset.view)));
on('switchView', switchView);

// ---------- topbar controls ----------

let switching = false,
  initialized = false,
  didSwitch = false;
const wait = $('#profile-wait');
for (const b of $$('#mode-seg button')) {
  b.onclick = () => {
    if (!initialized || switching || b.dataset.mode === state.gameMode) return;
    switching = true;
    wait.textContent = '切换到 ' + labels[b.dataset.mode] + '…';
    wait.hidden = false;
    bridge.send('selectProfile', { state, next: b.dataset.mode, view: $('#nav .active')?.dataset.view });
  };
}
bridge.on('switchError', () => {
  switching = false;
  wait.hidden = true;
  toast('切换失败，已保留当前模式。请检查存档和可用磁盘空间。', 'err');
});
bridge.on('writeError', () => toast('进度未保存，请检查存档和可用磁盘空间。', 'err'));
function renderTopbar() {
  for (const b of $$('#mode-seg button'))
    b.setAttribute('aria-pressed', String(b.dataset.mode === state.gameMode));
  document.documentElement.style.setProperty(
    '--highlight',
    getComputedStyle($(`#mode-seg [data-mode="${state.gameMode}"]`)).getPropertyValue('--tone'),
  );
  $('[data-scope="s2"]').hidden = state.gameMode !== 'pvp-season';
  $$('#mode-seg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === state.gameMode));
  $$('#faction-seg button').forEach((b) => b.classList.toggle('active', b.dataset.faction === state.faction));
  $('#level').value = state.level[state.gameMode] ?? 1;
}

$$('#faction-seg button').forEach((b) =>
  b.addEventListener('click', () => {
    state.faction = b.dataset.faction;
    save();
    renderTopbar();
    emit('progress', null);
  }),
);
const setLevel = (v) => {
  const n = Math.max(1, Math.min(79, Math.round(Number(v) || 1)));
  state.level[state.gameMode] = n;
  $('#level').value = n;
  save();
  emit('progress', null);
};
$('#level').addEventListener('change', (e) => setLevel(e.target.value));
$('#level-dec').addEventListener('click', () => setLevel((state.level[state.gameMode] ?? 1) - 1));
$('#level-inc').addEventListener('click', () => setLevel((state.level[state.gameMode] ?? 1) + 1));

// ---------- data ----------

async function reload(refresh) {
  const status = $('#data-status');
  status.textContent = refresh ? '刷新中…' : '加载中…';
  const mode = state.gameMode;
  const job = loadData(mode, refresh);
  loading = job;
  try {
    await job;
    if (loading !== job) return;
    const when = data.updated
      ? new Date(data.updated).toLocaleString('zh-CN', {
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';
    status.textContent = `${data.tasks.length - data.tasks.filter((t) => t.manual).length} 任务 + ${data.tasks.filter((t) => t.manual).length} 手动${when ? ` · ${when}` : ''}`;
    $('#status-pill').title =
      `${$('#game-status').textContent} · ${data.tasks.length} 个任务 · ${Object.keys(data.items).length} 件物品${when ? ` · 更新于 ${when}` : ''}`;
    if (refresh) refreshMaps();
    mapView.refreshBase = refresh;
    for (const task of data.tasks) {
      if (!task.season || task.manual) continue;
      const local = 's2-' + task.season.en.toLowerCase().replaceAll(' ', '-');
      if (state.pins[local]) {
        state.pins[task.id] = true;
        delete state.pins[local];
        save();
      }
      if (state.progress[mode][local] && !state.progress[mode][task.id]) {
        state.progress[mode][task.id] = state.progress[mode][local];
        delete state.progress[mode][local];
        save();
        toast(`已关联「${task.name}」的任务状态，请按新目标核对分项计数`);
      }
    }
    emit('dataReady');
    while (pendingQuests.length) onQuest(pendingQuests.shift());
    if (didSwitch && !refresh && !switching) {
      didSwitch = false;
      toast(labels[mode] + ' · ' + data.maps.length + ' 张地图 · ' + data.tasks.length + ' 个任务');
    }
    if (refresh)
      toast(
        Date.now() - Date.parse(data.updated) > 300000
          ? '当前使用缓存，请稍后重试'
          : labels[mode] + ' 数据已刷新',
      );
  } catch (err) {
    console.error(err);
    status.textContent = '数据失败';
    $('#status-pill').title = '数据加载失败：' + err.message;
    toast('数据加载失败，检查一下网络后到设置里点「立即刷新」', 'err');
  }
}
on('reloadData', (refresh) => reload(refresh));

// ---------- host events ----------

function gameStatus(logs) {
  const dot = $('#status-dot');
  dot.classList.toggle('ok', !!logs);
  dot.classList.toggle('warn', !logs);
  $('#game-status').textContent = logs ? '日志已连' : '未连日志';
  $('#status-pill').title = logs ? `已连接游戏日志：${logs}` : '未找到游戏日志（可在设置里手动选择）';
}

function onQuest(ev) {
  if (switching || ev.mode !== state.gameMode) return;
  if (!data.ready) {
    pendingQuests.push(ev);
    return;
  }
  if (!state.settings.autoQuest) return;
  applyQuestEvent(ev);
}

bridge.on('init', (d) => {
  loadState(d.state, d.profile);
  initialized = true;
  didSwitch = d.generation > 1;
  wait.hidden = true;
  if (d.readOnly) {
    $('#main').inert = true;
    $('#game-status').textContent = '存档异常';
    window.alert('当前存档异常，已暂停写入。可以切换到其他模式。');
  }
  if (d.view && d.view !== 'map') switchView(d.view);
  if (d.view === 'tasks') on('dataReady', () => $('#task-list .sel')?.scrollIntoView({ block: 'nearest' }));
  if (d.version) $('#brand-version').textContent = `v${d.version}`;
  settingsView.dataDir = d.dataDir ?? '';
  settingsView.paths = { logs: d.logs, shots: d.shots };
  gameStatus(d.logs);
  liveMode = d.mode;
  if (d.view === 'settings') settingsView.render();
  renderTopbar();
  $('#show-available').checked = !!state.map.showAvailable;
  mapView.syncPanelState();
  if (d.raid?.mode === state.gameMode && d.mode === state.gameMode) mapView.onRaid(d.raid);
  save();
  reload(false);
});

bridge.on('paths', (p) => {
  gameStatus(p.logs);
  emit('paths', p);
});
bridge.on('mode', ({ mode }) => {
  liveMode = mode;
  if (mode !== state.gameMode) {
    mapView.clearRaid();
    toast(
      labels[mode]
        ? `游戏已切到 ${labels[mode]}，点顶部切换存档。当前模式暂停同步。`
        : '游戏模式未确认，暂停同步',
    );
  }
});
bridge.on('raid', (raid) => {
  if (raid.mode !== state.gameMode) return;
  mapView.onRaid(raid);
  const map = data.mapsByNameId[(raid.location ?? '').toLowerCase()];
  toast(`进图：${map?.name ?? raid.location}${raid.raidId ? `（${raid.raidId}）` : ''}`);
});
bridge.on('session', () => {
  liveMode = null;
  mapView.clearRaid();
});
bridge.on('position', (p) => {
  if (liveMode === state.gameMode) mapView.onPosition(p);
});
bridge.on('quest', onQuest);
bridge.on('questHistory', (response) => {
  if (!isCurrent(response) || switching) return;
  const events = response.events;
  if (!data.ready) {
    settingsView.render();
    toast('请等任务数据加载完成后再同步');
    return;
  }
  const before = { ...state.progress[state.gameMode] };
  const unknown = new Set();
  for (const ev of events) {
    if (ev.mode !== state.gameMode) continue;
    if (!data.tasksById[ev.taskId]) {
      unknown.add(ev.taskId);
      continue;
    }
    applyQuestEvent(ev, { quiet: true });
  }
  save();
  const after = state.progress[state.gameMode];
  const ids = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [...ids].filter((id) => before[id] !== after[id]).length;
  const progress = state.progress[state.gameMode];
  const minLevel =
    changed === 0
      ? 1
      : Math.max(1, ...Object.keys(progress).map((id) => data.tasksById[id]?.minPlayerLevel ?? 0));
  const levelNote = minLevel > (state.level[state.gameMode] ?? 1) ? `，等级按已接任务调到了 ${minLevel}` : '';
  if (levelNote) {
    state.level[state.gameMode] = minLevel;
    renderTopbar();
    save();
  }
  emit('progress', null);
  settingsView.render();
  toast(
    events.length
      ? `读取了 ${events.length} 条任务记录，更新了 ${changed} 个任务${levelNote}${unknown.size ? '，另有 ' + unknown.size + ' 个未收录编号' : ''}`
      : '未找到 ' + labels[state.gameMode] + ' 的任务记录',
    'ok',
  );
});

if (!bridge.available) {
  wait.hidden = true;
  $('#game-status').textContent = '预览模式';
  renderTopbar();
  reload(false);
} else {
  bridge.send('ready');
}

window.addEventListener('resize', () => mapView.resize());

// For troubleshooting from the dev tools (F12)
window.tarkovHelper = { mapView, data, state };
