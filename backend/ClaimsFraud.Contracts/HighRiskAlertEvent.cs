namespace ClaimsFraud.Contracts;

/// <summary>One fraud rule that fired for a claim, as shown to the investigator.</summary>
public sealed record AlertRule(
    string RuleId,
    string RuleName,
    decimal Weight,
    string Reason,
    string? Severity = null,
    string? Action = null);

/// <summary>
/// Published by the claims API (via the outbox and Dapr pub/sub) when a claim scores above the alert
/// threshold. Carries everything the notification worker needs to render the alert email.
/// </summary>
public sealed record HighRiskAlertEvent(
    Guid EventId,
    int ClaimId,
    string ClaimReference,
    int FraudScore,
    string InvestigatorName,
    string InvestigatorEmail,
    string PolicyNumber,
    string PolicyType,
    string ClaimType,
    string NatureOfClaim,
    DateOnly IncidentDate,
    TimeOnly? IncidentTime,
    string IncidentLocation,
    decimal ClaimAmount,
    string ClaimantName,
    DateTimeOffset SubmittedAt,
    IReadOnlyList<AlertRule> Rules,
    DateTimeOffset AnalysisCompletedAt);
