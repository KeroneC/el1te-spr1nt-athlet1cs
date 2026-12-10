using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace El1teSpr1ntTrack.Infrastructure.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddClubRosterAndBoosterAnnouncements : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "BoosterApprover",
                table: "Users",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "ApprovedAtUtc",
                table: "RegistrationMemberUpdates",
                type: "datetimeoffset",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "ApprovedByUserId",
                table: "RegistrationMemberUpdates",
                type: "uniqueidentifier",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "BoosterRevision",
                table: "RegistrationMemberUpdates",
                type: "uniqueidentifier",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "BoosterSubmitted",
                table: "RegistrationMemberUpdates",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "IsBoosterAnnouncement",
                table: "RegistrationMemberUpdates",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<int>(
                name: "PreviewRecipientCount",
                table: "RegistrationMemberUpdates",
                type: "int",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<string>(
                name: "ReturnNote",
                table: "RegistrationMemberUpdates",
                type: "nvarchar(max)",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "UsesClubRoster",
                table: "RegistrationMemberUpdates",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateTable(
                name: "ClubRosterContacts",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    SeasonYear = table.Column<int>(type: "int", nullable: false),
                    AthleteKey = table.Column<string>(type: "nvarchar(100)", maxLength: 100, nullable: false),
                    AthleteName = table.Column<string>(type: "nvarchar(160)", maxLength: 160, nullable: false),
                    ContactName = table.Column<string>(type: "nvarchar(160)", maxLength: 160, nullable: false),
                    Email = table.Column<string>(type: "nvarchar(254)", maxLength: 254, nullable: false),
                    RegistrationId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    Active = table.Column<bool>(type: "bit", nullable: false),
                    Suppressed = table.Column<bool>(type: "bit", nullable: false),
                    VerifiedAtUtc = table.Column<DateTimeOffset>(type: "datetimeoffset", nullable: false),
                    VerifiedById = table.Column<Guid>(type: "uniqueidentifier", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ClubRosterContacts", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ClubRosterContacts_RegistrationSubmissions_RegistrationId",
                        column: x => x.RegistrationId,
                        principalTable: "RegistrationSubmissions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ClubRosterContacts_RegistrationId",
                table: "ClubRosterContacts",
                column: "RegistrationId");

            migrationBuilder.CreateIndex(
                name: "IX_ClubRosterContacts_SeasonYear_AthleteKey_Email",
                table: "ClubRosterContacts",
                columns: new[] { "SeasonYear", "AthleteKey", "Email" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "ClubRosterContacts");

            migrationBuilder.DropColumn(
                name: "BoosterApprover",
                table: "Users");

            migrationBuilder.DropColumn(
                name: "ApprovedAtUtc",
                table: "RegistrationMemberUpdates");

            migrationBuilder.DropColumn(
                name: "ApprovedByUserId",
                table: "RegistrationMemberUpdates");

            migrationBuilder.DropColumn(
                name: "BoosterRevision",
                table: "RegistrationMemberUpdates");

            migrationBuilder.DropColumn(
                name: "BoosterSubmitted",
                table: "RegistrationMemberUpdates");

            migrationBuilder.DropColumn(
                name: "IsBoosterAnnouncement",
                table: "RegistrationMemberUpdates");

            migrationBuilder.DropColumn(
                name: "PreviewRecipientCount",
                table: "RegistrationMemberUpdates");

            migrationBuilder.DropColumn(
                name: "ReturnNote",
                table: "RegistrationMemberUpdates");

            migrationBuilder.DropColumn(
                name: "UsesClubRoster",
                table: "RegistrationMemberUpdates");
        }
    }
}
