using System.Data;
using System.Security.Claims;
using El1teSpr1ntTrack.Api.Authorization;
using El1teSpr1ntTrack.Application.Interfaces;
using El1teSpr1ntTrack.Core.Entities;
using El1teSpr1ntTrack.Core.Enums;
using El1teSpr1ntTrack.Infrastructure.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace El1teSpr1ntTrack.Api.Controllers.Registration;

[ApiController, Authorize(Policy = CmsAdminAuthorization.PolicyName)]
[Route("api/admin/registration")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[RequestSizeLimit(8192)]
public sealed class RegistrationToolsController(El1teDbContext db, IClock clock, IConfiguration configuration) : ControllerBase
{
    private const int MaxAudience = 500;
    private const int MaxExport = 100;
    private Guid Actor => Guid.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);
    private bool EmailEnabled => configuration.GetValue<bool>(RegistrationToolsRules.EmailEnabledKey);
    private bool RosterEmailEnabled => configuration.GetValue<bool>(RegistrationToolsRules.RosterEmailEnabledKey);
    private bool ExportEnabled => configuration.GetValue<bool>(RegistrationToolsRules.ExportEnabledKey);
    private Task<bool> HasAccess(CancellationToken token) => db.Users.AsNoTracking()
        .AnyAsync(x => x.Id == Actor && x.RegistrationToolsAccess, token);
    private static ProblemDetails Error(string title) => new() { Title = title, Detail = title };

    private async Task<int?> ActiveYear(CancellationToken token)
    {
        var season = await db.RegistrationSeasons.AsNoTracking().Where(x => x.PurgedAtUtc == null)
            .OrderByDescending(x => x.Year).FirstOrDefaultAsync(token);
        var today = IntakeRules.LocalDate(clock.UtcNow);
        return season is not null && season.OpeningDate <= today && !IntakeRules.HasEnded(season, today) ? season.Year : null;
    }

    [HttpGet("tools")]
    public async Task<IActionResult> Tools(CancellationToken token)
    {
        var allowed = await HasAccess(token);
        if (!allowed && !User.IsInRole(nameof(UserRole.SuperAdmin))) return Forbid();
        return Ok(new { allowed, canManage = User.IsInRole(nameof(UserRole.SuperAdmin)),
            emailEnabled = allowed && EmailEnabled, exportEnabled = allowed && ExportEnabled, activeYear = await ActiveYear(token) });
    }

    [HttpGet("tools-team"), Authorize(Policy = CmsAdminAuthorization.SuperAdminPolicyName)]
    public async Task<IActionResult> Team(CancellationToken token) => Ok(await db.Users.AsNoTracking()
        .Where(x => x.IsActive && (x.Role == UserRole.Admin || x.Role == UserRole.SuperAdmin))
        .OrderBy(x => x.LastName).ThenBy(x => x.FirstName)
        .Select(x => new { x.Id, Name = x.FirstName + " " + x.LastName, Enabled = x.RegistrationToolsAccess }).ToListAsync(token));

    public sealed record AccessRequest(Guid Id, bool Enabled);

    [HttpPut("tools-team"), Authorize(Policy = CmsAdminAuthorization.SuperAdminPolicyName)]
    public async Task<IActionResult> SetAccess(AccessRequest request, CancellationToken token)
    {
        var user = await db.Users.SingleOrDefaultAsync(x => x.Id == request.Id && x.IsActive &&
            (x.Role == UserRole.Admin || x.Role == UserRole.SuperAdmin), token);
        if (user is null) return NotFound();
        if (user.RegistrationToolsAccess == request.Enabled) return NoContent();
        user.RegistrationToolsAccess = request.Enabled;
        Audit(request.Enabled ? "RegistrationToolsGranted" : "RegistrationToolsRevoked", user.Id, "Registration team access updated.");
        await db.SaveChangesAsync(token);
        return NoContent();
    }

    public sealed record PreviewRequest(string? Subject, string? Body);
    public sealed record SendRequest(Guid Id);

    [HttpPost("update-preview")]
    public async Task<IActionResult> PreviewUpdate(PreviewRequest request, CancellationToken token)
    {
        if (!await HasAccess(token) || !EmailEnabled) return Forbid();
        var year = await ActiveYear(token);
        if (year is null) return Conflict(Error("There is no current season for member updates."));
        var subject = request.Subject?.Trim() ?? "";
        var body = request.Body?.Trim() ?? "";
        if (subject.Length is < 1 or > 140 || subject.Any(char.IsControl) || body.Length is < 1 or > 3000 ||
            body.Any(c => char.IsControl(c) && c is not ('\t' or '\r' or '\n')))
            return BadRequest(Error("Enter a subject and a plain-text club update within the limits."));
        var recipients = RosterEmailEnabled ? await RegistrationToolsRules.RosterAudience(db, year.Value, token)
            : await RegistrationToolsRules.Audience(db.RegistrationSubmissions, year.Value, token);
        if (recipients.Length is 0 or > MaxAudience)
            return Conflict(Error("There are no valid recipients, or the audience exceeds the current sending limit."));
        var update = new RegistrationMemberUpdate { SeasonYear = year.Value, CreatedByUserId = Actor, CreatedAtUtc = clock.UtcNow,
            Subject = subject, Body = body, UsesClubRoster = RosterEmailEnabled, AudienceDigest = RegistrationToolsRules.AudienceDigest(recipients) };
        db.RegistrationMemberUpdates.Add(update);
        await db.SaveChangesAsync(token);
        return Ok(new { update.Id, update.SeasonYear, update.Subject, update.Body, count = recipients.Length });
    }

    [HttpPost("update-send")]
    public async Task<IActionResult> QueueUpdate(SendRequest request, CancellationToken token)
    {
        if (!await HasAccess(token) || !EmailEnabled) return Forbid();
        var updateYear = await db.RegistrationMemberUpdates.AsNoTracking().Where(x => x.Id == request.Id && x.CreatedByUserId == Actor && !x.IsBoosterAnnouncement)
            .Select(x => (int?)x.SeasonYear).SingleOrDefaultAsync(token);
        if (updateYear is null) return NotFound();
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, token);
        var season = await RegistrationDatabase.LockSeason(db, updateYear.Value, token);
        var update = await db.RegistrationMemberUpdates.SingleOrDefaultAsync(x => x.Id == request.Id, token);
        if (season is null || update is null) return NotFound();
        if (update.QueuedAtUtc is not null) return Ok(new { update.Id });
        if (await ActiveYear(token) != updateYear || clock.UtcNow - update.CreatedAtUtc > TimeSpan.FromMinutes(20))
            return Conflict(Error("This preview is no longer current. Preview the message again."));
        if (update.UsesClubRoster != RosterEmailEnabled) return Conflict(Error("The roster setting changed. Preview the update again."));
        var recipients = update.UsesClubRoster ? await RegistrationToolsRules.RosterAudience(db, update.SeasonYear, token)
            : await RegistrationToolsRules.Audience(db.RegistrationSubmissions, update.SeasonYear, token);
        if (update.AudienceDigest != RegistrationToolsRules.AudienceDigest(recipients))
            return Conflict(Error("The enrolled audience changed. Preview the new recipient count before sending."));
        var recent = clock.UtcNow.AddMinutes(-5);
        var equivalent = await db.RegistrationMemberUpdates.AsNoTracking().Where(x => x.SeasonYear == update.SeasonYear &&
            !x.IsBoosterAnnouncement && x.QueuedAtUtc >= recent && x.AudienceDigest == update.AudienceDigest && x.Subject == update.Subject && x.Body == update.Body)
            .Select(x => (Guid?)x.Id).FirstOrDefaultAsync(token);
        if (equivalent is { } existing) return Ok(new { id = existing });
        update.QueuedAtUtc = clock.UtcNow;
        // Delivery IDs are assigned before tracking; explicitly add new rows to the outbox.
        foreach (var email in recipients)
            db.RegistrationMemberDeliveries.Add(new() { UpdateId = update.Id, Recipient = email });
        Audit("RegistrationUpdateQueued", update.Id, $"Queued season {update.SeasonYear} update for {recipients.Length} addresses.");
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        return Ok(new { update.Id });
    }

    [HttpGet("updates")]
    public async Task<IActionResult> Updates(CancellationToken token)
    {
        if (!await HasAccess(token) || !EmailEnabled) return Forbid();
        var year = await ActiveYear(token);
        return Ok(await db.RegistrationMemberUpdates.AsNoTracking().Where(x => x.SeasonYear == year && !x.IsBoosterAnnouncement && x.QueuedAtUtc != null)
            .OrderByDescending(x => x.QueuedAtUtc).Take(15).Select(x => new
            {
                x.Id, x.Subject, x.QueuedAtUtc,
                queued = x.Deliveries.Count(d => d.State == RegistrationDeliveryState.Queued || d.State == RegistrationDeliveryState.Sending),
                accepted = x.Deliveries.Count(d => d.State == RegistrationDeliveryState.Accepted),
                needsReview = x.Deliveries.Count(d => d.State == RegistrationDeliveryState.NeedsReview),
                skipped = x.Deliveries.Count(d => d.State == RegistrationDeliveryState.Skipped)
            }).ToListAsync(token));
    }

    public sealed record ExportRequest(RegistrationExport Kind, Guid[]? Selected, bool GuardianAuthorizationVerified = false);

    [HttpPost("export-preview")]
    public Task<IActionResult> PreviewExport(ExportRequest request, CancellationToken token) => Export(request, false, token);

    [HttpPost("export-download")]
    public Task<IActionResult> DownloadExport(ExportRequest request, CancellationToken token) => Export(request, true, token);

    private async Task<IActionResult> Export(ExportRequest request, bool download, CancellationToken token)
    {
        if (!await HasAccess(token) || !ExportEnabled) return Forbid();
        if (!Enum.IsDefined(request.Kind)) return BadRequest(Error("Choose an export type."));
        var year = await ActiveYear(token);
        if (year is null) return Conflict(Error("There is no current season for exports."));
        var selected = request.Selected?.Distinct().ToArray() ?? [];
        if (download && (!request.GuardianAuthorizationVerified || selected.Length is < 1 or > MaxExport))
            return BadRequest(Error("Select up to 100 athletes and verify permission to share each record."));
        var query = RegistrationToolsRules.Enrolled(db.RegistrationSubmissions.AsNoTracking(), year.Value)
            .Where(x => x.Kind == IntakeKind.Application);
        if (download) query = query.Where(x => selected.Contains(x.Id));
        var records = await query.OrderBy(x => x.AthleteLastName).ThenBy(x => x.AthleteFirstName).ThenBy(x => x.Id)
            .Take(MaxAudience + 1).ToListAsync(token);
        if (records.Count > MaxAudience) return Conflict(Error("This season exceeds the current export preview limit."));
        var rows = records.Select(x => new { x.Id, x.ReceiptReference, Name = x.AthleteFirstName + " " + x.AthleteLastName,
            Data = RegistrationToolsRules.ExportRow(x, request.Kind) }).ToArray();
        if (!download)
            return Ok(new { year, rows = rows.Select(x => new { x.Id, x.Name, x.ReceiptReference, missing = x.Data.Missing }) });
        if (rows.Length != selected.Length || rows.Any(x => x.Data.Missing.Length > 0))
            return Conflict(Error("A selected athlete changed or is missing a required field. Refresh the preview."));
        var columns = RegistrationToolsRules.Columns(request.Kind);
        var csv = string.Join("\r\n", new[] { columns }.Concat(rows.Select(x => x.Data.Values))
            .Select(values => string.Join(',', values.Select(RegistrationToolsRules.CsvField)))) + "\r\n";
        var label = request.Kind == RegistrationExport.AthleticRoster ? "athleticnet-roster" : "aau-membership-worksheet";
        Audit("RegistrationAthleteExport", null, $"Downloaded {label} for season {year}; {rows.Length} athletes.");
        await db.SaveChangesAsync(token);
        return Ok(new { filename = $"{label}-{year}.csv", csv });
    }

    private void Audit(string action, Guid? id, string summary) => db.AdminActivityLogs.Add(new()
    {
        ActorUserId = Actor, Action = action, TargetType = "Registration", TargetId = id, Summary = summary, CreatedAt = clock.UtcNow
    });
}
