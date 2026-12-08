using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace El1teSpr1ntTrack.Infrastructure.Data.Migrations
{
    /// <inheritdoc />
    public partial class TrackRegistrationFirstViewAndGameChanger : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Earlier versions did not distinguish unopened records from records that were only read.
            // Move legacy New (0) to FollowUp (1), without fabricating a review.
            migrationBuilder.Sql("UPDATE [RegistrationSubmissions] SET [Status] = 1, [Revision] = NEWID() WHERE [Status] = 0");
            migrationBuilder.AddColumn<bool>(
                name: "AddedToGameChanger",
                table: "RegistrationSubmissions",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "FirstView",
                table: "RegistrationReviews",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "GameChangerChangedTo",
                table: "RegistrationReviews",
                type: "bit",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "AddedToGameChanger",
                table: "RegistrationSubmissions");

            migrationBuilder.DropColumn(
                name: "FirstView",
                table: "RegistrationReviews");

            migrationBuilder.DropColumn(
                name: "GameChangerChangedTo",
                table: "RegistrationReviews");
        }
    }
}
