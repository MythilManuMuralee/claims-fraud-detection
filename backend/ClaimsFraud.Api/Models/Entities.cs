namespace ClaimsFraud.Api.Models;

public sealed class Policyholder
{
    public int Id { get; set; }
    public required string FullName { get; set; }
    public required string Email { get; set; }
    public required string Phone { get; set; }
    public ICollection<Policy> Policies { get; set; } = [];
}

public sealed class InsuredPerson
{
    public int Id { get; set; }
    public required string FullName { get; set; }
    public ICollection<Policy> Policies { get; set; } = [];
}

public sealed class Policy
{
    public int Id { get; set; }
    public required string PolicyNumber { get; set; }
    public required string PolicyType { get; set; }
    public required string CoveredAssetIdentifier { get; set; }
    public DateOnly StartDate { get; set; }
    public DateOnly EndDate { get; set; }
    public decimal SumInsured { get; set; }
    public bool IsActive { get; set; }
    public int PolicyholderId { get; set; }
    public Policyholder Policyholder { get; set; } = null!;
    public int InsuredPersonId { get; set; }
    public InsuredPerson InsuredPerson { get; set; } = null!;
    public ICollection<PolicyClaimType> AllowedClaimTypes { get; set; } = [];
    public ICollection<Claim> Claims { get; set; } = [];
}

public sealed class PolicyClaimType
{
    public int Id { get; set; }
    public int PolicyId { get; set; }
    public Policy Policy { get; set; } = null!;
    public required string Name { get; set; }
}

public sealed class Investigator
{
    public int Id { get; set; }
    public required string Username { get; set; }
    public required string FullName { get; set; }
    public required string Email { get; set; }
    public bool IsActive { get; set; }
}

/// <summary>
/// Append-only audit trail of every state-changing action on a claim
/// (submission, assignment, status change, justification review, resolution).
/// </summary>
public sealed class ClaimStatusHistory
{
    public int Id { get; set; }
    public int ClaimId { get; set; }
    public Claim Claim { get; set; } = null!;
    public string? FromStatus { get; set; }
    public required string ToStatus { get; set; }
    public required string Action { get; set; }
    public required string Actor { get; set; }
    public string? Notes { get; set; }
    public DateTimeOffset OccurredAt { get; set; }
}

public sealed class Claim
{
    public int Id { get; set; }
    public required string Reference { get; set; }
    public int PolicyId { get; set; }
    public Policy Policy { get; set; } = null!;
    public required string ClaimType { get; set; }
    public required string NatureOfClaim { get; set; }
    public DateOnly IncidentDate { get; set; }
    public TimeOnly? IncidentTime { get; set; }
    public required string IncidentLocation { get; set; }
    public required string IncidentDescription { get; set; }
    public decimal? GpsLatitude { get; set; }
    public decimal? GpsLongitude { get; set; }
    public bool ThirdPartyInvolved { get; set; }
    public string? ThirdPartyName { get; set; }
    public string? ThirdPartyContact { get; set; }
    public bool PoliceReportFiled { get; set; }
    public string? PoliceReportNumber { get; set; }
    public string? PoliceStationName { get; set; }
    public bool InjuryOrDeathInvolved { get; set; }
    public string? InjuredPersonName { get; set; }
    public string? InjuryType { get; set; }
    public int? InjuredPersonAge { get; set; }
    public string? DriverLicenseNumber { get; set; }
    public string? VehicleRegistration { get; set; }
    public bool ClaimantIsPolicyholder { get; set; }
    public required string ClaimantName { get; set; }
    public required string ClaimantRelationship { get; set; }
    public required string ClaimantEmail { get; set; }
    public required string ClaimantPhone { get; set; }
    public decimal RequestedAmount { get; set; }
    public string? LateFilingReason { get; set; }
    public bool LateJustificationAccepted { get; set; }
    public DateTimeOffset? LateJustificationReviewedAt { get; set; }
    public string? LateJustificationReviewNotes { get; set; }
    public bool AccuracyConfirmed { get; set; }
    public bool DataSharingConsent { get; set; }
    public required string DigitalSignature { get; set; }
    public required string Status { get; set; }
    public string? ResolutionOutcome { get; set; }
    public string? ResolutionNotes { get; set; }
    public DateTimeOffset? ResolvedAt { get; set; }
    public DateTimeOffset SubmittedAt { get; set; }
    public DateTimeOffset AnalysisCompletedAt { get; set; }
    public int FraudScore { get; set; }
    public int? AssignedInvestigatorId { get; set; }
    public Investigator? AssignedInvestigator { get; set; }
    public ICollection<FraudFlag> FraudFlags { get; set; } = [];
    public ICollection<ClaimDocument> Documents { get; set; } = [];
    public ICollection<DuplicateAttempt> DuplicateAttempts { get; set; } = [];
    public ICollection<ClaimStatusHistory> StatusHistory { get; set; } = [];
}

public sealed class FraudFlag
{
    public int Id { get; set; }
    public int ClaimId { get; set; }
    public Claim Claim { get; set; } = null!;
    public required string RuleId { get; set; }
    public decimal Weight { get; set; }
    public required string Reason { get; set; }
    /// <summary>Rule severity and action at the time the flag was raised (from fraud-rules.json); null on older rows.</summary>
    public string? Severity { get; set; }
    public string? Action { get; set; }
    public bool IsCleared { get; set; }
    public string? ClearedBy { get; set; }
    public string? ClearReason { get; set; }
    public DateTimeOffset? ClearedAt { get; set; }
}

public sealed class ClaimDocument
{
    public int Id { get; set; }
    public int ClaimId { get; set; }
    public Claim Claim { get; set; } = null!;
    public required string Purpose { get; set; }
    public required string OriginalFileName { get; set; }
    public required string StoredFileName { get; set; }
    public required string ContentType { get; set; }
    public long SizeBytes { get; set; }
    public DateTimeOffset UploadedAt { get; set; }
}

public sealed class DuplicateAttempt
{
    public int Id { get; set; }
    public int ExistingClaimId { get; set; }
    public Claim ExistingClaim { get; set; } = null!;
    public required string AttemptedClaimType { get; set; }
    public DateTimeOffset SubmittedAt { get; set; }
    public required string Reason { get; set; }
    public bool MatchedFd001 { get; set; }
}

public sealed class NotificationOutboxMessage
{
    public int Id { get; set; }
    public Guid EventId { get; set; }
    public int ClaimId { get; set; }
    public required string PayloadJson { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset NextAttemptAt { get; set; }
    public DateTimeOffset? PublishedAt { get; set; }
    public int AttemptCount { get; set; }
    public string? LastError { get; set; }
}
