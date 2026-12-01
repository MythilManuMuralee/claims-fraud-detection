namespace ClaimsFraud.Api.Models;

public static class ClaimStates
{
    public const string Submitted = "Submitted";
    public const string QueuedForInvestigation = "QueuedForInvestigation";
    public const string UnderInvestigation = "UnderInvestigation";
    public const string AwaitingInformation = "AwaitingInformation";
    public const string Resolved = "Resolved";

    /// <summary>Reader-friendly status name, for example "Under investigation".</summary>
    public static string Display(string status) => status switch
    {
        QueuedForInvestigation => "Queued for investigation",
        UnderInvestigation => "Under investigation",
        AwaitingInformation => "Awaiting information",
        _ => status
    };

    public static bool IsActive(string status) =>
        status is Submitted or QueuedForInvestigation or UnderInvestigation or AwaitingInformation;
}

public static class ClaimOutcomes
{
    public const string Approved = "Approved";
    public const string Rejected = "Rejected";
    public const string Withdrawn = "Withdrawn";

    public static bool IsValid(string outcome) =>
        outcome is Approved or Rejected or Withdrawn;
}

public static class DocumentPurposes
{
    public const string PoliceReport = "PoliceReport";
    public const string DriverLicense = "DriverLicense";
    public const string VehicleRegistration = "VehicleRegistration";
    public const string MedicalEvidence = "MedicalEvidence";
    public const string Authorization = "Authorization";
    public const string Other = "Other";
}
