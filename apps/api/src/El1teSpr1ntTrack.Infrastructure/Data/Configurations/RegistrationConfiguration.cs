using El1teSpr1ntTrack.Core.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace El1teSpr1ntTrack.Infrastructure.Data.Configurations;

public sealed class ClubRosterContactConfiguration : IEntityTypeConfiguration<ClubRosterContact>
{
    public void Configure(EntityTypeBuilder<ClubRosterContact> builder)
    {
        builder.HasIndex(x => new { x.SeasonYear, x.AthleteKey, x.Email }).IsUnique();
        builder.Property(x => x.AthleteKey).HasMaxLength(100);
        builder.Property(x => x.AthleteName).HasMaxLength(160);
        builder.Property(x => x.ContactName).HasMaxLength(160);
        builder.Property(x => x.Email).HasMaxLength(254);
        builder.HasOne<RegistrationSubmission>().WithMany().HasForeignKey(x => x.RegistrationId).OnDelete(DeleteBehavior.SetNull);
    }
}

public sealed class RegistrationConfiguration : IEntityTypeConfiguration<RegistrationSeason>,
    IEntityTypeConfiguration<RegistrationSubmission>, IEntityTypeConfiguration<RegistrationCount>,
    IEntityTypeConfiguration<RegistrationApplicationAlert>, IEntityTypeConfiguration<RegistrationMemberUpdate>,
    IEntityTypeConfiguration<RegistrationMemberDelivery>
{
    public void Configure(EntityTypeBuilder<RegistrationMemberUpdate> builder)
    {
        builder.Property(x => x.Subject).HasMaxLength(140);
        builder.Property(x => x.Body).HasMaxLength(3000);
        builder.Property(x => x.AudienceDigest).HasMaxLength(64).IsUnicode(false);
        builder.HasIndex(x => new { x.SeasonYear, x.QueuedAtUtc });
        builder.HasMany(x => x.Deliveries).WithOne(x => x.Update).HasForeignKey(x => x.UpdateId).OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<RegistrationSeason>().WithMany().HasForeignKey(x => x.SeasonYear).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<RegistrationMemberDelivery> builder)
    {
        builder.Property(x => x.Recipient).HasMaxLength(254);
        builder.HasIndex(x => new { x.UpdateId, x.Recipient }).IsUnique();
        builder.HasIndex(x => new { x.State, x.ClaimedAtUtc });
    }

    public void Configure(EntityTypeBuilder<RegistrationSeason> builder)
    {
        builder.HasKey(x => x.Year);
        builder.Property(x => x.Year).ValueGeneratedNever();
        builder.Property(x => x.Title).HasMaxLength(120);
        builder.Property(x => x.AgeGroups).HasMaxLength(400);
        builder.Property(x => x.PracticeLocation).HasMaxLength(250);
        builder.Property(x => x.PracticeSchedule).HasMaxLength(500);
        builder.Property(x => x.Fees).HasMaxLength(250);
        builder.Property(x => x.ReplyWindow).HasMaxLength(250);
        builder.Property(x => x.PaperworkEmail).HasMaxLength(254);
        builder.Property(x => x.PaperworkHandoff).HasMaxLength(500);
        builder.Property(x => x.ReviewOwner).HasMaxLength(120);
        builder.Property(x => x.RetentionOwner).HasMaxLength(120);
        builder.Property(x => x.Revision).IsConcurrencyToken();
    }

    public void Configure(EntityTypeBuilder<RegistrationSubmission> builder)
    {
        builder.HasIndex(x => new { x.SeasonYear, x.RequestKey }).IsUnique();
        builder.HasIndex(x => x.ReceiptReference).IsUnique();
        builder.HasIndex(x => new { x.SeasonYear, x.Kind, x.Status, x.SubmittedAtUtc });
        builder.HasIndex(x => new { x.SeasonYear, x.GuardianEmail, x.SubmittedAtUtc });
        builder.HasOne<RegistrationSeason>().WithMany().HasForeignKey(x => x.SeasonYear).OnDelete(DeleteBehavior.Restrict);
        builder.HasMany(x => x.History).WithOne().HasForeignKey(x => x.SubmissionId).OnDelete(DeleteBehavior.Cascade);
        builder.Property(x => x.Revision).IsConcurrencyToken();
        builder.Property(x => x.ReceiptReference).HasMaxLength(20).IsUnicode(false);
        builder.Property(x => x.RequestDigest).HasMaxLength(64).IsUnicode(false);
        builder.Property(x => x.GuardianEmail).HasMaxLength(254);
        builder.Property(x => x.GuardianName).HasMaxLength(100);
        builder.Property(x => x.GuardianPhone).HasMaxLength(32);
        builder.Property(x => x.AthleteFirstName).HasMaxLength(80);
        builder.Property(x => x.AthleteLastName).HasMaxLength(80);
        builder.Property(x => x.SchoolGrade).HasMaxLength(20);
        builder.Property(x => x.SchoolDistrict).HasMaxLength(120);
        builder.Property(x => x.Gender).HasMaxLength(25);
        builder.Property(x => x.StreetAddress).HasMaxLength(160);
        builder.Property(x => x.AddressLine2).HasMaxLength(120);
        builder.Property(x => x.City).HasMaxLength(80);
        builder.Property(x => x.State).HasMaxLength(60);
        builder.Property(x => x.PostalCode).HasMaxLength(20);
        builder.Property(x => x.SecondaryGuardianName).HasMaxLength(100);
        builder.Property(x => x.SecondaryGuardianEmail).HasMaxLength(254);
        builder.Property(x => x.SecondaryGuardianPhone).HasMaxLength(32);
        builder.Property(x => x.EmergencyContactName).HasMaxLength(100);
        builder.Property(x => x.EmergencyContactPhone).HasMaxLength(32);
        builder.Property(x => x.EmergencyContactRelationship).HasMaxLength(80);
        builder.Property(x => x.AgeGroup).HasMaxLength(40);
        builder.Property(x => x.Experience).HasMaxLength(250);
        builder.Property(x => x.ClubName).HasMaxLength(120);
        builder.Property(x => x.Affiliations).HasMaxLength(40);
        builder.Property(x => x.LastMeetMonth).HasMaxLength(7).IsUnicode(false);
    }

    public void Configure(EntityTypeBuilder<RegistrationCount> builder)
    {
        builder.HasKey(x => new { x.SeasonYear, x.Channel });
        builder.HasOne<RegistrationSeason>().WithMany().HasForeignKey(x => x.SeasonYear).OnDelete(DeleteBehavior.Restrict);
    }

    public void Configure(EntityTypeBuilder<RegistrationApplicationAlert> builder)
    {
        builder.Property(x => x.Recipient).HasMaxLength(254);
        builder.Property(x => x.SafeLastError).HasMaxLength(80);
        builder.HasIndex(x => new { x.SubmissionId, x.Recipient }).IsUnique();
        builder.HasIndex(x => new { x.CompletedAtUtc, x.AvailableAtUtc });
        builder.HasOne<RegistrationSubmission>().WithMany().HasForeignKey(x => x.SubmissionId).OnDelete(DeleteBehavior.Cascade);
    }
}
