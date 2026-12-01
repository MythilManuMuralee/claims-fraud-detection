using System.Threading.RateLimiting;
using ClaimsFraud.Api.Data;
using ClaimsFraud.Api.Models;
using ClaimsFraud.Api.Services;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace ClaimsFraud.Api;

public static class ApiEndpoints
{
    public const string OtpRateLimitPolicy = "otp-send";
    private const string ResolvedClaimMessage = "The claim is already resolved.";

    /// <summary>
    /// Largest request body the API accepts. The pipeline enforces it per request so the client gets a readable
    /// 413; Kestrel's own (higher) server limit in Program.cs is only a backstop that answers with an empty 413.
    /// </summary>
    public const long MaxRequestBodyBytes = 30L * 1024 * 1024;

    public static readonly string TooLargeMessage =
        $"The uploaded files are too large. Each file must be 10 MB or less and the total upload must stay under {MaxRequestBodyBytes / (1024 * 1024)} MB.";

    /// <summary>Registers antiforgery, the OTP rate limiter, and strict (always throwing) request binding.</summary>
    public static IServiceCollection AddClaimsApiServices(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddAntiforgery(options => options.HeaderName = "X-CSRF-TOKEN");

        // Binding failures (for example an empty value for a yes/no field) are turned into a clean
        // validation problem by UseClaimsApiPipeline instead of a framework error page.
        services.Configure<Microsoft.AspNetCore.Routing.RouteHandlerOptions>(options => options.ThrowOnBadRequest = true);

        // Optional live domain check for claimant emails; off unless Validation:EmailDnsCheck is true.
        if (configuration.GetValue("Validation:EmailDnsCheck", false))
        {
            services.AddSingleton<IEmailDomainResolver, DnsEmailDomainResolver>();
        }

        var permitLimit = configuration.GetValue("RateLimiting:OtpPerMinute", 5);
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.AddPolicy(OtpRateLimitPolicy, httpContext => RateLimitPartition.GetFixedWindowLimiter(
                httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = permitLimit,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0
                }));
            options.OnRejected = async (context, cancellationToken) =>
            {
                if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter))
                {
                    context.HttpContext.Response.Headers.RetryAfter =
                        ((int)Math.Ceiling(retryAfter.TotalSeconds)).ToString(System.Globalization.CultureInfo.InvariantCulture);
                }

                context.HttpContext.Response.ContentType = "application/json";
                await context.HttpContext.Response.WriteAsJsonAsync(
                    new ApiError("Too many verification codes were requested. Wait a minute and try again."),
                    cancellationToken);
            };
        });

        return services;
    }

    /// <summary>Error handling and rate limiting; call before UseAntiforgery and MapClaimsApi.</summary>
    public static IApplicationBuilder UseClaimsApiPipeline(this IApplicationBuilder app)
    {
        app.UseExceptionHandler(handler => handler.Run(async context =>
        {
            var exception = context.Features.Get<IExceptionHandlerFeature>()?.Error;
            var logger = context.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("ClaimsFraud.Api");
            if (exception is BadHttpRequestException badRequest)
            {
                logger.LogWarning(exception, "A request could not be read (HTTP {StatusCode}).", badRequest.StatusCode);
                context.Response.StatusCode = badRequest.StatusCode;
                if (badRequest.StatusCode == StatusCodes.Status413PayloadTooLarge)
                {
                    await Results.Problem(
                        detail: TooLargeMessage,
                        statusCode: StatusCodes.Status413PayloadTooLarge).ExecuteAsync(context);
                }
                else if (badRequest.StatusCode == StatusCodes.Status400BadRequest)
                {
                    await Results.ValidationProblem(new Dictionary<string, string[]>
                    {
                        ["request"] = ["One or more submitted values could not be read. Check that yes/no fields are true or false and numbers are numeric."]
                    }).ExecuteAsync(context);
                }
                else
                {
                    await Results.Problem(
                        detail: "The request could not be processed. Please try again.",
                        statusCode: badRequest.StatusCode).ExecuteAsync(context);
                }

                return;
            }

            logger.LogError(exception, "Unhandled exception while processing {Path}.", context.Request.Path);
            context.Response.StatusCode = StatusCodes.Status500InternalServerError;
            await Results.Problem(
                detail: "An unexpected error occurred. Please try again.",
                statusCode: StatusCodes.Status500InternalServerError).ExecuteAsync(context);
        }));
        app.Use(async (context, next) =>
        {
            // Chunked bodies have no declared length, so also cap what the server will read.
            var limit = context.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>();
            if (limit is { IsReadOnly: false })
            {
                limit.MaxRequestBodySize = MaxRequestBodyBytes;
            }

            if (context.Request.ContentLength > MaxRequestBodyBytes)
            {
                context.Response.Headers.Connection = "close";
                context.Response.StatusCode = StatusCodes.Status413PayloadTooLarge;
                await Results.Problem(
                    detail: TooLargeMessage,
                    statusCode: StatusCodes.Status413PayloadTooLarge).ExecuteAsync(context);
                return;
            }

            await next();
        });
        app.UseRateLimiter();
        return app;
    }

    public static void MapClaimsApi(this WebApplication app)
    {
        var api = app.MapGroup("/api");

        api.MapGet("/health", () => Results.Ok(new { status = "ok" }));
        api.MapGet("/antiforgery/token", (IAntiforgery antiforgery, HttpContext context) =>
        {
            var tokens = antiforgery.GetAndStoreTokens(context);
            return Results.Ok(new { requestToken = tokens.RequestToken });
        });

        api.MapGet("/policies", async (
            ClaimsDbContext database,
            InsurerClock clock,
            [FromQuery] bool? includeInactive,
            CancellationToken cancellationToken) =>
        {
            var today = clock.Today;
            var all = includeInactive is true;
            var policies = await database.Policies
                .AsNoTracking()
                .Include(policy => policy.Policyholder)
                .Include(policy => policy.InsuredPerson)
                .Include(policy => policy.AllowedClaimTypes)
                .Where(policy => all || (policy.IsActive && policy.StartDate <= today && policy.EndDate >= today))
                .OrderBy(policy => policy.PolicyNumber)
                .Select(policy => new PolicyDto(
                    policy.PolicyNumber,
                    policy.PolicyType,
                    policy.Policyholder.FullName,
                    policy.InsuredPerson.FullName,
                    policy.CoveredAssetIdentifier,
                    policy.StartDate,
                    policy.EndDate,
                    policy.SumInsured,
                    policy.AllowedClaimTypes.Select(type => type.Name).OrderBy(name => name).ToArray(),
                    policy.IsActive && policy.StartDate <= today && policy.EndDate >= today))
                .ToArrayAsync(cancellationToken);

            return Results.Ok(policies);
        });

        api.MapGet("/investigators", async (ClaimsDbContext database, CancellationToken cancellationToken) =>
        {
            var investigators = await database.Investigators
                .AsNoTracking()
                .Where(investigator => investigator.IsActive)
                .OrderBy(investigator => investigator.FullName)
                .Select(investigator => new InvestigatorDto(investigator.Id, investigator.Username, investigator.FullName, investigator.Email))
                .ToArrayAsync(cancellationToken);

            return Results.Ok(investigators);
        });

        api.MapGet("/dashboard", async (ClaimsDbContext database, FraudRulesOptions rules, CancellationToken cancellationToken) =>
        {
            var claims = await LoadClaims(database)
                .OrderByDescending(claim => claim.SubmittedAt)
                .ToListAsync(cancellationToken);
            var alerts = await GetAlertStatuses(database, claims.Select(claim => claim.Id), cancellationToken);
            var summaries = claims.Select(claim => ToSummary(claim, alerts, rules)).ToArray();
            var openCount = claims.Count(claim => ClaimStates.IsActive(claim.Status));

            return Results.Ok(new DashboardSummaryDto(
                claims.Count,
                claims.Count(claim => claim.FraudScore > FraudAssessment.HighRiskThreshold),
                openCount,
                claims.Count == 0 ? 0m : decimal.Round((decimal)claims.Average(claim => claim.FraudScore), 1),
                summaries.Take(8).ToArray()));
        });

        api.MapGet("/claims", async (
            ClaimsDbContext database,
            FraudRulesOptions rules,
            [FromQuery] string? status,
            [FromQuery] bool? highRiskOnly,
            [FromQuery] string? search,
            CancellationToken cancellationToken) =>
        {
            var query = LoadClaims(database);
            if (!string.IsNullOrWhiteSpace(status))
            {
                query = query.Where(claim => claim.Status == status);
            }

            if (highRiskOnly is true)
            {
                query = query.Where(claim => claim.FraudScore > FraudAssessment.HighRiskThreshold);
            }

            if (!string.IsNullOrWhiteSpace(search))
            {
                var term = search.Trim();
                query = query.Where(claim =>
                    claim.Reference.Contains(term)
                    || claim.Policy.PolicyNumber.Contains(term)
                    || claim.Policy.Policyholder.FullName.Contains(term)
                    || claim.ClaimantName.Contains(term));
            }

            var claims = await query
                .OrderByDescending(claim => claim.FraudScore)
                .ThenByDescending(claim => claim.SubmittedAt)
                .ToListAsync(cancellationToken);
            var alerts = await GetAlertStatuses(database, claims.Select(claim => claim.Id), cancellationToken);

            return Results.Ok(claims.Select(claim => ToSummary(claim, alerts, rules)).ToArray());
        });

        api.MapGet("/claims/{id:int}", async (
            int id,
            ClaimsDbContext database,
            FraudRulesOptions rules,
            CancellationToken cancellationToken) =>
        {
            var claim = await LoadClaims(database)
                .Include(item => item.Documents)
                .Include(item => item.Policy)
                    .ThenInclude(policy => policy.Policyholder)
                .Include(item => item.Policy)
                    .ThenInclude(policy => policy.InsuredPerson)
                .Include(item => item.DuplicateAttempts)
                .Include(item => item.StatusHistory)
                .FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
            if (claim is null)
            {
                return Results.NotFound(new ApiError("Claim not found."));
            }

            var alerts = await GetAlertStatuses(database, [id], cancellationToken);
            var detail = new ClaimDetailDto(
                ToSummary(claim, alerts, rules),
                claim.IncidentDescription,
                claim.RequestedAmount,
                claim.Policy.SumInsured,
                claim.Policy.Policyholder.FullName,
                claim.Policy.InsuredPerson.FullName,
                claim.ClaimantEmail,
                claim.ClaimantPhone,
                claim.ClaimantRelationship,
                claim.LateFilingReason,
                claim.LateJustificationAccepted,
                claim.ResolutionNotes,
                claim.Documents.OrderBy(document => document.UploadedAt)
                    .Select(document => new ClaimDocumentDto(
                        document.Id,
                        document.Purpose,
                        document.OriginalFileName,
                        document.ContentType,
                        document.SizeBytes,
                        document.UploadedAt))
                    .ToArray(),
                claim.DuplicateAttempts.OrderBy(attempt => attempt.SubmittedAt)
                    .Select(attempt => new DuplicateAttemptDto(
                        attempt.Id,
                        attempt.AttemptedClaimType,
                        attempt.SubmittedAt,
                        attempt.Reason,
                        attempt.MatchedFd001))
                    .ToArray(),
                claim.StatusHistory.OrderBy(entry => entry.OccurredAt).ThenBy(entry => entry.Id)
                    .Select(entry => new ClaimHistoryDto(
                        entry.Id,
                        entry.FromStatus,
                        entry.ToStatus,
                        entry.Action,
                        entry.Actor,
                        entry.Notes,
                        entry.OccurredAt))
                    .ToArray(),
                claim.LateJustificationReviewedAt,
                claim.LateJustificationReviewNotes);

            return Results.Ok(detail);
        });

        api.MapPost("/claims", async (
            [FromForm] ClaimSubmissionForm form,
            ClaimSubmissionService submissionService,
            CancellationToken cancellationToken) =>
        {
            var outcome = await submissionService.SubmitAsync(form, cancellationToken);
            if (outcome.Response is not null)
            {
                return Results.Created($"/api/claims/{outcome.Response.Id}", outcome.Response);
            }

            if (outcome.ValidationErrors is not null)
            {
                return Results.ValidationProblem(outcome.ValidationErrors);
            }

            if (outcome.StatusCode == StatusCodes.Status409Conflict)
            {
                return Results.Conflict(new
                {
                    message = outcome.Error
                });
            }

            return Results.Problem(
                detail: outcome.Error ?? "The claim could not be submitted.",
                statusCode: outcome.StatusCode);
        });

        api.MapPost("/otp/send", async (
            SendOtpRequest request,
            OtpService otpService,
            CancellationToken cancellationToken) =>
        {
            if (!EmailAddressRules.IsValid(request.Email))
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    [nameof(request.Email)] = [ValidationMessages.Email]
                });
            }

            try
            {
                await otpService.SendAsync(request.Email, cancellationToken);
                return Results.Ok(new { message = "A verification code was sent to the supplied email address." });
            }
            catch (EmailDeliveryException exception)
            {
                return Results.Problem(
                    detail: exception.Message,
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }
        }).RequireRateLimiting(OtpRateLimitPolicy);

        api.MapGet("/claims/{claimId:int}/documents/{documentId:int}", async (
            int claimId,
            int documentId,
            ClaimsDbContext database,
            DocumentStorageService storage,
            CancellationToken cancellationToken) =>
        {
            var document = await database.ClaimDocuments
                .AsNoTracking()
                .FirstOrDefaultAsync(
                    item => item.Id == documentId && item.ClaimId == claimId,
                    cancellationToken);
            if (document is null)
            {
                return Results.NotFound(new ApiError("Document not found."));
            }

            var path = storage.ResolveStoredFile(document.StoredFileName);
            if (!File.Exists(path))
            {
                return Results.NotFound(new ApiError("The stored document file is missing."));
            }

            return Results.File(path, document.ContentType, document.OriginalFileName);
        });

        api.MapPost("/claims/{id:int}/assign", async (
            int id,
            AssignInvestigatorRequest request,
            ClaimsDbContext database,
            InsurerClock clock,
            CancellationToken cancellationToken) =>
        {
            var claim = await database.Claims
                .Include(item => item.AssignedInvestigator)
                .FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
            if (claim is null)
            {
                return Results.NotFound(new ApiError("Claim not found."));
            }

            if (!ClaimStates.IsActive(claim.Status))
            {
                return Results.Conflict(new ApiError(ResolvedClaimMessage));
            }

            var investigator = await database.Investigators.FirstOrDefaultAsync(
                item => item.Id == request.InvestigatorId && item.IsActive,
                cancellationToken);
            if (investigator is null)
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    [nameof(request.InvestigatorId)] = ["Select an active investigator."]
                });
            }

            var previousInvestigator = claim.AssignedInvestigator?.FullName;
            claim.AssignedInvestigatorId = investigator.Id;
            ClaimHistory.Record(
                claim,
                claim.Status,
                claim.Status,
                HistoryActions.Assigned,
                HistoryActors.Investigator,
                previousInvestigator is null
                    ? $"Assigned to {investigator.FullName}."
                    : $"Reassigned from {previousInvestigator} to {investigator.FullName}.",
                clock.UtcNow);
            await database.SaveChangesAsync(cancellationToken);
            return Results.Ok(new { claim.Id, investigator.FullName });
        });

        api.MapPost("/claims/{id:int}/status", async (
            int id,
            ClaimStatusRequest request,
            ClaimsDbContext database,
            InsurerClock clock,
            CancellationToken cancellationToken) =>
        {
            var claim = await database.Claims.FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
            if (claim is null)
            {
                return Results.NotFound(new ApiError("Claim not found."));
            }

            if (!ClaimStates.IsActive(claim.Status))
            {
                return Results.Conflict(new ApiError(ResolvedClaimMessage));
            }

            if (!IsAllowedTransition(claim.Status, request.Status))
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    [nameof(request.Status)] = [$"Transition from {ClaimStates.Display(claim.Status)} to {ClaimStates.Display(request.Status)} is not allowed."]
                });
            }

            var previousStatus = claim.Status;
            claim.Status = request.Status;
            ClaimHistory.Record(
                claim,
                previousStatus,
                claim.Status,
                HistoryActions.StatusChanged,
                HistoryActors.Investigator,
                null,
                clock.UtcNow);
            await database.SaveChangesAsync(cancellationToken);
            return Results.Ok(new { claim.Id, claim.Status });
        });

        api.MapPost("/claims/{id:int}/resolve", async (
            int id,
            ResolveClaimRequest request,
            ClaimsDbContext database,
            InsurerClock clock,
            CancellationToken cancellationToken) =>
        {
            if (!ClaimOutcomes.IsValid(request.Outcome) || string.IsNullOrWhiteSpace(request.Notes))
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    [nameof(request.Outcome)] = ClaimOutcomes.IsValid(request.Outcome)
                        ? ["Add investigator notes before resolving the claim."]
                        : ["Choose Approved, Rejected, or Withdrawn."]
                });
            }

            var claim = await database.Claims.FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
            if (claim is null)
            {
                return Results.NotFound(new ApiError("Claim not found."));
            }

            if (!ClaimStates.IsActive(claim.Status))
            {
                return Results.Conflict(new ApiError("The claim is already resolved."));
            }

            var statusBeforeResolution = claim.Status;
            claim.Status = ClaimStates.Resolved;
            claim.ResolutionOutcome = request.Outcome;
            claim.ResolutionNotes = request.Notes.Trim();
            claim.ResolvedAt = clock.UtcNow;
            ClaimHistory.Record(
                claim,
                statusBeforeResolution,
                claim.Status,
                HistoryActions.Resolved,
                HistoryActors.Investigator,
                $"{request.Outcome}: {claim.ResolutionNotes}",
                claim.ResolvedAt.Value);
            await database.SaveChangesAsync(cancellationToken);
            return Results.Ok(new { claim.Id, claim.Status, claim.ResolutionOutcome });
        });

        api.MapPost("/claims/{id:int}/justification-review", async (
            int id,
            JustificationReviewRequest request,
            ClaimsDbContext database,
            FraudScoringService scoring,
            InsurerClock clock,
            CancellationToken cancellationToken) =>
        {
            if (string.IsNullOrWhiteSpace(request.Notes))
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    [nameof(request.Notes)] = ["Add a reason for the review decision."]
                });
            }

            var claim = await database.Claims
                .Include(item => item.FraudFlags)
                .Include(item => item.AssignedInvestigator)
                .FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
            if (claim is null)
            {
                return Results.NotFound(new ApiError("Claim not found."));
            }

            if (!ClaimStates.IsActive(claim.Status))
            {
                return Results.Conflict(new ApiError(ResolvedClaimMessage));
            }

            if (request.Accepted && string.IsNullOrWhiteSpace(claim.LateFilingReason))
            {
                return Results.Conflict(new ApiError("The claimant did not provide a late-filing justification."));
            }

            var reviewNotes = request.Notes.Trim();
            claim.LateJustificationReviewedAt = clock.UtcNow;
            claim.LateJustificationReviewNotes = reviewNotes;
            ClaimHistory.Record(
                claim,
                claim.Status,
                claim.Status,
                request.Accepted ? HistoryActions.JustificationAccepted : HistoryActions.JustificationNotAccepted,
                claim.AssignedInvestigator?.FullName ?? HistoryActors.Investigator,
                reviewNotes,
                clock.UtcNow);

            if (request.Accepted)
            {
                claim.LateJustificationAccepted = true;
                var lateFlag = claim.FraudFlags.FirstOrDefault(flag => flag.RuleId == "FD005" && !flag.IsCleared);
                if (lateFlag is not null)
                {
                    lateFlag.IsCleared = true;
                    lateFlag.ClearedBy = claim.AssignedInvestigator?.FullName ?? "Demo investigator";
                    lateFlag.ClearReason = request.Notes.Trim();
                    lateFlag.ClearedAt = clock.UtcNow;
                }

                claim.FraudScore = scoring.CalculateScore(claim.FraudFlags
                    .Where(flag => !flag.IsCleared)
                    .Select(flag => flag.Weight));
                claim.AnalysisCompletedAt = clock.UtcNow;
            }

            await database.SaveChangesAsync(cancellationToken);
            return Results.Ok(new { claim.Id, claim.FraudScore, claim.LateJustificationAccepted });
        });

        if (app.Environment.IsDevelopment())
        {
            api.MapPost("/demo/reset", async (
                DemoDataSeeder seeder,
                CancellationToken cancellationToken) =>
            {
                await seeder.ResetAsync(cancellationToken);
                return Results.Ok(new { message = "Synthetic demo data was reset." });
            });
        }
    }

    private static IQueryable<Claim> LoadClaims(ClaimsDbContext database) =>
        database.Claims
            .AsNoTracking()
            .Include(claim => claim.Policy)
                .ThenInclude(policy => policy.Policyholder)
            .Include(claim => claim.Policy)
                .ThenInclude(policy => policy.InsuredPerson)
            .Include(claim => claim.AssignedInvestigator)
            .Include(claim => claim.FraudFlags);

    private static async Task<Dictionary<int, string>> GetAlertStatuses(
        ClaimsDbContext database,
        IEnumerable<int> claimIds,
        CancellationToken cancellationToken)
    {
        var ids = claimIds.ToArray();
        var messages = await database.NotificationOutbox
            .AsNoTracking()
            .Where(message => ids.Contains(message.ClaimId))
            .Select(message => new { message.ClaimId, message.CreatedAt, message.PublishedAt })
            .ToListAsync(cancellationToken);
        return messages
            .GroupBy(message => message.ClaimId)
            .ToDictionary(
                group => group.Key,
                group => group.OrderByDescending(message => message.CreatedAt).First().PublishedAt is null
                    ? "Queued for email"
                    : "Published to email service");
    }

    private static ClaimSummaryDto ToSummary(
        Claim claim,
        IReadOnlyDictionary<int, string> alertStatuses,
        FraudRulesOptions rules)
    {
        var alertStatus = alertStatuses.TryGetValue(claim.Id, out var status)
            ? status
            : claim.FraudScore > FraudAssessment.HighRiskThreshold
                ? "Seeded demo: alert not sent"
                : "Not required";

        return new ClaimSummaryDto(
            claim.Id,
            claim.Reference,
            claim.Policy.PolicyNumber,
            claim.Policy.PolicyType,
            claim.ClaimType,
            claim.NatureOfClaim,
            claim.ClaimantName,
            claim.IncidentLocation,
            claim.IncidentDate,
            claim.IncidentTime,
            claim.SubmittedAt,
            claim.FraudScore,
            claim.Status,
            claim.ResolutionOutcome,
            claim.AssignedInvestigator?.FullName,
            alertStatus,
            claim.FraudFlags.OrderBy(flag => flag.RuleId)
                .Select(flag => new FraudFlagDto(
                    flag.RuleId,
                    rules.NameFor(flag.RuleId),
                    flag.Weight,
                    flag.Severity ?? rules.Find(flag.RuleId)?.Severity,
                    flag.Action ?? rules.Find(flag.RuleId)?.Action,
                    flag.Reason,
                    flag.IsCleared))
                .ToArray());
    }

    private static bool IsAllowedTransition(string current, string requested) =>
        (current, requested) switch
        {
            (ClaimStates.Submitted, ClaimStates.UnderInvestigation) => true,
            (ClaimStates.QueuedForInvestigation, ClaimStates.UnderInvestigation) => true,
            (ClaimStates.UnderInvestigation, ClaimStates.AwaitingInformation) => true,
            (ClaimStates.AwaitingInformation, ClaimStates.UnderInvestigation) => true,
            _ => false
        };
}
