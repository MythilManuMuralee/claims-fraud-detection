using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using ClaimsFraud.Contracts;
using ClaimsFraud.NotificationWorker;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace ClaimsFraud.Tests;

public sealed class NotificationWorkerTests : IAsyncLifetime
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private WebApplication _app = null!;
    private HttpClient _client = null!;
    private FakeAlertSender _sender = null!;

    public async Task InitializeAsync()
    {
        _sender = new FakeAlertSender();
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Development" });
        builder.WebHost.UseTestServer();
        builder.Services.AddAlertWorker();
        builder.Services.AddSingleton<IAlertEmailSender>(_sender);
        _app = builder.Build();
        _app.MapAlertWorker();
        await _app.StartAsync();
        _client = _app.GetTestClient();
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _app.DisposeAsync();
    }

    private static HighRiskAlertEvent Alert(Guid? eventId = null, string email = "investigator.demo@example.test") => new(
        eventId ?? Guid.NewGuid(),
        42,
        "CLM-2026-000042",
        88,
        "Anika Verma",
        email,
        "AU1234567891",
        "Auto",
        "Accident / Collision",
        "Accident",
        new DateOnly(2026, 11, 30),
        new TimeOnly(12, 0),
        "Pune",
        475000m,
        "Rohan Mehta",
        new DateTimeOffset(2026, 12, 1, 6, 30, 0, TimeSpan.Zero),
        [new AlertRule("FD007", "High Claim Amount vs Policy Sum Insured", 0.88m, "The requested amount is 95% of the sum insured.", "High", "Escalate to a senior investigator.")],
        new DateTimeOffset(2026, 12, 1, 6, 30, 1, TimeSpan.Zero));

    private static StringContent CloudEvent(HighRiskAlertEvent alert) => new(
        JsonSerializer.Serialize(new
        {
            specversion = "1.0",
            id = Guid.NewGuid().ToString(),
            source = "claims-api",
            type = "com.dapr.event.sent",
            datacontenttype = "application/json",
            topic = "high-risk-alerts",
            pubsubname = "pubsub",
            data = alert
        }, Json),
        Encoding.UTF8,
        new MediaTypeHeaderValue("application/cloudevents+json"));

    private static StringContent Raw(HighRiskAlertEvent alert) => new(
        JsonSerializer.Serialize(alert, Json),
        Encoding.UTF8,
        new MediaTypeHeaderValue("application/json"));

    [Fact]
    public async Task CloudEventWrappedPayloadIsUnwrappedAndEmailed()
    {
        var alert = Alert();

        var response = await _client.PostAsync("/alerts/high-risk", CloudEvent(alert));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var sent = Assert.Single(_sender.Sent);
        Assert.Equal("investigator.demo@example.test", sent.Address);
        Assert.Equal("Anika Verma", sent.Name);
        Assert.Contains("CLM-2026-000042", sent.Subject);
        Assert.Contains("score 88", sent.Subject);
    }

    [Fact]
    public async Task EmailBodyListsClaimDetailsAndEveryFiredRule()
    {
        await _client.PostAsync("/alerts/high-risk", CloudEvent(Alert()));

        var body = Assert.Single(_sender.Sent).Body;
        Assert.Contains("AU1234567891 (Auto)", body);
        Assert.Contains("Accident / Collision", body);
        Assert.Contains("Nature:         Accident", body);
        Assert.Contains("2026-11-30 12:00", body);
        Assert.Contains("Pune", body);
        Assert.Contains("475,000.00", body);
        Assert.Contains("Rohan Mehta", body);
        Assert.Contains("FD007 High Claim Amount vs Policy Sum Insured (weight 0.88)", body);
        Assert.Contains("The requested amount is 95% of the sum insured.", body);
        Assert.Contains("Severity: High", body);
        Assert.Contains("Action:   Escalate to a senior investigator.", body);
        Assert.Contains("Investigator: Anika Verma", body);
    }

    [Fact]
    public async Task DuplicateEventIdIsAcknowledgedButNotEmailedTwice()
    {
        var alert = Alert();

        var first = await _client.PostAsync("/alerts/high-risk", CloudEvent(alert));
        var second = await _client.PostAsync("/alerts/high-risk", CloudEvent(alert));

        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        Assert.Single(_sender.Sent);
    }

    [Fact]
    public async Task DifferentEventIdsAreEachEmailed()
    {
        await _client.PostAsync("/alerts/high-risk", CloudEvent(Alert()));
        await _client.PostAsync("/alerts/high-risk", CloudEvent(Alert()));

        Assert.Equal(2, _sender.Sent.Count);
    }

    [Theory]
    [InlineData("")]
    [InlineData("not-an-email")]
    public async Task InvalidInvestigatorEmailIsDroppedWithoutRetry(string email)
    {
        var response = await _client.PostAsync("/alerts/high-risk", CloudEvent(Alert(email: email)));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Empty(_sender.Sent);
    }

    [Fact]
    public async Task UnwrappedEnvelopeWithNullFieldsIsDroppedNotRetried()
    {
        // The shape produced when the CloudEvent envelope is bound straight to the event type.
        var envelope = new StringContent(
            "{\"specversion\":\"1.0\",\"id\":\"1\",\"source\":\"x\",\"type\":\"t\",\"data\":{}}",
            Encoding.UTF8,
            new MediaTypeHeaderValue("application/json"));

        var response = await _client.PostAsync("/alerts/high-risk", envelope);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Empty(_sender.Sent);
    }

    [Fact]
    public async Task PlainJsonPayloadIsAlsoAccepted()
    {
        var response = await _client.PostAsync("/alerts/high-risk", Raw(Alert()));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Single(_sender.Sent);
    }

    [Fact]
    public async Task SmtpFailureReturns503AndAllowsRedelivery()
    {
        var alert = Alert();
        _sender.FailNext = new AlertDeliveryException("smtp down", new IOException());

        var failed = await _client.PostAsync("/alerts/high-risk", CloudEvent(alert));
        var retried = await _client.PostAsync("/alerts/high-risk", CloudEvent(alert));

        Assert.Equal(HttpStatusCode.ServiceUnavailable, failed.StatusCode);
        Assert.Equal(HttpStatusCode.OK, retried.StatusCode);
        Assert.Single(_sender.Sent);
    }

    [Fact]
    public async Task UnexpectedSenderErrorReleasesTheEventForRedelivery()
    {
        var alert = Alert();
        _sender.FailNext = new InvalidOperationException("boom");

        var failed = await _client.PostAsync("/alerts/high-risk", CloudEvent(alert));
        var retried = await _client.PostAsync("/alerts/high-risk", CloudEvent(alert));

        Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
        Assert.Equal(HttpStatusCode.OK, retried.StatusCode);
        Assert.Single(_sender.Sent);
    }

    [Fact]
    public async Task SubscriptionAndHealthEndpointsAreMapped()
    {
        var subscribe = await _client.GetStringAsync("/dapr/subscribe");
        Assert.Contains("high-risk-alerts", subscribe);
        Assert.Contains("alerts/high-risk", subscribe);
        Assert.Contains("high-risk-alerts-dead-letter", subscribe);
        Assert.Equal(HttpStatusCode.OK, (await _client.GetAsync("/health")).StatusCode);
    }

    [Fact]
    public void ProcessedEventStorePrunesOldEntriesOnceItGrows()
    {
        var clock = new MutableTimeProvider(new DateTimeOffset(2026, 12, 1, 0, 0, 0, TimeSpan.Zero));
        var store = new ProcessedEventStore(clock);
        var ids = Enumerable.Range(0, 1000).Select(_ => Guid.NewGuid()).ToArray();
        foreach (var id in ids)
        {
            Assert.True(store.TryBegin(id));
        }

        Assert.False(store.TryBegin(ids[0]));
        clock.Now = clock.Now.AddHours(25);
        Assert.True(store.TryBegin(Guid.NewGuid()));
        Assert.True(store.TryBegin(ids[0]));
    }

    private sealed class FakeAlertSender : IAlertEmailSender
    {
        public List<(string Name, string Address, string Subject, string Body)> Sent { get; } = [];
        public Exception? FailNext { get; set; }

        public Task SendAsync(string recipientName, string recipientAddress, string subject, string body, CancellationToken cancellationToken)
        {
            if (FailNext is { } failure)
            {
                FailNext = null;
                throw failure;
            }

            Sent.Add((recipientName, recipientAddress, subject, body));
            return Task.CompletedTask;
        }
    }

    private sealed class MutableTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
    }
}
