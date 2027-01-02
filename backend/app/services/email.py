import smtplib
import socket
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from html import escape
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
    html_body: str | None = None,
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
    if html_body:
        message.add_alternative(html_body, subtype="html")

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
    driver_name: str,
    location: tuple[float, float] | None = None,
) -> None:
    event_labels = {
        "PROLONGED_EYE_CLOSURE": "Prolonged eye closure",
        "SUSTAINED_HEAD_TILT": "Sustained head tilt",
        "SUSTAINED_YAWNING": "Sustained yawning",
    }
    event_label = event_labels.get(event_type, "Drowsiness indicator")
    location_url = None
    location_text = ""
    location_html = ""
    if location is not None:
        latitude, longitude = location
        location_url = (
            "https://maps.google.com/?q="
            f"{quote(f'{latitude:.6f},{longitude:.6f}')}"
        )
        location_text = f"\nLocation: {location_url}"
        location_html = (
            '<tr><td style="padding:0 28px 24px;">'
            '<a href="'
            f"{escape(location_url, quote=True)}"
            '" style="display:inline-block;padding:12px 18px;'
            'border-radius:7px;background:#146f66;color:#ffffff;'
            'font-weight:700;text-decoration:none;">View location</a>'
            "</td></tr>"
        )
    safe_name = escape(driver_name)
    safe_event_label = escape(event_label)
    safe_occurred_at = escape(occurred_at)
    safe_message = escape(message)
    plain_body = (
        f"DriveGuard monitoring alert\n\n"
        f"{driver_name} may need your attention.\n"
        f"Alert: {event_label}\n"
        f"Time: {occurred_at}\n\n"
        f"{message}"
        f"{location_text}\n\n"
        "This automated alert is informational, not a diagnosis. "
        "If safe, contact the driver and encourage them to stop and rest."
    )
    html_body = (
        '<!doctype html><html><body style="margin:0;padding:24px;'
        'background:#f2f6f7;font-family:Arial,Helvetica,sans-serif;color:#20343b;">'
        '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" '
        'style="max-width:600px;margin:0 auto;background:#ffffff;'
        'border:1px solid #dfe8ea;border-radius:12px;overflow:hidden;">'
        '<tr><td style="padding:20px 28px;background:#123d43;color:#ffffff;">'
        '<div style="font-size:12px;letter-spacing:1.5px;font-weight:700;">DRIVEGUARD</div>'
        '<div style="padding-top:6px;font-size:21px;font-weight:700;">Monitoring alert</div>'
        "</td></tr>"
        '<tr><td style="padding:26px 28px 10px;">'
        '<div style="font-size:16px;font-weight:700;">'
        f"{safe_name} may need your attention."
        "</div>"
        '<p style="margin:10px 0 0;color:#52666c;font-size:14px;line-height:1.6;">'
        "A drowsiness-related signal was detected during local monitoring. "
        "Please check in when it is safe to do so."
        "</p></td></tr>"
        '<tr><td style="padding:12px 28px 6px;">'
        '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" '
        'style="background:#f6f9fa;border-radius:8px;">'
        '<tr><td style="padding:14px 16px 5px;color:#75868b;font-size:11px;'
        'text-transform:uppercase;letter-spacing:.7px;">Detected signal</td></tr>'
        '<tr><td style="padding:0 16px 12px;font-size:15px;font-weight:700;">'
        f"{safe_event_label}"
        "</td></tr>"
        '<tr><td style="padding:0 16px 5px;color:#75868b;font-size:11px;'
        'text-transform:uppercase;letter-spacing:.7px;">Time</td></tr>'
        '<tr><td style="padding:0 16px 14px;font-size:13px;">'
        f"{safe_occurred_at}"
        "</td></tr></table></td></tr>"
        '<tr><td style="padding:12px 28px 22px;color:#40565d;font-size:14px;'
        'line-height:1.6;">'
        f"{safe_message}"
        "</td></tr>"
        f"{location_html}"
        '<tr><td style="padding:18px 28px;background:#f6f9fa;color:#718187;'
        'font-size:11px;line-height:1.6;">'
        "DriveGuard alerts are informational and are not a medical diagnosis or "
        "a substitute for safe driving. The driver should stop in a safe place "
        "before responding."
        "</td></tr></table></body></html>"
    )
    send_message(
        config,
        recipient=recipient,
        subject=f"DriveGuard alert: {event_label}",
        body=plain_body,
        html_body=html_body,
    )
