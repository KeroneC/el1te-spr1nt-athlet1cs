using System.Security.Claims;
using El1teSpr1ntTrack.Api.Authorization;
using El1teSpr1ntTrack.Core.Entities;
using El1teSpr1ntTrack.Core.Enums;
using El1teSpr1ntTrack.Infrastructure.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace El1teSpr1ntTrack.Api.Controllers.Registration;

[ApiController, Authorize(Policy = CmsAdminAuthorization.PolicyName)]
[Route("api/admin/club")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class ClubRosterController(El1teDbContext db) : ControllerBase
{
    [HttpGet("roster")]
    public async Task<IActionResult> Roster([FromQuery] int? year, CancellationToken token)
    {
        var canReviewAnnouncements = Guid.TryParse(User?.FindFirstValue(ClaimTypes.NameIdentifier), out var actor)
            && await db.Users.AsNoTracking().AnyAsync(x => x.Id == actor && x.IsActive && x.BoosterApprover
                && (x.Role == UserRole.Admin || x.Role == UserRole.SuperAdmin), token);
        var seasons = await db.RegistrationSeasons.AsNoTracking().Where(x => x.PurgedAtUtc == null)
            .OrderByDescending(x => x.Year).Select(x => new { x.Year, x.Title }).ToListAsync(token);
        year ??= seasons.FirstOrDefault()?.Year;
        if (year is not { } selected || !seasons.Any(x => x.Year == selected))
            return Ok(new { seasons, year = (int?)null, athletes = Array.Empty<object>(), total = 0, recipientCount = 0, canReviewAnnouncements });
        var records = RegistrationToolsRules.Roster(db.RegistrationSubmissions.AsNoTracking(), selected);
        var total = await records.CountAsync(token);
        var rows = await records.OrderBy(x => x.AthleteLastName).ThenBy(x => x.AthleteFirstName).ThenBy(x => x.Id)
            .Take(1000).Select(x => new
            {
                x.Id, x.AthleteFirstName, x.AthleteLastName, x.Kind, x.Status, x.ReceiptReference,
                x.GuardianEmail, x.SecondaryGuardianEmail, x.AddedToGameChanger
            }).ToListAsync(token);
        var suppressed = await RegistrationToolsRules.SuppressedAddresses(db, token);
        string ContactState(string? email) => RegistrationToolsRules.NormalizeEmail(email) is { } address
            ? suppressed.Contains(address) ? "Suppressed" : "Included"
            : string.IsNullOrWhiteSpace(email) ? "Not recorded" : "Invalid";
        var athletes = rows.Select(x => new
        {
            x.Id, x.AthleteFirstName, x.AthleteLastName, x.Kind, x.ReceiptReference,
            primary = ContactState(x.GuardianEmail), secondary = ContactState(x.SecondaryGuardianEmail),
            reason = x.Status == IntakeStatus.Enrolled ? "Enrolled" : "Added to GameChanger"
        });
        var recipientCount = (await RegistrationToolsRules.RosterAudience(db, selected, token)).Length;
        return Ok(new { seasons, year, athletes, total, recipientCount, canReviewAnnouncements });
    }
}
