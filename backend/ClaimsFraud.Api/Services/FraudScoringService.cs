using System.Text.RegularExpressions;

namespace ClaimsFraud.Api.Services;

public sealed record FraudAssessmentInput(
    bool DuplicateMatch,
    int PolicyAgeDaysAtSubmission,
    bool IsVehicleTheft,
    TimeOnly? IncidentTime,
    int ClaimsInLast12MonthsIncludingCurrent,
    int DaysSinceIncident,
    bool LateJustificationAccepted,
    bool PoliceReportFiled,
    bool PoliceReportVerified,
    decimal RequestedAmount,
    decimal SumInsured,
    bool ClaimantMismatch,
    bool AuthorizationDocumentPresent);

public sealed record FraudRuleMatch(
    string RuleId,
    string RuleName,
    decimal Weight,
    string Severity,
    string Action,
    string Reason);

public sealed record FraudAssessment(int Score, IReadOnlyList<FraudRuleMatch> Matches)
{
    /// <summary>An alert is raised only for scores strictly above this value.</summary>
    public const int HighRiskThreshold = 75;

    public bool IsHighRisk => Score > HighRiskThreshold;
}

public sealed class FraudScoringService(FraudRulesOptions rules)
{
    public FraudRulesOptions Rules { get; } = rules;

    public FraudThresholds Thresholds => Rules.Thresholds;

    public int CalculateScore(IEnumerable<decimal> weights) =>
        (int)Math.Min(
            100m,
            decimal.Round(weights.Sum() * 100m, 0, MidpointRounding.AwayFromZero));

    /// <summary>True when the claim type is the one FD002 names (for example "Vehicle Theft" for vehicle_theft).</summary>
    public bool IsTheftClaimType(string claimType) =>
        Normalize(claimType) == Normalize(Thresholds.TheftClaimTypeToken);

    public FraudRuleMatch DuplicateMatch() =>
        Match("FD001", $"Another claim on this policy with the same claim type has an incident date within {Thresholds.DuplicateWindowDays} days of this one.");

    public FraudAssessment Assess(FraudAssessmentInput input)
    {
        var t = Thresholds;
        var matches = new List<FraudRuleMatch>();

        if (input.DuplicateMatch)
        {
            matches.Add(DuplicateMatch());
        }

        if (input.IsVehicleTheft && input.PolicyAgeDaysAtSubmission >= 0 && input.PolicyAgeDaysAtSubmission <= t.RecentPolicyDays)
        {
            matches.Add(Match(
                "FD002",
                $"The vehicle-theft claim was filed when the policy was {input.PolicyAgeDaysAtSubmission} days old."));
        }

        if (input.IncidentTime is { } incidentTime && incidentTime >= t.OddHoursStart && incidentTime < t.OddHoursEnd)
        {
            matches.Add(Match(
                "FD003",
                $"The incident occurred at {incidentTime:HH\\:mm} local time, within the {t.OddHoursStart:HH\\:mm} to {t.OddHoursEnd:HH\\:mm} window."));
        }

        if (input.ClaimsInLast12MonthsIncludingCurrent > t.FrequentClaimsOver)
        {
            matches.Add(Match(
                "FD004",
                $"The policyholder has {input.ClaimsInLast12MonthsIncludingCurrent} claims in the last {t.FrequentClaimsWindowMonths} months."));
        }

        if (input.DaysSinceIncident > t.DelayedFilingDays && !input.LateJustificationAccepted)
        {
            matches.Add(Match(
                "FD005",
                $"The claim was filed {input.DaysSinceIncident} days after the incident without an accepted justification."));
        }

        if (input.PoliceReportFiled && !input.PoliceReportVerified)
        {
            matches.Add(Match("FD006", "The supplied police report number and station could not be verified."));
        }

        // A ratio above 1 (a request larger than the sum insured) is a stronger signal, not an invalid input.
        if (input.SumInsured > 0
            && input.RequestedAmount / input.SumInsured > t.AmountRatioOver
            && input.PolicyAgeDaysAtSubmission >= 0
            && input.PolicyAgeDaysAtSubmission < t.NewPolicyUnderDays)
        {
            matches.Add(Match(
                "FD007",
                $"The requested amount is {input.RequestedAmount / input.SumInsured:P0} of the sum insured and the policy is under {t.NewPolicyUnderDays} days old."));
        }

        if (input.ClaimantMismatch && !input.AuthorizationDocumentPresent)
        {
            matches.Add(Match("FD008", "Claimant details differ from the policyholder and no authorization document was provided."));
        }

        var score = CalculateScore(matches.Select(match => match.Weight));
        return new FraudAssessment(score, matches);
    }

    private FraudRuleMatch Match(string ruleId, string reason)
    {
        var rule = Rules.Get(ruleId);
        return new FraudRuleMatch(rule.RuleId, rule.RuleName, rule.Weight, rule.Severity, rule.Action, reason);
    }

    private static string Normalize(string value) => Regex.Replace(value.Trim().ToLowerInvariant(), "[^a-z0-9]+", "_");
}
