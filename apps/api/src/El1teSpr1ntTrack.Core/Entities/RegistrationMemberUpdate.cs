namespace El1teSpr1ntTrack.Core.Entities;

public sealed class RegistrationMemberUpdate
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public int SeasonYear { get; set; }
    public Guid CreatedByUserId { get; set; }
    public DateTimeOffset CreatedAtUtc { get; set; }
    public DateTimeOffset? QueuedAtUtc { get; set; }
    public bool IsBoosterAnnouncement { get; set; }
    public bool UsesClubRoster { get; set; }
    public bool UsesRegistrationRoster { get; set; }
    public bool BoosterSubmitted { get; set; }
    public Guid? BoosterRevision { get; set; }
    public Guid? ApprovedRosterRevision { get; set; }
    public Guid? ApprovedByUserId { get; set; }
    public DateTimeOffset? ApprovedAtUtc { get; set; }
    public int PreviewRecipientCount { get; set; }
    public string? ReturnNote { get; set; }
    public string Subject { get; set; } = "";
    public string Body { get; set; } = "";
    public string AudienceDigest { get; set; } = "";
    public ICollection<RegistrationMemberDelivery> Deliveries { get; set; } = [];
}

public enum RegistrationDeliveryState { Queued, Sending, Accepted, NeedsReview, Skipped, Simulated }

public sealed class RegistrationMemberDelivery
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UpdateId { get; set; }
    public RegistrationMemberUpdate Update { get; set; } = null!;
    public string? Recipient { get; set; }
    public RegistrationDeliveryState State { get; set; }
    public DateTimeOffset? ClaimedAtUtc { get; set; }
}
