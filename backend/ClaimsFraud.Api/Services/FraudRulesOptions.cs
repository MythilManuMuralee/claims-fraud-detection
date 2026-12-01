using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace ClaimsFraud.Api.Services;

/// <summary>One entry of Config/fraud-rules.json, exactly as the brief defines it.</summary>
public sealed record FraudRuleDefinition(
    string RuleId,
    string RuleName,
    string Description,
    JsonElement Conditions,
    string Severity,
    decimal Weight,
    string Action);

/// <summary>Numeric thresholds the scoring service reads from the rule conditions.</summary>
public sealed record FraudThresholds(
    int DuplicateWindowDays,
    int RecentPolicyDays,
    string TheftClaimTypeToken,
    TimeOnly OddHoursStart,
    TimeOnly OddHoursEnd,
    int FrequentClaimsOver,
    int FrequentClaimsWindowMonths,
    int DelayedFilingDays,
    decimal AmountRatioOver,
    int NewPolicyUnderDays);

/// <summary>
/// The fraud rule configuration (Config/fraud-rules.json), bound and validated at startup.
/// An unusable file stops the application from starting rather than silently scoring with defaults.
/// </summary>
public sealed class FraudRulesOptions
{
    public static readonly IReadOnlyList<string> RequiredRuleIds =
        ["FD001", "FD002", "FD003", "FD004", "FD005", "FD006", "FD007", "FD008"];

    /// <summary>Column limits of FraudFlag.Severity and FraudFlag.Action.</summary>
    public const int MaxSeverityLength = 20;
    public const int MaxActionLength = 60;

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public IReadOnlyList<FraudRuleDefinition> FraudDetectionRules { get; init; } = [];

    public FraudThresholds Thresholds { get; private init; } = null!;

    public static FraudRulesOptions Load(string path) => Parse(File.ReadAllText(path));

    public static FraudRulesOptions Parse(string json)
    {
        FraudRulesOptions? bound;
        try
        {
            bound = JsonSerializer.Deserialize<FraudRulesOptions>(json, JsonOptions);
        }
        catch (JsonException exception)
        {
            throw new InvalidOperationException($"The fraud rules file is not valid JSON: {exception.Message}", exception);
        }

        var rules = bound?.FraudDetectionRules ?? [];
        Validate(rules);
        return new FraudRulesOptions { FraudDetectionRules = rules, Thresholds = ReadThresholds(rules) };
    }

    public FraudRuleDefinition? Find(string ruleId) =>
        FraudDetectionRules.FirstOrDefault(rule => string.Equals(rule.RuleId, ruleId, StringComparison.OrdinalIgnoreCase));

    public FraudRuleDefinition Get(string ruleId) =>
        Find(ruleId) ?? throw new InvalidOperationException($"Fraud rule {ruleId} is not configured.");

    public string NameFor(string ruleId) => Find(ruleId)?.RuleName ?? ruleId;

    private static void Validate(IReadOnlyList<FraudRuleDefinition> rules)
    {
        if (rules.Count == 0 || rules.Any(rule => rule is null))
        {
            throw new InvalidOperationException("The fraud rules file must contain a fraudDetectionRules array of rule objects.");
        }

        foreach (var rule in rules)
        {
            if (string.IsNullOrWhiteSpace(rule.RuleId)
                || string.IsNullOrWhiteSpace(rule.RuleName)
                || string.IsNullOrWhiteSpace(rule.Severity)
                || string.IsNullOrWhiteSpace(rule.Action))
            {
                throw new InvalidOperationException(
                    $"Fraud rule '{rule.RuleId}' needs a ruleId, ruleName, severity and action.");
            }

            if (rule.Severity.Length > MaxSeverityLength || rule.Action.Length > MaxActionLength)
            {
                throw new InvalidOperationException(
                    $"Fraud rule {rule.RuleId} has a severity over {MaxSeverityLength} characters or an action over {MaxActionLength} characters (database column limits).");
            }

            if (rule.Weight is < 0m or > 1m)
            {
                throw new InvalidOperationException($"Fraud rule {rule.RuleId} has weight {rule.Weight}; it must be between 0 and 1.");
            }
        }

        var duplicate = rules.GroupBy(rule => rule.RuleId, StringComparer.OrdinalIgnoreCase).FirstOrDefault(group => group.Count() > 1);
        if (duplicate is not null)
        {
            throw new InvalidOperationException($"Fraud rule {duplicate.Key} is defined more than once.");
        }

        var missing = RequiredRuleIds
            .Where(id => !rules.Any(rule => string.Equals(rule.RuleId, id, StringComparison.OrdinalIgnoreCase)))
            .ToArray();
        if (missing.Length > 0)
        {
            throw new InvalidOperationException($"The fraud rules file is missing: {string.Join(", ", missing)}.");
        }
    }

    private static FraudThresholds ReadThresholds(IReadOnlyList<FraudRuleDefinition> rules)
    {
        JsonElement Conditions(string id) => rules.First(rule => string.Equals(rule.RuleId, id, StringComparison.OrdinalIgnoreCase)).Conditions;

        var fd001 = Conditions("FD001");
        var fd002 = Conditions("FD002");
        var fd003 = Conditions("FD003");
        var fd004 = Conditions("FD004");
        var fd005 = Conditions("FD005");
        var fd007 = Conditions("FD007");

        var (windowProperty, windowMonths) = FindMonthsWindow(fd004);
        var between = Property(fd003, "FD003", "incidentTime", "between");
        if (between.ValueKind != JsonValueKind.Array || between.GetArrayLength() != 2)
        {
            throw new InvalidOperationException("FD003 incidentTime.between must be an array of two HH:mm values.");
        }

        var start = ParseTime(between[0]);
        var end = ParseTime(between[1]);
        if (end <= start)
        {
            throw new InvalidOperationException("FD003 incidentTime.between must end after it starts.");
        }

        return new FraudThresholds(
            DuplicateWindowDays: ReadDays(fd001, "FD001", "dateOfIncident", @"^within_(\d+)_days$"),
            RecentPolicyDays: ReadDays(fd002, "FD002", "policyStartDate", @"^within_(\d+)_days_of_claim$"),
            TheftClaimTypeToken: Property(fd002, "FD002", "claimType").GetString()
                ?? throw new InvalidOperationException("FD002 claimType must be a string."),
            OddHoursStart: start,
            OddHoursEnd: end,
            FrequentClaimsOver: ReadInt(Property(fd004, "FD004", windowProperty, "greater_than"), "FD004"),
            FrequentClaimsWindowMonths: windowMonths,
            DelayedFilingDays: ReadInt(Property(fd005, "FD005", "daysSinceIncident", "greater_than"), "FD005"),
            AmountRatioOver: ReadDecimal(Property(fd007, "FD007", "claimAmountToSumInsuredRatio", "greater_than"), "FD007"),
            NewPolicyUnderDays: ReadInt(Property(fd007, "FD007", "policyAgeInDays", "less_than"), "FD007"));
    }

    private static (string Property, int Months) FindMonthsWindow(JsonElement conditions)
    {
        if (conditions.ValueKind == JsonValueKind.Object)
        {
            foreach (var property in conditions.EnumerateObject())
            {
                var match = Regex.Match(property.Name, @"^claimsInLast(\d+)Months$");
                if (match.Success)
                {
                    return (property.Name, int.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture));
                }
            }
        }

        throw new InvalidOperationException("FD004 needs a claimsInLast<N>Months condition.");
    }

    private static JsonElement Property(JsonElement element, string ruleId, params string[] path)
    {
        var current = element;
        foreach (var name in path)
        {
            if (current.ValueKind != JsonValueKind.Object || !current.TryGetProperty(name, out current))
            {
                throw new InvalidOperationException($"{ruleId} is missing the condition '{string.Join('.', path)}'.");
            }
        }

        return current;
    }

    private static int ReadDays(JsonElement conditions, string ruleId, string name, string pattern)
    {
        var value = Property(conditions, ruleId, name).GetString() ?? string.Empty;
        var match = Regex.Match(value, pattern);
        if (!match.Success)
        {
            throw new InvalidOperationException($"{ruleId} {name} '{value}' does not match the expected form.");
        }

        return int.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture);
    }

    private static int ReadInt(JsonElement value, string ruleId) =>
        value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var number)
            ? number
            : throw new InvalidOperationException($"{ruleId} has a threshold that is not a whole number.");

    private static decimal ReadDecimal(JsonElement value, string ruleId) =>
        value.ValueKind == JsonValueKind.Number && value.TryGetDecimal(out var number)
            ? number
            : throw new InvalidOperationException($"{ruleId} has a threshold that is not a number.");

    private static TimeOnly ParseTime(JsonElement value) =>
        value.ValueKind == JsonValueKind.String
        && TimeOnly.TryParseExact(value.GetString(), "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var time)
            ? time
            : throw new InvalidOperationException("FD003 incidentTime.between values must be HH:mm.");
}
