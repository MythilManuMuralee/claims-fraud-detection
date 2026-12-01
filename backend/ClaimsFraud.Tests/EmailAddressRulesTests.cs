using ClaimsFraud.Api.Services;

namespace ClaimsFraud.Tests;

public sealed class EmailAddressRulesTests
{
    [Theory]
    [InlineData("asha@example.com", true)]
    [InlineData("asha.k+claims@mail.example.co.in", true)]
    [InlineData("a@b.co", true)]
    [InlineData("rohan.demo@example.test", true)]
    [InlineData("  asha@example.com  ", true)]
    [InlineData("asha@xn--80ak6aa92e.xn--p1ai", true)]
    [InlineData("", false)]
    [InlineData(null, false)]
    [InlineData("asha", false)]
    [InlineData("asha@", false)]
    [InlineData("@example.com", false)]
    [InlineData("asha@localhost", false)]
    [InlineData("asha@example", false)]
    [InlineData("asha@example.c", false)]
    [InlineData("asha@example.123", false)]
    [InlineData("asha@exa..mple.com", false)]
    [InlineData("asha@.example.com", false)]
    [InlineData("asha@example.com.", false)]
    [InlineData("asha@-example.com", false)]
    [InlineData("asha@exa_mple.com", false)]
    [InlineData("as..ha@example.com", false)]
    [InlineData("as ha@example.com", false)]
    [InlineData("asha@mailinator.com", false)]
    [InlineData("asha@Mailinator.COM", false)]
    [InlineData("asha@inbox.mailinator.com", false)]
    [InlineData("asha@yopmail.com", false)]
    public void ChecksFormatAndDomain(string? email, bool valid) =>
        Assert.Equal(valid, EmailAddressRules.IsValid(email));

    [Fact]
    public void RejectsOverlongAddresses()
    {
        Assert.False(EmailAddressRules.IsValid(new string('a', 65) + "@example.com"));
        Assert.False(EmailAddressRules.IsValid("a@" + new string('b', 250) + ".com"));
    }

    [Fact]
    public void OptionalResolverIsConsultedOnlyWhenSupplied()
    {
        var resolver = new RecordingResolver(resolves: false);

        Assert.True(EmailAddressRules.IsValid("asha@example.com"));
        Assert.False(EmailAddressRules.IsValid("asha@example.com", resolver));
        Assert.Equal("example.com", resolver.LastDomain);
    }

    private sealed class RecordingResolver(bool resolves) : IEmailDomainResolver
    {
        public string? LastDomain { get; private set; }

        public bool DomainResolves(string domain)
        {
            LastDomain = domain;
            return resolves;
        }
    }
}
