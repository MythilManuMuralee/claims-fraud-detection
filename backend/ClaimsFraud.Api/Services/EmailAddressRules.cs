using System.ComponentModel.DataAnnotations;
using System.Diagnostics.CodeAnalysis;
using System.Net.Sockets;
using System.Text.RegularExpressions;

namespace ClaimsFraud.Api.Services;

/// <summary>Optional live check that an email domain exists. Off by default (Validation:EmailDnsCheck).</summary>
public interface IEmailDomainResolver
{
    bool DomainResolves(string domain);
}

/// <summary>
/// Name-resolution check (the BCL has no MX query): the domain must resolve to an address.
/// Enabled only through configuration; tests never use it.
/// </summary>
[ExcludeFromCodeCoverage(Justification = "Performs live DNS lookups; disabled by default and never run in tests.")]
public sealed class DnsEmailDomainResolver : IEmailDomainResolver
{
    public bool DomainResolves(string domain)
    {
        try
        {
            return System.Net.Dns.GetHostEntry(domain).AddressList.Length > 0;
        }
        catch (SocketException)
        {
            return false;
        }
    }
}

public static class EmailAddressRules
{
    private static readonly Regex LabelPattern = new("^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$", RegexOptions.Compiled);
    private static readonly Regex TopLevelPattern = new("^([A-Za-z]{2,}|xn--[A-Za-z0-9-]{2,})$", RegexOptions.Compiled);

    /// <summary>Well-known throwaway-mailbox providers; a claim contact must be a real mailbox.</summary>
    private static readonly HashSet<string> DisposableDomains = new(StringComparer.OrdinalIgnoreCase)
    {
        "mailinator.com", "guerrillamail.com", "guerrillamail.net", "10minutemail.com", "tempmail.com",
        "temp-mail.org", "yopmail.com", "trashmail.com", "throwawaymail.com", "sharklasers.com",
        "getnada.com", "dispostable.com", "maildrop.cc", "fakeinbox.com", "mailnesia.com"
    };

    /// <summary>
    /// Valid address format plus a domain check: dot-separated labels with no empty label (so no
    /// consecutive dots), a letters-only top-level domain of two or more characters, and not a
    /// disposable-mail domain. When a resolver is supplied the domain must also resolve.
    /// </summary>
    public static bool IsValid(string? email, IEmailDomainResolver? resolver = null)
    {
        var value = email?.Trim() ?? string.Empty;
        if (value.Length is 0 or > 254 || !new EmailAddressAttribute().IsValid(value))
        {
            return false;
        }

        var at = value.LastIndexOf('@');
        var local = value[..at];
        var domain = value[(at + 1)..];
        if (local.Length is 0 or > 64 || local.Contains("..", StringComparison.Ordinal) || local.Any(char.IsWhiteSpace))
        {
            return false;
        }

        var labels = domain.Split('.');
        if (labels.Length < 2
            || labels.Any(label => !LabelPattern.IsMatch(label))
            || !TopLevelPattern.IsMatch(labels[^1]))
        {
            return false;
        }

        if (IsDisposable(labels))
        {
            return false;
        }

        return resolver is null || resolver.DomainResolves(domain);
    }

    private static bool IsDisposable(string[] labels)
    {
        for (var start = 0; start < labels.Length - 1; start++)
        {
            if (DisposableDomains.Contains(string.Join('.', labels[start..])))
            {
                return true;
            }
        }

        return false;
    }
}
