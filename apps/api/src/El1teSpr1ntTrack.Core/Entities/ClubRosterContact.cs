namespace El1teSpr1ntTrack.Core.Entities;

// One verified contact relationship per athlete and season. Staff directory rows have no athlete key.
public sealed class ClubRosterContact
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public int SeasonYear { get; set; }
    public string AthleteKey { get; set; } = "";
    public string AthleteName { get; set; } = "";
    public string ContactName { get; set; } = "";
    public string Email { get; set; } = "";
    public Guid? RegistrationId { get; set; }
    public bool Active { get; set; } = true;
    public bool Suppressed { get; set; }
    public DateTimeOffset VerifiedAtUtc { get; set; }
    public Guid VerifiedById { get; set; }
}
