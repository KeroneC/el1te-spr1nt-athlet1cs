using System.Globalization;
using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;
using El1teSpr1ntTrack.Core.Entities;
using El1teSpr1ntTrack.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace El1teSpr1ntTrack.Api.Controllers.Registration;

public enum RegistrationExport { AauMembership, AthleticRoster }

public static class RegistrationToolsRules
{
    public static string EmailSubject(string subject, bool booster) => booster ? $"[El1te Boosters] {subject}" : subject;

    public static string EmailBody(string body, bool booster) => body +
        (booster ? "\n\nEl1te Boosters" : "\n\nEl1te Spr1nt Athlet1cs · Current-season club update");

    public static string? EmailClientDraft(string subject, string body, string[] recipients, bool simulated)
    {
        // Some mail clients split the decoded BCC field themselves. Leave unusual
        // quoted mailboxes and list separators to the portal's per-address sender.
        if (recipients.Length is < 1 or > 20 || recipients.Any(x => x.Any(c => c > 127 || char.IsWhiteSpace(c) || char.IsControl(c) ||
                c is ',' or ';' or '"' or '\\') || NormalizeEmail(x) is null) ||
            (simulated && recipients.Any(x => !x.EndsWith(".test", StringComparison.OrdinalIgnoreCase))))
            return null;
        var bcc = string.Join(',', recipients.Select(Uri.EscapeDataString));
        var uri = $"mailto:?bcc={bcc}&subject={Uri.EscapeDataString(subject)}&body={Uri.EscapeDataString(body.ReplaceLineEndings("\r\n"))}";
        return uri.Length <= 1800 ? uri : null;
    }

    public const string EmailEnabledKey = "RegistrationTools:EnableMemberEmail";
    public const string RosterEmailEnabledKey = "RegistrationTools:EnableRegistrationRosterEmail";
    public const string ExportEnabledKey = "RegistrationTools:EnableAauExports";

    public static IQueryable<RegistrationSubmission> Enrolled(IQueryable<RegistrationSubmission> records, int year)
        => records.Where(x => x.SeasonYear == year && x.Status == IntakeStatus.Enrolled && x.DuplicateOfId == null);

    public static async Task<string[]> Audience(IQueryable<RegistrationSubmission> records, int year, CancellationToken token)
    {
        var addresses = await Enrolled(records, year).AsNoTracking().Select(x => x.GuardianEmail).ToArrayAsync(token);
        return addresses.Select(NormalizeEmail).OfType<string>().Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
    }

    public static string? NormalizeEmail(string? input)
    {
        var address = input?.Trim();
        return address is { Length: > 0 and <= 254 } && !address.Any(char.IsControl) &&
            MailAddress.TryCreate(address, out var parsed) && address == parsed.Address
            ? address.ToLowerInvariant() : null;
    }

    public static string AudienceDigest(IEnumerable<string> addresses)
        => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join('\n', addresses))));

    public static async Task<string[]> RosterAudience(El1teDbContext db, int year, CancellationToken token)
    {
        var guardianPairs = await Roster(db.RegistrationSubmissions.AsNoTracking(), year)
            .Select(x => new { x.GuardianEmail, x.SecondaryGuardianEmail }).ToArrayAsync(token);
        var suppressed = await SuppressedAddresses(db, token);
        return guardianPairs.SelectMany(x => new[] { x.GuardianEmail, x.SecondaryGuardianEmail })
            .Select(NormalizeEmail).OfType<string>().Where(x => !suppressed.Contains(x))
            .Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
    }

    public static async Task<HashSet<string>> SuppressedAddresses(El1teDbContext db, CancellationToken token)
    {
        // Preserve previously recorded opt-outs; archived import rows never contribute recipients.
        var addresses = await db.ClubRosterContacts.AsNoTracking().Where(x => x.Suppressed).Select(x => x.Email).ToArrayAsync(token);
        return addresses.Select(NormalizeEmail).OfType<string>().ToHashSet(StringComparer.Ordinal);
    }

    public static IQueryable<RegistrationSubmission> Roster(IQueryable<RegistrationSubmission> records, int year) =>
        records.Where(x => x.SeasonYear == year && x.DuplicateOfId == null && x.Status != IntakeStatus.Closed &&
            x.Status != IntakeStatus.NotInterested && (x.Status == IntakeStatus.Enrolled ||
            x.Kind == IntakeKind.Application && x.AddedToGameChanger));

    public static bool IsRosterMember(RegistrationSubmission item) => item.DuplicateOfId == null &&
        item.Status is not (IntakeStatus.Closed or IntakeStatus.NotInterested) &&
        (item.Status == IntakeStatus.Enrolled || item.Kind == IntakeKind.Application && item.AddedToGameChanger);

    public static string[] Columns(RegistrationExport kind) => kind == RegistrationExport.AthleticRoster
        ? ["First Name", "Last Name", "Gender", "Grade", "DOB"]
        : ["First Name", "Last Name", "Date of Birth", "Gender", "Street Address", "Address Line 2", "City", "State", "ZIP", "Guardian Email", "Guardian Phone"];

    private static string FormatDob(DateOnly? dob) => dob?.ToString("MM/dd/yyyy", CultureInfo.InvariantCulture) ?? "";

    public static (string[] Values, string[] Missing) ExportRow(RegistrationSubmission item, RegistrationExport kind)
    {
        var first = item.AthleteFirstName.Trim();
        var last = item.AthleteLastName?.Trim() ?? "";
        var gender = item.Gender switch { "Female" => "F", "Male" => "M", _ => "" };
        var dob = FormatDob(item.DateOfBirth);
        var grade = int.TryParse(item.SchoolGrade, NumberStyles.None, CultureInfo.InvariantCulture, out var level) && level is >= 1 and <= 12
            ? level.ToString(CultureInfo.InvariantCulture) : item.SchoolGrade == "K" ? "0" : "";
        string[] values = kind == RegistrationExport.AthleticRoster
            ? [first, last, gender, grade, dob]
            : [first, last, dob, gender, item.StreetAddress ?? "", item.AddressLine2 ?? "", item.City ?? "",
                item.State ?? "", item.PostalCode ?? "", NormalizeEmail(item.GuardianEmail) ?? "", item.GuardianPhone ?? ""];
        var headers = Columns(kind);
        var missing = values.Select((value, index) => (value, index))
            .Where(x => x.value.Any(char.IsControl) || (string.IsNullOrWhiteSpace(x.value) && headers[x.index] != "Address Line 2") ||
                (kind == RegistrationExport.AthleticRoster && IsFormula(x.value)))
            .Select(x => headers[x.index]).ToList();
        if (kind == RegistrationExport.AthleticRoster && (!item.CompetitionReady || item.Transfer == TransferStatus.NeedsReview))
            missing.Add("Competition readiness");
        return (values, [.. missing]);
    }

    private static bool IsFormula(string value)
        => value.TrimStart() is { Length: > 0 } trimmed && trimmed[0] is '=' or '+' or '-' or '@';

    public static string CsvField(string value)
        => "\"" + (IsFormula(value) ? "'" : "") + value.Replace("\"", "\"\"") + "\"";
}
