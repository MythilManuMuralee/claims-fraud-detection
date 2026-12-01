namespace ClaimsFraud.Api.Services;

public interface IPoliceReportVerifier
{
    bool IsVerified(string reportNumber, string stationName);
}

public sealed class DemoPoliceReportVerifier
    : IPoliceReportVerifier
{
    private static readonly HashSet<(string ReportNumber, string StationName)> VerifiedReports =
    [
        ("MH20260001", "CENTRAL POLICE STATION"),
        ("DL20260002", "NORTH POLICE STATION"),
        ("KA20260003", "CITY POLICE STATION")
    ];

    public bool IsVerified(string reportNumber, string stationName) =>
        VerifiedReports.Contains((reportNumber.Trim().ToUpperInvariant(), stationName.Trim().ToUpperInvariant()));
}
