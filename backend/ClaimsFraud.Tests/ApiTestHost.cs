using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.RegularExpressions;
using ClaimsFraud.Api;
using ClaimsFraud.Api.Data;
using ClaimsFraud.Api.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace ClaimsFraud.Tests;

/// <summary>In-memory API host mirroring Program.cs, with a fixed clock and a recording email sender.</summary>
public sealed class ApiTestHost : IAsyncDisposable
{
    private readonly string _storagePath;

    private ApiTestHost(WebApplication app, HttpClient client, RecordingEmailSender emails, string storagePath)
    {
        App = app;
        Client = client;
        Emails = emails;
        _storagePath = storagePath;
    }

    public WebApplication App { get; }
    public HttpClient Client { get; }
    public RecordingEmailSender Emails { get; }

    public static async Task<ApiTestHost> CreateAsync(
        DateTimeOffset? now = null,
        Dictionary<string, string?>? configuration = null)
    {
        var storagePath = Path.Combine(Path.GetTempPath(), "ClaimsFraudTests", Guid.NewGuid().ToString("N"));
        var emails = new RecordingEmailSender();
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            EnvironmentName = "Development",
            ApplicationName = typeof(ApiTestHost).Assembly.GetName().Name
        });
        builder.WebHost.UseTestServer();
        var settings = new Dictionary<string, string?>
        {
            ["BusinessHours:TimeZoneId"] = "Asia/Kolkata",
            ["Documents:StoragePath"] = storagePath
        };
        foreach (var (key, value) in configuration ?? [])
        {
            settings[key] = value;
        }

        builder.Configuration.AddInMemoryCollection(settings);
        var databaseName = Guid.NewGuid().ToString("N");
        builder.Services.AddDbContext<ClaimsDbContext>(options => options
            .UseInMemoryDatabase(databaseName)
            .ConfigureWarnings(warnings => warnings.Ignore(InMemoryEventId.TransactionIgnoredWarning)));
        builder.Services.AddClaimsApiServices(builder.Configuration);
        builder.Services.AddSingleton<TimeProvider>(new FixedTimeProvider(now ?? new DateTimeOffset(2026, 12, 1, 6, 30, 0, TimeSpan.Zero)));
        builder.Services.AddSingleton<InsurerClock>();
        builder.Services.AddFraudRules(builder.Configuration);
        builder.Services.AddSingleton<ClaimFormValidator>();
        builder.Services.AddSingleton<IPoliceReportVerifier, DemoPoliceReportVerifier>();
        builder.Services.AddSingleton<IEmailSender>(emails);
        builder.Services.AddSingleton<OtpService>();
        builder.Services.AddSingleton<DocumentStorageService>();
        builder.Services.AddScoped<DemoDataSeeder>();
        builder.Services.AddScoped<ClaimSubmissionService>();

        var app = builder.Build();
        app.UseClaimsApiPipeline();
        app.UseAntiforgery();
        app.MapClaimsApi();
        await using (var scope = app.Services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<DemoDataSeeder>().InitializeAsync(CancellationToken.None);
        }

        await app.StartAsync();
        return new ApiTestHost(app, app.GetTestClient(), emails, storagePath);
    }

    /// <summary>Requests an OTP for the email and returns the code read from the recorded message.</summary>
    public async Task<string> RequestOtpAsync(string email)
    {
        var response = await Client.PostAsJsonAsync("/api/otp/send", new { email });
        response.EnsureSuccessStatusCode();
        return Regex.Match(Emails.LastBody, @"\b\d{6}\b").Value;
    }

    /// <summary>Posts the multipart form with a fresh antiforgery token and cookie.</summary>
    public async Task<HttpResponseMessage> PostClaimAsync(MultipartFormDataContent form)
    {
        var tokenResponse = await Client.GetAsync("/api/antiforgery/token");
        var token = await tokenResponse.Content.ReadFromJsonAsync<TokenResponse>();
        var cookie = tokenResponse.Headers.GetValues("Set-Cookie").First().Split(';')[0];
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/claims") { Content = form };
        request.Headers.Add("X-CSRF-TOKEN", token!.RequestToken);
        request.Headers.Add("Cookie", cookie);
        return await Client.SendAsync(request);
    }

    public async ValueTask DisposeAsync()
    {
        Client.Dispose();
        await App.DisposeAsync();
        if (Directory.Exists(_storagePath))
        {
            Directory.Delete(_storagePath, recursive: true);
        }
    }

    /// <summary>Builds a claim form; overrides replace or (with null) remove a field.</summary>
    public static MultipartFormDataContent Form(
        IReadOnlyDictionary<string, string> fields,
        IReadOnlyDictionary<string, string?>? overrides = null,
        params string[] documents)
    {
        var merged = new Dictionary<string, string>(fields);
        foreach (var (key, value) in overrides ?? new Dictionary<string, string?>())
        {
            if (value is null)
            {
                merged.Remove(key);
            }
            else
            {
                merged[key] = value;
            }
        }

        var form = new MultipartFormDataContent();
        foreach (var (key, value) in merged)
        {
            form.Add(new StringContent(value), key);
        }

        foreach (var name in documents)
        {
            var content = new ByteArrayContent("%PDF-1.4 demo"u8.ToArray());
            content.Headers.ContentType = new MediaTypeHeaderValue("application/pdf");
            form.Add(content, name, name + ".pdf");
        }

        return form;
    }

    /// <summary>A valid auto claim for the seeded policy AU1234567891 (Rohan Mehta).</summary>
    public static Dictionary<string, string> AutoFields(string otp) => new()
    {
        ["PolicyNumber"] = "AU1234567891",
        ["PolicyType"] = "Auto",
        ["ClaimType"] = "Accident / Collision",
        ["NatureOfClaim"] = "Accident",
        ["IncidentDate"] = "2026-11-10",
        ["IncidentTime"] = "12:00",
        ["IncidentLocation"] = "Pune",
        ["IncidentDescription"] = "The insured vehicle was damaged in a road collision.",
        ["RequestedAmount"] = "100000",
        ["DriverLicenseNumber"] = "DL1234567",
        ["VehicleRegistration"] = "MH12AB1234",
        ["ClaimantIsPolicyholder"] = "true",
        ["ClaimantEmail"] = "rohan.demo@example.test",
        ["ClaimantPhone"] = "9876543211",
        ["OtpCode"] = otp,
        ["AccuracyConfirmed"] = "true",
        ["DataSharingConsent"] = "true"
    };

    public static readonly string[] AutoDocuments = ["DriverLicenseDocument", "VehicleRegistrationDocument"];

    /// <summary>A valid home claim for the seeded policy HM1234567892 (Kavya Rao).</summary>
    public static Dictionary<string, string> HomeFields(string otp, string email, string phone) => new()
    {
        ["PolicyNumber"] = "HM1234567892",
        ["PolicyType"] = "Home",
        ["ClaimType"] = "Theft",
        ["NatureOfClaim"] = "Theft",
        ["IncidentDate"] = "2026-11-20",
        ["IncidentTime"] = "12:00",
        ["IncidentLocation"] = "Mumbai",
        ["IncidentDescription"] = "Items were stolen from the insured home while we were away.",
        ["RequestedAmount"] = "50000",
        ["ClaimantIsPolicyholder"] = "true",
        ["ClaimantEmail"] = email,
        ["ClaimantPhone"] = phone,
        ["OtpCode"] = otp,
        ["AccuracyConfirmed"] = "true",
        ["DataSharingConsent"] = "true"
    };

    private sealed record TokenResponse(string RequestToken);
}

public sealed class RecordingEmailSender : IEmailSender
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

public sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
{
    public override DateTimeOffset GetUtcNow() => now;
}
