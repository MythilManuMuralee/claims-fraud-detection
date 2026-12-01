using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using ClaimsFraud.Api.Data;
using ClaimsFraud.Api.Models;
using ClaimsFraud.Api.Services;
using ClaimsFraud.Contracts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace ClaimsFraud.Tests;

/// <summary>The seeded demo claims must be what the live engine would produce for the same data.</summary>
public sealed class SeedConsistencyTests
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    [Fact]
    public async Task EverySeededClaimMatchesWhatTheLiveEngineProducesForItsData()
    {
        await using var host = await ApiTestHost.CreateAsync();
        await using var scope = host.App.Services.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
        var scoring = scope.ServiceProvider.GetRequiredService<FraudScoringService>();
        var clock = scope.ServiceProvider.GetRequiredService<InsurerClock>();
        var verifier = scope.ServiceProvider.GetRequiredService<IPoliceReportVerifier>();

        var claims = await database.Claims
            .Include(claim => claim.Policy).ThenInclude(policy => policy.Policyholder)
            .Include(claim => claim.FraudFlags)
            .Include(claim => claim.Documents)
            .Include(claim => claim.DuplicateAttempts)
            .ToListAsync();
        Assert.Equal(12, claims.Count);

        foreach (var claim in claims)
        {
            var submittedDate = clock.DateOf(claim.SubmittedAt);
            var windowStart = claim.SubmittedAt.AddMonths(-scoring.Thresholds.FrequentClaimsWindowMonths);
            var holderClaims = claims.Count(other =>
                other.Policy.PolicyholderId == claim.Policy.PolicyholderId
                && other.SubmittedAt >= windowStart
                && other.SubmittedAt <= claim.SubmittedAt);
            var assessment = scoring.Assess(new FraudAssessmentInput(
                DuplicateMatch: claim.DuplicateAttempts.Any(attempt => attempt.MatchedFd001),
                PolicyAgeDaysAtSubmission: clock.DaysBetween(claim.Policy.StartDate, submittedDate),
                IsVehicleTheft: scoring.IsTheftClaimType(claim.ClaimType),
                IncidentTime: claim.IncidentTime,
                ClaimsInLast12MonthsIncludingCurrent: holderClaims,
                DaysSinceIncident: clock.DaysBetween(claim.IncidentDate, submittedDate),
                LateJustificationAccepted: claim.LateJustificationAccepted,
                PoliceReportFiled: claim.PoliceReportFiled,
                PoliceReportVerified: claim.PoliceReportFiled
                    && verifier.IsVerified(claim.PoliceReportNumber!, claim.PoliceStationName!),
                RequestedAmount: claim.RequestedAmount,
                SumInsured: claim.Policy.SumInsured,
                ClaimantMismatch: !claim.ClaimantIsPolicyholder,
                AuthorizationDocumentPresent: claim.Documents.Any(document => document.Purpose == DocumentPurposes.Authorization)));

            Assert.Equal(
                assessment.Matches.Select(match => (match.RuleId, match.Weight, match.Severity, match.Action, match.Reason)).Order(),
                claim.FraudFlags.Select(flag => (flag.RuleId, flag.Weight, flag.Severity!, flag.Action!, flag.Reason)).Order());
            Assert.Equal(assessment.Score, claim.FraudScore);
            if (claim.Status != ClaimStates.Resolved)
            {
                Assert.Equal(
                    assessment.IsHighRisk ? ClaimStates.QueuedForInvestigation : ClaimStates.Submitted,
                    claim.Status);
            }
        }
    }

    [Fact]
    public async Task SeededScoresReferencesAndHistoryAreConsistent()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var claims = (await host.Client.GetFromJsonAsync<ClaimSummaryDto[]>("/api/claims"))!;

        Assert.Equal(
            [100, 95, 90, 88, 70, 70, 65, 40, 0, 0, 0, 0],
            claims.Select(claim => claim.FraudScore).Order(Comparer<int>.Create((a, b) => b.CompareTo(a))).ToArray());
        Assert.All(claims, claim => Assert.Matches(@"^CLM-\d{4}-\d{6}$", claim.Reference));
        Assert.Equal(claims.Length, claims.Select(claim => claim.Reference).Distinct().Count());

        var highAmount = claims.Single(claim => claim.Flags.Any(flag => flag.RuleId == "FD007"));
        Assert.Equal("Accident / Collision", highAmount.ClaimType);
        Assert.Equal(88, highAmount.FraudScore);
        Assert.Single(highAmount.Flags);

        foreach (var summary in claims.Where(claim => claim.InvestigatorName is not null))
        {
            var detail = (await host.Client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{summary.Id}"))!;
            foreach (var assignment in detail.History.Where(entry => entry.Action == HistoryActions.Assigned))
            {
                Assert.Null(assignment.FromStatus);
                Assert.StartsWith("Assigned to ", assignment.Notes);
            }
        }
    }

    [Fact]
    public async Task DuplicateConflictOnAnUnassignedSeededClaimAssignsAndAlertsTheInvestigator()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var before = await FindOddHourClaimAsync(host);
        Assert.Null(before.InvestigatorName);
        Assert.Equal(40, before.FraudScore);

        var response = await PostOddHourDuplicateAsync(host);
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);

        var after = await host.Client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{before.Id}");
        Assert.Equal(100, after!.Summary.FraudScore);
        Assert.Equal(ClaimStates.QueuedForInvestigation, after.Summary.Status);
        Assert.Equal("Anika Verma", after.Summary.InvestigatorName);
        Assert.Contains(after.History, entry => entry.Action == HistoryActions.Assigned && entry.Notes == "Assigned to Anika Verma.");
        Assert.Contains(after.History, entry => entry.Action == HistoryActions.DuplicateFlagged);

        var alert = await ReadSingleAlertAsync(host, before.Id);
        Assert.Equal("Anika Verma", alert.InvestigatorName);
        Assert.Equal("investigator.demo@example.test", alert.InvestigatorEmail);
        Assert.Equal(100, alert.FraudScore);
    }

    [Fact]
    public async Task DuplicateConflictAlertsTheClaimsAssignedInvestigatorNotTheFirstOne()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var claim = await FindOddHourClaimAsync(host);
        var assign = await host.Client.PostAsJsonAsync($"/api/claims/{claim.Id}/assign", new { investigatorId = 2 });
        Assert.Equal(HttpStatusCode.OK, assign.StatusCode);

        Assert.Equal(HttpStatusCode.Conflict, (await PostOddHourDuplicateAsync(host)).StatusCode);

        var alert = await ReadSingleAlertAsync(host, claim.Id);
        Assert.Equal("Rahul Menon", alert.InvestigatorName);
        Assert.Equal("rahul.menon.demo@example.test", alert.InvestigatorEmail);
        var detail = await host.Client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{claim.Id}");
        Assert.Equal("Rahul Menon", detail!.Summary.InvestigatorName);
    }

    [Fact]
    public async Task DuplicateConflictThatKeepsTheScoreAtOrBelowTheThresholdQueuesNoAlert()
    {
        var path = TestRules.WriteEdited(rules => TestRules.Rule(rules, "FD001")["weight"] = 0.2m);
        await using var host = await ApiTestHost.CreateAsync(
            configuration: new Dictionary<string, string?> { ["FraudRules:Path"] = path });
        var claim = await FindOddHourClaimAsync(host);

        Assert.Equal(HttpStatusCode.Conflict, (await PostOddHourDuplicateAsync(host)).StatusCode);

        var detail = await host.Client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{claim.Id}");
        Assert.Equal(60, detail!.Summary.FraudScore);
        Assert.Equal(ClaimStates.Submitted, detail.Summary.Status);
        Assert.Contains(detail.Summary.Flags, flag => flag.RuleId == "FD001");
        await using var scope = host.App.Services.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
        Assert.False(await database.NotificationOutbox.AnyAsync(item => item.ClaimId == claim.Id));
    }

    [Fact]
    public async Task InvalidTransitionMessageUsesReadableStatusNames()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var claim = await FindOddHourClaimAsync(host);

        var response = await host.Client.PostAsJsonAsync($"/api/claims/{claim.Id}/status", new { status = ClaimStates.AwaitingInformation });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("Transition from Submitted to Awaiting information is not allowed.", await response.Content.ReadAsStringAsync());
    }

    private static async Task<ClaimSummaryDto> FindOddHourClaimAsync(ApiTestHost host)
    {
        var claims = (await host.Client.GetFromJsonAsync<ClaimSummaryDto[]>("/api/claims"))!;
        return claims.Single(claim => claim.PolicyNumber == "AU1234567895" && claim.Flags.Any(flag => flag.RuleId == "FD003"));
    }

    /// <summary>Resubmits the seeded odd-hour accident (policy AU1234567895, 4 days ago at 02:15, Pune).</summary>
    private static async Task<HttpResponseMessage> PostOddHourDuplicateAsync(ApiTestHost host)
    {
        var code = await host.RequestOtpAsync("isha.demo@example.test");
        return await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.AutoFields(code),
            new Dictionary<string, string?>
            {
                ["PolicyNumber"] = "AU1234567895",
                ["IncidentDate"] = "2026-11-27",
                ["IncidentTime"] = "02:15",
                ["ClaimantEmail"] = "isha.demo@example.test",
                ["ClaimantPhone"] = "9876543216"
            },
            ApiTestHost.AutoDocuments));
    }

    private static async Task<HighRiskAlertEvent> ReadSingleAlertAsync(ApiTestHost host, int claimId)
    {
        await using var scope = host.App.Services.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
        var message = await database.NotificationOutbox.SingleAsync(item => item.ClaimId == claimId);
        return JsonSerializer.Deserialize<HighRiskAlertEvent>(message.PayloadJson, Json)!;
    }
}

public sealed class NoDashesInUserFacingTextTests
{
    [Fact]
    public async Task SeedAndEngineReasonsContainNoEmOrEnDashes()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var claims = (await host.Client.GetFromJsonAsync<ClaimSummaryDto[]>("/api/claims"))!;

        foreach (var flag in claims.SelectMany(claim => claim.Flags))
        {
            Assert.DoesNotMatch(new Regex("[–—]"), flag.Reason);
        }

        var odd = claims.SelectMany(claim => claim.Flags).First(flag => flag.RuleId == "FD003");
        Assert.Contains("00:00 to 04:00", odd.Reason);
    }
}
