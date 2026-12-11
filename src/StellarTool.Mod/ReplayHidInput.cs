using System;
using System.Collections.Generic;
using System.Diagnostics;

namespace StellarTool.Mod
{
    // Single consumer on the game thread. Use the entire game input track if raw capture has a gap.
    internal sealed class ReplayHidInput
    {
        private readonly InputCaptureBuffer source;
        private readonly long anchorTicks, anchorChart, dropped;
        private readonly int maxStates;
        private readonly List<object[]> states;
        private long sequence;
        private bool valid = true;

        private ReplayHidInput(InputCaptureBuffer source, InputSample initial, long anchorTicks, long anchorChart, int maxStates)
        {
            this.source = source;
            this.anchorTicks = anchorTicks;
            this.anchorChart = anchorChart;
            this.maxStates = maxStates;
            dropped = source.Dropped;
            sequence = initial.Sequence;
            states = new List<object[]>(256) { new object[] { 0L, initial.Key0, initial.Touch0 } };
        }

        internal static ReplayHidInput TryBegin(InputCaptureBuffer source, long anchorTicks, long anchorChart, int maxStates)
        {
            return source != null && source.TryRead(out var initial) && IsFresh(initial, anchorTicks)
                ? new ReplayHidInput(source, initial, anchorTicks, anchorChart, maxStates)
                : null;
        }

        internal bool Drain(long throughTicks = long.MaxValue)
        {
            if (!valid || source.Dropped != dropped) return valid = false;
            for (int i = 0; i < MaimollerReplayReader.QueueCapacity && source.TryDequeue(out var sample); i++)
            {
                if (sample.Sequence <= sequence) continue;
                if (sample.Ticks > throughTicks) break;
                if (!sample.Available || sample.Sequence != sequence + 1 || states.Count >= maxStates)
                    return valid = false;
                sequence = sample.Sequence;
                long time = anchorChart + ReplayRecorder.Units((sample.Ticks - anchorTicks) * 1000.0 / Stopwatch.Frequency);
                states.Add(new object[] { Math.Max(0, time), sample.Key0, sample.Touch0 });
            }
            return valid = source.Dropped == dropped;
        }

        internal List<object[]> Finish(long ticks)
        {
            if (!source.TryRead(out var latest) || !IsFresh(latest, ticks) || !Drain(ticks)) return null;
            // Publish updates the snapshot before the queue; a pending edge must not disappear at result time.
            return latest.Ticks <= ticks && latest.Sequence > sequence ? null : states;
        }

        private static bool IsFresh(InputSample sample, long ticks) => sample.Available && sample.Ticks > 0 &&
            ticks - sample.Ticks <= Stopwatch.Frequency * MaimollerReplayReader.ReportTimeoutMs / 1000;
    }
}
