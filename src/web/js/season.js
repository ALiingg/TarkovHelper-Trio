import { esc } from './util.js';
import { itemName, data } from './data.js';
const L = window.L;
// Stable localization keys from json.tarkov.dev/pvp-season/maps, not translated strings.
// Rules: EFT 1.4.0.0 + https://outputlag.com/guides/tarkov-season-2-extracts-gps/
const car = 'UN 载具',
  un = 'UN 撤离',
  fresh = '新撤离',
  change = '条件变化';
const tables = {
  customs: {
    ex_customs_pmc_auto_UN: [car, '宿舍'],
    ex_customs_pmc_crossroads: [un, '检查站', '原十字路口'],
    ex_customs_pmc_trailerpark: [change, '拖车停车场', '携带 GPS'],
    ex_customs_pmc_zb1011: [change, 'ZB-1011', '对局后段开放'],
    ex_customs_pmc_rail_milbase: [change, '通往储备站的铁路', '单人 · 开局约 10 分钟后'],
  },
  woods: {
    'South V-Ex_UN': [car, '大桥'],
    'UN Roadblock': [un, '南部路障'],
    'un-sec_vent': [fresh, '废弃 UN 哨站', '与原北部路障同址 · 条件待确认'],
    woods_swimmer_exit: [fresh, '村庄浅滩', '条件待确认'],
    Outskirts: [change, '郊区', '携带 GPS'],
    'ZB-016': [change, 'ZB-016', '对局后段开放'],
    'RUAF Gate': [change, 'RUAF 大门', '延迟开放 · 单人限制待确认'],
  },
  lighthouse: {
    'V-Ex_light_UN': [car, '通往储备站'],
    Nothern_Checkpoint: [un, '北部检查站'],
    Shorl_free_vent: [fresh, '通往海岸线的通道', '不带背包 · 与原海岸线路口同址'],
    Coastal_South_Road: [change, '南部大路', '延迟开放'],
    EXFIL_Train: [change, '装甲列车', '延迟开放'],
  },
  shoreline: {
    'Shorl_V-Ex_UN': [car, '北方公路'],
    'Road to Customs': [un, '检查站', '原通往海关的路'],
    Tunnel: [change, '隧道', '智力 7 级'],
    Road_at_railbridge: [change, '铁路桥', '开局约 10 分钟后 · 单人限制待确认'],
    'Pier Boat': [change, '码头的船', '延迟开放'],
  },
  interchange: {
    ex_interchange_pmc_auto_UN: [car, '发电站'],
    ex_interchange_pmc_emercom: [un, '检查站', '原 EMERCOM 检查站'],
    ex_interchange_pmc_north_vent: [fresh, '路边管道', '单人 · 不带背包'],
    ex_interchange_pmc_southwest: [fresh, '通往铁路的出口', '条件待确认'],
    ex_interchange_pmc_railway: [change, '铁路撤离点', '开局约 15 分钟后'],
  },
  'streets-of-tarkov': {
    E7_car_UN: [car, '滨海大道'],
    E7: [un, '展览馆检查站'],
    E2_vent: [change, '污水河', '不带背包'],
    E1: [change, '升降梯', '延迟开放'],
    E4: [change, '坠机现场', '延迟开放'],
  },
  'ground-zero': {
    Sandbox_VExit_UN: [car, '警方封锁线'],
    ex_groundzero_pmc_underground_vent: [fresh, '肉车舱口', '不带背包 · 单人限制待确认'],
    Nakatani_stairs_free_exit: [change, '中谷地下室楼梯', '耐力 5 级'],
    Unity_free_exit: [change, 'EMERCOM 检查站', '开局约 15 分钟后'],
  },
  'end-of-the-line': { eol_water_exit: [fresh, '淹水地下室'], secret_note_povod: [fresh, '引路人小径'] },
};
export const seasonLayers = [
  { key: 's2un', name: 'UN 撤离', color: '#52c7ff' },
  { key: 's2new', name: '新撤离', color: '#67efc4' },
  { key: 's2rule', name: '条件变化', color: '#ffd081' },
];
const same = (a, b) => Math.hypot(a.x - b.x, a.z - b.z) < 1.2 && Math.abs(a.y - b.y) < 2;
export function prepare(map) {
  if (data.mode !== 'pvp-season') return [];
  const rows = [],
    table = tables[map.normalizedName] ?? {};
  for (const x of map.extracts ?? []) {
    if (x.faction === 'scav' || !x.position) continue;
    const spec = table[x.rawKey];
    if (!spec) continue;
    const [tag, title, note] = spec,
      vehicle = tag === car,
      isUn = vehicle || tag === un;
    const cost = x.transferItem?.item === '569668774bdc2da2298b4568' ? x.transferItem.count : null;
    const req = [
      isUn ? 'UN 非敌对' : '',
      vehicle ? (cost ? `€${cost}` : '需欧元 · 金额待确认') : '',
      note,
      !vehicle && x.transferItem ? '需上交 ' + itemName(x.transferItem.item) : '',
      map.normalizedName === 'end-of-the-line' ? `高度 Y ${x.position.y.toFixed(1)}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    rows.push({ x, tag, title, req, group: isUn ? 0 : tag === fresh ? 1 : 2, vehicle });
  }
  return rows.sort((a, b) => a.group - b.group || Number(b.vehicle) - Number(a.vehicle));
}
export function replaced(ex, rows, map) {
  if (data.mode !== 'pvp-season') return false;
  if (map.normalizedName === 'ground-zero' && ['UN Roadblock', 'Exit_E10_coop'].includes(ex.rawKey))
    return true; // out-of-map copies from Woods / Streets
  return rows.some((r) => r.x === ex || (ex.faction !== 'scav' && same(r.x.position, ex.position)));
}
export function chipsFor(rows) {
  return seasonLayers
    .map((l, i) => ({ ...l, count: rows.filter((r) => r.group === i).length }))
    .filter((l) => l.count);
}
export function mount(view) {
  const box = document.getElementById('s2-exits'),
    rows = view.s2;
  box.replaceChildren();
  if (data.mode !== 'pvp-season') return;
  if (data.mapsById[view.mapId]?.normalizedName === 'ground-zero-21') {
    const b = document.createElement('button');
    b.className = 's2-head';
    b.textContent = '21+ 赛季点位未确认 · 查看普通中心区 ↗';
    b.onclick = () => view.show(data.mapsByNameId.sandbox.id);
    box.append(b);
  }
  if (!rows.length) return;
  const head = document.createElement('button');
  head.className = 's2-head';
  head.innerHTML = `<b>赛季撤离</b><span>${rows.length} 处</span><i>收起 ▴</i>`;
  const list = document.createElement('div');
  list.className = 's2-list';
  head.onclick = () => {
    list.hidden = !list.hidden;
    head.querySelector('i').textContent = list.hidden ? '展开 ▾' : '收起 ▴';
  };
  box.append(head, list);
  for (const layer of seasonLayers) view.groups[layer.key] = L.layerGroup();
  for (const r of rows) {
    const layer = seasonLayers[r.group],
      { x, tag, title, req } = r,
      ll = view.project(x.position);
    const line = document.createElement('button');
    line.className = 's2-row';
    line.style.setProperty('--tone', layer.color);
    line.innerHTML = `<span>${esc(tag)}</span><div><b>${esc(title)}</b><small>${esc(req || '条件待确认')}</small></div><i>⌖</i>`;
    line.title = x.enTitle + ' · ' + req;
    list.append(line);
    if (!ll) {
      line.disabled = true;
      line.title = '该底图缺少校准，请切换至 tarkov.dev';
      continue;
    }
    const icon = L.divIcon({
      className: 's2-pin',
      iconSize: [24, 24],
      iconAnchor: [12, 12],
      html: `<b style="--tone:${layer.color}">${r.vehicle ? '€' : r.group === 0 ? 'UN' : r.group === 1 ? '新' : '!'}</b>`,
    });
    const marker = L.marker(ll, { icon, zIndexOffset: 1300 }).addTo(view.groups[layer.key]);
    const subtitle = x.enTitle || x.name;
    marker.bindTooltip(esc((r.vehicle ? 'UN · ' : r.group === 0 ? 'UN ' : '') + title), {
      permanent: r.group !== 2,
      direction: 'top',
      offset: [0, -12],
      className: 's2-label s2-c' + r.group,
    });
    marker.bindPopup(
      () =>
        `<div class="p-title">${esc(tag)} · ${esc(title)}</div><div class="dim">${esc(subtitle)}</div><div class="p-desc">${esc(req || '条件待确认')}</div><div class="p-meta">X ${x.position.x.toFixed(1)}　Y ${x.position.y.toFixed(1)}　Z ${x.position.z.toFixed(1)}</div><div class="dim">社区资料 · 以本局撤离列表和实际费用为准</div>`,
      { autoPanPaddingTopLeft: [36, 140], autoPanPaddingBottomRight: [350, 60] },
    );
    line.onclick = () => {
      if (!view.layerOn(layer.key)) {
        view.setLayer(layer.key, true);
        view.renderChips();
        view.applyLayerVisibility();
      }
      const m = view.lmap,
        z = Math.min(m.getMaxZoom(), Math.max(m.getZoom(), view.engine === 'eft' ? 0 : 3.5));
      const center = m.unproject(m.project(ll, z).add([145, -32]), z);
      m.setView(center, z, { animate: false });
      marker.openPopup();
    };
  }
  const foot = document.createElement('div');
  foot.className = 's2-note';
  foot.textContent = '点选定位 · 条件及费用以本局为准';
  list.append(foot);
}
export function grid(view, meta) {
  const m = view.lmap;
  const [[x1, z1], [x2, z2]] = meta.bounds;
  const lines = L.layerGroup().addTo(m);
  for (let x = -200; x <= 125; x += 25)
    for (const vertical of [true, false]) {
      if (!vertical && x < z1) continue;
      L.polyline(
        vertical
          ? [
              [z1, x],
              [z2, x],
            ]
          : [
              [x, x1],
              [x, x2],
            ],
        {
          interactive: false,
          color: x === 0 ? '#6496ad' : '#395769',
          weight: x === 0 ? 1.5 : 1,
          opacity: 0.64,
        },
      ).addTo(lines);
    }
  for (let z = 150; z < z2; z += 25)
    L.polyline(
      [
        [z, x1],
        [z, x2],
      ],
      { color: '#395769', opacity: 0.64, weight: 1, interactive: false },
    ).addTo(lines);
  for (let n = -200; n <= 225; n += 50) {
    for (const [pos, txt] of [
      [[0, n], 'X ' + n],
      [[n, 0], 'Z ' + n],
    ])
      if (n && pos[0] >= z1 && pos[0] <= z2 && pos[1] >= x1 && pos[1] <= x2)
        L.marker(pos, {
          interactive: false,
          icon: L.divIcon({ className: 'grid-caption', html: txt, iconSize: [52, 14] }),
        }).addTo(lines);
  }
  const msg = L.control({ position: 'bottomright' });
  msg.onAdd = () => {
    const el = L.DomUtil.create('div', 's2-grid');
    el.textContent = '末路 · 坐标示意　每格 25 m　楼层叠加，非室内路线图';
    return el;
  };
  msg.addTo(m);
}
