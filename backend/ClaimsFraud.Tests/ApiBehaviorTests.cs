using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ClaimsFraud.Api.Data;
using ClaimsFraud.Api.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace ClaimsFraud.Tests;

public sealed class ApiBehaviorTests
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private static async Task<ClaimSubmissionResponse> ReadCreatedAsync(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.Created, $"Expected 201 but got {(int)response.StatusCode}: {body}");
        return JsonSerializer.Deserialize<ClaimSubmissionResponse>(body, Json)!;
    }

    [Fact]
    public async Task GenuinePolicyholderWithDifferentContactDetailsDoesNotRaiseFd008()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var code = await host.RequestOtpAsync("someone.else@example.test");

        var response = await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.HomeFields(code, "someone.else@example.test", "9123456789")));
        var created = await ReadCreatedAsync(response);

        var detail = await host.Client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{created.Id}");
        Assert.DoesNotContain(detail!.Summary.Flags, flag => flag.RuleId == "FD008");
        Assert.Equal(0, detail.Summary.FraudScore);
    }

    [Fact]
    public async Task DifferentClaimantWithoutAuthorizationStillRaisesFd008()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var code = await host.RequestOtpAsync("friend@example.test");

        var created = await ReadCreatedAsync(await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.HomeFields(code, "friend@example.test", "9123456789"),
            new Dictionary<string, string?>
            {
                ["ClaimantIsPolicyholder"] = "false",
                ["ClaimantName"] = "Anita Rao",
                ["ClaimantRelationship"] = "Parent"
            })));

        var detail = await host.Client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{created.Id}");
        Assert.Contains(detail!.Summary.Flags, flag => flag.RuleId == "FD008");
    }

    [Fact]
    public async Task ValidationFailureDoesNotConsumeTheOtp()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var code = await host.RequestOtpAsync("kavya.demo@example.test");
        var fields = ApiTestHost.HomeFields(code, "kavya.demo@example.test", "9876543214");

        var invalid = await host.PostClaimAsync(ApiTestHost.Form(
            fields,
            new Dictionary<string, string?> { ["IncidentDescription"] = "short" }));
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);

        var created = await host.PostClaimAsync(ApiTestHost.Form(fields));
        await ReadCreatedAsync(created);

        // Once the claim has committed the same code can no longer be used.
        var replay = await host.PostClaimAsync(ApiTestHost.Form(
            fields,
            new Dictionary<string, string?> { ["IncidentDate"] = "2026-11-21" }));
        Assert.Equal(HttpStatusCode.BadRequest, replay.StatusCode);
        Assert.Contains("OtpCode", await replay.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task DuplicateConflictDoesNotConsumeTheOtp()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var code = await host.RequestOtpAsync("aarav.demo@example.test");
        var fields = ApiTestHost.AutoFields(code);
        var overrides = new Dictionary<string, string?>
        {
            ["PolicyNumber"] = "AU1234567890",
            ["ClaimType"] = "Vehicle Theft",
            ["NatureOfClaim"] = "Theft",
            ["IncidentDate"] = "2026-11-29",
            ["IncidentTime"] = "16:10",
            ["ClaimantEmail"] = "aarav.demo@example.test",
            ["ClaimantPhone"] = "9876543210"
        };

        var conflict = await host.PostClaimAsync(ApiTestHost.Form(fields, overrides, ApiTestHost.AutoDocuments));
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);

        overrides["IncidentTime"] = "09:00";
        var created = await host.PostClaimAsync(ApiTestHost.Form(fields, overrides, ApiTestHost.AutoDocuments));
        await ReadCreatedAsync(created);
    }

    [Fact]
    public async Task OversizedAmountIsRejectedBeforeTheDatabaseAndKeepsTheOtp()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var code = await host.RequestOtpAsync("kavya.demo@example.test");
        var fields = ApiTestHost.HomeFields(code, "kavya.demo@example.test", "9876543214");

        var tooLarge = await host.PostClaimAsync(ApiTestHost.Form(
            fields,
            new Dictionary<string, string?> { ["RequestedAmount"] = "99999999999999999999" }));
        Assert.Equal(HttpStatusCode.BadRequest, tooLarge.StatusCode);
        Assert.Contains("RequestedAmount", await tooLarge.Content.ReadAsStringAsync());

        await ReadCreatedAsync(await host.PostClaimAsync(ApiTestHost.Form(fields)));
    }

    [Fact]
    public async Task EmptyBooleanFieldReturnsCleanValidationProblem()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var code = await host.RequestOtpAsync("kavya.demo@example.test");

        var response = await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.HomeFields(code, "kavya.demo@example.test", "9876543214"),
            new Dictionary<string, string?> { ["ThirdPartyInvolved"] = string.Empty }));

        var body = await response.Content.ReadAsStringAsync();
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        Assert.DoesNotContain("at Microsoft", body);
        Assert.DoesNotContain("Exception", body);
        using var document = JsonDocument.Parse(body);
        Assert.True(document.RootElement.TryGetProperty("errors", out _));
    }

    [Fact]
    public async Task OtpSendIsRateLimited()
    {
        await using var host = await ApiTestHost.CreateAsync(
            configuration: new Dictionary<string, string?> { ["RateLimiting:OtpPerMinute"] = "2" });

        Assert.Equal(HttpStatusCode.OK, (await host.Client.PostAsJsonAsync("/api/otp/send", new { email = "a@example.test" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await host.Client.PostAsJsonAsync("/api/otp/send", new { email = "a@example.test" })).StatusCode);

        var limited = await host.Client.PostAsJsonAsync("/api/otp/send", new { email = "a@example.test" });
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.True(limited.Headers.Contains("Retry-After"));
        Assert.Contains("Too many", await limited.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task InactivePolicyIsHiddenByDefaultButListedOnRequestAndRejectedOnSubmit()
    {
        await using var host = await ApiTestHost.CreateAsync();

        var active = await host.Client.GetFromJsonAsync<PolicyDto[]>("/api/policies");
        var all = await host.Client.GetFromJsonAsync<PolicyDto[]>("/api/policies?includeInactive=true");
        Assert.Equal(10, active!.Length);
        Assert.All(active, policy => Assert.True(policy.IsActive));
        Assert.Equal(11, all!.Length);
        var lapsed = Assert.Single(all, policy => !policy.IsActive);
        Assert.Equal("AU1234567896", lapsed.PolicyNumber);

        var code = await host.RequestOtpAsync("rohan.demo@example.test");
        var response = await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.AutoFields(code),
            new Dictionary<string, string?> { ["PolicyNumber"] = "AU1234567896", ["IncidentDate"] = "2026-01-10" },
            ApiTestHost.AutoDocuments));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("PolicyNumber", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task InvestigatorsHaveUsernames()
    {
        await using var host = await ApiTestHost.CreateAsync();

        var investigators = await host.Client.GetFromJsonAsync<InvestigatorDto[]>("/api/investigators");

        Assert.Equal(3, investigators!.Length);
        Assert.All(investigators, investigator => Assert.False(string.IsNullOrWhiteSpace(investigator.Username)));
        Assert.Equal(investigators.Length, investigators.Select(item => item.Username).Distinct().Count());
    }

    [Fact]
    public async Task ClaimLifecycleIsRecordedInStatusHistory()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var code = await host.RequestOtpAsync("kavya.demo@example.test");
        var created = await ReadCreatedAsync(await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.HomeFields(code, "kavya.demo@example.test", "9876543214"))));

        Assert.Equal(HttpStatusCode.OK, (await host.Client.PostAsJsonAsync($"/api/claims/{created.Id}/assign", new { investigatorId = 2 })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await host.Client.PostAsJsonAsync($"/api/claims/{created.Id}/status", new { status = ClaimStates.UnderInvestigation })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await host.Client.PostAsJsonAsync($"/api/claims/{created.Id}/resolve", new { outcome = ClaimOutcomes.Approved, notes = "Verified." })).StatusCode);

        var detail = await host.Client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{created.Id}");
        var actions = detail!.History.Select(entry => entry.Action).ToArray();
        Assert.Equal(
            ["Claim submitted", "Investigator assigned", "Status changed", "Claim resolved"],
            actions);
        Assert.Null(detail.History[0].FromStatus);
        Assert.Equal(ClaimStates.Submitted, detail.History[2].FromStatus);
        Assert.Equal(ClaimStates.UnderInvestigation, detail.History[2].ToStatus);
        Assert.Equal(ClaimStates.Resolved, detail.History[3].ToStatus);
        Assert.Contains("Approved", detail.History[3].Notes);
    }

    [Fact]
    public async Task ReviewActionsOnResolvedClaimAreConflicts()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var claims = await host.Client.GetFromJsonAsync<ClaimSummaryDto[]>("/api/claims");
        var resolved = claims!.First(claim => claim.Status == ClaimStates.Resolved);

        var assign = await host.Client.PostAsJsonAsync($"/api/claims/{resolved.Id}/assign", new { investigatorId = 1 });
        var status = await host.Client.PostAsJsonAsync($"/api/claims/{resolved.Id}/status", new { status = ClaimStates.UnderInvestigation });
        var review = await host.Client.PostAsJsonAsync($"/api/claims/{resolved.Id}/justification-review", new { accepted = false, notes = "No." });

        Assert.Equal(HttpStatusCode.Conflict, assign.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, status.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, review.StatusCode);
    }

    [Fact]
    public async Task RejectedJustificationIsPersistedAndKeepsTheFlag()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var claims = await host.Client.GetFromJsonAsync<ClaimSummaryDto[]>("/api/claims");
        var late = claims!.Single(claim => claim.Flags.Any(flag => flag.RuleId == "FD005"));

        var response = await host.Client.PostAsJsonAsync(
            $"/api/claims/{late.Id}/justification-review",
            new { accepted = false, notes = "No supporting evidence was provided." });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var detail = await host.Client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{late.Id}");
        Assert.False(detail!.LateJustificationAccepted);
        Assert.NotNull(detail.LateJustificationReviewedAt);
        Assert.Equal("No supporting evidence was provided.", detail.LateJustificationReviewNotes);
        Assert.Contains(detail.Summary.Flags, flag => flag.RuleId == "FD005" && !flag.IsCleared);
        Assert.Equal(late.FraudScore, detail.Summary.FraudScore);
        Assert.Contains(detail.History, entry => entry.Action == "Late-filing justification not accepted");
    }

    [Fact]
    public async Task SeededClaimsCarryHistoryAndResolvedOnesShowTheResolution()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var claims = await host.Client.GetFromJsonAsync<ClaimSummaryDto[]>("/api/claims");
        var resolved = claims!.First(claim => claim.Status == ClaimStates.Resolved);

        var detail = await host.Client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{resolved.Id}");

        Assert.Equal("Claim submitted", detail!.History.First().Action);
        Assert.Equal("Claim resolved", detail.History.Last().Action);
    }

    [Fact]
    public async Task HighRiskSubmissionQueuesAlertWithClaimDetailsAndRuleNames()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var code = await host.RequestOtpAsync("rohan.demo@example.test");
        var created = await ReadCreatedAsync(await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.AutoFields(code),
            new Dictionary<string, string?> { ["RequestedAmount"] = "475000" },
            ApiTestHost.AutoDocuments)));

        await using var scope = host.App.Services.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
        var message = await database.NotificationOutbox.SingleAsync(item => item.ClaimId == created.Id);
        var alert = JsonSerializer.Deserialize<ClaimsFraud.Contracts.HighRiskAlertEvent>(message.PayloadJson, Json)!;

        Assert.Equal(created.Reference, alert.ClaimReference);
        Assert.Equal("AU1234567891", alert.PolicyNumber);
        Assert.Equal("Auto", alert.PolicyType);
        Assert.Equal("Accident / Collision", alert.ClaimType);
        Assert.Equal("Accident", alert.NatureOfClaim);
        Assert.Equal(new DateOnly(2026, 11, 10), alert.IncidentDate);
        Assert.Equal(new TimeOnly(12, 0), alert.IncidentTime);
        Assert.Equal("Pune", alert.IncidentLocation);
        Assert.Equal(475000m, alert.ClaimAmount);
        Assert.Equal("Rohan Mehta", alert.ClaimantName);
        var rule = Assert.Single(alert.Rules);
        Assert.Equal("FD007", rule.RuleId);
        Assert.Equal("High Claim Amount vs Policy Sum Insured", rule.RuleName);
        Assert.Equal(0.88m, rule.Weight);
        Assert.False(string.IsNullOrWhiteSpace(rule.Reason));
    }

    [Fact]
    public async Task SeedDatesFollowTheClockSoFd002AndFd007StillFireAfterAReset()
    {
        await using var host = await ApiTestHost.CreateAsync(new DateTimeOffset(2031, 3, 15, 6, 30, 0, TimeSpan.Zero));

        var theftCode = await host.RequestOtpAsync("aarav.demo@example.test");
        var theft = await ReadCreatedAsync(await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.AutoFields(theftCode),
            new Dictionary<string, string?>
            {
                ["PolicyNumber"] = "AU1234567890",
                ["ClaimType"] = "Vehicle Theft",
                ["NatureOfClaim"] = "Theft",
                ["IncidentDate"] = "2031-03-10",
                ["ClaimantEmail"] = "aarav.demo@example.test",
                ["ClaimantPhone"] = "9876543210"
            },
            ApiTestHost.AutoDocuments)));
        var theftDetail = await host.Client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{theft.Id}");
        Assert.Contains(theftDetail!.Summary.Flags, flag => flag.RuleId == "FD002");

        var amountCode = await host.RequestOtpAsync("rohan.demo@example.test");
        var amount = await ReadCreatedAsync(await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.AutoFields(amountCode),
            new Dictionary<string, string?> { ["IncidentDate"] = "2031-03-10", ["RequestedAmount"] = "475000" },
            ApiTestHost.AutoDocuments)));
        var amountDetail = await host.Client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{amount.Id}");
        Assert.Contains(amountDetail!.Summary.Flags, flag => flag.RuleId == "FD007");
    }

    private static readonly DateOnly SeedToday = new(2026, 12, 1);

    /// <summary>Submits a Vehicle Theft claim on AU1234567894, whose seeded resolved theft claim is dated today-115.</summary>
    private static async Task<ClaimDetailDto> SubmitTheftNearSeededClaimAsync(
        ApiTestHost host,
        int daysFromSeededIncident,
        string claimType = "Vehicle Theft",
        string nature = "Theft")
    {
        var code = await host.RequestOtpAsync("dev.demo@example.test");
        var incident = SeedToday.AddDays(-115).AddDays(daysFromSeededIncident);
        var created = await ReadCreatedAsync(await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.AutoFields(code),
            new Dictionary<string, string?>
            {
                ["PolicyNumber"] = "AU1234567894",
                ["ClaimType"] = claimType,
                ["NatureOfClaim"] = nature,
                ["IncidentDate"] = incident.ToString("yyyy-MM-dd"),
                ["IncidentTime"] = "12:00",
                ["ClaimantEmail"] = "dev.demo@example.test",
                ["ClaimantPhone"] = "9876543215"
            },
            ApiTestHost.AutoDocuments)));
        return (await host.Client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{created.Id}"))!;
    }

    [Theory]
    [InlineData(-16, false)]
    [InlineData(-15, true)]
    [InlineData(-14, true)]
    [InlineData(14, true)]
    [InlineData(15, true)]
    [InlineData(16, false)]
    public async Task Fd001FiresForTheSameTypeWithinFifteenDaysOfIncidentEitherSide(int offset, bool expected)
    {
        await using var host = await ApiTestHost.CreateAsync();

        var detail = await SubmitTheftNearSeededClaimAsync(host, offset);

        Assert.Equal(expected, detail.Summary.Flags.Any(flag => flag.RuleId == "FD001"));
    }

    [Fact]
    public async Task Fd001IgnoresAClaimOfADifferentTypeOnTheSamePolicyAndDate()
    {
        await using var host = await ApiTestHost.CreateAsync();

        var detail = await SubmitTheftNearSeededClaimAsync(host, 0, "Accident / Collision", "Accident");

        Assert.DoesNotContain(detail.Summary.Flags, flag => flag.RuleId == "FD001");
    }

    [Fact]
    public async Task Fd001FlagOnTheNewClaimCarriesRuleMetadataAndTheConfiguredWindow()
    {
        await using var host = await ApiTestHost.CreateAsync();

        var detail = await SubmitTheftNearSeededClaimAsync(host, 3);

        var flag = Assert.Single(detail.Summary.Flags, item => item.RuleId == "FD001");
        Assert.Equal("Duplicate Claims", flag.RuleName);
        Assert.Equal("high", flag.Severity);
        Assert.Equal("flag_for_manual_review", flag.Action);
        Assert.Equal(0.9m, flag.Weight);
        Assert.Contains("within 15 days", flag.Reason);
    }

    [Fact]
    public async Task BlockedDuplicateAttemptFlagsTheEarlierActiveClaimWithFd001()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var code = await host.RequestOtpAsync("aarav.demo@example.test");

        var conflict = await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.AutoFields(code),
            new Dictionary<string, string?>
            {
                ["PolicyNumber"] = "AU1234567890",
                ["ClaimType"] = "Vehicle Theft",
                ["NatureOfClaim"] = "Theft",
                ["IncidentDate"] = "2026-11-29",
                ["IncidentTime"] = "16:10",
                ["ClaimantEmail"] = "aarav.demo@example.test",
                ["ClaimantPhone"] = "9876543210"
            },
            ApiTestHost.AutoDocuments));
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);

        var claims = await host.Client.GetFromJsonAsync<ClaimSummaryDto[]>("/api/claims");
        var earlier = claims!.Single(claim => claim.PolicyNumber == "AU1234567890");
        var flag = Assert.Single(earlier.Flags, item => item.RuleId == "FD001");
        Assert.Equal("flag_for_manual_review", flag.Action);
        Assert.Equal(100, earlier.FraudScore);
        Assert.Equal(ClaimStates.QueuedForInvestigation, earlier.Status);

        await using var scope = host.App.Services.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
        var message = await database.NotificationOutbox.SingleAsync(item => item.ClaimId == earlier.Id);
        var alert = JsonSerializer.Deserialize<ClaimsFraud.Contracts.HighRiskAlertEvent>(message.PayloadJson, Json)!;
        var rule = Assert.Single(alert.Rules, item => item.RuleId == "FD001");
        Assert.Equal("Duplicate Claims", rule.RuleName);
        Assert.Equal("high", rule.Severity);
        Assert.Equal("flag_for_manual_review", rule.Action);
    }

    [Fact]
    public async Task EveryReturnedFlagIncludesNameSeverityAndAction()
    {
        await using var host = await ApiTestHost.CreateAsync();

        var claims = await host.Client.GetFromJsonAsync<ClaimSummaryDto[]>("/api/claims");
        var dashboard = await host.Client.GetFromJsonAsync<DashboardSummaryDto>("/api/dashboard");

        var flags = claims!.SelectMany(claim => claim.Flags).ToArray();
        Assert.NotEmpty(flags);
        Assert.All(flags, flag =>
        {
            Assert.False(string.IsNullOrWhiteSpace(flag.RuleName));
            Assert.False(string.IsNullOrWhiteSpace(flag.Severity));
            Assert.False(string.IsNullOrWhiteSpace(flag.Action));
        });
        var invalidReport = flags.First(flag => flag.RuleId == "FD006");
        Assert.Equal("Invalid Police Report", invalidReport.RuleName);
        Assert.Equal("high", invalidReport.Severity);
        Assert.Equal("flag_for_fraud", invalidReport.Action);
        Assert.All(dashboard!.RecentClaims.SelectMany(claim => claim.Flags), flag => Assert.False(string.IsNullOrWhiteSpace(flag.RuleName)));
    }

    [Fact]
    public async Task ChangingAWeightInTheRulesFileChangesTheScoreAndTheAlert()
    {
        var path = TestRules.WriteEdited(rules => TestRules.Rule(rules, "FD007")["weight"] = 0.5m);
        await using var host = await ApiTestHost.CreateAsync(
            configuration: new Dictionary<string, string?> { ["FraudRules:Path"] = path });
        var code = await host.RequestOtpAsync("rohan.demo@example.test");

        var created = await ReadCreatedAsync(await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.AutoFields(code),
            new Dictionary<string, string?> { ["RequestedAmount"] = "475000" },
            ApiTestHost.AutoDocuments)));

        var detail = await host.Client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{created.Id}");
        Assert.Equal(50, detail!.Summary.FraudScore);
        Assert.Equal(ClaimStates.Submitted, detail.Summary.Status);
        await using var scope = host.App.Services.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
        Assert.False(await database.NotificationOutbox.AnyAsync(item => item.ClaimId == created.Id));
    }

    [Fact]
    public async Task UnknownPolicyNumberIsAValidationErrorNotANotFound()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var code = await host.RequestOtpAsync("rohan.demo@example.test");

        var response = await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.AutoFields(code),
            new Dictionary<string, string?> { ["PolicyNumber"] = "ZZ9999999999" },
            ApiTestHost.AutoDocuments));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var messages = document.RootElement.GetProperty("errors").GetProperty("PolicyNumber");
        Assert.Equal("Invalid or inactive policy number.", Assert.Single(messages.EnumerateArray()).GetString());
    }

    [Fact]
    public async Task LapsedPolicyUsesTheBriefPolicyNumberMessage()
    {
        await using var host = await ApiTestHost.CreateAsync();
        var code = await host.RequestOtpAsync("rohan.demo@example.test");

        var response = await host.PostClaimAsync(ApiTestHost.Form(
            ApiTestHost.AutoFields(code),
            new Dictionary<string, string?> { ["PolicyNumber"] = "AU1234567896", ["PolicyType"] = "Auto", ["IncidentDate"] = "2026-01-10" },
            ApiTestHost.AutoDocuments));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var messages = document.RootElement.GetProperty("errors").GetProperty("PolicyNumber");
        Assert.Equal("Invalid or inactive policy number.", Assert.Single(messages.EnumerateArray()).GetString());
    }

    [Fact]
    public async Task OtpEndpointAppliesTheEmailDomainCheck()
    {
        await using var host = await ApiTestHost.CreateAsync();

        var disposable = await host.Client.PostAsJsonAsync("/api/otp/send", new { email = "someone@mailinator.com" });
        var consecutiveDots = await host.Client.PostAsJsonAsync("/api/otp/send", new { email = "someone@mail..example.com" });

        Assert.Equal(HttpStatusCode.BadRequest, disposable.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, consecutiveDots.StatusCode);
        Assert.Contains("Enter a valid email address.", await disposable.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task DemoResetRebuildsTheSeedIncludingHistory()
    {
        await using var host = await ApiTestHost.CreateAsync();

        Assert.Equal(HttpStatusCode.OK, (await host.Client.PostAsync("/api/demo/reset", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await host.Client.PostAsync("/api/demo/reset", null)).StatusCode);

        var claims = await host.Client.GetFromJsonAsync<ClaimSummaryDto[]>("/api/claims");
        Assert.Equal(12, claims!.Length);
        var detail = await host.Client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{claims[0].Id}");
        Assert.NotEmpty(detail!.History);
    }
}
