namespace ClaimsFraud.Api.Services;

public sealed class InsurerClock(TimeProvider timeProvider, IConfiguration configuration)
{
    private readonly TimeZoneInfo _timeZone =
        TimeZoneInfo.FindSystemTimeZoneById(configuration["BusinessHours:TimeZoneId"] ?? "Asia/Kolkata");

    public DateTimeOffset UtcNow => timeProvider.GetUtcNow();

    public DateOnly Today =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(UtcNow, _timeZone).DateTime);

    public DateOnly DateOf(DateTimeOffset value) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(value, _timeZone).DateTime);

    public int DaysBetween(DateOnly earlierDate, DateOnly laterDate) =>
        laterDate.DayNumber - earlierDate.DayNumber;
}
