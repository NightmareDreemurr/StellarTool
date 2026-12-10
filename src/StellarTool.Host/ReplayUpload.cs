using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json.Nodes;

namespace StellarTool;

internal sealed class ReplayUpload : IDisposable
{
    private readonly string _directory;
    private readonly HttpClient _client = new(new HttpClientHandler { AllowAutoRedirect = false })
    {
        Timeout = TimeSpan.FromSeconds(20),
    };

    public ReplayUpload(string root)
    {
        _directory = Path.Combine(root, "replay");
        Directory.CreateDirectory(_directory);
    }

    public async Task Accept(JsonObject envelope, CancellationToken cancellation)
    {
        var code = envelope["code"]?.GetValue<string>();
        var replay = envelope["record"] as JsonObject;
        var origin = envelope["origin"]?.GetValue<string>();
        if (code is null || !IsHex(code, 64) || !TryOrigin(origin, out _) ||
            (replay is not null && (replay["id"]?.GetValue<string>() is not { } id || !IsHex(id, 32))))
            throw new ArgumentException("invalid_replay_envelope");

        var slot = Convert.ToHexString(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(code)));
        await Save(Path.Combine(_directory, slot + ".config"), new JsonObject
        {
            ["origin"] = origin,
            ["code"] = code,
        }, cancellation);
        if (replay is not null)
            await Save(Path.Combine(_directory, slot + "-" + replay["id"]!.GetValue<string>() + ".json"), replay, cancellation);
    }

    public async Task Run(CancellationToken cancellation)
    {
        while (!cancellation.IsCancellationRequested)
        {
            foreach (var file in Directory.EnumerateFiles(_directory, "*.config"))
            {
                try { await Upload(file, cancellation); }
                catch (HttpRequestException) { }
                catch (IOException) { }
                catch (OperationCanceledException) when (!cancellation.IsCancellationRequested) { }
                catch (System.Text.Json.JsonException) { Console.Error.WriteLine("replay_invalid_local_queue"); }
            }
            await Task.Delay(TimeSpan.FromSeconds(3), cancellation);
        }
    }

    private async Task Upload(string configPath, CancellationToken cancellation)
    {
        var config = await Read(configPath, cancellation);
        if (!TryOrigin(config["origin"]?.GetValue<string>(), out var origin)) return;
        var slot = Path.GetFileNameWithoutExtension(configPath);
        var credentialsPath = Path.Combine(_directory, slot + ".credential");
        var credential = File.Exists(credentialsPath)
            ? await Read(credentialsPath, cancellation)
            : new JsonObject { ["key"] = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant() };
        var secret = credential["key"]!.GetValue<string>();
        if (credential["id"] is null)
        {
            await Save(credentialsPath, credential, cancellation);
            using var response = await _client.PostAsJsonAsync(new Uri(origin, "/v1/replay/pair"),
                new { code = config["code"]!.GetValue<string>(), credential = secret }, cancellation);
            if (!response.IsSuccessStatusCode)
            {
                Report(response.StatusCode);
                return;
            }
            var body = await response.Content.ReadFromJsonAsync<JsonObject>(cancellationToken: cancellation);
            if (body?["id"]?.GetValue<string>() is not { } machine || !IsHex(machine, 32)) return;
            credential["id"] = machine;
            await Save(credentialsPath, credential, cancellation);
        }
        foreach (var file in Directory.EnumerateFiles(_directory, slot + "-*.json"))
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(origin, "/v1/replay/records"));
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", secret);
            request.Content = JsonContent.Create(await Read(file, cancellation));
            using var response = await _client.SendAsync(request, cancellation);
            if (response.IsSuccessStatusCode) File.Delete(file);
            else if (response.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.Conflict or HttpStatusCode.RequestEntityTooLarge)
            {
                File.Move(file, file + ".rejected", overwrite: true);
                Report(response.StatusCode);
            }
            else
            {
                Report(response.StatusCode);
                break;
            }
        }
    }

    private static void Report(HttpStatusCode status) => Console.Error.WriteLine($"Replay HTTP {(int)status}");
    private static bool IsHex(string value, int length) =>
        value.Length == length && value.All(c => c is >= 'a' and <= 'f' or >= '0' and <= '9');
    private static bool TryOrigin(string? value, out Uri origin)
    {
        if (Uri.TryCreate(value, UriKind.Absolute, out var parsed) &&
            parsed.Scheme == Uri.UriSchemeHttps && parsed.UserInfo.Length == 0 &&
            parsed.AbsolutePath == "/" && parsed.Query.Length == 0 && parsed.Fragment.Length == 0)
        {
            origin = parsed;
            return true;
        }
        origin = null!;
        return false;
    }

    private static async Task<JsonObject> Read(string path, CancellationToken cancellation) =>
        JsonNode.Parse(await File.ReadAllTextAsync(path, cancellation))!.AsObject();

    private static async Task Save(string path, JsonObject value, CancellationToken cancellation)
    {
        var temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            await File.WriteAllTextAsync(temporary, value.ToJsonString(), cancellation);
            File.Move(temporary, path, overwrite: true);
        }
        finally { File.Delete(temporary); }
    }

    public void Dispose() => _client.Dispose();
}
