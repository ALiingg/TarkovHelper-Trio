// Manual notebook, distinct local IDs. No speculative coordinates or invented game IDs.
import { extra } from './gates.js';
const source = 'https://outputlag.com/guides/tarkov-untar-control-tasks/';
const rows = [
  [
    'Peace Begins with Me',
    '和平从我开始',
    '01',
    8000,
    '先在美商处购买 UN 无线电并装入特殊槽。击杀后等调查结束再靠近哨卡。工厂和储备站不计入。',
    [
      [
        '在指定的七张地图累计击杀 Scav',
        'ground-zero interchange streets-of-tarkov customs woods shoreline lighthouse',
        5,
      ],
    ],
  ],
  [
    'Lay the Cable',
    '铺设电缆',
    '02',
    13000,
    '准备 4 件电子元件或能源物品，每处放 1 件。可带电线或电池。进入提示范围后保持不动直到读条结束。',
    [
      ['海关 · 新加油站附近山坡，观察哨铁皮屋内高柜旁的地面', 'customs'],
      ['海关 · 原十字路口的联合国检查站，左侧岗亭的文件柜旁', 'customs'],
      ['立交桥 · 商场南侧营地，绿色帐篷背后的白桌纸箱处', 'interchange'],
      ['立交桥 · 通往海关的转移点，蓝墙边敞篷卡车旁的桌子', 'interchange'],
    ],
  ],
  [
    'Rerouting',
    '重新规划路线',
    '03',
    0,
    '从森林北部废弃检查站附近的车队开始找。建议先完成击杀，再带报告撤离。',
    [
      ['找到联合国机动分队的情报报告', 'woods'],
      ['向美商上交报告', 'woods'],
      ['在森林击杀目标', 'woods', 10],
    ],
  ],
  [
    'Decapitate the Hydra',
    '斩首行动',
    '04 A',
    0,
    '角色达到 15 级并完成此任务后，查看赛季奖励中的 UN 弹药箱交易。',
    [['击杀任意 Boss', '', 3]],
  ],
  [
    'In and Out',
    '快进快出',
    '04 B',
    0,
    '留好两组储备站仓库钥匙，各选一把。撤离前核实局内转移条件。',
    [
      ['在 PSP 仓库间的储物柜放置 RB-PSP1 或 RB-PSP2', 'reserve'],
      ['在 PSV2 仓库旁的黄色叉车放置 RB-PSV1 或 RB-PSV2', 'reserve'],
      ['存活并从通往森林的出口离开', 'reserve'],
    ],
  ],
  [
    'Reshaping the Market',
    '重塑市场',
    '全服',
    0,
    '全服合作解锁跳蚤市场，独立于个人任务链。下方只记录自己的参与情况，全服进度以游戏为准。',
    [['向美商提交远征燃料罐或金属燃料罐', '']],
  ],
];
export function supplement(tasks, maps) {
  for (const t of Object.values(tasks)) {
    const d = extra[t.id];
    if (!d) continue;
    if (d.ll && !t.traderRequirements?.length)
      t.traderRequirements = [
        { requirementType: 'level', trader: d.ll[0], value: d.ll[1], compareMethod: '>=' },
      ];
    if (d.pool && !t.otherRequirements?.length)
      t.otherRequirements = [
        { type: 'globalVariable', variableId: d.pool[0], compareMethod: '>=', value: d.pool[1] },
      ];
    t.chapter = d.chapter;
  }
  const ids = [];
  const pk =
    Object.values(tasks).find((t) => t.normalizedName === 'peacekeeping-mission')?.trader ??
    '5935c25fb3acc3127c3d8cd9';
  for (const [i, [en, name, num, xp, note, objs]] of rows.entries()) {
    const slug = en.toLowerCase().replaceAll(' ', '-');
    const found = Object.values(tasks).find(
      (t) => t.normalizedName?.replace(/^untar-control-/, '').replace(/-+$/, '') === slug,
    );
    const id = found?.id ?? 's2-' + slug;
    ids.push(id);
    const season = { en, num, note, source, rank: i, provisional: i >= 2 && i <= 4 };
    if (found) {
      found.season = season;
      continue;
    }
    tasks[id] = {
      id,
      trader: pk,
      season,
      manual: true,
      name,
      normalizedName: slug,
      experience: xp,
      factionName: 'Any',
      minPlayerLevel: 0,
      taskRequirements: i === 1 ? [{ task: ids[0], status: ['complete'] }] : [],
      failConditions: i === 5 ? [] : [{ description: '不要攻击 UNTAR 维和人员，遭到警告时先远离。' }],
      objectives: objs.map(([description, keys, count], j) => ({
        id: id + '-' + j,
        type: 'note',
        description,
        count,
        maps: maps.filter((m) => keys.split(' ').includes(m.normalizedName)).map((m) => m.id),
      })),
    };
  }
}
