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

[ApiController, Authorize(Roles = "Booster,Admin,SuperAdmin")]
[Route("api/admin/club")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[RequestSizeLimit(8192)]
public sealed class BoosterAnnouncementsController(El1teDbContext db, IClock clock, IConfiguration configuration) : ControllerBase
{
    private Guid Actor => Guid.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);
    private bool Enabled => configuration.GetValue<bool>(RegistrationToolsRules.EmailEnabledKey) &&
        configuration.GetValue<bool>(RegistrationToolsRules.RosterEmailEnabledKey);
    private Task<User?> Current(CancellationToken token) => db.Users.AsNoTracking().SingleOrDefaultAsync(x => x.Id == Actor && x.IsActive, token);
    internal static bool CanApprove(User? user) => user is { Role: UserRole.Admin or UserRole.SuperAdmin, BoosterApprover: true };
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
        var approver = CanApprove(user);
        if (!booster && !approver) return Forbid();
        var year = await ActiveYear(token);
        var count = year is { } active ? (await RegistrationToolsRules.RosterAudience(db, active, token)).Length : 0;
        var announcements = await db.RegistrationMemberUpdates.AsNoTracking().Where(x => x.IsBoosterAnnouncement &&
            (x.CreatedByUserId == Actor || approver && (x.BoosterSubmitted || x.QueuedAtUtc != null)))
            .OrderByDescending(x => x.CreatedAtUtc).Take(60)
            .Select(x => new
            {
                x.Id, x.Subject, x.Body, x.SeasonYear, x.BoosterRevision, x.PreviewRecipientCount,
                x.BoosterSubmitted, x.ApprovedAtUtc, x.QueuedAtUtc, x.ReturnNote,
                accepted = x.Deliveries.Count(d => d.State == RegistrationDeliveryState.Accepted),
                needsReview = x.Deliveries.Count(d => d.State == RegistrationDeliveryState.NeedsReview),
                skipped = x.Deliveries.Count(d => d.State == RegistrationDeliveryState.Skipped)
            }).ToListAsync(token);
        return Ok(new { year, count, enabled = Enabled, booster, approver, announcements });
    }

    [HttpGet("approvers"), Authorize(Policy = CmsAdminAuthorization.SuperAdminPolicyName)]
    public async Task<IActionResult> Approvers(CancellationToken token) => Ok(await db.Users.AsNoTracking()
        .Where(x => x.IsActive && (x.Role == UserRole.Admin || x.Role == UserRole.SuperAdmin)).OrderBy(x => x.LastName)
        .Select(x => new { x.Id, name = x.FirstName + " " + x.LastName, x.BoosterApprover }).ToListAsync(token));

    public sealed record ApproverRequest(Guid Id, bool Enabled);

    [HttpPut("approvers"), Authorize(Policy = CmsAdminAuthorization.SuperAdminPolicyName)]
    public async Task<IActionResult> SetApprover(ApproverRequest request, CancellationToken token)
    {
        var user = await db.Users.SingleOrDefaultAsync(x => x.Id == request.Id && x.IsActive &&
            (x.Role == UserRole.Admin || x.Role == UserRole.SuperAdmin), token);
        if (user is null) return NotFound();
        if (user.BoosterApprover == request.Enabled) return NoContent();
        user.BoosterApprover = request.Enabled;
        db.AdminActivityLogs.Add(new() { ActorUserId = Actor, TargetId = user.Id, TargetType = "User",
            Action = request.Enabled ? "BoosterApprovalGranted" : "BoosterApprovalRevoked", Summary = "Booster approval access changed.", CreatedAt = clock.UtcNow });
        await db.SaveChangesAsync(token);
        return NoContent();
    }

    public sealed record DraftRequest(Guid? Id, Guid? Revision, string? Subject, string? Body, bool Submit);
    public sealed record ActionRequest(Guid Id, Guid Revision, string Action, string? Note = null);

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
        if (await RegistrationDatabase.LockSeason(db, year.Value, token) is null || await ActiveYear(token) != year)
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
        if (request.Submit && recipients.Length is < 1 or > 500) return Conflict(Error("The audience must contain 1–500 guardian addresses."));
        update.UsesRegistrationRoster = true;
        update.Subject = subject;
        update.Body = body;
        update.BoosterSubmitted = request.Submit;
        update.AudienceDigest = RegistrationToolsRules.AudienceDigest(recipients);
        update.PreviewRecipientCount = recipients.Length;
        update.ApprovedAtUtc = null;
        update.ApprovedByUserId = null;
        update.ApprovedRosterRevision = null;
        update.ReturnNote = null;
        update.BoosterRevision = Guid.NewGuid();
        if (request.Submit) Audit("BoosterAnnouncementSubmitted", update.Id);
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        return Ok(new { update.Id });
    }

    [HttpPut("announcement-action")]
    public async Task<IActionResult> Act(ActionRequest request, CancellationToken token)
    {
        var actor = await Current(token);
        var sending = request.Action == "send";
        if (sending ? actor?.Role != UserRole.Booster : !CanApprove(actor)) return Forbid();
        if (request.Action is not ("approve" or "return" or "send")) return BadRequest(Error("Choose a valid action."));
        var year = await ActiveYear(token);
        if (year is null) return Conflict(Error("There is no active season."));
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, token);
        var season = await RegistrationDatabase.LockSeason(db, year.Value, token);
        if (season is null || await ActiveYear(token) != year)
            return Conflict(Error("The current season changed."));
        var update = await db.RegistrationMemberUpdates.SingleOrDefaultAsync(x => x.Id == request.Id &&
            x.IsBoosterAnnouncement && x.SeasonYear == year && (!sending || x.CreatedByUserId == Actor), token);
        if (update is null) return NotFound();
        if (sending && update.QueuedAtUtc != null) return Ok(new { update.Id });
        if (!update.BoosterSubmitted || update.BoosterRevision != request.Revision || update.QueuedAtUtc != null)
            return Conflict(Error("The announcement changed. Reload it before continuing."));
        if (request.Action == "return")
        {
            var note = request.Note?.Trim() ?? "";
            if (note.Length is < 1 or > 500) return BadRequest(Error("Enter a short note for the author."));
            update.BoosterSubmitted = false;
            update.ApprovedAtUtc = null;
            update.ApprovedByUserId = null;
            update.ApprovedRosterRevision = null;
            update.ReturnNote = note;
        }
        else
        {
            if (!update.UsesRegistrationRoster) return Conflict(Error("The roster source changed. Submit a fresh preview."));
            var recipients = await RegistrationToolsRules.RosterAudience(db, year.Value, token);
            if (recipients.Length is < 1 or > 500 || update.AudienceDigest != RegistrationToolsRules.AudienceDigest(recipients))
                return Conflict(Error("The guardian list changed. Ask the author to submit a fresh preview."));
            if (!sending)
            {
                update.ApprovedAtUtc = clock.UtcNow;
                update.ApprovedByUserId = Actor;
                update.ApprovedRosterRevision = season.RosterRevision;
            }
            else
            {
                if (!Enabled || update.ApprovedAtUtc is null || update.ApprovedByUserId is null) return Forbid();
                if (update.ApprovedRosterRevision != season.RosterRevision)
                    return Conflict(Error("The roster changed after approval. Submit again for review."));
                var approver = await db.Users.AsNoTracking().SingleOrDefaultAsync(x => x.Id == update.ApprovedByUserId && x.IsActive, token);
                if (!CanApprove(approver)) return Conflict(Error("The approver no longer has access. Submit again for review."));
                foreach (var email in recipients) db.RegistrationMemberDeliveries.Add(new() { UpdateId = update.Id, Recipient = email });
                update.QueuedAtUtc = clock.UtcNow;
            }
        }
        update.BoosterRevision = Guid.NewGuid();
        Audit(request.Action switch { "approve" => "BoosterAnnouncementApproved", "return" => "BoosterAnnouncementReturned", _ => "BoosterAnnouncementQueued" }, update.Id);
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
