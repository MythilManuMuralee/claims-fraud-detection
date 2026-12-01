using ClaimsFraud.Api.Services;

namespace ClaimsFraud.Tests;

public sealed class DemoPoliceReportVerifierTests
{
    private readonly DemoPoliceReportVerifier _verifier = new();

    [Theory]
    [InlineData("MH20260001", "Central Police Station")]
    [InlineData("dl20260002", "NORTH POLICE STATION")]
    [InlineData("KA20260003", "City Police Station")]
    public void KnownDemoReportIsMatchedCaseInsensitively(string reportNumber, string station) =>
        Assert.True(_verifier.IsVerified(reportNumber, station));

    [Fact]
    public void UnknownReportOrStationDoesNotVerify() =>
        Assert.False(_verifier.IsVerified("BAD00001", "Unknown Station"));
}
