using System.Data;
using System.Security.Claims;
using El1teSpr1ntTrack.Application.Interfaces;
using El1teSpr1ntTrack.Core.Entities;
using El1teSpr1ntTrack.Core.Enums;
using El1teSpr1ntTrack.Infrastructure.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace El1teSpr1ntTrack.Api.Controllers.Registration;

[ApiController, Authorize(Roles = "Booster,Admin,SuperAdmin")]
[Route("api/admin/club")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[RequestSizeLimit(8192)]
public sealed class BoosterAnnouncementsController(El1teDbContext db, IClock clock, IConfiguration configuration) : ControllerBase
{
    private Guid Actor => Guid.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);
    internal const string SimulateDeliveryKey = "RegistrationTools:SimulateBoosterDelivery";
    private bool Simulated => configuration.GetValue<bool>(SimulateDeliveryKey);
    private bool Enabled => Simulated || configuration.GetValue<bool>(RegistrationToolsRules.EmailEnabledKey) &&
        configuration.GetValue<bool>(RegistrationToolsRules.RosterEmailEnabledKey);
    private Task<User?> Current(CancellationToken token) => db.Users.AsNoTracking().SingleOrDefaultAsync(x => x.Id == Actor && x.IsActive, token);
    private static ProblemDetails Error(string message) => new() { Title = message, Detail = message };
    private async Task<int?> ActiveYear(CancellationToken token)
    {
        var latest = await db.RegistrationSeasons.AsNoTracking().Where(x => x.PurgedAtUtc == null)
            .OrderByDescending(x => x.Year).FirstOrDefaultAsync(token);
        var day = IntakeRules.LocalDate(clock.UtcNow);
        return latest != null && latest.OpeningDate <= day && !IntakeRules.HasEnded(latest, day) ? latest.Year : null;
    }

    [HttpGet("announcements")]
    public async Task<IActionResult> List(CancellationToken token)
    {
        var user = await Current(token);
        var booster = user?.Role == UserRole.Booster;
        var staff = user?.Role is UserRole.Admin or UserRole.SuperAdmin;
        if (!booster && !staff) return Forbid();
        var year = await ActiveYear(token);
        var count = year is { } active ? (await RegistrationToolsRules.RosterAudience(db, active, token)).Length : 0;
        var announcements = await db.RegistrationMemberUpdates.AsNoTracking().Where(x => x.IsBoosterAnnouncement &&
            (booster ? x.CreatedByUserId == Actor : x.QueuedAtUtc != null))
            .OrderByDescending(x => x.CreatedAtUtc).Take(60)
            .Select(x => new
            {
                x.Id, x.Subject, x.Body, x.SeasonYear, x.BoosterRevision, x.PreviewRecipientCount,
                recipientSubject = RegistrationToolsRules.EmailSubject(x.Subject, true),
                recipientBody = RegistrationToolsRules.EmailBody(x.Body, true),
                previewReady = x.BoosterSubmitted && x.ApprovedAtUtc == null && x.ApprovedRosterRevision != null,
                x.QueuedAtUtc,
                sentBy = db.Users.Where(u => u.Id == x.CreatedByUserId).Select(u => u.FirstName + " " + u.LastName).FirstOrDefault(),
                queued = x.Deliveries.Count(d => d.State == RegistrationDeliveryState.Queued || d.State == RegistrationDeliveryState.Sending),
                accepted = x.Deliveries.Count(d => d.State == RegistrationDeliveryState.Accepted),
                simulated = x.Deliveries.Count(d => d.State == RegistrationDeliveryState.Simulated),
                needsReview = x.Deliveries.Count(d => d.State == RegistrationDeliveryState.NeedsReview),
                skipped = x.Deliveries.Count(d => d.State == RegistrationDeliveryState.Skipped)
            }).ToListAsync(token);
        return Ok(new { year, count, enabled = Enabled, simulated = Simulated, booster, announcements });
    }

    [HttpGet("booster-roster")]
    public async Task<IActionResult> Roster(CancellationToken token)
    {
        if ((await Current(token))?.Role != UserRole.Booster) return Forbid();
        var year = await ActiveYear(token);
        if (year is null) return Ok(new { year, total = 0, athletes = Array.Empty<object>() });
        var roster = RegistrationToolsRules.Roster(db.RegistrationSubmissions.AsNoTracking(), year.Value);
        var total = await roster.CountAsync(token);
        var athletes = await roster.OrderBy(x => x.AthleteLastName).ThenBy(x => x.AthleteFirstName).ThenBy(x => x.Id)
            .Take(1000).Select(x => new
            {
                x.Id, x.AthleteFirstName, x.AthleteLastName,
                primary = new { name = x.GuardianName, email = x.GuardianEmail, phone = x.GuardianPhone },
                secondary = new { name = x.SecondaryGuardianName, email = x.SecondaryGuardianEmail, phone = x.SecondaryGuardianPhone }
            }).ToListAsync(token);
        return Ok(new { year, total, athletes });
    }

    public sealed record DraftRequest(Guid? Id, Guid? Revision, string? Subject, string? Body, bool Preview);
    public sealed record ActionRequest(Guid Id, Guid Revision, string Action, bool Confirmed);

    [HttpPut("announcement-draft")]
    public async Task<IActionResult> Draft(DraftRequest request, CancellationToken token)
    {
        if ((await Current(token))?.Role != UserRole.Booster) return Forbid();
        var year = await ActiveYear(token);
        if (year is null) return Conflict(Error("There is no active season."));
        var subject = request.Subject?.Trim() ?? "";
        var body = request.Body?.Trim() ?? "";
        if (subject.Length is < 1 or > 120 || subject.Any(char.IsControl) || body.Length is < 1 or > 3000 ||
            body.Any(c => char.IsControl(c) && c is not ('\t' or '\r' or '\n')))
            return BadRequest(Error("Enter a subject and a plain-text announcement within the limits."));
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, token);
        var season = await RegistrationDatabase.LockSeason(db, year.Value, token);
        if (season is null || await ActiveYear(token) != year)
            return Conflict(Error("The current season changed."));
        var update = request.Id is { } id ? await db.RegistrationMemberUpdates.SingleOrDefaultAsync(x => x.Id == id &&
            x.IsBoosterAnnouncement && x.CreatedByUserId == Actor && x.SeasonYear == year, token) : null;
        if (request.Id.HasValue && update is null) return NotFound();
        if (update != null && (update.BoosterRevision != request.Revision || update.QueuedAtUtc != null))
            return Conflict(Error("Reload the announcement before editing it."));
        if (update is null)
        {
            update = new() { CreatedByUserId = Actor, SeasonYear = year.Value, CreatedAtUtc = clock.UtcNow,
                IsBoosterAnnouncement = true };
            db.RegistrationMemberUpdates.Add(update);
        }
        var recipients = await RegistrationToolsRules.RosterAudience(db, year.Value, token);
        if (request.Preview && recipients.Length is < 1 or > 500) return Conflict(Error("The audience must contain 1–500 guardian addresses."));
        update.UsesRegistrationRoster = true;
        update.Subject = subject;
        update.Body = body;
        update.BoosterSubmitted = request.Preview;
        update.AudienceDigest = RegistrationToolsRules.AudienceDigest(recipients);
        update.PreviewRecipientCount = recipients.Length;
        update.ApprovedAtUtc = null;
        update.ApprovedByUserId = null;
        // Reuse the stored roster revision as a preview snapshot, not as staff approval.
        update.ApprovedRosterRevision = request.Preview ? season.RosterRevision ?? Guid.Empty : null;
        update.ReturnNote = null;
        update.BoosterRevision = Guid.NewGuid();
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        return Ok(new { update.Id });
    }

    [HttpPut("announcement-action")]
    public async Task<IActionResult> Act(ActionRequest request, CancellationToken token)
    {
        if ((await Current(token))?.Role != UserRole.Booster || !Enabled) return Forbid();
        if (request.Action != "send" || !request.Confirmed) return BadRequest(Error("Confirm sending to the previewed roster before continuing."));
        var year = await ActiveYear(token);
        if (year is null) return Conflict(Error("There is no active season."));
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, token);
        var season = await RegistrationDatabase.LockSeason(db, year.Value, token);
        if (season is null || await ActiveYear(token) != year)
            return Conflict(Error("The current season changed."));
        var update = await db.RegistrationMemberUpdates.SingleOrDefaultAsync(x => x.Id == request.Id &&
            x.IsBoosterAnnouncement && x.SeasonYear == year && x.CreatedByUserId == Actor, token);
        if (update is null) return NotFound();
        if (update.QueuedAtUtc != null) return Ok(new { update.Id });
        if (!update.BoosterSubmitted || update.BoosterRevision != request.Revision || !update.UsesRegistrationRoster ||
            update.ApprovedAtUtc != null || update.ApprovedRosterRevision != (season.RosterRevision ?? Guid.Empty))
            return Conflict(Error("The announcement or roster changed. Preview it again before sending."));
        var recipients = await RegistrationToolsRules.RosterAudience(db, year.Value, token);
        if (recipients.Length is < 1 or > 500 || update.AudienceDigest != RegistrationToolsRules.AudienceDigest(recipients))
            return Conflict(Error("The guardian list changed. Preview it again before sending."));
        // A demo send completes in this transaction with no addresses queued for the live worker.
        foreach (var email in recipients) db.RegistrationMemberDeliveries.Add(new()
        {
            UpdateId = update.Id, Recipient = Simulated ? null : email,
            State = Simulated ? RegistrationDeliveryState.Simulated : RegistrationDeliveryState.Queued
        });
        update.QueuedAtUtc = clock.UtcNow;
        update.BoosterRevision = Guid.NewGuid();
        Audit(Simulated ? "BoosterAnnouncementSimulated" : "BoosterAnnouncementQueued", update.Id);
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        return Ok(new { update.Id });
    }

    private void Audit(string action, Guid id) => db.AdminActivityLogs.Add(new()
    {
        ActorUserId = Actor, Action = action, TargetType = "BoosterAnnouncement", TargetId = id,
        Summary = "Booster announcement workflow updated.", CreatedAt = clock.UtcNow
    });
}
