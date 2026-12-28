using System;
using System.IO;

namespace TarkovHelper;

internal static class AppPaths
{
    public static readonly string DataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "TarkovHelper-Trio");

    public static readonly string CacheDir = Path.Combine(DataDir, "cache");

    public static readonly string ModeFile = Path.Combine(DataDir, "mode.txt");
    public static bool Valid(string? key) => key is "pve" or "regular" or "pvp-season";
    private static string ReadMode()
    {
        var key = File.Exists(ModeFile) ? File.ReadAllText(ModeFile).Trim() : null;
        return Valid(key) ? key! : "pvp-season";
    }
    public static string Mode { get; private set; } = ReadMode();
    public static string StatePath => Path.Combine(DataDir, Mode + ".json");
    public static void Select(string mode)
    {
        if (!Valid(mode)) throw new InvalidDataException();
        var path = Path.Combine(DataDir, mode + ".json");
        if (File.Exists(path) && System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(path))?["gameMode"]?.GetValue<string>() != mode) throw new InvalidDataException();
        File.WriteAllText(ModeFile + ".tmp", mode);
        File.Move(ModeFile + ".tmp", ModeFile, true);
        Mode = mode;
    }

    public static readonly string WebViewDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TarkovHelper-Trio", "WebView2");

    public static readonly string WebDir = Path.Combine(AppContext.BaseDirectory, "web");
}
