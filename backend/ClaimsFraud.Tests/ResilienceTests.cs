using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using ClaimsFraud.Api;
using ClaimsFraud.Api.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace ClaimsFraud.Tests;

public sealed class OtpAttemptTests
{
    private sealed class Sender : IEmailSender
    {
        public string Body { get; private set; } = string.Empty;

        public Task SendAsync(string recipient, string subject, string body, CancellationToken cancellationToken)
        {
            Body = body;
            return Task.CompletedTask;
        }
    }

    private sealed class Clock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(2026, 12, 1, 12, 0, 0, TimeSpan.Zero);
    }

    [Fact]
    public async Task ConcurrentWrongGuessesAreAllCounted()
    {
        var sender = new Sender();
        var service = new OtpService(sender, new Clock());
        await service.SendAsync("user@example.test", CancellationToken.None);
        var code = Regex.Match(sender.Body, @"\b\d{6}\b").Value;
        var wrong = code == "000000" ? "111111" : "000000";

        var results = new OtpVerification[40];
        Parallel.For(0, results.Length, index => results[index] = service.Verify("user@example.test", wrong));

        Assert.Equal(4, results.Count(result => result == OtpVerification.Invalid));
        Assert.Equal(36, results.Count(result => result == OtpVerification.TooManyAttempts));
        Assert.Equal(OtpVerification.TooManyAttempts, service.Verify("user@example.test", code));
    }

    [Fact]
    public async Task ExhaustedCodeReportsTooManyAttemptsUntilANewCodeIsRequested()
    {
        var sender = new Sender();
        var service = new OtpService(sender, new Clock());
        await service.SendAsync("user@example.test", CancellationToken.None);

        for (var attempt = 1; attempt <= 4; attempt++)
        {
            Assert.Equal(OtpVerification.Invalid, service.Verify("user@example.test", "abcdef"));
        }

        Assert.Equal(OtpVerification.TooManyAttempts, service.Verify("user@example.test", "abcdef"));
        Assert.Equal(OtpVerification.TooManyAttempts, service.Verify("user@example.test", "abcdef"));

        await service.SendAsync("user@example.test", CancellationToken.None);
        var fresh = Regex.Match(sender.Body, @"\b\d{6}\b").Value;
        Assert.Equal(OtpVerification.Valid, service.Verify("user@example.test", fresh));
        Assert.Equal(OtpVerification.Invalid, service.Verify("nobody@example.test", fresh));
    }

    [Fact]
    public async Task SubmissionShowsTheDistinctMessageOnceAttemptsAreExhausted()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var code = await host.RequestOtpAsync("rohan.demo@example.test");
        var wrong = code == "000000" ? "111111" : "000000";

        string body = string.Empty;
        for (var attempt = 0; attempt < 5; attempt++)
        {
            var response = await host.PostClaimAsync(ApiTestHost.Form(
                ApiTestHost.AutoFields(wrong), documents: ApiTestHost.AutoDocuments));
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            body = await response.Content.ReadAsStringAsync();
        }

        Assert.Contains(ValidationMessages.OtpTooManyAttempts, body);

        var correct = await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.AutoFields(code), documents: ApiTestHost.AutoDocuments));
        Assert.Equal(HttpStatusCode.BadRequest, correct.StatusCode);
        Assert.Contains(ValidationMessages.OtpTooManyAttempts, await correct.Content.ReadAsStringAsync());
    }
}

public sealed class BadRequestHandlingTests
{
    private static async Task<HttpClient> HostAsync()
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Development" });
        builder.WebHost.UseTestServer();
        builder.Services.AddClaimsApiServices(builder.Configuration);
        var app = builder.Build();
        app.UseClaimsApiPipeline();
        app.MapGet("/boom/{status:int}", (int status) =>
        {
            throw new BadHttpRequestException("framework detail", status);
        });
        app.MapPost("/echo", () => Results.Ok());
        await app.StartAsync();
        return app.GetTestClient();
    }

    [Fact]
    public async Task PayloadTooLargeReturns413WithTheRealLimit()
    {
        using var client = await HostAsync();

        var response = await client.GetAsync("/boom/413");

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, response.StatusCode);
        var problem = await response.Content.ReadFromJsonAsync<JsonElement>();
        var detail = problem.GetProperty("detail").GetString();
        Assert.Equal(
            "The uploaded files are too large. Each file must be 10 MB or less and the total upload must stay under 30 MB.",
            detail);
        Assert.Equal(413, problem.GetProperty("status").GetInt32());
    }

    [Fact]
    public async Task OversizedDeclaredBodyIsRejectedWithTheReadableMessage()
    {
        using var client = await HostAsync();
        using var content = new ByteArrayContent(new byte[(int)ApiEndpoints.MaxRequestBodyBytes + 1024]);
        content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/octet-stream");

        var response = await client.PostAsync("/echo", content);

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, response.StatusCode);
        Assert.Contains("under 30 MB", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task UnreadableValueKeepsTheYesNoMessageAnd400()
    {
        using var client = await HostAsync();

        var response = await client.GetAsync("/boom/400");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("yes/no fields", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task OtherBadRequestStatusesAreReportedWithTheirOwnStatus()
    {
        using var client = await HostAsync();

        var response = await client.GetAsync("/boom/408");

        Assert.Equal(HttpStatusCode.RequestTimeout, response.StatusCode);
        var text = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("yes/no", text);
        Assert.DoesNotContain("framework detail", text);
    }
}

public sealed class OutboxDatabaseOutageLoggingTests
{
    private sealed class FakeDbException(string message) : DbException(message);

    private sealed record Entry(LogLevel Level, Exception? Exception, string Message);

    private sealed class CapturingLogger : ILogger<NotificationOutboxPublisher>
    {
        public List<Entry> Entries { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            lock (Entries)
            {
                Entries.Add(new Entry(logLevel, exception, formatter(state, exception)));
            }
        }
    }

    private sealed class ThrowingScopeFactory(Func<Exception> failure) : IServiceScopeFactory
    {
        public IServiceScope CreateScope() => throw failure();
    }

    private static async Task<List<Entry>> RunAsync(Func<Exception> failure)
    {
        var logger = new CapturingLogger();
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["BusinessHours:TimeZoneId"] = "Asia/Kolkata",
                ["Outbox:PollInterval"] = "00:00:00.020"
            })
            .Build();
        var publisher = new NotificationOutboxPublisher(
            new ThrowingScopeFactory(failure),
            new NoopPublisher(),
            new InsurerClock(new FixedTimeProvider(DateTimeOffset.UtcNow), configuration),
            configuration,
            logger);

        await publisher.StartAsync(CancellationToken.None);
        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (DateTime.UtcNow < deadline)
        {
            lock (logger.Entries)
            {
                if (logger.Entries.Count > 0)
                {
                    break;
                }
            }

            await Task.Delay(20);
        }

        await publisher.StopAsync(CancellationToken.None);
        return logger.Entries;
    }

    private sealed class NoopPublisher : IAlertPublisher
    {
        public Task PublishAsync(ClaimsFraud.Contracts.HighRiskAlertEvent alert, CancellationToken cancellationToken) =>
            Task.CompletedTask;
    }

    [Fact]
    public async Task DatabaseOutageIsOneWarningLineWithoutAStackTrace()
    {
        var entries = await RunAsync(() => new InvalidOperationException(
            "wrapped", new FakeDbException("Cannot open database \"ClaimsFraudDemo\".\r\nLogin failed.")));

        var entry = entries.First();
        Assert.Equal(LogLevel.Warning, entry.Level);
        Assert.Null(entry.Exception);
        Assert.Contains("Cannot open database \"ClaimsFraudDemo\".", entry.Message);
        Assert.DoesNotContain("Login failed", entry.Message);
        Assert.DoesNotContain('\n', entry.Message);
    }

    [Fact]
    public async Task OtherFailuresStillLogTheFullException()
    {
        var entries = await RunAsync(() => new InvalidOperationException("boom"));

        var entry = entries.First();
        Assert.Equal(LogLevel.Error, entry.Level);
        Assert.NotNull(entry.Exception);
    }
}
