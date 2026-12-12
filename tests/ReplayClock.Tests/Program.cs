using System.Diagnostics;
using System.Text.Json;
using StellarTool.Mod;

static void Check(bool condition, string failure)
{
    if (!condition) throw new InvalidOperationException(failure);
}

static long Stamp(long origin, double elapsedMs) =>
    origin + (long)Math.Round(elapsedMs * Stopwatch.Frequency / 1000);

ReplayHidTests.Run();
ReplayTouchSignalTests.Run();

var workingDirectory = Directory.GetCurrentDirectory();
var directory = Directory.CreateTempSubdirectory("stellar-replay-clock-");
var warnings = new List<string>();
try
{
    Directory.SetCurrentDirectory(directory.FullName);
    if (args.Contains("--bridge-smoke")) await ReplayBridgeTests.Run();
    var recorder = new ReplayRecorder(new Uri("http://127.0.0.1:9/api/ingest"),
        "fixture", "https://replay.invalid", new string('a', 64), warnings.Add);
    var origin = Stopwatch.GetTimestamp();
    var endNote = new Dictionary<int, long> { [1] = 15_822_000L };
    recorder.Input(true, 0, 0, origin);
    recorder.Begin(12077, 4, 0, "Fixture", null, 12.34, origin, endNote,
        (16, 27, 5333, 27000u));
    recorder.Input(true, 1, 0, Stamp(origin, 0.03));
    recorder.MusicStarted(Stamp(origin, 90.31));
    recorder.MusicStarted(Stamp(origin, 91.03));
    recorder.ObserveMusic(12, Stamp(origin, 110.45));
    recorder.ObserveMusic(50, Stamp(origin, 280));
    recorder.Input(true, 0, 1, Stamp(origin, 62_000.35));
    recorder.Slide(1, 3, 11, false, Stamp(origin, 158_209.39));
    recorder.Slide(1, 3, 11, false, Stamp(origin, 158_209.41));
    recorder.Slide(1, 8, 11, false, Stamp(origin, 158_209.43));
    recorder.SlideHit(1, 41, 1UL << 33, Stamp(origin, 158_209.47));
    recorder.Hit(1, null, -17.56, false);
    recorder.Judge(1, 7, Stamp(origin, 158_210.11));
    recorder.Slide(1, 0, 11, true, Stamp(origin, 158_210.12));
    recorder.Finish("result", Stamp(origin, 159_000), 99.99);

    var restartOrigin = Stamp(origin, 200_000);
    recorder.Begin(12077, 4, 0, "Fixture", null, -120, restartOrigin, endNote,
        (30, 20, 7667, 27100u));
    recorder.Input(true, 4, 3, Stamp(restartOrigin, 40));
    recorder.MusicStarted(Stamp(restartOrigin, 215));
    recorder.Input(true, 0, 0, Stamp(restartOrigin, 65_120.46));
    recorder.Finish("restart", Stamp(restartOrigin, 65_121.00));

    var nextOrigin = Stamp(restartOrigin, 80_000);
    var directNotes = new Dictionary<int, long>
    {
        [0] = 10_000, [1] = 20_000, [2] = 30_000, [3] = 40_000, [4] = 50_000,
    };
    recorder.Begin(12077, 4, 0, "Fixture", null, 0, nextOrigin, directNotes);
    recorder.Hit(0, 2, 14.26, false);
    recorder.Judge(0, 10, Stamp(nextOrigin, 114.26));
    recorder.Hit(1, 24, -19.75, true);
    recorder.Judge(1, 4, Stamp(nextOrigin, 180.25));
    recorder.Hit(2, 41, double.NaN, true);
    recorder.Judge(2, 7, Stamp(nextOrigin, 300));
    recorder.Hit(3, 42, 0, false);
    recorder.Judge(3, 7, Stamp(nextOrigin, 400));
    recorder.Judge(4, 14, Stamp(nextOrigin, 500));
    recorder.Input(true, 8, 0, Stamp(nextOrigin, 600.10));
    recorder.Finish("restart", Stamp(nextOrigin, 800.75));
    recorder.Stop();

    var rows = Directory.GetFiles("UserData", "*.json", SearchOption.AllDirectories)
        .Select(file => JsonDocument.Parse(File.ReadAllText(file)).RootElement.Clone()).ToArray();
    Check(warnings.Count == 0 && rows.Length == 3, "All three attempts must be sealed");
    var completed = rows.Single(row => row.GetProperty("reason").GetString() == "result");
    Check(completed.GetProperty("duration").GetInt64() == 15_901_234L, "A full song must retain its duration");
    var timing = completed.GetProperty("timingAdjustments");
    Check(timing.GetProperty("a").GetInt32() == 16 && timing.GetProperty("b").GetInt32() == 27 &&
        timing.GetProperty("noteDelay").GetInt64() == 5333 && timing.GetProperty("gameVersion").GetUInt32() == 27000,
        "The timing snapshot uses native option IDs and centi-milliseconds");
    Check(completed.GetProperty("audioZero").GetInt64() == 11079L,
        "The first plausible advancing audio clock should refine the request origin once");
    var diagnostic = completed.GetProperty("judgmentDetails")[0];
    Check(diagnostic[0].GetInt32() == 1 && diagnostic[1].GetInt32() == 41 &&
        diagnostic[2].GetInt64() == -1756 && !diagnostic[3].GetBoolean() &&
        diagnostic[4].GetInt64() == 15_822_181L && diagnostic[5].GetUInt64() == 1UL << 33,
        "The judgment must retain the exact sensor, calibrated offset and previous sensor frame");
    Check(rows.Any(row => row.GetProperty("audioZero").ValueKind == JsonValueKind.Null) &&
        rows.Any(row => row.GetProperty("audioZero").ValueKind == JsonValueKind.Number &&
            row.GetProperty("audioZero").GetInt64() == 9500L),
        "Each attempt must independently record observed audio, command fallback or no anchor");
    var input = completed.GetProperty("inputStates");
    Check(input[0][0].GetInt64() == 0 && input[1][0].GetInt64() == 1237L &&
        input[2][0].GetInt64() == 6_201_269L, "Input timestamps must share the song clock at 0.01 ms resolution");
    Check(completed.GetProperty("version").GetInt32() == 2 &&
        completed.GetProperty("noteCount").GetInt32() == 2, "Native note indices are zero-based");
    var slide = completed.GetProperty("slideProgress");
    Check(slide.GetArrayLength() == 3 && slide[0][0].GetInt64() == 15_822_173L &&
        slide[0][1].GetInt32() == 1 && slide[0][2].GetInt32() == 3 &&
        slide[1][2].GetInt32() == 8 && slide[1][3].GetInt32() == 11 &&
        slide[2][0].GetInt64() == 15_822_246L && slide[2][2].GetInt32() == 8 &&
        slide[2][4].GetBoolean(), "Record native changes and cleanup, without repeats or artificial completion");
    var judgment = completed.GetProperty("judgments")[0];
    Check(judgment[0].GetInt64() == 15_822_245L &&
        judgment[1].GetInt64() == 15_822_000L && judgment[3].GetInt32() == 1, "The observed judgment time and its note time both survive");
    var firstRestart = rows.Single(row => row.GetProperty("duration").GetInt64() == 6_500_100L);
    Check(firstRestart.GetProperty("timingAdjustments").GetProperty("a").GetInt32() == 30 &&
        firstRestart.GetProperty("timingAdjustments").GetProperty("b").GetInt32() == 20 &&
        firstRestart.GetProperty("timingAdjustments").GetProperty("noteDelay").GetInt64() == 7667,
        "Restart snapshots its own timing options");
    Check(firstRestart.GetProperty("slideProgress").GetArrayLength() == 0,
        "Restart must not carry over the previous slide states");
    Check(firstRestart.GetProperty("inputStates")[1][0].GetInt64() == 0 &&
        firstRestart.GetProperty("inputStates")[2][0].GetInt64() == 6_500_046L,
        "Lead-in stays at zero and a later quick restart retains its own duration");
    var secondRestart = rows.Single(row => row.GetProperty("duration").GetInt64() == 80_075L);
    Check(secondRestart.GetProperty("timingAdjustments").ValueKind == JsonValueKind.Null,
        "An unavailable snapshot stays unknown");
    Check(secondRestart.GetProperty("inputStates")[1][0].GetInt64() == 60_010L,
        "The next attempt must anchor to its new song clock");
    var hits = secondRestart.GetProperty("judgmentDetails");
    Check(hits.GetArrayLength() == 4, "A miss without an observed trigger has no invented diagnostics");
    Check(hits[0][0].GetInt32() == 0 && hits[0][1].GetInt32() == 2 && hits[0][2].GetInt64() == 1426,
        "A late native button hit retains the source and signed offset");
    Check(hits[1][0].GetInt32() == 1 && hits[1][1].GetInt32() == 24 &&
        hits[1][2].GetInt64() == -1975 && hits[1][3].GetBoolean(),
        "An early native touch hold keeps its actual region and head offset");
    Check(hits[2][1].GetInt32() == 41 && hits[2][2].ValueKind == JsonValueKind.Null &&
        !hits[2][3].GetBoolean(), "A known source survives an unavailable offset");
    Check(hits[3][1].ValueKind == JsonValueKind.Null && hits[3][2].GetInt64() == 0,
        "An unknown source does not erase a recorded zero offset");
    Console.WriteLine("Replay clock preserved elapsed time, judgments and 0.01 ms input timing across result and restart.");
}
finally
{
    Directory.SetCurrentDirectory(workingDirectory);
    directory.Delete(recursive: true);
}
