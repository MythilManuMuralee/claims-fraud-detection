using System.Globalization;
using System.Text.RegularExpressions;
using ClaimsFraud.Api.Models;

namespace ClaimsFraud.Api.Services;

public sealed record ValidatedClaimForm(
    DateOnly IncidentDate,
    TimeOnly? IncidentTime,
    decimal RequestedAmount,
    int? InjuredPersonAge,
    decimal? GpsLatitude,
    decimal? GpsLongitude);

/// <summary>Error messages taken verbatim from the brief's validation table.</summary>
public static class ValidationMessages
{
    public const string PolicyNumber = "Invalid or inactive policy number.";
    public const string PolicyType = "Policy type mismatch with selected policy.";
    public const string ClaimType = "Selected claim type is not applicable for this policy.";
    public const string IncidentDate = "Incident date must be within the policy period and not in the future.";
    public const string IncidentTime = "Invalid time format. Use HH:mm.";
    public const string Location = "Enter a valid location.";
    public const string Description = "Please provide a valid, detailed description of the incident.";
    public const string ThirdParty = "Please enter third party details.";
    public const string PoliceReportDetails = "Police report details are mandatory if you selected 'Yes'.";
    public const string PoliceReportNumber = "Invalid police report number.";
    public const string PoliceStation = "Invalid police station name.";
    public const string Injury = "Injury details are required.";
    public const string ClaimantName = "Enter a valid name without numbers or symbols.";
    public const string Relationship = "Select a valid relationship.";
    public const string Email = "Enter a valid email address.";
    public const string Phone = "Enter a valid mobile number.";
    public const string Declaration = "You must accept the declaration to proceed.";
    public const string OtpInvalid = "Enter the current one-time code sent to the claimant email.";
    public const string OtpTooManyAttempts = "Too many incorrect attempts. Request a new code.";
}

public sealed class ClaimFormValidator(IEmailDomainResolver? emailDomainResolver = null)
{
    /// <summary>Largest value that fits the decimal(18,2) RequestedAmount column.</summary>
    public const decimal MaximumRequestedAmount = 9_999_999_999_999_999.99m;

    private static readonly Regex PolicyNumberPattern = new("^[A-Za-z0-9]{10,15}$", RegexOptions.Compiled);
    private static readonly Regex ReportNumberPattern = new("^[A-Za-z0-9]{5,20}$", RegexOptions.Compiled);
    private static readonly Regex AlphabeticNamePattern = new("^[\\p{L} ]+$", RegexOptions.Compiled);
    private static readonly Regex LocationPattern = new("^[\\p{L} .'\\-]{2,100}$", RegexOptions.Compiled);
    private static readonly Regex PhonePattern = new("^[6-9]\\d{9}$", RegexOptions.Compiled);
    private static readonly HashSet<string> Relationships = new(StringComparer.OrdinalIgnoreCase)
    {
        "Self", "Spouse", "Child", "Parent", "Other"
    };
    private static readonly IReadOnlyDictionary<string, HashSet<string>> AllowedNatures =
        new Dictionary<string, HashSet<string>>(StringComparer.OrdinalIgnoreCase)
        {
            ["Auto"] = new HashSet<string>(["Accident", "Theft"], StringComparer.OrdinalIgnoreCase),
            ["Health"] = new HashSet<string>(["Medical", "Accident"], StringComparer.OrdinalIgnoreCase),
            ["Home"] = new HashSet<string>(["Property Damage", "Theft", "Natural Disaster"], StringComparer.OrdinalIgnoreCase)
        };

    public Dictionary<string, string[]> Validate(
        ClaimSubmissionForm form,
        Policy policy,
        DateOnly todayInInsurerTime,
        out ValidatedClaimForm? validated)
    {
        var errors = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
        validated = null;

        void Add(string field, string message)
        {
            if (!errors.TryGetValue(field, out var messages))
            {
                messages = [];
                errors[field] = messages;
            }

            messages.Add(message);
        }

        var policyNumber = form.PolicyNumber?.Trim() ?? string.Empty;
        if (!PolicyNumberPattern.IsMatch(policyNumber)
            || !policy.IsActive
            || todayInInsurerTime < policy.StartDate
            || todayInInsurerTime > policy.EndDate)
        {
            Add(nameof(form.PolicyNumber), ValidationMessages.PolicyNumber);
        }

        if (!string.Equals(form.PolicyType?.Trim(), policy.PolicyType, StringComparison.OrdinalIgnoreCase))
        {
            Add(nameof(form.PolicyType), ValidationMessages.PolicyType);
        }

        var claimType = form.ClaimType?.Trim() ?? string.Empty;
        if (!policy.AllowedClaimTypes.Any(type => string.Equals(type.Name, claimType, StringComparison.OrdinalIgnoreCase)))
        {
            Add(nameof(form.ClaimType), ValidationMessages.ClaimType);
        }

        var natureOfClaim = form.NatureOfClaim?.Trim() ?? string.Empty;
        if (!AllowedNatures.TryGetValue(policy.PolicyType, out var allowedNatures)
            || !allowedNatures.Contains(natureOfClaim))
        {
            Add(nameof(form.NatureOfClaim), "Nature of claim is not allowed for the selected policy type.");
        }

        // Strictly before today; on or after the policy start date and on or before its end date.
        var incidentDate = ParseIncidentDate(form.IncidentDate);
        if (incidentDate is null
            || incidentDate.Value >= todayInInsurerTime
            || incidentDate.Value < policy.StartDate
            || incidentDate.Value > policy.EndDate)
        {
            Add(nameof(form.IncidentDate), ValidationMessages.IncidentDate);
        }

        TimeOnly? incidentTime = null;
        if (!string.IsNullOrWhiteSpace(form.IncidentTime))
        {
            if (!TimeOnly.TryParseExact(form.IncidentTime.Trim(), "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedTime))
            {
                Add(nameof(form.IncidentTime), ValidationMessages.IncidentTime);
            }
            else
            {
                incidentTime = parsedTime;
            }
        }

        var location = form.IncidentLocation?.Trim() ?? string.Empty;
        if (!LocationPattern.IsMatch(location) || location.Count(char.IsLetter) < 2)
        {
            Add(nameof(form.IncidentLocation), ValidationMessages.Location);
        }

        if (!IsValidDescription(form.IncidentDescription?.Trim() ?? string.Empty))
        {
            Add(nameof(form.IncidentDescription), ValidationMessages.Description);
        }

        if (form.ThirdPartyInvolved)
        {
            if (string.IsNullOrWhiteSpace(form.ThirdPartyName))
            {
                Add(nameof(form.ThirdPartyName), ValidationMessages.ThirdParty);
            }

            if (string.IsNullOrWhiteSpace(form.ThirdPartyContact))
            {
                Add(nameof(form.ThirdPartyContact), ValidationMessages.ThirdParty);
            }

            if (!form.PoliceReportFiled)
            {
                Add(nameof(form.PoliceReportFiled), "A police report is required when a third party is involved.");
            }
        }

        if (form.PoliceReportFiled)
        {
            var reportNumber = form.PoliceReportNumber?.Trim() ?? string.Empty;
            if (reportNumber.Length == 0)
            {
                Add(nameof(form.PoliceReportNumber), ValidationMessages.PoliceReportDetails);
            }
            else if (!ReportNumberPattern.IsMatch(reportNumber))
            {
                Add(nameof(form.PoliceReportNumber), ValidationMessages.PoliceReportNumber);
            }

            var station = form.PoliceStationName?.Trim() ?? string.Empty;
            if (station.Length == 0)
            {
                Add(nameof(form.PoliceStationName), ValidationMessages.PoliceReportDetails);
            }
            else if (!AlphabeticNamePattern.IsMatch(station) || station.Count(char.IsLetter) < 3)
            {
                Add(nameof(form.PoliceStationName), ValidationMessages.PoliceStation);
            }
        }

        if (form.InjuryOrDeathInvolved)
        {
            if (string.IsNullOrWhiteSpace(form.InjuredPersonName))
            {
                Add(nameof(form.InjuredPersonName), ValidationMessages.Injury);
            }

            if (string.IsNullOrWhiteSpace(form.InjuryType))
            {
                Add(nameof(form.InjuryType), ValidationMessages.Injury);
            }
        }

        int? injuredPersonAge = null;
        if (!string.IsNullOrWhiteSpace(form.InjuredPersonAge))
        {
            if (!int.TryParse(form.InjuredPersonAge, NumberStyles.None, CultureInfo.InvariantCulture, out var age) || age is < 0 or > 120)
            {
                Add(nameof(form.InjuredPersonAge), "Enter a valid age from 0 to 120.");
            }
            else
            {
                injuredPersonAge = age;
            }
        }

        if (string.Equals(policy.PolicyType, "Auto", StringComparison.OrdinalIgnoreCase))
        {
            if (string.IsNullOrWhiteSpace(form.DriverLicenseNumber))
            {
                Add(nameof(form.DriverLicenseNumber), "Driver license details are required for an auto claim.");
            }

            if (string.IsNullOrWhiteSpace(form.VehicleRegistration))
            {
                Add(nameof(form.VehicleRegistration), "Vehicle registration is required for an auto claim.");
            }
        }

        var claimantName = form.ClaimantIsPolicyholder ? policy.Policyholder.FullName : form.ClaimantName?.Trim() ?? string.Empty;
        if (claimantName.Length is < 2 or > 100 || !AlphabeticNamePattern.IsMatch(claimantName))
        {
            Add(nameof(form.ClaimantName), ValidationMessages.ClaimantName);
        }

        var relationship = form.ClaimantIsPolicyholder ? "Self" : form.ClaimantRelationship?.Trim() ?? string.Empty;
        if (!Relationships.Contains(relationship))
        {
            Add(nameof(form.ClaimantRelationship), ValidationMessages.Relationship);
        }

        if (!EmailAddressRules.IsValid(form.ClaimantEmail, emailDomainResolver))
        {
            Add(nameof(form.ClaimantEmail), ValidationMessages.Email);
        }

        var phone = form.ClaimantPhone?.Trim() ?? string.Empty;
        if (!PhonePattern.IsMatch(phone) || phone.Distinct().Count() == 1)
        {
            Add(nameof(form.ClaimantPhone), ValidationMessages.Phone);
        }

        if (!decimal.TryParse(form.RequestedAmount, NumberStyles.Number, CultureInfo.InvariantCulture, out var requestedAmount)
            || requestedAmount <= 0)
        {
            Add(nameof(form.RequestedAmount), "Requested amount must be a positive number.");
        }
        else if (requestedAmount > MaximumRequestedAmount)
        {
            Add(nameof(form.RequestedAmount), "Requested amount is too large.");
        }

        if (!form.AccuracyConfirmed)
        {
            Add(nameof(form.AccuracyConfirmed), ValidationMessages.Declaration);
        }

        if (!form.DataSharingConsent)
        {
            Add(nameof(form.DataSharingConsent), ValidationMessages.Declaration);
        }

        var latitude = ParseOptionalDecimal(form.GpsLatitude, nameof(form.GpsLatitude), Add);
        var longitude = ParseOptionalDecimal(form.GpsLongitude, nameof(form.GpsLongitude), Add);
        if ((latitude.HasValue && !longitude.HasValue) || (!latitude.HasValue && longitude.HasValue))
        {
            Add(nameof(form.GpsLatitude), "Provide both GPS coordinates or leave both blank.");
        }
        else if (latitude is < -90 or > 90 || longitude is < -180 or > 180)
        {
            Add(nameof(form.GpsLatitude), "GPS coordinates are outside the valid range.");
        }

        if (errors.Count == 0 && incidentDate.HasValue)
        {
            validated = new ValidatedClaimForm(incidentDate.Value, incidentTime, requestedAmount, injuredPersonAge, latitude, longitude);
        }

        return errors.ToDictionary(pair => pair.Key, pair => pair.Value.ToArray(), StringComparer.OrdinalIgnoreCase);
    }

    /// <summary>
    /// 15-500 characters, not written only in uppercase, and meaningful: at least three words that
    /// contain letters, at least two different words, and at least three different letters (so a single
    /// repeated character or token is rejected).
    /// </summary>
    internal static bool IsValidDescription(string description)
    {
        if (description.Length is < 15 or > 500)
        {
            return false;
        }

        var letters = description.Where(char.IsLetter).ToArray();
        if (letters.Length > 0 && letters.All(char.IsUpper))
        {
            return false;
        }

        var words = description
            .Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)
            .Where(word => word.Any(char.IsLetter))
            .ToArray();
        return words.Length >= 3
            && words.Select(word => word.ToLowerInvariant()).Distinct().Count() >= 2
            && letters.Select(char.ToLowerInvariant).Distinct().Count() >= 3;
    }

    private static DateOnly? ParseIncidentDate(string? value) =>
        DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date)
            ? date
            : null;

    private static decimal? ParseOptionalDecimal(
        string? value,
        string field,
        Action<string, string> addError)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        if (!decimal.TryParse(value, NumberStyles.Number, CultureInfo.InvariantCulture, out var parsed))
        {
            addError(field, "Enter a valid GPS coordinate.");
            return null;
        }

        return parsed;
    }
}
