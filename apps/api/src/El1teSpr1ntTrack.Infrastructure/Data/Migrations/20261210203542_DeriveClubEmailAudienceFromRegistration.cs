using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace El1teSpr1ntTrack.Infrastructure.Data.Migrations
{
    /// <inheritdoc />
    public partial class DeriveClubEmailAudienceFromRegistration : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "UsesRegistrationRoster",
                table: "RegistrationMemberUpdates",
                type: "bit",
                nullable: false,
                defaultValue: false);

            // Preserve history without dispatching any deliveries produced under an old audience.
            migrationBuilder.Sql("""
                UPDATE [RegistrationMemberDeliveries]
                SET [State] = CASE WHEN [State] = 1 THEN 3 ELSE 4 END, [Recipient] = NULL
                WHERE [State] IN (0, 1);
                UPDATE [RegistrationMemberUpdates]
                SET [BoosterSubmitted] = 0, [ApprovedByUserId] = NULL, [ApprovedAtUtc] = NULL,
                    [ApprovedRosterRevision] = NULL, [BoosterRevision] = NEWID()
                WHERE [IsBoosterAnnouncement] = 1 AND [QueuedAtUtc] IS NULL;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "UsesRegistrationRoster",
                table: "RegistrationMemberUpdates");
        }
    }
}
