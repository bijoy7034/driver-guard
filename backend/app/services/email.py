import smtplib
import socket
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from ipaddress import ip_address
from urllib.parse import quote

from backend.app.core.config import Settings


@dataclass(frozen=True)
class SMTPConfig:
    host: str
    port: int
    username: str | None
    password: str | None
    sender_email: str
    use_tls: bool

    @classmethod
    def from_settings(cls, settings: Settings) -> "SMTPConfig":
        return cls(
            host=settings.smtp_host or "",
            port=settings.smtp_port,
            username=settings.smtp_username,
            password=settings.smtp_password,
            sender_email=settings.smtp_sender_email or "",
            use_tls=settings.smtp_use_tls,
        )

    @property
    def configured(self) -> bool:
        credentials_match = bool(self.username) == bool(self.password)
        return bool(self.host and self.sender_email and credentials_match)


class EmailDeliveryError(RuntimeError):
    pass


def _ensure_public_host(host: str, port: int) -> None:
    try:
        addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as error:
        raise EmailDeliveryError("SMTP host could not be resolved") from error
    if not addresses:
        raise EmailDeliveryError("SMTP host did not resolve to an address")

    for address in addresses:
        try:
            resolved_ip = ip_address(address[4][0])
        except ValueError as error:
            raise EmailDeliveryError("SMTP host resolved to an invalid address") from error
        if not resolved_ip.is_global:
            raise EmailDeliveryError("SMTP host must resolve to a public address")


def send_message(
    config: SMTPConfig,
    *,
    recipient: str,
    subject: str,
    body: str,
) -> None:
    if not config.configured:
        raise EmailDeliveryError(
            "Email delivery is not configured for this account."
        )

    message = EmailMessage()
    message["From"] = config.sender_email
    message["To"] = recipient
    message["Subject"] = subject
    message.set_content(body)

    try:
        _ensure_public_host(config.host, config.port)
        if config.port == 465:
            server_context = smtplib.SMTP_SSL(
                config.host,
                config.port,
                timeout=10,
                context=ssl.create_default_context(),
            )
        else:
            server_context = smtplib.SMTP(config.host, config.port, timeout=10)
        with server_context as server:
            if config.use_tls and config.port != 465:
                server.starttls(context=ssl.create_default_context())
            if config.username and config.password:
                if not config.use_tls and config.port != 465:
                    raise EmailDeliveryError(
                        "TLS must be enabled when SMTP credentials are provided."
                    )
                server.login(config.username, config.password)
            server.send_message(message)
    except EmailDeliveryError:
        raise
    except (OSError, smtplib.SMTPException) as error:
        raise EmailDeliveryError("SMTP could not deliver the message") from error


def send_verification_email(
    config: SMTPConfig,
    *,
    frontend_base_url: str,
    recipient: str,
    token: str,
) -> None:
    verification_url = (
        f"{frontend_base_url.rstrip('/')}/?verify={quote(token)}"
    )
    send_message(
        config,
        recipient=recipient,
        subject="Verify your DriveGuard email",
        body=(
            "Verify your DriveGuard account email using this link:\n\n"
            f"{verification_url}\n\n"
            "If you did not create this account, you can ignore this message."
        ),
    )


def send_test_email(config: SMTPConfig, *, recipient: str) -> None:
    send_message(
        config,
        recipient=recipient,
        subject="DriveGuard SMTP setup test",
        body=(
            "This test confirms that your DriveGuard SMTP settings can send email. "
            "If you received this message, your sender configuration is working."
        ),
    )


def send_alert_email(
    config: SMTPConfig,
    *,
    recipient: str,
    event_type: str,
    occurred_at: str,
    message: str,
) -> None:
    send_message(
        config,
        recipient=recipient,
        subject="DriveGuard local monitoring alert",
        body=(
            f"Alert: {event_type}\n"
            f"Time: {occurred_at}\n\n"
            f"{message}\n\n"
            "This alert is informational and does not replace safe driving or emergency procedures."
        ),
    )
