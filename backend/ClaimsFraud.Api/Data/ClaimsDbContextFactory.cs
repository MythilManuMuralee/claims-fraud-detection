using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace ClaimsFraud.Api.Data;

/// <summary>Lets `dotnet ef` create the context without running the web host (no seeding, no Dapr).</summary>
public sealed class ClaimsDbContextFactory : IDesignTimeDbContextFactory<ClaimsDbContext>
{
    public ClaimsDbContext CreateDbContext(string[] args)
    {
        var connection = Environment.GetEnvironmentVariable("ConnectionStrings__Claims")
            ?? "Server=localhost\\SQLEXPRESS;Database=ClaimsFraudDemo;Trusted_Connection=True;TrustServerCertificate=True;MultipleActiveResultSets=true";
        var options = new DbContextOptionsBuilder<ClaimsDbContext>().UseSqlServer(connection).Options;
        return new ClaimsDbContext(options);
    }
}
