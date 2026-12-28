# 塔科夫助手 · 三模式

Windows 桌面助手。在同一个窗口切换地图、任务和物品清单，三种模式分别保存任务进度、等级、标记和设置。首次启动默认进入 PVPS，之后记住上次选择。

| 顶栏模式 | 数据目录名 | 本地存档 |
| --- | --- | --- |
| PVE | `pve` | `pve.json` |
| PVP 常驻 | `regular` | `regular.json` |
| PVPS 第二赛季 | `pvp-season` | `pvp-season.json` |

## 安装与自动更新

[下载 Windows x64 安装程序](https://github.com/ALiingg/TarkovHelper-Trio/releases/latest/download/ALiingg.TarkovHelper.Trio-win-Setup.exe) · [查看版本说明](https://github.com/ALiingg/TarkovHelper-Trio/releases/latest)

1. 首次升级旧版时先正常退出，再运行安装程序。以后从 **Tarkov Helper Trio** 快捷方式打开。旧版 3.0 的程序本身不支持自动更新。
2. 安装版每次启动都会在后台检查 GitHub 最新正式版。可在 **设置 → 软件更新** 查看状态或手动重试。无需 GitHub 登录。更新检查与地图刷新互相独立。
3. 新版本通过校验后，正常退出助手就会自动安装，下次打开生效。无须在游戏中途重启。网络异常时仍可使用已有版本。

安装包由项目维护者发布，未使用 Windows 代码签名证书。请核对仓库地址和版本页面中的 SHA-256。更新器检查包名、版本、文件大小和 SHA-256，信任本仓库通过 HTTPS 发布的更新清单。存档和设置位于程序目录之外，三种模式独立保存。

## 从源码启动

使用 Windows、.NET 10 SDK 和 Microsoft Edge WebView2 Runtime。执行完整检查还需要 Node.js 22 或更新版本。首次还原依赖和加载地图数据需要联网，无需旧版助手、游戏存档或 `npm install`。

在仓库根目录的 PowerShell 中运行以下命令。

```powershell
dotnet restore src/TarkovHelper.csproj --locked-mode
dotnet run --project src/TarkovHelper.csproj -c Release --no-restore
```

已有三模式版的用户请先退出正在运行的助手。源码版与安装版共享单实例和同一份本地数据，试验性修改前请备份 `%APPDATA%\TarkovHelper-Trio`。

## 检查与打包

```powershell
.\scripts\check.ps1
```

脚本按锁文件还原 NuGet 依赖，构建桌面程序，运行日志和前端测试，检查 JavaScript 语法并验证发布目录。它不会启动桌面程序。测试用临时生成的日志和模拟接口，不需要正在运行的游戏。

入口为 `artifacts\app\TarkovHelper.Trio.exe`。请保留整个 `app` 目录，包含 `web`、`runtimes` 和依赖库。运行机器需安装 .NET 10 桌面运行时和 WebView2 Runtime。

## 维护者打包

修改 `src/TarkovHelper.csproj` 中的三段式 `Version`，在干净的 Windows 工作目录中运行 `./scripts/package.ps1`。脚本使用仓库固定版本的 Velopack，运行构建、日志、模式和更新测试后，将文件写入 `artifacts/releases/<版本>/`。同版本目录存在时会停止，避免误覆盖。

正式发布时，使用对应提交创建 `v<版本>` 的 GitHub Release，将以下三份文件作为同一份正式版的附件上传，确认齐全后再设为 Latest。不要只上传安装程序。单独推送代码不会触发客户端升级。

- `ALiingg.TarkovHelper.Trio-win-Setup.exe` 供首次安装
- `releases.win.json` 为更新清单
- `ALiingg.TarkovHelper.Trio-<版本>-full.nupkg` 为完整更新包

发布后可运行 `dotnet run --project tests/Trio.Tests.csproj -c Release -- --live`，通过临时缓存验证在线版本判断与下载，不会启动安装器。派生仓库需先更换 `AppUpdates.cs` 中的更新地址和包标识，并同步更改打包脚本。

## 切换模式与同步

- 切换前保存当前档，随后重新加载界面。桌面端检查消息的模式和页面代次，忽略旧页面迟到的写入。
- 在设置中检查游戏日志和截图目录。同步任务时只导入当前模式的记录。游戏日志缺失、时间相同而归属不明、任务编号未收录时，需在游戏中核对。
- 当前 PVPS 导入规则要求日志目录日期不早于 `2026.12.26`，版本匹配 `1.4.x` 或更高的 `1.x`。换赛季时应复核 `GameWatcher.IsSeasonFolder`、任务补充和撤离条件。
- 截图定位依赖文件名中的坐标，自动删除截图默认关闭。部分 UN 撤离条件和补录任务仍待确认，以本局游戏显示为准。

## 代码导航

| 目录或文件 | 职责 |
| --- | --- |
| `src/TarkovHelper/` | WPF 窗口、WebView2 通信、日志监听、缓存与存档 |
| `src/web/index.html`、`src/web/css/` | 页面结构和样式 |
| `src/web/js/main.js`、`state.js`、`data.js` | 界面初始化、模式状态和数据索引 |
| `src/web/js/season.js`、`untar.js`、`gates.js` | 赛季撤离点、手动补录任务和前置条件 |
| `tests/` | C# 混合日志回放及 JavaScript 模式隔离测试 |

## 本地数据与来源

存档、上一版备份 `*.prev`、模式选择 `mode.txt`、缓存和日志位于 `%APPDATA%\TarkovHelper-Trio`。浏览器数据位于 `%LOCALAPPDATA%\TarkovHelper-Trio\WebView2`。这些文件均不属于源码，请勿提交。

- 游戏数据及地图来自 [tarkov.dev](https://tarkov.dev/)、[地图元数据](https://github.com/the-hideout/tarkov-dev/blob/main/src/data/maps.json) 和 [EFTarkov](https://www.eftarkov.com/)。外部数据和页面结构变动可能影响加载。
- 赛季补充参考 [TarkovTracker](https://tarkovtracker.org/)、[UNTAR 任务](https://outputlag.com/guides/tarkov-untar-control-tasks/) 和 [赛季撤离点](https://outputlag.com/guides/tarkov-season-2-extracts-gps/)。手工维护的内容不会随接口自动更新。
- 地图使用 Leaflet，仓库保留了 [BSD 2-Clause 许可](src/web/vendor/leaflet/LICENSE)。本工具为非官方项目。
