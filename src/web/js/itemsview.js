// Item lookup: flea and trader prices, and which unfinished tasks still need the item
import { $, bridge, debounce, emit, esc, money, norm, on } from './util.js';
import { data, traderName } from './data.js';
import { state, taskStatus, objectiveDone } from './state.js';

const ITEM_OBJECTIVES = new Set(['giveItem', 'findItem', 'plantItem']);
const MAX_RESULTS = 120;

export class ItemsView {
  constructor() {
    this.query = '';
    $('#item-search').addEventListener(
      'input',
      debounce((e) => {
        this.query = norm(e.target.value);
        this.render();
      }, 150),
    );
    $('#item-needed').addEventListener('change', () => this.render());
    on('dataReady', () => this.onData());
    on('progress', () => data.ready && this.render());
  }

  onData() {
    this.list = Object.values(data.items).filter((i) => !i.types?.includes('preset'));
    this.index = new Map(this.list.map((i) => [i.id, norm(`${i.name} ${i.shortName} ${i.normalizedName}`)]));
    this.render();
  }

  /** item id -> [{task, obj, count}] for tasks that are not finished yet */
  neededBy() {
    const map = new Map();
    for (const t of data.tasks) {
      const st = taskStatus(t);
      if (st === 'complete' || st === 'failed' || st === 'hidden') continue;
      for (const o of t.objectives) {
        if (!ITEM_OBJECTIVES.has(o.type) || objectiveDone(o.id)) continue;
        const items = [o.item?.id ?? o.item, ...(o.items ?? [])].filter(Boolean);
        if (items.length > 6) continue;
        if (
          o.type === 'findItem' &&
          t.objectives.some((x) => x.type === 'giveItem' && (x.items ?? []).some((i) => items.includes(i)))
        )
          continue;
        for (const id of items) {
          if (!map.has(id)) map.set(id, []);
          map
            .get(id)
            .push({ task: t, obj: o, count: Math.max(0, (o.count ?? 1) - (state.totals[o.id] || 0)) });
        }
      }
    }
    return map;
  }

  render() {
    if (!data.ready) return;
    const needed = this.neededBy();
    const onlyNeeded = $('#item-needed').checked;
    let list = this.list;
    if (onlyNeeded) list = list.filter((i) => needed.has(i.id));
    if (this.query) list = list.filter((i) => this.index.get(i.id).includes(this.query));
    else if (!onlyNeeded) {
      $('#item-summary').textContent = `共 ${this.list.length} 件物品 · 任务还需要 ${needed.size} 种`;
      $('#item-list').innerHTML = `<div class="empty-state" style="grid-column:1/-1">
        <div class="empty-title">快速查询跳蚤价格与任务需求</div>
        <div class="empty-sub">输入中文名、简称或英文名开始搜索，或打开上方「只看未完成任务需要的物品」</div>
      </div>`;
      return;
    }
    const q = this.query;
    list = [...list].sort((a, b) => {
      const sa =
        norm(a.shortName) === q || norm(a.name) === q ? 0 : this.index.get(a.id).startsWith(q) ? 1 : 2;
      const sb =
        norm(b.shortName) === q || norm(b.name) === q ? 0 : this.index.get(b.id).startsWith(q) ? 1 : 2;
      return sa - sb || (b.avg24hPrice ?? 0) - (a.avg24hPrice ?? 0);
    });
    $('#item-summary').textContent =
      `找到 ${list.length} 件${list.length > MAX_RESULTS ? `，显示前 ${MAX_RESULTS} 件` : ''}`;
    $('#item-list').innerHTML =
      list
        .slice(0, MAX_RESULTS)
        .map((i) => this.card(i, needed.get(i.id)))
        .join('') || '<div class="empty" style="grid-column:1/-1">没有匹配的物品</div>';
    for (const a of document.querySelectorAll('#item-list [data-task]'))
      a.addEventListener('click', () => emit('openTask', a.dataset.task));
    for (const a of document.querySelectorAll('#item-list [data-url]'))
      a.addEventListener('click', () => bridge.send('openGuide', { url: a.dataset.url }));
  }

  card(i, needs) {
    const slots = (i.width ?? 1) * (i.height ?? 1);
    const best = [...(i.sellToTrader ?? [])].sort((a, b) => (b.priceRUB ?? 0) - (a.priceRUB ?? 0))[0];
    const flea = i.avg24hPrice || i.lastLowPrice;
    const perSlot = !i.types?.includes('noFlea') && flea ? flea / slots : 0;
    const buy = (i.buyFromTrader ?? []).filter((b) => b.priceRUB).sort((a, b) => a.priceRUB - b.priceRUB)[0];
    const fleaBan = i.types?.includes('noFlea');
    const needHtml = needs?.length
      ? `<div class="need">任务还需：${needs.map((n) => `<a data-task="${n.task.id}">${esc(n.task.name)}</a> ×${n.count}${n.obj.foundInRaid ? '（带勾）' : ''}`).join('，')}</div>`
      : '';
    return `<div class="item-card">
      <div class="i-thumb"><img loading="lazy" src="${esc(i.iconLink ?? '')}" alt=""></div>
      <div style="min-width:0;flex:1">
        <div class="i-name">${esc(i.name)}</div>
        <div class="i-short">${esc(i.shortName)} · ${slots} 格${i.weight ? ` · ${i.weight} kg` : ''}</div>
        <div class="prices">
          <span>${i.avg24hPrice ? '跳蚤均价' : i.lastLowPrice ? '最近低价' : '跳蚤市场'}</span><span>${fleaBan ? '<span class="muted">禁售</span>' : `<b>${money(flea)}</b>`}${perSlot && slots > 1 ? `<span class="per-slot ${perSlot >= 20000 ? 'high' : ''}">${money(perSlot)}/格</span>` : ''}</span>
          <span>卖给商人</span><span>${best ? `${money(best.priceRUB)} <span class="muted">${esc(traderName(data.tradersById[best.trader]))}</span>` : '<span class="muted">—</span>'}</span>
          ${buy ? `<span>商人购买</span><span>${money(buy.priceRUB)} <span class="muted">${esc(traderName(data.tradersById[buy.trader]))} ${buy.minTraderLevel ?? ''}级</span></span>` : ''}
        </div>
        ${needHtml}
        <div class="i-links">${i.link ? `<a data-url="${esc(i.link)}">tarkov.dev ↗</a>` : ''}${i.wikiLink ? `<a data-url="${esc(i.wikiLink)}">Wiki ↗</a>` : ''}</div>
      </div>
    </div>`;
  }
}
