// User state (progress, level, settings), saved by the host to %APPDATA%\TarkovHelper-Trio\<mode>.json
import { bridge, debounce, emit } from './util.js';
import { data } from './data.js';

import { pools } from './gates.js';
const CURRENT_VERSION = 4;
export const labels = { pve: 'PVE', regular: 'PVP 常驻', 'pvp-season': 'PVPS 第二赛季' };

const defaults = () => ({
  version: CURRENT_VERSION,
  gameMode: 'pvp-season',
  level: { pve: 1, regular: 1, 'pvp-season': 1 },
  faction: 'any',
  pins: {},
  totals: {},
  loyalty: {},
  progress: { pve: {}, regular: {}, 'pvp-season': {} }, // taskId -> 'active' | 'complete' | 'failed'
  objectives: { pve: {}, regular: {}, 'pvp-season': {} }, // objectiveId -> true when ticked off by hand
  map: {
    last: null,
    layers: { spawn: true, scav: false, enemy: false, locks: false, switch: false, sniper: false },
    eftLayers: { 'PMC 出生点': true },
    showAvailable: false,
    follow: true,
    panelOpen: true,
  },
  taskFilter: { status: 'all', trader: '', map: '', kappa: false, lk: false },
  settings: {
    logsPath: '',
    screenshotsPath: '',
    deleteScreenshots: false,
    topmost: false,
    autoSwitchMap: true,
    autoQuest: true,
    mapSource: 'tarkovdev', // 'eftarkov' | 'tarkovdev'
  },
});

export const state = defaults();

function merge(target, source) {
  for (const [k, v] of Object.entries(source ?? {})) {
    if (['__proto__', 'constructor', 'prototype'].includes(k)) continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object')
      merge(target[k], v);
    else target[k] = v;
  }
}

export function loadState(saved, profile = saved?.gameMode ?? 'pvp-season') {
  if (!Object.hasOwn(labels, profile)) throw Error('未知模式');
  // A profile always starts clean, even when reloaded within the same document.
  for (const key of Object.keys(state)) delete state[key];
  Object.assign(state, defaults());
  const prevVersion = saved?.version ?? 1;
  if (saved) merge(state, saved);
  state.gameMode = profile;
  state.version = CURRENT_VERSION;
  for (const key of ['progress', 'level', 'objectives'])
    state[key] = { [profile]: state[key]?.[profile] ?? (key === 'level' ? 1 : {}) };
  if (prevVersion < 3) {
    if (
      state.taskFilter.status === 'active' &&
      !Object.values(state.progress[state.gameMode]).includes('active')
    )
      state.taskFilter.status = 'all';
    state.version = CURRENT_VERSION;
  }
  // Migrate v1 -> v2: enable PMC spawn points by default once
  if (prevVersion < 2) {
    state.map.layers.spawn = true;
    (state.map.eftLayers ??= {})['PMC 出生点'] = true;
    state.version = CURRENT_VERSION;
  }
}

export const saveNow = () => bridge.send('saveState', { state });
export const save = debounce(saveNow, 400);

export const mode = () => state.gameMode;
export const progress = () => state.progress[state.gameMode];
export const level = () => state.level[state.gameMode] ?? 1;

// Count each group only once, including mutually exclusive branches.
export function gates(t) {
  const rows = [];
  const add = (text, st = 'check') => rows.push({ text, st });
  if (t.minPlayerLevel > level()) add(`角色需达 ${t.minPlayerLevel} 级，当前 ${level()} 级`, 'locked');
  for (const req of t.taskRequirements ?? []) {
    if (!data.tasksById[req.task]) {
      add('缺少前置资料，以游戏为准');
      continue;
    }
    const st = progress()[req.task];
    if (!req.status.includes(st))
      add(
        `${data.tasksById[req.task].name} · 需${req.status.map((x) => STATUS_TEXT[x]).join('或')}`,
        'locked',
      );
  }
  for (const r of t.traderRequirements ?? []) {
    const name = data.tradersById[r.trader]?.name ?? '商人';
    if (r.requirementType !== 'level' || r.compareMethod !== '>=') {
      add(`${name} 声望 ${r.compareMethod} ${r.value} · 游戏内核实`);
      continue;
    }
    const ll = state.loyalty[r.trader];
    add(
      `${name} 忠诚度 ≥ LL${r.value} · ${ll ? '已录入 LL' + ll : '未填写'}`,
      !ll ? 'check' : ll >= r.value ? 'met' : 'locked',
    );
  }
  for (const r of t.otherRequirements ?? []) {
    const pool = data.mode === 'pvp-season' && pools[r.variableId];
    if (r.type === 'dialogue') {
      add(`先与 ${(r.traders ?? []).map((id) => data.tradersById[id]?.name).join(' / ') || '商人'} 对话`);
      continue;
    }
    if (!pool || r.compareMethod !== '>=') {
      add('有额外解锁条件，需在游戏内核实');
      continue;
    }
    const n = pool.groups.filter((g) => g.some((k) => k !== t.id && progress()[k] === 'complete')).length;
    add(
      `${data.tradersById[pool.trader]?.name ?? '商人'} LL${pool.ll} 任务池 · 已完成 ${n} / ${r.value} 组${pool.full ? '' : '（资料不全）'}`,
      !pool.full ? 'check' : n >= r.value ? 'met' : 'locked',
    );
  }
  if (t.chapter) add(`剧情章节 · ${t.chapter === 'tour' ? 'Tour' : 'Boreas'}，请核实剧情进度`);
  if (t.availableDelaySecondsMin) {
    const minutes = (v) => (v % 3600 === 0 ? v / 3600 + ' 小时' : Math.ceil(v / 60) + ' 分钟');
    const a = t.availableDelaySecondsMin,
      b = t.availableDelaySecondsMax;
    add(`前置交付后等待 ${minutes(a)}${b && b !== a ? ' 至 ' + minutes(b) : ''}`);
  }
  if (t.manual && t.season.rank >= 2)
    add(t.season.rank === 5 ? '全服事件 · 查看美商当前活动' : '后续分支和目标尚待确认');
  if (!t.manual && !t.minPlayerLevel && !rows.length && !t.taskRequirements?.length)
    add('资料未列出明确门槛，在商人处确认');
  return rows;
}
export function taskStatus(t) {
  const v = progress()[t.id];
  if (v) return v;
  if (state.faction !== 'any' && t.factionName && t.factionName !== 'Any' && t.factionName !== state.faction)
    return 'hidden';
  const rows = gates(t);
  return rows.some((x) => x.st === 'locked')
    ? 'locked'
    : rows.some((x) => x.st === 'check')
      ? 'check'
      : 'available';
}
export function setTaskStatus(id, status, { quiet = false } = {}) {
  const p = progress();
  if (status) p[id] = status;
  else {
    delete p[id];
    for (const o of data.tasksById[id]?.objectives ?? []) {
      delete state.objectives[state.gameMode][o.id];
      delete state.totals[o.id];
    }
  }
  if (!quiet) {
    saveNow();
    emit('progress', id);
  }
}
export function chainPlan(id) {
  const seen = new Set(),
    todo = [];
  const walk = (k) => {
    const t = data.tasksById[k];
    if (!t || seen.has(k) || ['hidden', 'failed', 'complete'].includes(taskStatus(t))) return;
    seen.add(k);
    for (const req of t.taskRequirements ?? [])
      if (req.status.length === 1 && req.status[0] === 'complete') walk(req.task);
    todo.push(k);
  };
  walk(id);
  return todo;
}
export function completeWithPrereqs(id) {
  const ids = chainPlan(id);
  for (const k of ids) progress()[k] = 'complete';
  saveNow();
  emit('progress', id);
  return ids.length;
}
export function objectiveDone(id) {
  return !!state.objectives[state.gameMode]?.[id];
}
export function setObjectiveDone(id, done, n = 0) {
  const o = state.objectives[state.gameMode];
  if (done) o[id] = true;
  else delete o[id];
  if (n > 0 && !done) state.totals[id] = n;
  else delete state.totals[id];
  saveNow();
  emit('progress', null);
}
export const STATUS_TEXT = {
  active: '进行中',
  available: '预计可接',
  locked: '未解锁',
  complete: '已完成',
  failed: '已失败',
  hidden: '其他阵营',
  check: '待核实',
};
