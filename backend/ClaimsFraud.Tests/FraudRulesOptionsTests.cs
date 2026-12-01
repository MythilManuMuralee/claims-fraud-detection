using System.Text.Json;
using System.Text.Json.Nodes;
using ClaimsFraud.Api.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace ClaimsFraud.Tests;

public sealed class FraudRulesOptionsTests
{
    [Fact]
    public void RealFileContainsAllEightRulesWithTheBriefValues()
    {
        var rules = TestRules.Real();

        Assert.Equal(
            ["FD001", "FD002", "FD003", "FD004", "FD005", "FD006", "FD007", "FD008"],
            rules.FraudDetectionRules.Select(rule => rule.RuleId).Order().ToArray());
        var expected = new Dictionary<string, (string Name, string Severity, decimal Weight, string Action)>
        {
            ["FD001"] = ("Duplicate Claims", "high", 0.9m, "flag_for_manual_review"),
            ["FD002"] = ("Stolen Vehicle Recently Insured", "medium", 0.7m, "flag_for_investigation"),
            ["FD003"] = ("Unusual Claim Time", "low", 0.4m, "flag_for_review"),
            ["FD004"] = ("Frequent Claims", "medium", 0.6m, "flag_for_pattern_analysis"),
            ["FD005"] = ("Delayed Claim Filing", "medium", 0.65m, "flag_for_delay_investigation"),
            ["FD006"] = ("Invalid Police Report", "high", 0.95m, "flag_for_fraud"),
            ["FD007"] = ("High Claim Amount vs Policy Sum Insured", "high", 0.88m, "flag_for_financial_review"),
            ["FD008"] = ("Inconsistent Claimant Information", "medium", 0.7m, "flag_for_identity_verification")
        };
        foreach (var (id, values) in expected)
        {
            var rule = rules.Get(id);
            Assert.Equal(values.Name, rule.RuleName);
            Assert.Equal(values.Severity, rule.Severity);
            Assert.Equal(values.Weight, rule.Weight);
            Assert.Equal(values.Action, rule.Action);
            Assert.False(string.IsNullOrWhiteSpace(rule.Description));
            Assert.Equal(JsonValueKind.Object, rule.Conditions.ValueKind);
        }
    }

    [Fact]
    public void ThresholdsAreDerivedFromTheConditions()
    {
        var thresholds = TestRules.Real().Thresholds;

        Assert.Equal(15, thresholds.DuplicateWindowDays);
        Assert.Equal(30, thresholds.RecentPolicyDays);
        Assert.Equal("vehicle_theft", thresholds.TheftClaimTypeToken);
        Assert.Equal(new TimeOnly(0, 0), thresholds.OddHoursStart);
        Assert.Equal(new TimeOnly(4, 0), thresholds.OddHoursEnd);
        Assert.Equal(3, thresholds.FrequentClaimsOver);
        Assert.Equal(12, thresholds.FrequentClaimsWindowMonths);
        Assert.Equal(60, thresholds.DelayedFilingDays);
        Assert.Equal(0.9m, thresholds.AmountRatioOver);
        Assert.Equal(90, thresholds.NewPolicyUnderDays);
    }

    [Fact]
    public void LookupsFallBackForUnknownRules()
    {
        var rules = TestRules.Real();

        Assert.Equal("Frequent Claims", rules.NameFor("fd004"));
        Assert.Equal("FD999", rules.NameFor("FD999"));
        Assert.Null(rules.Find("FD999"));
        Assert.Throws<InvalidOperationException>(() => rules.Get("FD999"));
    }

    [Fact]
    public void MissingRuleFailsFast()
    {
        var error = Assert.Throws<InvalidOperationException>(() =>
            TestRules.Edited(rules => rules.Remove(TestRules.Rule(rules, "FD008"))));

        Assert.Contains("FD008", error.Message);
    }

    [Theory]
    [InlineData("1.5")]
    [InlineData("-0.1")]
    public void WeightOutsideZeroToOneFailsFast(string weight)
    {
        var error = Assert.Throws<InvalidOperationException>(() =>
            TestRules.Edited(rules => TestRules.Rule(rules, "FD003")["weight"] = JsonNode.Parse(weight)));

        Assert.Contains("FD003", error.Message);
    }

    [Fact]
    public void DuplicateRuleIdFailsFast()
    {
        Assert.Throws<InvalidOperationException>(() =>
            TestRules.Edited(rules => TestRules.Rule(rules, "FD002")["ruleId"] = "FD001"));
    }

    [Fact]
    public void BlankNameSeverityOrActionFailsFast()
    {
        Assert.Throws<InvalidOperationException>(() =>
            TestRules.Edited(rules => TestRules.Rule(rules, "FD002")["ruleName"] = " "));
        Assert.Throws<InvalidOperationException>(() =>
            TestRules.Edited(rules => TestRules.Rule(rules, "FD002")["severity"] = null));
        Assert.Throws<InvalidOperationException>(() =>
            TestRules.Edited(rules => TestRules.Rule(rules, "FD002")["action"] = ""));
    }

    [Fact]
    public void SeverityAndActionLongerThanTheColumnsFailFast()
    {
        var severity = Assert.Throws<InvalidOperationException>(() =>
            TestRules.Edited(rules => TestRules.Rule(rules, "FD002")["severity"] = new string('s', 21)));
        var action = Assert.Throws<InvalidOperationException>(() =>
            TestRules.Edited(rules => TestRules.Rule(rules, "FD002")["action"] = new string('a', 61)));

        Assert.Contains("FD002", severity.Message);
        Assert.Contains("FD002", action.Message);
        TestRules.Edited(rules =>
        {
            TestRules.Rule(rules, "FD002")["severity"] = new string('s', 20);
            TestRules.Rule(rules, "FD002")["action"] = new string('a', 60);
        });
    }

    [Theory]
    [InlineData("FD001", "dateOfIncident", "soon")]
    [InlineData("FD002", "policyStartDate", "last_week")]
    [InlineData("FD004", "claimsInLast12Months", "many")]
    [InlineData("FD005", "daysSinceIncident", "many")]
    [InlineData("FD007", "claimAmountToSumInsuredRatio", "high")]
    [InlineData("FD007", "policyAgeInDays", "young")]
    public void UnreadableThresholdFailsFast(string ruleId, string condition, string value)
    {
        Assert.Throws<InvalidOperationException>(() =>
            TestRules.Edited(rules => TestRules.Rule(rules, ruleId)["conditions"]![condition] = value));
    }

    [Fact]
    public void MissingConditionsOrBadTimeWindowFailsFast()
    {
        Assert.Throws<InvalidOperationException>(() =>
            TestRules.Edited(rules => TestRules.Rule(rules, "FD003")["conditions"] = new JsonObject()));
        Assert.Throws<InvalidOperationException>(() =>
            TestRules.Edited(rules => TestRules.Rule(rules, "FD003")["conditions"]!["incidentTime"]!["between"] = new JsonArray("0am", "4am")));
        Assert.Throws<InvalidOperationException>(() =>
            TestRules.Edited(rules => TestRules.Rule(rules, "FD003")["conditions"]!["incidentTime"]!["between"] = new JsonArray("05:00", "04:00")));
        Assert.Throws<InvalidOperationException>(() =>
            TestRules.Edited(rules => TestRules.Rule(rules, "FD002")["conditions"]!["claimType"] = null));
        Assert.Throws<InvalidOperationException>(() =>
            TestRules.Edited(rules => TestRules.Rule(rules, "FD004")["conditions"] = new JsonObject
            {
                ["somethingElse"] = new JsonObject { ["greater_than"] = 3 }
            }));
    }

    [Theory]
    [InlineData("not json")]
    [InlineData("{}")]
    [InlineData("{\"fraudDetectionRules\": []}")]
    [InlineData("{\"fraudDetectionRules\": [null]}")]
    public void UnusableDocumentsFailFast(string json)
    {
        Assert.Throws<InvalidOperationException>(() => FraudRulesOptions.Parse(json));
    }

    [Fact]
    public void MissingFileFailsFast()
    {
        Assert.Throws<FileNotFoundException>(() =>
            FraudRulesOptions.Load(Path.Combine(Path.GetTempPath(), "no-such-fraud-rules.json")));
    }

    [Fact]
    public void ServiceRegistrationLoadsTheConfiguredFileAndScoringUsesItsWeights()
    {
        var path = TestRules.WriteEdited(rules => TestRules.Rule(rules, "FD003")["weight"] = 0.5m);
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["FraudRules:Path"] = path })
            .Build();
        var services = new ServiceCollection();
        services.AddFraudRules(configuration);
        using var provider = services.BuildServiceProvider();

        var scoring = provider.GetRequiredService<FraudScoringService>();

        Assert.Same(scoring.Rules, provider.GetRequiredService<FraudRulesOptions>());
        Assert.Equal(0.5m, scoring.Rules.Get("FD003").Weight);
    }

    [Fact]
    public void ServiceRegistrationDefaultsToTheCopiedConfigFile()
    {
        var services = new ServiceCollection();
        services.AddFraudRules(new ConfigurationBuilder().Build());
        using var provider = services.BuildServiceProvider();

        Assert.Equal(8, provider.GetRequiredService<FraudRulesOptions>().FraudDetectionRules.Count);
    }

    [Fact]
    public void ServiceRegistrationFailsFastWhenTheFileIsInvalid()
    {
        var path = TestRules.WriteEdited(rules => rules.Clear());
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["FraudRules:Path"] = path })
            .Build();

        Assert.Throws<InvalidOperationException>(() => new ServiceCollection().AddFraudRules(configuration));
    }
}
