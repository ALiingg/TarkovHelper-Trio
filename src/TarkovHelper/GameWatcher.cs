using System;
using System.CodeDom.Compiler;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

using System.Threading;
using Microsoft.Win32;

namespace TarkovHelper;

internal sealed partial class GameWatcher : IDisposable
{
    private readonly object _gate = new object();

    private Timer? _timer;

    private FileSystemWatcher? _shotWatcher;

    private string? _logsOverride;

    private string? _shotsOverride;

    private bool _deleteScreenshots;

    private string? _logsDir;

    private string? _sessionDir;

    private string? _sessionMode;
    private bool _primed;
    private readonly List<(string At, string Mode)> _timeline = new();
    private readonly Dictionary<string, string> _notificationTimes = new();
    private const string Stamp = @"\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?";
    private static readonly Regex ModeLine = new("^(" + Stamp + @").*?Session mode: ([A-Za-z0-9_-]+)", RegexOptions.Multiline);
    private static readonly Regex Events = new("^(" + Stamp + @")|""templateId"":\s*""([0-9a-f]{24}) (description|successMessageText|failMessageText)""", RegexOptions.Multiline);
    // Normalize fractional seconds before sorting application and notification timestamps.
    private static string StampKey(string time) => time.PadRight(19, '0').PadRight(20, '.').PadRight(27, '0');
    private static string ResolveAt(List<(string At, string Mode)> points, string time)
    {
        if (string.IsNullOrEmpty(time)) return "unknown";
        var key = StampKey(time);
        int idx = points.FindLastIndex(x => string.CompareOrdinal(x.At, key) <= 0);
        if (idx < 0 || points[idx].At == key) return "unknown";
        for (int j = idx - 1; j >= 0 && points[j].At == points[idx].At; j--)
            if (points[j].Mode != points[idx].Mode) return "unknown";
        return points[idx].Mode;
    }
    private static string Key(string raw, bool current)
    {
        string mode = SessionKey(raw);
        return mode == "pvp-season" && !current ? "unknown" : mode;
    }

    private readonly Dictionary<string, long> _offsets = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);

    private readonly Dictionary<string, string> _pending = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

    private DateTime _nextDirScan;

    private static readonly Dictionary<string, string> SceneLocations = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        ["customs_preset"] = "bigmap",
        ["factory_day_preset"] = "factory4_day",
        ["factory_night_preset"] = "factory4_night",
        ["woods_preset"] = "Woods",
        ["shoreline_preset"] = "Shoreline",
        ["shopping_mall"] = "Interchange",
        ["rezerv_base_preset"] = "RezervBase",
        ["lighthouse_preset"] = "Lighthouse",
        ["city_preset"] = "TarkovStreets",
        ["laboratory_preset"] = "laboratory",
        ["sandbox_preset"] = "Sandbox",
        ["sandbox_high_preset"] = "Sandbox_high",
        ["sandbox_start_preset"] = "Sandbox_start",
        ["end_of_line"] = "End_of_line",
        ["end_of_line_preset"] = "End_of_line",
        ["endoftheline"] = "End_of_line",
        ["icebreaker"] = "Icebreaker"
    };

    public string? LogsDir => _logsDir;

    public string? ScreenshotsDir { get; private set; }

    public RaidInfo? LastRaid { get; private set; }

    public string? SessionMode => _sessionMode;

    public event Action<RaidInfo>? RaidStarted;

    public event Action<string>? ModeDetected;

    public event Action? SessionStarted;

    public event Action<QuestEvent>? QuestChanged;

    public event Action<PositionInfo>? PositionChanged;

    public event Action<string?, string?>? PathsChanged;

    public void Configure(string? logsOverride, string? shotsOverride, bool deleteScreenshots)
    {
        lock (_gate)
        {
            logsOverride = (string.IsNullOrWhiteSpace(logsOverride) ? null : logsOverride);
            shotsOverride = (string.IsNullOrWhiteSpace(shotsOverride) ? null : shotsOverride);
            bool num = logsOverride != _logsOverride || shotsOverride != _shotsOverride || _timer == null;
            _logsOverride = logsOverride;
            _shotsOverride = shotsOverride;
            _deleteScreenshots = deleteScreenshots;
            if (!num)
            {
                return;
            }
            _logsDir = null;
            _sessionDir = null; _sessionMode = null; LastRaid = null; _primed = false; _timeline.Clear(); _notificationTimes.Clear(); _offsets.Clear(); _pending.Clear();
            _nextDirScan = DateTime.MinValue;
            SetupScreenshots();
            if (_timer == null)
            {
                _timer = new Timer(delegate
                {
                    Tick();
                }, null, 0, 1000);
            }
        }
    }

    private string? FindLogsDir()
    {
        if (_logsOverride != null)
        {
            if (!Directory.Exists(_logsOverride))
            {
                return null;
            }
            return _logsOverride;
        }
        List<string> list = new List<string>();
        string[] array = new string[2] { "EscapeFromTarkov", "EscapeFromTarkov_BE" };
        for (int i = 0; i < array.Length; i++)
        {
            Process[] processesByName = Process.GetProcessesByName(array[i]);
            foreach (Process obj in processesByName)
            {
                string text = ImagePath(obj.Id);
                if (text != null)
                {
                    list.Add(Path.GetDirectoryName(text));
                }
                obj.Dispose();
            }
        }
        list.AddRange(InstallLocationsFromRegistry());
        foreach (string item in list)
        {
            array = new string[2]
            {
                Path.Combine(item, "Logs"),
                Path.Combine(item, "build", "Logs")
            };
            foreach (string text2 in array)
            {
                if (Directory.Exists(text2))
                {
                    return text2;
                }
            }
        }
        return null;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern nint OpenProcess(uint access, bool inherit, int pid);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "QueryFullProcessImageNameW", SetLastError = true)]
    private static extern bool QueryFullProcessImageName(nint process, uint flags, [Out] char[] name, ref uint size);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(nint handle);

    private static string? ImagePath(int pid)
    {
        nint num = OpenProcess(4096u, inherit: false, pid);
        if (num == IntPtr.Zero)
        {
            return null;
        }
        try
        {
            char[] array = new char[1024];
            uint size = (uint)array.Length;
            return QueryFullProcessImageName(num, 0u, array, ref size) ? new string(array, 0, (int)size) : null;
        }
        finally
        {
            CloseHandle(num);
        }
    }

    private static IEnumerable<string> InstallLocationsFromRegistry()
    {
        List<string> list = new List<string>();
        string[] array = new string[2] { "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall", "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall" };
        RegistryKey[] array2 = new RegistryKey[2]
        {
            Registry.LocalMachine,
            Registry.CurrentUser
        };
        foreach (RegistryKey registryKey in array2)
        {
            string[] array3 = array;
            foreach (string name in array3)
            {
                using RegistryKey registryKey2 = registryKey.OpenSubKey(name);
                if (registryKey2 == null)
                {
                    continue;
                }
                string[] subKeyNames = registryKey2.GetSubKeyNames();
                foreach (string name2 in subKeyNames)
                {
                    using RegistryKey registryKey3 = registryKey2.OpenSubKey(name2);
                    string text = registryKey3?.GetValue("DisplayName") as string;
                    string text2 = registryKey3?.GetValue("InstallLocation") as string;
                    if (text != null && text2 != null && text.Contains("Escape from Tarkov", StringComparison.OrdinalIgnoreCase))
                    {
                        list.Add(text2.Trim('"'));
                    }
                }
            }
        }
        return list;
    }

    private void Tick()
    {
        if (!Monitor.TryEnter(_gate))
        {
            return;
        }
        try
        {
            if (DateTime.UtcNow >= _nextDirScan)
            {
                _nextDirScan = DateTime.UtcNow.AddSeconds(5.0);
                string text = FindLogsDir() ?? _logsDir;
                if (text != _logsDir)
                {
                    _logsDir = text;
                    Log.Write("游戏日志目录：" + (text ?? "未找到"));
                    this.PathsChanged?.Invoke(_logsDir, ScreenshotsDir);
                }
                string text2 = ((_logsDir == null) ? null : NewestSession(_logsDir));
                if (text2 != _sessionDir)
                {
                    bool num = _sessionDir != null;
                    _sessionDir = text2;
                    if (num)
                    {
                        LastRaid = null;
                        this.SessionStarted?.Invoke();
                    }
                    _sessionMode = null;
                    _offsets.Clear(); _timeline.Clear(); _notificationTimes.Clear(); LastRaid = null;
                    _pending.Clear();
                }
            }
            if (_sessionDir == null)
            {
                _primed = true;
                return;
            }
            foreach (string item in Directory.EnumerateFiles(_sessionDir, "*.log").OrderBy(f => f.Contains("application", StringComparison.OrdinalIgnoreCase) ? 0 : 1))
            {
                string? fileName = Path.GetFileName(item);
                bool flag = fileName.Contains("application", StringComparison.OrdinalIgnoreCase);
                bool flag2 = fileName.Contains("push-notifications", StringComparison.OrdinalIgnoreCase);
                if (!flag && !flag2)
                {
                    continue;
                }
                string text3 = ReadNew(item);
                if (text3 != null)
                {
                    if (flag)
                    {
                        ParseApplication(text3, live: _primed);
                    }
                    else
                    {
                        _notificationTimes.TryGetValue(item, out string stamp);
                        _notificationTimes[item] = ParseNotifications(text3, _timeline, stamp ?? "", _primed ? this.QuestChanged : null);
                    }
                }
            }
        }
        catch (Exception ex) when (((ex is IOException || ex is UnauthorizedAccessException) ? 1 : 0) != 0)
        {
            Log.Write("读取日志出错：" + ex.Message);
        }
        finally
        {
            _primed = true;
            Monitor.Exit(_gate);
        }
    }

    internal static string SessionKey(string raw) => raw.ToLowerInvariant() switch
    {
        "pvps" or "pvpseason" or "seasonal" or "szn" or "pvpseasonal" or "pvp-season" or "season" => "pvp-season",
        "pve" => "pve",
        "regular" or "pvp" => "regular",
        _ => "unknown"
    };
    internal static bool IsSeasonFolder(string folder)
    {
        var match = Regex.Match(Path.GetFileName(folder), @"^log_(\d{4}\.\d{2}\.\d{2})_.*?_1\.(\d+)\.");
        return match.Success && string.CompareOrdinal(match.Groups[1].Value, "2026.12.26") >= 0 && int.TryParse(match.Groups[2].Value, out int minor) && minor >= 4;
    }
    private static string? NewestSession(string logsDir)
    {
        try
        {
            return (from d in Directory.EnumerateDirectories(logsDir, "log_*")
                    orderby Directory.GetLastWriteTimeUtc(d) descending
                    select d).ThenByDescending<string, string>((string d) => d, StringComparer.Ordinal).FirstOrDefault();
        }
        catch (IOException)
        {
            return null;
        }
    }

    private string? ReadNew(string file)
    {
        using FileStream fileStream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        _offsets.TryGetValue(file, out var value);
        if (fileStream.Length < value)
        {
            _pending.Remove(file); _notificationTimes.Remove(file);
            if (Path.GetFileName(file).Contains("application", StringComparison.OrdinalIgnoreCase))
            {
                _timeline.Clear(); LastRaid = null; _sessionMode = null; SessionStarted?.Invoke();
            }
            value = 0L;
        }
        if (fileStream.Length == value)
        {
            return null;
        }
        fileStream.Seek(value, SeekOrigin.Begin);
        byte[] array = new byte[fileStream.Length - value];
        int num = fileStream.ReadAtLeast(array, array.Length, throwOnEndOfStream: false);
        _offsets[file] = value + num;
        _pending.TryGetValue(file, out string value2);
        string text = value2 + Encoding.UTF8.GetString(array, 0, num);
        int num2 = text.LastIndexOf('\n');
        if (num2 < 0)
        {
            _pending[file] = text;
            return null;
        }
        _pending[file] = text.Substring(num2 + 1);
        return text.Substring(0, num2 + 1);
    }

    [GeneratedRegex("^(\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2}).*?Ip: ([^,]+),.*?Location: ([^,]+),.*?shortId: ([A-Za-z0-9]+)", RegexOptions.Multiline)]
    private static partial Regex RaidRegex();

    [GeneratedRegex("^(\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2}).*?PVE transit hop .*?location:(\\S+)", RegexOptions.Multiline)]
    private static partial Regex TransitRegex();

    [GeneratedRegex("^(\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2}).*?scene preset path:maps/([A-Za-z0-9_]+)", RegexOptions.Multiline)]
    private static partial Regex SceneRegex();

    private static string? LocationFromScene(string scene)
    {
        if (SceneLocations.TryGetValue(scene, out string value))
        {
            return value;
        }
        if (scene.Contains("hideout", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }
        if (!scene.EndsWith("_preset", StringComparison.OrdinalIgnoreCase))
        {
            return scene;
        }
        int length = "_preset".Length;
        return scene.Substring(0, scene.Length - length);
    }

    private void ParseApplication(string text, bool live)
    {
        var markers = ModeLine.Matches(text);
        var changes = new List<(int Index, string Mode)>();
        foreach (Match m in markers)
        {
            string mode = Key(m.Groups[2].Value, IsSeasonFolder(_sessionDir));
            _timeline.Add((StampKey(m.Groups[1].Value), mode));
            changes.Add((m.Index, mode));
        }
        _timeline.Sort((a, b) => string.CompareOrdinal(a.At, b.At));
        List<(int, RaidInfo)> list = new List<(int, RaidInfo)>();
        foreach (Match item3 in RaidRegex().Matches(text))
        {
            list.Add((item3.Index, new RaidInfo(item3.Groups[3].Value.Trim(), item3.Groups[2].Value.Trim(), item3.Groups[4].Value, _sessionMode, item3.Groups[1].Value)));
        }
        foreach (Match item4 in TransitRegex().Matches(text))
        {
            list.Add((item4.Index, new RaidInfo(item4.Groups[2].Value, null, null, "pve", item4.Groups[1].Value)));
        }
        foreach (Match item5 in SceneRegex().Matches(text))
        {
            string text3 = LocationFromScene(item5.Groups[2].Value);
            if (text3 != null)
            {
                list.Add((item5.Index, new RaidInfo(text3, null, null, _sessionMode, item5.Groups[1].Value)));
            }
        }
        var raids = list.GroupBy(x => x.Item1).ToDictionary(x => x.Key, x => x.First().Item2);
        var modes = changes.ToDictionary(x => x.Index, x => x.Mode);
        foreach (int index in raids.Keys.Union(modes.Keys).OrderBy(x => x))
        {
            if (modes.TryGetValue(index, out string key))
            {
                if (key != _sessionMode) { _sessionMode = key; LastRaid = null; if (live) ModeDetected?.Invoke(key); }
            }
            if (raids.TryGetValue(index, out var raid) && AppPaths.Valid(_sessionMode))
            {
                if (!DateTime.TryParse(raid.Time, CultureInfo.InvariantCulture, DateTimeStyles.None, out var when) || Math.Abs((DateTime.Now - when).TotalHours) > 3) continue;
                LastRaid = raid with { Mode = _sessionMode };
                if (live) RaidStarted?.Invoke(LastRaid);
            }
        }
    }

    private static string ParseNotifications(string text, List<(string At, string Mode)> points, string stamp, Action<QuestEvent>? sink)
    {
        foreach (Match m in Events.Matches(text))
        {
            if (m.Groups[1].Success) { stamp = m.Groups[1].Value; continue; }
            string mode = ResolveAt(points, stamp);
            if (!AppPaths.Valid(mode)) continue;
            string status = m.Groups[3].Value switch { "successMessageText" => "complete", "failMessageText" => "failed", _ => "started" };
            sink?.Invoke(new QuestEvent(m.Groups[2].Value, status, mode, stamp));
        }
        return stamp;
    }
    public List<QuestEvent> ReadQuestHistory()
    {
        string? dir;
        lock (_gate) dir = _logsDir ?? FindLogsDir();
        return ReadHistoryFrom(dir);
    }

    internal static List<QuestEvent> ReadHistoryFrom(string? dir)
    {
        var result = new List<QuestEvent>();
        if (dir == null || !Directory.Exists(dir)) return result;
        try
        {
            foreach (var folder in Directory.GetDirectories(dir, "log_*"))
            {
                try
                {
                    var marks = new List<(string At, string Mode)>();
                    foreach (var path in Directory.GetFiles(folder, "*application*.log"))
                    {
                        foreach (Match m in ModeLine.Matches(ReadAllShared(path))) marks.Add((StampKey(m.Groups[1].Value), Key(m.Groups[2].Value, IsSeasonFolder(folder))));
                    }
                    if (marks.Count == 0) continue;
                    marks.Sort((a, b) => string.CompareOrdinal(a.At, b.At));
                    foreach (var path in Directory.GetFiles(folder, "*push-notifications*.log")) ParseNotifications(ReadAllShared(path), marks, "", result.Add);
                }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Log.Write("日志读取失败 " + e.Message); }
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Log.Write(e.Message); }
        return result.Distinct().OrderBy(x => x.Time, StringComparer.Ordinal).ToList();
    }

    private static string ReadAllShared(string path)
    {
        using FileStream stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using StreamReader streamReader = new StreamReader(stream, Encoding.UTF8);
        return streamReader.ReadToEnd();
    }

    public void PrimeCurrentSession()
    {
        Tick();
    }

    private void SetupScreenshots()
    {
        _shotWatcher?.Dispose();
        _shotWatcher = null;
        string text = _shotsOverride ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Personal), "Escape from Tarkov", "Screenshots");
        try
        {
            Directory.CreateDirectory(text);
        }
        catch (Exception ex) when (((ex is IOException || ex is UnauthorizedAccessException) ? 1 : 0) != 0)
        {
            Log.Write("截图目录不可用：" + ex.Message);
            ScreenshotsDir = null;
            this.PathsChanged?.Invoke(_logsDir, null);
            return;
        }
        ScreenshotsDir = text;
        FileSystemWatcher fileSystemWatcher = new FileSystemWatcher(text, "*.png")
        {
            NotifyFilter = NotifyFilters.FileName,
            EnableRaisingEvents = true
        };
        fileSystemWatcher.Created += delegate (object _, FileSystemEventArgs e)
        {
            OnScreenshot(e.FullPath);
        };
        fileSystemWatcher.Renamed += delegate (object _, RenamedEventArgs e)
        {
            OnScreenshot(e.FullPath);
        };
        _shotWatcher = fileSystemWatcher;
        this.PathsChanged?.Invoke(_logsDir, ScreenshotsDir);
    }

    [GeneratedRegex("_(-?\\d+(?:\\.\\d+)?), (-?\\d+(?:\\.\\d+)?), (-?\\d+(?:\\.\\d+)?)_(-?\\d+(?:\\.\\d+)?), (-?\\d+(?:\\.\\d+)?), (-?\\d+(?:\\.\\d+)?), (-?\\d+(?:\\.\\d+)?)_")]
    private static partial Regex ShotRegex();

    public static PositionInfo? ParseScreenshotName(string fileName)
    {
        Match m = ShotRegex().Match(fileName);
        if (!m.Success)
        {
            return null;
        }
        return new PositionInfo(G(1), G(2), G(3), G(4), G(5), G(6), G(7), fileName, DateTime.Now.ToString("HH:mm:ss"));
        double G(int i)
        {
            return double.Parse(m.Groups[i].Value, CultureInfo.InvariantCulture);
        }
    }

    private void OnScreenshot(string path)
    {
        PositionInfo positionInfo = ParseScreenshotName(Path.GetFileName(path));
        if ((object)positionInfo == null)
        {
            return;
        }
        this.PositionChanged?.Invoke(positionInfo);
        if (!_deleteScreenshots)
        {
            return;
        }
        ThreadPool.QueueUserWorkItem(delegate
        {
            for (int i = 0; i < 10; i++)
            {
                Thread.Sleep(1000);
                try
                {
                    File.Delete(path);
                    break;
                }
                catch (IOException)
                {
                }
                catch (UnauthorizedAccessException)
                {
                    break;
                }
            }
        });
    }

    public void Dispose()
    {
        _timer?.Dispose();
        _shotWatcher?.Dispose();
    }
}
