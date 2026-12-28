using TarkovHelper;

// Only synthetic data. Never connect to the live log or screenshot watcher.
var root = Directory.CreateTempSubdirectory("TrioTests-");
try
{
    var current = root.CreateSubdirectory("log_2026.12.28_08-00-00_1.4.0.0.1");
    var old = root.CreateSubdirectory("log_2026.11.07_08-00-00_1.3.0.1.1");
    const string id = "000000000000000000000001";
    string Event(string stamp, string status) =>
        $"2026-12-28 08:00:{stamp}|push\n\"templateId\": \"{id} {status}\"\n";
    File.WriteAllText(Path.Combine(current.FullName, "application.log"), """
        2026-12-28 08:00:01.010|Session mode: Pve
        2026-12-28 08:00:02.100|Session mode: Regular
        2026-12-28 08:00:02.700|Session mode: PvpSeason
        2026-12-28 08:00:03.001|Session mode: Unknown
        2026-12-28 08:00:04.002|Session mode: Regular
        2026-12-28 08:00:04.002|Session mode: Pve
        """);
    File.WriteAllText(Path.Combine(current.FullName, "push-notifications.log"),
        Event("00.500", "description") + Event("01.020", "description") +
        Event("02.100", "description") + Event("02.170", "failMessageText") +
        Event("02.790", "successMessageText") + Event("02.790", "successMessageText") +
        Event("03.010", "description") + Event("05.200", "description"));
    File.WriteAllText(Path.Combine(old.FullName, "application.log"), "2026-11-07 08:00:01.001|Session mode: PvpSeason");
    File.WriteAllText(Path.Combine(old.FullName, "push-notifications.log"),
        Event("02.070", "description").Replace("2026-12-28", "2026-11-07"));

    var events = GameWatcher.ReadHistoryFrom(root.FullName);
    var expected = new[] { ("pve", "started"), ("regular", "failed"), ("pvp-season", "complete") };
    if (!events.Select(e => (e.Mode, e.Status)).SequenceEqual(expected) || events.Any(e => e.TaskId != id))
        throw new Exception("Unexpected history: " + string.Join(", ", events));
    Console.WriteLine("PASS: mixed timeline, same-second switches, unknown and ambiguous events, old season, duplicates");
}
finally
{
    root.Delete(recursive: true);
}

if (args.Length == 1) await UpdateTests.RunAsync(args[0]);
