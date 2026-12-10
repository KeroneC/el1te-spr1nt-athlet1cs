using System.Data;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
using El1teSpr1ntTrack.Api.Authorization;
using El1teSpr1ntTrack.Application.Interfaces;
using El1teSpr1ntTrack.Core.Entities;
using El1teSpr1ntTrack.Infrastructure.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace El1teSpr1ntTrack.Api.Controllers.Registration;

[ApiController, Authorize(Policy = CmsAdminAuthorization.PolicyName)]
[Route("api/admin/club")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[RequestSizeLimit(160_000)]
public sealed class ClubRosterController(El1teDbContext db, IClock clock) : ControllerBase
{
    private Guid Actor => Guid.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);
    public sealed record ContactInput(string? AthleteKey, string? AthleteName, string? ContactName, string? Email,
        string? RegistrationReference = null);
    public sealed record ImportRequest(int Year, ContactInput?[]? Contacts, bool Confirmed = false, string? Preview = null);
    public sealed record ContactChange(Guid Id, bool Active, bool Suppressed);
    private sealed record Candidate(string AthleteKey, string AthleteName, string ContactName, string Email, Guid? RegistrationId);
    private static string Clean(string? value, int limit) => (value ?? "").Trim() is var result &&
        result.Length <= limit && !result.Any(char.IsControl) ? result : "";
    private static ProblemDetails Error(string message) => new() { Title = message, Detail = message };
    private IQueryable<ClubRosterContact> SeasonContacts(int year) => db.ClubRosterContacts.Where(x => x.SeasonYear == year);

    [HttpGet("roster")]
    public async Task<IActionResult> Roster([FromQuery] int? year, CancellationToken token)
    {
        var seasons = await db.RegistrationSeasons.AsNoTracking().Where(x => x.PurgedAtUtc == null ||
                db.ClubRosterContacts.Any(contact => contact.SeasonYear == x.Year))
            .OrderByDescending(x => x.Year).Select(x => new {x.Year, x.Title}).ToListAsync(token);
        year ??= seasons.FirstOrDefault()?.Year;
        var contacts = await db.ClubRosterContacts.AsNoTracking().Where(x => x.SeasonYear == year)
            .OrderBy(x => x.AthleteName).ThenBy(x => x.ContactName).Take(1000)
            .Select(x => new { x.Id, x.AthleteKey, x.AthleteName, x.ContactName, x.Email, x.Active, x.Suppressed }).ToListAsync(token);
        return Ok(new { seasons, year, contacts });
    }

    [HttpPost("import-preview")]
    public Task<IActionResult> Preview(ImportRequest request, CancellationToken token) => Import(request, false, token);

    [HttpPost("import-confirm")]
    public Task<IActionResult> Confirm(ImportRequest request, CancellationToken token) => Import(request, true, token);

    private async Task<IActionResult> Import(ImportRequest request, bool save, CancellationToken token)
    {
        if (request.Contacts is not { Length: > 0 and <= 500 } rows)
            return BadRequest(Error("Provide 1–500 verified contact rows."));
        await using var transaction = save ? await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, token) : null;
        var season = save ? await RegistrationDatabase.LockSeason(db, request.Year, token) :
            await db.RegistrationSeasons.AsNoTracking().SingleOrDefaultAsync(x => x.Year == request.Year, token);
        if (season is null || season.PurgedAtUtc != null || IntakeRules.HasEnded(season, IntakeRules.LocalDate(clock.UtcNow)))
            return Conflict(Error("Choose a season that has not ended or been closed out."));
        var existing = await SeasonContacts(request.Year).ToListAsync(token);
        var candidates = new List<Candidate>();
        var issues = new List<object>();
        var keys = new HashSet<(string, string)>();
        for (var index = 0; index < rows.Length; index++)
        {
            var row = rows[index];
            if (row is null)
            {
                issues.Add(new { row = index + 1, message = "Contact row is missing." });
                continue;
            }
            var key = Clean(row.AthleteKey, 100).ToLowerInvariant();
            var athlete = Clean(row.AthleteName, 160);
            var contact = Clean(row.ContactName, 160);
            var email = RegistrationToolsRules.NormalizeEmail(row.Email);
            var reference = Clean(row.RegistrationReference, 20).ToUpperInvariant();
            var staff = string.IsNullOrWhiteSpace(row.AthleteKey) && string.IsNullOrWhiteSpace(row.AthleteName);
            if (email is null || contact.Length == 0 || !staff && (key.Length == 0 || athlete.Length == 0) ||
                staff && !string.IsNullOrWhiteSpace(row.RegistrationReference) || !keys.Add((key, email)))
            {
                issues.Add(new { row = index + 1, message = "Missing or invalid data, email, or repeated contact relationship." });
                continue;
            }
            Guid? registrationId = null;
            if (!string.IsNullOrWhiteSpace(row.RegistrationReference))
            {
                registrationId = await db.RegistrationSubmissions.AsNoTracking().Where(x => x.SeasonYear == request.Year &&
                    x.DuplicateOfId == null && x.ReceiptReference == reference).Select(x => (Guid?)x.Id).SingleOrDefaultAsync(token);
                if (registrationId is null)
                {
                    issues.Add(new { row = index + 1, message = "The registration reference is missing, a duplicate, or not in this season." });
                    continue;
                }
            }
            if (!staff && (existing.Any(x => x.AthleteKey == key && x.AthleteName != athlete) ||
                candidates.Any(x => x.AthleteKey == key && x.AthleteName != athlete)))
            {
                issues.Add(new { row = index + 1, message = "This athlete key was already used for a different name. Verify the source roster." });
                continue;
            }
            candidates.Add(new(key, athlete, contact, email, registrationId));
        }
        var fingerprint = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new
        {
            actor = Actor, year = request.Year, candidates, existing = existing.OrderBy(x => x.Id)
                .Select(x => new { x.Id, x.AthleteKey, x.Email, x.AthleteName, x.ContactName, x.RegistrationId, x.Active, x.Suppressed })
        })));
        var matches = candidates.Count(c => existing.Any(x => x.AthleteKey == c.AthleteKey && x.Email == c.Email));
        if (!save) return Ok(new { preview = fingerprint, additions = candidates.Count - matches, matches, issues });
        if (!request.Confirmed || request.Preview != fingerprint || issues.Count > 0)
            return Conflict(Error("Review a clean preview and confirm the verified roster before saving."));
        var audienceMightChange = candidates.Count != matches;
        foreach (var candidate in candidates)
        {
            var match = existing.SingleOrDefault(x => x.AthleteKey == candidate.AthleteKey && x.Email == candidate.Email);
            if (match is null)
            {
                match = new() { SeasonYear = request.Year, AthleteKey = candidate.AthleteKey, Email = candidate.Email };
                db.ClubRosterContacts.Add(match);
            }
            match.AthleteName = candidate.AthleteName;
            match.ContactName = candidate.ContactName;
            audienceMightChange |= candidate.RegistrationId != null && candidate.RegistrationId != match.RegistrationId;
            match.RegistrationId = candidate.RegistrationId ?? match.RegistrationId;
            match.VerifiedById = Actor;
            match.VerifiedAtUtc = clock.UtcNow;
        }
        if (audienceMightChange) season.RosterRevision = Guid.NewGuid();
        db.AdminActivityLogs.Add(new() { ActorUserId = Actor, TargetType = "ClubRoster", CreatedAt = clock.UtcNow,
            Action = "ClubRosterImported", Summary = $"Verified season {request.Year} import: {candidates.Count - matches} new and {matches} existing relationships." });
        await db.SaveChangesAsync(token);
        await transaction!.CommitAsync(token);
        return Ok(new { additions = candidates.Count - matches, matches });
    }

    [HttpPut("roster-contact")]
    public async Task<IActionResult> ChangeContact(ContactChange request, CancellationToken token)
    {
        var year = await db.ClubRosterContacts.Where(x => x.Id == request.Id).Select(x => (int?)x.SeasonYear).SingleOrDefaultAsync(token);
        if (year is null) return NotFound();
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, token);
        var season = await RegistrationDatabase.LockSeason(db, year.Value, token);
        if (season is null) return NotFound();
        var item = await db.ClubRosterContacts.SingleOrDefaultAsync(x => x.Id == request.Id, token);
        if (item is null) return NotFound();
        if (item.Active == request.Active && item.Suppressed == request.Suppressed) return NoContent();
        item.Active = request.Active;
        item.Suppressed = request.Suppressed;
        season.RosterRevision = Guid.NewGuid();
        item.VerifiedById = Actor;
        item.VerifiedAtUtc = clock.UtcNow;
        db.AdminActivityLogs.Add(new() { ActorUserId = Actor, TargetId = item.Id, TargetType = "ClubRoster", CreatedAt = clock.UtcNow,
            Action = "ClubRosterEligibilityChanged", Summary = "Roster or email eligibility updated." });
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        return NoContent();
    }
}
