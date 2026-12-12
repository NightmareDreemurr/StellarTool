using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text.Json;
using StellarTool.Mod;

internal static class ReplayBridgeTests
{
    // A legacy Host rejects the handshake before it ever sees the recorded play.
    // Simulate replacing that Host on the same local port, without contacting the cloud.
    public static async Task Run()
    {
        using var reserve = new TcpListener(IPAddress.Loopback, 0);
        reserve.Start();
        var origin = $"http://127.0.0.1:{((IPEndPoint)reserve.LocalEndpoint).Port}/";
        reserve.Stop();
        using var server = new HttpListener();
        server.Prefixes.Add(origin);
        server.Start();
        var warnings = new ConcurrentQueue<string>();
        var recorder = new ReplayRecorder(new Uri(origin + "api/ingest"), "fixture",
            "https://replay.invalid", new string('b', 64), warnings.Enqueue);
        async Task<JsonElement> Receive(int status)
        {
            var ctx = await server.GetContextAsync().WaitAsync(TimeSpan.FromSeconds(12));
            if (ctx.Request.Url.AbsolutePath != "/api/replay-ingest" ||
                ctx.Request.Headers["X-Stellar-Token"] != "fixture")
                throw new Exception("Unexpected Replay endpoint or token");
            using var data = await JsonDocument.ParseAsync(ctx.Request.InputStream);
            ctx.Response.StatusCode = status;
            ctx.Response.ContentLength64 = 0;
            ctx.Response.Close();
            return data.RootElement.Clone();
        }
        try
        {
            await Receive(405);
            if (!SpinWait.SpinUntil(() => !warnings.IsEmpty, 2000) ||
                !warnings.Single().Contains("replay_host_upgrade_required"))
                throw new Exception("Missing old Host upgrade warning");

            var now = Stopwatch.GetTimestamp();
            recorder.Input(true, 0, 0, now);
            recorder.Begin(1, 3, 0, "Offline", null, 0, now, new Dictionary<int, long> { [0] = 0 });
            recorder.Judge(0, 7, now);
            recorder.Finish("restart", now + Stopwatch.Frequency);
            string[] Pending() => Directory.GetFiles("UserData", "*.json", SearchOption.AllDirectories);
            if (!SpinWait.SpinUntil(() => Pending().Length == 1, 3000))
                throw new Exception("Replay was not saved during backoff");
            using var saved = JsonDocument.Parse(File.ReadAllText(Pending().Single()));
            if ((await Receive(200)).TryGetProperty("record", out _))
                throw new Exception("Expected new Host handshake");
            var record = (await Receive(200)).GetProperty("record");
            if (record.GetProperty("id").GetString() != saved.RootElement.GetProperty("id").GetString() ||
                record.GetProperty("judgments")[0][2].GetInt32() != 7 ||
                !SpinWait.SpinUntil(() => Pending().Length == 0, 2000) || warnings.Count != 1)
                throw new Exception("Replay did not recover cleanly after Host upgrade");
            Console.WriteLine("Legacy Host 405, warning, offline queue and automatic replay delivery passed.");
        }
        finally { recorder.Stop(); }
    }
}
