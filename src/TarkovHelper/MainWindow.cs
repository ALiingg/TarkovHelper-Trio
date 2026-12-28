using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Forms;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace TarkovHelper;

internal sealed class MainWindow : Window
{
    public const string AppHost = "app.tarkovhelper";

    private static readonly JsonSerializerOptions JsonOut = new JsonSerializerOptions
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly WebView2 _web = new WebView2();

    private readonly GameWatcher _watcher = new GameWatcher();

    private CoreWebView2Environment? _env;

    private GuideWindow? _guide;

    private readonly AppUpdates _updates;
    private bool _uiReady;
    private bool _readOnly;
    private string _view = "map";
    private int _generation;
    private static string Label => AppPaths.Mode switch { "pve" => "PVE", "regular" => "PVP 常驻", _ => "PVPS 第二赛季" };

    private readonly List<string> _queued = new List<string>();

    private static readonly Dictionary<string, string> ContentTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        [".html"] = "text/html; charset=utf-8",
        [".js"] = "text/javascript; charset=utf-8",
        [".css"] = "text/css; charset=utf-8",
        [".json"] = "application/json",
        [".png"] = "image/png",
        [".svg"] = "image/svg+xml",
        [".woff2"] = "font/woff2",
        [".ico"] = "image/x-icon"
    };

    public MainWindow()
    {
        _updates = new AppUpdates(status => Post("updateStatus", status));
        base.Title = "塔科夫助手 · 三模式";
        base.Width = 1440.0;
        base.Height = 900.0;
        base.MinWidth = 900.0;
        base.MinHeight = 600.0;
        base.Background = new SolidColorBrush(System.Windows.Media.Color.FromRgb(10, 11, 14));
        base.WindowStartupLocation = WindowStartupLocation.CenterScreen;
        base.Content = _web;
        _web.DefaultBackgroundColor = System.Drawing.Color.FromArgb(10, 11, 14);
        base.SourceInitialized += delegate
        {
            EnableDarkTitleBar(this);
        };
        base.Loaded += async delegate
        {
            await InitAsync();
        };
        base.Closed += delegate
        {
            _watcher.Dispose();
            _updates.OnClosed();
            _guide?.Close();
        };
        _watcher.RaidStarted += delegate (RaidInfo raid)
        {
            Post("raid", raid);
        };
        _watcher.ModeDetected += delegate (string mode)
        {
            Post("mode", new { mode });
        };
        _watcher.SessionStarted += delegate
        {
            Post("session", new { });
        };
        _watcher.QuestChanged += delegate (QuestEvent q)
        {
            Post("quest", q);
        };
        _watcher.PositionChanged += delegate (PositionInfo p)
        {
            Post("position", p);
        };
        _watcher.PathsChanged += delegate (string? logs, string? shots)
        {
            Post("paths", new { logs, shots });
        };
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(nint hwnd, int attr, ref int attrValue, int attrSize);

    internal static void EnableDarkTitleBar(Window window)
    {
        nint handle = new WindowInteropHelper(window).Handle;
        if (handle != IntPtr.Zero)
        {
            int attrValue = 1;
            DwmSetWindowAttribute(handle, 20, ref attrValue, 4);
        }
    }

    public void BringToFront()
    {
        if (base.WindowState == WindowState.Minimized)
        {
            base.WindowState = WindowState.Normal;
        }
        Show();
        Activate();
        base.Topmost = !base.Topmost;
        base.Topmost = !base.Topmost;
    }

    private async Task InitAsync()
    {

        try
        {
            _env = await CoreWebView2Environment.CreateAsync(null, AppPaths.WebViewDir);
            await _web.EnsureCoreWebView2Async(_env);
        }
        catch (Exception ex) when (((ex is WebView2RuntimeNotFoundException || ex is COMException) ? 1 : 0) != 0)
        {
            System.Windows.MessageBox.Show("没有找到 WebView2 运行库。请安装 Microsoft Edge WebView2 Runtime 后再打开。\n\n" + ex.Message, "塔科夫助手 · 三模式", MessageBoxButton.OK, MessageBoxImage.Hand);
            Close();
            return;
        }
        CoreWebView2 coreWebView = _web.CoreWebView2;
        coreWebView.Settings.AreDefaultContextMenusEnabled = true;
        coreWebView.Settings.IsStatusBarEnabled = false;
        coreWebView.Settings.AreDevToolsEnabled = true;
        coreWebView.AddWebResourceRequestedFilter("https://app.tarkovhelper/*", CoreWebView2WebResourceContext.All);
        coreWebView.WebResourceRequested += OnRequest;
        coreWebView.WebMessageReceived += delegate (object? _, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (e.Source.StartsWith("https://app.tarkovhelper/", StringComparison.Ordinal)) OnMessage(e.WebMessageAsJson);
        };
        coreWebView.NewWindowRequested += delegate (object? _, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            OpenGuide(e.Uri);
        };
        coreWebView.Navigate("https://app.tarkovhelper/index.html");
    }

    private async void OnRequest(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        Uri uri = new Uri(e.Request.Uri);
        if (!uri.AbsolutePath.StartsWith("/data/", StringComparison.Ordinal))
        {
            ServeAppFile(e, uri);
            return;
        }
        CoreWebView2Deferral deferral = e.GetDeferral();
        try
        {
            string stringToUnescape = uri.AbsolutePath.Substring("/data/".Length);
            DataCache.Entry entry = await DataCache.GetAsync(forceRefresh: uri.Query.Contains("refresh=1", StringComparison.Ordinal), path: Uri.UnescapeDataString(stringToUnescape));
            if ((object)entry == null)
            {
                e.Response = _env.CreateWebResourceResponse(null, 404, "Not Found", "");
                return;
            }
            // Release cache handles before handing the response to WebView2.
            MemoryStream content;
            using (var input = new FileStream(entry.FilePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 65536, true))
            {
                content = new MemoryStream(checked((int)input.Length));
                await input.CopyToAsync(content);
                content.Position = 0;
            }
            string value = File.GetLastWriteTimeUtc(entry.FilePath).ToString("R");
            e.Response = _env.CreateWebResourceResponse(content, 200, "OK", $"Content-Type: {entry.ContentType}\r\nCache-Control: no-store\r\nX-Updated: {value}\r\nAccess-Control-Expose-Headers: X-Updated");
        }
        catch (Exception ex)
        {
            Log.Write("数据请求失败 " + e.Request.Uri + "：" + ex.Message);
            e.Response = _env.CreateWebResourceResponse(null, 502, "Bad Gateway", "");
        }
        finally
        {
            deferral.Complete();
        }
    }

    private void ServeAppFile(CoreWebView2WebResourceRequestedEventArgs e, Uri uri)
    {
        string path = Uri.UnescapeDataString(uri.AbsolutePath).TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
        string text = Path.GetFullPath(AppPaths.WebDir) + Path.DirectorySeparatorChar;
        string fullPath = Path.GetFullPath(Path.Combine(text, path));
        if (!fullPath.StartsWith(text, StringComparison.OrdinalIgnoreCase) || !File.Exists(fullPath))
        {
            e.Response = _env.CreateWebResourceResponse(null, 404, "Not Found", "");
            return;
        }
        string valueOrDefault = ContentTypes.GetValueOrDefault(Path.GetExtension(fullPath), "application/octet-stream");
        FileStream content = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        e.Response = _env.CreateWebResourceResponse(content, 200, "OK", "Content-Type: " + valueOrDefault + "\r\nCache-Control: no-cache");
    }

    private void OnMessage(string json)
    {
        JsonNode message;
        try
        {
            message = JsonNode.Parse(json);
        }
        catch (JsonException)
        {
            return;
        }
        if (message is not JsonObject || message["type"] is not JsonValue type || !type.TryGetValue<string>(out var action)) return;
        if (action == "ready")
        {
            OnUiReady();
            return;
        }
        // Discard late messages from the WebView that owned the previous profile.
        if (!_uiReady || message["profile"]?.GetValue<string>() != AppPaths.Mode ||
            message["generation"]?.GetValue<int>() != _generation) return;

        switch (action)
        {
            case "checkUpdate":
                _ = _updates.CheckAsync();
                break;
            case "selectProfile":
                SwitchProfile(message);
                break;
            case "saveState":
                try
                {
                    SaveState(message["state"]);
                }
                catch (Exception ex)
                {
                    Log.Write(ex.Message);
                    Post("writeError", new { });
                }
                break;
            case "openGuide":
                OpenGuide(message["url"]?.GetValue<string>());
                break;
            case "openExternal":
                OpenExternal(message["url"]?.GetValue<string>());
                break;
            case "questHistory":
                _ = SendQuestHistoryAsync();
                break;
            case "openFolder":
                OpenFolder(message["path"]?.GetValue<string>());
                break;
            case "pickFolder":
                PickFolder(message["key"]?.GetValue<string>() ?? "");
                break;
            case "setTopmost":
                Topmost = message["value"]?.GetValue<bool>() ?? false;
                break;
        }
    }

    private void SwitchProfile(JsonNode message)
    {
        var next = message["next"]?.GetValue<string>();
        if (!AppPaths.Valid(next) || next == AppPaths.Mode) return;
        try
        {
            if (!_readOnly) SaveState(message["state"]);
            AppPaths.Select(next!);
        }
        catch (Exception ex)
        {
            Log.Write("切换失败 " + ex.Message);
            Post("switchError", new { });
            return;
        }
        var view = message["view"]?.GetValue<string>();
        _view = view is "tasks" or "items" or "settings" ? view : "map";
        _uiReady = false;
        _web.CoreWebView2.Reload();
    }

    private void OnUiReady()
    {
        _generation++; _readOnly = false;
        Title = "塔科夫助手 · " + Label;
        JsonNode state = LoadState();
        ApplySettings(state);
        _watcher.PrimeCurrentSession();
        var data = new
        {
            state = state,
            profile = AppPaths.Mode,
            generation = _generation,
            view = _view,
            readOnly = _readOnly,
            update = _updates.Status,
            logs = _watcher.LogsDir,
            shots = _watcher.ScreenshotsDir,
            raid = _watcher.LastRaid,
            mode = _watcher.SessionMode,
            dataDir = AppPaths.DataDir,
            version = typeof(MainWindow).Assembly.GetName().Version?.ToString(3)
        };
        string webMessageAsJson = JsonSerializer.Serialize(new
        {
            type = "init",
            data = data
        }, JsonOut);
        _web.CoreWebView2.PostWebMessageAsJson(webMessageAsJson);
        _uiReady = true;
        foreach (string item in _queued)
        {
            _web.CoreWebView2.PostWebMessageAsJson(item);
        }
        _queued.Clear();
        if (_generation == 1) _ = _updates.CheckAsync();
    }

    private void Post(string type, object data)
    {
        string message = JsonSerializer.Serialize(new { type, data }, JsonOut);
        Dispatcher.BeginInvoke((Action)delegate
        {
            if (_uiReady && _web.CoreWebView2 != null)
            {
                _web.CoreWebView2.PostWebMessageAsJson(message);
            }
            else if (type != "paths")
            {
                _queued.Add(message);
            }
        }, Array.Empty<object>());
    }

    private async Task SendQuestHistoryAsync()
    {
        int generation = _generation;
        string profile = AppPaths.Mode;
        var history = await Task.Run(_watcher.ReadQuestHistory);
        if (generation == _generation && _uiReady) Post("questHistory", new { generation, profile, events = history.FindAll(e => e.Mode == profile) });
    }

    private JsonNode? LoadState()
    {
        try
        {
            if (!File.Exists(AppPaths.StatePath)) return null;
            var item = JsonNode.Parse(File.ReadAllText(AppPaths.StatePath));
            if (item?["gameMode"]?.GetValue<string>() != AppPaths.Mode || item["progress"]?[AppPaths.Mode] is not JsonObject) throw new InvalidDataException();
            return item;
        }
        catch (Exception ex) { Log.Write("存档异常，暂停写入 " + ex.Message); _readOnly = true; return null; }
    }

    private void SaveState(JsonNode? state)
    {
        if (_readOnly) return;
        if (state?["gameMode"]?.GetValue<string>() != AppPaths.Mode || state["progress"]?[AppPaths.Mode] is not JsonObject || state["progress"].AsObject().Count != 1) throw new InvalidDataException();
        if (state != null)
        {
            string contents = state.ToJsonString(new JsonSerializerOptions
            {
                WriteIndented = true
            });
            string text = AppPaths.StatePath + ".tmp";
            File.WriteAllText(text, contents);
            if (File.Exists(AppPaths.StatePath)) File.Replace(text, AppPaths.StatePath, AppPaths.StatePath + ".prev");
            else File.Move(text, AppPaths.StatePath);
            ApplySettings(state);
        }
    }

    private void ApplySettings(JsonNode? state)
    {
        JsonNode jsonNode = state?["settings"];
        string logsOverride = jsonNode?["logsPath"]?.GetValue<string>();
        string shotsOverride = jsonNode?["screenshotsPath"]?.GetValue<string>();
        bool valueOrDefault = jsonNode?["deleteScreenshots"]?.GetValue<bool>() == true;
        _watcher.Configure(logsOverride, shotsOverride, valueOrDefault);
        base.Topmost = jsonNode?["topmost"]?.GetValue<bool>() == true;
    }

    private void OpenGuide(string? url)
    {
        if (_env == null || !IsWebUrl(url))
        {
            return;
        }
        if (_guide == null)
        {
            _guide = new GuideWindow(_env)
            {
                Owner = null
            };
            _guide.Closed += delegate
            {
                _guide = null;
            };
        }
        _guide.Open(url);
    }

    private static bool IsWebUrl(string? url)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out Uri result))
        {
            if (!(result.Scheme == Uri.UriSchemeHttps))
            {
                return result.Scheme == Uri.UriSchemeHttp;
            }
            return true;
        }
        return false;
    }

    private static void OpenExternal(string? url)
    {
        if (IsWebUrl(url))
        {
            Process.Start(new ProcessStartInfo(url)
            {
                UseShellExecute = true
            });
        }
    }

    private static void OpenFolder(string? path)
    {
        if (!string.IsNullOrEmpty(path) && Directory.Exists(path))
        {
            Process.Start(new ProcessStartInfo("explorer.exe", "\"" + path + "\"")
            {
                UseShellExecute = true
            });
        }
    }

    private void PickFolder(string key)
    {
        using FolderBrowserDialog folderBrowserDialog = new FolderBrowserDialog
        {
            Description = ((key == "logs") ? "选择塔科夫的 Logs 文件夹" : "选择塔科夫的截图文件夹"),
            UseDescriptionForTitle = true
        };
        string path = ((folderBrowserDialog.ShowDialog() == System.Windows.Forms.DialogResult.OK) ? folderBrowserDialog.SelectedPath : null);
        Post("folderPicked", new { key, path });
    }
}
