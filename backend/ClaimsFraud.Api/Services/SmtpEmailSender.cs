using MailKit;
using MailKit.Net.Smtp;
using MimeKit;
using System.IO;
using System.Net.Sockets;

namespace ClaimsFraud.Api.Services;

public interface IEmailSender
{
    Task SendAsync(string recipient, string subject, string body, CancellationToken cancellationToken);
}

public sealed class SmtpEmailSender(IConfiguration configuration) : IEmailSender
{
    public async Task SendAsync(string recipient, string subject, string body, CancellationToken cancellationToken)
    {
        var host = configuration["Email:SmtpHost"] ?? "localhost";
        var port = configuration.GetValue("Email:SmtpPort", 1025);
        var fromAddress = configuration["Email:FromAddress"] ?? "claims@local.demo";
        var fromName = configuration["Email:FromName"] ?? "ClaimAssist";

        var message = new MimeMessage();
        message.From.Add(new MailboxAddress(fromName, fromAddress));
        message.To.Add(MailboxAddress.Parse(recipient));
        message.Subject = subject;
        message.Body = new TextPart("plain") { Text = body };

        try
        {
            using var client = new SmtpClient();
            await client.ConnectAsync(host, port, MailKit.Security.SecureSocketOptions.None, cancellationToken);
            await client.SendAsync(FormatOptions.Default, new SmtpSendRequest(message), cancellationToken);
            await client.DisconnectAsync(true, cancellationToken);
        }
        catch (Exception exception) when (exception is SmtpCommandException or SmtpProtocolException or SocketException or IOException)
        {
            throw new EmailDeliveryException("The local SMTP service could not accept the email.", exception);
        }
    }
}

public sealed class EmailDeliveryException(string message, Exception innerException)
    : Exception(message, innerException);
