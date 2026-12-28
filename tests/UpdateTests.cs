using System.Text.Json.Nodes;
using TarkovHelper;
using Velopack.Locators;

internal static class UpdateTests
{
    // Use a temporary package cache. Do not launch an installer or update the running app.
    public static async Task RunAsync(string source)
    {
        var root = Directory.CreateTempSubdirectory("TrioUpdates-");
        try
        {
            var current = typeof(AppUpdates).Assembly.GetName().Version!.ToString(3);
            string feed = source == "--live" ? AppUpdates.Feed : Path.GetFullPath(source);
            async Task Check(string version, string location, string expected)
            {
                var cache = root.CreateSubdirectory(Guid.NewGuid().ToString("N"));
                var locator = new TestVelopackLocator(AppUpdates.PackageId, version, cache.FullName);
                var phases = new List<string>();
                var updater = new AppUpdates(s => phases.Add(s.Phase), locator, location);
                await updater.CheckAsync();
                if (updater.Status.Phase != expected)
                    throw new Exception($"Expected {expected} for {version}, got {string.Join(",", phases)}");
                if (expected == "ready")
                {
                    await updater.CheckAsync();
                    if (phases.Count(p => p == "downloading") != 1 || !updater.Status.Text.Contains("v" + current))
                        throw new Exception("Duplicate download or unexpected version");
                }
                Console.WriteLine($"PASS: {version} -> {expected}");
            }
            await Check(current, feed, "current");
            await Check("3.0.0", feed, "ready");
            if (source == "--live") return;
            await Check("99.0.0", feed, "current");
            var bad = root.CreateSubdirectory("bad");
            string manifest = Path.Combine(bad.FullName, "releases.win.json");
            var json = JsonNode.Parse(File.ReadAllText(Path.Combine(feed, "releases.win.json")))!;
            var asset = json["Assets"]![0]!;
            var file = asset["FileName"]!.GetValue<string>();
            File.WriteAllText(manifest, json.ToJsonString());
            var bytes = File.ReadAllBytes(Path.Combine(feed, file));
            bytes[bytes.Length / 2] ^= 1;
            File.WriteAllBytes(Path.Combine(bad.FullName, file), bytes);
            await Check("3.0.0", bad.FullName, "error");
            asset["PackageId"] = "Different.App";
            File.WriteAllText(manifest, json.ToJsonString());
            await Check("3.0.0", bad.FullName, "error");
        }
        finally { root.Delete(recursive: true); }
    }
}
