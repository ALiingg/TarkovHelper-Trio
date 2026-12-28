import { pools } from './gates.js';
// Task guide: list with filters, details with objectives, chain, keys, rewards and the eftarkov.com guide
import { $, $$, bridge, debounce, emit, esc, norm, on, toast } from './util.js';
import { data, itemIcon, itemName, objectivePoints, taskMaps, traderName } from './data.js';
import {
  STATUS_TEXT,
  gates,
  chainPlan,
  saveNow,
  completeWithPrereqs,
  objectiveDone,
  save,
  setObjectiveDone,
  setTaskStatus,
  state,
  taskStatus,
} from './state.js';

const guideUrl = (id) => `https://www.eftarkov.com/task/${id}`;

export class TasksView {
  constructor() {
    this.selected = null;
    this.searchText = '';
    this.scope = 'all';
    const change = (k, v) => {
      state.taskFilter[k] = v;
      save();
      this.renderList(true);
    };
    $('#task-search').oninput = debounce(() => {
      this.searchText = norm($('#task-search').value);
      if (this.searchText) {
        this.scope = 'all';
        state.taskFilter.status = 'all';
        save();
      }
      this.renderList(true);
    }, 120);
    for (const b of $$('[data-status]')) b.onclick = () => change('status', b.dataset.status);
    for (const b of $$('[data-scope]')) b.onclick = () => this.reset(b.dataset.scope);
    $('#clear-q').onclick = () => this.reset();
    for (const k of ['trader', 'map', 'kappa', 'lk'])
      $('#task-' + k).onchange = (e) =>
        change(k, e.target.type === 'checkbox' ? e.target.checked : e.target.value);
    on('dataReady', () => this.onData());
    on('progress', () => this.renderList());
    on('openTask', (id) => this.open(id));
    on('browseMap', (map) => {
      emit('switchView', 'tasks');
      this.reset('all', map);
    });
  }
  reset(scope = 'all', map = '') {
    this.scope = scope;
    this.searchText = $('#task-search').value = '';
    Object.assign(state.taskFilter, { status: 'all', map, trader: '', kappa: false, lk: false });
    save();
    this.renderList(true);
  }
  onData() {
    if (!this.searchIndex) {
      this.selected = state.taskFilter.selected ?? null;
      this.scope =
        state.taskFilter.scope === 'pins'
          ? 'pins'
          : state.taskFilter.scope === 's2' && data.mode === 'pvp-season'
            ? 's2'
            : 'all';
    }
    const hasLk = data.tasks.some((t) => t.lightkeeperRequired);
    $('#task-lk').closest('label').style.display = hasLk ? '' : 'none';
    if (!hasLk) state.taskFilter.lk = false;
    const traders = data.traders.filter((t) => data.tasks.some((k) => k.trader === t.id));
    $('#task-trader').innerHTML =
      `<option value="">全部商人</option>` +
      traders.map((t) => `<option value="${t.id}">${esc(traderName(t))}</option>`).join('');
    $('#task-trader').value = state.taskFilter.trader;
    $('#task-map').innerHTML =
      `<option value="">全部地图</option><option value="none">不限地图</option>` +
      data.maps.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
    $('#task-map').value = state.taskFilter.map;
    this.searchIndex = new Map(
      data.tasks.map((t) => [
        t.id,
        norm(
          [
            t.name,
            t.normalizedName,
            t.season ? 'untar 联合国 维和 ' + t.season.en + ' ' + t.season.note : '',
            traderName(data.tradersById[t.trader]),
            data.tradersById[t.trader]?.normalizedName,
            ...[...taskMaps(t)].map((k) => data.mapsById[k]?.name),
            ...t.objectives.map((o) => o.description),
            ...t.objectives.flatMap((o) =>
              [o.item?.id ?? o.item, ...(o.items ?? []), o.questItem].filter(Boolean).map(itemName),
            ),
          ].join(' '),
        ),
      ]),
    );
    $('#ll-grid').innerHTML = traders
      .map(
        (t) =>
          `<label>${esc(traderName(t))}<select data-tr="${t.id}"><option value="">未知</option>${[1, 2, 3, 4].map((n) => `<option value="${n}" ${state.loyalty[t.id] === n ? 'selected' : ''}>LL${n}</option>`).join('')}</select></label>`,
      )
      .join('');
    for (const el of $$('[data-tr]'))
      el.onchange = () => {
        state.loyalty[el.dataset.tr] = Number(el.value);
        saveNow();
        emit('progress', null);
      };
    this.renderList();
  }
  filtered() {
    const f = state.taskFilter;
    return data.tasks.filter((t) => {
      const st = taskStatus(t);
      if (st === 'hidden' || (f.status !== 'all' && st !== f.status)) return false;
      if ((this.scope === 's2' && !t.season) || (this.scope === 'pins' && !state.pins[t.id])) return false;
      if (
        (f.trader && t.trader !== f.trader) ||
        (f.kappa && !t.kappaRequired) ||
        (f.lk && !t.lightkeeperRequired)
      )
        return false;
      if (f.map && (f.map === 'none' ? taskMaps(t).size : !taskMaps(t).has(f.map))) return false;
      return !this.searchText || this.searchIndex.get(t.id)?.includes(this.searchText);
    });
  }
  renderList(reset = false) {
    if (!data.ready || !this.searchIndex) return;
    const f = state.taskFilter;
    for (const b of $$('[data-status]')) b.classList.toggle('active', b.dataset.status === f.status);
    for (const b of $$('[data-scope]')) b.classList.toggle('active', b.dataset.scope === this.scope);
    for (const k of ['map', 'trader']) $('#task-' + k).value = f[k] || '';
    for (const k of ['kappa', 'lk']) $('#task-' + k).checked = !!f[k];
    const list = this.filtered(),
      visible = data.tasks.filter((t) => taskStatus(t) !== 'hidden');
    const rank = (t) =>
      state.pins[t.id]
        ? -2
        : taskStatus(t) === 'active'
          ? -1
          : t.season
            ? t.season.rank
            : { available: 10, check: 11, locked: 12, failed: 13, complete: 14 }[taskStatus(t)];
    const ranks = new Map(list.map((t) => [t, rank(t)]));
    list.sort(
      (a, b) =>
        ranks.get(a) - ranks.get(b) ||
        (a.season?.rank ?? 8) - (b.season?.rank ?? 8) ||
        (a.minPlayerLevel || 99) - (b.minPlayerLevel || 99) ||
        a.name.localeCompare(b.name, 'zh'),
    );
    const done = visible.filter((t) => taskStatus(t) === 'complete').length,
      left = visible.filter((t) => t.kappaRequired && taskStatus(t) !== 'complete').length;
    $('#task-summary').innerHTML =
      `<span>显示 <b>${list.length}</b></span><span>完成 <b>${done} / ${visible.length}</b></span><span class="m-kappa">Kappa 标记余 ${left}</span><span>追踪 <b>${visible.filter((t) => taskStatus(t) === 'active').length}</b></span>`;
    const box = $('#task-list');
    const old = box.scrollTop;
    if (state.taskFilter.scope !== this.scope) {
      state.taskFilter.scope = this.scope;
      save();
    }
    if (!list.length) {
      this.selected = null;
      box.innerHTML =
        '<div class="empty">没有符合条件的任务<br><br><button class="btn" id="q-empty">查看全部任务</button></div>';
      $('#q-empty').onclick = () => this.reset();
      $('#task-detail').innerHTML =
        '<div class="empty-state"><div class="empty-title">没有匹配的任务</div><div class="empty-sub">可清空筛选，或在设置中同步当前模式的任务日志。</div></div>';
      return;
    }
    if (reset || !list.some((t) => t.id === this.selected)) this.selected = list[0].id;
    if (state.taskFilter.selected !== this.selected) {
      state.taskFilter.selected = this.selected;
      save();
    }
    box.innerHTML = list
      .map((t) => {
        const st = taskStatus(t),
          trader = data.tradersById[t.trader],
          maps = [...taskMaps(t)].map((k) => data.mapsById[k]?.name).filter(Boolean);
        const n = t.objectives.filter((o) => objectiveDone(o.id)).length;
        return `<button type="button" class="task-row ${this.selected === t.id ? 'sel' : ''}" data-id="${t.id}">
        ${t.season ? `<span class="qno">${t.season.num}</span>` : `<img loading="lazy" src="${esc(trader?.imageLink ?? '')}" alt="">`}
        <div style="min-width:0"><div class="t-name">${state.pins[t.id] ? '<b class="qstar">★</b>' : ''}${esc(t.name)}${t.kappaRequired ? '<span class="badge">Kappa</span>' : ''}${t.lightkeeperRequired ? '<span class="badge lk">光头</span>' : ''}</div>
        <div class="t-sub">${esc(traderName(trader))}${t.season ? ' · UNTAR' : t.minPlayerLevel ? ' · Lv.' + t.minPlayerLevel : ''}${maps.length ? ' · ' + esc(maps.join('、')) : ''}</div>
        ${n && st !== 'complete' ? `<div class="qtrack"><i style="width:${(n * 100) / t.objectives.length}%"></i></div>` : ''}</div>
        <span class="pill ${st}">${STATUS_TEXT[st]}</span></button>`;
      })
      .join('');
    box.scrollTop = reset ? 0 : old;
    box.onclick = (e) => {
      const row = e.target.closest('[data-id]');
      if (row) this.open(row.dataset.id, false);
    };
    this.renderDetail(this.selected);
  }
  open(id, scroll = true) {
    if (!data.tasksById[id]) return;
    emit('switchView', 'tasks');
    if (!this.filtered().some((t) => t.id === id)) this.reset();
    this.selected = id;
    state.taskFilter.selected = id;
    save();
    for (const r of $$('#task-list .task-row')) r.classList.toggle('sel', r.dataset.id === id);
    if (scroll) $('#task-list .sel')?.scrollIntoView({ block: 'nearest' });
    this.renderDetail(id);
  }
  renderDetail(id) {
    const t = data.tasksById[id];
    if (!t) return;
    const st = taskStatus(t);
    const trader = data.tradersById[t.trader];
    const maps = [...taskMaps(t)].map((m) => data.mapsById[m]).filter(Boolean);
    const box = $('#task-detail');
    const scroll = box.dataset.selected === id ? box.scrollTop : 0;
    box.dataset.selected = id;
    const keepPool = box.querySelector('details.pool[open]')?.dataset.pool === id;
    const poolsHtml = (t.otherRequirements ?? [])
      .map((r) => {
        const pool = data.mode === 'pvp-season' && pools[r.variableId];
        if (!pool) return '';
        const groups = pool.groups
          .map((g) =>
            g.filter((k) => k !== t.id && data.tasksById[k] && taskStatus(data.tasksById[k]) !== 'hidden'),
          )
          .filter((g) => g.length);
        const groupHtml = groups
          .map(
            (g) =>
              `<div class="qgroup ${g.some((k) => taskStatus(data.tasksById[k]) === 'complete') ? 'met' : ''}">${g.map((k) => `<button class="qentry" data-task="${k}">${esc(data.tasksById[k].name)}<small>${STATUS_TEXT[taskStatus(data.tasksById[k])]}</small></button>`).join(' 或 ')}</div>`,
          )
          .join('');
        return `<details class="pool" data-pool="${id}" ${keepPool ? 'open' : ''}><summary>查看可计入的任务 · 每组任选其一</summary><div class="pool-body">${groupHtml || '当前没有匹配的条目'}</div></details>`;
      })
      .join('');
    const rules = gates(t);
    const chain = chainPlan(id);
    const notes = t.season
      ? `<div class="qnote"><strong>${t.manual ? '手动追踪 · 暂无日志编号' : '已接入任务目录'}${t.season.provisional ? ' · 暂定目标，以游戏为准' : ''}</strong><div>${esc(t.season.note)}</div></div>`
      : '';

    const prereqs = (t.taskRequirements ?? [])
      .map((r) => {
        const pt = data.tasksById[r.task];
        if (!pt) return '';
        const need = '（需' + r.status.map((x) => STATUS_TEXT[x]).join('或') + '）';
        return `<span class="tlink" data-task="${pt.id}"><span class="pill ${taskStatus(pt)}">${STATUS_TEXT[taskStatus(pt)]}</span>${esc(pt.name)}${need}</span>`;
      })
      .join('');
    const follows = (data.followUps[t.id] ?? [])
      .map((fid) => data.tasksById[fid])
      .filter(Boolean)
      .map(
        (ft) =>
          `<span class="tlink" data-task="${ft.id}"><span class="pill ${taskStatus(ft)}">${STATUS_TEXT[taskStatus(ft)]}</span>${esc(ft.name)}</span>`,
      )
      .join('');

    // All trader gates are rendered in the requirement list.

    const doneCount = t.objectives.filter(
      (o) => objectiveDone(o.id) || (st === 'complete' && !o.optional),
    ).length;
    const objectives = t.objectives
      .map((o) => {
        const done = objectiveDone(o.id) || (st === 'complete' && !o.optional);
        const canCount = Number.isInteger(o.count) && o.count > 1;
        const n = canCount ? (done ? o.count : Math.min(o.count - 1, state.totals[o.id] || 0)) : 0;
        const items = [o.item?.id ?? o.item, ...(o.items ?? [])].filter(Boolean);
        const tags = [];
        if (canCount)
          tags.push(
            `<span class="qcount"><button data-delta="-1" ${!n || st === 'complete' ? 'disabled' : ''}>−</button><input type="number" aria-label="已完成数量" value="${n}" min="0" max="${o.count}" data-count="${o.id}" ${st === 'complete' ? 'disabled' : ''}> / ${o.count}<button data-delta="1" ${done || st === 'complete' ? 'disabled' : ''}>＋</button></span>`,
          );
        if (o.distance?.value)
          tags.push(
            `<span class="obj-tag">距离 ${esc(o.distance.compareMethod)} ${o.distance.value} m</span>`,
          );
        if (o.timeFromHour || o.timeUntilHour)
          tags.push(`<span class="obj-tag">${o.timeFromHour ?? 0}:00 至 ${o.timeUntilHour ?? 0}:00</span>`);
        if (o.foundInRaid) tags.push('<span class="obj-tag fir">战局内找到（带勾）</span>');
        if (
          items.length &&
          items.length <= 4 &&
          ['giveItem', 'findItem', 'plantItem', 'useItem', 'sellItem'].includes(o.type)
        ) {
          tags.push(`<span class="obj-tag">物品：${esc(items.map(itemName).join(' / '))}</span>`);
        } else if (items.length > 4) {
          tags.push(`<span class="obj-tag">可用物品 ${items.length} 种</span>`);
        }
        if (o.questItem) tags.push(`<span class="obj-tag">任务物品：${esc(itemName(o.questItem))}</span>`);
        for (const keys of o.requiredKeys ?? [])
          tags.push(`<span class="obj-tag">钥匙：${esc(keys.map(itemName).join(' 或 '))}</span>`);
        const mapsWithPoints = data.maps.filter((m) => objectivePoints(o, m.id).length);
        const loc = mapsWithPoints
          .map((m) => `<span class="loc" data-oid="${o.id}" data-map="${m.id}">定位 · ${esc(m.name)}</span>`)
          .join(' ');
        return `<div class="obj ${done ? 'done' : ''}">
        <input type="checkbox" data-obj="${o.id}" ${done ? 'checked' : ''} ${st === 'complete' ? 'disabled' : ''} title="勾掉表示这个目标已经完成">
        <div class="obj-text">${esc(o.description)}${o.optional ? '<span class="opt">可选</span>' : ''}
          ${tags.length ? `<div class="obj-sub">${tags.join('')}</div>` : ''}</div>
        ${loc ? `<div class="qmaplinks">${loc}</div>` : ''}
      </div>`;
      })
      .join('');

    const needKeys = (t.neededKeys ?? []).flatMap((nk) =>
      nk.keys.map((k) => ({ key: k, map: data.mapsById[nk.map]?.name })),
    );
    const keysHtml = needKeys
      .map(
        (k) =>
          `<div class="reward"><img src="${esc(itemIcon(k.key))}" alt=""><span>${esc(itemName(k.key))}${k.map ? `<span class="dim">（${esc(k.map)}）</span>` : ''}</span></div>`,
      )
      .join('');

    const rewards = [];
    const fr = t.finishRewards ?? {};
    if (t.experience)
      rewards.push(
        `<div class="reward"><span class="cnt">+${t.experience.toLocaleString()}</span> 经验</div>`,
      );
    for (const s of fr.traderStanding ?? [])
      rewards.push(
        `<div class="reward">${esc(traderName(data.tradersById[s.trader]))} 好感 <span class="cnt">${s.standing > 0 ? '+' : ''}${s.standing}</span></div>`,
      );
    for (const it of fr.items ?? [])
      rewards.push(
        `<div class="reward"><img src="${esc(itemIcon(it.item))}" alt=""><span>${esc(itemName(it.item))} <span class="cnt">×${it.count.toLocaleString()}</span></span></div>`,
      );
    for (const u of fr.offerUnlock ?? [])
      rewards.push(
        `<div class="reward"><img src="${esc(itemIcon(u.item))}" alt=""><span>解锁购买：${esc(itemName(u.item))}<span class="dim">（${esc(traderName(data.tradersById[u.trader]))} ${u.level} 级）</span></span></div>`,
      );
    for (const s of fr.skillLevelReward ?? [])
      rewards.push(
        `<div class="reward">技能 ${esc(s.name ?? s.skill ?? '')} <span class="cnt">+${s.level}</span></div>`,
      );
    for (const u of fr.traderUnlock ?? [])
      rewards.push(
        `<div class="reward">解锁商人：${esc(traderName(data.tradersById[u.trader ?? u.id ?? u]))}</div>`,
      );

    const fails = (t.failConditions ?? [])
      .map((o) => `<div class="obj"><div class="obj-text">${esc(o.description)}</div></div>`)
      .join('');

    box.innerHTML = `<div class="td-inner">
      <div class="td-card">
        <div class="td-head">
          ${t.season ? `<div class="qemblem"><b>UN</b><small>SEASON 02</small></div>` : t.taskImageLink ? `<img class="task-img" src="${esc(t.taskImageLink)}" alt="" onerror="this.style.display='none'">` : ''}
          <div style="flex:1;min-width:0">
            <div class="qlead">${t.season ? 'UNTAR CONTROL　/　' + t.season.num + '　·　' + esc(t.season.en) : esc(trader?.normalizedName ?? '') + '　/　' + esc((t.normalizedName ?? '').replaceAll('-', ' '))}</div>
            <h2 class="td-title">${esc(t.name)}</h2>
            <div class="td-meta">
              <span class="pill ${st}">${STATUS_TEXT[st]}</span>
              <span class="meta-chip">商人 <b>${esc(traderName(trader))}</b></span>
              <span class="meta-chip">等级 <b>${t.minPlayerLevel || '未标注'}</b></span>
              ${maps.length ? `<span class="meta-chip">地图 <b>${esc(maps.map((m) => m.name).join('、'))}</b></span>` : ''}
              ${t.kappaRequired ? '<span class="badge">Kappa 必做</span>' : ''}
              ${t.lightkeeperRequired ? '<span class="badge lk">光头必做</span>' : ''}
              ${t.factionName && t.factionName !== 'Any' ? `<span class="meta-chip">阵营 <b>${esc(t.factionName)}</b></span>` : ''}
              ${t.restartable ? '<span class="meta-chip">可重做</span>' : ''}
            </div>
          </div>
        </div>
        ${notes}
        ${rules.length ? `<div class="qrules">${rules.map((r) => `<div class="${r.st}">${r.st === 'met' ? '✓' : r.st === 'locked' ? '◇' : '•'}　${esc(r.text)}</div>`).join('')}</div>` : ''}
        ${poolsHtml}
        <div class="td-actions">
          <button class="btn ${state.pins[id] ? 'qstar' : ''}" data-a="pin">${state.pins[id] ? '★ 已收藏' : '☆ 收藏'}</button>
          ${st !== 'active' && st !== 'complete' ? '<button class="btn primary" data-a="active">标记为进行中</button>' : ''}
          ${st !== 'complete' ? '<button class="btn" data-a="complete">标记完成</button>' : ''}
          ${chain.length > 1 ? '<button class="btn" data-a="chain">补齐必做前置</button>' : ''}
          ${st === 'active' || st === 'complete' || st === 'failed' || t.objectives.some((o) => objectiveDone(o.id) || state.totals[o.id]) ? '<button class="btn danger" data-a="reset">重置</button>' : ''}
          <button class="btn" data-a="guide">${t.manual ? '查看来源 · Output Lag' : '中文攻略'}</button>
          ${t.wikiLink ? '<button class="btn" data-a="wiki">英文 Wiki</button>' : ''}
          ${maps.length > 2 ? `<select id="multi-map" aria-label="选择任务地图"><option value="">查看地图 (${maps.length})</option>${maps.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select>` : maps.map((m) => `<button class="btn" data-map="${m.id}">查看${esc(m.name)}</button>`).join('')}
        </div>
      </div>

      <div class="td-section">
        <div class="td-sec-head">
          <h3>任务目标</h3>
          <span class="count-badge">${doneCount} / ${t.objectives.length}</span>
        </div>
        <div class="qtrack big"><i style="width:${(100 * doneCount) / Math.max(t.objectives.length, 1)}%"></i></div>
        ${objectives || '<div class="dim">暂无目标资料，可查看攻略。</div>'}
      </div>
      ${fails ? `<div class="td-section"><div class="td-sec-head"><h3>失败条件</h3></div>${fails}</div>` : ''}
      ${keysHtml ? `<div class="td-section"><div class="td-sec-head"><h3>需要的钥匙</h3></div><div class="reward-list">${keysHtml}</div></div>` : ''}
      ${prereqs ? `<div class="td-section"><div class="td-sec-head"><h3>前置任务</h3></div><div class="link-list">${prereqs}</div></div>` : ''}
      ${follows ? `<div class="td-section"><div class="td-sec-head"><h3>后续任务</h3></div><div class="link-list">${follows}</div></div>` : ''}
      ${rewards.length ? `<div class="td-section"><div class="td-sec-head"><h3>任务奖励</h3></div><div class="reward-list">${rewards.join('')}</div></div>` : ''}
    </div>`;

    box.querySelector('[data-a=pin]').onclick = () => {
      if (state.pins[id]) delete state.pins[id];
      else state.pins[id] = true;
      saveNow();
      emit('progress', null);
      $('#task-list .sel')?.scrollIntoView({ block: 'nearest' });
    };
    for (const el of box.querySelectorAll('[data-count]')) {
      const write = (v) => {
        const n = Math.max(0, Math.min(+el.max, Math.trunc(v) || 0));
        setObjectiveDone(el.dataset.count, n === +el.max, n);
      };
      el.onchange = () => write(el.value);
      for (const b of el.parentElement.querySelectorAll('button'))
        b.onclick = () => write(Number(el.value) + Number(b.dataset.delta));
    }
    box.querySelector('[data-a=active]')?.addEventListener('click', () => setTaskStatus(id, 'active'));
    box.querySelector('[data-a=complete]')?.addEventListener('click', () => setTaskStatus(id, 'complete'));
    box.querySelector('[data-a=chain]')?.addEventListener('click', () => {
      if (
        !confirm(
          `将本任务和必做前置共 ${chain.length} 项标记为完成？\n${chain.map((k) => data.tasksById[k].name).join('、')}\n不改失败记录、可选分支或仅要求接取的任务。`,
        )
      )
        return;
      const n = completeWithPrereqs(id);
      toast(`已把 ${n} 个任务标记为完成`, 'ok');
    });
    box.querySelector('[data-a=reset]')?.addEventListener('click', () => {
      if (confirm('重置本任务及其目标计数？')) setTaskStatus(id, null);
    });
    box
      .querySelector('[data-a=guide]')
      .addEventListener('click', () =>
        bridge.send('openGuide', { url: t.manual ? t.season.source : guideUrl(id) }),
      );
    box
      .querySelector('[data-a=wiki]')
      ?.addEventListener('click', () => bridge.send('openGuide', { url: t.wikiLink }));
    const choose = box.querySelector('#multi-map');
    if (choose)
      choose.onchange = () => {
        const mapId = choose.value;
        if (!mapId) return;
        choose.value = '';
        emit('switchView', 'map');
        emit('showOnMap', { taskId: id, mapId });
      };
    for (const el of box.querySelectorAll('[data-task]'))
      el.addEventListener('click', () => this.open(el.dataset.task));
    for (const el of box.querySelectorAll('[data-obj]'))
      el.addEventListener('change', () => setObjectiveDone(el.dataset.obj, el.checked));
    for (const el of box.querySelectorAll('[data-map]')) {
      el.addEventListener('click', () => {
        emit('switchView', 'map');
        emit('showOnMap', { taskId: id, mapId: el.dataset.map, objId: el.dataset.oid });
      });
    }
    box.scrollTop = scroll;
  }
}

/** Applies a quest change read from the game logs */
export function applyQuestEvent(ev, { quiet = false } = {}) {
  if (ev.mode !== state.gameMode || data.mode !== state.gameMode) return false;
  const t = data.tasksById[ev.taskId];
  if (!t) return false;
  const current = state.progress[state.gameMode][ev.taskId];
  if (current === (ev.status === 'started' ? 'active' : ev.status)) return false;
  if (current === 'complete' || !['started', 'complete', 'failed'].includes(ev.status)) return false;
  const status = ev.status === 'started' ? 'active' : ev.status;
  setTaskStatus(ev.taskId, status, { quiet });
  if (!quiet)
    toast(
      `任务「${t.name}」${status === 'complete' ? '已完成' : status === 'failed' ? '失败了' : '已接取'}`,
      status === 'failed' ? 'err' : 'ok',
    );
  return true;
}
