using System;
using System.Threading;
using System.Threading.Tasks;
using System.IO;
using System.Security.Cryptography;
using Velopack;
using Velopack.Locators;

namespace TarkovHelper;

// Shared across all profiles. Only the desktop host chooses the update source.
internal sealed class AppUpdates
{
    internal const string Feed = "https://github.com/ALiingg/TarkovHelper-Trio/releases/latest/download/";
    internal const string PackageId = "ALiingg.TarkovHelper.Trio";
    private readonly Action<UpdateStatus> _notify;
    private readonly CancellationTokenSource _shutdown = new();
    private readonly IVelopackLocator? _locator;
    private readonly string _feed;
    private UpdateManager? _manager;
    private VelopackAsset? _ready;
    private bool _running;
    public UpdateStatus Status { get; private set; } = new("idle", "准备检查更新");

    public AppUpdates(Action<UpdateStatus> notify, IVelopackLocator? locator = null, string feed = Feed)
    {
        _notify = notify;
        _locator = locator;
        _feed = feed;
    }

    private void Report(string phase, string text)
    {
        if (_shutdown.IsCancellationRequested) return;
        Status = new(phase, text);
        _notify(Status);
    }

    // Called on the dispatcher. Multiple clicks or a page reload must not start another download.
    public async Task CheckAsync()
    {
        if (_running || _ready != null || _shutdown.IsCancellationRequested) return;
        _running = true;
        try
        {
            Report("checking", "正在检查 GitHub 正式版…");
            var manager = _manager ??= new UpdateManager(_feed, locator: _locator);
            if (!manager.IsInstalled || manager.AppId != PackageId)
            {
                Report("unpacked", "当前为源码运行版，请安装正式版以启用自动更新。");
                return;
            }
            // Always use the publisher's feed for the expected digest, even after an interrupted exit.
            var update = await manager.CheckForUpdatesAsync().WaitAsync(TimeSpan.FromSeconds(30), _shutdown.Token);
            if (update == null)
            {
                Report("current", "已是最新正式版");
                return;
            }
            var asset = update.TargetFullRelease;
            if (!IsExpected(asset, manager)) throw new InvalidOperationException("Unexpected release");
            Report("downloading", $"正在下载 v{asset.Version}，可以继续使用助手");
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(_shutdown.Token);
            timeout.CancelAfter(TimeSpan.FromMinutes(5));
            await manager.DownloadUpdatesAsync(update, null, timeout.Token);
            Verify(asset);
            _ready = asset;
            Report("ready", $"v{asset.Version} 已就绪，正常退出助手后自动安装");
        }
        catch (Exception ex) when (!_shutdown.IsCancellationRequested)
        {
            if (_locator == null) Log.Write("更新检查失败 " + ex.GetType().Name);
            Report("error", "未能完成更新，当前版本可继续使用。请稍后重试。");
        }
        catch (Exception) when (_shutdown.IsCancellationRequested) { }
        finally { _running = false; }
    }

    private static bool IsExpected(VelopackAsset asset, UpdateManager manager) =>
        asset.PackageId == PackageId && asset.Version > manager.CurrentVersion && !asset.Version.IsPrerelease &&
        asset.FileName == $"{PackageId}-{asset.Version}-full.nupkg" && asset.SHA256?.Length == 64;

    private void Verify(VelopackAsset asset)
    {
        string packages = (_locator ?? VelopackLocator.Current).PackagesDir;
        using var stream = File.OpenRead(Path.Combine(packages, asset.FileName));
        if (stream.Length != asset.Size ||
            !Convert.ToHexString(SHA256.HashData(stream)).Equals(asset.SHA256, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("Package checksum mismatch");
    }

    public void OnClosed()
    {
        _shutdown.Cancel();
        if (_ready == null || _manager == null) return;
        try
        {
            Verify(_ready);
            _manager.WaitExitThenApplyUpdates(_ready, silent: true, restart: false);
        }
        catch (Exception ex) { Log.Write("退出更新失败 " + ex.GetType().Name); }
    }
}

internal record UpdateStatus(string Phase, string Text);
