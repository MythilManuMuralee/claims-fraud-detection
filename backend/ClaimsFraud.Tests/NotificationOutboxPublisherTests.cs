using System.Text.Json;
using ClaimsFraud.Api.Data;
using ClaimsFraud.Api.Models;
using ClaimsFraud.Api.Services;
using ClaimsFraud.Contracts;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace ClaimsFraud.Tests;

public sealed class NotificationOutboxPublisherTests
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly DateTimeOffset Now = new(2026, 12, 1, 6, 30, 0, TimeSpan.Zero);

    private sealed class Harness : IAsyncDisposable
    {
        private readonly ServiceProvider _provider;

        public Harness(IAlertPublisher publisher, Func<IServiceScopeFactory, IServiceScopeFactory>? wrapScopes = null)
        {
            var databaseName = Guid.NewGuid().ToString("N");
            var services = new ServiceCollection();
            services.AddDbContext<ClaimsDbContext>(options => options
                .UseInMemoryDatabase(databaseName)
                .ConfigureWarnings(warnings => warnings.Ignore(InMemoryEventId.TransactionIgnoredWarning)));
            _provider = services.BuildServiceProvider();
            var configuration = new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["BusinessHours:TimeZoneId"] = "Asia/Kolkata",
                    ["Outbox:PollInterval"] = "00:00:00.020"
                })
                .Build();
            var clock = new InsurerClock(new FixedTimeProvider(Now), configuration);
            Publisher = new NotificationOutboxPublisher(
                wrapScopes is null
                    ? _provider.GetRequiredService<IServiceScopeFactory>()
                    : wrapScopes(_provider.GetRequiredService<IServiceScopeFactory>()),
                publisher,
                clock,
                configuration,
                NullLogger<NotificationOutboxPublisher>.Instance);
        }

        public NotificationOutboxPublisher Publisher { get; }

        public async Task<NotificationOutboxMessage> AddMessageAsync(string? payload = null)
        {
            await using var scope = _provider.CreateAsyncScope();
            var database = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
            var eventId = Guid.NewGuid();
            var message = new NotificationOutboxMessage
            {
                EventId = eventId,
                ClaimId = 1,
                PayloadJson = payload ?? JsonSerializer.Serialize(Alert(eventId), Json),
                CreatedAt = Now.AddMinutes(-1),
                NextAttemptAt = Now.AddMinutes(-1)
            };
            database.NotificationOutbox.Add(message);
            await database.SaveChangesAsync();
            return message;
        }

        public async Task<NotificationOutboxMessage> ReloadAsync(int id)
        {
            await using var scope = _provider.CreateAsyncScope();
            var database = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
            return await database.NotificationOutbox.AsNoTracking().SingleAsync(item => item.Id == id);
        }

        public ValueTask DisposeAsync() => _provider.DisposeAsync();
    }

    private static HighRiskAlertEvent Alert(Guid eventId) => new(
        eventId, 1, "CLM-2026-000001", 90, "Anika Verma", "investigator.demo@example.test",
        "AU1234567891", "Auto", "Accident / Collision", "Accident", new DateOnly(2026, 11, 30), null,
        "Pune", 1000m, "Rohan Mehta", Now, [], Now);

    [Fact]
    public async Task DueMessageIsPublishedAndMarked()
    {
        var publisher = new RecordingPublisher();
        await using var harness = new Harness(publisher);
        var message = await harness.AddMessageAsync();

        await harness.Publisher.PublishDueMessagesAsync(CancellationToken.None);

        Assert.Single(publisher.Published);
        Assert.NotNull((await harness.ReloadAsync(message.Id)).PublishedAt);
    }

    [Fact]
    public async Task PublishFailureSchedulesRetryWithBackoff()
    {
        var publisher = new RecordingPublisher { Failure = new HttpRequestException("sidecar down") };
        await using var harness = new Harness(publisher);
        var message = await harness.AddMessageAsync();

        await harness.Publisher.PublishDueMessagesAsync(CancellationToken.None);

        var stored = await harness.ReloadAsync(message.Id);
        Assert.Null(stored.PublishedAt);
        Assert.Equal(1, stored.AttemptCount);
        Assert.Equal("sidecar down", stored.LastError);
        Assert.True(stored.NextAttemptAt > Now);
    }

    [Fact]
    public async Task AnyPublisherExceptionIsRecordedNotThrown()
    {
        var publisher = new RecordingPublisher { Failure = new InvalidOperationException("unexpected") };
        await using var harness = new Harness(publisher);
        var message = await harness.AddMessageAsync();

        await harness.Publisher.PublishDueMessagesAsync(CancellationToken.None);

        Assert.Equal(1, (await harness.ReloadAsync(message.Id)).AttemptCount);
    }

    [Fact]
    public async Task InvalidPayloadIsParkedForFiveMinutes()
    {
        var publisher = new RecordingPublisher();
        await using var harness = new Harness(publisher);
        var message = await harness.AddMessageAsync("{ not json");

        await harness.Publisher.PublishDueMessagesAsync(CancellationToken.None);

        var stored = await harness.ReloadAsync(message.Id);
        Assert.Empty(publisher.Published);
        Assert.Equal(1, stored.AttemptCount);
        Assert.Equal(Now.AddMinutes(5), stored.NextAttemptAt);
    }

    [Fact]
    public async Task DatabaseFailureDoesNotStopTheBackgroundLoop()
    {
        var publisher = new RecordingPublisher();
        FlakyScopeFactory flaky = null!;
        await using var harness = new Harness(publisher, real => flaky = new FlakyScopeFactory(real, failures: 3));
        var message = await harness.AddMessageAsync();

        using var cancellation = new CancellationTokenSource();
        await harness.Publisher.StartAsync(cancellation.Token);
        await WaitUntilAsync(() => publisher.Published.Count == 1);

        Assert.True(flaky.Calls >= 4, "The loop must keep running after the database errors.");
        Assert.NotNull((await harness.ReloadAsync(message.Id)).PublishedAt);
        Assert.False(harness.Publisher.ExecuteTask!.IsCompleted);
        await harness.Publisher.StopAsync(CancellationToken.None);
    }

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (!condition() && DateTime.UtcNow < deadline)
        {
            await Task.Delay(20);
        }

        Assert.True(condition(), "Timed out waiting for the condition.");
    }

    private sealed class RecordingPublisher : IAlertPublisher
    {
        public List<HighRiskAlertEvent> Published { get; } = [];
        public Exception? Failure { get; set; }

        public Task PublishAsync(HighRiskAlertEvent alert, CancellationToken cancellationToken)
        {
            if (Failure is not null)
            {
                throw Failure;
            }

            Published.Add(alert);
            return Task.CompletedTask;
        }
    }

    /// <summary>Throws (as a lost SQL connection would) for the first calls, then delegates.</summary>
    private sealed class FlakyScopeFactory(IServiceScopeFactory target, int failures) : IServiceScopeFactory
    {
        public int Calls { get; private set; }

        public IServiceScope CreateScope()
        {
            Calls++;
            if (Calls <= failures)
            {
                throw new InvalidOperationException("Cannot open database \"ClaimsFraudDemo\" requested by the login (error 4060).");
            }

            return target.CreateScope();
        }
    }
}
