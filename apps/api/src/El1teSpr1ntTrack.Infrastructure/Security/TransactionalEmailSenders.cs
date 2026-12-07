using Azure;
using Azure.Communication.Email;
using El1teSpr1ntTrack.Application.Common;
using El1teSpr1ntTrack.Application.Interfaces;

namespace El1teSpr1ntTrack.Infrastructure.Security;

public sealed class DevelopmentFileEmailSender(TransactionalEmailSettings settings) : ITransactionalEmailSender
{
    public async Task<TransactionalEmailSendResult> SendAsync(TransactionalEmail message, CancellationToken cancellationToken)
    {
        var directory = Path.GetFullPath(settings.DevelopmentOutboxPath);
        Directory.CreateDirectory(directory);
        if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(directory,
            UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        var file = Path.Combine(directory, $"{DateTimeOffset.UtcNow:yyyyMMddHHmmssfff}-{Guid.NewGuid():N}.txt");
        var body = $"To: {message.Recipient}\nSubject: {message.Subject}\n\n{message.PlainText}\n";
        await File.WriteAllTextAsync(file, body, cancellationToken);
        if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(file, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        return new TransactionalEmailSendResult(null);
    }
}

public sealed class AzureCommunicationEmailSender(TransactionalEmailSettings settings) : ITransactionalEmailSender
{
    private readonly EmailClient _client = new(settings.ConnectionString ??
        throw new InvalidOperationException("TransactionalEmail:ConnectionString is required."));

    public async Task<TransactionalEmailSendResult> SendAsync(TransactionalEmail message, CancellationToken cancellationToken)
    {
        var content = new EmailContent(message.Subject)
        {
            PlainText = message.PlainText,
            Html = message.Html
        };
        var emailMessage = new EmailMessage(
            settings.SenderAddress,
            new EmailRecipients([new EmailAddress(message.Recipient)]),
            content);
        if (!string.IsNullOrWhiteSpace(settings.ReplyToAddress))
            emailMessage.ReplyTo.Add(new EmailAddress(settings.ReplyToAddress));
        var operation = await _client.SendAsync(
            WaitUntil.Completed,
            emailMessage,
            cancellationToken: cancellationToken);
        if (operation.Value.Status != EmailSendStatus.Succeeded)
            throw new InvalidOperationException("The email provider did not accept the message.");
        return new TransactionalEmailSendResult(operation.Id);
    }
}
