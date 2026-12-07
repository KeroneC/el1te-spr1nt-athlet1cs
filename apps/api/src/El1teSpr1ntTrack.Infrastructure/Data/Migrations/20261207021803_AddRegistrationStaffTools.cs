using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace El1teSpr1ntTrack.Infrastructure.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddRegistrationStaffTools : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "RegistrationToolsAccess",
                table: "Users",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateTable(
                name: "RegistrationMemberUpdates",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    SeasonYear = table.Column<int>(type: "int", nullable: false),
                    CreatedByUserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    CreatedAtUtc = table.Column<DateTimeOffset>(type: "datetimeoffset", nullable: false),
                    QueuedAtUtc = table.Column<DateTimeOffset>(type: "datetimeoffset", nullable: true),
                    Subject = table.Column<string>(type: "nvarchar(140)", maxLength: 140, nullable: false),
                    Body = table.Column<string>(type: "nvarchar(3000)", maxLength: 3000, nullable: false),
                    AudienceDigest = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_RegistrationMemberUpdates", x => x.Id);
                    table.ForeignKey(
                        name: "FK_RegistrationMemberUpdates_RegistrationSeasons_SeasonYear",
                        column: x => x.SeasonYear,
                        principalTable: "RegistrationSeasons",
                        principalColumn: "Year",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "RegistrationMemberDeliveries",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    UpdateId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Recipient = table.Column<string>(type: "nvarchar(254)", maxLength: 254, nullable: true),
                    State = table.Column<int>(type: "int", nullable: false),
                    ClaimedAtUtc = table.Column<DateTimeOffset>(type: "datetimeoffset", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_RegistrationMemberDeliveries", x => x.Id);
                    table.ForeignKey(
                        name: "FK_RegistrationMemberDeliveries_RegistrationMemberUpdates_UpdateId",
                        column: x => x.UpdateId,
                        principalTable: "RegistrationMemberUpdates",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_RegistrationMemberDeliveries_State_ClaimedAtUtc",
                table: "RegistrationMemberDeliveries",
                columns: new[] { "State", "ClaimedAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_RegistrationMemberDeliveries_UpdateId_Recipient",
                table: "RegistrationMemberDeliveries",
                columns: new[] { "UpdateId", "Recipient" },
                unique: true,
                filter: "[Recipient] IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_RegistrationMemberUpdates_SeasonYear_QueuedAtUtc",
                table: "RegistrationMemberUpdates",
                columns: new[] { "SeasonYear", "QueuedAtUtc" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "RegistrationMemberDeliveries");

            migrationBuilder.DropTable(
                name: "RegistrationMemberUpdates");

            migrationBuilder.DropColumn(
                name: "RegistrationToolsAccess",
                table: "Users");
        }
    }
}
