from datetime import datetime, timezone
from unittest.mock import MagicMock, patch

from bson import ObjectId
from fastapi import HTTPException
from pydantic import SecretStr
import pytest

from backend.app.api.auth import (
    EmailPreferenceRequest,
    SMTPSettingsRequest,
    resend_verification,
    save_smtp_settings,
    update_email_preference,
)
from backend.app.core.config import Settings
from backend.app.services.email import SMTPConfig
from backend.app.services.user_smtp import (
    SMTPSettingsEncryptionError,
    decrypt_smtp_config,
    encrypt_smtp_config,
    smtp_config_for_account,
)


def secure_settings() -> Settings:
    return Settings(_env_file=None, app_secret_key="a-unique-test-key-for-smtp-encryption")


def smtp_config(password: str = "test-app-password") -> SMTPConfig:
    return SMTPConfig(
        host="smtp.gmail.com",
        port=587,
        username="driver@example.com",
        password=password,
        sender_email="driver@example.com",
        use_tls=True,
    )


def test_smtp_credentials_are_encrypted_and_account_bound() -> None:
    settings = secure_settings()
    account_id = str(ObjectId())

    encrypted = encrypt_smtp_config(
        smtp_config(),
        settings,
        account_id=account_id,
    )

    assert "test-app-password" not in encrypted
    assert "driver@example.com" not in encrypted
    assert decrypt_smtp_config(
        encrypted,
        settings,
        account_id=account_id,
    ) == smtp_config()
    with pytest.raises(SMTPSettingsEncryptionError):
        decrypt_smtp_config(
            encrypted,
            settings,
            account_id=str(ObjectId()),
        )


def test_smtp_credentials_require_a_non_default_encryption_key() -> None:
    with pytest.raises(SMTPSettingsEncryptionError, match="APP_SECRET_KEY"):
        encrypt_smtp_config(
            smtp_config(),
            Settings(_env_file=None),
            account_id=str(ObjectId()),
        )


def test_save_smtp_settings_tests_connection_and_stores_only_ciphertext() -> None:
    settings = secure_settings()
    account_id = ObjectId()
    account = {"_id": account_id, "email": "driver@example.com"}
    users = MagicMock()
    database = {"users": users}
    request = SMTPSettingsRequest(
        host="smtp.gmail.com",
        port=587,
        username="driver@example.com",
        password=SecretStr("test-app-password"),
        sender_email="driver@example.com",
        use_tls=True,
    )

    with patch("backend.app.api.auth.send_test_email") as send_test_email:
        response = save_smtp_settings(request, account, database, settings)

    stored = users.update_one.call_args.args[1]["$set"]["smtp_settings_encrypted"]
    assert response.configured
    assert response.sender_email == "driver@example.com"
    assert "password" not in response.model_dump()
    assert "test-app-password" not in stored
    send_test_email.assert_called_once_with(
        smtp_config(),
        recipient="driver@example.com",
    )
    assert decrypt_smtp_config(
        stored,
        settings,
        account_id=str(account_id),
    ) == smtp_config()


def test_save_smtp_settings_reports_encryption_configuration_error() -> None:
    request = SMTPSettingsRequest(
        host="smtp.gmail.com",
        port=587,
        username="driver@example.com",
        password=SecretStr("test-app-password"),
        sender_email="driver@example.com",
    )

    with pytest.raises(HTTPException) as exception:
        save_smtp_settings(
            request,
            {"_id": ObjectId(), "email": "driver@example.com"},
            {"users": MagicMock()},
            Settings(_env_file=None),
        )

    assert exception.value.status_code == 503
    assert "APP_SECRET_KEY" in exception.value.detail


def test_verification_resend_uses_the_users_saved_smtp_configuration() -> None:
    settings = secure_settings()
    account_id = ObjectId()
    config = smtp_config()
    encrypted = encrypt_smtp_config(
        config,
        settings,
        account_id=str(account_id),
    )
    account = {
        "_id": account_id,
        "email": "driver@example.com",
        "email_verified": False,
        "smtp_settings_encrypted": encrypted,
    }
    users = MagicMock()

    with patch("backend.app.api.auth.send_verification_email") as send_email:
        response = resend_verification(account, {"users": users}, settings)

    assert response.message == "Verification email sent."
    send_email.assert_called_once()
    args, kwargs = send_email.call_args
    assert args == (config,)
    assert kwargs["recipient"] == "driver@example.com"
    assert kwargs["frontend_base_url"] == settings.frontend_base_url
    assert len(kwargs["token"]) >= 20
    assert smtp_config_for_account(account, settings) == config


def test_verified_account_can_enable_alerts_with_personal_smtp() -> None:
    settings = secure_settings()
    account_id = ObjectId()
    account = {
        "_id": account_id,
        "email": "driver@example.com",
        "display_name": "Driver",
        "email_verified": True,
        "email_alerts_enabled": False,
        "trusted_contacts": ["friend@example.com"],
        "smtp_settings_encrypted": encrypt_smtp_config(
            smtp_config(),
            settings,
            account_id=str(account_id),
        ),
        "consent": {"accepted_at": datetime.now(timezone.utc)},
    }
    users = MagicMock()

    response = update_email_preference(
        EmailPreferenceRequest(enabled=True),
        account,
        {"users": users},
        settings,
    )

    assert response.smtp_configured
    assert response.email_alerts_enabled
    users.update_one.assert_called_once_with(
        {"_id": account_id},
        {"$set": {"email_alerts_enabled": True}},
    )
