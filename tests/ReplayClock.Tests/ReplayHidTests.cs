using System.Diagnostics;
using StellarTool.Mod;

internal static class ReplayHidTests
{
    internal static void Run()
    {
        DecodeNativeReport();
        PreserveEdgesAndCutoff();
        RejectIncompleteTrack();
        Console.WriteLine("Maimoller Replay HID mapping, timestamps, attempt cutoff and game-input fallback checks passed.");
    }

    private static void DecodeNativeReport()
    {
        var report = new byte[64];
        report[0] = 1;
        int touchIndex = 0;
        for (int offset = 1; offset <= 5; offset++)
        {
            for (int bit = 0; bit < (offset == 3 ? 2 : 8); bit++)
            {
                report[offset] = (byte)(1 << bit);
                Check(MaimollerReplayReader.TryDecode(report, 64, out int keys, out ulong sensors) &&
                    keys == 0 && sensors == 1UL << touchIndex, $"Native touch bit {touchIndex}");
                touchIndex++;
            }
            report[offset] = 0;
        }
        report[3] = 0xfc;
        report[6] = 0xa5;
        report[7] = 0x0f;
        Check(MaimollerReplayReader.TryDecode(report, 64, out int buttonMask, out ulong touchMask) &&
            buttonMask == 0xa5 && touchMask == 0, "Button byte and exclusion of auxiliary input");
        Check(!MaimollerReplayReader.TryDecode(report, 63, out _, out _), "Reject a truncated report");
        report[0] = 2;
        Check(!MaimollerReplayReader.TryDecode(report, 64, out _, out _), "Reject another report ID");
    }

    private static void PreserveEdgesAndCutoff()
    {
        long origin = Stopwatch.Frequency;
        long Stamp(double ms) => origin + (long)Math.Round(ms * Stopwatch.Frequency / 1000);
        var source = new InputCaptureBuffer();
        source.Publish(0, 0, 1, 0, true, Stamp(-2));
        source.Publish(0, 0, 0, 0, true, Stamp(-1));
        var track = ReplayHidInput.TryBegin(source, origin, 0, 100)!;
        source.Publish(1UL << 33, 0, 128, 0, true, Stamp(2.01));
        source.Publish(1UL << 33, 0, 128, 0, true, Stamp(2.51));
        source.Publish(0, 0, 0, 0, true, Stamp(3.02));
        Check(track.Drain(), "Press and release inside a single game frame should survive");
        source.Publish(2, 0, 1, 0, true, Stamp(4.03));
        source.Publish(8, 0, 2, 0, true, Stamp(10));
        var states = track.Finish(Stamp(5))!;
        Check(states.Count == 4, "Exclude previous-attempt edges, duplicate reports, and post-cutoff edges");
        Check((long)states[1][0] == 201 && (int)states[1][1] == 128 && (ulong)states[1][2] == 1UL << 33,
            "Store the HID timestamp and both masks from the same report");
        Check((long)states[2][0] == 302 && (int)states[2][1] == 0 && (ulong)states[2][2] == 0,
            "Preserve the independent release timestamp");
        Check((long)states[3][0] == 403, "Drain the final HID event through result time");
        var retry = ReplayHidInput.TryBegin(source, Stamp(11), -100, 100)!;
        source.Publish(0, 0, 0, 0, true, Stamp(11.50));
        var restarted = retry.Finish(Stamp(12))!;
        Check(restarted.Count == 2 && (ulong)restarted[0][2] == 8 && (long)restarted[1][0] == 0,
            "Start the retry from the current HID state, clipping events before chart time zero");
    }

    private static void RejectIncompleteTrack()
    {
        long origin = Stopwatch.Frequency;
        var source = new InputCaptureBuffer(4);
        Check(ReplayHidInput.TryBegin(source, origin, 0, 20) == null, "No device should keep game input");
        source.Publish(0, 0, 0, 0, true, origin);
        Check(ReplayHidInput.TryBegin(source, origin + Stopwatch.Frequency, 0, 20) == null, "No stale starting state");
        var unplugged = ReplayHidInput.TryBegin(source, origin, 0, 20)!;
        source.Publish(0, 0, 0, 0, false, origin + 1);
        source.Publish(0, 0, 0, 0, true, origin + 2);
        Check(!unplugged.Drain() && unplugged.Finish(origin + 3) == null, "A reconnect cannot hide an input gap");

        source = new InputCaptureBuffer(2);
        source.Publish(0, 0, 0, 0, true, origin);
        var overflow = ReplayHidInput.TryBegin(source, origin, 0, 20)!;
        source.Publish(0, 0, 1, 0, true, origin + 1);
        Check(overflow.Finish(origin + 2) == null, "An overflow cannot replace the game input track");

        source = new InputCaptureBuffer();
        source.Publish(0, 0, 0, 0, true, origin);
        var expired = ReplayHidInput.TryBegin(source, origin, 0, 20)!;
        Check(expired.Finish(origin + Stopwatch.Frequency) == null, "Reject a track without a recent HID report at finish");
    }

    private static void Check(bool condition, string failure)
    {
        if (!condition) throw new InvalidOperationException(failure);
    }
}
