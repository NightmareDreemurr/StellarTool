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
    var recorder = new ReplayRecorder(new Uri("http://127.0.0.1:9/api/ingest"),
        "fixture", "https://replay.invalid", new string('a', 64), warnings.Add);
    var origin = Stopwatch.GetTimestamp();
    var endNote = new Dictionary<int, long> { [1] = 15_822_000L };
    recorder.Input(true, 0, 0, origin);
    recorder.Begin(12077, 4, 0, "Fixture", null, 12.34, origin, endNote, (16, 27, 4333, 17100));
    recorder.Input(true, 1, 0, Stamp(origin, 0.03));
    recorder.Input(true, 0, 1, Stamp(origin, 62_000.35));
    recorder.Slide(1, 3, 11, false, Stamp(origin, 158_209.39));
    recorder.Slide(1, 3, 11, false, Stamp(origin, 158_209.41));
    recorder.Slide(1, 8, 11, false, Stamp(origin, 158_209.43));
    recorder.Hit(1, 2, 14.26, false);
    recorder.Hit(1, 3, 27, false);
    recorder.Judge(1, 7, Stamp(origin, 158_210.11));
    recorder.Slide(1, 0, 11, true, Stamp(origin, 158_210.12));
    recorder.Finish("result", Stamp(origin, 159_000), 99.99);

    var restartOrigin = Stamp(origin, 200_000);
    recorder.Begin(12077, 4, 0, "Fixture", null, -120, restartOrigin, endNote, (20, 18, 5000, null));
    recorder.Input(true, 4, 3, Stamp(restartOrigin, 40));
    recorder.Input(true, 0, 0, Stamp(restartOrigin, 65_120.46));
    recorder.Finish("restart", Stamp(restartOrigin, 65_121.00));

    var nextOrigin = Stamp(restartOrigin, 80_000);
    recorder.Begin(12077, 4, 0, "Fixture", null, 0, nextOrigin, endNote);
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
        timing.GetProperty("noteDelay").GetInt64() == 4333 && timing.GetProperty("gameVersion").GetUInt32() == 17100,
        "The cabinet's timing options must survive serialization");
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
    var hit = completed.GetProperty("judgmentDetails")[0];
    Check(hit.GetArrayLength() == 6 && hit[0].GetInt32() == 1 && hit[1].GetInt32() == 2 &&
        hit[2].GetInt64() == 1426 && !hit[3].GetBoolean() && hit[4].ValueKind == JsonValueKind.Null &&
        hit[5].ValueKind == JsonValueKind.Null,
        "Button 3 and its native +14.26 ms offset must travel together with the judged note");
    var judgment = completed.GetProperty("judgments")[0];
    Check(judgment[0].GetInt64() == 15_822_245L &&
        judgment[1].GetInt64() == 15_822_000L && judgment[3].GetInt32() == 1, "The observed judgment time and its note time both survive");
    var firstRestart = rows.Single(row => row.GetProperty("duration").GetInt64() == 6_500_100L);
    Check(firstRestart.GetProperty("judgmentDetails").GetArrayLength() == 0,
        "Quick Retry must not carry the previous attempt's button and offset");
    var restartTiming = firstRestart.GetProperty("timingAdjustments");
    Check(restartTiming.GetProperty("a").GetInt32() == 20 && restartTiming.GetProperty("b").GetInt32() == 18,
        "A restart must record the current timing options");
    Check(firstRestart.GetProperty("slideProgress").GetArrayLength() == 0,
        "Restart must not carry over the previous slide states");
    Check(firstRestart.GetProperty("inputStates")[1][0].GetInt64() == 0 &&
        firstRestart.GetProperty("inputStates")[2][0].GetInt64() == 6_500_046L,
        "Lead-in stays at zero and a later quick restart retains its own duration");
    var secondRestart = rows.Single(row => row.GetProperty("duration").GetInt64() == 80_075L);
    Check(secondRestart.GetProperty("timingAdjustments").ValueKind == JsonValueKind.Null,
        "A later attempt without timing metadata must not inherit it");
    Check(secondRestart.GetProperty("inputStates")[1][0].GetInt64() == 60_010L,
        "The next attempt must anchor to its new song clock");
    Console.WriteLine("Replay clock preserved elapsed time, judgments and 0.01 ms input timing across result and restart.");
}
finally
{
    Directory.SetCurrentDirectory(workingDirectory);
    directory.Delete(recursive: true);
}
