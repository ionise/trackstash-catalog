using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using TrackStash.Catalog.Api;

namespace TrackStash.Catalog.Tests;

public sealed partial class LabelApiTests
{
    [Fact]
    public async Task RemotePseudo_AddsNewTracksAndCopiesToExistingReleaseAtomically()
    {
        var db = _path + ".remote-pseudo-append";
        const string token = "test-device-token-distinct-from-admin-123456";
        await using var app = Build(builder => builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> {
            ["CatalogApi:RemoteInventoryDatabasePath"] = db, ["CatalogApi:InventoryDeviceId"] = "mac",
            ["CatalogApi:InventoryOwnerId"] = "owner", ["CatalogApi:InventoryDeviceToken"] = token
        }));
        try
        {
            await app.StartAsync();
            using var admin = app.GetTestClient();
            admin.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
            using var device = app.GetTestClient();
            device.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
            var item = new RemoteInventoryRecord { MediaFileId = 1, Path = "/offline/a.flac", Format = "flac",
                SizeBytes = 10, ScannedUtc = DateTimeOffset.UtcNow, LastModifiedUtc = DateTimeOffset.UtcNow, Title = "First" };
            var uploaded = await device.PostAsJsonAsync("/api/v1/remote-inventory/batches", new RemoteInventoryBatchRequest {
                Items = [item, item with { MediaFileId = 2, Path = "/offline/b.flac", Title = "Second" },
                    item with { MediaFileId = 3, Path = "/offline/c.flac" }] });
            Assert.Equal(HttpStatusCode.OK, uploaded.StatusCode);
            var snapshots = (await admin.GetFromJsonAsync<RemoteInventoryPage>("/api/v1/remote-inventory"))!.Items;
            string Version(int id) => snapshots.Single(x => x.MediaFileId == id).Version;
            var first = new CreateRemotePseudoRequest(Guid.NewGuid().ToString("N"), "My edits", null,
                [new(new("owner", "mac", 1), Version(1), null, null, "First", null, null, null)]);
            var firstResponse = await admin.PostAsJsonAsync("/api/v1/remote-inventory/pseudo-releases", first);
            Assert.Equal(HttpStatusCode.Created, firstResponse.StatusCode);
            var releaseId = (await firstResponse.Content.ReadFromJsonAsync<PseudoReleaseOutcome>())!.ReleaseId;
            var release = (await admin.GetFromJsonAsync<ReleaseResponse>($"/api/v1/releases/{releaseId}"))!;
            var tracks = await admin.GetFromJsonAsync<JsonElement>($"/api/v1/releases/{releaseId}/tracks");
            var recordingId = tracks.GetProperty("items")[0].GetProperty("recordingId").GetString()!;
            var append = new CreateRemotePseudoRequest(Guid.NewGuid().ToString("N"), "", null,
                [new(new("owner", "mac", 1), Version(1), recordingId, null, null, null, null, null),
                 new(new("owner", "mac", 2), Version(2), null, null, "Second", null, null, null),
                 new(new("owner", "mac", 3), Version(3), null, 1, null, null, null, null)],
                releaseId, release.Version);
            await ProblemAsync(await admin.PostAsJsonAsync("/api/v1/remote-inventory/pseudo-releases",
                append with { ReleaseVersion = "outdated" }), 412, "release_changed");
            Assert.Equal(1, await ImportCount("release_recording"));
            await ImportSql("""
                INSERT INTO label(label_id,name) VALUES('official-label','Official Label');
                INSERT INTO release(release_id,title) VALUES('official-release','Official Release');
                INSERT INTO release_label_link(release_id,label_id,is_primary) VALUES('official-release','official-label',1);
                """);
            var official = (await admin.GetFromJsonAsync<ReleaseResponse>("/api/v1/releases/official-release"))!;
            await ProblemAsync(await admin.PostAsJsonAsync("/api/v1/remote-inventory/pseudo-releases",
                append with { ReleaseId = official.Id, ReleaseVersion = official.Version }), 409, "pseudo_release_required");
            await device.PostAsJsonAsync("/api/v1/remote-inventory/batches", new RemoteInventoryBatchRequest {
                Items = [item with { MediaFileId = 2, Path = "/offline/b.flac", Title = "Changed", ScannedUtc = item.ScannedUtc.AddSeconds(1) }] });
            await ProblemAsync(await admin.PostAsJsonAsync("/api/v1/remote-inventory/pseudo-releases", append), 412, "remote_inventory_changed");
            Assert.Equal(1, await ImportCount("release_recording"));
            snapshots = (await admin.GetFromJsonAsync<RemoteInventoryPage>("/api/v1/remote-inventory"))!.Items;
            append = append with { Items = [
                append.Items[0],
                new(new("owner", "mac", 2), Version(2), null, null, "Second", null, null, null),
                append.Items[2]] };
            await ProblemAsync(await admin.PostAsJsonAsync("/api/v1/remote-inventory/pseudo-releases",
                append with { Items = [append.Items[0] with { RecordingId = "different" }, append.Items[1], append.Items[2]] }),
                409, "media_already_registered");
            var response = await admin.PostAsJsonAsync("/api/v1/remote-inventory/pseudo-releases", append);
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            var outcome = (await response.Content.ReadFromJsonAsync<PseudoReleaseOutcome>())!;
            Assert.Equal(releaseId, outcome.ReleaseId);
            Assert.Equal(1, outcome.Recordings);
            Assert.Equal(3, outcome.MediaFiles);
            Assert.Equal(2, await ImportCount("release"));
            Assert.Equal(2, await ImportCount("release_recording"));
            Assert.Equal(3, await ImportCount("media_file_recording_match"));
            var replay = await admin.PostAsJsonAsync("/api/v1/remote-inventory/pseudo-releases", append);
            Assert.Equal(HttpStatusCode.Created, replay.StatusCode);
            Assert.Equal(outcome, await replay.Content.ReadFromJsonAsync<PseudoReleaseOutcome>());
            Assert.Equal(2, await ImportCount("release_recording"));
            await ProblemAsync(await admin.PostAsJsonAsync("/api/v1/remote-inventory/pseudo-releases",
                append with { ReleaseId = "missing", OperationId = Guid.NewGuid().ToString("N") }), 404, "release_not_found");
        }
        finally { File.Delete(db); }
    }

    [Fact]
    public async Task RemotePseudo_CreatesAndReplaysUsingUnverifiedSnapshots()
    {
        var db = _path + ".remote-pseudo";
        const string token = "test-device-token-distinct-from-admin-123456";
        await using var app = Build(builder => builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> {
            ["CatalogApi:RemoteInventoryDatabasePath"] = db, ["CatalogApi:InventoryDeviceId"] = "mac",
            ["CatalogApi:InventoryOwnerId"] = "owner", ["CatalogApi:InventoryDeviceToken"] = token
        }));
        try
        {
            await app.StartAsync();
            using var admin = app.GetTestClient();
            admin.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
            using var device = app.GetTestClient();
            device.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
            var item = new RemoteInventoryRecord { MediaFileId = 1, Path = "/offline/a.flac", Format = "flac",
                SizeBytes = 10, ScannedUtc = DateTimeOffset.UtcNow, LastModifiedUtc = DateTimeOffset.UtcNow,
                Title = "My bootleg", Artist = "New artist" };
            var copy = item with { MediaFileId = 2, Path = "/offline/copy.flac" };
            await device.PostAsJsonAsync("/api/v1/remote-inventory/batches", new RemoteInventoryBatchRequest { Items = [item, copy] });
            var snapshots = (await admin.GetFromJsonAsync<RemoteInventoryPage>("/api/v1/remote-inventory"))!.Items;
            var request = new CreateRemotePseudoRequest(Guid.NewGuid().ToString("N"), "My edits", null,
                [new(new("owner", "mac", 1), snapshots.Single(x => x.MediaFileId == 1).Version, null, null, "My bootleg", null, null, "New artist"),
                 new(new("owner", "mac", 2), snapshots.Single(x => x.MediaFileId == 2).Version, null, 1, null, null, null, null)]);
            var created = await admin.PostAsJsonAsync("/api/v1/remote-inventory/pseudo-releases", request);
            Assert.Equal(HttpStatusCode.Created, created.StatusCode);
            var outcome = await created.Content.ReadFromJsonAsync<PseudoReleaseOutcome>();
            Assert.Equal(2, outcome!.MediaFiles);
            Assert.Equal(1, outcome.Recordings);
            Assert.Equal(1, await ImportCount("release"));
            Assert.Equal(2, await ImportCount("media_file_recording_match WHERE evidence_json LIKE '%\"FileVerified\":false%'"));
            Assert.Equal(1, await ImportCount("release_recording"));
            var replay = await admin.PostAsJsonAsync("/api/v1/remote-inventory/pseudo-releases", request);
            Assert.Equal(HttpStatusCode.Created, replay.StatusCode);
            Assert.Equal(outcome.ReleaseId, (await replay.Content.ReadFromJsonAsync<PseudoReleaseOutcome>())!.ReleaseId);
            Assert.Equal(1, await ImportCount("release"));
            await ProblemAsync(await admin.PostAsJsonAsync("/api/v1/remote-inventory/pseudo-releases",
                request with { Title = "Different" }), 409, "pseudo_operation_conflict");
        }
        finally { File.Delete(db); }
    }

    [Fact]
    public async Task RemotePseudo_StaleSnapshotRollsBackEntireRelease()
    {
        var db = _path + ".remote-pseudo-stale";
        const string token = "test-device-token-distinct-from-admin-123456";
        await using var app = Build(builder => builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> {
            ["CatalogApi:RemoteInventoryDatabasePath"] = db, ["CatalogApi:InventoryDeviceId"] = "mac",
            ["CatalogApi:InventoryOwnerId"] = "owner", ["CatalogApi:InventoryDeviceToken"] = token
        }));
        try
        {
            await app.StartAsync();
            using var admin = app.GetTestClient();
            admin.DefaultRequestHeaders.Authorization = _client.DefaultRequestHeaders.Authorization;
            using var device = app.GetTestClient();
            device.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
            var item = new RemoteInventoryRecord { MediaFileId = 1, Path = "/offline/a.flac", Format = "flac",
                SizeBytes = 10, ScannedUtc = DateTimeOffset.UtcNow, LastModifiedUtc = DateTimeOffset.UtcNow, Title = "Track" };
            await device.PostAsJsonAsync("/api/v1/remote-inventory/batches", new RemoteInventoryBatchRequest { Items = [item] });
            var snapshot = Assert.Single((await admin.GetFromJsonAsync<RemoteInventoryPage>("/api/v1/remote-inventory"))!.Items);
            await device.PostAsJsonAsync("/api/v1/remote-inventory/batches", new RemoteInventoryBatchRequest {
                Items = [item with { ScannedUtc = item.ScannedUtc.AddSeconds(1), Title = "Changed" }] });
            var request = new CreateRemotePseudoRequest(Guid.NewGuid().ToString("N"), "My edits", "NO CAT",
                [new(new("owner", "mac", 1), snapshot.Version, null, null, "Track", null, null, null)]);
            await ProblemAsync(await admin.PostAsJsonAsync("/api/v1/remote-inventory/pseudo-releases", request), 412, "remote_inventory_changed");
            Assert.Equal(0, await ImportCount("release"));
            Assert.Equal(0, await ImportCount("media_file"));
        }
        finally { File.Delete(db); }
    }
}
