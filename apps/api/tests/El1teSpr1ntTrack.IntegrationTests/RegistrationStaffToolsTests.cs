using System.Security.Claims;
using System.Text.Json;
using El1teSpr1ntTrack.Api.Controllers.Registration;
using El1teSpr1ntTrack.Application.Interfaces;
using El1teSpr1ntTrack.Core.Entities;
using El1teSpr1ntTrack.Core.Enums;
using El1teSpr1ntTrack.Infrastructure.Data;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

namespace El1teSpr1ntTrack.IntegrationTests;

public sealed class RegistrationStaffToolsTests
{
    private static readonly CancellationToken Ct = CancellationToken.None;
    private sealed class Clock : IClock { public DateTimeOffset UtcNow => new(2027, 2, 8, 17, 0, 0, TimeSpan.Zero); }

    private static El1teDbContext Database() => new(new DbContextOptionsBuilder<El1teDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private static ControllerContext Identity(Guid id) => new()
    {
        HttpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity([new(ClaimTypes.NameIdentifier, id.ToString()),
                new(ClaimTypes.Role, nameof(UserRole.Admin))], "test"))
        }
    };
    private static RegistrationSubmission Athlete(string name, IntakeStatus status, IntakeKind kind = IntakeKind.Application,
        string email = "parent@example.test") => new()
    {
        SeasonYear = 2027, Kind = kind, Status = status, ReceiptReference = "EL-" + name, AthleteFirstName = name,
        AthleteLastName = "Example", GuardianEmail = email, GuardianPhone = "4125550100", SchoolGrade = "6",
        Gender = "Female", DateOfBirth = new(2015, 6, 15), StreetAddress = "1 Example Lane", City = "Example",
        State = "PA", PostalCode = "15201", CompetitionReady = true, Transfer = TransferStatus.NotNeeded
    };
    private static async Task<User> Seed(El1teDbContext db)
    {
        var staff = new User { Role = UserRole.Admin, RegistrationToolsAccess = true };
        db.Users.Add(staff);
        db.RegistrationSeasons.Add(new() { Year = 2027, OpeningDate = new(2026, 11, 27), EndDate = new(2027, 8, 1) });
        await db.SaveChangesAsync(Ct);
        return staff;
    }
    private static RegistrationToolsController Tools(El1teDbContext db, Guid actor, bool enabled = true) =>
        new(db, new Clock(), new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            [RegistrationToolsRules.EmailEnabledKey] = enabled.ToString(),
            [RegistrationToolsRules.RosterEmailEnabledKey] = enabled.ToString(),
            [RegistrationToolsRules.ExportEnabledKey] = enabled.ToString()
        }).Build()) { ControllerContext = Identity(actor) };
    private static JsonElement Body(IActionResult result)
        => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value, JsonSerializerOptions.Web);

    [Fact]
    public async Task RosterAudienceExcludesStaffSuppressedAndDuplicatesAndDeduplicatesSiblings()
    {
        await using var db = Database();
        var newcomer = Athlete("Confirmed", IntakeStatus.Interested, email: "FanFamily@example.test");
        newcomer.AddedToGameChanger = true;
        newcomer.SecondaryGuardianEmail = "second@example.test";
        var returning = Athlete("Returning", IntakeStatus.Enrolled, IntakeKind.Returning, "fanfamily@example.test");
        returning.SecondaryGuardianEmail = "suppressed@example.test";
        var returningNotEnrolled = Athlete("ReturningNotEnrolled", IntakeStatus.Interested, IntakeKind.Returning, "last-year@example.test");
        returningNotEnrolled.AddedToGameChanger = true;
        var declined = Athlete("Declined", IntakeStatus.NotInterested, email: "declined@example.test");
        declined.AddedToGameChanger = true;
        var closed = Athlete("Archived", IntakeStatus.Closed, email: "archived@example.test");
        closed.AddedToGameChanger = true;
        var duplicate = Athlete("Duplicate", IntakeStatus.Enrolled, email: "duplicate@example.test");
        duplicate.DuplicateOfId = Guid.NewGuid();
        var past = Athlete("Past", IntakeStatus.Enrolled, email: "past@example.test");
        past.SeasonYear = 2026;
        db.AddRange(newcomer, returning, returningNotEnrolled, declined, closed, duplicate, past);
        db.AddRange(
            new ClubRosterContact { SeasonYear = 2027, AthleteKey = "athlete-1", Email = "FanFamily@example.test" },
            new ClubRosterContact { SeasonYear = 2027, AthleteKey = "athlete-2", Email = "fanfamily@example.test" },
            new ClubRosterContact { SeasonYear = 2027, Email = "staff@example.test" },
            new ClubRosterContact { SeasonYear = 2027, AthleteKey = "athlete-3", Email = "duplicate@example.test", RegistrationId = duplicate.Id },
            new ClubRosterContact { SeasonYear = 2027, AthleteKey = "athlete-4", Email = "suppressed@example.test" },
            new ClubRosterContact { SeasonYear = 2026, AthleteKey = "athlete-4", Email = "suppressed@example.test", Suppressed = true });
        await db.SaveChangesAsync(Ct);
        Assert.Equal(new[] { "fanfamily@example.test", "second@example.test" }, await RegistrationToolsRules.RosterAudience(db, 2027, Ct));
    }

    [Fact]
    public async Task RosterViewShowsReasonsAndContactProblemsWithoutReturningAddresses()
    {
        await using var db = Database();
        await Seed(db);
        var member = Athlete("Member", IntakeStatus.Enrolled);
        member.SecondaryGuardianEmail = "bad-address";
        db.Add(member);
        await db.SaveChangesAsync(Ct);
        var result = Body(await new ClubRosterController(db).Roster(2027, Ct));
        Assert.Equal(1, result.GetProperty("recipientCount").GetInt32());
        var row = result.GetProperty("athletes")[0];
        Assert.Equal("Enrolled", row.GetProperty("reason").GetString());
        Assert.Equal("Invalid", row.GetProperty("secondary").GetString());
        Assert.DoesNotContain("@example.test", result.GetRawText());
        Assert.Empty(db.ClubRosterContacts);
    }

    [Fact]
    public async Task BoosterRosterOnlyShowsEligibleAthletesAndGuardianContactFields()
    {
        await using var db = Database();
        var staff = await Seed(db);
        var controller = new BoosterAnnouncementsController(db, new Clock(), new ConfigurationBuilder().Build()) { ControllerContext = Identity(staff.Id) };
        Assert.IsType<ForbidResult>(await controller.Roster(Ct));
        staff.Role = UserRole.Booster;
        var enrolled = Athlete("Rostered", IntakeStatus.Enrolled);
        enrolled.GuardianName = "Primary Fictional";
        enrolled.SecondaryGuardianName = "Secondary Fictional";
        enrolled.SecondaryGuardianEmail = "second@example.test";
        enrolled.SecondaryGuardianPhone = "4125550199";
        db.AddRange(enrolled, Athlete("NotRostered", IntakeStatus.Interested, IntakeKind.Returning));
        await db.SaveChangesAsync(Ct);
        var payload = Body(await controller.Roster(Ct));
        Assert.Equal(1, payload.GetProperty("total").GetInt32());
        var member = payload.GetProperty("athletes")[0];
        Assert.Equal("Primary Fictional", member.GetProperty("primary").GetProperty("name").GetString());
        Assert.Equal("second@example.test", member.GetProperty("secondary").GetProperty("email").GetString());
        Assert.Equal("4125550199", member.GetProperty("secondary").GetProperty("phone").GetString());
        Assert.DoesNotContain("Example Lane", payload.GetRawText());
        Assert.DoesNotContain("dateOfBirth", payload.GetRawText());
        Assert.DoesNotContain("receiptReference", payload.GetRawText());

        staff.IsActive = false;
        await db.SaveChangesAsync(Ct);
        Assert.IsType<ForbidResult>(await controller.Roster(Ct));
    }

    [Fact]
    public async Task RegularAdminCanPreviewEmailWithoutAauGrantButInactiveAndBoosterCannot()
    {
        await using var db = Database();
        var staff = await Seed(db);
        staff.RegistrationToolsAccess = false;
        db.Add(Athlete("Fictional", IntakeStatus.Enrolled));
        await db.SaveChangesAsync(Ct);
        var controller = Tools(db, staff.Id);
        var workspace = Body(await controller.Tools(Ct));
        Assert.True(workspace.GetProperty("emailEnabled").GetBoolean());
        Assert.False(workspace.GetProperty("exportEnabled").GetBoolean());
        Assert.IsType<ForbidResult>(await controller.PreviewExport(new(RegistrationExport.AthleticRoster, null), Ct));
        var preview = Body(await controller.PreviewUpdate(new("A&B", "Test\nmessage"), Ct));
        Assert.Equal(1, preview.GetProperty("count").GetInt32());
        Assert.Equal("Test\nmessage\n\nEl1te Spr1nt Athlet1cs · Current-season club update", preview.GetProperty("body").GetString());
        Assert.DoesNotContain("@example.test", preview.GetRawText());
        Assert.IsType<ForbidResult>(await Tools(db, staff.Id, false).PrepareEmailDraft(new(Guid.Empty), Ct));
        staff.IsActive = false;
        await db.SaveChangesAsync(Ct);
        Assert.IsType<ForbidResult>(await controller.PreviewUpdate(new("Subject", "Message"), Ct));
        staff.IsActive = true;
        staff.Role = UserRole.Booster;
        await db.SaveChangesAsync(Ct);
        Assert.IsType<ForbidResult>(await controller.PrepareEmailDraft(new(Guid.Empty), Ct));
    }

    [Fact]
    public void EmailClientDraftHasNoToOrCcAndNeverTruncatesOrUsesRealDemoAddresses()
    {
        var draft = RegistrationToolsRules.EmailClientDraft("A&B", "First\nSecond", ["parent+one@example.test"], true);
        Assert.Equal("mailto:?bcc=parent%2Bone%40example.test&subject=A%26B&body=First%0D%0ASecond", draft);
        Assert.Null(RegistrationToolsRules.EmailClientDraft("Test", "Test", ["parent@real-domain.com"], true));
        Assert.Null(RegistrationToolsRules.EmailClientDraft("Test", "Test", ["\"one,two\"@example.test"], false));
        Assert.Null(RegistrationToolsRules.EmailClientDraft("Test", new string('é', 320), ["parent@example.test"], true));
        Assert.Null(RegistrationToolsRules.EmailClientDraft("Test", "Test", Enumerable.Range(1, 21).Select(i => $"family{i}@example.test").ToArray(), true));
        Assert.Equal("[El1te Boosters] Notes", RegistrationToolsRules.EmailSubject("Notes", true));
        Assert.Equal("Message\n\nEl1te Boosters", RegistrationToolsRules.EmailBody("Message", true));
    }

    [Fact]
    public async Task DashboardSummarizesLatestAvailableSeasonWithoutReturningFamilyData()
    {
        await using var db = Database();
        var controller = new RegistrationAdminController(db, new Clock());
        Assert.IsType<NoContentResult>(await controller.Dashboard(Ct));
        await Seed(db);
        db.RegistrationSeasons.Add(new() { Year = 2028, PurgedAtUtc = DateTimeOffset.UnixEpoch });
        var old = Athlete("Past", IntakeStatus.New);
        old.SeasonYear = 2026;
        db.AddRange(old, Athlete("Pending", IntakeStatus.New), Athlete("CallBack", IntakeStatus.FollowUp),
            Athlete("Declined", IntakeStatus.NotInterested), Athlete("Member", IntakeStatus.Enrolled),
            Athlete("Returning", IntakeStatus.Enrolled, IntakeKind.Returning));
        await db.SaveChangesAsync(Ct);
        var result = Body(await controller.Dashboard(Ct));
        Assert.Equal(2027, result.GetProperty("year").GetInt32());
        Assert.Equal("Closed", result.GetProperty("intake").GetString());
        Assert.Equal(2, result.GetProperty("needsFollowUp").GetInt32());
        Assert.Equal(4, result.GetProperty("applications").GetInt32());
        Assert.Equal(1, result.GetProperty("returning").GetInt32());
        Assert.Equal(2, result.GetProperty("enrolled").GetInt32());
        Assert.DoesNotContain("parent@example.test", result.GetRawText());
        Assert.DoesNotContain("EL-", result.GetRawText());
    }

    [Fact]
    public async Task QueuesSeparateDeclinedFromClosedAndRetainExistingMilestones()
    {
        await using var db = Database();
        db.AddRange(Athlete("New", IntakeStatus.New), Athlete("Offered", IntakeStatus.Offered),
            Athlete("Declined", IntakeStatus.NotInterested), Athlete("OldClosed", IntakeStatus.Closed),
            Athlete("Returning", IntakeStatus.Enrolled, IntakeKind.Returning));
        await db.SaveChangesAsync(Ct);
        var controller = new RegistrationAdminController(db, new Clock());
        var json = Body(await controller.Queue(new(2027, IntakeKind.Application, 1, null, null, null, null,
            RegistrationAdminController.ApplicationQueue.NotInterested), Ct));
        Assert.Equal("Declined", json.GetProperty("items")[0].GetProperty("athleteFirstName").GetString());
        Assert.DoesNotContain("dateOfBirth", json.GetRawText());
        var counts = json.GetProperty("bucketCounts");
        Assert.Equal(1, counts.GetProperty("Closed").GetInt32());
        Assert.Equal(1, counts.GetProperty("Interested").GetInt32());
        Assert.Equal(0, counts.GetProperty("Enrolled").GetInt32());
        var all = Body(await controller.Queue(new(2027, IntakeKind.Application, 1, null, null, null, null,
            RegistrationAdminController.ApplicationQueue.AllActive), Ct));
        Assert.Equal(counts.GetProperty("AllActive").GetInt32(), all.GetProperty("count").GetInt32());
        Assert.DoesNotContain("OldClosed", all.GetRawText());
        Assert.DoesNotContain("Returning", all.GetRawText());
        Assert.True(IntakeRules.CanTransition(IntakeKind.Application, IntakeStatus.NotInterested, IntakeStatus.FollowUp));
        Assert.True(IntakeRules.CanTransition(IntakeKind.Application, IntakeStatus.Enrolled, IntakeStatus.NotInterested));
        Assert.True(IntakeRules.CanTransition(IntakeKind.Returning, IntakeStatus.New, IntakeStatus.Interested));
        Assert.False(IntakeRules.CanTransition(IntakeKind.Returning, IntakeStatus.FollowUp, IntakeStatus.New));
    }

    [Fact]
    public async Task BothQueuesSortAllUnopenedAheadOfFollowUpBeforePaginating()
    {
        await using var db = Database();
        foreach (var kind in new[] { IntakeKind.Application, IntakeKind.Returning })
        {
            for (var i = 1; i <= 21; i++)
            {
                var row = Athlete($"{kind}New{i:D2}", IntakeStatus.New, kind);
                row.SubmittedAtUtc = DateTimeOffset.UnixEpoch.AddDays(i);
                db.Add(row);
            }
            var waiting = Athlete($"{kind}Waiting", IntakeStatus.Waitlisted, kind);
            waiting.AddedToGameChanger = true;
            waiting.SubmittedAtUtc = DateTimeOffset.UnixEpoch;
            db.Add(waiting);
        }
        await db.SaveChangesAsync(Ct);
        var controller = new RegistrationAdminController(db, new Clock());
        foreach (var kind in new[] { IntakeKind.Application, IntakeKind.Returning })
        {
            var request = new RegistrationAdminController.QueueRequest(2027, kind, 1, null, null, null, null,
                RegistrationAdminController.ApplicationQueue.AllActive);
            var firstPage = Body(await controller.Queue(request, Ct));
            Assert.Equal($"{kind}New21", firstPage.GetProperty("items")[0].GetProperty("athleteFirstName").GetString());
            var secondPage = Body(await controller.Queue(request with { Page = 2 }, Ct));
            Assert.Equal($"{kind}New01", secondPage.GetProperty("items")[0].GetProperty("athleteFirstName").GetString());
            var waiting = Body(await controller.Queue(request with { Bucket = RegistrationAdminController.ApplicationQueue.AwaitingFamily }, Ct));
            Assert.Equal(1, waiting.GetProperty("count").GetInt32());
            Assert.True(waiting.GetProperty("items")[0].GetProperty("addedToGameChanger").GetBoolean());
        }
    }

    [Fact]
    public async Task MemberPreviewDeduplicatesEnrolledGuardiansAndRechecksPermission()
    {
        await using var db = Database();
        var staff = await Seed(db);
        db.AddRange(Athlete("NewMember", IntakeStatus.Enrolled), Athlete("ReturningSibling", IntakeStatus.Enrolled, IntakeKind.Returning, " PARENT@example.test "),
            Athlete("Offered", IntakeStatus.Offered, email: "not-member@example.test"),
            Athlete("ReturningMember", IntakeStatus.Enrolled, IntakeKind.Returning, "second@example.test"));
        await db.SaveChangesAsync(Ct);
        var preview = new RegistrationToolsController.PreviewRequest("Practice update", "Use the west gate.");
        Assert.IsType<ForbidResult>(await Tools(db, staff.Id, false).PreviewUpdate(preview, Ct));
        var response = Body(await Tools(db, staff.Id).PreviewUpdate(preview, Ct));
        Assert.Equal(2, response.GetProperty("count").GetInt32());
        Assert.DoesNotContain("@example.test", response.GetRawText());
        Assert.Empty(db.RegistrationMemberDeliveries);
        staff.RegistrationToolsAccess = false;
        await db.SaveChangesAsync(Ct);
        Assert.Equal(2, Body(await Tools(db, staff.Id).PreviewUpdate(preview, Ct)).GetProperty("count").GetInt32());
        staff.IsActive = false;
        await db.SaveChangesAsync(Ct);
        Assert.IsType<ForbidResult>(await Tools(db, staff.Id).PreviewUpdate(preview, Ct));
    }

    [Fact]
    public async Task ExportOmitsReturningAndRequiresFreshCompleteRecordsAndGuardianPermission()
    {
        await using var db = Database();
        var staff = await Seed(db);
        var eligible = Athlete("Jordan", IntakeStatus.Enrolled);
        var incomplete = Athlete("Lane", IntakeStatus.Enrolled);
        incomplete.DateOfBirth = null;
        var returning = Athlete("Terry", IntakeStatus.Enrolled, IntakeKind.Returning);
        db.AddRange(eligible, incomplete, returning);
        await db.SaveChangesAsync(Ct);
        var controller = Tools(db, staff.Id);
        var request = new RegistrationToolsController.ExportRequest(RegistrationExport.AthleticRoster, [eligible.Id]);
        var preview = Body(await controller.PreviewExport(request, Ct));
        Assert.DoesNotContain("Terry", preview.GetRawText());
        Assert.DoesNotContain("06/15/2015", preview.GetRawText());
        Assert.Contains("DOB", preview.GetRawText());
        Assert.IsType<BadRequestObjectResult>(await controller.DownloadExport(request, Ct));
        Assert.IsType<ConflictObjectResult>(await controller.DownloadExport(request with { Selected = [eligible.Id, returning.Id],
            GuardianAuthorizationVerified = true }, Ct));
        var csv = Body(await controller.DownloadExport(request with { GuardianAuthorizationVerified = true }, Ct)).GetProperty("csv").GetString();
        Assert.Contains("\"Jordan\",\"Example\",\"F\",\"6\",\"06/15/2015\"", csv);
        Assert.DoesNotContain("parent@example.test", csv);
        Assert.DoesNotContain("Example Lane", csv);
        Assert.Equal("RegistrationAthleteExport", Assert.Single(db.AdminActivityLogs).Action);
        Assert.Equal("\"'=1+1\"", RegistrationToolsRules.CsvField("=1+1"));
    }
}
