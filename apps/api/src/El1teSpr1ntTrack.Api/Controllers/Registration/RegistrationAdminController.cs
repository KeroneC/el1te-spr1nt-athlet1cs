using System.Data;
using System.Security.Claims;
using El1teSpr1ntTrack.Api.Authorization;
using El1teSpr1ntTrack.Application.Interfaces;
using El1teSpr1ntTrack.Core.Entities;
using El1teSpr1ntTrack.Infrastructure.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace El1teSpr1ntTrack.Api.Controllers.Registration;

[ApiController, Authorize(Policy = CmsAdminAuthorization.PolicyName)]
[Route("api/admin/registration")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[RequestSizeLimit(8192)]
public sealed class RegistrationAdminController(El1teDbContext db, IClock clock) : ControllerBase
{
    private Guid StaffId => Guid.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);
    private IActionResult ConflictMessage(string message) => Conflict(new ProblemDetails { Title = message, Detail = message });

    public sealed record SeasonAvailability(string PublicState, string? OpeningBlockedReason);

    public static SeasonAvailability GetAvailability(RegistrationSeason season, IEnumerable<RegistrationSeason> seasons, DateOnly today)
    {
        if (season.PurgedAtUtc is not null) return new("Closed", "This season has been closed out.");
        if (seasons.Any(other => other.Year > season.Year && other.PurgedAtUtc is null))
            return new("Closed", "Only the latest season can be opened.");
        if (IntakeRules.HasEnded(season, today)) return new("Ended", "This season has already ended.");
        if (today < season.OpeningDate) return new("Upcoming", "Intake can’t open before the opening date (Eastern time).");
        if (!IntakeRules.HasValidFirstPracticeDate(season))
            return new("Closed", "Set a first practice date within the season before opening intake.");
        var publicState = season.IsOpen ? "Open" : "Closed";
        return new(publicState, seasons.Any(other => other.Year != season.Year && other.IsOpen)
            ? "Close the other season’s intake before opening this one." : null);
    }

    private static object SeasonView(RegistrationSeason season, IEnumerable<RegistrationSeason> seasons, DateOnly today) => new
    {
        season.Year, season.Revision, season.Title, season.OpeningDate, season.EndDate, season.FirstPracticeDate, season.AgeGroups,
        season.PracticeLocation, season.PracticeSchedule, season.Fees, season.ReplyWindow, season.PaperworkEmail,
        season.PaperworkHandoff, season.ReviewOwner, season.RetentionOwner, season.IsOpen, season.PurgedAtUtc,
        season.OpenedAtUtc, season.OpenedByUserId,
        availability = GetAvailability(season, seasons, today)
    };

    [HttpGet("seasons")]
    public async Task<IActionResult> Seasons(CancellationToken token)
    {
        var seasons = await db.RegistrationSeasons.AsNoTracking().OrderByDescending(x => x.Year).ToListAsync(token);
        var counts = await db.RegistrationCounts.AsNoTracking().OrderBy(x => x.Channel).ToListAsync(token);
        var liveCounts = await db.RegistrationSubmissions.GroupBy(x => new { x.SeasonYear, x.Channel })
            .Select(group => new { group.Key.SeasonYear, group.Key.Channel,
                Applications = group.Count(x => x.Kind == IntakeKind.Application),
                Returning = group.Count(x => x.Kind == IntakeKind.Returning),
                Enrolled = group.Count(x => x.Status == IntakeStatus.Enrolled && x.DuplicateOfId == null) }).ToListAsync(token);
        foreach (var live in liveCounts)
        {
            var count = counts.Single(x => x.SeasonYear == live.SeasonYear && x.Channel == live.Channel);
            (count.Applications, count.Returning, count.Enrolled) = (live.Applications, live.Returning, live.Enrolled);
        }
        var today = IntakeRules.LocalDate(clock.UtcNow);
        var canUseTools = await db.Users.AnyAsync(user => user.Id == StaffId && user.RegistrationToolsAccess, token);
        return Ok(new
        {
            seasons = seasons.Select(season => SeasonView(season, seasons, today)), counts, canUseTools,
            closeoutEligibleYears = seasons.Where(x => IntakeRules.IsCloseoutEligible(x, today)).Select(x => x.Year)
        });
    }

    [HttpGet("dashboard")]
    public async Task<IActionResult> Dashboard(CancellationToken token)
    {
        var season = await db.RegistrationSeasons.AsNoTracking().Where(x => x.PurgedAtUtc == null)
            .OrderByDescending(x => x.Year).FirstOrDefaultAsync(token);
        if (season is null) return NoContent();
        var totals = await db.RegistrationSubmissions.AsNoTracking().Where(x => x.SeasonYear == season.Year && x.DuplicateOfId == null)
            .GroupBy(x => x.SeasonYear).Select(group => new
            {
                NeedsFollowUp = group.Count(x => x.Kind == IntakeKind.Application && (x.Status == IntakeStatus.New || x.Status == IntakeStatus.FollowUp)),
                Applications = group.Count(x => x.Kind == IntakeKind.Application),
                Returning = group.Count(x => x.Kind == IntakeKind.Returning),
                Enrolled = group.Count(x => x.Status == IntakeStatus.Enrolled)
            }).SingleOrDefaultAsync(token);
        return Ok(new
        {
            season.Year,
            Intake = GetAvailability(season, [season], IntakeRules.LocalDate(clock.UtcNow)).PublicState,
            NeedsFollowUp = totals?.NeedsFollowUp ?? 0, Applications = totals?.Applications ?? 0,
            Returning = totals?.Returning ?? 0, Enrolled = totals?.Enrolled ?? 0
        });
    }

    [HttpPut("season")]
    public async Task<IActionResult> SaveSeason(SeasonRequest request, CancellationToken token)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, token);
        var season = await RegistrationDatabase.LockSeason(db, request.Year, token);
        if (season?.PurgedAtUtc is not null || season?.IsOpen == true || season?.Revision != request.Revision)
            return ConflictMessage("Close intake before editing, or refresh to load the latest season.");
        var otherSeasons = await db.RegistrationSeasons.AsNoTracking().Where(x => x.Year != request.Year).ToListAsync(token);
        if (season is null && otherSeasons.Any(x => x.IsOpen))
            return ConflictMessage("Close the current intake before adding another season.");
        var created = season is null;
        season ??= new RegistrationSeason { Year = request.Year };
        IntakeRules.UpdateSeason(season, request);
        // Changed copy must be approved again by opening; historical submissions are unaffected.
        season.OpenedAtUtc = null;
        season.OpenedByUserId = null;
        if (created)
        {
            db.RegistrationSeasons.Add(season);
            db.RegistrationCounts.AddRange(Enum.GetValues<IntakeChannel>()
                .Select(channel => new RegistrationCount { SeasonYear = season.Year, Channel = channel }));
        }
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        return Ok(SeasonView(season, otherSeasons, IntakeRules.LocalDate(clock.UtcNow)));
    }

    public sealed record OpeningRequest(int Year, Guid Revision, bool Open, bool LaunchChecksApproved);

    [HttpPut("opening")]
    public async Task<IActionResult> Opening(OpeningRequest request, CancellationToken token)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, token);
        // Lock the small season set in one order to guard against two seasons being opened concurrently.
        var seasons = await db.RegistrationSeasons.FromSqlRaw("SELECT * FROM dbo.RegistrationSeasons WITH (UPDLOCK, HOLDLOCK)")
            .OrderByDescending(x => x.Year).ToListAsync(token);
        var season = seasons.FirstOrDefault(x => x.Year == request.Year);
        if (season is null) return NotFound();
        if (season.Revision != request.Revision || season.PurgedAtUtc is not null)
            return ConflictMessage("Refresh to load the latest season state.");
        var today = IntakeRules.LocalDate(clock.UtcNow);
        if (request.Open)
        {
            var blocked = GetAvailability(season, seasons, today).OpeningBlockedReason;
            if (blocked is not null) return ConflictMessage(blocked);
            if (!request.LaunchChecksApproved) return ConflictMessage("Approve the launch checks before opening intake.");
        }
        season.IsOpen = request.Open;
        if (request.Open)
        {
            season.OpenedAtUtc = clock.UtcNow;
            season.OpenedByUserId = StaffId;
        }
        season.Revision = Guid.NewGuid();
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        return Ok(SeasonView(season, seasons, today));
    }

    public enum ApplicationQueue { FollowUp, Interested, NotInterested, Enrolled, Closed, AllActive, New, AwaitingFamily, Duplicates }

    private static readonly Dictionary<ApplicationQueue, IntakeStatus[]> QueueStatuses = new()
    {
        [ApplicationQueue.New] = [IntakeStatus.New],
        [ApplicationQueue.FollowUp] = [IntakeStatus.FollowUp],
        [ApplicationQueue.AwaitingFamily] = [IntakeStatus.Waitlisted],
        [ApplicationQueue.Interested] = [IntakeStatus.Interested, IntakeStatus.Offered, IntakeStatus.PaperworkReceived],
        [ApplicationQueue.NotInterested] = [IntakeStatus.NotInterested],
        [ApplicationQueue.Enrolled] = [IntakeStatus.Enrolled],
        [ApplicationQueue.Closed] = [IntakeStatus.Closed],
        [ApplicationQueue.AllActive] = Enum.GetValues<IntakeStatus>().Where(s => s != IntakeStatus.Closed).ToArray(),
        [ApplicationQueue.Duplicates] = Enum.GetValues<IntakeStatus>()
    };

    public sealed record QueueRequest(int Year, IntakeKind Kind, int Page, string? Search, string? AgeGroup,
        IntakeStatus? Status, TransferStatus? Transfer, ApplicationQueue? Bucket = null);

    [HttpPost("queue")]
    public async Task<IActionResult> Queue(QueueRequest request, CancellationToken token)
    {
        if (!Enum.IsDefined(request.Kind) || request.Search?.Length > 120 || request.AgeGroup?.Length > 40 ||
            (request.Bucket is { } bucket && !QueueStatuses.ContainsKey(bucket)))
            return BadRequest(new ProblemDetails { Title = "Choose valid filters." });
        var query = db.RegistrationSubmissions.AsNoTracking().Where(x => x.SeasonYear == request.Year && x.Kind == request.Kind);
        if (!string.IsNullOrWhiteSpace(request.Search))
        {
            var search = request.Search.Trim();
            query = query.Where(x => x.ReceiptReference.Contains(search) || x.GuardianEmail.Contains(search)
                || x.AthleteFirstName.Contains(search) || (x.GuardianName != null && x.GuardianName.Contains(search)));
        }
        if (!string.IsNullOrEmpty(request.AgeGroup)) query = query.Where(x => x.AgeGroup == request.AgeGroup);
        if (request.Transfer is { } transfer) query = query.Where(x => x.Transfer == transfer);
        Dictionary<string, int>? bucketCounts = null;
        if (request.Kind == IntakeKind.Application || request.Bucket.HasValue)
        {
            var grouped = await query.Where(x => x.DuplicateOfId == null).GroupBy(x => x.Status).Select(group => new { Status = group.Key, Count = group.Count() })
                .ToDictionaryAsync(x => x.Status, x => x.Count, token);
            bucketCounts = QueueStatuses.ToDictionary(x => x.Key.ToString(), x => x.Value.Sum(status => grouped.GetValueOrDefault(status)));
            bucketCounts[nameof(ApplicationQueue.Duplicates)] = await query.CountAsync(x => x.DuplicateOfId != null, token);
        }
        query = request.Bucket == ApplicationQueue.Duplicates ? query.Where(x => x.DuplicateOfId != null) : query.Where(x => x.DuplicateOfId == null);
        if (request.Bucket is { } selected && selected != ApplicationQueue.Duplicates)
        {
            var statuses = QueueStatuses[selected];
            query = query.Where(x => statuses.Contains(x.Status));
        }
        if (request.Status is { } status) query = query.Where(x => x.Status == status);
        var count = await query.CountAsync(token);
        const int pageSize = 20;
        var totalPages = Math.Max(1, (count + pageSize - 1) / pageSize);
        var page = Math.Clamp(request.Page, 1, totalPages);
        var items = await query.OrderByDescending(x => x.Status == IntakeStatus.New)
            .ThenByDescending(x => x.Status == IntakeStatus.New ? (DateTimeOffset?)x.SubmittedAtUtc : null)
            .ThenBy(x => x.SubmittedAtUtc).ThenBy(x => x.Id).Skip((page - 1) * pageSize).Take(pageSize)
            .Select(x => new { x.Id, x.Revision, x.ReceiptReference, x.AthleteFirstName, x.AgeGroup, x.Status, x.Transfer, x.CompetitionReady, x.SubmittedAtUtc, x.AddedToGameChanger, x.DuplicateOfId,
                lastReview = x.History.OrderByDescending(h => h.ChangedAtUtc).ThenByDescending(h => h.Id)
                    .Select(h => new { h.ChangedAtUtc, h.LeftVoicemail }).FirstOrDefault() })
            .ToListAsync(token);
        return Ok(new { items, totalPages, page, count, bucketCounts });
    }

    public sealed record DetailRequest(Guid Id);

    [HttpPost("detail")]
    public async Task<IActionResult> Detail(DetailRequest request, CancellationToken token)
    {
        var item = await db.RegistrationSubmissions.AsNoTracking().Where(x => x.Id == request.Id).Select(x => new
        {
            x.Id, x.SeasonYear, x.Kind, x.OriginalKind, x.DuplicateOfId, x.Revision, x.ReceiptReference, x.GuardianEmail, x.GuardianName, x.GuardianPhone,
            duplicateOfReference = db.RegistrationSubmissions.Where(other => other.Id == x.DuplicateOfId)
                .Select(other => other.ReceiptReference).FirstOrDefault(),
            x.AthleteFirstName, x.AgeGroup, x.Availability, x.Experience, x.PriorClub, x.ClubName, x.Affiliations, x.LastMeetMonth,
            x.AthleteLastName, x.DateOfBirth, x.SchoolGrade, x.SchoolDistrict, x.Gender, x.StreetAddress, x.AddressLine2,
            x.City, x.State, x.PostalCode, x.SecondaryGuardianName, x.SecondaryGuardianEmail, x.SecondaryGuardianPhone,
            x.EmergencyContactName, x.EmergencyContactPhone, x.EmergencyContactRelationship,
            x.Status, x.Transfer, x.PhotoConsent, x.CompetitionReady, x.SubmittedAtUtc, x.AddedToGameChanger,
            history = x.History.OrderByDescending(h => h.ChangedAtUtc).ThenByDescending(h => h.Id).Select(h => new
            {
                h.ChangedAtUtc, h.ChangedByUserId, h.Status, h.Transfer, h.PhotoConsent, h.CompetitionReady, h.LeftVoicemail, h.FirstView, h.GameChangerChangedTo, h.Correction,
                reviewer = db.Users.Where(u => u.Id == h.ChangedByUserId).Select(u => u.FirstName + " " + u.LastName).FirstOrDefault()
            }).ToList()
        }).SingleOrDefaultAsync(token);
        return item is null ? NotFound() : Ok(item);
    }

    public sealed record CorrectionRequest(Guid Id, Guid Revision, string Action, string? FirstName = null,
        string? LastName = null, DateOnly? DateOfBirth = null, IntakeKind? TargetKind = null, string? KeepReference = null,
        bool Confirmed = false, string? SecondaryGuardianEmail = null);

    [HttpPut("correction")]
    public async Task<IActionResult> Correct(CorrectionRequest request, CancellationToken token)
    {
        var year = await db.RegistrationSubmissions.Where(x => x.Id == request.Id).Select(x => (int?)x.SeasonYear).SingleOrDefaultAsync(token);
        if (year is null) return NotFound();
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, token);
        var season = await RegistrationDatabase.LockSeason(db, year.Value, token);
        var item = await db.RegistrationSubmissions.SingleOrDefaultAsync(x => x.Id == request.Id, token);
        if (season is null || season.PurgedAtUtc != null || item is null) return NotFound();
        if (item.Revision != request.Revision) return ConflictMessage("Another reviewer made a change. Reopen the record.");
        if (item.DuplicateOfId != null && request.Action != "restore") return ConflictMessage("Restore the duplicate before editing it.");
        if (!request.Confirmed) return BadRequest(new ProblemDetails { Title = "Confirm the identity and correction before saving." });
        var wasRosterMember = RegistrationToolsRules.IsRosterMember(item);
        string note;
        switch (request.Action)
        {
            case "name":
                var first = request.FirstName?.Trim() ?? "";
                var last = request.LastName?.Trim();
                if (first.Length is < 1 or > 80 || first.Any(char.IsControl) || last is not null && (last.Length is < 1 or > 80 || last.Any(char.IsControl)))
                    return BadRequest(new ProblemDetails { Title = "Enter a first name and a valid last name, if known." });
                item.AthleteFirstName = first;
                if (last != null) item.AthleteLastName = last;
                if (request.DateOfBirth is { } dob)
                {
                    if (item.Kind != IntakeKind.Application || item.OriginalKind != IntakeKind.Returning || item.DateOfBirth != null ||
                        season.FirstPracticeDate is not { } practice || dob.Year > practice.Year ||
                        dob.AddYears(7) > practice || dob.AddYears(19) <= practice)
                        return BadRequest(new ProblemDetails { Title = "Enter an eligible date of birth for the corrected new application." });
                    item.DateOfBirth = dob;
                }
                note = "Athlete details corrected";
                break;
            case "guardian":
                if (item.Kind != IntakeKind.Returning) return BadRequest(new ProblemDetails { Title = "This correction is for returning check-ins." });
                var supplied = request.SecondaryGuardianEmail;
                var secondary = RegistrationToolsRules.NormalizeEmail(supplied);
                if (secondary == null && !string.IsNullOrWhiteSpace(supplied) ||
                    secondary != null && secondary == RegistrationToolsRules.NormalizeEmail(item.GuardianEmail))
                    return BadRequest(new ProblemDetails { Title = "Enter a different, valid guardian email or leave the field empty to remove it." });
                if (secondary == item.SecondaryGuardianEmail) return Ok(new { item.Id, item.Kind, item.Revision });
                item.SecondaryGuardianEmail = secondary;
                if (wasRosterMember) season.RosterRevision = Guid.NewGuid();
                note = secondary == null ? "Second guardian email removed" : "Second guardian email updated and verified";
                break;
            case "path":
                if (request.TargetKind is not (IntakeKind.Application or IntakeKind.Returning) || request.TargetKind == item.Kind)
                    return BadRequest(new ProblemDetails { Title = "Choose the other registration path." });
                item.OriginalKind ??= item.Kind;
                item.Kind = request.TargetKind.Value;
                item.Status = IntakeStatus.FollowUp;
                item.CompetitionReady = false;
                note = item.Kind == IntakeKind.Returning ? "Moved to Returning Check-Ins" : "Moved to New Applications";
                break;
            case "duplicate":
                var reference = request.KeepReference?.Trim().ToUpperInvariant();
                if (string.IsNullOrEmpty(reference) || reference.Length > 20)
                    return BadRequest(new ProblemDetails { Title = "Enter the receipt reference for the record to keep." });
                var kept = await db.RegistrationSubmissions.SingleOrDefaultAsync(x => x.SeasonYear == year.Value && x.ReceiptReference == reference, token);
                if (kept is null || kept.Id == item.Id || kept.DuplicateOfId != null ||
                    await db.RegistrationSubmissions.AnyAsync(x => x.DuplicateOfId == item.Id, token))
                    return ConflictMessage("Choose a different, non-duplicate record from the same season. A record kept for another duplicate cannot be moved.");
                item.DuplicateOfId = kept.Id;
                note = "Marked as a duplicate";
                break;
            case "restore" when item.DuplicateOfId != null:
                item.DuplicateOfId = null;
                note = "Restored from duplicates";
                break;
            default:
                return BadRequest(new ProblemDetails { Title = "Choose a valid correction." });
        }
        if (wasRosterMember != RegistrationToolsRules.IsRosterMember(item)) season.RosterRevision = Guid.NewGuid();
        item.Revision = Guid.NewGuid();
        db.RegistrationReviews.Add(new() { SubmissionId = item.Id, ChangedByUserId = StaffId, ChangedAtUtc = clock.UtcNow,
            Status = item.Status, Transfer = item.Transfer, PhotoConsent = item.PhotoConsent, CompetitionReady = item.CompetitionReady, Correction = note });
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        return Ok(new { item.Id, item.Kind, item.Revision });
    }

    [HttpPut("review")]
    public Task<IActionResult> Review(ReviewRequest request, CancellationToken token)
        => UpdateReview(request.Id, request.Revision, _ => request, token);

    [HttpPut("first-view")]
    public Task<IActionResult> FirstView(DetailRequest request, CancellationToken token)
        => UpdateReview(request.Id, null, item => new ReviewRequest(item.Id, item.Revision, IntakeStatus.FollowUp,
            item.Transfer, item.PhotoConsent, false), token, firstView: true);

    public sealed record TriageRequest(Guid Id, Guid Revision, IntakeStatus Status, bool LeftVoicemail = false);

    [HttpPut("triage")]
    public Task<IActionResult> Triage(TriageRequest request, CancellationToken token)
        => UpdateReview(request.Id, request.Revision, item =>
            (request.LeftVoicemail
                    ? request.Status == IntakeStatus.FollowUp && item.Status is (IntakeStatus.New or IntakeStatus.FollowUp)
                    : item.Status is not (IntakeStatus.Enrolled or IntakeStatus.Closed) &&
                        (request.Status is IntakeStatus.Interested or IntakeStatus.NotInterested ||
                        (request.Status == IntakeStatus.FollowUp && item.Status == IntakeStatus.NotInterested)))
                ? new ReviewRequest(item.Id, item.Revision, request.Status, item.Transfer, item.PhotoConsent, false)
                : null, token, leftVoicemail: request.LeftVoicemail);

    private async Task<IActionResult> UpdateReview(Guid id, Guid? revision, Func<RegistrationSubmission, ReviewRequest?> createReview, CancellationToken token,
        bool leftVoicemail = false, bool firstView = false)
    {
        var year = await db.RegistrationSubmissions.AsNoTracking().Where(x => x.Id == id)
            .Select(x => (int?)x.SeasonYear).SingleOrDefaultAsync(token);
        if (year is null) return NotFound();
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, token);
        var season = await RegistrationDatabase.LockSeason(db, year.Value, token);
        if (season is null || season.PurgedAtUtc is not null) return NotFound();
        var item = await db.RegistrationSubmissions.SingleOrDefaultAsync(x => x.Id == id, token);
        if (item is null) return NotFound();
        if (item.DuplicateOfId != null) return ConflictMessage("Restore the duplicate before editing it.");
        if (firstView && item.Status != IntakeStatus.New) return NoContent();
        if (revision.HasValue && item.Revision != revision) return ConflictMessage("Another reviewer made a change. Reopen the application and try again.");
        var request = createReview(item);
        if (request is null) return BadRequest(new ProblemDetails { Title = "Choose an available application action." });
        if (request.Status == IntakeStatus.Enrolled && item.Kind == IntakeKind.Application && item.OriginalKind == IntakeKind.Returning &&
            (item.DateOfBirth == null || string.IsNullOrWhiteSpace(item.AthleteLastName)))
            return ConflictMessage("Verify the athlete’s legal last name and date of birth before enrolling.");
        var wasRosterMember = RegistrationToolsRules.IsRosterMember(item);
        var before = (item.Status, item.Transfer, item.PhotoConsent, item.CompetitionReady, item.AddedToGameChanger);
        IntakeRules.ApplyReview(item, request);
        if (wasRosterMember != RegistrationToolsRules.IsRosterMember(item)) season.RosterRevision = Guid.NewGuid();
        if (!leftVoicemail && before == (item.Status, item.Transfer, item.PhotoConsent, item.CompetitionReady, item.AddedToGameChanger)) return NoContent();
        item.Revision = Guid.NewGuid();
        db.RegistrationReviews.Add(new RegistrationReview
        {
            SubmissionId = item.Id, ChangedAtUtc = clock.UtcNow, ChangedByUserId = StaffId, LeftVoicemail = leftVoicemail,
            FirstView = firstView, GameChangerChangedTo = before.AddedToGameChanger != item.AddedToGameChanger ? item.AddedToGameChanger : null,
            Status = item.Status, Transfer = item.Transfer, PhotoConsent = item.PhotoConsent, CompetitionReady = item.CompetitionReady
        });
        try { await db.SaveChangesAsync(token); }
        catch (DbUpdateConcurrencyException) { return ConflictMessage("Another reviewer made a change. Reopen the application and try again."); }
        await transaction.CommitAsync(token);
        return NoContent();
    }

    public sealed record CloseoutRequest(int Year, Guid Revision, string? ConfirmYear);

    [HttpPost("closeout")]
    [Authorize(Policy = CmsAdminAuthorization.SuperAdminPolicyName)]
    public async Task<IActionResult> Closeout(CloseoutRequest request, CancellationToken token)
    {
        if (request.ConfirmYear != request.Year.ToString(System.Globalization.CultureInfo.InvariantCulture))
            return BadRequest(new ProblemDetails { Title = "Enter the season year to confirm removal." });
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, token);
        var season = await RegistrationDatabase.LockSeason(db, request.Year, token);
        if (season is null) return NotFound();
        if (season.Revision != request.Revision || !IntakeRules.IsCloseoutEligible(season, IntakeRules.LocalDate(clock.UtcNow)))
            return ConflictMessage("Closeout requires closed intake and a recorded season end date at least 90 days ago.");
        foreach (var count in await db.RegistrationCounts.Where(x => x.SeasonYear == season.Year).ToListAsync(token))
        {
            var submissions = db.RegistrationSubmissions.Where(x => x.SeasonYear == season.Year && x.Channel == count.Channel);
            count.Applications = await submissions.CountAsync(x => x.Kind == IntakeKind.Application, token);
            count.Returning = await submissions.CountAsync(x => x.Kind == IntakeKind.Returning, token);
            count.Enrolled = await submissions.CountAsync(x => x.Status == IntakeStatus.Enrolled && x.DuplicateOfId == null, token);
        }
        var removed = await db.RegistrationSubmissions.Where(x => x.SeasonYear == season.Year).ExecuteDeleteAsync(token);
        await db.RegistrationMemberUpdates.Where(x => x.SeasonYear == season.Year).ExecuteDeleteAsync(token);
        season.PurgedAtUtc = clock.UtcNow;
        season.Revision = Guid.NewGuid();
        await db.SaveChangesAsync(token);
        await transaction.CommitAsync(token);
        return Ok(new { removed });
    }
}
