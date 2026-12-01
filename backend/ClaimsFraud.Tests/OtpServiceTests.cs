using ClaimsFraud.Api.Services;
using System.Text.RegularExpressions;

namespace ClaimsFraud.Tests;

public sealed class OtpServiceTests
{
    [Fact]
    public async Task CodeCanBeConsumedOnlyOnce()
    {
        var sender = new RecordingEmailSender();
        var clock = new TestTimeProvider();
        var service = new OtpService(sender, clock);

        await service.SendAsync(" User@example.test ", CancellationToken.None);
        var code = ExtractCode(sender.Body);

        Assert.True(service.TryConsume("user@example.test", code));
        Assert.False(service.TryConsume("user@example.test", code));
    }

    [Fact]
    public async Task ExpiredCodeIsRejected()
    {
        var sender = new RecordingEmailSender();
        var clock = new TestTimeProvider();
        var service = new OtpService(sender, clock);

        await service.SendAsync("user@example.test", CancellationToken.None);
        var code = ExtractCode(sender.Body);
        clock.Advance(TimeSpan.FromMinutes(11));

        Assert.False(service.TryConsume("user@example.test", code));
    }

    [Fact]
    public async Task FiveFailedAttemptsInvalidateCode()
    {
        var sender = new RecordingEmailSender();
        var service = new OtpService(sender, new TestTimeProvider());

        await service.SendAsync("user@example.test", CancellationToken.None);
        var code = ExtractCode(sender.Body);

        for (var attempt = 0; attempt < 5; attempt++)
        {
            Assert.False(service.TryConsume("user@example.test", "000000"));
        }

        Assert.False(service.TryConsume("user@example.test", code));
    }

    [Fact]
    public async Task FailedEmailDeliveryRemovesIssuedCode()
    {
        var sender = new RecordingEmailSender { FailDelivery = true };
        var service = new OtpService(sender, new TestTimeProvider());

        await Assert.ThrowsAsync<EmailDeliveryException>(
            () => service.SendAsync("user@example.test", CancellationToken.None));

        Assert.False(service.TryConsume("user@example.test", "123456"));
    }

    private static string ExtractCode(string body) =>
        Regex.Match(body, @"\b\d{6}\b").Value;

    private sealed class RecordingEmailSender : IEmailSender
    {
        public string Body { get; private set; } = string.Empty;
        public bool FailDelivery { get; init; }

        public Task SendAsync(string recipient, string subject, string body, CancellationToken cancellationToken)
        {
            Body = body;
            if (FailDelivery)
            {
                throw new EmailDeliveryException("Test SMTP failure.", new IOException("Unavailable."));
            }

            return Task.CompletedTask;
        }
    }

    private sealed class TestTimeProvider : TimeProvider
    {
        private DateTimeOffset _now = new(2026, 12, 1, 12, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan amount) => _now = _now.Add(amount);
    }
}
