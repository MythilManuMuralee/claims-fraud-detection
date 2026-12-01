using System.Data.Common;
using System.Text.Json;
using ClaimsFraud.Api.Data;
using ClaimsFraud.Api.Models;
using ClaimsFraud.Contracts;
using Dapr.Client;
using Microsoft.EntityFrameworkCore;

namespace ClaimsFraud.Api.Services;

/// <summary>Publishes a high-risk alert to the message broker.</summary>
public interface IAlertPublisher
{
    Task PublishAsync(HighRiskAlertEvent alert, CancellationToken cancellationToken);
}

public sealed class DaprAlertPublisher(DaprClient daprClient) : IAlertPublisher
{
    public Task PublishAsync(HighRiskAlertEvent alert, CancellationToken cancellationToken) =>
        daprClient.PublishEventAsync("pubsub", "high-risk-alerts", alert, cancellationToken);
}

/// <summary>
/// Transactional-outbox relay: polls the outbox table and publishes due alerts through Dapr pub/sub.
/// A failing iteration (database unreachable, for example while the demo database is being reset)
/// is logged and retried on the next tick; it must never stop the host.
/// </summary>
public sealed class NotificationOutboxPublisher(
    IServiceScopeFactory scopeFactory,
    IAlertPublisher publisher,
    InsurerClock clock,
    IConfiguration configuration,
    ILogger<NotificationOutboxPublisher> logger) : BackgroundService
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private readonly TimeSpan _pollInterval = configuration.GetValue("Outbox:PollInterval", TimeSpan.FromSeconds(2));

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await PublishDueMessagesAsync(stoppingToken);
            }
            catch (Exception exception) when (!stoppingToken.IsCancellationRequested)
            {
                if (FindDatabaseException(exception) is { } databaseException)
                {
                    // Expected while the demo database is dropped and recreated: one line, no stack trace.
                    logger.LogWarning(
                        "Outbox publishing paused because the database is unavailable ({Reason}); it will retry.",
                        FirstLine(databaseException.Message));
                }
                else
                {
                    logger.LogError(exception, "Outbox publishing iteration failed; it will be retried.");
                }
            }

            try
            {
                await Task.Delay(_pollInterval, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
        }
    }

    private static DbException? FindDatabaseException(Exception exception)
    {
        for (var current = exception; current is not null; current = current.InnerException!)
        {
            if (current is DbException databaseException)
            {
                return databaseException;
            }

            if (current.InnerException is null)
            {
                break;
            }
        }

        return null;
    }

    private static string FirstLine(string message)
    {
        var end = message.IndexOfAny(['\r', '\n']);
        return end < 0 ? message : message[..end];
    }

    public async Task PublishDueMessagesAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
        var now = clock.UtcNow;
        var messages = await database.NotificationOutbox
            .Where(message => message.PublishedAt == null && message.NextAttemptAt <= now)
            .OrderBy(message => message.CreatedAt)
            .Take(20)
            .ToListAsync(cancellationToken);

        foreach (var message in messages)
        {
            try
            {
                var alert = JsonSerializer.Deserialize<HighRiskAlertEvent>(message.PayloadJson, JsonOptions)
                    ?? throw new JsonException($"Outbox message {message.EventId} has an empty payload.");
                await publisher.PublishAsync(alert, cancellationToken);
                message.PublishedAt = clock.UtcNow;
                message.LastError = null;
                await database.SaveChangesAsync(cancellationToken);
            }
            catch (JsonException exception)
            {
                message.AttemptCount++;
                message.LastError = exception.Message;
                message.NextAttemptAt = clock.UtcNow.AddMinutes(5);
                await database.SaveChangesAsync(cancellationToken);
                logger.LogError(exception, "Outbox alert event {EventId} contains invalid JSON.", message.EventId);
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                RecordFailure(message, exception);
                await database.SaveChangesAsync(cancellationToken);
                logger.LogError(exception, "Could not publish alert event {EventId}; it will be retried.", message.EventId);
            }
        }
    }

    private void RecordFailure(NotificationOutboxMessage message, Exception exception)
    {
        message.AttemptCount++;
        message.LastError = exception.Message.Length > 500 ? exception.Message[..500] : exception.Message;
        var delaySeconds = Math.Min(120, Math.Pow(2, Math.Min(message.AttemptCount, 7)));
        message.NextAttemptAt = clock.UtcNow.AddSeconds(delaySeconds);
    }
}
