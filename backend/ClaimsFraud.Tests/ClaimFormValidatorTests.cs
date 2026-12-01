using ClaimsFraud.Api.Models;
using ClaimsFraud.Api.Services;

namespace ClaimsFraud.Tests;

public sealed class ClaimFormValidatorTests
{
    private readonly ClaimFormValidator _validator = new();
    private readonly DateOnly _today = new(2026, 12, 1);
    private readonly Policy _policy;

    public ClaimFormValidatorTests()
    {
        _policy = new Policy
        {
            PolicyNumber = "HL1234567890",
            PolicyType = "Health",
            CoveredAssetIdentifier = "HEALTH-01",
            StartDate = _today.AddYears(-1),
            EndDate = _today.AddYears(1),
            SumInsured = 500_000,
            IsActive = true,
            Policyholder = new Policyholder
            {
                FullName = "Aarav Sharma",
                Email = "aarav@example.test",
                Phone = "9876543210"
            },
            InsuredPerson = new InsuredPerson { FullName = "Aarav Sharma" },
            AllowedClaimTypes = [new PolicyClaimType { Name = "Medical / Injury" }]
        };
    }

    [Fact]
    public void ValidHealthClaimReturnsParsedValues()
    {
        var errors = _validator.Validate(ValidForm(), _policy, _today, out var validated);

        Assert.Empty(errors);
        Assert.NotNull(validated);
        Assert.Equal(_today.AddDays(-1), validated.IncidentDate);
        Assert.Equal(new TimeOnly(2, 15), validated.IncidentTime);
        Assert.Equal(25_000m, validated.RequestedAmount);
    }

    [Fact]
    public void InvalidFormReportsPolicyIncidentConsentAndCoordinateErrors()
    {
        var form = ValidForm();
        form.PolicyNumber = "bad";
        form.PolicyType = "Auto";
        form.ClaimType = "Not covered";
        form.NatureOfClaim = "Theft";
        form.IncidentDate = _today.AddDays(1).ToString("yyyy-MM-dd");
        form.IncidentLocation = "Pune-1";
        form.IncidentDescription = "TOO SHORT";
        form.ThirdPartyInvolved = true;
        form.ThirdPartyName = null;
        form.ThirdPartyContact = null;
        form.GpsLatitude = "18.5";
        form.AccuracyConfirmed = false;
        form.DataSharingConsent = false;

        var errors = _validator.Validate(form, _policy, _today, out var validated);

        Assert.Null(validated);
        Assert.Contains(nameof(form.PolicyNumber), errors.Keys);
        Assert.Contains(nameof(form.PolicyType), errors.Keys);
        Assert.Contains(nameof(form.ClaimType), errors.Keys);
        Assert.Contains(nameof(form.IncidentDate), errors.Keys);
        Assert.Contains(nameof(form.ThirdPartyName), errors.Keys);
        Assert.Contains(nameof(form.PoliceReportFiled), errors.Keys);
        Assert.Contains(nameof(form.GpsLatitude), errors.Keys);
        Assert.Contains(nameof(form.AccuracyConfirmed), errors.Keys);
        Assert.Contains(nameof(form.DataSharingConsent), errors.Keys);
    }

    [Fact]
    public void AutoClaimRequiresVehicleIdentifiersAndPolicyAllowedNature()
    {
        var policy = new Policy
        {
            PolicyNumber = "AU1234567890",
            PolicyType = "Auto",
            CoveredAssetIdentifier = "VIN-01",
            StartDate = _today.AddYears(-1),
            EndDate = _today.AddYears(1),
            SumInsured = 500_000,
            IsActive = true,
            Policyholder = _policy.Policyholder,
            InsuredPerson = _policy.InsuredPerson,
            AllowedClaimTypes = [new PolicyClaimType { Name = "Vehicle Theft" }]
        };
        var form = ValidForm();
        form.PolicyNumber = policy.PolicyNumber;
        form.PolicyType = policy.PolicyType;
        form.ClaimType = "Vehicle Theft";
        form.NatureOfClaim = "Medical";

        var errors = _validator.Validate(form, policy, _today, out _);

        Assert.Contains(nameof(form.DriverLicenseNumber), errors.Keys);
        Assert.Contains(nameof(form.VehicleRegistration), errors.Keys);
        Assert.Contains(nameof(form.NatureOfClaim), errors.Keys);
    }

    [Fact]
    public void InvalidConditionalIncidentAndClaimantFieldsAreReportedTogether()
    {
        var form = ValidForm();
        form.IncidentDate = _today.AddDays(-400).ToString("yyyy-MM-dd");
        form.IncidentTime = "25:61";
        form.PoliceReportFiled = true;
        form.PoliceReportNumber = "bad";
        form.PoliceStationName = "1";
        form.InjuryOrDeathInvolved = true;
        form.InjuredPersonAge = "121";
        form.ClaimantIsPolicyholder = false;
        form.ClaimantName = "Ravi 2";
        form.ClaimantRelationship = "Unknown";
        form.ClaimantEmail = "not-an-email";
        form.ClaimantPhone = "1111111111";
        form.RequestedAmount = "0";
        form.GpsLatitude = "91";
        form.GpsLongitude = "-181";
        _policy.IsActive = false;

        var errors = _validator.Validate(form, _policy, _today, out var validated);

        Assert.Null(validated);
        Assert.Contains(nameof(form.IncidentTime), errors.Keys);
        Assert.Contains(nameof(form.PoliceReportNumber), errors.Keys);
        Assert.Contains(nameof(form.PoliceStationName), errors.Keys);
        Assert.Contains(nameof(form.InjuredPersonName), errors.Keys);
        Assert.Contains(nameof(form.InjuryType), errors.Keys);
        Assert.Contains(nameof(form.InjuredPersonAge), errors.Keys);
        Assert.Contains(nameof(form.ClaimantName), errors.Keys);
        Assert.Contains(nameof(form.ClaimantRelationship), errors.Keys);
        Assert.Contains(nameof(form.ClaimantEmail), errors.Keys);
        Assert.Contains(nameof(form.ClaimantPhone), errors.Keys);
        Assert.Contains(nameof(form.RequestedAmount), errors.Keys);
        Assert.Contains(nameof(form.GpsLatitude), errors.Keys);
        Assert.Contains(nameof(form.PolicyNumber), errors.Keys);
    }

    private string[] ErrorsFor(Action<ClaimSubmissionForm> change, string field)
    {
        var form = ValidForm();
        change(form);
        var errors = _validator.Validate(form, _policy, _today, out _);
        return errors.TryGetValue(field, out var messages) ? messages : [];
    }

    [Fact]
    public void BriefMessagesAreReturnedVerbatim()
    {
        var form = ValidForm();
        form.PolicyNumber = "bad";
        form.PolicyType = "Auto";
        form.ClaimType = "Not covered";
        form.IncidentDate = _today.AddDays(1).ToString("yyyy-MM-dd");
        form.IncidentTime = "25:61";
        form.IncidentLocation = "Pune-1";
        form.IncidentDescription = "TOO SHORT";
        form.ThirdPartyInvolved = true;
        form.PoliceReportFiled = true;
        form.PoliceReportNumber = "bad";
        form.PoliceStationName = "1";
        form.InjuryOrDeathInvolved = true;
        form.ClaimantIsPolicyholder = false;
        form.ClaimantName = "Ravi 2";
        form.ClaimantRelationship = "Unknown";
        form.ClaimantEmail = "nope";
        form.ClaimantPhone = "1";
        form.AccuracyConfirmed = false;
        form.DataSharingConsent = false;

        var errors = _validator.Validate(form, _policy, _today, out _);

        Assert.Equal(["Invalid or inactive policy number."], errors[nameof(form.PolicyNumber)]);
        Assert.Equal(["Policy type mismatch with selected policy."], errors[nameof(form.PolicyType)]);
        Assert.Equal(["Selected claim type is not applicable for this policy."], errors[nameof(form.ClaimType)]);
        Assert.Equal(["Incident date must be within the policy period and not in the future."], errors[nameof(form.IncidentDate)]);
        Assert.Equal(["Invalid time format. Use HH:mm."], errors[nameof(form.IncidentTime)]);
        Assert.Equal(["Enter a valid location."], errors[nameof(form.IncidentLocation)]);
        Assert.Equal(["Please provide a valid, detailed description of the incident."], errors[nameof(form.IncidentDescription)]);
        Assert.Equal(["Please enter third party details."], errors[nameof(form.ThirdPartyName)]);
        Assert.Equal(["Please enter third party details."], errors[nameof(form.ThirdPartyContact)]);
        Assert.Equal(["Invalid police report number."], errors[nameof(form.PoliceReportNumber)]);
        Assert.Equal(["Invalid police station name."], errors[nameof(form.PoliceStationName)]);
        Assert.Equal(["Injury details are required."], errors[nameof(form.InjuredPersonName)]);
        Assert.Equal(["Injury details are required."], errors[nameof(form.InjuryType)]);
        Assert.Equal(["Enter a valid name without numbers or symbols."], errors[nameof(form.ClaimantName)]);
        Assert.Equal(["Select a valid relationship."], errors[nameof(form.ClaimantRelationship)]);
        Assert.Equal(["Enter a valid email address."], errors[nameof(form.ClaimantEmail)]);
        Assert.Equal(["Enter a valid mobile number."], errors[nameof(form.ClaimantPhone)]);
        Assert.Equal(["You must accept the declaration to proceed."], errors[nameof(form.AccuracyConfirmed)]);
        Assert.Equal(["You must accept the declaration to proceed."], errors[nameof(form.DataSharingConsent)]);
    }

    [Fact]
    public void BlankPoliceReportDetailsUseTheMandatoryMessage()
    {
        var form = ValidForm();
        form.PoliceReportFiled = true;
        form.PoliceReportNumber = " ";
        form.PoliceStationName = null;

        var errors = _validator.Validate(form, _policy, _today, out _);

        Assert.Equal(["Police report details are mandatory if you selected 'Yes'."], errors[nameof(form.PoliceReportNumber)]);
        Assert.Equal(["Police report details are mandatory if you selected 'Yes'."], errors[nameof(form.PoliceStationName)]);
    }

    [Theory]
    [InlineData(-1, false)]
    [InlineData(0, true)]
    [InlineData(364, true)]
    [InlineData(365, true)]
    [InlineData(366, false)]
    public void IncidentDateMustBeInsideThePolicyPeriodStartInclusive(int daysAfterPolicyStart, bool valid)
    {
        _policy.StartDate = _today.AddDays(-365);
        _policy.EndDate = _today.AddDays(1);
        var form = ValidForm();
        form.IncidentDate = _policy.StartDate.AddDays(daysAfterPolicyStart).ToString("yyyy-MM-dd");

        var errors = _validator.Validate(form, _policy, _today, out _);

        // Day 365 after the start is today, which is excluded because the date must be in the past.
        var expected = valid && daysAfterPolicyStart < 365;
        Assert.Equal(expected, !errors.ContainsKey(nameof(form.IncidentDate)));
    }

    [Fact]
    public void IncidentDateMustBeBeforeTodayAndNotAfterPolicyEnd()
    {
        Assert.NotEmpty(ErrorsFor(form => form.IncidentDate = _today.ToString("yyyy-MM-dd"), "IncidentDate"));
        Assert.NotEmpty(ErrorsFor(form => form.IncidentDate = "not a date", "IncidentDate"));
        Assert.Empty(ErrorsFor(form => form.IncidentDate = _today.AddDays(-1).ToString("yyyy-MM-dd"), "IncidentDate"));
        _policy.EndDate = _today.AddDays(-10);
        Assert.NotEmpty(ErrorsFor(form => form.IncidentDate = _today.AddDays(-5).ToString("yyyy-MM-dd"), "IncidentDate"));
    }

    [Theory]
    [InlineData("9876543210", true)]
    [InlineData("6000000001", true)]
    [InlineData("9999999999", false)]
    [InlineData("6666666666", false)]
    [InlineData("5876543210", false)]
    [InlineData("0876543210", false)]
    [InlineData("987654321", false)]
    [InlineData("98765432100", false)]
    [InlineData("98765abc10", false)]
    public void PhoneMustBeATenDigitIndianMobileWithoutRepeatedDigits(string phone, bool valid) =>
        Assert.Equal(valid, ErrorsFor(form => form.ClaimantPhone = phone, "ClaimantPhone").Length == 0);

    [Theory]
    [InlineData("Pune", true)]
    [InlineData("St. John's", true)]
    [InlineData("Navi-Mumbai", true)]
    [InlineData("Bengaluru Urban", true)]
    [InlineData("Pune1", false)]
    [InlineData("Pune #5", false)]
    [InlineData("A", false)]
    [InlineData("..", false)]
    [InlineData("-.-", false)]
    [InlineData("Pune, India", false)]
    public void LocationAllowsLettersSpacesAndDotApostropheHyphenOnly(string location, bool valid) =>
        Assert.Equal(valid, ErrorsFor(form => form.IncidentLocation = location, "IncidentLocation").Length == 0);

    [Fact]
    public void LocationLengthIsCappedAtOneHundred()
    {
        Assert.Empty(ErrorsFor(form => form.IncidentLocation = new string('a', 100), "IncidentLocation"));
        Assert.NotEmpty(ErrorsFor(form => form.IncidentLocation = new string('a', 101), "IncidentLocation"));
    }

    [Theory]
    [InlineData("The car was hit from behind at a signal.", true)]
    [InlineData("fifteen chars ok", true)]
    [InlineData("too short", false)]
    [InlineData("THE CAR WAS HIT FROM BEHIND AT A SIGNAL", false)]
    [InlineData("aaaaaaaaaaaaaaaaaaaa", false)]
    [InlineData("a a a a a a a a a a a a", false)]
    [InlineData("test test test test test", false)]
    [InlineData("incidentoccurredyesterdaynight", false)]
    [InlineData("123456789012 345 6789", false)]
    [InlineData("ab ab ab ab ab ab ab ab", false)]
    public void DescriptionMustBeMeaningful(string description, bool valid) =>
        Assert.Equal(valid, ErrorsFor(form => form.IncidentDescription = description, "IncidentDescription").Length == 0);

    [Fact]
    public void DescriptionLengthIsCappedAtFiveHundred()
    {
        var words = string.Join(' ', Enumerable.Repeat("claim details", 100));
        Assert.Empty(ErrorsFor(form => form.IncidentDescription = words[..500], "IncidentDescription"));
        Assert.NotEmpty(ErrorsFor(form => form.IncidentDescription = words[..501], "IncidentDescription"));
    }

    [Fact]
    public void ConfiguredDomainResolverRejectsUnknownDomainsButDefaultDoesNoLookup()
    {
        var form = ValidForm();
        form.ClaimantEmail = "someone@unresolvable.example";

        var strict = new ClaimFormValidator(new StubResolver(resolves: false));
        var lenient = new ClaimFormValidator(new StubResolver(resolves: true));

        Assert.Contains("ClaimantEmail", strict.Validate(form, _policy, _today, out _).Keys);
        Assert.DoesNotContain("ClaimantEmail", lenient.Validate(form, _policy, _today, out _).Keys);
        Assert.DoesNotContain("ClaimantEmail", _validator.Validate(form, _policy, _today, out _).Keys);
    }

    private sealed class StubResolver(bool resolves) : IEmailDomainResolver
    {
        public bool DomainResolves(string domain) => resolves;
    }

    private ClaimSubmissionForm ValidForm() =>
        new()
        {
            PolicyNumber = _policy.PolicyNumber,
            PolicyType = _policy.PolicyType,
            ClaimType = "Medical / Injury",
            NatureOfClaim = "Medical",
            IncidentDate = _today.AddDays(-1).ToString("yyyy-MM-dd"),
            IncidentTime = "02:15",
            IncidentLocation = "Pune",
            IncidentDescription = "A clear account of the medical incident.",
            ClaimantIsPolicyholder = true,
            ClaimantEmail = "aarav@example.test",
            ClaimantPhone = "9876543210",
            RequestedAmount = "25000",
            AccuracyConfirmed = true,
            DataSharingConsent = true
        };
}
