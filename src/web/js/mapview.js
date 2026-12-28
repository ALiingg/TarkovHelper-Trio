// Interactive map: eftarkov / tarkov.dev map images + markers (with prominent PMC spawn points),
// and the player's position from the game's screenshot file names.
import { $, bridge, emit, esc, on } from './util.js';
import { data, metaFor, objectivePoints, taskMaps, itemName, traderName } from './data.js';
import { STATUS_TEXT, state, save, taskStatus, objectiveDone, setObjectiveDone } from './state.js';
import { EFT, loadEftMap, worldToMap, mapToWorld, floorFor } from './eftarkov.js';

import { prepare, replaced, chipsFor, mount, grid } from './season.js';
const L = window.L;

const PMC_COLOR = '#fb923c';
const EFT_TASKS = '任务相关';
const EFT_PMC_SPAWN = 'PMC 出生点';
const EFT_OFF_BY_DEFAULT = new Set(['Scav 出生点', '通行证文件', '剧情相关']);
const EFT_CHIP_ORDER = [
  '撤离点',
  EFT_PMC_SPAWN,
  EFT_TASKS,
  'Boss 出生点',
  'BTR',
  '可互动',
  '钥匙刷新点',
  '物品刷新点',
  'Scav 出生点',
  '地图标注',
  '通行证文件',
  '剧情相关',
];

const LAYERS = [
  { key: 'pmc', name: 'PMC 撤离', color: '#34d399', def: true },
  { key: 'scav', name: 'Scav 撤离', color: '#fbbf24', def: true },
  { key: 'shared', name: '共用撤离', color: '#38bdf8', def: true },
  { key: 'spawn', name: 'PMC 出生点', color: PMC_COLOR, def: true },
  { key: 'tasks', name: '任务目标', color: '#fde047', def: true },
  { key: 'boss', name: 'Boss', color: '#f43f5e', def: true },
  { key: 'btr', name: 'BTR 站点', color: '#22c55e', def: true },
  { key: 'transit', name: '地图转移', color: '#c084fc', def: true },
  { key: 'minefield', name: '雷区', color: '#ef4444', def: true },
  { key: 'enemy', name: '特殊敌人', color: '#fb7185', def: false },
  { key: 'locks', name: '钥匙门', color: '#d4b872', def: false },
  { key: 'switch', name: '开关', color: '#60a5fa', def: false },
  { key: 'sniper', name: '狙击手区域', color: '#f59e0b', def: false },
  { key: 'player', name: '我的位置', color: '#ffffff', def: true },
];

// ---------- coordinate system (see tarkov.dev src/pages/map/index.jsx) ----------

function applyRotation(latLng, rotation) {
  if (!latLng.lng && !latLng.lat) return L.latLng(0, 0);
  if (!rotation) return latLng;
  const a = (rotation * Math.PI) / 180;
  const cos = Math.cos(a),
    sin = Math.sin(a);
  const { lng: x, lat: y } = latLng;
  return L.latLng(x * sin + y * cos, x * cos - y * sin);
}

function getCRS(meta) {
  let scaleX = 1,
    scaleY = 1,
    marginX = 0,
    marginY = 0;
  if (meta.transform) {
    scaleX = meta.transform[0];
    scaleY = meta.transform[2] * -1;
    marginX = meta.transform[1];
    marginY = meta.transform[3];
  }
  return L.extend({}, L.CRS.Simple, {
    transformation: new L.Transformation(scaleX, marginX, scaleY, marginY),
    projection: L.extend({}, L.Projection.LonLat, {
      project: (latLng) => L.Projection.LonLat.project(applyRotation(latLng, meta.coordinateRotation)),
      unproject: (point) => applyRotation(L.Projection.LonLat.unproject(point), meta.coordinateRotation * -1),
    }),
  });
}

const pos = (p) => [p.z, p.x];

function getBounds(b) {
  return L.latLngBounds([b[0][1], b[0][0]], [b[1][1], b[1][0]]);
}

function scaledBounds(b, f) {
  const cx = (b[0][0] + b[1][0]) / 2,
    cy = (b[0][1] + b[1][1]) / 2;
  const w = (b[1][0] - b[0][0]) * f,
    h = (b[1][1] - b[0][1]) * f;
  return [
    [cy - h / 2, cx - w / 2],
    [cy + h / 2, cx + w / 2],
  ];
}

/**
 * Merges individual squad spawn slots (typically up to 5 slots within ~10m) in tarkov.dev data
 * into clean per-location PMC spawn clusters.
 */
function clusterPmcSpawns(spawns, radius = 14) {
  const raw = (spawns ?? [])
    .filter(
      (sp) =>
        sp.position &&
        sp.categories?.includes('player') &&
        (sp.sides?.includes('all') || sp.sides?.includes('pmc')),
    )
    .map((sp) => sp.position)
    .sort((a, b) => a.x - b.x || a.z - b.z);

  const clusters = [];
  for (const p of raw) {
    let best = null;
    let bestDist = Infinity;
    for (const c of clusters) {
      if (Math.abs(p.y - c.y) > 4) continue;
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d <= radius && d < bestDist && Math.abs(p.y - c.y) < 3) {
        best = c;
        bestDist = d;
      }
    }
    if (best) {
      const n = best.slots + 1;
      best.x = (best.x * best.slots + p.x) / n;
      best.y = (best.y * best.slots + p.y) / n;
      best.z = (best.z * best.slots + p.z) / n;
      best.slots = n;
    } else {
      clusters.push({ x: p.x, y: p.y, z: p.z, slots: 1 });
    }
  }
  return clusters;
}

// ---------- icons ----------

function dotIcon(color, size = 12, ring = '#0a0b0e') {
  const s = size + 4;
  return L.divIcon({
    className: 'mk',
    iconSize: [s, s],
    html: `<svg width="${s}" height="${s}"><circle cx="${s / 2}" cy="${s / 2}" r="${size / 2}" fill="${color}" stroke="${ring}" stroke-width="2"/></svg>`,
  });
}

function pmcSpawnIcon() {
  return L.divIcon({
    className: 'mk mk-pmc',
    iconSize: [22, 22],
    html: `<svg width="22" height="22" viewBox="0 0 22 22">
      <circle cx="11" cy="11" r="8.2" fill="rgba(10,11,14,0.68)" stroke="#0a0b0e" stroke-width="2.4"/>
      <circle cx="11" cy="11" r="7.2" fill="rgba(251,146,60,0.22)" stroke="${PMC_COLOR}" stroke-width="1.7"/>
      <path d="M11 2.2v3.3M11 16.5v3.3M2.2 11h3.3M16.5 11h3.3" stroke="${PMC_COLOR}" stroke-width="1.8" stroke-linecap="round"/>
      <circle cx="11" cy="11" r="2.6" fill="#fff7ed" stroke="${PMC_COLOR}" stroke-width="1.1"/>
    </svg>`,
  });
}

function extractIcon(color) {
  return L.divIcon({
    className: 'mk',
    iconSize: [20, 20],
    html: `<svg width="20" height="20" viewBox="0 0 20 20"><rect x="2" y="2" width="16" height="16" rx="4.5" fill="${color}" stroke="#0a0b0e" stroke-width="1.6"/><path d="M6 10h7m-3-3 3 3-3 3" stroke="#0a0b0e" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  });
}

// Regular PMC / infected spawns are listed as "bosses" in the data; they would only clutter the map
const NOT_BOSS = new Set([
  'pmcBEAR',
  'pmcUSEC',
  'infectedPmc',
  'infectedAssault',
  'infectedCivil',
  'infectedLaborant',
]);
const isBoss = (mob) => mob.startsWith('boss') || mob === 'sectantPriest' || mob === 'infectedTagilla';

function btrIcon() {
  return L.divIcon({
    className: 'mk',
    iconSize: [30, 18],
    html: `<svg width="30" height="18" viewBox="0 0 30 18"><rect x="1" y="1" width="28" height="16" rx="4" fill="#16a34a" stroke="#0a0b0e" stroke-width="1.5"/><text x="15" y="12.5" text-anchor="middle" font-size="9.5" font-weight="700" fill="#fff" font-family="Segoe UI, sans-serif">BTR</text></svg>`,
  });
}

function bossIcon(color = '#f43f5e') {
  return L.divIcon({
    className: 'mk',
    iconSize: [20, 20],
    html: `<svg width="20" height="20" viewBox="0 0 20 20"><path d="M10 1 19 10 10 19 1 10Z" fill="${color}" stroke="#0a0b0e" stroke-width="1.6"/><circle cx="7.5" cy="9" r="1.5" fill="#0a0b0e"/><circle cx="12.5" cy="9" r="1.5" fill="#0a0b0e"/><path d="M7.5 13h5" stroke="#0a0b0e" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  });
}

function taskIcon(focus) {
  const c = focus ? '#ffffff' : '#fde047';
  return L.divIcon({
    className: 'mk',
    iconSize: [22, 22],
    html: `<svg width="22" height="22" viewBox="0 0 22 22"><path d="M11 1.5 13.9 7.6 20.5 8.4 15.6 13 16.9 19.6 11 16.3 5.1 19.6 6.4 13 1.5 8.4 8.1 7.6Z" fill="${c}" stroke="#0a0b0e" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  });
}

function playerIcon(deg) {
  return L.divIcon({
    className: 'mk',
    iconSize: [34, 34],
    html: `<svg class="mk-player" width="34" height="34" viewBox="0 0 34 34" style="transform:rotate(${deg}deg)">
      <circle cx="17" cy="17" r="15" fill="rgba(255,255,255,.14)" stroke="rgba(255,255,255,.55)"/>
      <path d="M17 4 25 26 17 21 9 26Z" fill="#ffffff" stroke="#0a0b0e" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  });
}

// Values taken from eftarkov pages go into HTML/CSS, so only accept simple shapes
const safeColor = (c) => (/^#[0-9a-f]{3,8}$/i.test(c ?? '') ? c : '#fde047');
const safePath = (u) => (/^\/[\w\-./]+$/.test(u ?? '') ? u : null);

const label = (text, dir = 'right') => ({
  permanent: true,
  direction: dir,
  className: 'mk-label',
  offset: dir === 'right' ? [8, 0] : [0, -10],
});

function floorName(name) {
  const m = /^(\d+)(st|nd|rd|th) (Floor|Level)$/i.exec(name);
  if (m) return `${m[1]} 层`;
  const dict = {
    Underground: '地下',
    Basement: '地下室',
    Tunnels: '隧道',
    Garage: '车库',
    Bunkers: '地堡',
    Technical: '技术层',
    'Second Level': '二层',
    Infirmary: '医务室',
    Helipad: '停机坪',
    'Gym/Canteen': '健身房/食堂',
    'Accommodation (lower)': '住舱（下）',
    'Accommodation (mid)': '住舱（中）',
    'Accommodation (upper)': '住舱（上）',
    "Officers' Deck": '军官甲板',
    'Stairs (blocked)': '楼梯（封闭）',
  };
  return dict[name] ?? name;
}

// ---------- the view ----------

export class MapView {
  constructor() {
    this.lmap = null;
    this.mapId = null;
    this.groups = {};
    this.raidMapId = null;
    this.raid = null;
    this.positions = {}; // mapId -> last position
    this.trail = {}; // mapId -> [latlng]
    this.focusTask = null;
    this.floor = null;
    this.svgEl = null;
    this.floorLayer = null;
    this.mouse = null;
    this.pmcSpawnCount = 0;

    for (const l of LAYERS) {
      if (state.map.layers[l.key] === undefined) state.map.layers[l.key] = l.def;
    }
    $('#show-available').checked = !!state.map.showAvailable;
    $('#show-available').addEventListener('change', (e) => {
      state.map.showAvailable = e.target.checked;
      save();
      this.renderTasks();
    });
    $('#map-panel .panel-head').addEventListener('click', (e) => {
      if (e.target.closest('label,button')) return;
      $('#map-panel').classList.toggle('collapsed');
    });
    $('#toggle-map-panel')?.addEventListener('click', () => {
      state.map.panelOpen = state.map.panelOpen === false;
      save();
      this.syncPanelState();
    });
    this.syncPanelState();

    // eftarkov.com map pages use the same game map ids
    $('#open-eft-map').addEventListener('click', () => {
      if (this.mapId) bridge.send('openGuide', { url: `https://www.eftarkov.com/map/${this.mapId}` });
    });

    on('progress', () => this.mapId && this.renderTasks());
    on('dataReady', () => this.onData());
    $('#map-task-count').onclick = () => emit('browseMap', this.mapId);
    on('showOnMap', ({ taskId, mapId, objId }) => this.showTaskOnMap(taskId, mapId, objId));
    on('mapSourceChanged', () => this.mapId && this.show(this.mapId, true));
  }

  syncPanelState() {
    const open = state.map.panelOpen !== false;
    $('#map-panel').classList.toggle('hidden', !open);
    $('#toggle-map-panel')?.classList.toggle('active', open);
  }

  onData() {
    const tabs = $('#map-tabs');
    tabs.onwheel = (e) => {
      if (e.deltaY) tabs.scrollLeft += e.deltaY;
    };
    tabs.innerHTML = '';
    for (const m of data.maps) {
      const b = document.createElement('button');
      b.textContent = m.name;
      b.dataset.id = m.id;
      b.addEventListener('click', () => this.show(m.id));
      tabs.appendChild(b);
    }
    this.renderChips();
    if (this.raid) this.raidMapId = data.mapsByNameId[(this.raid.location ?? '').toLowerCase()]?.id ?? null;
    const last = data.maps.find((m) => m.normalizedName === state.map.last) ?? data.maps[0];
    const target =
      state.settings.autoSwitchMap && this.currentRaidMapId() && data.mapsById[this.raidMapId]
        ? this.raidMapId
        : last?.id;
    if (target) this.show(target, true);
  }

  /** Layer switches for the current engine: fixed list for tarkov.dev, the site's categories for eftarkov */
  chipList() {
    if (this.engine !== 'eft') {
      return [...chipsFor(this.s2 ?? []), ...LAYERS].map((l) =>
        l.key === 'spawn' && this.pmcSpawnCount ? { ...l, count: this.pmcSpawnCount, pmc: true } : l,
      );
    }
    const chips = new Map();
    for (const mk of this.eft.markers) {
      if (!chips.has(mk._chip)) {
        const isPmc = mk._chip === EFT_PMC_SPAWN;
        chips.set(mk._chip, {
          key: mk._chip,
          name: mk._chip,
          color: isPmc ? PMC_COLOR : safeColor(mk.color),
          pmc: isPmc,
        });
      }
    }
    if (this.eft._fallbackPmcSpawns?.length && !chips.has(EFT_PMC_SPAWN)) {
      chips.set(EFT_PMC_SPAWN, { key: EFT_PMC_SPAWN, name: EFT_PMC_SPAWN, color: PMC_COLOR, pmc: true });
    }
    if (chips.has(EFT_PMC_SPAWN) && this.pmcSpawnCount) {
      chips.get(EFT_PMC_SPAWN).count = this.pmcSpawnCount;
    }
    const ordered = [...chips.values()].sort((a, b) => {
      const ia = EFT_CHIP_ORDER.indexOf(a.key);
      const ib = EFT_CHIP_ORDER.indexOf(b.key);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    ordered.push({ key: 'player', name: '我的位置', color: '#ffffff' });
    return [...chipsFor(this.s2 ?? []), ...ordered];
  }

  layerOn(key) {
    if (
      this.clean &&
      ![
        's2un',
        's2new',
        's2rule',
        'player',
        'pmc',
        'shared',
        'tasks',
        'transit',
        'minefield',
        EFT_TASKS,
        '撤离点',
      ].includes(key)
    )
      return false;
    if (this.engine === 'eft') return state.map.eftLayers?.[key] ?? !EFT_OFF_BY_DEFAULT.has(key);
    return state.map.layers[key] !== false;
  }

  setLayer(key, onVal) {
    if (this.engine === 'eft') (state.map.eftLayers ??= {})[key] = onVal;
    else state.map.layers[key] = onVal;
    save();
  }

  renderChips() {
    const box = $('#layer-chips');
    box.innerHTML = '';
    const toggle = (text, action, on) => {
      const b = document.createElement('button');
      b.className = 'quick-layer' + (on ? ' on' : '');
      b.textContent = text;
      b.onclick = action;
      box.appendChild(b);
    };
    toggle(
      this.clean ? '还原图层' : '精简地图',
      () => {
        this.clean = !this.clean;
        this.renderChips();
        this.applyLayerVisibility();
      },
      this.clean,
    );
    toggle(
      this.expanded ? '收起图层' : '更多图层',
      () => {
        this.expanded = !this.expanded;
        this.renderChips();
      },
      this.expanded,
    );
    for (const l of this.chipList()) {
      if (
        !this.expanded &&
        !['s2un', 's2new', 's2rule', EFT_PMC_SPAWN, EFT_TASKS, 'spawn', 'tasks', 'player'].includes(l.key)
      )
        continue;
      const c = document.createElement('button');
      c.className = 'chip' + (l.pmc ? ' pmc-spawn' : '') + (this.layerOn(l.key) ? ' on' : '');
      const cnt = l.count ? `<span class="chip-cnt">${l.count}</span>` : '';
      c.innerHTML = `<span class="dot" style="background:${l.color};color:${l.color}"></span>${esc(l.name)}${cnt}`;
      c.addEventListener('click', () => {
        const next = !this.layerOn(l.key);
        if (this.clean && next) this.clean = false;
        this.setLayer(l.key, next);
        this.renderChips();
        c.classList.toggle('on', this.layerOn(l.key));
        this.applyLayerVisibility();
      });
      box.appendChild(c);
    }
  }

  applyLayerVisibility() {
    if (!this.lmap) return;
    for (const [key, group] of Object.entries(this.groups)) {
      const want = this.layerOn(key);
      if (want && !this.lmap.hasLayer(group)) group.addTo(this.lmap);
      if (!want && this.lmap.hasLayer(group)) group.remove();
    }
  }

  /** Switches the map: eftarkov's map when it loads, tarkov.dev's otherwise (or when chosen in settings) */
  show(mapId, force = false) {
    if (!force && mapId === this.mapId && !this.loadFailed) return;
    this.loadFailed = false;
    this.readyMap = null;
    this.focusObj = null;
    const map = data.mapsById[mapId];
    if (!map) return;
    if (this.jump && this.jump.target !== mapId) this.jump = null;
    this.mapId = mapId;
    this.s2 = prepare(map);
    this.focusTask = null;
    state.map.last = map.normalizedName;
    save();
    for (const b of $('#map-tabs').children) {
      b.classList.toggle('active', b.dataset.id === mapId);
      if (b.dataset.id === mapId) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      b.classList.toggle('raid', b.dataset.id === this.raidMapId);
    }
    const token = (this._showToken = (this._showToken ?? 0) + 1);
    if (state.settings.mapSource === 'tarkovdev' && !metaFor(map)?.grid) {
      this.showDev(map);
      return;
    }
    const preview = metaFor(map)?.grid;
    if (preview) this.showDev(map);
    else this.hint('正在加载 eftarkov 地图…');
    loadEftMap(map.id).then((cfg) => {
      if (token !== this._showToken) return;
      if (cfg && (!this.s2.length || cfg.calibration)) {
        this.showEft(map, cfg);
      } else if (!preview) {
        this.showDev(map);
        this.hint('eftarkov 地图加载失败，已自动切换为 tarkov.dev 地图', 6000);
      }
    });
  }

  newLeaflet(options) {
    if (this.lmap) {
      this.lmap.stop();
      this.lmap.remove();
      this.lmap = null;
    }
    const lmap = L.map('leaflet-map', {
      zoomAnimation: false,
      zoomSnap: 0.1,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 120,
      attributionControl: false,
      zoomControl: false,
      ...options,
    });
    L.control.zoom({ position: 'bottomleft', zoomInTitle: '放大', zoomOutTitle: '缩小' }).addTo(lmap);
    lmap.on('mousemove', (e) => {
      this.mouse = e.latlng;
      this.updateStatus();
    });
    this.lmap = lmap;
    this.deferFit = !lmap.getSize().x;
    return lmap;
  }

  // ---------- PMC spawn helpers (shared across both engines) ----------

  pmcDistanceMeters(worldPt) {
    const p = this.positions[this.mapId];
    if (!p || !worldPt) return null;
    return Math.round(Math.hypot(worldPt.x - p.x, worldPt.z - p.z));
  }

  pmcSpawnTooltip(worldPt, title = 'PMC 出生点') {
    const dist = this.pmcDistanceMeters(worldPt);
    return dist !== null ? `${esc(title || 'PMC 出生点')} · 距你 ${dist}m` : esc(title || 'PMC 出生点');
  }

  pmcSpawnPopup(
    worldPt,
    { title = 'PMC 出生点', description = '', source = '', slots = 0, floor = '' } = {},
  ) {
    const dist = this.pmcDistanceMeters(worldPt);
    const tags = [];
    if (dist !== null) tags.push(`<span class="p-tag warn">距你约 ${dist} m</span>`);
    if (worldPt)
      tags.push(
        `<span class="p-tag mono">X ${worldPt.x.toFixed(0)}, Y ${worldPt.y.toFixed(1)}, Z ${worldPt.z.toFixed(0)}</span>`,
      );
    if (slots > 1) tags.push(`<span class="p-tag">小队点位 ×${slots}</span>`);
    if (floor) tags.push(`<span class="p-tag">${esc(floor)}</span>`);
    return `<div class="p-title">${esc(title || 'PMC 出生点')}</div>
      <div class="dim">${esc(source || 'PMC 玩家出生点')}</div>
      ${description ? `<div class="p-desc">${esc(description)}</div>` : ''}
      ${tags.length ? `<div class="p-meta">${tags.join('')}</div>` : ''}`;
  }

  // ---------- tarkov.dev engine ----------

  /** tarkov.dev map image + tarkov.dev markers */
  showDev(map) {
    const meta = metaFor(map);
    if (!meta) return;
    this.engine = 'dev';
    this.eft = null;
    const maxZoom = Math.max(7, meta.maxZoom ?? 6);
    const lmap = this.newLeaflet({
      crs: getCRS(meta),
      minZoom: meta.svgPath ? -2 : (meta.minZoom ?? 1),
      maxZoom,
      maxBounds: scaledBounds(meta.bounds, 4),
    });
    const bounds = getBounds(meta.bounds);

    this.svgEl = null;
    this.floorLayer = null;
    this.floor = null;
    if (meta.svgPath) {
      const file = meta.svgPath.split('/').pop();
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      this.svgEl = svg;
      const svgBounds = meta.svgBounds ? getBounds(meta.svgBounds) : bounds;
      L.svgOverlay(svg, svgBounds, { interactive: false }).addTo(lmap);
      fetch(`/data/svg/${file}${this.refreshBase ? '?refresh=1' : ''}`)
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status))))
        .then((text) => {
          if (this.svgEl !== svg) return;
          const xml = new DOMParser().parseFromString(text, 'image/svg+xml');
          const art = xml.documentElement;
          if (art.localName !== 'svg') throw new Error('SVG 格式错误');
          art
            .querySelectorAll(
              'script,foreignObject,iframe,object,embed,animate,set,animateTransform,animateMotion',
            )
            .forEach((n) => n.remove());
          for (const node of [art, ...art.querySelectorAll('*')])
            for (const a of [...node.attributes])
              if (
                /^on/i.test(a.name) ||
                (a.localName === 'href' && !a.value.startsWith('#') && !a.value.startsWith('data:image/'))
              )
                node.removeAttributeNode(a);
          svg.replaceChildren(document.importNode(art, true));
          const root = svg.children[0];
          svg.setAttribute('viewBox', root.getAttribute('viewBox'));
          for (const g of [...root.children].filter((c) => c.nodeName === 'g' && c.id)) {
            if (g.id === meta.svgLayer || g.dataset.keepWithGroup === meta.svgLayer)
              g.classList.add('base-layer');
            else g.classList.add('hidden-layer', 'overlay-layer');
          }
        })
        .catch((err) => {
          if (this.svgEl === svg) {
            this.loadFailed = true;
            this.hint(`地图图片加载失败（${err.message}），稍后点地图标签重试`);
          }
        });
    } else if (meta.tilePath) {
      L.tileLayer(meta.tilePath, {
        tileSize: meta.tileSize ?? 256,
        bounds,
        maxNativeZoom: meta.maxZoom,
        maxZoom,
      }).addTo(lmap);
    }
    if (meta.grid) grid(this, meta);
    const pad = state.map.panelOpen !== false ? 338 : 18;
    lmap.fitBounds(bounds, { paddingTopLeft: [48, 140], paddingBottomRight: [pad + 40, 60] });
    this.renderFloors(meta);
    this.buildMarkers(map);
    this.renderChips();
    this.renderTasks();
    this.drawPlayer();
    this.updateStatus();
    this.readyMap = map.id;
    this.finishJump();
  }

  // ---------- eftarkov engine ----------

  /** Which layer switch a marker belongs to (top-level category; spawns split into PMC / Scav / Boss) */
  eftChipFor(mk, cats) {
    let c = cats[mk.category_id];
    const leaf = c;
    while (c?.parent_id && cats[c.parent_id]) c = cats[c.parent_id];
    if (!c) return String(mk.category_path ?? '').split(' - ')[0] || '其他';
    if (c.name === '出生点') {
      if (/^pmc$/i.test(leaf?.name ?? '') || /spawn_pmc/i.test(mk.icon ?? '')) return EFT_PMC_SPAWN;
      return /scav/i.test(leaf?.name ?? '') ? 'Scav 出生点' : 'Boss 出生点';
    }
    return c.name;
  }

  /** eftarkov map image (per floor) + eftarkov markers, positions via eftarkov's calibration */
  showEft(map, cfg) {
    this.engine = 'eft';
    this.eft = cfg;
    const cats = Object.fromEntries((cfg.categories ?? []).map((c) => [c.id, c]));
    for (const mk of cfg.markers) mk._chip ??= this.eftChipFor(mk, cats);
    this.eftFloorKeys = new Set(cfg.floors.map((f) => String(f.key)));

    // Count eftarkov PMC spawns; if a map has none and calibration exists, supplement from tarkov.dev spawns
    const eftPmcCount = cfg.markers.filter((mk) => mk._chip === EFT_PMC_SPAWN).length;
    cfg._fallbackPmcSpawns = [];
    if (eftPmcCount === 0 && cfg.calibration && map.spawns?.length) {
      for (const sp of clusterPmcSpawns(map.spawns)) {
        const pt = worldToMap(cfg.calibration, sp.x, sp.z);
        if (!pt) continue;
        const fk = floorFor(cfg.calibration, this.eftFloorKeys, sp.x, sp.y, sp.z);
        cfg._fallbackPmcSpawns.push({
          x: pt.x,
          y: pt.y,
          world: sp,
          floor_key: fk,
          slots: sp.slots,
        });
      }
    }
    this.pmcSpawnCount = eftPmcCount || cfg._fallbackPmcSpawns.length;

    const ground = cfg.floors.find((f) => String(f.key) === '1') ?? cfg.floors[0];
    const bounds = L.latLngBounds([
      [-ground.height, 0],
      [0, ground.width],
    ]);
    const lmap = this.newLeaflet({ crs: L.CRS.Simple, minZoom: -6, maxBounds: bounds.pad(0.35) });
    lmap.fitBounds(bounds);
    const z = lmap.getZoom();
    lmap.setMinZoom(z - 1);
    lmap.setMaxZoom(z + 5);
    this.eftFloor = String(ground.key);
    this.eftImage = L.imageOverlay(EFT + safePath(ground.src), bounds, { interactive: false }).addTo(lmap);
    this.svgEl = null;
    this.renderEftFloors();
    this.buildEftMarkers();
    this.renderChips();
    this.renderTasks();
    this.drawPlayer();
    this.updateStatus();
    this.readyMap = map.id;
    this.finishJump();
    if (!cfg.calibration) this.hint('eftarkov 还没有校准这张图的坐标，暂时不能显示你的位置', 8000);
  }

  renderEftFloors() {
    const box = $('#floor-chips');
    box.innerHTML = '';
    if (this.eft.floors.length < 2) return;
    const floors = [...this.eft.floors].sort((a, b) => Number(b.key) - Number(a.key));
    for (const f of floors) {
      const c = document.createElement('button');
      c.className = 'chip floor' + (String(f.key) === this.eftFloor ? ' on' : '');
      c.textContent = f.name;
      c.addEventListener('click', () => this.setEftFloor(String(f.key)));
      box.appendChild(c);
    }
  }

  setEftFloor(key) {
    if (key === this.eftFloor || !this.eftFloorKeys.has(key)) return;
    const f = this.eft.floors.find((x) => String(x.key) === key);
    this.eftFloor = key;
    this.eftImage.setUrl(EFT + safePath(f.src)).setBounds(
      L.latLngBounds([
        [-f.height, 0],
        [0, f.width],
      ]),
    );
    this.renderEftFloors();
    this.buildEftMarkers();
    this.drawPlayer();
  }

  eftLatLng(pt) {
    return Array.isArray(pt) ? [-Number(pt[1]), Number(pt[0])] : [-Number(pt.y), Number(pt.x)];
  }

  eftMarker(mk) {
    const color = safeColor(mk.color);
    if (mk.marker_type === 'area') {
      const pts = Array.isArray(mk.area_points) && mk.area_points.length > 2 ? mk.area_points : null;
      if (!pts) return null;
      return L.polygon(
        pts.map((pt) => this.eftLatLng(pt)),
        { color, weight: 1.5, dashArray: '4 3', fillColor: color, fillOpacity: 0.22 },
      )
        .bindTooltip(esc(mk.title), { sticky: true })
        .bindPopup(() => this.eftPopup(mk), { maxWidth: 320 });
    }
    const ll = this.eftLatLng(mk);
    if (mk.marker_type === 'label') {
      return L.marker(ll, {
        interactive: false,
        icon: L.divIcon({
          className: 'eft-label',
          iconSize: null,
          html: `<span style="color:${color}">${esc(mk.title)}</span>`,
        }),
      });
    }
    if (mk._chip === EFT_PMC_SPAWN) {
      const worldPt = this.eft?.calibration
        ? mapToWorld(this.eft.calibration, Number(mk.x), Number(mk.y))
        : null;
      const floorObj = this.eft?.floors?.find((f) => String(f.key) === String(mk.floor_key ?? '1'));
      const m = L.marker(ll, { icon: pmcSpawnIcon(), zIndexOffset: 350 });
      m.bindTooltip(() => this.pmcSpawnTooltip(worldPt, mk.title), {
        direction: 'top',
        className: 'mk-label-pmc',
        offset: [0, -11],
      });
      m.bindPopup(
        () =>
          this.pmcSpawnPopup(worldPt, {
            title: mk.title || 'PMC 出生点',
            description: mk.description,
            source: '出生点 · PMC（eftarkov）',
            floor: this.eft?.floors?.length > 1 ? floorObj?.name : '',
          }),
        { maxWidth: 280 },
      );
      return m;
    }
    const m = L.marker(ll, { icon: this.eftIcon(mk, color) });
    if (mk.display_title) m.bindTooltip(esc(mk.title), label(mk.title));
    else m.bindTooltip(esc(mk.title), { direction: 'top', className: 'mk-label', offset: [0, -12] });
    m.bindPopup(() => this.eftPopup(mk), { maxWidth: 320 });
    return m;
  }

  /**
   * Our own icon for an eftarkov marker. The site doesn't allow its icon files to be shown on other
   * sites, so the icon type is read from the icon's file name / category instead
   */
  eftIcon(mk, color) {
    const file = String(mk.icon ?? '')
      .split('/')
      .pop()
      .replace(/\.\w+$/, '');
    switch (file) {
      case 'extract_pmc':
        return extractIcon('#34d399');
      case 'extract_scav':
        return extractIcon('#fbbf24');
      case 'extract_transit':
        return extractIcon('#c084fc');
      case 'btr_stop':
        return btrIcon();
      case 'spawn_boss':
        return bossIcon();
      case 'spawn_pmc':
        return pmcSpawnIcon();
      case 'lock':
        return dotIcon('#d4b872', 10);
      case 'quest_objective':
        return taskIcon(false);
    }
    const leaf = mk.category ?? '';
    if (mk._chip === '撤离点')
      return extractIcon(leaf === 'PMC' ? '#34d399' : leaf === '转移点' ? '#c084fc' : '#fbbf24');
    if (mk._chip === 'BTR') return btrIcon();
    if (mk._chip === 'Boss 出生点') return bossIcon();
    if (mk._chip === EFT_PMC_SPAWN) return pmcSpawnIcon();
    if (mk._chip === EFT_TASKS) return taskIcon(false);
    if (leaf === '钥匙') return dotIcon('#d4b872', 10);
    if (leaf === '开关') return dotIcon('#60a5fa', 10);
    return dotIcon(color, 10);
  }

  eftPopup(mk) {
    const div = document.createElement('div');
    const task = mk.task_id ? data.tasksById[mk.task_id] : null;
    const imgs = (mk.image_urls ?? []).map(safePath).filter(Boolean).slice(0, 3);
    div.innerHTML = `<div class="p-title">${esc(mk.title)}</div>
      <div class="dim">${esc(mk.category_path || mk.category || '')}${task ? ` · ${esc(task.name)}` : ''}</div>
      ${mk.description ? `<div class="p-desc">${esc(mk.description)}</div>` : ''}
      ${imgs.length ? `<div class="p-actions">${imgs.map((u, i) => `<button class="btn" data-url="${EFT + u}">查看图片${imgs.length > 1 ? ` ${i + 1}` : ''}</button>`).join('')}</div>` : ''}
      ${task ? '<div class="p-actions"><button class="btn" data-a="detail">任务详情</button><button class="btn" data-a="guide">任务攻略</button></div>' : ''}`;
    for (const b of div.querySelectorAll('[data-url]'))
      b.onclick = () => bridge.send('openGuide', { url: b.dataset.url });
    if (task) {
      div.querySelector('[data-a=detail]').onclick = () => emit('openTask', task.id);
      div.querySelector('[data-a=guide]').onclick = () =>
        bridge.send('openGuide', { url: `${EFT}/task/${task.id}` });
    }
    return div;
  }

  buildEftMarkers() {
    for (const group of Object.values(this.groups)) group.remove();
    this.groups = {};
    for (const chip of this.chipList()) this.groups[chip.key] = L.layerGroup();
    mount(this);
    for (const mk of this.eft.markers) {
      if (mk._chip === EFT_TASKS || String(mk.floor_key ?? '1') !== this.eftFloor) continue;
      if (
        mk._chip === '撤离点' &&
        this.s2.some((r) => {
          const q = this.project(r.x.position);
          return q && Math.hypot(q[1] - mk.x, q[0] + mk.y) < 55;
        })
      )
        continue;
      this.eftMarker(mk)?.addTo(this.groups[mk._chip]);
    }
    // Supplement PMC spawns from tarkov.dev when eftarkov has none on this map
    for (const sp of this.eft._fallbackPmcSpawns ?? []) {
      if (String(sp.floor_key ?? '1') !== this.eftFloor) continue;
      const floorObj = this.eft.floors.find((f) => String(f.key) === this.eftFloor);
      L.marker(this.eftLatLng(sp), { icon: pmcSpawnIcon(), zIndexOffset: 350 })
        .bindTooltip(() => this.pmcSpawnTooltip(sp.world), {
          direction: 'top',
          className: 'mk-label-pmc',
          offset: [0, -11],
        })
        .bindPopup(
          () =>
            this.pmcSpawnPopup(sp.world, {
              source: '出生点 · PMC（来自 tarkov.dev 补充）',
              slots: sp.slots,
              floor: this.eft.floors.length > 1 ? floorObj?.name : '',
            }),
          { maxWidth: 280 },
        )
        .addTo(this.groups[EFT_PMC_SPAWN]);
    }
    this.buildTaskMarkers();
    this.applyLayerVisibility();
  }

  renderFloors(meta) {
    const box = $('#floor-chips');
    box.innerHTML = '';
    const layers = meta.layers ?? [];
    if (!layers.length) return;
    const make = (text, layer) => {
      const c = document.createElement('button');
      c.className = 'chip floor' + ((this.floor ?? null) === (layer ?? null) ? ' on' : '');
      c.textContent = text;
      c.addEventListener('click', () => {
        this.setFloor(layer, meta);
        this.renderFloors(meta);
      });
      box.appendChild(c);
    };
    make('地面', null);
    for (const layer of layers) make(floorName(layer.name), layer);
  }

  setFloor(layer, meta) {
    if (this.floorLayer) {
      this.floorLayer.remove();
      this.floorLayer = null;
    }
    if (this.svgEl) {
      for (const g of this.svgEl.querySelectorAll('.overlay-layer')) g.classList.remove('shown');
    }
    this.floor = layer;
    if (!layer) return;
    const g = layer.svgLayer && this.svgEl?.querySelector(`#${CSS.escape(layer.svgLayer)}`);
    if (g) {
      g.classList.add('shown');
    } else if (layer.tilePath) {
      const bounds = getBounds(meta.bounds);
      this.floorLayer = L.tileLayer(layer.tilePath, {
        tileSize: meta.tileSize ?? 256,
        bounds,
        maxNativeZoom: meta.maxZoom,
        maxZoom: Math.max(7, meta.maxZoom ?? 6),
        opacity: 0.95,
      }).addTo(this.lmap);
    }
  }

  buildMarkers(map) {
    const g = {};
    for (const l of LAYERS) g[l.key] = L.layerGroup();
    this.groups = g;

    mount(this);
    for (const ex of map.extracts ?? []) {
      if (!ex.position || replaced(ex, this.s2, map)) continue;
      const kind = ex.faction === 'pmc' ? 'pmc' : ex.faction === 'scav' ? 'scav' : 'shared';
      const color = LAYERS.find((l) => l.key === kind).color;
      const who = { pmc: 'PMC', scav: 'Scav', shared: 'PMC / Scav' }[kind];
      const sw = (ex.switches ?? [])
        .filter(Boolean)
        .map((s) => s.name)
        .join('、');
      const m = L.marker(pos(ex.position), { icon: extractIcon(color) })
        .bindTooltip(esc(ex.name), label(ex.name))
        .bindPopup(
          `<div class="p-title">${esc(ex.name)}</div><div class="dim">${who} 撤离点</div>${sw ? `<div class="p-desc">需要先拉开关：${esc(sw)}</div>` : ''}${ex.transferItem ? `<div class="p-desc">需要上交：${esc(itemName(ex.transferItem.item?.id ?? ex.transferItem.item))}</div>` : ''}`,
        );
      m.addTo(g[kind]);
      if (ex.outline?.length > 2) {
        L.polygon(ex.outline.map(pos), { color, weight: 1, fillOpacity: 0.12, interactive: false }).addTo(
          g[kind],
        );
      }
    }

    for (const stop of map.btrStops ?? []) {
      L.marker([stop.z, stop.x], { icon: btrIcon() })
        .bindTooltip(esc(stop.name), label(stop.name))
        .bindPopup(
          `<div class="p-title">${esc(stop.name)}</div><div class="dim">BTR 停车点：可以在这里叫 BTR 送你去其他站点</div>`,
        )
        .addTo(g.btr);
    }

    for (const tr of map.transits ?? []) {
      const target = data.mapsById[tr.map];
      L.marker(pos(tr.position), { icon: extractIcon('#c084fc') })
        .bindTooltip(esc(tr.description), label(tr.description))
        .bindPopup(
          `<div class="p-title">${esc(tr.description)}</div><div class="dim">地图转移点${target ? ` → ${esc(target.name)}` : ''}</div>`,
        )
        .addTo(g.transit);
    }

    const pmcSpawns = clusterPmcSpawns(map.spawns);
    this.pmcSpawnCount = pmcSpawns.length;
    for (const sp of pmcSpawns) {
      L.marker(pos(sp), { icon: pmcSpawnIcon(), zIndexOffset: 350 })
        .bindTooltip(() => this.pmcSpawnTooltip(sp), {
          direction: 'top',
          className: 'mk-label-pmc',
          offset: [0, -11],
        })
        .bindPopup(
          () =>
            this.pmcSpawnPopup(sp, {
              source: '出生点 · PMC（tarkov.dev）',
              slots: sp.slots,
            }),
          { maxWidth: 280 },
        )
        .addTo(g.spawn);
    }

    for (const boss of map.bosses ?? []) {
      if (NOT_BOSS.has(boss.mob)) continue;
      const kind = isBoss(boss.mob) ? 'boss' : 'enemy';
      const mob = data.mobs[boss.mob];
      const name = boss.mob === 'bossPovadyr' ? '引路人 · Povodyr' : (mob?.name ?? boss.mob);
      const chance = Math.round((boss.spawnChance ?? 0) * 100);
      for (const loc of boss.spawnLocations ?? []) {
        for (const p of loc.positions ?? []) {
          L.marker(pos(p), { icon: bossIcon(kind === 'boss' ? '#f43f5e' : '#fb7185') })
            .bindTooltip(`${esc(name)} ${chance}%`, {
              direction: 'top',
              offset: [0, -9],
              className: 's2-label',
            })
            .bindPopup(
              `<div class="p-title">${esc(name)}</div><div class="p-desc">刷新概率：${chance}%</div><div class="dim">刷新位置：${esc(loc.name)}（${Math.round((loc.chance ?? 0) * 100)}%）</div>`,
            )
            .addTo(g[kind]);
        }
      }
    }

    for (const lock of map.locks ?? []) {
      const keyId = lock.key?.id ?? lock.key;
      const keyName = itemName(keyId);
      L.marker(pos(lock.position), { icon: dotIcon('#d4b872', 9) })
        .bindTooltip(esc(keyName), { direction: 'top', className: 'mk-label', offset: [0, -6] })
        .bindPopup(
          `<div class="p-title">${esc(keyName)}</div><div class="dim">${lock.lockType === 'car' ? '车锁' : lock.lockType === 'container' ? '容器锁' : '门锁'}${lock.needsPower ? '，需要先通电' : ''}</div>`,
        )
        .addTo(g.locks);
    }

    for (const sw of map.switches ?? []) {
      L.marker(pos(sw.position), { icon: dotIcon('#60a5fa', 9) })
        .bindTooltip(esc(sw.name), { direction: 'top', className: 'mk-label', offset: [0, -6] })
        .addTo(g.switch);
    }

    for (const hz of map.hazards ?? []) {
      if (!(hz.outline?.length > 2)) continue;
      const sniper = hz.hazardType === 'sniper';
      const color = sniper ? '#f59e0b' : '#ef4444';
      const text = sniper ? 'Scav 狙击手覆盖区域' : hz.hazardType === 'minefield' ? '雷区' : '危险区';
      L.polygon(hz.outline.map(pos), {
        color,
        weight: 1.2,
        dashArray: '4 3',
        fillColor: color,
        fillOpacity: sniper ? 0.1 : 0.25,
      })
        .bindTooltip(text, { sticky: true })
        .addTo(sniper ? g.sniper : g.minefield);
    }

    this.taskMarkers = [];
    this.buildTaskMarkers();
    this.applyLayerVisibility();
  }

  /** Tasks shown on this map: active ones, plus available ones when ticked */
  visibleTasks() {
    const want = new Set(['active']);
    if (state.map.showAvailable) want.add('available');
    const onEft = new Set(
      this.engine === 'eft' ? this.eft.markers.map((m) => m.task_id).filter(Boolean) : [],
    );
    return data.tasks.filter(
      (t) =>
        (t.id === this.focusTask ||
          want.has(taskStatus(t)) ||
          (state.pins[t.id] && !['failed', 'complete', 'hidden'].includes(taskStatus(t)))) &&
        (taskMaps(t).has(this.mapId) || onEft.has(t.id)),
    );
  }

  buildTaskMarkers() {
    if (this.engine === 'eft') {
      this.buildEftTaskMarkers();
      return;
    }
    const group = this.groups.tasks;
    if (!group) return;
    group.clearLayers();
    this.taskMarkers = [];
    for (const task of this.visibleTasks()) {
      for (const obj of task.objectives) {
        if (objectiveDone(obj.id) && this.focusTask !== task.id) continue;
        if (this.focusTask === task.id && this.focusObj && obj.id !== this.focusObj) continue;
        for (const p of objectivePoints(obj, this.mapId)) {
          const focus = this.focusTask === task.id;
          const m = L.marker(pos(p), { icon: taskIcon(focus), zIndexOffset: focus ? 1750 : 500 })
            .bindTooltip(esc(task.name), label(task.name))
            .bindPopup(() => this.taskPopup(task, obj));
          m.addTo(group);
          this.taskMarkers.push({ taskId: task.id, objId: obj.id, marker: m });
          if (p.outline?.length > 2) {
            L.polygon(p.outline.map(pos), {
              color: '#fde047',
              weight: 1.5,
              dashArray: '5 4',
              fillOpacity: focus ? 0.25 : 0.1,
              interactive: false,
            }).addTo(group);
          }
        }
      }
    }
  }

  /** eftarkov task locations: shown for tasks in progress (and available ones when ticked) */
  buildEftTaskMarkers() {
    const group = this.groups[EFT_TASKS];
    this.taskMarkers = [];
    if (!group) return;
    group.clearLayers();
    const visible = new Set(this.visibleTasks().map((t) => t.id));
    for (const mk of this.eft.markers) {
      if (mk._chip !== EFT_TASKS || String(mk.floor_key ?? '1') !== this.eftFloor) continue;
      if (mk.task_id && !visible.has(mk.task_id) && this.focusTask !== mk.task_id) continue;
      const m = this.eftMarker(mk);
      if (!m) continue;
      if (mk.task_id && mk.task_id === this.focusTask && m.setIcon)
        m.setIcon(taskIcon(true)).setZIndexOffset(1000);
      m.addTo(group);
      if (mk.task_id) this.taskMarkers.push({ taskId: mk.task_id, marker: m });
    }
  }

  taskPopup(task, obj) {
    const div = document.createElement('div');
    const trader = data.tradersById[task.trader];
    div.innerHTML = `<div class="p-title">${esc(task.name)}</div>
      <div class="dim">${esc(traderName(trader))} · ${obj.optional ? '可选目标' : '目标'}</div>
      <div class="p-desc">${esc(obj.description)}</div>
      <div class="p-actions">
        <button class="btn" data-a="detail">任务详情</button>
        <button class="btn" data-a="guide">攻略</button>
        <button class="btn primary" data-a="done">目标完成</button>
      </div>`;
    div.querySelector('[data-a=detail]').onclick = () => emit('openTask', task.id);
    div.querySelector('[data-a=guide]').onclick = () =>
      bridge.send('openGuide', { url: `https://www.eftarkov.com/task/${task.id}` });
    div.querySelector('[data-a=done]').onclick = () => {
      setObjectiveDone(obj.id, true);
      this.lmap.closePopup();
    };
    return div;
  }

  renderTasks() {
    if (this.readyMap && this.readyMap !== this.mapId) return;
    this.buildTaskMarkers();
    const list = $('#map-task-list');
    const tasks = this.visibleTasks();
    const cntEl = $('#map-task-count');
    if (cntEl) cntEl.textContent = tasks.length + ' · 浏览 ›';
    list.onclick = (e) => {
      if (e.target.closest('[data-browse]')) emit('browseMap', this.mapId);
    };
    if (!tasks.length) {
      const choices = data.tasks.filter(
        (t) => taskMaps(t).has(this.mapId) && !['hidden', 'complete', 'failed'].includes(taskStatus(t)),
      );
      list.innerHTML = `<div class="qsuggest"><div>还未追踪本图任务</div><small>收藏或标记进行中，即可在这里查看。</small>${choices
        .filter((t) => t.season)
        .map((t) => `<button data-offer="${t.id}"><span>UN</span>${esc(t.name)}　›</button>`)
        .join('')}<button data-browse>浏览本图任务　›</button></div>`;
      for (const b of list.querySelectorAll('[data-offer]'))
        b.onclick = () => emit('openTask', b.dataset.offer);
      return;
    }
    tasks.sort(
      (a, b) =>
        Number(b.id === this.focusTask) - Number(a.id === this.focusTask) ||
        (taskStatus(a) === 'active' ? 0 : 1) - (taskStatus(b) === 'active' ? 0 : 1) ||
        a.name.localeCompare(b.name),
    );
    list.innerHTML = '';
    for (const task of tasks) {
      const st = taskStatus(task);
      const trader = data.tradersById[task.trader];
      const objs = task.objectives.filter(
        (o) => !o.maps?.length || o.maps.includes(this.mapId) || objectivePoints(o, this.mapId).length,
      );
      const div = document.createElement('div');
      div.className = 'map-task' + (this.focusTask === task.id ? ' focus' : '');
      div.innerHTML = `<div class="t-name">${esc(task.name)}<span class="pill ${st}">${STATUS_TEXT[st]}</span><button class="qdetail">详情 ›</button></div>
        <div class="t-sub">${esc(traderName(trader))}${task.kappaRequired ? ' · Kappa' : ''}</div>
        <ul>${objs.map((o) => `<li class="${objectiveDone(o.id) ? 'done' : ''} ${objectivePoints(o, this.mapId).length ? 'onmap' : ''}">${esc(o.description)}${o.count > 1 ? ' · ' + (objectiveDone(o.id) ? o.count : state.totals[o.id] || 0) + '/' + o.count : ''}${o.optional ? '（可选）' : ''}</li>`).join('')}</ul>`;
      div.addEventListener('click', () => this.focus(task.id));
      div.querySelector('.qdetail').onclick = (e) => {
        e.stopPropagation();
        emit('openTask', task.id);
      };
      list.appendChild(div);
    }
  }

  focus(taskId, force = false, oid = null) {
    this.focusObj = oid;
    this.focusTask = !force && this.focusTask === taskId ? null : taskId;
    this.renderTasks();
    if (!this.focusTask) return;
    const taskLayer = this.engine === 'eft' ? EFT_TASKS : 'tasks';
    if (!this.layerOn(taskLayer)) {
      this.setLayer(taskLayer, true);
      this.renderChips();
      this.applyLayerVisibility();
    }
    if (this.engine === 'eft' && !this.taskMarkers.some((m) => m.taskId === taskId)) {
      const other = this.eft.markers.find((m) => m.task_id === taskId);
      if (other) {
        this.setEftFloor(String(other.floor_key ?? '1'));
        this.renderTasks();
      }
    }
    let pts = this.taskMarkers.filter((m) => m.taskId === taskId).map((m) => m.marker.getLatLng());
    if (this.engine === 'eft' && oid && this.eft?.calibration) {
      const obj = data.tasksById[taskId]?.objectives.find((o) => o.id === oid);
      if (obj) {
        const points = objectivePoints(obj, this.mapId)
          .map((p) => this.project(p))
          .filter(Boolean);
        if (points.length) pts = points;
      }
    }
    $('#map-task-list').scrollTop = 0;
    this.lmap.stop();
    if (pts.length === 1) {
      const z = Math.min(
        this.lmap.getMaxZoom(),
        Math.max(this.lmap.getZoom(), this.engine === 'eft' ? 0 : 4),
      );
      const center = this.lmap.unproject(
        this.lmap.project(pts[0], z).add([state.map.panelOpen === false ? 0 : 158, -30]),
        z,
      );
      this.lmap.setView(center, z, { animate: false });
    } else if (pts.length > 1)
      this.lmap.fitBounds(L.latLngBounds(pts).pad(0.2), {
        animate: false,
        paddingTopLeft: [40, 105],
        paddingBottomRight: [state.map.panelOpen === false ? 30 : 345, 45],
      });
    else
      this.hint(
        data.tasksById[taskId]?.manual ? '暂无精确坐标，请按右侧地标说明查找' : '此任务在本图暂无具体坐标',
        3500,
      );
  }

  finishJump() {
    const q = this.jump;
    if (!q || this.readyMap !== q.target) return;
    this.jump = null;
    this.focus(q.taskId, true, q.objId);
  }
  showTaskOnMap(taskId, mapId, objId) {
    const t = data.tasksById[taskId];
    if (!t) return;
    const target = mapId ?? [...taskMaps(t)].find((k) => data.mapsById[k]);
    if (!target) return;
    state.map.panelOpen = true;
    this.syncPanelState();
    $('#map-panel').classList.remove('collapsed');
    save();
    this.jump = { taskId, target, objId };
    this.show(target);
    this.finishJump();
  }

  // ---------- raid & position ----------

  /** Game X/Z -> map lat/lng for the current engine (null when it can't be placed) */
  project(p) {
    if (this.engine === 'eft') {
      const q = worldToMap(this.eft?.calibration, p.x, p.z);
      return q ? [-q.y, q.x] : null;
    }
    return [p.z, p.x];
  }

  unproject(ll) {
    if (this.engine === 'eft') return mapToWorld(this.eft?.calibration, ll.lng, -ll.lat);
    return { x: ll.lng, z: ll.lat };
  }

  onRaid(raid) {
    this.raid = raid;
    const map = data.mapsByNameId[(raid.location ?? '').toLowerCase()];
    this.raidMapId = map?.id ?? null;
    if (map) {
      this.trail[map.id] = [];
      delete this.positions[map.id];
    }
    for (const b of $('#map-tabs').children) b.classList.toggle('raid', b.dataset.id === this.raidMapId);
    if (map && state.settings.autoSwitchMap && data.ready) this.show(map.id);
    this.updateStatus();
  }

  /** The game was restarted: the last raid is over */
  clearRaid() {
    this.raid = null;
    this.raidMapId = null;
    for (const b of $('#map-tabs').children) b.classList.remove('raid');
    this.updateStatus();
  }

  /** The detected raid, unless it is so old that it can't be the one being played */
  currentRaidMapId() {
    const started = this.raid?.time ? Date.parse(this.raid.time.replace(' ', 'T')) : NaN;
    if (Number.isFinite(started) && Date.now() - started > 3 * 3600 * 1000) return null;
    return this.raidMapId;
  }

  onPosition(p) {
    const target = this.currentRaidMapId() ?? this.mapId;
    if (!target) return;
    if (target !== this.mapId && state.settings.autoSwitchMap) this.show(target);
    this.positions[target] = p;
    (this.trail[target] ??= []).push(p);
    if (this.trail[target].length > 30) this.trail[target].shift();
    if (target === this.mapId) {
      if (this.engine === 'eft' && this.eft?.calibration) {
        this.setEftFloor(floorFor(this.eft.calibration, this.eftFloorKeys, p.x, p.y, p.z));
      }
      this.drawPlayer();
      const ll = this.project(p);
      if (state.map.follow && this.lmap && ll) this.lmap.panTo(ll);
    }
    this.updateStatus();
  }

  drawPlayer() {
    const group = this.groups.player;
    if (!group) return;
    group.clearLayers();
    const p = this.positions[this.mapId];
    if (!p) {
      this.hint(
        this.mapId === this.raidMapId || !this.raidMapId
          ? '游戏中按截图键（默认 PrtSc）即可定位当前位置与朝向'
          : '',
      );
      return;
    }
    const here = this.project(p);
    if (!here) {
      this.hint('这张图还没有坐标校准，暂无法显示你的位置');
      return;
    }
    this.hint('');
    const trail = (this.trail[this.mapId] ?? []).map((q) => this.project(q)).filter(Boolean);
    if (trail.length > 1)
      L.polyline(trail, {
        color: '#ffffff',
        weight: 2,
        opacity: 0.4,
        dashArray: '3 5',
        interactive: false,
      }).addTo(group);

    // Heading: Unity forward vector (0,0,1) rotated by the screenshot's quaternion, projected onto the map
    const { qx: x, qy: y, qz: z, qw: w } = p;
    const fx = 2 * (x * z + w * y),
      fz = 1 - 2 * (x * x + y * y);
    const a = this.lmap.latLngToLayerPoint(here);
    const b = this.lmap.latLngToLayerPoint(this.project({ x: p.x + fx * 10, z: p.z + fz * 10 }) ?? here);
    const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 90;
    L.marker(here, { icon: playerIcon(deg), zIndexOffset: 2000, interactive: false })
      .bindTooltip('你的位置', label('你的位置'))
      .addTo(group);
  }

  hint(text, ms) {
    const el = $('#map-hint');
    el.textContent = text;
    clearTimeout(this._hintTimer);
    if (ms) this._hintTimer = setTimeout(() => this.drawPlayer(), ms);
  }

  updateStatus() {
    const parts = [];
    const p = this.positions[this.mapId];
    if (p)
      parts.push(
        `<span class="sb-item">位置 <b class="coord-label">${p.x.toFixed(1)}, ${p.z.toFixed(1)}</b> <span class="muted">Y ${p.y.toFixed(1)} · ${esc(p.time)}</span></span>`,
      );
    const m = this.mouse && this.unproject(this.mouse);
    if (m)
      parts.push(
        `<span class="sb-item">指针 <b class="coord-label">${m.x.toFixed(1)}, ${m.z.toFixed(1)}</b></span>`,
      );
    parts.push(
      `<span class="sb-pill">${this.engine === 'eft' ? 'eftarkov' : metaFor(data.mapsById[this.mapId])?.grid ? '末路 · 坐标图' : 'tarkov.dev'}</span>`,
    );
    if (this.raid) {
      const map = data.mapsByNameId[(this.raid.location ?? '').toLowerCase()];
      parts.push(
        `<span class="sb-pill live">本局 ${esc(map?.name ?? this.raid.location)}${this.raid.mode ? ` · ${this.raid.mode === 'pve' ? 'PVE' : this.raid.mode === 'regular' ? 'PVP' : 'PVPS'}` : ''}</span>`,
      );
      if (this.raid.ip)
        parts.push(`<span class="sb-item">服务器 <b class="coord-label">${esc(this.raid.ip)}</b></span>`);
      if (this.raid.raidId)
        parts.push(`<span class="sb-item">战局 <b class="coord-label">${esc(this.raid.raidId)}</b></span>`);
      if (this.raid.time)
        parts.push(`<span class="sb-item">开局 <b>${esc(this.raid.time.slice(11))}</b></span>`);
    } else {
      parts.push('<span class="sb-item muted">等待进图…</span>');
    }
    const followId = 'follow-toggle';
    parts.push(
      `<label class="switch-inline" style="margin-left:auto"><input type="checkbox" id="${followId}" ${state.map.follow ? 'checked' : ''}><span class="switch-track"></span><span>定位自动居中</span></label>`,
    );
    $('#map-status').innerHTML = parts.join('');
    $(`#${followId}`).onchange = (e) => {
      state.map.follow = e.target.checked;
      save();
    };
  }

  resize() {
    this.lmap?.invalidateSize({ animate: false, pan: false });
    if (this.deferFit && this.lmap?.getSize().x) {
      this.deferFit = false;
      this.show(this.mapId, true);
    }
  }
}
