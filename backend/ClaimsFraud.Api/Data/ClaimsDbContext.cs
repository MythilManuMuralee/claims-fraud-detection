using ClaimsFraud.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace ClaimsFraud.Api.Data;

public sealed class ClaimsDbContext(DbContextOptions<ClaimsDbContext> options) : DbContext(options)
{
    public DbSet<Policyholder> Policyholders => Set<Policyholder>();
    public DbSet<InsuredPerson> InsuredPeople => Set<InsuredPerson>();
    public DbSet<Policy> Policies => Set<Policy>();
    public DbSet<PolicyClaimType> PolicyClaimTypes => Set<PolicyClaimType>();
    public DbSet<Investigator> Investigators => Set<Investigator>();
    public DbSet<Claim> Claims => Set<Claim>();
    public DbSet<FraudFlag> FraudFlags => Set<FraudFlag>();
    public DbSet<ClaimDocument> ClaimDocuments => Set<ClaimDocument>();
    public DbSet<DuplicateAttempt> DuplicateAttempts => Set<DuplicateAttempt>();
    public DbSet<ClaimStatusHistory> ClaimStatusHistory => Set<ClaimStatusHistory>();
    public DbSet<NotificationOutboxMessage> NotificationOutbox => Set<NotificationOutboxMessage>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Policy>()
            .Property(policy => policy.PolicyNumber)
            .HasMaxLength(15);
        modelBuilder.Entity<Policy>().HasIndex(policy => policy.PolicyNumber).IsUnique();
        modelBuilder.Entity<Claim>()
            .Property(claim => claim.Reference)
            .HasMaxLength(40);
        modelBuilder.Entity<Claim>().HasIndex(claim => claim.Reference).IsUnique();
        modelBuilder.Entity<Claim>().HasIndex(claim => new { claim.PolicyId, claim.IncidentDate, claim.IncidentTime });
        modelBuilder.Entity<NotificationOutboxMessage>().HasIndex(message => message.EventId).IsUnique();

        modelBuilder.Entity<Policy>()
            .HasOne(policy => policy.Policyholder)
            .WithMany(holder => holder.Policies)
            .HasForeignKey(policy => policy.PolicyholderId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<Policy>()
            .HasOne(policy => policy.InsuredPerson)
            .WithMany(person => person.Policies)
            .HasForeignKey(policy => policy.InsuredPersonId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<Claim>()
            .HasOne(claim => claim.AssignedInvestigator)
            .WithMany()
            .HasForeignKey(claim => claim.AssignedInvestigatorId)
            .OnDelete(DeleteBehavior.SetNull);

        modelBuilder.Entity<DuplicateAttempt>()
            .HasOne(attempt => attempt.ExistingClaim)
            .WithMany(claim => claim.DuplicateAttempts)
            .HasForeignKey(attempt => attempt.ExistingClaimId)
            .OnDelete(DeleteBehavior.Cascade);

        // A claim must never disappear because its policy was deleted.
        modelBuilder.Entity<Policy>()
            .HasMany(policy => policy.Claims)
            .WithOne(claim => claim.Policy)
            .HasForeignKey(claim => claim.PolicyId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<ClaimStatusHistory>(history =>
        {
            history.ToTable("ClaimStatusHistory");
            history.Property(item => item.FromStatus).HasMaxLength(40);
            history.Property(item => item.ToStatus).HasMaxLength(40);
            history.Property(item => item.Action).HasMaxLength(80);
            history.Property(item => item.Actor).HasMaxLength(120);
            history.Property(item => item.Notes).HasMaxLength(1000);
            history.HasIndex(item => new { item.ClaimId, item.OccurredAt });
            history.HasOne(item => item.Claim)
                .WithMany(claim => claim.StatusHistory)
                .HasForeignKey(item => item.ClaimId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<Investigator>(investigator =>
        {
            investigator.Property(item => item.Username).HasMaxLength(50);
            investigator.Property(item => item.FullName).HasMaxLength(100);
            investigator.Property(item => item.Email).HasMaxLength(254);
            investigator.HasIndex(item => item.Username).IsUnique();
            investigator.HasIndex(item => item.Email).IsUnique();
        });

        modelBuilder.Entity<Claim>()
            .Property(claim => claim.RequestedAmount)
            .HasPrecision(18, 2);
        modelBuilder.Entity<Claim>()
            .Property(claim => claim.GpsLatitude)
            .HasPrecision(9, 6);
        modelBuilder.Entity<Claim>()
            .Property(claim => claim.GpsLongitude)
            .HasPrecision(9, 6);

        modelBuilder.Entity<FraudFlag>()
            .Property(flag => flag.Weight)
            .HasPrecision(4, 2);
        modelBuilder.Entity<FraudFlag>().Property(flag => flag.Severity).HasMaxLength(20);
        modelBuilder.Entity<FraudFlag>().Property(flag => flag.Action).HasMaxLength(60);

        modelBuilder.Entity<Policy>()
            .Property(policy => policy.SumInsured)
            .HasPrecision(18, 2);
    }
}
