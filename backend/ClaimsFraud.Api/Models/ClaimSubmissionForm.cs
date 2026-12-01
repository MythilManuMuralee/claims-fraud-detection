using Microsoft.AspNetCore.Http;

namespace ClaimsFraud.Api.Models;

public sealed class ClaimSubmissionForm
{
    public string? PolicyNumber { get; set; }
    public string? PolicyType { get; set; }
    public string? ClaimType { get; set; }
    public string? NatureOfClaim { get; set; }
    public string? IncidentDate { get; set; }
    public string? IncidentTime { get; set; }
    public string? IncidentLocation { get; set; }
    public string? IncidentDescription { get; set; }
    public string? GpsLatitude { get; set; }
    public string? GpsLongitude { get; set; }
    public bool ThirdPartyInvolved { get; set; }
    public string? ThirdPartyName { get; set; }
    public string? ThirdPartyContact { get; set; }
    public bool PoliceReportFiled { get; set; }
    public string? PoliceReportNumber { get; set; }
    public string? PoliceStationName { get; set; }
    public bool InjuryOrDeathInvolved { get; set; }
    public string? InjuredPersonName { get; set; }
    public string? InjuryType { get; set; }
    public string? InjuredPersonAge { get; set; }
    public string? DriverLicenseNumber { get; set; }
    public string? VehicleRegistration { get; set; }
    public bool ClaimantIsPolicyholder { get; set; }
    public string? ClaimantName { get; set; }
    public string? ClaimantRelationship { get; set; }
    public string? ClaimantEmail { get; set; }
    public string? ClaimantPhone { get; set; }
    public string? RequestedAmount { get; set; }
    public string? LateFilingReason { get; set; }
    public bool AccuracyConfirmed { get; set; }
    public bool DataSharingConsent { get; set; }
    public string? OtpCode { get; set; }
    public IFormFile? PoliceReportDocument { get; set; }
    public IFormFile? DriverLicenseDocument { get; set; }
    public IFormFile? VehicleRegistrationDocument { get; set; }
    public IFormFile? MedicalEvidenceDocument { get; set; }
    public IFormFile? AuthorizationDocument { get; set; }
    public List<IFormFile> OtherDocuments { get; set; } = [];
}

public sealed record SendOtpRequest(string Email);

public sealed record ClaimStatusRequest(string Status);

public sealed record ResolveClaimRequest(string Outcome, string Notes);

public sealed record AssignInvestigatorRequest(int InvestigatorId);

public sealed record JustificationReviewRequest(bool Accepted, string Notes);

public sealed record ClaimSubmissionResponse(
    int Id,
    string Reference,
    bool ReceiptEmailSent,
    string ReceiptEmailStatus);

public sealed record FraudFlagDto(
    string RuleId,
    string RuleName,
    decimal Weight,
    string? Severity,
    string? Action,
    string Reason,
    bool IsCleared);

public sealed record ClaimSummaryDto(
    int Id,
    string Reference,
    string PolicyNumber,
    string PolicyType,
    string ClaimType,
    string NatureOfClaim,
    string ClaimantName,
    string IncidentLocation,
    DateOnly IncidentDate,
    TimeOnly? IncidentTime,
    DateTimeOffset SubmittedAt,
    int FraudScore,
    string Status,
    string? ResolutionOutcome,
    string? InvestigatorName,
    string AlertStatus,
    IReadOnlyList<FraudFlagDto> Flags);

public sealed record ClaimDetailDto(
    ClaimSummaryDto Summary,
    string IncidentDescription,
    decimal RequestedAmount,
    decimal SumInsured,
    string PolicyholderName,
    string InsuredPersonName,
    string ClaimantEmail,
    string ClaimantPhone,
    string ClaimantRelationship,
    string? LateFilingReason,
    bool LateJustificationAccepted,
    string? ResolutionNotes,
    IReadOnlyList<ClaimDocumentDto> Documents,
    IReadOnlyList<DuplicateAttemptDto> DuplicateAttempts,
    IReadOnlyList<ClaimHistoryDto> History,
    DateTimeOffset? LateJustificationReviewedAt,
    string? LateJustificationReviewNotes);

public sealed record ClaimHistoryDto(
    int Id,
    string? FromStatus,
    string ToStatus,
    string Action,
    string Actor,
    string? Notes,
    DateTimeOffset OccurredAt);

public sealed record ClaimDocumentDto(
    int Id,
    string Purpose,
    string OriginalFileName,
    string ContentType,
    long SizeBytes,
    DateTimeOffset UploadedAt);

public sealed record DuplicateAttemptDto(
    int Id,
    string AttemptedClaimType,
    DateTimeOffset SubmittedAt,
    string Reason,
    bool MatchedFd001);

public sealed record PolicyDto(
    string PolicyNumber,
    string PolicyType,
    string PolicyholderName,
    string InsuredPersonName,
    string CoveredAssetIdentifier,
    DateOnly StartDate,
    DateOnly EndDate,
    decimal SumInsured,
    IReadOnlyList<string> AllowedClaimTypes,
    bool IsActive);

public sealed record InvestigatorDto(int Id, string Username, string FullName, string Email);

public sealed record DashboardSummaryDto(
    int TotalClaims,
    int HighRiskClaims,
    int OpenInvestigations,
    decimal AverageScore,
    IReadOnlyList<ClaimSummaryDto> RecentClaims);

public sealed record ApiError(string Message);
