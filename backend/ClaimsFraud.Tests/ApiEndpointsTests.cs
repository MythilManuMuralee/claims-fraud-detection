using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using ClaimsFraud.Api;
using ClaimsFraud.Api.Data;
using ClaimsFraud.Api.Models;
using ClaimsFraud.Api.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace ClaimsFraud.Tests;

public sealed class ApiEndpointsTests : IAsyncLifetime
{
    private WebApplication _app = null!;
    private HttpClient _client = null!;
    private string _storagePath = null!;
    private RecordingEmailSender _emailSender = null!;

    public async Task InitializeAsync()
    {
        _storagePath = Path.Combine(Path.GetTempPath(), "ClaimsFraudTests", Guid.NewGuid().ToString("N"));
        _emailSender = new RecordingEmailSender();
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            EnvironmentName = "Development",
            ApplicationName = typeof(ApiEndpointsTests).Assembly.GetName().Name
        });
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["BusinessHours:TimeZoneId"] = "Asia/Kolkata",
            ["Documents:StoragePath"] = _storagePath
        });
        var databaseName = Guid.NewGuid().ToString("N");
        builder.Services.AddDbContext<ClaimsDbContext>(options => options
            .UseInMemoryDatabase(databaseName)
            .ConfigureWarnings(warnings => warnings.Ignore(InMemoryEventId.TransactionIgnoredWarning)));
        builder.Services.AddClaimsApiServices(builder.Configuration);
        builder.Services.AddSingleton<TimeProvider>(new FixedTimeProvider());
        builder.Services.AddSingleton<InsurerClock>();
        builder.Services.AddFraudRules(builder.Configuration);
        builder.Services.AddSingleton<ClaimFormValidator>();
        builder.Services.AddSingleton<IPoliceReportVerifier, DemoPoliceReportVerifier>();
        builder.Services.AddSingleton<IEmailSender>(_emailSender);
        builder.Services.AddSingleton<OtpService>();
        builder.Services.AddSingleton<DocumentStorageService>();
        builder.Services.AddScoped<DemoDataSeeder>();
        builder.Services.AddScoped<ClaimSubmissionService>();

        _app = builder.Build();
        _app.UseClaimsApiPipeline();
        _app.UseAntiforgery();
        _app.MapClaimsApi();
        await using (var scope = _app.Services.CreateAsyncScope())
        {
            await scope.ServiceProvider
                .GetRequiredService<DemoDataSeeder>()
                .InitializeAsync(CancellationToken.None);
        }

        await _app.StartAsync();
        _client = _app.GetTestClient();
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _app.DisposeAsync();
        if (Directory.Exists(_storagePath))
        {
            Directory.Delete(_storagePath, recursive: true);
        }
    }

    [Fact]
    public async Task ReadEndpointsExposeSeededQueueAndExplainableDetails()
    {
        Assert.Equal(HttpStatusCode.OK, (await _client.GetAsync("/api/health")).StatusCode);

        var policies = await _client.GetFromJsonAsync<PolicyDto[]>("/api/policies");
        var investigators = await _client.GetFromJsonAsync<InvestigatorDto[]>("/api/investigators");
        var dashboard = await _client.GetFromJsonAsync<DashboardSummaryDto>("/api/dashboard");
        var claims = await _client.GetFromJsonAsync<ClaimSummaryDto[]>("/api/claims");

        Assert.Equal(10, policies!.Length);
        Assert.Equal(3, investigators!.Length);
        Assert.Equal(12, dashboard!.TotalClaims);
        Assert.Equal(4, dashboard.HighRiskClaims);
        Assert.Equal(9, dashboard.OpenInvestigations);
        Assert.Equal(12, claims!.Length);

        var highRisk = await _client.GetFromJsonAsync<ClaimSummaryDto[]>("/api/claims?highRiskOnly=true");
        Assert.Equal(4, highRisk!.Length);
        var duplicate = highRisk.Single(claim => claim.Flags.Any(flag => flag.RuleId == "FD001"));
        var detail = await _client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{duplicate.Id}");

        Assert.NotNull(detail);
        Assert.Single(detail.DuplicateAttempts);
        Assert.Contains(detail.Summary.Flags, flag => flag.RuleId == "FD001");

        var authorizedParent = claims.Single(item => item.ClaimantName == "Anita Rao");
        var parentDetail = await _client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{authorizedParent.Id}");
        Assert.Single(parentDetail!.Documents);
        Assert.DoesNotContain(parentDetail.Summary.Flags, flag => flag.RuleId == "FD008");
        var authorization = await _client.GetAsync(
            $"/api/claims/{authorizedParent.Id}/documents/{parentDetail.Documents[0].Id}");
        Assert.Equal(HttpStatusCode.OK, authorization.StatusCode);
    }

    [Fact]
    public async Task InvestigatorCanAssignAdvanceAndResolveClaim()
    {
        var claims = await _client.GetFromJsonAsync<ClaimSummaryDto[]>("/api/claims");
        var claim = claims!.First(item => item.Flags.Any(flag => flag.RuleId == "FD006"));

        var invalidAssignment = await _client.PostAsJsonAsync($"/api/claims/{claim.Id}/assign", new { investigatorId = 999 });
        Assert.Equal(HttpStatusCode.BadRequest, invalidAssignment.StatusCode);

        var assign = await _client.PostAsJsonAsync($"/api/claims/{claim.Id}/assign", new { investigatorId = 1 });
        Assert.Equal(HttpStatusCode.OK, assign.StatusCode);

        var invalidTransition = await _client.PostAsJsonAsync($"/api/claims/{claim.Id}/status", new { status = "Resolved" });
        Assert.Equal(HttpStatusCode.BadRequest, invalidTransition.StatusCode);

        var start = await _client.PostAsJsonAsync($"/api/claims/{claim.Id}/status", new { status = ClaimStates.UnderInvestigation });
        Assert.Equal(HttpStatusCode.OK, start.StatusCode);
        var awaitInfo = await _client.PostAsJsonAsync($"/api/claims/{claim.Id}/status", new { status = ClaimStates.AwaitingInformation });
        Assert.Equal(HttpStatusCode.OK, awaitInfo.StatusCode);
        var resume = await _client.PostAsJsonAsync($"/api/claims/{claim.Id}/status", new { status = ClaimStates.UnderInvestigation });
        Assert.Equal(HttpStatusCode.OK, resume.StatusCode);

        var resolve = await _client.PostAsJsonAsync($"/api/claims/{claim.Id}/resolve", new
        {
            outcome = ClaimOutcomes.Rejected,
            notes = "The submitted report could not be verified."
        });
        Assert.Equal(HttpStatusCode.OK, resolve.StatusCode);

        var resolvedAgain = await _client.PostAsJsonAsync($"/api/claims/{claim.Id}/resolve", new
        {
            outcome = ClaimOutcomes.Approved,
            notes = "This should not overwrite the decision."
        });
        Assert.Equal(HttpStatusCode.Conflict, resolvedAgain.StatusCode);
    }

    [Fact]
    public async Task LateJustificationDecisionClearsFd005AndRecalculatesScore()
    {
        var claims = await _client.GetFromJsonAsync<ClaimSummaryDto[]>("/api/claims");
        var claim = claims!.Single(item => item.Flags.Any(flag => flag.RuleId == "FD005"));

        var missingReason = await _client.PostAsJsonAsync($"/api/claims/{claim.Id}/justification-review", new
        {
            accepted = true,
            notes = "Reviewed."
        });
        Assert.Equal(HttpStatusCode.Conflict, missingReason.StatusCode);

        await using (var scope = _app.Services.CreateAsyncScope())
        {
            var database = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
            var storedClaim = await database.Claims.SingleAsync(item => item.Id == claim.Id);
            storedClaim.LateFilingReason = "The claimant was hospitalized and could not report earlier.";
            await database.SaveChangesAsync();
        }

        var accepted = await _client.PostAsJsonAsync($"/api/claims/{claim.Id}/justification-review", new
        {
            accepted = true,
            notes = "Hospitalization evidence reviewed."
        });
        Assert.Equal(HttpStatusCode.OK, accepted.StatusCode);

        var detail = await _client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{claim.Id}");
        Assert.Equal(0, detail!.Summary.FraudScore);
        Assert.Contains(detail.Summary.Flags, flag => flag.RuleId == "FD005" && flag.IsCleared);
    }

    [Fact]
    public async Task IntakeSendsOtpAndQueuesHighRiskAlertWithRequiredFiles()
    {
        var otpResponse = await _client.PostAsJsonAsync("/api/otp/send", new { email = "rohan.demo@example.test" });
        Assert.Equal(HttpStatusCode.OK, otpResponse.StatusCode);
        var code = Regex.Match(_emailSender.LastBody, @"\b\d{6}\b").Value;
        Assert.Equal(6, code.Length);

        var tokenResponse = await _client.GetAsync("/api/antiforgery/token");
        var token = await tokenResponse.Content.ReadFromJsonAsync<TokenResponseModel>();
        var cookie = tokenResponse.Headers.GetValues("Set-Cookie").First().Split(';')[0];
        using var form = BuildAutoClaimForm(code);
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/claims") { Content = form };
        request.Headers.Add("X-CSRF-TOKEN", token!.RequestToken);
        request.Headers.Add("Cookie", cookie);
        var response = await _client.SendAsync(request);
        Assert.True(
            response.StatusCode == HttpStatusCode.Created,
            $"Expected a created claim but received {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");

        var responseBody = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("fraudScore", responseBody, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("alertQueued", responseBody, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("\"status\"", responseBody, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("\"flags\"", responseBody, StringComparison.OrdinalIgnoreCase);
        var submitted = JsonSerializer.Deserialize<ClaimSubmissionResponse>(
            responseBody,
            new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.NotNull(submitted);
        Assert.True(submitted.ReceiptEmailSent);

        var detail = await _client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{submitted.Id}");
        Assert.Equal(88, detail!.Summary.FraudScore);
        Assert.Equal(ClaimStates.QueuedForInvestigation, detail.Summary.Status);
        Assert.Equal(2, detail.Documents.Count);
        foreach (var document in detail.Documents)
        {
            var file = await _client.GetAsync($"/api/claims/{submitted.Id}/documents/{document.Id}");
            Assert.Equal(HttpStatusCode.OK, file.StatusCode);
        }

        await using var scope = _app.Services.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
        Assert.Single(await database.NotificationOutbox.ToArrayAsync());
        Assert.Equal(2, _emailSender.SentMessages);
    }

    [Fact]
    public async Task RejectsInvalidOtpAndHandlesMissingDocumentAndResetRoutes()
    {
        var invalidOtp = await _client.PostAsJsonAsync("/api/otp/send", new { email = "not-an-email" });
        Assert.Equal(HttpStatusCode.BadRequest, invalidOtp.StatusCode);

        var claims = await _client.GetFromJsonAsync<ClaimSummaryDto[]>("/api/claims");
        var claimId = claims!.First().Id;
        await using (var scope = _app.Services.CreateAsyncScope())
        {
            var database = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
            database.ClaimDocuments.Add(new ClaimDocument
            {
                ClaimId = claimId,
                Purpose = DocumentPurposes.Other,
                OriginalFileName = "missing.pdf",
                StoredFileName = "missing.pdf",
                ContentType = "application/pdf",
                SizeBytes = 20,
                UploadedAt = DateTimeOffset.UtcNow
            });
            await database.SaveChangesAsync();
        }

        var detail = await _client.GetFromJsonAsync<ClaimDetailDto>($"/api/claims/{claimId}");
        var missingFile = await _client.GetAsync($"/api/claims/{claimId}/documents/{detail!.Documents.Single().Id}");
        Assert.Equal(HttpStatusCode.NotFound, missingFile.StatusCode);

        var reset = await _client.PostAsync("/api/demo/reset", content: null);
        Assert.Equal(HttpStatusCode.OK, reset.StatusCode);
        var dashboard = await _client.GetFromJsonAsync<DashboardSummaryDto>("/api/dashboard");
        Assert.Equal(12, dashboard!.TotalClaims);
    }

    private static MultipartFormDataContent BuildAutoClaimForm(string otp)
    {
        var form = new MultipartFormDataContent();
        Add("PolicyNumber", "AU1234567891");
        Add("PolicyType", "Auto");
        Add("ClaimType", "Accident / Collision");
        Add("NatureOfClaim", "Accident");
        Add("IncidentDate", "2026-11-10");
        Add("IncidentTime", "12:00");
        Add("IncidentLocation", "Pune");
        Add("IncidentDescription", "The insured vehicle was damaged in a road collision.");
        Add("RequestedAmount", "475000");
        Add("DriverLicenseNumber", "DL1234567");
        Add("VehicleRegistration", "MH12AB1234");
        Add("ClaimantIsPolicyholder", "true");
        Add("ClaimantEmail", "rohan.demo@example.test");
        Add("ClaimantPhone", "9876543211");
        Add("OtpCode", otp);
        Add("AccuracyConfirmed", "true");
        Add("DataSharingConsent", "true");
        AddFile("DriverLicenseDocument", "license.pdf");
        AddFile("VehicleRegistrationDocument", "registration.pdf");
        return form;

        void Add(string name, string value) => form.Add(new StringContent(value), name);
        void AddFile(string name, string fileName)
        {
            var content = new ByteArrayContent("%PDF-1.4 demo"u8.ToArray());
            content.Headers.ContentType = new MediaTypeHeaderValue("application/pdf");
            form.Add(content, name, fileName);
        }
    }

    private sealed class RecordingEmailSender : IEmailSender
    {
        public string LastBody { get; private set; } = string.Empty;
        public int SentMessages { get; private set; }

        public Task SendAsync(string recipient, string subject, string body, CancellationToken cancellationToken)
        {
            LastBody = body;
            SentMessages++;
            return Task.CompletedTask;
        }

    }

    private sealed record TokenResponseModel(string RequestToken);

    private sealed class FixedTimeProvider : TimeProvider
    {
        private readonly DateTimeOffset _now = new(2026, 12, 1, 6, 30, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => _now;
    }
}
