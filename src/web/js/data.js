import { supplement } from './untar.js';
// Loads and indexes the game data (from tarkov.dev, cached on disk by the host)
import { translate } from './translate.js';

// Common Chinese community names for traders
const TRADER_CN = {
  prapor: '俄商',
  therapist: '大妈',
  fence: '黑商',
  skier: '小蓝帽',
  peacekeeper: '美商',
  mechanic: '机械师',
  ragman: '服装商',
  jaeger: '猎人',
  lightkeeper: '光头',
  ref: '裁判',
  'btr-driver': 'BTR 司机',
  taran: 'Taran',
  kerman: 'Kerman',
  'radio-station': '无线电台',
};

// Main maps in a sensible order; others (event / variant maps) follow
const MAP_ORDER = [
  'customs',
  'end-of-the-line',
  'factory',
  'woods',
  'shoreline',
  'interchange',
  'reserve',
  'lighthouse',
  'streets-of-tarkov',
  'ground-zero',
  'the-lab',
  'terminal',
  'icebreaker',
  'the-labyrinth',
];

async function fetchJson(path, refresh) {
  const res = await fetch(`/data/${path}${refresh ? '?refresh=1' : ''}`);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return { json: await res.json(), updated: res.headers.get('X-Updated') };
}

async function loadSet(mode, name, refresh) {
  const [main, zh, en] = await Promise.all([
    fetchJson(`${mode}/${name}`, refresh),
    fetchJson(`${mode}/${name}_zh`, refresh).catch(() => null),
    fetchJson(`${mode}/${name}_en`, refresh).catch(() => null),
  ]);
  if (name === 'maps')
    for (const m of Object.values(main.json.data.maps)) {
      for (const ex of m.extracts ?? []) {
        ex.rawKey = ex.name;
        ex.enTitle = en?.json?.data?.[ex.name] || ex.name;
      }
    }
  translate(main.json, zh?.json?.data, en?.json?.data);
  return { data: main.json.data, updated: main.updated };
}

export const data = {
  mode: null,
  ready: false,
  updated: null,
  maps: [],
  mapsById: {},
  mapsByNameId: {},
  mobs: {},
  tasks: [],
  tasksById: {},
  followUps: {},
  traders: [],
  tradersById: {},
  items: {},
  questItems: {},
  meta: [],
};

export function traderName(trader) {
  if (!trader) return '';
  const cn = TRADER_CN[trader.normalizedName];
  return cn && cn !== trader.name ? `${cn}` : trader.name;
}

export function itemName(id) {
  return data.items[id]?.name ?? data.questItems[id]?.name ?? id;
}

export function itemIcon(id) {
  return data.items[id]?.iconLink ?? data.questItems[id]?.iconLink ?? '';
}

/** The interactive map description (projection, image, floors) for a data map */
export function metaFor(map) {
  if (!map) return null;
  return (
    data.meta.find((m) => m.key === map.normalizedName) ??
    data.meta.find((m) => m.altMaps?.includes(map.normalizedName)) ??
    null
  );
}

export async function loadData(mode, refresh = false) {
  const [maps, tasks, traders, items, meta] = await Promise.all([
    loadSet(mode, 'maps', refresh),
    loadSet(mode, 'tasks', refresh),
    loadSet(mode, 'traders', refresh),
    loadSet(mode, 'items', refresh),
    fetchJson('meta/maps', refresh),
  ]);

  data.mode = mode;
  data.updated = tasks.updated;

  data.meta = [];
  for (const group of meta.json) {
    const m = group.maps.find((x) => x.projection === 'interactive');
    if (m) data.meta.push(m);
  }

  const bunker = Object.values(maps.data.maps).find((m) => m.normalizedName === 'end-of-the-line');
  if (bunker) {
    bunker.name = '末路';
    if (!metaFor(bunker))
      data.meta.push({
        key: bunker.normalizedName,
        grid: true,
        coordinateRotation: 180,
        bounds: [
          [-220, -130],
          [130, 245],
        ],
        minZoom: -2,
        maxZoom: 6,
        transform: [1, 0, 1, 0],
      });
    for (const t of bunker.transits ?? [])
      if (t.description?.includes('tr_eol_woods') || maps.data.maps[t.map]?.normalizedName === 'woods')
        t.description = '转移至森林';
  }
  data.mobs = maps.data.mobs ?? {};
  data.maps = Object.values(maps.data.maps)
    .filter((m) => metaFor(m))
    .sort((a, b) => {
      const ia = MAP_ORDER.indexOf(a.normalizedName),
        ib = MAP_ORDER.indexOf(b.normalizedName);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.name.localeCompare(b.name);
    });
  data.mapsById = Object.fromEntries(data.maps.map((m) => [m.id, m]));
  data.mapsByNameId = Object.fromEntries(data.maps.map((m) => [m.nameId.toLowerCase(), m]));

  data.traders = Object.values(traders.data);
  data.tradersById = traders.data;

  data.items = items.data.items;
  data.questItems = tasks.data.questItems ?? {};

  if (mode === 'pvp-season') supplement(tasks.data.tasks, data.maps);
  data.tasks = Object.values(tasks.data.tasks);
  data.tasksById = tasks.data.tasks;
  data.followUps = {};
  for (const t of data.tasks) {
    for (const req of t.taskRequirements ?? []) {
      (data.followUps[req.task] ??= []).push(t.id);
    }
  }
  data.ready = true;
}

/** Maps a task touches: its own map plus the maps of its objectives */
export function taskMaps(task) {
  const ids = new Set();
  if (task.map) ids.add(task.map);
  for (const o of task.objectives) {
    for (const m of o.maps ?? []) ids.add(m);
    for (const z of o.zones ?? []) ids.add(z.map);
    for (const l of o.possibleLocations ?? []) ids.add(l.map);
  }
  return ids;
}

/** Positions of an objective on a given map: [{x,y,z, outline?}] */
export function objectivePoints(obj, mapId) {
  const pts = [];
  for (const l of obj.possibleLocations ?? []) {
    if (l.map === mapId) for (const p of l.positions) pts.push({ ...p });
  }
  const seen = new Set();
  for (const z of obj.zones ?? []) {
    if (z.map !== mapId || !z.position) continue;
    const key = `${z.position.x},${z.position.z}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pts.push({ ...z.position, outline: z.outline });
  }
  return pts;
}
