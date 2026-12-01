using System.Collections.Concurrent;
using System.Globalization;
using System.IO;
using MailAddress = System.Net.Mail.MailAddress;
using System.Net.Sockets;
using System.Text;
using ClaimsFraud.Contracts;
using Dapr;
using MailKit.Net.Smtp;
using MimeKit;

namespace ClaimsFraud.NotificationWorker;

/// <summary>Sends an alert email. Abstracted so the handler can be tested without an SMTP server.</summary>
public interface IAlertEmailSender
{
    Task SendAsync(string recipientName, string recipientAddress, string subject, string body, CancellationToken cancellationToken);
}

public sealed class AlertDeliveryException(string message, Exception innerException)
    : Exception(message, innerException);

public sealed class SmtpAlertEmailSender(IConfiguration configuration) : IAlertEmailSender
{
    public async Task SendAsync(
        string recipientName,
        string recipientAddress,
        string subject,
        string body,
        CancellationToken cancellationToken)
    {
        var host = configuration["Email:SmtpHost"] ?? "localhost";
        var port = configuration.GetValue("Email:SmtpPort", 1025);
        var fromAddress = configuration["Email:FromAddress"] ?? "claims@local.demo";
        var fromName = configuration["Email:FromName"] ?? "ClaimAssist";

        var message = new MimeMessage();
        message.From.Add(new MailboxAddress(fromName, fromAddress));
        message.To.Add(new MailboxAddress(recipientName, recipientAddress));
        message.Subject = subject;
        message.Body = new TextPart("plain") { Text = body };

        try
        {
            using var client = new MailKit.Net.Smtp.SmtpClient();
            await client.ConnectAsync(host, port, MailKit.Security.SecureSocketOptions.None, cancellationToken);
            await client.SendAsync(FormatOptions.Default, new SmtpSendRequest(message), cancellationToken);
            await client.DisconnectAsync(true, cancellationToken);
        }
        catch (Exception exception) when (exception is SmtpCommandException or SmtpProtocolException or SocketException or IOException)
        {
            throw new AlertDeliveryException("The configured SMTP service could not accept the alert email.", exception);
        }
    }
}

/// <summary>
/// Remembers which alert events were already emailed so Dapr's at-least-once delivery does not
/// produce duplicate emails. The set is in memory only: it is lost when the worker restarts, so a
/// redelivery after a restart can send one duplicate. A durable store (table or Redis key) would
/// be the production answer; entries expire after 24 hours to bound memory.
/// </summary>
public sealed class ProcessedEventStore(TimeProvider timeProvider)
{
    private static readonly TimeSpan Retention = TimeSpan.FromHours(24);
    private readonly ConcurrentDictionary<Guid, DateTimeOffset> _events = new();

    /// <summary>Claims the event for processing. Returns false when it was already handled or is in flight.</summary>
    public bool TryBegin(Guid eventId)
    {
        Prune();
        return _events.TryAdd(eventId, timeProvider.GetUtcNow());
    }

    /// <summary>Releases the claim after a failed attempt so a redelivery can try again.</summary>
    public void Abandon(Guid eventId) => _events.TryRemove(eventId, out _);

    private void Prune()
    {
        if (_events.Count < 1000)
        {
            return;
        }

        var cutoff = timeProvider.GetUtcNow() - Retention;
        foreach (var (id, seenAt) in _events)
        {
            if (seenAt < cutoff)
            {
                _events.TryRemove(id, out _);
            }
        }
    }
}

public static class AlertEmailComposer
{
    public static string Subject(HighRiskAlertEvent alert) =>
        $"High-risk claim {alert.ClaimReference} (score {alert.FraudScore})";

    public static string Body(HighRiskAlertEvent alert, string reviewQueueUrl)
    {
        var culture = CultureInfo.InvariantCulture;
        var text = new StringBuilder();
        text.AppendLine($"Claim {alert.ClaimReference} received a fraud score of {alert.FraudScore} and needs review.");
        text.AppendLine();
        text.AppendLine("Claim details");
        text.AppendLine($"  Reference:      {alert.ClaimReference}");
        text.AppendLine($"  Claimant:       {alert.ClaimantName}");
        text.AppendLine($"  Policy:         {alert.PolicyNumber} ({alert.PolicyType})");
        text.AppendLine($"  Claim type:     {alert.ClaimType}");
        text.AppendLine($"  Nature:         {alert.NatureOfClaim}");
        text.AppendLine($"  Incident:       {alert.IncidentDate.ToString("yyyy-MM-dd", culture)}"
            + (alert.IncidentTime is { } time ? " " + time.ToString("HH':'mm", culture) : string.Empty));
        text.AppendLine($"  Location:       {alert.IncidentLocation}");
        text.AppendLine($"  Claim amount:   {alert.ClaimAmount.ToString("N2", culture)}");
        text.AppendLine($"  Submitted at:   {alert.SubmittedAt.ToString("u", culture)}");
        text.AppendLine();
        text.AppendLine($"Triggered rules ({alert.Rules.Count})");
        foreach (var rule in alert.Rules)
        {
            text.AppendLine($"  - {rule.RuleId} {rule.RuleName} (weight {rule.Weight.ToString("0.##", culture)}): {rule.Reason}");
            if (!string.IsNullOrWhiteSpace(rule.Severity))
            {
                text.AppendLine($"      Severity: {rule.Severity}");
            }

            if (!string.IsNullOrWhiteSpace(rule.Action))
            {
                text.AppendLine($"      Action:   {rule.Action}");
            }
        }

        text.AppendLine();
        text.AppendLine($"Investigator: {alert.InvestigatorName}");
        text.AppendLine($"Analysis completed: {alert.AnalysisCompletedAt.ToString("O", culture)}");
        text.AppendLine($"Review queue: {reviewQueueUrl}");
        return text.ToString();
    }
}

public static class AlertWorkerApp
{
    public const string PubSubName = "pubsub";
    public const string TopicName = "high-risk-alerts";
    public const string DeadLetterTopicName = "high-risk-alerts-dead-letter";

    public static IServiceCollection AddAlertWorker(this IServiceCollection services)
    {
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<ProcessedEventStore>();
        services.AddSingleton<IAlertEmailSender, SmtpAlertEmailSender>();
        return services;
    }

    public static WebApplication MapAlertWorker(this WebApplication app)
    {
        // Dapr delivers a CloudEvents envelope; without this middleware the envelope is bound to the
        // event type directly and every field is null.
        app.UseCloudEvents();
        app.MapSubscribeHandler();
        app.MapPost("/alerts/high-risk", [Topic(PubSubName, TopicName, DeadLetterTopic = DeadLetterTopicName)] async (
            HighRiskAlertEvent? alert,
            IAlertEmailSender emailSender,
            ProcessedEventStore processed,
            IConfiguration configuration,
            ILogger<HighRiskAlertEvent> logger,
            CancellationToken cancellationToken) =>
        {
            var problem = Validate(alert);
            if (problem is not null)
            {
                // Retrying cannot fix a malformed event, so acknowledge it (HTTP 200) and drop it.
                logger.LogWarning("Dropping high-risk alert {EventId}: {Problem}", alert?.EventId, problem);
                return Results.Ok();
            }

            if (!processed.TryBegin(alert!.EventId))
            {
                logger.LogInformation("Alert event {EventId} was already processed; ignoring the duplicate.", alert.EventId);
                return Results.Ok();
            }

            try
            {
                var reviewQueueUrl = configuration["Frontend:BaseUrl"] ?? "http://localhost:5173";
                await emailSender.SendAsync(
                    alert.InvestigatorName,
                    alert.InvestigatorEmail,
                    AlertEmailComposer.Subject(alert),
                    AlertEmailComposer.Body(alert, reviewQueueUrl),
                    cancellationToken);
                logger.LogInformation("Sent high-risk alert for claim {ClaimReference}.", alert.ClaimReference);
                return Results.Ok();
            }
            catch (AlertDeliveryException exception)
            {
                processed.Abandon(alert.EventId);
                logger.LogError(exception, "Could not deliver a high-risk alert for claim {ClaimReference}.", alert.ClaimReference);
                return Results.Problem(
                    detail: "The configured SMTP service could not accept the alert email.",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }
            catch
            {
                processed.Abandon(alert.EventId);
                throw;
            }
        });

        app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
        return app;
    }

    internal static string? Validate(HighRiskAlertEvent? alert)
    {
        if (alert is null)
        {
            return "the event body is empty";
        }

        if (alert.EventId == Guid.Empty)
        {
            return "the event id is missing";
        }

        if (string.IsNullOrWhiteSpace(alert.ClaimReference))
        {
            return "the claim reference is missing";
        }

        if (!IsValidEmail(alert.InvestigatorEmail))
        {
            return "the investigator email is missing or invalid";
        }

        return null;
    }

    private static bool IsValidEmail(string? email)
    {
        if (string.IsNullOrWhiteSpace(email))
        {
            return false;
        }

        try
        {
            return string.Equals(new MailAddress(email.Trim()).Address, email.Trim(), StringComparison.OrdinalIgnoreCase);
        }
        catch (FormatException)
        {
            return false;
        }
    }
}
