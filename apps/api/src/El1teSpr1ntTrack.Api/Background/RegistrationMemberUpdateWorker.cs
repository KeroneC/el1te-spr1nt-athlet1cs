using System.Data;
using System.Text.Encodings.Web;
using El1teSpr1ntTrack.Api.Controllers.Registration;
using El1teSpr1ntTrack.Application.Interfaces;
using El1teSpr1ntTrack.Core.Entities;
using El1teSpr1ntTrack.Core.Enums;
using El1teSpr1ntTrack.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace El1teSpr1ntTrack.Api.Background;

public sealed class RegistrationMemberUpdateWorker(
    IServiceScopeFactory scopes, IConfiguration configuration, ILogger<RegistrationMemberUpdateWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!configuration.GetValue<bool>(RegistrationToolsRules.EmailEnabledKey)) return;
        while (!stoppingToken.IsCancellationRequested)
        {
            try { await ProcessNext(stoppingToken); }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { return; }
            catch (Exception error) { logger.LogError("Registration member update worker failed: {ErrorType}", error.GetType().Name); }
            await Task.Delay(TimeSpan.FromSeconds(10), stoppingToken);
        }
    }

    public async Task ProcessNext(CancellationToken token)
    {
        if (!configuration.GetValue<bool>(RegistrationToolsRules.EmailEnabledKey)) return;
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<El1teDbContext>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();
        var now = clock.UtcNow;
        // Never retry an ambiguous in-flight send; the provider might already have accepted it.
        await db.RegistrationMemberDeliveries.Where(x => x.State == RegistrationDeliveryState.Sending && x.ClaimedAtUtc < now.AddMinutes(-3))
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.State, RegistrationDeliveryState.NeedsReview)
                .SetProperty(x => x.Recipient, (string?)null), token);
        await db.RegistrationMemberUpdates.Where(x => !x.IsBoosterAnnouncement && x.QueuedAtUtc == null && x.CreatedAtUtc < now.AddDays(-1)).ExecuteDeleteAsync(token);
        var next = await db.RegistrationMemberDeliveries.AsNoTracking()
            .Where(x => x.State == RegistrationDeliveryState.Queued && x.Recipient != null)
            .OrderBy(x => x.Update.QueuedAtUtc).ThenBy(x => x.Id)
            .Select(x => new { x.Id, x.Update.SeasonYear, x.Update.CreatedByUserId, x.Update.Subject, x.Update.Body,
                x.Update.QueuedAtUtc, x.Update.IsBoosterAnnouncement, x.Update.UsesRegistrationRoster, x.Update.ApprovedByUserId,
                x.Update.ApprovedRosterRevision, Recipient = x.Recipient! })
            .FirstOrDefaultAsync(token);
        if (next is null) return;

        await using (var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, token))
        {
            // All workers lock the same season before claiming a delivery. Keep this traffic below
            // the default provider hourly capacity and separate from security/application alerts.
            var season = await RegistrationDatabase.LockSeason(db, next.SeasonYear, token);
            if (await db.RegistrationMemberDeliveries.AnyAsync(x => x.ClaimedAtUtc > now.AddSeconds(-60), token)) return;
            var today = IntakeRules.LocalDate(now);
            var canSend = next.QueuedAtUtc >= now.AddDays(-1) && season is not null && season.PurgedAtUtc is null && season.OpeningDate <= today &&
                !IntakeRules.HasEnded(season, today) &&
                !await db.RegistrationSeasons.AnyAsync(x => x.Year > next.SeasonYear && x.PurgedAtUtc == null, token);
            if (next.IsBoosterAnnouncement)
            {
                var rosterRevision = next.ApprovedByUserId is null ? season?.RosterRevision ?? Guid.Empty : season?.RosterRevision;
                canSend = canSend && !configuration.GetValue<bool>(BoosterAnnouncementsController.SimulateDeliveryKey) &&
                    rosterRevision == next.ApprovedRosterRevision &&
                    await db.Users.AnyAsync(x => x.Id == next.CreatedByUserId && x.IsActive && x.Role == UserRole.Booster, token)
                    && (next.ApprovedByUserId is null || await db.Users.AnyAsync(x => x.Id == next.ApprovedByUserId && x.IsActive &&
                        (x.Role == UserRole.SuperAdmin || x.Role == UserRole.Admin) && x.BoosterApprover, token));
            }
            else canSend = canSend && await db.Users.AnyAsync(x => x.Id == next.CreatedByUserId && x.IsActive && x.RegistrationToolsAccess &&
                (x.Role == UserRole.Admin || x.Role == UserRole.SuperAdmin), token);
            canSend = canSend && next.UsesRegistrationRoster && configuration.GetValue<bool>(RegistrationToolsRules.RosterEmailEnabledKey) &&
                (await RegistrationToolsRules.RosterAudience(db, next.SeasonYear, token))
                .Contains(next.Recipient, StringComparer.Ordinal);
            var pending = db.RegistrationMemberDeliveries.Where(x => x.Id == next.Id && x.State == RegistrationDeliveryState.Queued);
            if (!canSend)
            {
                await pending.ExecuteUpdateAsync(set => set.SetProperty(x => x.State, RegistrationDeliveryState.Skipped)
                    .SetProperty(x => x.Recipient, (string?)null), token);
                await transaction.CommitAsync(token);
                return;
            }
            if (await pending.ExecuteUpdateAsync(set => set.SetProperty(x => x.State, RegistrationDeliveryState.Sending)
                .SetProperty(x => x.ClaimedAtUtc, now), token) != 1) return;
            await transaction.CommitAsync(token);
        }

        var state = RegistrationDeliveryState.NeedsReview;
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
            timeout.CancelAfter(TimeSpan.FromSeconds(90));
            var body = next.Body + (next.IsBoosterAnnouncement ? "\n\nEl1te Boosters" : "\n\nEl1te Spr1nt Athlet1cs · Current-season club update");
            var html = "<div style=\"white-space:pre-wrap\">" + HtmlEncoder.Default.Encode(body) + "</div>";
            var sender = scope.ServiceProvider.GetRequiredService<ITransactionalEmailSender>();
            await sender.SendAsync(new(next.Recipient, next.IsBoosterAnnouncement ? $"[El1te Boosters] {next.Subject}" : next.Subject, body, html), timeout.Token);
            state = RegistrationDeliveryState.Accepted;
        }
        catch (Exception error) when (!token.IsCancellationRequested)
        {
            logger.LogWarning("Registration member update delivery needs review: {ErrorType}", error.GetType().Name);
        }
        await db.RegistrationMemberDeliveries.Where(x => x.Id == next.Id && x.State == RegistrationDeliveryState.Sending)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.State, state).SetProperty(x => x.Recipient, (string?)null), token);
    }
}
