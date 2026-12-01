using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;

namespace ClaimsFraud.Api.Services;

public enum OtpVerification { Valid, Invalid, TooManyAttempts }

public sealed class OtpService(IEmailSender emailSender, TimeProvider timeProvider)
{
    private static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(10);
    private const int MaximumAttempts = 5;
    private readonly ConcurrentDictionary<string, OtpEntry> _codes = new(StringComparer.OrdinalIgnoreCase);

    public async Task SendAsync(string email, CancellationToken cancellationToken)
    {
        var normalizedEmail = email.Trim();
        var code = RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6");
        var entry = new OtpEntry(code, timeProvider.GetUtcNow().Add(Lifetime), 0);
        _codes[normalizedEmail] = entry;

        try
        {
            await emailSender.SendAsync(
                normalizedEmail,
                "Your claim submission code",
                $"Your one-time code is {code}. It expires in 10 minutes.",
                cancellationToken);
        }
        catch (EmailDeliveryException)
        {
            _codes.TryRemove(normalizedEmail, out _);
            throw;
        }
    }

    /// <summary>Checks the code and burns it on success.</summary>
    public bool TryConsume(string email, string code)
    {
        if (!TryVerify(email, code))
        {
            return false;
        }

        Invalidate(email);
        return true;
    }

    /// <summary>Removes the code for an email, used after the claim has been committed.</summary>
    public void Invalidate(string email) => _codes.TryRemove(email.Trim(), out _);

    /// <summary>Convenience wrapper over <see cref="Verify"/>: true only when the code is correct.</summary>
    public bool TryVerify(string email, string code) => Verify(email, code) == OtpVerification.Valid;

    /// <summary>
    /// Checks the code without consuming it, so a validation or conflict failure later in the
    /// submission does not burn a correct code. Wrong guesses count towards the attempt limit; the
    /// increment is retried until it lands so concurrent wrong guesses cannot be lost.
    /// </summary>
    public OtpVerification Verify(string email, string code)
    {
        var normalizedEmail = email.Trim();
        var supplied = Encoding.ASCII.GetBytes(code.Trim());
        while (true)
        {
            if (!_codes.TryGetValue(normalizedEmail, out var entry))
            {
                return OtpVerification.Invalid;
            }

            if (entry.ExpiresAt <= timeProvider.GetUtcNow())
            {
                _codes.TryRemove(new KeyValuePair<string, OtpEntry>(normalizedEmail, entry));
                return OtpVerification.Invalid;
            }

            // The exhausted entry is kept until it expires or a new code replaces it, so the
            // claimant gets an explicit "request a new code" message instead of a generic failure.
            if (entry.Attempts >= MaximumAttempts)
            {
                return OtpVerification.TooManyAttempts;
            }

            var expected = Encoding.ASCII.GetBytes(entry.Code);
            var matches = supplied.Length == expected.Length
                && CryptographicOperations.FixedTimeEquals(supplied, expected);
            if (matches)
            {
                return OtpVerification.Valid;
            }

            var updated = entry with { Attempts = entry.Attempts + 1 };
            if (_codes.TryUpdate(normalizedEmail, updated, entry))
            {
                return updated.Attempts >= MaximumAttempts ? OtpVerification.TooManyAttempts : OtpVerification.Invalid;
            }
        }
    }

    private sealed record OtpEntry(string Code, DateTimeOffset ExpiresAt, int Attempts);
}
