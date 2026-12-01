using System.Text.Json;
using ClaimsFraud.Api.Data;
using ClaimsFraud.Api.Models;
using ClaimsFraud.Contracts;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;

namespace ClaimsFraud.Api.Services;

public sealed record ClaimSubmissionOutcome(
    int StatusCode,
    ClaimSubmissionResponse? Response = null,
    IReadOnlyDictionary<string, string[]>? ValidationErrors = null,
    string? Error = null);

public sealed class ClaimSubmissionService(
    ClaimsDbContext database,
    ClaimFormValidator validator,
    DocumentStorageService documentStorage,
    FraudScoringService scoring,
    IPoliceReportVerifier reportVerifier,
    OtpService otpService,
    IEmailSender emailSender,
    InsurerClock clock,
    ILogger<ClaimSubmissionService> logger)
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public async Task<ClaimSubmissionOutcome> SubmitAsync(
        ClaimSubmissionForm form,
        CancellationToken cancellationToken)
    {
        var policyNumber = form.PolicyNumber?.Trim() ?? string.Empty;
        var policy = await database.Policies
            .Include(item => item.Policyholder)
            .Include(item => item.InsuredPerson)
            .Include(item => item.AllowedClaimTypes)
            .FirstOrDefaultAsync(item => item.PolicyNumber == policyNumber, cancellationToken);

        if (policy is null)
        {
            return new ClaimSubmissionOutcome(
                StatusCodes.Status400BadRequest,
                ValidationErrors: new Dictionary<string, string[]>
                {
                    [nameof(form.PolicyNumber)] = [ValidationMessages.PolicyNumber]
                });
        }

        var errors = validator.Validate(form, policy, clock.Today, out var validated);
        var documentErrors = ValidateDocuments(form, policy);
        errors = MergeErrors(errors, documentErrors);

        if (errors.Count > 0)
        {
            return new ClaimSubmissionOutcome(StatusCodes.Status400BadRequest, ValidationErrors: errors);
        }

        // Verify without consuming: the code is only burned once the claim has committed, so a
        // 409 duplicate or a transient failure does not force the claimant to request a new code.
        var otpResult = otpService.Verify(form.ClaimantEmail ?? string.Empty, form.OtpCode ?? string.Empty);
        if (otpResult != OtpVerification.Valid)
        {
            return new ClaimSubmissionOutcome(
                StatusCodes.Status400BadRequest,
                ValidationErrors: new Dictionary<string, string[]>
                {
                    [nameof(form.OtpCode)] = [otpResult == OtpVerification.TooManyAttempts
                        ? ValidationMessages.OtpTooManyAttempts
                        : ValidationMessages.OtpInvalid]
                });
        }

        var submittedAt = clock.UtcNow;
        var claimType = form.ClaimType!.Trim();
        var natureOfClaim = form.NatureOfClaim!.Trim();
        var activeInvestigator = await database.Investigators
            .Where(item => item.IsActive)
            .OrderBy(item => item.Id)
            .FirstOrDefaultAsync(cancellationToken);

        if (activeInvestigator is null)
        {
            return new ClaimSubmissionOutcome(
                StatusCodes.Status503ServiceUnavailable,
                Error: "No active investigator is configured; the claim was not submitted.");
        }

        await using var transaction = await database.Database.BeginTransactionAsync(
            System.Data.IsolationLevel.Serializable,
            cancellationToken);

        var candidateClaims = await database.Claims
            .Include(item => item.Policy)
            .Include(item => item.FraudFlags)
            .Where(item => item.PolicyId == policy.Id
                && item.IncidentDate == validated!.IncidentDate
                && item.Status != ClaimStates.Resolved)
            .ToListAsync(cancellationToken);

        var activeMatch = candidateClaims.FirstOrDefault(existing =>
            IncidentMatches(existing, policy, validated!, natureOfClaim, form.IncidentLocation!));

        if (activeMatch is not null)
        {
            // Same policy and same incident date (a difference of 0 days) is always inside the FD001
            // window, so only the claim type decides whether the blocked attempt is an FD001 match.
            var fd001Matches = string.Equals(activeMatch.ClaimType, claimType, StringComparison.OrdinalIgnoreCase);
            database.DuplicateAttempts.Add(new DuplicateAttempt
            {
                ExistingClaimId = activeMatch.Id,
                AttemptedClaimType = claimType,
                SubmittedAt = submittedAt,
                Reason = "A matching active claim already exists for this policy and incident.",
                MatchedFd001 = fd001Matches
            });

            if (fd001Matches && !activeMatch.FraudFlags.Any(flag => flag.RuleId == "FD001" && !flag.IsCleared))
            {
                activeMatch.FraudFlags.Add(ToFlag(scoring.DuplicateMatch()));
                var statusBefore = activeMatch.Status;
                RecalculateScore(activeMatch);
                activeMatch.AnalysisCompletedAt = clock.UtcNow;

                // The claim may have no assigned investigator yet;
                // the alert always goes to whoever owns the claim after this point.
                var owner = activeMatch.AssignedInvestigatorId is { } assignedId
                    ? await database.Investigators.FirstOrDefaultAsync(item => item.Id == assignedId, cancellationToken)
                    : null;
                if (owner is null)
                {
                    owner = activeInvestigator;
                    activeMatch.AssignedInvestigatorId = owner.Id;
                    ClaimHistory.Record(
                        activeMatch,
                        fromStatus: null,
                        activeMatch.Status,
                        HistoryActions.Assigned,
                        HistoryActors.System,
                        $"Assigned to {owner.FullName}.",
                        clock.UtcNow);
                }

                // An alert is raised only when the updated score is strictly above the threshold.
                if (activeMatch.FraudScore > FraudAssessment.HighRiskThreshold)
                {
                    QueueHighRiskAlert(activeMatch, activeMatch.Policy, owner);
                }

                ClaimHistory.Record(
                    activeMatch,
                    statusBefore,
                    activeMatch.Status,
                    HistoryActions.DuplicateFlagged,
                    HistoryActors.System,
                    $"A second {claimType} submission for the same incident was rejected; FD001 added, score now {activeMatch.FraudScore}.",
                    clock.UtcNow);
            }

            await database.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);

            return new ClaimSubmissionOutcome(
                StatusCodes.Status409Conflict,
                Error: "A matching active claim already exists. This second submission was not created.");
        }

        // FD001 is evaluated on the new claim: any other claim on this policy (any status) with the
        // same claim type and an incident date within the configured window, either side.
        var window = scoring.Thresholds.DuplicateWindowDays;
        var earliestIncident = validated!.IncidentDate.AddDays(-window);
        var latestIncident = validated.IncidentDate.AddDays(window);
        var nearbyClaimTypes = await database.Claims
            .Where(item => item.PolicyId == policy.Id
                && item.IncidentDate >= earliestIncident
                && item.IncidentDate <= latestIncident)
            .Select(item => item.ClaimType)
            .ToListAsync(cancellationToken);
        var duplicateMatch = nearbyClaimTypes.Any(type => string.Equals(type, claimType, StringComparison.OrdinalIgnoreCase));

        var claimsWindowStart = submittedAt.AddMonths(-scoring.Thresholds.FrequentClaimsWindowMonths);
        var policyholderClaimCount = await database.Claims
            .Where(item => item.Policy.PolicyholderId == policy.PolicyholderId
                && item.SubmittedAt >= claimsWindowStart)
            .CountAsync(cancellationToken) + 1;

        var claimantName = form.ClaimantIsPolicyholder
            ? policy.Policyholder.FullName
            : form.ClaimantName!.Trim();
        var claimantEmail = form.ClaimantEmail!.Trim();
        var claimantPhone = form.ClaimantPhone!.Trim();
        // A claimant who says they are the policyholder is not a mismatch merely because they typed a
        // different contact email or phone; FD008 is for a different person acting without authorization.
        var claimantMismatch = !form.ClaimantIsPolicyholder
            && (Different(claimantName, policy.Policyholder.FullName)
                || Different(NormalizePhone(claimantPhone), NormalizePhone(policy.Policyholder.Phone))
                || Different(claimantEmail, policy.Policyholder.Email));
        var authorizationDocumentPresent = form.AuthorizationDocument is { Length: > 0 };
        var policeReportVerified = form.PoliceReportFiled
            && reportVerifier.IsVerified(form.PoliceReportNumber!, form.PoliceStationName!);
        var assessment = scoring.Assess(new FraudAssessmentInput(
            DuplicateMatch: duplicateMatch,
            PolicyAgeDaysAtSubmission: clock.DaysBetween(policy.StartDate, clock.DateOf(submittedAt)),
            IsVehicleTheft: scoring.IsTheftClaimType(claimType),
            IncidentTime: validated!.IncidentTime,
            ClaimsInLast12MonthsIncludingCurrent: policyholderClaimCount,
            DaysSinceIncident: clock.DaysBetween(validated.IncidentDate, clock.DateOf(submittedAt)),
            LateJustificationAccepted: false,
            PoliceReportFiled: form.PoliceReportFiled,
            PoliceReportVerified: policeReportVerified,
            RequestedAmount: validated.RequestedAmount,
            SumInsured: policy.SumInsured,
            ClaimantMismatch: claimantMismatch,
            AuthorizationDocumentPresent: authorizationDocumentPresent));

        var claim = new Claim
        {
            Reference = $"TEMP-{Guid.NewGuid():N}",
            PolicyId = policy.Id,
            ClaimType = claimType,
            NatureOfClaim = natureOfClaim,
            IncidentDate = validated.IncidentDate,
            IncidentTime = validated.IncidentTime,
            IncidentLocation = form.IncidentLocation!.Trim(),
            IncidentDescription = form.IncidentDescription!.Trim(),
            GpsLatitude = validated.GpsLatitude,
            GpsLongitude = validated.GpsLongitude,
            ThirdPartyInvolved = form.ThirdPartyInvolved,
            ThirdPartyName = NullIfWhiteSpace(form.ThirdPartyName),
            ThirdPartyContact = NullIfWhiteSpace(form.ThirdPartyContact),
            PoliceReportFiled = form.PoliceReportFiled,
            PoliceReportNumber = NullIfWhiteSpace(form.PoliceReportNumber),
            PoliceStationName = NullIfWhiteSpace(form.PoliceStationName),
            InjuryOrDeathInvolved = form.InjuryOrDeathInvolved,
            InjuredPersonName = NullIfWhiteSpace(form.InjuredPersonName),
            InjuryType = NullIfWhiteSpace(form.InjuryType),
            InjuredPersonAge = validated.InjuredPersonAge,
            DriverLicenseNumber = NullIfWhiteSpace(form.DriverLicenseNumber),
            VehicleRegistration = NullIfWhiteSpace(form.VehicleRegistration),
            ClaimantIsPolicyholder = form.ClaimantIsPolicyholder,
            ClaimantName = claimantName,
            ClaimantRelationship = form.ClaimantIsPolicyholder ? "Self" : form.ClaimantRelationship!.Trim(),
            ClaimantEmail = claimantEmail,
            ClaimantPhone = claimantPhone,
            RequestedAmount = validated.RequestedAmount,
            LateFilingReason = NullIfWhiteSpace(form.LateFilingReason),
            LateJustificationAccepted = false,
            AccuracyConfirmed = form.AccuracyConfirmed,
            DataSharingConsent = form.DataSharingConsent,
            DigitalSignature = "OTP verified",
            Status = assessment.IsHighRisk ? ClaimStates.QueuedForInvestigation : ClaimStates.Submitted,
            SubmittedAt = submittedAt,
            AnalysisCompletedAt = submittedAt,
            FraudScore = assessment.Score,
            AssignedInvestigatorId = activeInvestigator.Id,
            FraudFlags = assessment.Matches.Select(ToFlag).ToList()
        };

        ClaimHistory.Record(
            claim,
            fromStatus: null,
            claim.Status,
            HistoryActions.Submitted,
            HistoryActors.Claimant,
            $"Fraud score {claim.FraudScore}; {assessment.Matches.Count} rule(s) fired. Assigned to {activeInvestigator.FullName}.",
            submittedAt);

        var savedFiles = new List<string>();
        var transactionCommitted = false;
        try
        {
            database.Claims.Add(claim);
            await database.SaveChangesAsync(cancellationToken);
            claim.Reference = $"CLM-{clock.DateOf(submittedAt):yyyy}-{claim.Id:D6}";

            foreach (var (purpose, file) in GetDocuments(form))
            {
                var document = await documentStorage.SaveAsync(claim.Id, purpose, file, cancellationToken);
                savedFiles.Add(document.StoredFileName);
                claim.Documents.Add(document);
            }

            if (assessment.IsHighRisk)
            {
                QueueHighRiskAlert(claim, policy, activeInvestigator);
            }

            await database.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            transactionCommitted = true;
        }
        finally
        {
            if (!transactionCommitted && savedFiles.Count > 0)
            {
                documentStorage.DeleteStoredFiles(savedFiles);
            }
        }

        // The claim is committed; only now is the one-time code burned.
        otpService.Invalidate(claimantEmail);

        var receiptEmailSent = true;
        try
        {
            await emailSender.SendAsync(
                claimantEmail,
                $"Claim received: {claim.Reference}",
                $"Thank you for submitting your claim. Your reference is {claim.Reference}. "
                + "We will review your submission and update you after a decision.",
                cancellationToken);
        }
        catch (EmailDeliveryException exception)
        {
            receiptEmailSent = false;
            logger.LogError(exception, "Claim {ClaimReference} was saved, but its receipt email could not be sent.", claim.Reference);
        }

        return new ClaimSubmissionOutcome(
            StatusCodes.Status201Created,
            new ClaimSubmissionResponse(
                claim.Id,
                claim.Reference,
                receiptEmailSent,
                receiptEmailSent ? "Sent" : "Failed"));
    }

    private Dictionary<string, string[]> ValidateDocuments(ClaimSubmissionForm form, Policy policy)
    {
        var errors = new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase);

        void Check(string field, IFormFile? file, bool required)
        {
            var messages = documentStorage.Validate(file, required);
            if (messages.Count > 0)
            {
                errors[field] = messages.ToArray();
            }
        }

        Check(nameof(form.PoliceReportDocument), form.PoliceReportDocument, form.PoliceReportFiled);
        Check(nameof(form.DriverLicenseDocument), form.DriverLicenseDocument, policy.PolicyType == "Auto");
        Check(nameof(form.VehicleRegistrationDocument), form.VehicleRegistrationDocument, policy.PolicyType == "Auto");
        Check(nameof(form.MedicalEvidenceDocument), form.MedicalEvidenceDocument, form.InjuryOrDeathInvolved);
        Check(nameof(form.AuthorizationDocument), form.AuthorizationDocument, false);

        var otherDocuments = form.OtherDocuments ?? [];
        for (var index = 0; index < otherDocuments.Count; index++)
        {
            Check($"OtherDocuments[{index}]", otherDocuments[index], false);
        }

        return errors;
    }

    private static Dictionary<string, string[]> MergeErrors(
        Dictionary<string, string[]> first,
        Dictionary<string, string[]> second) =>
        first.Concat(second)
            .GroupBy(pair => pair.Key, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(
                group => group.Key,
                group => group.SelectMany(pair => pair.Value).ToArray(),
                StringComparer.OrdinalIgnoreCase);

    private static IEnumerable<(string Purpose, IFormFile File)> GetDocuments(ClaimSubmissionForm form)
    {
        if (form.PoliceReportDocument is { Length: > 0 } police)
        {
            yield return (DocumentPurposes.PoliceReport, police);
        }

        if (form.DriverLicenseDocument is { Length: > 0 } license)
        {
            yield return (DocumentPurposes.DriverLicense, license);
        }

        if (form.VehicleRegistrationDocument is { Length: > 0 } registration)
        {
            yield return (DocumentPurposes.VehicleRegistration, registration);
        }

        if (form.MedicalEvidenceDocument is { Length: > 0 } medical)
        {
            yield return (DocumentPurposes.MedicalEvidence, medical);
        }

        if (form.AuthorizationDocument is { Length: > 0 } authorization)
        {
            yield return (DocumentPurposes.Authorization, authorization);
        }

        foreach (var file in (form.OtherDocuments ?? []).Where(file => file.Length > 0))
        {
            yield return (DocumentPurposes.Other, file);
        }
    }

    private void QueueHighRiskAlert(Claim claim, Policy policy, Investigator investigator)
    {
        var activeFlags = claim.FraudFlags.Where(flag => !flag.IsCleared).OrderBy(flag => flag.RuleId).ToArray();
        var alert = new HighRiskAlertEvent(
            Guid.NewGuid(),
            claim.Id,
            claim.Reference,
            claim.FraudScore,
            investigator.FullName,
            investigator.Email,
            policy.PolicyNumber,
            policy.PolicyType,
            claim.ClaimType,
            claim.NatureOfClaim,
            claim.IncidentDate,
            claim.IncidentTime,
            claim.IncidentLocation,
            claim.RequestedAmount,
            claim.ClaimantName,
            claim.SubmittedAt,
            activeFlags
                .Select(flag =>
                {
                    var rule = scoring.Rules.Find(flag.RuleId);
                    return new AlertRule(
                        flag.RuleId,
                        scoring.Rules.NameFor(flag.RuleId),
                        flag.Weight,
                        flag.Reason,
                        flag.Severity ?? rule?.Severity,
                        flag.Action ?? rule?.Action);
                })
                .ToArray(),
            claim.AnalysisCompletedAt);

        database.NotificationOutbox.Add(new NotificationOutboxMessage
        {
            EventId = alert.EventId,
            ClaimId = claim.Id,
            PayloadJson = JsonSerializer.Serialize(alert, JsonOptions),
            CreatedAt = clock.UtcNow,
            NextAttemptAt = clock.UtcNow
        });
    }

    private static bool IncidentMatches(
        Claim existing,
        Policy selectedPolicy,
        ValidatedClaimForm incoming,
        string natureOfClaim,
        string location) =>
        existing.PolicyId == selectedPolicy.Id
        && string.Equals(existing.Policy.CoveredAssetIdentifier, selectedPolicy.CoveredAssetIdentifier, StringComparison.OrdinalIgnoreCase)
        && string.Equals(existing.NatureOfClaim, natureOfClaim, StringComparison.OrdinalIgnoreCase)
        && existing.IncidentDate == incoming.IncidentDate
        && (existing.IncidentTime == incoming.IncidentTime
            || existing.IncidentTime is null
            || incoming.IncidentTime is null)
        && string.Equals(existing.IncidentLocation, location.Trim(), StringComparison.OrdinalIgnoreCase);

    private static FraudFlag ToFlag(FraudRuleMatch match) => new()
    {
        RuleId = match.RuleId,
        Weight = match.Weight,
        Severity = match.Severity,
        Action = match.Action,
        Reason = match.Reason
    };

    private void RecalculateScore(Claim claim)
    {
        claim.FraudScore = scoring.CalculateScore(
            claim.FraudFlags.Where(flag => !flag.IsCleared).Select(flag => flag.Weight));

        if (claim.FraudScore > FraudAssessment.HighRiskThreshold && claim.Status == ClaimStates.Submitted)
        {
            claim.Status = ClaimStates.QueuedForInvestigation;
        }
    }

    private static bool Different(string first, string second) =>
        !string.Equals(first.Trim(), second.Trim(), StringComparison.OrdinalIgnoreCase);

    private static string NormalizePhone(string phone) =>
        new(phone.Where(char.IsDigit).ToArray());

    private static string? NullIfWhiteSpace(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
