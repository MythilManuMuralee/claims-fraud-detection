using ClaimsFraud.Api;
using ClaimsFraud.Api.Data;
using ClaimsFraud.Api.Services;
using Dapr.Client;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
var connectionString = builder.Configuration.GetConnectionString("Claims")
    ?? throw new InvalidOperationException("ConnectionStrings:Claims must be configured.");

builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = ApiEndpoints.MaxRequestBodyBytes * 2);
builder.Services.AddDbContext<ClaimsDbContext>(options => options.UseSqlServer(connectionString));
builder.Services.AddClaimsApiServices(builder.Configuration);
builder.Services.AddCors(options => options.AddDefaultPolicy(policy => policy
    .WithOrigins(builder.Configuration.GetSection("Frontend:Origins").Get<string[]>() ?? ["http://localhost:5173"])
    .AllowAnyHeader()
    .AllowAnyMethod()));
builder.Services.AddSingleton<InsurerClock>();
builder.Services.AddSingleton<TimeProvider>(TimeProvider.System);
builder.Services.AddFraudRules(builder.Configuration);
builder.Services.AddSingleton<ClaimFormValidator>();
builder.Services.AddSingleton<IPoliceReportVerifier, DemoPoliceReportVerifier>();
builder.Services.AddSingleton<IEmailSender, SmtpEmailSender>();
builder.Services.AddSingleton<OtpService>();
builder.Services.AddSingleton<DocumentStorageService>();
builder.Services.AddScoped<DemoDataSeeder>();
builder.Services.AddScoped<ClaimSubmissionService>();
builder.Services.AddSingleton(_ => new DaprClientBuilder().Build());
builder.Services.AddSingleton<IAlertPublisher, DaprAlertPublisher>();
builder.Services.AddHostedService<NotificationOutboxPublisher>();

var app = builder.Build();
app.UseCors();
app.UseClaimsApiPipeline();
app.UseAntiforgery();
app.MapClaimsApi();

// Applies EF migrations (creating the database when it does not exist) and seeds demo data once.
await using (var scope = app.Services.CreateAsyncScope())
{
    var seeder = scope.ServiceProvider.GetRequiredService<DemoDataSeeder>();
    await seeder.InitializeAsync(CancellationToken.None);
}

app.Run();
