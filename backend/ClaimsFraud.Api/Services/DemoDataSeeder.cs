using ClaimsFraud.Api.Data;
using ClaimsFraud.Api.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using System.Text;

namespace ClaimsFraud.Api.Services;

public sealed class DemoDataSeeder(
    ClaimsDbContext database,
    InsurerClock clock,
    DocumentStorageService documentStorage,
    FraudScoringService scoring,
    IPoliceReportVerifier reportVerifier)
{
    public async Task InitializeAsync(CancellationToken cancellationToken)
    {
        await CreateSchemaAsync(cancellationToken);
        if (await database.Policies.AnyAsync(cancellationToken))
        {
            return;
        }

        await SeedAsync(cancellationToken);
    }

    /// <summary>Applies EF migrations on SQL Server; non-relational test providers just create the model.</summary>
    private async Task CreateSchemaAsync(CancellationToken cancellationToken)
    {
        if (database.Database.IsRelational())
        {
            await database.Database.MigrateAsync(cancellationToken);
        }
        else
        {
            await database.Database.EnsureCreatedAsync(cancellationToken);
        }
    }

    public async Task ResetAsync(CancellationToken cancellationToken)
    {
        var storedFiles = await database.ClaimDocuments
            .AsNoTracking()
            .Select(document => document.StoredFileName)
            .ToArrayAsync(cancellationToken);
        await database.Database.EnsureDeletedAsync(cancellationToken);
        documentStorage.DeleteStoredFiles(storedFiles);
        await CreateSchemaAsync(cancellationToken);
        await SeedAsync(cancellationToken);
    }

    private async Task SeedAsync(CancellationToken cancellationToken)
    {
        var today = clock.Today;
        var end = today.AddYears(1);

        var policyholders = new[]
        {
            Holder("Aarav Sharma", "aarav.demo@example.test", "9876543210"),
            Holder("Rohan Mehta", "rohan.demo@example.test", "9876543211"),
            Holder("Tara Nair", "tara.demo@example.test", "9876543212"),
            Holder("Mira Iyer", "mira.demo@example.test", "9876543213"),
            Holder("Kavya Rao", "kavya.demo@example.test", "9876543214"),
            Holder("Dev Patel", "dev.demo@example.test", "9876543215"),
            Holder("Isha Das", "isha.demo@example.test", "9876543216")
        };
        var insuredPeople = policyholders
            .Select(holder => new InsuredPerson { FullName = holder.FullName })
            .ToArray();
        var childInsured = new InsuredPerson { FullName = "Kavya Rao" };

        database.Policyholders.AddRange(policyholders);
        database.InsuredPeople.AddRange(insuredPeople);
        database.InsuredPeople.Add(childInsured);
        // The first (lowest id) active investigator receives every automatic assignment and alert email.
        var investigator = new Investigator
        {
            Username = "anika.verma",
            FullName = "Anika Verma",
            Email = "investigator.demo@example.test",
            IsActive = true
        };
        database.Investigators.AddRange(
            investigator,
            new Investigator
            {
                Username = "rahul.menon",
                FullName = "Rahul Menon",
                Email = "rahul.menon.demo@example.test",
                IsActive = true
            },
            new Investigator
            {
                Username = "sofia.dsouza",
                FullName = "Sofia D'Souza",
                Email = "sofia.dsouza.demo@example.test",
                IsActive = true
            });
        await database.SaveChangesAsync(cancellationToken);

        var policies = new Dictionary<string, Policy>(StringComparer.Ordinal)
        {
            ["AU1234567890"] = CreatePolicy("AU1234567890", "Auto", "VIN-AARAV-01", today.AddDays(-10), end, policyholders[0], insuredPeople[0], 800_000m, "Vehicle Theft", "Accident / Collision"),
            ["AU1234567891"] = CreatePolicy("AU1234567891", "Auto", "VIN-ROHAN-01", today.AddDays(-25), end, policyholders[1], insuredPeople[1], 500_000m, "Vehicle Theft", "Accident / Collision"),
            ["AU1234567892"] = CreatePolicy("AU1234567892", "Auto", "VIN-TARA-01", today.AddDays(-180), end, policyholders[2], insuredPeople[2], 650_000m, "Vehicle Theft", "Accident / Collision"),
            ["AU1234567893"] = CreatePolicy("AU1234567893", "Auto", "VIN-MIRA-01", today.AddDays(-90), end, policyholders[3], insuredPeople[3], 700_000m, "Vehicle Theft", "Accident / Collision"),
            ["HL1234567890"] = CreatePolicy("HL1234567890", "Health", "HEALTH-KAVYA-01", today.AddDays(-120), end, policyholders[4], childInsured, 1_000_000m, "Medical / Injury"),
            ["HM1234567890"] = CreatePolicy("HM1234567890", "Home", "HOME-DEV-01", today.AddDays(-320), end, policyholders[5], insuredPeople[5], 2_000_000m, "Property Damage", "Theft", "Natural Disaster"),
            ["AU1234567894"] = CreatePolicy("AU1234567894", "Auto", "VIN-DEV-01", today.AddDays(-210), end, policyholders[5], insuredPeople[5], 900_000m, "Vehicle Theft", "Accident / Collision"),
            ["AU1234567895"] = CreatePolicy("AU1234567895", "Auto", "VIN-ISHA-01", today.AddDays(-160), end, policyholders[6], insuredPeople[6], 600_000m, "Vehicle Theft", "Accident / Collision"),
            ["HM1234567891"] = CreatePolicy("HM1234567891", "Home", "HOME-MIRA-01", today.AddDays(-200), end, policyholders[3], insuredPeople[3], 1_500_000m, "Property Damage", "Theft", "Natural Disaster"),
            ["HM1234567892"] = CreatePolicy("HM1234567892", "Home", "HOME-KAVYA-01", today.AddDays(-150), end, policyholders[4], childInsured, 1_200_000m, "Property Damage", "Theft", "Natural Disaster"),
            // Cancelled and expired: submitting against it demonstrates the inactive-policy error.
            ["AU1234567896"] = CreatePolicy("AU1234567896", "Auto", "VIN-ISHA-00", today.AddDays(-400), today.AddDays(-35), policyholders[6], insuredPeople[6], 550_000m, "Vehicle Theft", "Accident / Collision")
        };
        policies["AU1234567896"].IsActive = false;
        database.Policies.AddRange(policies.Values);
        await database.SaveChangesAsync(cancellationToken);

        var now = clock.UtcNow;
        var historyClaims = new[]
        {
            CreateClaim(policies["AU1234567894"], "Accident / Collision", "Accident", today.AddDays(-260), new TimeOnly(11, 20), now.AddDays(-260), 22_000m, ClaimStates.Resolved, "Approved"),
            CreateClaim(policies["HM1234567890"], "Property Damage", "Property Damage", today.AddDays(-170), new TimeOnly(14, 5), now.AddDays(-170), 45_000m, ClaimStates.Resolved, "Approved"),
            CreateClaim(policies["AU1234567894"], "Vehicle Theft", "Theft", today.AddDays(-115), new TimeOnly(18, 30), now.AddDays(-115), 80_000m, ClaimStates.Resolved, "Rejected")
        };
        foreach (var claim in historyClaims)
        {
            claim.ResolvedAt = claim.SubmittedAt.AddDays(10);
        }

        // Every flag and score below comes from the real FraudScoringService run on the seeded data,
        // so the seed cannot drift from what the live engine would produce for the same claim.
        var seeded = new List<Claim>(historyClaims);

        var theftClaim = Assess(CreateClaim(
            policies["AU1234567890"],
            "Vehicle Theft",
            "Theft",
            today.AddDays(-2),
            new TimeOnly(16, 10),
            now.AddHours(-2),
            180_000m,
            ClaimStates.Submitted), seeded);

        var lateClaim = Assess(CreateClaim(
            policies["HM1234567891"],
            "Property Damage",
            "Property Damage",
            today.AddDays(-70),
            new TimeOnly(12, 0),
            now.AddHours(-1),
            120_000m,
            ClaimStates.Submitted), seeded);

        var invalidReportClaim = CreateClaim(
            policies["AU1234567892"],
            "Accident / Collision",
            "Accident",
            today.AddDays(-1),
            new TimeOnly(20, 15),
            now.AddMinutes(-45),
            95_000m,
            ClaimStates.QueuedForInvestigation);
        invalidReportClaim.ThirdPartyInvolved = true;
        invalidReportClaim.ThirdPartyName = "Demo Third Party";
        invalidReportClaim.ThirdPartyContact = "9876500000";
        invalidReportClaim.PoliceReportFiled = true;
        invalidReportClaim.PoliceReportNumber = "BAD00001";
        invalidReportClaim.PoliceStationName = "Unknown Station";
        Assess(invalidReportClaim, seeded);

        // An accident (not a theft) on a 25-day-old policy, so FD007 alone fires and FD002 does not.
        var highAmountClaim = Assess(CreateClaim(
            policies["AU1234567891"],
            "Accident / Collision",
            "Accident",
            today.AddDays(-3),
            new TimeOnly(10, 30),
            now.AddMinutes(-35),
            475_000m,
            ClaimStates.QueuedForInvestigation), seeded);

        var oddHourClaim = Assess(CreateClaim(
            policies["AU1234567895"],
            "Accident / Collision",
            "Accident",
            today.AddDays(-4),
            new TimeOnly(2, 15),
            now.AddMinutes(-20),
            75_000m,
            ClaimStates.Submitted), seeded);

        var frequentAndOddClaim = Assess(CreateClaim(
            policies["HM1234567890"],
            "Natural Disaster",
            "Natural Disaster",
            today.AddDays(-1),
            new TimeOnly(1, 45),
            now.AddMinutes(-15),
            70_000m,
            ClaimStates.QueuedForInvestigation), seeded);

        var mismatchClaim = CreateClaim(
            policies["HL1234567890"],
            "Medical / Injury",
            "Medical",
            today.AddDays(-5),
            new TimeOnly(13, 30),
            now.AddMinutes(-10),
            35_000m,
            ClaimStates.Submitted);
        mismatchClaim.ClaimantIsPolicyholder = false;
        mismatchClaim.ClaimantName = "Unknown Representative";
        mismatchClaim.ClaimantRelationship = "Other";
        mismatchClaim.ClaimantEmail = "unknown.demo@example.test";
        mismatchClaim.ClaimantPhone = "9876500011";
        Assess(mismatchClaim, seeded);

        // The later attempt for the same accident is logged below as a DuplicateAttempt.
        var duplicateClaim = Assess(CreateClaim(
            policies["AU1234567893"],
            "Accident / Collision",
            "Accident",
            today.AddDays(-8),
            new TimeOnly(18, 30),
            now.AddDays(-8),
            90_000m,
            ClaimStates.QueuedForInvestigation), seeded, duplicateMatch: true);

        var authorizedParentClaim = CreateClaim(
            policies["HM1234567892"],
            "Property Damage",
            "Property Damage",
            today.AddDays(-3),
            new TimeOnly(15, 20),
            now.AddMinutes(-5),
            55_000m,
            ClaimStates.Submitted);
        authorizedParentClaim.ClaimantIsPolicyholder = false;
        authorizedParentClaim.ClaimantName = "Anita Rao";
        authorizedParentClaim.ClaimantRelationship = "Parent";
        authorizedParentClaim.ClaimantEmail = "anita.demo@example.test";
        authorizedParentClaim.ClaimantPhone = "9876543217";
        Assess(authorizedParentClaim, seeded, authorizationDocumentPresent: true);

        var allClaims = seeded.ToArray();
        foreach (var claim in allClaims)
        {
            claim.AssignedInvestigatorId ??= claim.FraudScore > FraudAssessment.HighRiskThreshold ? investigator.Id : null;
        }

        foreach (var claim in allClaims)
        {
            SeedHistory(claim, investigator);
        }

        database.Claims.AddRange(allClaims);
        await database.SaveChangesAsync(cancellationToken);

        // Same reference format as live claims (see ClaimSubmissionService); the id exists only after the first save.
        foreach (var claim in allClaims)
        {
            claim.Reference = $"CLM-{clock.DateOf(claim.SubmittedAt):yyyy}-{claim.Id:D6}";
        }

        await database.SaveChangesAsync(cancellationToken);

        var authorizationBytes = CreateDemoAuthorizationPdf();
        await using var authorizationStream = new MemoryStream(authorizationBytes);
        var authorizationFile = new FormFile(
            authorizationStream,
            0,
            authorizationBytes.Length,
            "AuthorizationDocument",
            "parent-authorization-demo.pdf")
        {
            Headers = new HeaderDictionary { ["Content-Type"] = "application/pdf" }
        };
        authorizedParentClaim.Documents.Add(await documentStorage.SaveAsync(
            authorizedParentClaim.Id,
            DocumentPurposes.Authorization,
            authorizationFile,
            cancellationToken));

        database.DuplicateAttempts.Add(new DuplicateAttempt
        {
            ExistingClaimId = duplicateClaim.Id,
            AttemptedClaimType = duplicateClaim.ClaimType,
            SubmittedAt = duplicateClaim.SubmittedAt.AddDays(7),
            Reason = "A second claim for the same accident was submitted seven days later.",
            MatchedFd001 = true
        });
        await database.SaveChangesAsync(cancellationToken);
    }

    private static void SeedHistory(Claim claim, Investigator investigator)
    {
        var resolved = claim.Status == ClaimStates.Resolved;
        ClaimHistory.Record(
            claim,
            fromStatus: null,
            resolved ? ClaimStates.Submitted : claim.Status,
            HistoryActions.Submitted,
            HistoryActors.Claimant,
            $"Seeded demo claim; fraud score {claim.FraudScore}.",
            claim.SubmittedAt);

        if (claim.AssignedInvestigatorId is not null)
        {
            ClaimHistory.Record(
                claim,
                fromStatus: null,
                claim.Status,
                HistoryActions.Assigned,
                HistoryActors.System,
                $"Assigned to {investigator.FullName}.",
                claim.SubmittedAt.AddSeconds(1));
        }

        if (resolved)
        {
            ClaimHistory.Record(
                claim,
                ClaimStates.Submitted,
                ClaimStates.Resolved,
                HistoryActions.Resolved,
                HistoryActors.Investigator,
                claim.ResolutionOutcome,
                claim.ResolvedAt ?? claim.SubmittedAt);
        }
    }

    private static byte[] CreateDemoAuthorizationPdf()
    {
        var streamText = "BT /F1 12 Tf 24 100 Td (Synthetic parent authorization - demo only.) Tj ET\n";
        var objects = new[]
        {
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
            $"<< /Length {Encoding.ASCII.GetByteCount(streamText)} >>\nstream\n{streamText}endstream",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
        };
        var document = new StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        foreach (var (body, index) in objects.Select((body, index) => (body, index)))
        {
            offsets.Add(Encoding.ASCII.GetByteCount(document.ToString()));
            document.Append($"{index + 1} 0 obj\n{body}\nendobj\n");
        }

        var crossReferenceOffset = Encoding.ASCII.GetByteCount(document.ToString());
        document.Append($"xref\n0 {objects.Length + 1}\n0000000000 65535 f \n");
        foreach (var offset in offsets)
        {
            document.Append($"{offset:D10} 00000 n \n");
        }

        document.Append($"trailer\n<< /Size {objects.Length + 1} /Root 1 0 R >>\nstartxref\n{crossReferenceOffset}\n%%EOF");
        return Encoding.ASCII.GetBytes(document.ToString());
    }

    private static Policyholder Holder(string name, string email, string phone) =>
        new() { FullName = name, Email = email, Phone = phone };

    private static Policy CreatePolicy(
        string number,
        string type,
        string asset,
        DateOnly start,
        DateOnly end,
        Policyholder holder,
        InsuredPerson insured,
        decimal sumInsured,
        params string[] claimTypes)
    {
        var policy = new Policy
        {
            PolicyNumber = number,
            PolicyType = type,
            CoveredAssetIdentifier = asset,
            StartDate = start,
            EndDate = end,
            SumInsured = sumInsured,
            IsActive = true,
            Policyholder = holder,
            InsuredPerson = insured
        };

        foreach (var claimType in claimTypes)
        {
            policy.AllowedClaimTypes.Add(new PolicyClaimType { Policy = policy, Name = claimType });
        }

        return policy;
    }

    private static Claim CreateClaim(
        Policy policy,
        string claimType,
        string nature,
        DateOnly incidentDate,
        TimeOnly? incidentTime,
        DateTimeOffset submittedAt,
        decimal amount,
        string status,
        string? outcome = null)
    {
        var claim = new Claim
        {
            Reference = $"SEED-{Guid.NewGuid():N}",
            Policy = policy,
            ClaimType = claimType,
            NatureOfClaim = nature,
            IncidentDate = incidentDate,
            IncidentTime = incidentTime,
            IncidentLocation = "Pune",
            IncidentDescription = "Synthetic demonstration claim with details for investigator review.",
            ClaimantIsPolicyholder = true,
            ClaimantName = policy.Policyholder.FullName,
            ClaimantRelationship = "Self",
            ClaimantEmail = policy.Policyholder.Email,
            ClaimantPhone = policy.Policyholder.Phone,
            RequestedAmount = amount,
            AccuracyConfirmed = true,
            DataSharingConsent = true,
            DigitalSignature = "OTP verified (synthetic seed)",
            Status = status,
            ResolutionOutcome = outcome,
            SubmittedAt = submittedAt,
            AnalysisCompletedAt = submittedAt,
            FraudScore = 0
        };

        if (outcome is not null)
        {
            claim.ResolvedAt = submittedAt.AddDays(1);
        }

        return claim;
    }

    /// <summary>
    /// Runs the real fraud engine on the seeded claim and stores its flags and score, mirroring the inputs
    /// ClaimSubmissionService builds for a live submission.
    /// </summary>
    private Claim Assess(
        Claim claim,
        List<Claim> seededSoFar,
        bool duplicateMatch = false,
        bool authorizationDocumentPresent = false)
    {
        var policy = claim.Policy;
        var submittedDate = clock.DateOf(claim.SubmittedAt);
        var windowStart = claim.SubmittedAt.AddMonths(-scoring.Thresholds.FrequentClaimsWindowMonths);
        var holderClaimCount = seededSoFar.Count(other =>
            other.Policy.Policyholder == policy.Policyholder && other.SubmittedAt >= windowStart) + 1;
        var assessment = scoring.Assess(new FraudAssessmentInput(
            DuplicateMatch: duplicateMatch,
            PolicyAgeDaysAtSubmission: clock.DaysBetween(policy.StartDate, submittedDate),
            IsVehicleTheft: scoring.IsTheftClaimType(claim.ClaimType),
            IncidentTime: claim.IncidentTime,
            ClaimsInLast12MonthsIncludingCurrent: holderClaimCount,
            DaysSinceIncident: clock.DaysBetween(claim.IncidentDate, submittedDate),
            LateJustificationAccepted: false,
            PoliceReportFiled: claim.PoliceReportFiled,
            PoliceReportVerified: claim.PoliceReportFiled
                && reportVerifier.IsVerified(claim.PoliceReportNumber!, claim.PoliceStationName!),
            RequestedAmount: claim.RequestedAmount,
            SumInsured: policy.SumInsured,
            ClaimantMismatch: !claim.ClaimantIsPolicyholder,
            AuthorizationDocumentPresent: authorizationDocumentPresent));

        foreach (var match in assessment.Matches)
        {
            claim.FraudFlags.Add(new FraudFlag
            {
                RuleId = match.RuleId,
                Weight = match.Weight,
                Severity = match.Severity,
                Action = match.Action,
                Reason = match.Reason
            });
        }

        claim.FraudScore = assessment.Score;
        seededSoFar.Add(claim);
        return claim;
    }
}
