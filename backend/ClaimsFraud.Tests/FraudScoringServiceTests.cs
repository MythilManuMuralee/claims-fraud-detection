using ClaimsFraud.Api.Services;

namespace ClaimsFraud.Tests;

public sealed class FraudScoringServiceTests
{
    private readonly FraudScoringService _service = new(TestRules.Real());

    [Theory]
    [InlineData(true, 90)]
    [InlineData(false, 0)]
    public void DuplicateRuleAddsNinetyPoints(bool duplicate, int expected)
    {
        var result = _service.Assess(Input() with { DuplicateMatch = duplicate });

        Assert.Equal(expected, result.Score);
        Assert.Equal(duplicate, result.Matches.Any(match => match.RuleId == "FD001"));
    }

    [Theory]
    [InlineData(30, 70)]
    [InlineData(31, 0)]
    public void VehicleTheftRuleStopsAfterThirtyDays(int policyAge, int expected)
    {
        var result = _service.Assess(Input() with
        {
            IsVehicleTheft = true,
            PolicyAgeDaysAtSubmission = policyAge
        });

        Assert.Equal(expected, result.Score);
    }

    [Theory]
    [InlineData("00:00", 40)]
    [InlineData("03:59", 40)]
    [InlineData("04:00", 0)]
    [InlineData("23:59", 0)]
    public void OddHourRuleUsesInclusiveMidnightAndExclusiveFourAm(string time, int expected)
    {
        var result = _service.Assess(Input() with { IncidentTime = TimeOnly.Parse(time) });

        Assert.Equal(expected, result.Score);
    }

    [Theory]
    [InlineData(3, 0)]
    [InlineData(4, 60)]
    public void FrequentClaimsRuleFiresAboveThreeClaims(int claimCount, int expected)
    {
        var result = _service.Assess(Input() with { ClaimsInLast12MonthsIncludingCurrent = claimCount });

        Assert.Equal(expected, result.Score);
    }

    [Theory]
    [InlineData(60, 0)]
    [InlineData(61, 65)]
    public void LateFilingRuleStartsAfterSixtyDays(int delayDays, int expected)
    {
        var result = _service.Assess(Input() with { DaysSinceIncident = delayDays });

        Assert.Equal(expected, result.Score);
    }

    [Fact]
    public void AcceptedLateFilingJustificationSuppressesFd005()
    {
        var result = _service.Assess(Input() with
        {
            DaysSinceIncident = 70,
            LateJustificationAccepted = true
        });

        Assert.Equal(0, result.Score);
        Assert.DoesNotContain(result.Matches, match => match.RuleId == "FD005");
    }

    [Fact]
    public void UnverifiableReportAloneExceedsAlertThreshold()
    {
        var result = _service.Assess(Input() with
        {
            PoliceReportFiled = true,
            PoliceReportVerified = false
        });

        Assert.Equal(95, result.Score);
        Assert.True(result.IsHighRisk);
    }

    [Fact]
    public void HighClaimAmountRuleRequiresMoreThanNinetyPercentAndPolicyUnderNinetyDays()
    {
        var exactThreshold = _service.Assess(Input() with
        {
            PolicyAgeDaysAtSubmission = 89,
            RequestedAmount = 900,
            SumInsured = 1_000
        });
        var aboveThreshold = _service.Assess(Input() with
        {
            PolicyAgeDaysAtSubmission = 89,
            RequestedAmount = 901,
            SumInsured = 1_000
        });
        var oldPolicy = _service.Assess(Input() with
        {
            PolicyAgeDaysAtSubmission = 90,
            RequestedAmount = 950,
            SumInsured = 1_000
        });

        Assert.Equal(0, exactThreshold.Score);
        Assert.Equal(88, aboveThreshold.Score);
        Assert.True(aboveThreshold.IsHighRisk);
        Assert.Equal(0, oldPolicy.Score);
    }

    [Theory]
    [InlineData(true, false, 70)]
    [InlineData(true, true, 0)]
    [InlineData(false, false, 0)]
    public void ClaimantMismatchRequiresMissingAuthorization(bool mismatch, bool authorization, int expected)
    {
        var result = _service.Assess(Input() with
        {
            ClaimantMismatch = mismatch,
            AuthorizationDocumentPresent = authorization
        });

        Assert.Equal(expected, result.Score);
    }

    [Fact]
    public void MultipleRulesAccumulateAndCapAtOneHundred()
    {
        var result = _service.Assess(Input() with
        {
            DuplicateMatch = true,
            IsVehicleTheft = true,
            IncidentTime = new TimeOnly(2, 15),
            ClaimsInLast12MonthsIncludingCurrent = 4,
            DaysSinceIncident = 70,
            PoliceReportFiled = true,
            PoliceReportVerified = false,
            RequestedAmount = 950,
            SumInsured = 1_000,
            PolicyAgeDaysAtSubmission = 10,
            ClaimantMismatch = true
        });

        Assert.Equal(100, result.Score);
        Assert.Equal(8, result.Matches.Count);
        Assert.True(result.IsHighRisk);
    }

    [Theory]
    [InlineData(0.75, 75)]
    [InlineData(0.751, 75)]
    [InlineData(0.756, 76)]
    [InlineData(2.5, 100)]
    public void WeightedScoreRoundsAndCapsCorrectly(decimal weight, int expected) =>
        Assert.Equal(expected, _service.CalculateScore([weight]));

    [Theory]
    [InlineData(75, false)]
    [InlineData(76, true)]
    [InlineData(0, false)]
    [InlineData(100, true)]
    public void AlertThresholdIsStrictlyAboveSeventyFive(int score, bool expectedHighRisk) =>
        Assert.Equal(expectedHighRisk, new FraudAssessment(score, []).IsHighRisk);

    [Theory]
    [InlineData("0.75", 75, false)]
    [InlineData("0.76", 76, true)]
    public void ConfiguredWeightsDecideWhetherAnAssessmentIsHighRisk(string weight, int score, bool highRisk)
    {
        var service = new FraudScoringService(TestRules.WithWeight("FD003", decimal.Parse(weight, System.Globalization.CultureInfo.InvariantCulture)));

        var result = service.Assess(Input() with { IncidentTime = new TimeOnly(1, 0) });

        Assert.Equal(score, result.Score);
        Assert.Equal(highRisk, result.IsHighRisk);
    }

    [Fact]
    public void ChangingAConfiguredWeightChangesTheScore()
    {
        var input = Input() with { IncidentTime = new TimeOnly(1, 0) };
        var changed = new FraudScoringService(TestRules.WithWeight("FD003", 0.55m));

        Assert.Equal(40, _service.Assess(input).Score);
        Assert.Equal(55, changed.Assess(input).Score);
        Assert.Equal(0.55m, Assert.Single(changed.Assess(input).Matches).Weight);
    }

    [Fact]
    public void MatchesCarryNameSeverityAndActionFromTheConfiguration()
    {
        var match = Assert.Single(_service.Assess(Input() with { PoliceReportFiled = true, PoliceReportVerified = false }).Matches);

        Assert.Equal("FD006", match.RuleId);
        Assert.Equal("Invalid Police Report", match.RuleName);
        Assert.Equal("high", match.Severity);
        Assert.Equal("flag_for_fraud", match.Action);
        Assert.Equal(0.95m, match.Weight);
    }

    [Theory]
    [InlineData(true, true)]
    [InlineData(false, false)]
    [InlineData(false, true)]
    public void PoliceReportRuleStaysQuietWhenVerifiedOrNotFiled(bool filed, bool verified)
    {
        var result = _service.Assess(Input() with { PoliceReportFiled = filed, PoliceReportVerified = verified });

        Assert.DoesNotContain(result.Matches, match => match.RuleId == "FD006");
        Assert.Equal(0, result.Score);
    }

    [Fact]
    public void BrandNewPolicyStillTriggersTheTheftAndAmountRules()
    {
        var theft = _service.Assess(Input() with { IsVehicleTheft = true, PolicyAgeDaysAtSubmission = 0 });
        var amount = _service.Assess(Input() with
        {
            PolicyAgeDaysAtSubmission = 0,
            RequestedAmount = 950,
            SumInsured = 1_000
        });

        Assert.Equal(70, theft.Score);
        Assert.Equal(88, amount.Score);
    }

    [Fact]
    public void ClaimLargerThanTheSumInsuredIsFlaggedNotRejected()
    {
        var result = _service.Assess(Input() with
        {
            PolicyAgeDaysAtSubmission = 10,
            RequestedAmount = 2_500,
            SumInsured = 1_000
        });

        var match = Assert.Single(result.Matches);
        Assert.Equal("FD007", match.RuleId);
        Assert.Contains("250%", match.Reason);
    }

    [Fact]
    public void FutureDatedPolicyAgeNeverTriggersAgeBasedRules()
    {
        var result = _service.Assess(Input() with
        {
            IsVehicleTheft = true,
            PolicyAgeDaysAtSubmission = -1,
            RequestedAmount = 950,
            SumInsured = 1_000
        });

        Assert.Equal(0, result.Score);
    }

    [Fact]
    public void ThresholdsComeFromTheConfigurationNotFromLiterals()
    {
        var rules = TestRules.Edited(list =>
        {
            TestRules.Rule(list, "FD002")["conditions"]!["policyStartDate"] = "within_10_days_of_claim";
            TestRules.Rule(list, "FD003")["conditions"]!["incidentTime"]!["between"] = new System.Text.Json.Nodes.JsonArray("01:00", "02:00");
            TestRules.Rule(list, "FD004")["conditions"]!["claimsInLast12Months"]!["greater_than"] = 1;
            TestRules.Rule(list, "FD005")["conditions"]!["daysSinceIncident"]!["greater_than"] = 20;
            TestRules.Rule(list, "FD007")["conditions"]!["claimAmountToSumInsuredRatio"]!["greater_than"] = 0.5m;
            TestRules.Rule(list, "FD007")["conditions"]!["policyAgeInDays"]!["less_than"] = 200;
        });
        var service = new FraudScoringService(rules);

        Assert.Contains(service.Assess(Input() with { IsVehicleTheft = true, PolicyAgeDaysAtSubmission = 10 }).Matches, m => m.RuleId == "FD002");
        Assert.DoesNotContain(service.Assess(Input() with { IsVehicleTheft = true, PolicyAgeDaysAtSubmission = 11 }).Matches, m => m.RuleId == "FD002");
        Assert.Contains(service.Assess(Input() with { IncidentTime = new TimeOnly(1, 30) }).Matches, m => m.RuleId == "FD003");
        Assert.DoesNotContain(service.Assess(Input() with { IncidentTime = new TimeOnly(3, 0) }).Matches, m => m.RuleId == "FD003");
        Assert.Contains(service.Assess(Input() with { ClaimsInLast12MonthsIncludingCurrent = 2 }).Matches, m => m.RuleId == "FD004");
        Assert.Contains(service.Assess(Input() with { DaysSinceIncident = 21 }).Matches, m => m.RuleId == "FD005");
        Assert.Contains(service.Assess(Input() with { PolicyAgeDaysAtSubmission = 150, RequestedAmount = 600, SumInsured = 1_000 }).Matches, m => m.RuleId == "FD007");
        Assert.Equal(20, service.Thresholds.DelayedFilingDays);
    }

    [Theory]
    [InlineData("Vehicle Theft", true)]
    [InlineData("vehicle theft", true)]
    [InlineData("Vehicle-Theft", true)]
    [InlineData("Accident / Collision", false)]
    public void TheftClaimTypeIsMatchedAgainstTheConfiguredToken(string claimType, bool expected) =>
        Assert.Equal(expected, _service.IsTheftClaimType(claimType));

    [Fact]
    public void DuplicateMatchReasonQuotesTheConfiguredWindow()
    {
        var rules = TestRules.Edited(list => TestRules.Rule(list, "FD001")["conditions"]!["dateOfIncident"] = "within_7_days");

        Assert.Contains("within 7 days", new FraudScoringService(rules).DuplicateMatch().Reason);
    }

    private static FraudAssessmentInput Input() =>
        new(
            DuplicateMatch: false,
            PolicyAgeDaysAtSubmission: 100,
            IsVehicleTheft: false,
            IncidentTime: null,
            ClaimsInLast12MonthsIncludingCurrent: 1,
            DaysSinceIncident: 0,
            LateJustificationAccepted: false,
            PoliceReportFiled: false,
            PoliceReportVerified: false,
            RequestedAmount: 100,
            SumInsured: 1_000,
            ClaimantMismatch: false,
            AuthorizationDocumentPresent: false);
}
