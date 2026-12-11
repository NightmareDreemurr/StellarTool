using System.Diagnostics;
using System.IO.Compression;
using StellarTool.Mod;

internal static class ReplayTouchSignalTests
{
    internal static void Run()
    {
        long start = Stopwatch.GetTimestamp();
        long Stamp(int offset) => start + offset * Stopwatch.Frequency / 1000;
        byte[] da = Report(0x41, 70);
        byte[] de = Report(0x45, 140);
        var track = new ReplayTouchSignal(start, -200);
        Check(ReplayTouchSignal.ReportKind(da, 65) == 0 && ReplayTouchSignal.ReportKind(de, 65) == 1,
            "MI_02 packet kinds");
        Check(ReplayTouchSignal.ReportKind(da, 64) == -1 && ReplayTouchSignal.ReportKind(Report(0x42, 1), 65) == -1,
            "Ignore non-diagnostic packets");
        track.Append(0, da, Stamp(0));
        track.Append(1, de, Stamp(1));
        track.Append(0, da, Stamp(13));
        track.Append(1, de, Stamp(14));
        track.Append(1, de, Stamp(14));
        var state = new byte[65];
        state[1] = (byte)'G';
        state[2] = (byte)'E';
        state[3] = 1;
        state[4] = 1;
        state[8] = 128;
        Check(ReplayTouchSignal.StateKind(state, 65) == 2 && ReplayTouchSignal.StateKind(da, 65) == -1,
            "Accept only MI_01 digital state reports");
        track.Append(2, state, Stamp(4));
        track.Append(2, state, Stamp(5));
        track.Append(0, da, Stamp(29));
        track.Seal(Stamp(14));
        track.Append(1, de, Stamp(30));
        var encoded = track.Encode();
        Check(encoded != null, "Complete captured track must encode");
        using var gzip = new GZipStream(new MemoryStream(Convert.FromBase64String(encoded!)), CompressionMode.Decompress);
        using var sink = new MemoryStream();
        gzip.CopyTo(sink);
        var raw = sink.ToArray();
        using var reader = new BinaryReader(new MemoryStream(raw));
        foreach (var (time, kind, value) in new[] {(-200, 0, 70), (-100, 1, 140), (200, 2, 1), (1100, 0, 70), (1200, 1, 140), (1200, 1, 140)})
        {
            Check(reader.ReadInt32() == time && reader.ReadByte() == kind, "Packet time and kind");
            var payload = reader.ReadBytes(kind == 0 ? 62 : kind == 1 ? 6 : 5);
            Check(kind == 2 ? payload[0] == value && payload[4] == 128 : payload[0] == 0 && payload[1] == value,
                "Preserve digital bit groups and numerical payload");
        }
        Check(reader.BaseStream.Position == raw.Length, "Keep repeated values, exclude post-cutoff packets");
        var gap = new ReplayTouchSignal(start, 0);
        gap.Append(0, da, Stamp(1));
        gap.MarkGap();
        gap.Append(1, de, Stamp(14));
        gap.Seal(Stamp(15));
        Check(gap.Encode() == null, "A lost stream cannot masquerade as a complete track");
        Console.WriteLine("MI_02 packets retain independent timestamps and repeated numerical values.");
    }

    private static byte[] Report(byte suffix, byte value)
    {
        var report = new byte[65];
        report[2] = value;
        report[63] = 0x44;
        report[64] = suffix;
        return report;
    }

    private static void Check(bool condition, string failure)
    {
        if (!condition) throw new InvalidOperationException(failure);
    }
}
