using ClaimsFraud.Api.Models;

namespace ClaimsFraud.Api.Services;

/// <summary>Actors recorded in the claim history. The demo has no sign-in, so these are fixed labels.</summary>
public static class HistoryActors
{
    public const string Claimant = "Claimant";
    public const string System = "Fraud engine";
    public const string Investigator = "Demo investigator";
}

public static class HistoryActions
{
    public const string Submitted = "Claim submitted";
    public const string DuplicateFlagged = "Duplicate submission flagged";
    public const string Assigned = "Investigator assigned";
    public const string StatusChanged = "Status changed";
    public const string Resolved = "Claim resolved";
    public const string JustificationAccepted = "Late-filing justification accepted";
    public const string JustificationNotAccepted = "Late-filing justification not accepted";
}

public static class ClaimHistory
{
    public static ClaimStatusHistory Record(
        Claim claim,
        string? fromStatus,
        string toStatus,
        string action,
        string actor,
        string? notes,
        DateTimeOffset occurredAt)
    {
        var entry = new ClaimStatusHistory
        {
            Claim = claim,
            FromStatus = fromStatus,
            ToStatus = toStatus,
            Action = action,
            Actor = actor,
            Notes = notes is { Length: > 1000 } ? notes[..1000] : notes,
            OccurredAt = occurredAt
        };
        claim.StatusHistory.Add(entry);
        return entry;
    }
}
