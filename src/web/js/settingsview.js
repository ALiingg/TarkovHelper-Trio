// Settings: game folders, behaviour switches, quest sync from the game logs, data refresh
import { $, bridge, emit, esc, on, toast } from './util.js';
import { data } from './data.js';
import { save, state, labels } from './state.js';

export class SettingsView {
  constructor() {
    this.paths = { logs: null, shots: null };
    this.dataDir = '';
    this.update = { phase: 'unpacked', text: '请安装正式版以启用自动更新。' };
    bridge.on('init', (d) => {
      this.version = d.version;
      this.update = d.update ?? this.update;
      this.refreshUpdate();
    });
    bridge.on('updateStatus', (status) => {
      this.update = status;
      this.refreshUpdate();
    });
    on('paths', (p) => {
      this.paths = p;
      this.render();
    });
    bridge.on('folderPicked', ({ key, path }) => {
      if (!path) return;
      if (key === 'logs') state.settings.logsPath = path;
      else state.settings.screenshotsPath = path;
      save();
      this.render();
    });
    on('dataReady', () => this.render());
  }

  refreshUpdate() {
    const button = $('#check-update');
    if (!button) return;
    $('#update-status').textContent = this.update.text;
    button.disabled = !['current', 'error', 'idle'].includes(this.update.phase);
    button.textContent = this.update.phase === 'error' ? '重新检查' : '检查更新';
  }

  render() {
    const s = state.settings;
    const box = $('#settings');
    const toggle = (key, title, note = '') => `<div class="set-row">
      <div class="set-info">
        <div class="set-title">${title}</div>
        ${note ? `<div class="set-note">${note}</div>` : ''}
      </div>
      <div class="set-actions">
        <label class="switch-inline">
          <input type="checkbox" data-key="${key}" ${s[key] ? 'checked' : ''}>
          <span class="switch-track"></span>
        </label>
      </div>
    </div>`;

    const folder = (key, title, current, override) => `<div class="set-row">
      <div class="set-info">
        <div class="set-title">${title} <span class="muted" style="font-weight:400;font-size:12px">${override ? '（手动指定）' : '（自动识别）'}</span></div>
        <div class="set-val mono">${current ? esc(current) : '<span style="color:var(--red)">未找到目录</span>'}</div>
      </div>
      <div class="set-actions">
        <button class="btn sm" data-pick="${key}">选择…</button>
        ${override ? `<button class="btn sm" data-clear="${key}">恢复自动</button>` : ''}
        ${current ? `<button class="btn sm" data-open="${esc(current)}">打开</button>` : ''}
      </div>
    </div>`;

    box.innerHTML = `
      <div class="settings-head">
        <h2>设置</h2>
        <p>所有功能均基于本地游戏日志与截图文件名，不读取游戏内存、不修改游戏文件。</p>
      </div>

      <div class="set-card">
        <div class="set-card-head">软件更新</div>
        <div class="set-row">
          <div class="set-info">
            <div class="set-title">塔科夫助手 · 三模式 ${this.version ? 'v' + esc(this.version) : ''}</div>
            <div class="set-note" id="update-status" role="status"></div>
          </div>
          <div class="set-actions"><button class="btn sm" id="check-update">检查更新</button></div>
        </div>
        <div class="set-foot-note">启动时自动检查并下载正式版，退出后安装。三种模式共用一个版本，存档分别保留。</div>
      </div>

      <div class="set-card">
        <div class="set-card-head">游戏目录</div>
        ${folder('logs', '游戏日志（Logs）', this.paths.logs, s.logsPath)}
        ${folder('shots', '游戏截图（Screenshots）', this.paths.shots, s.screenshotsPath)}
        <div class="set-foot-note">进图时从日志识别地图、服务器与战局 ID；任务接取/完成/失败同步自日志；角色位置与朝向来自截图文件名坐标。若机器上装了多个塔科夫目录，建议手动锁定 Logs 路径。</div>
      </div>

      <div class="set-card">
        <div class="set-card-head">地图与交互</div>
        <div class="set-row">
          <div class="set-info">
            <div class="set-title">地图来源</div>
            <div class="set-note">eftarkov 提供中文分层底图、撤离点、PMC 出生点、BTR、Boss 与任务地点标注，缓存 3 小时；加载失败自动回退 tarkov.dev。</div>
          </div>
          <div class="set-actions">
            <select id="map-source">
              <option value="eftarkov" ${s.mapSource !== 'tarkovdev' ? 'selected' : ''}>eftarkov.com（中文分层）</option>
              <option value="tarkovdev" ${s.mapSource === 'tarkovdev' ? 'selected' : ''}>tarkov.dev（分模式点位）</option>
            </select>
          </div>
        </div>
        ${toggle('autoSwitchMap', '进图自动切换地图', '检测到进入新战局时，自动切换到对应地图。')}
        ${toggle('autoQuest', '自动记录任务进度', '仅同步当前查看的模式。切换游戏角色后，请同步切换顶部模式。错过的记录可在下方手动同步。')}
        ${toggle('deleteScreenshots', '读取位置后自动删除截图', '仅用截图定位时建议开启，避免截图文件夹持续膨胀。')}
        ${toggle('topmost', '窗口总在最前', '适合无边框窗口模式下放在游戏旁或副屏使用。')}
      </div>

      <div class="set-card">
        <div class="set-card-head">任务进度（当前模式：${labels[state.gameMode]}）</div>
        <div class="set-row">
          <div class="set-info">
            <div class="set-title">同步当前模式的任务日志</div>
            <div class="set-note">按游戏日志的时间分配任务，跳过模式不明及旧赛季的记录。只更新本页模式，不清空已完成进度。${state.gameMode === 'pvp-season' ? '第二赛季从 1.4 开始，UNTAR 手动项仅在本模式显示。' : ''}旧日志缺失时可手动标记。</div>
          </div>
          <div class="set-actions">
            <button class="btn primary sm" id="sync-quests">开始同步</button>
          </div>
        </div>
        <div class="set-row">
          <div class="set-info">
            <div class="set-title">清空当前模式进度</div>
            <div class="set-note">清空 ${labels[state.gameMode]} 模式的全部任务进度与目标勾选，不可撤销。</div>
          </div>
          <div class="set-actions">
            <button class="btn danger sm" id="reset-progress">清空进度</button>
          </div>
        </div>
      </div>

      <div class="set-card">
        <div class="set-card-head">数据与缓存</div>
        <div class="set-row">
          <div class="set-info">
            <div class="set-title">游戏基础数据（tarkov.dev）</div>
            <div class="set-note">来自 tarkov.dev 的 ${labels[state.gameMode]} 任务、物品和地图。缓存超过 3 小时会在后台更新，下次进入此模式生效${data.updated ? `；当前缓存更新于 ${esc(new Date(data.updated).toLocaleString('zh-CN'))}` : ''}。</div>
          </div>
          <div class="set-actions">
            <button class="btn sm" id="refresh-data">立即刷新</button>
          </div>
        </div>
        <div class="set-row">
          <div class="set-info">
            <div class="set-title">本地数据与缓存目录</div>
            <div class="set-val mono">${esc(this.dataDir)}</div>
          </div>
          <div class="set-actions">
            ${this.dataDir ? `<button class="btn sm" data-open="${esc(this.dataDir)}">打开目录</button>` : ''}
          </div>
        </div>
      </div>
    `;

    for (const el of box.querySelectorAll('[data-key]')) {
      el.addEventListener('change', () => {
        s[el.dataset.key] = el.checked;
        save();
      });
    }
    $('#map-source').addEventListener('change', (e) => {
      s.mapSource = e.target.value;
      save();
      emit('mapSourceChanged');
    });
    for (const el of box.querySelectorAll('[data-pick]'))
      el.addEventListener('click', () => bridge.send('pickFolder', { key: el.dataset.pick }));
    for (const el of box.querySelectorAll('[data-clear]')) {
      el.addEventListener('click', () => {
        if (el.dataset.clear === 'logs') s.logsPath = '';
        else s.screenshotsPath = '';
        save();
        this.render();
      });
    }
    for (const el of box.querySelectorAll('[data-open]'))
      el.addEventListener('click', () => bridge.send('openFolder', { path: el.dataset.open }));
    $('#sync-quests').addEventListener('click', () => {
      $('#sync-quests').disabled = true;
      $('#sync-quests').textContent = '读取中…';
      bridge.send('questHistory');
    });
    $('#reset-progress').addEventListener('click', () => {
      if (!confirm(`确定清空 ${labels[state.gameMode]} 的全部任务进度吗？此操作不能撤销。`)) return;
      state.progress[state.gameMode] = {};
      state.objectives[state.gameMode] = {};
      state.totals = {};
      save();
      emit('progress', null);
      toast('已清空');
    });
    this.refreshUpdate();
    $('#check-update').addEventListener('click', () => bridge.send('checkUpdate'));
    $('#refresh-data').addEventListener('click', () => emit('reloadData', true));
  }
}
