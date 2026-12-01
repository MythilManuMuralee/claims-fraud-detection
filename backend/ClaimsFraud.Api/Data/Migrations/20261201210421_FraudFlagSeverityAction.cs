using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClaimsFraud.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class FraudFlagSeverityAction : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Action",
                table: "FraudFlags",
                type: "nvarchar(60)",
                maxLength: 60,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Severity",
                table: "FraudFlags",
                type: "nvarchar(20)",
                maxLength: 20,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "Action",
                table: "FraudFlags");

            migrationBuilder.DropColumn(
                name: "Severity",
                table: "FraudFlags");
        }
    }
}
