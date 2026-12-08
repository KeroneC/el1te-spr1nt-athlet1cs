using El1teSpr1ntTrack.Api.Authorization;
using El1teSpr1ntTrack.Api.Configuration;
using El1teSpr1ntTrack.Api.Controllers.Registration;
using El1teSpr1ntTrack.Application.Common.Exceptions;
using El1teSpr1ntTrack.Application.Interfaces;
using El1teSpr1ntTrack.Core.Entities;
using El1teSpr1ntTrack.Infrastructure.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Text.Json;

namespace El1teSpr1ntTrack.IntegrationTests;

public sealed class RegistrationIntakeTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 27, 12, 0, 0, TimeSpan.Zero);
    private sealed class FixedClock : IClock { public DateTimeOffset UtcNow => Now; }
    private static RegistrationSeason Season() => new()
    {
        Year = 2027, AgeGroups = "10U\n12U", OpeningDate = new(2026, 11, 27),
        FirstPracticeDate = new(2026, 12, 5), EndDate = new(2027, 8, 1)
    };
    private static IntakeRequest Request() => new(2027, Guid.NewGuid(), IntakeKind.Application, "instagram", "guardian@example.test",
        "Jordan", "Test Guardian", null, "12U", PracticeAvailability.Yes, null,
        PriorClubAnswer.Yes, "Previous Club", ["USATF", "AAU"], "2026-10", null);

    private static IntakeRequest FullRequest() => Request() with
    {
        ApplicationVersion = IntakeRules.CurrentApplicationVersion, AthleteLastName = "Test",
        DateOfBirth = "2019-12-05", SchoolGrade = "Not applicable", SchoolDistrict = "Not sure / not applicable", Gender = "Female",
        GuardianPhone = "412-555-0100", StreetAddress = "1 Synthetic Lane", City = "Sample City", State = "PA",
        PostalCode = "15201", EmergencyContactName = "Example Contact", EmergencyContactPhone = "412-555-0101",
        EmergencyContactRelationship = "Family friend", AgeGroup = null, Availability = null
    };

    [Fact]
    public async Task PublicSeasonDoesNotRevealExactFirstPracticeDateWhenOpen()
    {
        await using var db = new El1teDbContext(new DbContextOptionsBuilder<El1teDbContext>()
            .UseInMemoryDatabase($"registration-practice-privacy-{Guid.NewGuid():N}").Options);
        var season = Season();
        season.Title = "Indoor season";
        season.PracticeSchedule = "Details to follow";
        season.IsOpen = true;
        season.OpenedAtUtc = Now;
        db.RegistrationSeasons.Add(season);
        await db.SaveChangesAsync();

        var response = Assert.IsType<OkObjectResult>(await new RegistrationPublicController(db, new FixedClock(), new(null, null))
            .Season(CancellationToken.None));
        var fields = JsonSerializer.SerializeToElement(response.Value, JsonSerializerOptions.Web);
        Assert.True(fields.GetProperty("isOpen").GetBoolean());
        Assert.Equal("Details to follow", fields.GetProperty("practiceSchedule").GetString());
        Assert.False(fields.TryGetProperty("firstPracticeDate", out _));
        Assert.False(fields.TryGetProperty("endDate", out _));
        Assert.DoesNotContain("2026-12-05", fields.GetRawText());
        Assert.Equal(new DateOnly(2026, 12, 5), season.FirstPracticeDate);
    }

    [Theory]
    [InlineData("2019-12-06")]
    [InlineData("2020-12-05")]
    [InlineData("2007-12-05")]
    [InlineData("2027-01-01")]
    [InlineData("2020-02-30")]
    [InlineData("12/05/2020")]
    [InlineData("")]
    public void FullApplicationRejectsBirthDatesThatAreInvalidFutureOrOutsideTheAgeRange(string birthDate)
    {
        var error = Assert.Throws<CmsRequestValidationException>(() => IntakeRules.Normalize(
            FullRequest() with { DateOfBirth = birthDate }, Season(), Now));
        Assert.Contains("dateOfBirth", error.Errors.Keys);
    }

    [Fact]
    public void FullApplicationAcceptsExactSeventhBirthdayByFirstPracticeAndLeavesOptionalFieldsBlank()
    {
        var request = FullRequest();
        var item = IntakeRules.Normalize(request, Season(), Now);
        Assert.Equal(new DateOnly(2019, 12, 5), item.DateOfBirth);
        Assert.Equal("Not applicable", item.SchoolGrade);
        Assert.Equal("Not sure / not applicable", item.SchoolDistrict);
        Assert.Null(item.AgeGroup);
        Assert.Equal("Female", item.Gender);
        Assert.Null(item.SecondaryGuardianName);
        Assert.Equal("Family friend", item.EmergencyContactRelationship);
        Assert.NotNull(IntakeRules.Normalize(request with { DateOfBirth = "2008-12-05" }, Season(), Now).DateOfBirth);
        Assert.NotNull(IntakeRules.Normalize(request with { DateOfBirth = "2007-12-06" }, Season(), Now).DateOfBirth);
    }

    [Fact]
    public void AgeRuleDoesNotInvalidatePreviouslySavedApplications()
    {
        var request = FullRequest() with { DateOfBirth = "2020-12-05" };
        var item = IntakeRules.Normalize(request, Season(), Now, isReplay: true);
        Assert.Equal(new DateOnly(2020, 12, 5), item.DateOfBirth);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("Prefer not to answer")]
    [InlineData("Other")]
    public void NewApplicationsRequireOneOfTwoGenderChoices(string? gender)
    {
        var error = Assert.Throws<CmsRequestValidationException>(() =>
            IntakeRules.Normalize(FullRequest() with { Gender = gender }, Season(), Now));
        Assert.Equal("Choose Female or Male.", Assert.Single(error.Errors["gender"]));
        Assert.Equal("Male", IntakeRules.Normalize(FullRequest() with { Gender = "Male" }, Season(), Now).Gender);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("Prefer not to answer")]
    public void PreviouslySavedApplicationsKeepTheirOriginalGenderAnswerAndRetryDigest(string? historicalGender)
    {
        var season = Season();
        var request = FullRequest() with { ApplicationVersion = 2, Gender = historicalGender, Availability = PracticeAvailability.Yes };
        var saved = IntakeRules.Normalize(request with { Gender = "Female" }, season, Now);
        saved.Gender = historicalGender; // Represent the exact record written before Gender was required.
        var replay = IntakeRules.Normalize(request, season, Now, isReplay: true);
        var changed = IntakeRules.Normalize(request with { Gender = "Female" }, season, Now, isReplay: true);
        Assert.Equal(historicalGender, replay.Gender);
        Assert.Equal(IntakeRules.RequestDigest(saved), IntakeRules.RequestDigest(replay));
        Assert.NotEqual(IntakeRules.RequestDigest(saved), IntakeRules.RequestDigest(changed));
    }

    [Theory]
    [InlineData(null, "Enter the last meet month and year.")]
    [InlineData("", "Enter the last meet month and year.")]
    [InlineData("2026-13", "Enter a valid past or current month and year.")]
    [InlineData("2026-12", "Enter a valid past or current month and year.")]
    public void CurrentApplicationRequiresAValidLastMeetMonthWithPriorClub(string? month, string expected)
    {
        var error = Assert.Throws<CmsRequestValidationException>(() =>
            IntakeRules.Normalize(FullRequest() with { LastMeetMonth = month }, Season(), Now));
        Assert.Equal(expected, Assert.Single(error.Errors["lastMeetMonth"]));
        Assert.DoesNotContain("availability", error.Errors.Keys);
    }

    [Theory]
    [InlineData(PriorClubAnswer.Yes, "2026-11")]
    [InlineData(PriorClubAnswer.No, null)]
    [InlineData(PriorClubAnswer.Unsure, null)]
    public void CurrentApplicationStoresMonthOnlyWhenApplicableAndIgnoresOldAvailability(PriorClubAnswer prior, string? expected)
    {
        var item = IntakeRules.Normalize(FullRequest() with {
            PriorClub = prior, LastMeetMonth = "2026-11", Availability = PracticeAvailability.Yes
        }, Season(), Now);
        Assert.Equal(expected, item.LastMeetMonth);
        Assert.Null(item.Availability);
    }

    [Fact]
    public void VersionTwoApplicationsCannotStartANewSubmissionButRetainTheirOptionalMonthAndOriginalDigest()
    {
        var request = FullRequest() with { ApplicationVersion = 2, LastMeetMonth = null, Availability = PracticeAvailability.Yes };
        Assert.False(IntakeRules.IsCurrentApplication(request));
        var item = IntakeRules.Normalize(request, Season(), Now, isReplay: true);
        Assert.Equal(2, item.ApplicationVersion);
        Assert.Null(item.LastMeetMonth);
        Assert.Equal(PracticeAvailability.Yes, item.Availability);
        var legacy = new {
            item.RequestKey, item.Kind, item.GuardianEmail, item.GuardianName, item.GuardianPhone,
            item.AthleteFirstName, item.AgeGroup, item.Availability, item.Experience, item.PriorClub,
            item.ClubName, item.Affiliations, item.LastMeetMonth
        };
        var historicalJson = JsonSerializer.SerializeToUtf8Bytes(new {
            legacy, item.ApplicationVersion, item.AthleteLastName, item.DateOfBirth, item.SchoolGrade,
            item.SchoolDistrict, item.Gender, item.StreetAddress, item.AddressLine2, item.City,
            item.State, item.PostalCode, item.SecondaryGuardianName, item.SecondaryGuardianEmail,
            item.SecondaryGuardianPhone, item.EmergencyContactName, item.EmergencyContactPhone,
            item.EmergencyContactRelationship
        });
        Assert.Equal(Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(historicalJson)), IntakeRules.RequestDigest(item));
    }

    [Theory]
    [InlineData("2020-02-29", true)]
    [InlineData("2008-02-29", false)]
    public void LeapDayUsesFebruary28InANonLeapYear(string birthDate, bool eligible)
    {
        var season = Season();
        season.FirstPracticeDate = new DateOnly(2027, 2, 28);
        var request = FullRequest() with { DateOfBirth = birthDate };
        if (eligible)
            Assert.NotNull(IntakeRules.Normalize(request, season, Now).DateOfBirth);
        else
            Assert.Contains("dateOfBirth", Assert.Throws<CmsRequestValidationException>(() =>
                IntakeRules.Normalize(request, season, Now)).Errors.Keys);
    }

    [Fact]
    public void FullApplicationRequiresHouseholdAndEmergencyContactButReturningIgnoresThem()
    {
        var request = FullRequest() with { GuardianPhone = "", StreetAddress = "", EmergencyContactPhone = "", SchoolGrade = "14" };
        var error = Assert.Throws<CmsRequestValidationException>(() => IntakeRules.Normalize(request, Season(), Now));
        foreach (var field in new[] { "guardianPhone", "streetAddress", "emergencyContactPhone", "schoolGrade" })
            Assert.Contains(field, error.Errors.Keys);
        var returning = IntakeRules.Normalize(request with { Kind = IntakeKind.Returning }, Season(), Now);
        Assert.Null(returning.ApplicationVersion);
        Assert.Null(returning.DateOfBirth);
        Assert.Null(returning.StreetAddress);
        Assert.Null(returning.EmergencyContactName);
        Assert.Null(returning.SchoolDistrict);
        Assert.Null(returning.Gender);
    }

    [Fact]
    public void StaleReceiptDigestStaysCompatibleAndNewDigestIncludesPrivateFields()
    {
        foreach (var kind in new[] { IntakeKind.Application, IntakeKind.Returning })
        {
            var item = IntakeRules.Normalize(Request() with { Kind = kind }, Season(), Now);
            var legacyBytes = System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(new
            {
                item.RequestKey, item.Kind, item.GuardianEmail, item.GuardianName,
                item.GuardianPhone, item.AthleteFirstName, item.AgeGroup, item.Availability,
                item.Experience, item.PriorClub, item.ClubName, item.Affiliations, item.LastMeetMonth
            });
            Assert.Equal(Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(legacyBytes)), IntakeRules.RequestDigest(item));
        }
        Assert.False(IntakeRules.IsCurrentApplication(Request()));

        var request = FullRequest();
        var season = Season();
        var original = IntakeRules.RequestDigest(IntakeRules.Normalize(request, season, Now));
        var changed = IntakeRules.RequestDigest(IntakeRules.Normalize(request with { EmergencyContactPhone = "412-555-0199" }, season, Now));
        Assert.NotEqual(original, changed);
        season.FirstPracticeDate = season.OpeningDate;
        Assert.Equal(original, IntakeRules.RequestDigest(IntakeRules.Normalize(request, season, Now, isReplay: true)));
    }

    [Fact]
    public void ExistingSeasonWithoutFirstPracticeFailsClosedWithoutLosingManualState()
    {
        var season = Season();
        season.IsOpen = true;
        season.FirstPracticeDate = null;
        Assert.False(IntakeRules.IsOpen(season, Now));
        var status = RegistrationAdminController.GetAvailability(season, [season], IntakeRules.LocalDate(Now));
        Assert.Equal("Closed", status.PublicState);
        Assert.Contains("first practice", status.OpeningBlockedReason);
        Assert.True(season.IsOpen);
    }

    [Fact]
    public void ApplicationFlagsPriorClubAndPreservesBothAffiliations()
    {
        var item = IntakeRules.Normalize(Request(), Season(), Now);
        Assert.Equal(TransferStatus.NeedsReview, item.Transfer);
        Assert.Equal("AAU,USATF", item.Affiliations);
        Assert.Equal("Previous Club", item.ClubName);
        Assert.Equal("2026-10", item.LastMeetMonth);
        Assert.Equal(IntakeChannel.Instagram, item.Channel);
        Assert.Equal(IntakeStatus.New, item.Status);
    }

    [Fact]
    public void ReturningIntakeDoesNotRetainExtraApplicantFieldsOrCampaignValues()
    {
        var item = IntakeRules.Normalize(Request() with { Kind = IntakeKind.Returning, Channel = "unknown-campaign" }, Season(), Now);
        Assert.Null(item.GuardianName);
        Assert.Null(item.AgeGroup);
        Assert.Null(item.PriorClub);
        Assert.Null(item.ClubName);
        Assert.Null(item.Affiliations);
        Assert.Equal(IntakeChannel.Direct, item.Channel);
    }

    [Fact]
    public void NotSureFlagsStaffAndDoesNotStoreHiddenClubFields()
    {
        var item = IntakeRules.Normalize(Request() with { PriorClub = PriorClubAnswer.Unsure }, Season(), Now);
        Assert.Equal(TransferStatus.NeedsReview, item.Transfer);
        Assert.Null(item.ClubName);
        Assert.Null(item.LastMeetMonth);
    }

    [Theory]
    [InlineData(null, "2026-10", "clubName")]
    [InlineData("Test", "2026-13", "lastMeetMonth")]
    [InlineData("Test", "2027-01", "lastMeetMonth")]
    public void ValidatesConditionalClubFields(string? club, string lastMeet, string invalidField)
    {
        var error = Assert.Throws<CmsRequestValidationException>(() => IntakeRules.Normalize(
            Request() with { ClubName = club, LastMeetMonth = lastMeet }, Season(), Now));
        Assert.Contains(invalidField, error.Errors.Keys);
    }

    [Fact]
    public void ConditionalOfferAndEnrollmentDoNotRequireTransferClearanceOrPhotoConsent()
    {
        var item = IntakeRules.Normalize(Request(), Season(), Now);
        ReviewRequest Change(IntakeStatus status, TransferStatus transfer = TransferStatus.NeedsReview, bool ready = false)
            => new(item.Id, item.Revision, status, transfer, IntakePhotoConsent.Declined, ready);
        IntakeRules.ApplyReview(item, Change(IntakeStatus.Offered));
        IntakeRules.ApplyReview(item, Change(IntakeStatus.PaperworkReceived));
        IntakeRules.ApplyReview(item, Change(IntakeStatus.Enrolled) with { ConfirmEnrollmentChange = true });
        Assert.Equal(IntakePhotoConsent.Declined, item.PhotoConsent);
        Assert.False(item.CompetitionReady);
        Assert.Throws<CmsRequestValidationException>(() => IntakeRules.ApplyReview(item, Change(IntakeStatus.Enrolled, ready: true)));
        IntakeRules.ApplyReview(item, Change(IntakeStatus.Enrolled, TransferStatus.Cleared, ready: true));
        Assert.True(item.CompetitionReady);
    }

    [Fact]
    public void ReturningAthleteCanEnrollAfterAnOfferWithoutPaperwork()
    {
        var returning = IntakeRules.Normalize(Request() with { Kind = IntakeKind.Returning }, Season(), Now);
        var newcomer = IntakeRules.Normalize(Request(), Season(), Now);
        ReviewRequest Change(RegistrationSubmission item, IntakeStatus status) =>
            new(item.Id, item.Revision, status, item.Transfer, IntakePhotoConsent.NotRecorded, false);

        foreach (var item in new[] { returning, newcomer })
            IntakeRules.ApplyReview(item, Change(item, IntakeStatus.Offered));

        Assert.Throws<CmsRequestValidationException>(() => IntakeRules.ApplyReview(returning, Change(returning, IntakeStatus.PaperworkReceived)));
        Assert.Throws<CmsRequestValidationException>(() => IntakeRules.ApplyReview(newcomer, Change(newcomer, IntakeStatus.Enrolled)));
        IntakeRules.ApplyReview(returning, Change(returning, IntakeStatus.Enrolled) with { ConfirmEnrollmentChange = true });
        Assert.Equal(IntakeStatus.Enrolled, returning.Status);
        Assert.Equal(IntakePhotoConsent.NotRecorded, returning.PhotoConsent);
    }

    [Fact]
    public void StaffCanCorrectStatusesWithoutChangingGameChangerOrRestoringReadiness()
    {
        var item = IntakeRules.Normalize(Request(), Season(), Now);
        ReviewRequest Change(IntakeStatus status) =>
            new(item.Id, item.Revision, status, TransferStatus.Cleared, IntakePhotoConsent.NotRecorded, false);
        IntakeRules.ApplyReview(item, Change(IntakeStatus.Waitlisted) with { AddedToGameChanger = true });
        Assert.True(item.AddedToGameChanger);
        Assert.False(item.CompetitionReady);
        IntakeRules.ApplyReview(item, Change(IntakeStatus.Enrolled) with { ConfirmEnrollmentChange = true });
        IntakeRules.ApplyReview(item, Change(IntakeStatus.Enrolled) with { CompetitionReady = true });
        Assert.Throws<CmsRequestValidationException>(() => IntakeRules.ApplyReview(item, Change(IntakeStatus.FollowUp)));
        IntakeRules.ApplyReview(item, Change(IntakeStatus.FollowUp) with { ConfirmEnrollmentChange = true, CompetitionReady = true });
        Assert.False(item.CompetitionReady);
        Assert.True(item.AddedToGameChanger);
        IntakeRules.ApplyReview(item, Change(IntakeStatus.Enrolled) with { ConfirmEnrollmentChange = true, AddedToGameChanger = false });
        Assert.False(item.AddedToGameChanger);
        Assert.False(item.CompetitionReady);
    }

    [Fact]
    public void RequiresManualOpeningAndUsesEasternDates()
    {
        var season = Season();
        Assert.False(IntakeRules.IsOpen(season, Now));
        season.IsOpen = true;
        Assert.False(IntakeRules.IsOpen(season, new DateTimeOffset(2026, 11, 27, 4, 59, 0, TimeSpan.Zero)));
        Assert.True(IntakeRules.IsOpen(season, Now));
        Assert.False(IntakeRules.IsOpen(season, Now.AddYears(1)));
        season.PurgedAtUtc = Now;
        Assert.False(IntakeRules.IsOpen(season, Now));
    }

    [Fact]
    public void SeasonCanSaveARealPracticeDateWithoutASeasonEndAndLaterSetItsEnd()
    {
        var season = Season();
        var body = new SeasonRequest(2027, season.Revision, "Test season", new(2026, 11, 27), null, null,
            "Test track", "Evenings", "Follow-up", "We will contact you.", "test@example.test",
            "Explain paperwork when contacting families.", "Reviewer", "Records owner", "2027-02-07");

        IntakeRules.UpdateSeason(season, body);
        Assert.Null(season.EndDate);
        Assert.Equal(new DateOnly(2027, 2, 7), season.FirstPracticeDate);
        Assert.True(IntakeRules.HasValidFirstPracticeDate(season));
        Assert.Equal(new DateOnly(2020, 2, 7), IntakeRules.Normalize(
            FullRequest() with { DateOfBirth = "2020-02-07" }, season, Now).DateOfBirth);
        Assert.Throws<CmsRequestValidationException>(() => IntakeRules.Normalize(
            FullRequest() with { DateOfBirth = "2020-02-08" }, season, Now));
        Assert.Contains("openingDate", Assert.Throws<CmsRequestValidationException>(() =>
            IntakeRules.UpdateSeason(season, body with { OpeningDate = default })).Errors.Keys);
        Assert.Contains("endDate", Assert.Throws<CmsRequestValidationException>(() =>
            IntakeRules.UpdateSeason(season, body with { EndDate = new(2028, 1, 1) })).Errors.Keys);
        Assert.Contains("firstPracticeDate", Assert.Throws<CmsRequestValidationException>(() =>
            IntakeRules.UpdateSeason(season, body with { EndDate = new(2027, 2, 6) })).Errors.Keys);

        var approvedEnd = new DateOnly(2027, 6, 1);
        IntakeRules.UpdateSeason(season, body with { EndDate = approvedEnd });
        Assert.Equal(approvedEnd, season.EndDate);
    }

    [Fact]
    public void TbdIntakeRemainsManualAndCannotBecomeEligibleForCloseout()
    {
        var season = Season();
        season.EndDate = null;
        var later = Now.AddYears(2);
        var today = IntakeRules.LocalDate(later);
        season.IsOpen = true;
        Assert.True(IntakeRules.IsOpen(season, later));
        Assert.Equal("Open", RegistrationAdminController.GetAvailability(season, [season], today).PublicState);
        season.IsOpen = false;
        Assert.False(IntakeRules.IsOpen(season, later));
        Assert.Equal("Closed", RegistrationAdminController.GetAvailability(season, [season], today).PublicState);
        Assert.False(IntakeRules.IsCloseoutEligible(season, today));
        season.FirstPracticeDate = null;
        Assert.NotNull(RegistrationAdminController.GetAvailability(season, [season], today).OpeningBlockedReason);

        var end = new DateOnly(2027, 8, 1);
        season.EndDate = end;
        Assert.False(IntakeRules.IsCloseoutEligible(season, end.AddDays(89)));
        Assert.True(IntakeRules.IsCloseoutEligible(season, end.AddDays(90)));
        season.IsOpen = true;
        Assert.False(IntakeRules.IsCloseoutEligible(season, today));
        season.IsOpen = false;
        season.PurgedAtUtc = later;
        Assert.False(IntakeRules.IsCloseoutEligible(season, today));
    }

    [Fact]
    public void StaffAvailabilityDistinguishesThePublicWindowFromTheManualSwitch()
    {
        var season = Season();
        var beforeOpening = IntakeRules.LocalDate(new DateTimeOffset(2026, 11, 27, 4, 59, 0, TimeSpan.Zero));
        var openingDay = IntakeRules.LocalDate(Now);
        var upcoming = RegistrationAdminController.GetAvailability(season, [season], beforeOpening);
        Assert.Equal("Upcoming", upcoming.PublicState);
        Assert.Contains("Eastern time", upcoming.OpeningBlockedReason);
        Assert.Equal("Closed", RegistrationAdminController.GetAvailability(season, [season], openingDay).PublicState);

        season.IsOpen = true;
        Assert.Equal("Open", RegistrationAdminController.GetAvailability(season, [season], openingDay).PublicState);
        var endDate = Assert.IsType<DateOnly>(season.EndDate);
        Assert.Equal("Open", RegistrationAdminController.GetAvailability(season, [season], endDate).PublicState);
        var ended = RegistrationAdminController.GetAvailability(season, [season], endDate.AddDays(1));
        Assert.Equal("Ended", ended.PublicState);
        Assert.True(season.IsOpen);
        Assert.Equal("This season has already ended.", ended.OpeningBlockedReason);
    }

    [Fact]
    public void OnlyTheLatestUnpurgedSeasonCanOpenAndSwitchesCannotOverlap()
    {
        var season = Season();
        var older = new RegistrationSeason { Year = 2026, IsOpen = true };
        var newer = new RegistrationSeason { Year = 2028 };
        var today = IntakeRules.LocalDate(Now);

        Assert.Equal("Only the latest season can be opened.",
            RegistrationAdminController.GetAvailability(season, [season, newer], today).OpeningBlockedReason);
        newer.PurgedAtUtc = Now;
        Assert.Equal("Close the other season’s intake before opening this one.",
            RegistrationAdminController.GetAvailability(season, [older, season, newer], today).OpeningBlockedReason);
        older.IsOpen = false;
        Assert.Null(RegistrationAdminController.GetAvailability(season, [older, season, newer], today).OpeningBlockedReason);
    }

    [Fact]
    public void DatabaseScopesIdempotencyToSeasonAndCascadesPrivateHistory()
    {
        using var db = new El1teDbContext(new DbContextOptionsBuilder<El1teDbContext>()
            .UseSqlServer("Server=(localdb)\\mssqllocaldb;Database=RegistrationModelTest;Trusted_Connection=True").Options);
        var model = db.Model.FindEntityType(typeof(RegistrationSubmission))!;
        Assert.Contains(model.GetIndexes(), index => index.IsUnique &&
            index.Properties.Select(x => x.Name).SequenceEqual(["SeasonYear", "RequestKey"]));
        Assert.DoesNotContain(model.GetIndexes(), index => index.IsUnique && index.Properties.Any(x => x.Name == "GuardianEmail"));
        Assert.Equal(DeleteBehavior.Cascade, Assert.Single(db.Model.FindEntityType(typeof(RegistrationReview))!.GetForeignKeys()).DeleteBehavior);
        Assert.True(db.Model.FindEntityType(typeof(RegistrationSeason))!.FindProperty(nameof(RegistrationSeason.EndDate))!.IsNullable);
        Assert.Equal(CmsAdminAuthorization.PolicyName,
            Assert.Single(typeof(RegistrationAdminController).GetCustomAttributes(typeof(AuthorizeAttribute), false).Cast<AuthorizeAttribute>()).Policy);
        Assert.Equal(CmsAdminAuthorization.SuperAdminPolicyName,
            Assert.Single(typeof(RegistrationAdminController).GetMethod(nameof(RegistrationAdminController.Closeout))!
                .GetCustomAttributes(typeof(AuthorizeAttribute), false).Cast<AuthorizeAttribute>()).Policy);
        Assert.All(typeof(RegistrationPublicController).GetMethods().Where(x => x.GetCustomAttributes(typeof(HttpGetAttribute), false).Length != 0),
            method => Assert.Equal(nameof(RegistrationPublicController.Season), method.Name));
    }
}
