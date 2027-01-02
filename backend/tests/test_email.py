from unittest.mock import patch

from backend.app.services.email import SMTPConfig, send_alert_email, send_message


def test_alert_email_has_professional_html_and_plain_text_with_map_link() -> None:
    config = SMTPConfig(
        host="smtp.example.com",
        port=587,
        username="sender@example.com",
        password="secret",
        sender_email="sender@example.com",
        use_tls=True,
    )

    with patch("backend.app.services.email.send_message") as send_message:
        send_alert_email(
            config,
            recipient="friend@example.com",
            event_type="PROLONGED_EYE_CLOSURE",
            occurred_at="2027-01-02T18:00:00+05:30",
            message="Possible prolonged eye closure.",
            driver_name="<Driver>",
            location=(51.5, -0.12),
        )

    kwargs = send_message.call_args.kwargs
    assert kwargs["recipient"] == "friend@example.com"
    assert kwargs["subject"] == "DriveGuard alert: Prolonged eye closure"
    assert "Location: https://maps.google.com/?q=51.500000%2C-0.120000" in kwargs["body"]
    assert "DRIVEGUARD" in kwargs["html_body"]
    assert "View location" in kwargs["html_body"]
    assert "https://maps.google.com/?q=51.500000%2C-0.120000" in kwargs["html_body"]
    assert "&lt;Driver&gt;" in kwargs["html_body"]
    assert "<Driver>" not in kwargs["html_body"]


def test_smtp_message_contains_plain_text_and_html_alternatives() -> None:
    config = SMTPConfig(
        host="smtp.example.com",
        port=587,
        username=None,
        password=None,
        sender_email="sender@example.com",
        use_tls=True,
    )

    with (
        patch("backend.app.services.email._ensure_public_host"),
        patch("backend.app.services.email.smtplib.SMTP") as smtp,
    ):
        send_message(
            config,
            recipient="friend@example.com",
            subject="DriveGuard alert",
            body="Plain text alert.",
            html_body="<html><body>HTML alert.</body></html>",
        )

    message = smtp.return_value.__enter__.return_value.send_message.call_args.args[0]
    assert message.get_content_type() == "multipart/alternative"
    parts = list(message.iter_parts())
    assert [part.get_content_type() for part in parts] == [
        "text/plain",
        "text/html",
    ]
