using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;

namespace StellarTool.Mod
{
    // The input thread appends every diagnostic report. The upload thread encodes the sealed track.
    internal sealed class ReplayTouchSignal
    {
        internal const int HeaderBytes = 5;
        internal const int DaBytes = 62;
        internal const int DeBytes = 6;
        private const int StateBytes = 5;
        private const int StateOffset = 4;
        internal const int MaxRawBytes = 32 * 1024 * 1024;
        internal const int MaxEncodedChars = 2 * 1024 * 1024;
        private readonly MemoryStream packets = new MemoryStream();
        private readonly MemoryStream states = new MemoryStream();
        private readonly byte[] header = new byte[HeaderBytes];
        private readonly long anchorTicks, anchorChart;
        private readonly object gate = new object();
        private long cutoff;
        private long previousState = -1;
        private bool sealedTrack, lost;

        internal ReplayTouchSignal(long anchorTicks, long anchorChart)
        {
            this.anchorTicks = anchorTicks;
            this.anchorChart = anchorChart;
        }

        internal static int ReportKind(byte[] report, uint length) => length == 65 && report.Length >= 65 &&
            report[63] == 'D' ? report[64] == 'A' ? 0 : report[64] == 'E' ? 1 : -1 : -1;

        internal static int StateKind(byte[] report, uint length) => length == 65 && report.Length >= 65 &&
            report[0] == 0 && report[1] == 'G' && report[2] == 'E' && report[3] == 1 ? 2 : -1;

        private static int PayloadBytes(int kind) => kind == 0 ? DaBytes : kind == 1 ? DeBytes : StateBytes;

        internal void Append(int kind, byte[] report, long ticks)
        {
            lock (gate)
            {
                if (sealedTrack || lost || ticks < anchorTicks) return;
                int count = PayloadBytes(kind);
                bool isState = kind == 2;
                if (isState)
                {
                    long state = 0;
                    for (int i = 0; i < StateBytes; i++)
                        state |= (long)report[StateOffset + i] << (8 * i);
                    if (state == previousState) return;
                    previousState = state;
                }
                if (packets.Length + states.Length + HeaderBytes + count > MaxRawBytes)
                {
                    lost = true;
                    return;
                }
                int at = TimeAt(ticks);
                header[0] = (byte)at;
                header[1] = (byte)(at >> 8);
                header[2] = (byte)(at >> 16);
                header[3] = (byte)(at >> 24);
                header[4] = (byte)kind;
                var target = isState ? states : packets;
                target.Write(header, 0, HeaderBytes);
                target.Write(report, isState ? StateOffset : 1, count);
            }
        }

        internal void MarkGap()
        {
            lock (gate)
                if (!sealedTrack && packets.Length != 0) lost = true;
        }

        internal void Seal(long ticks)
        {
            lock (gate)
            {
                cutoff = TimeAt(ticks);
                sealedTrack = true;
            }
        }

        internal string Encode()
        {
            if (!sealedTrack || lost || packets.Length == 0) return null;
            using (var output = new MemoryStream())
            {
                bool hasSignal = false;
                using (var gzip = new GZipStream(output, CompressionLevel.Fastest, true))
                using (var compressed = new BufferedStream(gzip))
                {
                    var data = packets.GetBuffer();
                    var stateData = states.GetBuffer();
                    int packet = 0, state = 0;
                    while (packet < packets.Length || state < states.Length)
                    {
                        long packetTime = packet < packets.Length ? ReadTime(data, packet) : long.MaxValue;
                        long stateTime = state < states.Length ? ReadTime(stateData, state) : long.MaxValue;
                        if (Math.Min(packetTime, stateTime) > cutoff) break;
                        if (stateTime < packetTime)
                        {
                            int length = HeaderBytes + StateBytes;
                            compressed.Write(stateData, state, length);
                            state += length;
                        }
                        else
                        {
                            int length = HeaderBytes + PayloadBytes(data[packet + 4]);
                            compressed.Write(data, packet, length);
                            packet += length;
                            hasSignal = true;
                        }
                    }
                }
                return hasSignal && ((output.Length + 2) / 3) * 4 <= MaxEncodedChars
                    ? Convert.ToBase64String(output.GetBuffer(), 0, (int)output.Length) : null;
            }
        }

        private static int ReadTime(byte[] data, int offset) =>
            data[offset] | data[offset + 1] << 8 | data[offset + 2] << 16 | data[offset + 3] << 24;

        private int TimeAt(long ticks) => checked((int)(anchorChart +
            ReplayRecorder.Units((ticks - anchorTicks) * 1000.0 / Stopwatch.Frequency)));
    }
}
