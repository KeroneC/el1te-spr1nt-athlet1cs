using El1teSpr1ntTrack.Api.Controllers.Registration;
using El1teSpr1ntTrack.Application.Interfaces;
using El1teSpr1ntTrack.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace El1teSpr1ntTrack.Api.Background;

public sealed class ClubRosterRetentionWorker(IServiceScopeFactory scopes, ILogger<ClubRosterRetentionWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Let Azure finish booting; use only its configured SQL connection.
        while (!stoppingToken.IsCancellationRequested)
        {
            await Task.Delay(TimeSpan.FromHours(1), stoppingToken);
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<El1teDbContext>();
                var day = IntakeRules.LocalDate(scope.ServiceProvider.GetRequiredService<IClock>().UtcNow);
                var seasons = await db.RegistrationSeasons.AsNoTracking().OrderBy(x => x.Year).ToListAsync(stoppingToken);
                foreach (var ended in seasons.Where(x => x.EndDate < day))
                {
                    var next = seasons.FirstOrDefault(x => x.Year > ended.Year);
                    // Temporarily closing intake is not a retention authorization.
                    if (ended.EndDate!.Value.AddMonths(12) <= day || next?.PurgedAtUtc != null || next?.EndDate < day)
                        await db.ClubRosterContacts.Where(x => x.SeasonYear == ended.Year).ExecuteDeleteAsync(stoppingToken);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { return; }
            catch (Exception error) { logger.LogError("Club roster retention failed: {ErrorType}", error.GetType().Name); }
        }
    }
}
