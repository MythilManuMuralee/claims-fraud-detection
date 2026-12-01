namespace ClaimsFraud.Api.Services;

public static class FraudRulesRegistration
{
    /// <summary>
    /// Loads and validates Config/fraud-rules.json (or FraudRules:Path) while the services are being
    /// registered, so an unusable rule file stops the application at startup.
    /// </summary>
    public static IServiceCollection AddFraudRules(this IServiceCollection services, IConfiguration configuration)
    {
        var configured = configuration["FraudRules:Path"];
        var path = Path.Combine(AppContext.BaseDirectory, string.IsNullOrWhiteSpace(configured) ? Path.Combine("Config", "fraud-rules.json") : configured);
        var rules = FraudRulesOptions.Load(path);
        services.AddSingleton(rules);
        services.AddSingleton<FraudScoringService>();
        return services;
    }
}
