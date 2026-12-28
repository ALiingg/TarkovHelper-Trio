using System;
using System.CodeDom.Compiler;
using System.Collections.Concurrent;
using System.IO;
using System.Net;
using System.Linq;
using System.Net.Http;
using System.Text.RegularExpressions;

using System.Threading;
using System.Threading.Tasks;

namespace TarkovHelper;

internal static partial class DataCache
{
    public sealed record Entry(string FilePath, string ContentType);

    private static readonly HttpClient Http = CreateClient();

    private static readonly ConcurrentDictionary<string, SemaphoreSlim> Locks = new ConcurrentDictionary<string, SemaphoreSlim>();

    private static readonly ConcurrentDictionary<string, byte> Refreshing = new();
    private static async Task WarmAsync(string path, string file)
    {
        try { await GetAsync(path, true).ConfigureAwait(false); }
        catch (Exception ex) { Log.Write("后台更新失败 " + path + " " + ex.Message); }
        finally { Refreshing.TryRemove(file, out _); }
    }
    private static HttpClient CreateClient()
    {
        HttpClient httpClient = new HttpClient(new HttpClientHandler
        {
            AutomaticDecompression = DecompressionMethods.All
        });
        httpClient.Timeout = TimeSpan.FromSeconds(90L);
        httpClient.DefaultRequestHeaders.UserAgent.ParseAdd("TarkovHelper/3.0");
        return httpClient;
    }

    private static (string url, TimeSpan maxAge, string contentType)? Resolve(string path)
    {
        Match match = JsonPath().Match(path);
        if (match.Success)
        {
            return ("https://json.tarkov.dev/" + match.Groups[1].Value + "/" + match.Groups[2].Value, TimeSpan.FromHours(3), "application/json");
        }
        if (path == "meta/maps")
        {
            return ("https://raw.githubusercontent.com/the-hideout/tarkov-dev/main/src/data/maps.json", TimeSpan.FromHours(3), "application/json");
        }
        match = SvgPath().Match(path);
        if (match.Success)
        {
            return ("https://assets.tarkov.dev/maps/svg/" + match.Groups[1].Value, TimeSpan.FromHours(3), "image/svg+xml");
        }
        match = EftMapPath().Match(path);
        if (match.Success)
        {
            return ("https://www.eftarkov.com/map/" + match.Groups[1].Value, TimeSpan.FromHours(3), "text/html; charset=utf-8");
        }
        if (path == "eft/js/interactive-map")
        {
            return ("https://www.eftarkov.com/assets/js/interactive-map.js", TimeSpan.FromHours(3), "text/javascript; charset=utf-8");
        }
        return null;
    }

    [GeneratedRegex("^eft/map/([0-9a-f]{24})$")]
    private static partial Regex EftMapPath();

    [GeneratedRegex("^(regular|pve|pvp-season)/((?:maps|tasks|items|traders|hideout|barters|crafts)(?:_(?:zh|en))?)$")]
    private static partial Regex JsonPath();

    [GeneratedRegex("^svg/([A-Za-z0-9_\\-]+\\.svg)$")]
    private static partial Regex SvgPath();

    public static async Task<Entry?> GetAsync(string path, bool forceRefresh)
    {
        (string, TimeSpan, string)? tuple = Resolve(path);
        if (!tuple.HasValue)
        {
            return null;
        }
        (string, TimeSpan, string) value = tuple.Value;
        string url = value.Item1;
        TimeSpan maxAge = value.Item2;
        string contentType = value.Item3;
        string file = Path.Combine(AppPaths.CacheDir, path.Replace('/', Path.DirectorySeparatorChar));
        if (contentType == "application/json")
        {
            file += ".json";
        }
        if (!forceRefresh && File.Exists(file))
        {
            if (DateTime.UtcNow - File.GetLastWriteTimeUtc(file) >= maxAge && Refreshing.TryAdd(file, 0)) _ = WarmAsync(path, file);
            return new Entry(file, contentType);
        }
        SemaphoreSlim gate = Locks.GetOrAdd(file, (string _) => new SemaphoreSlim(1, 1));
        await gate.WaitAsync().ConfigureAwait(continueOnCapturedContext: false);
        try
        {
            FileInfo info = new FileInfo(file);
            if (info.Exists && DateTime.UtcNow - info.LastWriteTimeUtc < maxAge && !forceRefresh)
            {
                return new Entry(file, contentType);
            }
            try
            {
                byte[] bytes = await Http.GetByteArrayAsync(url).ConfigureAwait(continueOnCapturedContext: false);
                if (contentType == "application/json")
                {
                    try
                    {
                        using var doc = System.Text.Json.JsonDocument.Parse(bytes);
                        if (path == "meta/maps" ? doc.RootElement.ValueKind != System.Text.Json.JsonValueKind.Array || doc.RootElement.GetArrayLength() < 1 : doc.RootElement.ValueKind != System.Text.Json.JsonValueKind.Object || !doc.RootElement.TryGetProperty("data", out var obj) || obj.ValueKind != System.Text.Json.JsonValueKind.Object || !obj.EnumerateObject().Any()) throw new IOException("无效数据");
                    }
                    catch (System.Text.Json.JsonException e) { throw new IOException("数据不完整", e); }
                }
                if (contentType == "image/svg+xml" && !System.Text.Encoding.UTF8.GetString(bytes).Contains("<svg")) throw new IOException("底图无效");
                if (bytes.Length == 0)
                {
                    throw new IOException("empty response");
                }
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                string temp = file + ".tmp";
                await File.WriteAllBytesAsync(temp, bytes).ConfigureAwait(continueOnCapturedContext: false);
                for (int n = 0; ; n++)
                {
                    try { File.Move(temp, file, overwrite: true); break; }
                    catch (Exception ex) when (n < 4 && (ex is IOException or UnauthorizedAccessException)) { await Task.Delay(60 * (n + 1)).ConfigureAwait(false); }
                }
                Log.Write($"已下载 {url}（{bytes.Length / 1024} KB）");
            }
            catch (Exception ex) when (((ex is HttpRequestException || ex is IOException || ex is TaskCanceledException) ? 1 : 0) != 0)
            {
                Log.Write("下载失败 " + url + "：" + ex.Message);
                if (!info.Exists)
                {
                    throw;
                }
            }
            return new Entry(file, contentType);
        }
        finally
        {
            gate.Release();
        }
    }
}
