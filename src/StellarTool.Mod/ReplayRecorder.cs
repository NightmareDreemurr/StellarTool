using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace StellarTool.Mod
{
    internal sealed class ReplayRecorder
    {
        private const int MaxInputStates = 65536;
        private const int MaxUploadBytes = 4 * 1024 * 1024;
        private const int MaxJudgments = 32768;
        private const int MaxSlideUpdates = 32768;
        private readonly string endpoint, token, origin, code, queuePath;
        private readonly Action<string> warn;
        private readonly bool recordMaimollerHid;
        private readonly object gate = new object();
        private readonly Queue<Attempt> sealedAttempts = new Queue<Attempt>();
        private volatile bool running = true;
        private readonly Thread worker;
        private Attempt attempt;
        private MaimollerReplayReader hid;
        private MaimollerSignalReader signal;
        private bool ready;
        private int keys;
        private ulong sensors;

        private sealed class Attempt
        {
            internal string Id = Guid.NewGuid().ToString("N");
            internal long PlayedAt = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds;
            internal long AnchorTicks, AnchorChart, LastTime, Duration;
            internal int Music, Difficulty, Player;
            internal string Title, Mirror, Reason;
            internal (int a, int b, long noteDelay, uint? gameVersion)? Timing;
            internal double? Achievement;
            internal bool Healthy;
            internal ReplayHidInput Hid;
            internal ReplayTouchSignal Signal;
            internal List<object[]> Input = new List<object[]>(256);
            internal List<long[]> Judgments = new List<long[]>(256);
            internal List<object[]> SlideProgress = new List<object[]>(256);
            internal Dictionary<int, (int hidden, int total, bool ended)> Slides =
                new Dictionary<int, (int, int, bool)>();
            internal long? AudioZero;
            internal bool AudioObserved;
            internal readonly Dictionary<int, (int? source, long? offset, bool head)> Hits =
                new Dictionary<int, (int?, long?, bool)>();
            internal readonly Dictionary<int, (int source, long at, ulong sensors)> SlideHits =
                new Dictionary<int, (int, long, ulong)>();
            internal int NoteCount;
            internal Dictionary<int, long> NoteTimes = new Dictionary<int, long>();
        }

        internal ReplayRecorder(Uri localEndpoint, string token, string origin, string code,
            Action<string> warn, bool recordMaimollerHid = false)
        {
            if (!Uri.TryCreate(origin, UriKind.Absolute, out var cloud) || cloud.Scheme != "https" ||
                cloud.AbsolutePath != "/" || cloud.UserInfo.Length != 0 || cloud.Query.Length != 0 || cloud.Fragment.Length != 0 ||
                !System.Text.RegularExpressions.Regex.IsMatch(code, "^[a-f0-9]{64}$"))
                throw new ArgumentException("Replay configuration");
            this.endpoint = new Uri(localEndpoint, "/api/replay-ingest").AbsoluteUri;
            this.token = token;
            this.origin = cloud.GetLeftPart(UriPartial.Authority);
            this.code = code;
            this.warn = warn;
            this.recordMaimollerHid = recordMaimollerHid;
            using (var sha = SHA256.Create())
                queuePath = Path.Combine("UserData", "StellarTool", "replay", Hex(sha.ComputeHash(Encoding.UTF8.GetBytes(code))));
            worker = new Thread(Work) { IsBackground = true, Name = "Stellar Replay recorder" };
            worker.Start();
        }

        internal bool IsRecording => attempt != null;

        internal void StartHid(int player)
        {
            if (recordMaimollerHid && hid == null && Environment.OSVersion.Platform == PlatformID.Win32NT)
            {
                hid = new MaimollerReplayReader(player);
                signal = new MaimollerSignalReader(player);
            }
        }

        internal void StopHid()
        {
            hid?.Stop();
            hid = null;
            signal?.Stop();
            signal = null;
        }

        internal void Begin(int music, int difficulty, int player, string title, string mirror,
            double chartMs, long ticks, IDictionary<int, long> noteTimes,
            (int a, int b, long noteDelay, uint? gameVersion)? timing = null)
        {
            if (attempt != null) return;
            attempt = new Attempt {
                Music = music, Difficulty = difficulty, Player = player, Title = title,
                Mirror = mirror, Timing = timing, AnchorTicks = ticks,
                AnchorChart = Units(chartMs), Healthy = ready,
                NoteTimes = new Dictionary<int, long>(noteTimes),
                NoteCount = noteTimes.Keys.DefaultIfEmpty(-1).Max() + 1,
            };
            attempt.Input.Add(new object[] {0L, keys, sensors});
            attempt.Hid = ReplayHidInput.TryBegin(hid?.Buffer, ticks, attempt.AnchorChart, MaxInputStates);
            attempt.Signal = signal?.Begin(ticks, attempt.AnchorChart);
        }

        internal void Input(bool available, int keyMask, ulong touchMask, long ticks)
        {
            bool changed = keyMask != keys || touchMask != sensors;
            keys = keyMask;
            sensors = touchMask;
            ready = available;
            var current = attempt;
            if (current?.Hid == null) hid?.DiscardEdges();
            else if (!current.Hid.Drain()) current.Hid = null;
            if (current == null) return;
            if (!available || current.Input.Count >= MaxInputStates)
            {
                current.Healthy = false;
                return;
            }
            if (changed) current.Input.Add(new object[] {At(current, ticks), keys, sensors});
        }

        internal void Hit(int note, int? source, double offsetMs, bool head, bool replace = false)
        {
            var current = attempt;
            if (current == null || !current.NoteTimes.ContainsKey(note)) return;
            if (source < 0 || source > 41) source = null;
            long? offset = !double.IsNaN(offsetMs) && Math.Abs(offsetMs) <= 10000
                ? Units(offsetMs) : (long?)null;
            if (!source.HasValue && !offset.HasValue) return;
            if (replace || !current.Hits.ContainsKey(note))
                current.Hits[note] = (source, offset, head && offset.HasValue);
        }

        internal void SlideHit(int note, int source, ulong activeSensors, long ticks)
        {
            var current = attempt;
            if (current != null && current.NoteTimes.ContainsKey(note))
                current.SlideHits[note] = (source, At(current, ticks), activeSensors);
        }

        internal void MusicStarted(long ticks)
        {
            var current = attempt;
            if (current != null && !current.AudioZero.HasValue)
                current.AudioZero = At(current, ticks);
        }

        internal bool AwaitingMusicClock => attempt?.AudioZero.HasValue == true && !attempt.AudioObserved;

        internal void ObserveMusic(long musicMs, long ticks)
        {
            var current = attempt;
            if (current == null || !AwaitingMusicClock) return;
            long now = At(current, ticks);
            long requested = current.AudioZero.Value;
            if (now - requested > Units(1500))
            {
                current.AudioObserved = true;
                return;
            }
            if (musicMs <= 0 || musicMs > 1500) return;
            long origin = now - Units(musicMs);
            // The engine clock updates in blocks and can be observed one game frame later.
            if (origin < Math.Max(0, requested - Units(34))) return;
            current.AudioZero = origin;
            current.AudioObserved = true;
        }

        internal void Judge(int note, int timing, long ticks)
        {
            var current = attempt;
            if (current == null) return;
            if (current.Judgments.Count >= MaxJudgments)
            {
                current.Healthy = false;
                return;
            }
            var now = At(current, ticks);
            if (current.NoteTimes.TryGetValue(note, out var due))
                current.Judgments.Add(new[] { now, due, (long)timing, note });
        }

        internal void Slide(int note, int hidden, int total, bool ended, long ticks)
        {
            var current = attempt;
            if (current == null || total < 1 || !current.NoteTimes.ContainsKey(note)) return;
            if (current.Slides.TryGetValue(note, out var previous))
            {
                if (previous.ended || previous.total != total) return;
                hidden = Math.Max(hidden, previous.hidden);
                if (hidden == previous.hidden && !ended) return;
            }
            else if (hidden == 0 && !ended)
            {
                return;
            }
            if (current.SlideProgress.Count >= MaxSlideUpdates)
            {
                current.Healthy = false;
                return;
            }
            current.Slides[note] = (hidden, total, ended);
            current.SlideProgress.Add(new object[] { At(current, ticks), note, hidden, total, ended });
        }

        internal void Finish(string reason, long ticks, double? achievement = null)
        {
            var current = attempt;
            if (current == null) return;
            attempt = null;
            signal?.Detach();
            if (!current.Healthy)
            {
                warn("replay_capture_incomplete");
                return;
            }
            current.Reason = reason;
            current.Achievement = achievement;
            current.Duration = At(current, ticks);
            var hidStates = current.Hid?.Finish(ticks);
            if (hidStates != null) current.Input = hidStates;
            current.Signal?.Seal(ticks);
            lock (gate) sealedAttempts.Enqueue(current);
        }

        internal void Abort()
        {
            attempt = null;
            signal?.Detach();
        }
        internal void Stop()
        {
            StopHid();
            running = false;
            worker.Join(1800);
        }

        internal static long Units(double ms) => (long)Math.Round(ms * 100, MidpointRounding.AwayFromZero);

        private static long At(Attempt value, long ticks)
        {
            // Use the same monotonic clock for input, judgments and the end of an
            // attempt. The game's internal stopwatch can reset during play.
            long timestamp = value.AnchorChart + Units((ticks - value.AnchorTicks) * 1000.0 / Stopwatch.Frequency);
            value.LastTime = Math.Max(value.LastTime, timestamp);
            return value.LastTime;
        }

        private static string Hex(byte[] bytes) => BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();

        private string ChartRevision(Attempt attempt)
        {
            try
            {
                string stem = attempt.Music.ToString("D6");
                string filename = stem + "_" + attempt.Difficulty.ToString("D2") + ".ma2";
                string root = Path.Combine("Sinmai_Data", "StreamingAssets");
                if (!Directory.Exists(root)) return null;
                string accepted = null;
                using (var sha = SHA256.Create())
                {
                    foreach (string opt in Directory.GetDirectories(root))
                    {
                        string filePath = Path.Combine(opt, "music", "music" + stem, filename);
                        if (!File.Exists(filePath)) continue;
                        using (var file = File.OpenRead(filePath))
                        {
                            string candidate = Hex(sha.ComputeHash(file));
                            if (accepted != null && candidate != accepted) return null;
                            accepted = candidate;
                        }
                    }
                }
                return accepted;
            }
            catch (IOException) { return null; }
            catch (UnauthorizedAccessException) { return null; }
        }

        private void Work()
        {
            bool configured = false;
            bool warnedOldHost = false;
            long retryAfter = 0;
            while (true)
            {
                try
                {
                    Directory.CreateDirectory(queuePath);
                    Attempt next;
                    lock (gate) next = sealedAttempts.Count == 0 ? null : sealedAttempts.Peek();
                    if (next != null)
                    {
                        string Serialize(string encodedSignal) => Json.Write(new {
                            id = next.Id, version = 2, playedAt = next.PlayedAt, duration = next.Duration,
                            reason = next.Reason, musicId = next.Music, difficulty = next.Difficulty,
                            chartSide = "", chartRevision = ChartRevision(next), player = next.Player,
                            mirror = next.Mirror, title = next.Title, achievement = next.Achievement,
                            inputStates = next.Input, judgments = next.Judgments,
                            touchSignals = encodedSignal,
                            noteCount = next.NoteCount, slideProgress = next.SlideProgress,
                            audioZero = next.AudioZero,
                            judgmentDetails = next.Judgments
                                .Select(row => (int)row[3]).Distinct()
                                .Where(note => next.Hits.ContainsKey(note) || next.SlideHits.ContainsKey(note))
                                .Select(note => {
                                    next.Hits.TryGetValue(note, out var hit);
                                    bool slide = next.SlideHits.TryGetValue(note, out var last);
                                    return new object[] { note, slide ? last.source : hit.source, hit.offset,
                                        hit.head, slide ? (long?)last.at : null, slide ? (ulong?)last.sensors : null };
                                }).ToArray(),
                            timingAdjustments = next.Timing is { } timing
                                ? new { timing.a, timing.b, timing.noteDelay, timing.gameVersion }
                                : null,
                        });
                        string path = Path.Combine(queuePath, next.Id + ".json");
                        if (!File.Exists(path))
                        {
                            string encoded = next.Signal?.Encode();
                            string replay = Serialize(encoded);
                            if (encoded != null && Encoding.UTF8.GetByteCount(replay) > MaxUploadBytes)
                                replay = Serialize(null);
                            File.WriteAllText(path + ".tmp", replay, new UTF8Encoding(false));
                            File.Move(path + ".tmp", path);
                        }
                        lock (gate) sealedAttempts.Dequeue();
                    }
                    if (!running)
                    {
                        if (next == null) return;
                        continue;
                    }
                    // Back off only the network. New plays must still be written to disk.
                    if (Stopwatch.GetTimestamp() >= retryAfter)
                    {
                        if (!configured)
                        {
                            Send(null);
                            configured = true;
                            warnedOldHost = false;
                        }
                        foreach (var path in Directory.GetFiles(queuePath, "*.json").OrderBy(path => path, StringComparer.Ordinal))
                        {
                            if (!running) break;
                            Send(File.ReadAllText(path));
                            File.Delete(path);
                        }
                    }
                }
                catch (WebException ex)
                {
                    configured = false;
                    using (var response = ex.Response as HttpWebResponse)
                    {
                        if (response?.StatusCode == HttpStatusCode.NotFound ||
                            response?.StatusCode == HttpStatusCode.MethodNotAllowed)
                        {
                            if (!warnedOldHost)
                                warn("replay_host_upgrade_required: install the matching StellarTool Web package. Recordings stay queued in UserData/StellarTool/replay.");
                            warnedOldHost = true;
                            retryAfter = Stopwatch.GetTimestamp() + 5 * Stopwatch.Frequency;
                        }
                    }
                    if (!running) continue;
                }
                catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException)
                {
                    warn("replay_local_queue_unavailable");
                    if (!running) return;
                }
                // If shutdown raced the last request, drain sealed attempts before exiting.
                if (running) Thread.Sleep(500);
            }
        }

        private void Send(string json)
        {
            var envelope = Json.Write(new { origin, code });
            if (json != null) envelope = envelope.Substring(0, envelope.Length - 1) + ",\"record\":" + json + "}";
            byte[] bytes = Encoding.UTF8.GetBytes(envelope);
            var request = (HttpWebRequest)WebRequest.Create(endpoint);
            request.Method = "POST";
            request.ContentType = "application/json";
            request.Headers["X-Stellar-Token"] = token;
            request.AllowAutoRedirect = false;
            request.Timeout = 1500;
            request.ReadWriteTimeout = 1500;
            request.Proxy = null;
            request.ContentLength = bytes.Length;
            using (var stream = request.GetRequestStream()) stream.Write(bytes, 0, bytes.Length);
            using (var response = (HttpWebResponse)request.GetResponse())
            {
                if (response.StatusCode != HttpStatusCode.OK)
                    throw new WebException("Replay was not acknowledged by the local Host");
            }
        }
    }
}
