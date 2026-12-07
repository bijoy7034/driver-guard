import base64
import binascii
import hashlib
import json
import secrets
from typing import Any

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from backend.app.core.config import Settings
from backend.app.services.email import SMTPConfig

_PREFIX = "v1:"
_AAD_PREFIX = b"driveguard-user-smtp:v1:"
_NONCE_LENGTH = 12


class SMTPSettingsEncryptionError(RuntimeError):
    pass


def _encryption_key(settings: Settings) -> bytes:
    if (
        settings.app_secret_key in {
            "development-only-change-me",
            "replace_with_a_random_local_value",
        }
        or len(settings.app_secret_key) < 32
    ):
        raise SMTPSettingsEncryptionError(
            "Set a unique APP_SECRET_KEY of at least 32 characters before storing SMTP credentials."
        )
    return hashlib.sha256(
        b"driveguard-smtp-encryption:v1:" + settings.app_secret_key.encode("utf-8")
    ).digest()


def encrypt_smtp_config(
    config: SMTPConfig,
    settings: Settings,
    *,
    account_id: str,
) -> str:
    nonce = secrets.token_bytes(_NONCE_LENGTH)
    plaintext = json.dumps(
        {
            "host": config.host,
            "port": config.port,
            "username": config.username,
            "password": config.password,
            "sender_email": config.sender_email,
            "use_tls": config.use_tls,
        },
        separators=(",", ":"),
    ).encode("utf-8")
    ciphertext = AESGCM(_encryption_key(settings)).encrypt(
        nonce,
        plaintext,
        _AAD_PREFIX + account_id.encode("utf-8"),
    )
    return _PREFIX + base64.urlsafe_b64encode(nonce + ciphertext).decode("ascii")


def decrypt_smtp_config(
    encrypted: str,
    settings: Settings,
    *,
    account_id: str,
) -> SMTPConfig:
    if not encrypted.startswith(_PREFIX):
        raise SMTPSettingsEncryptionError("Saved SMTP settings use an unsupported format.")

    try:
        payload = base64.urlsafe_b64decode(encrypted[len(_PREFIX) :].encode("ascii"))
        nonce, ciphertext = payload[:_NONCE_LENGTH], payload[_NONCE_LENGTH:]
        if len(nonce) != _NONCE_LENGTH or not ciphertext:
            raise ValueError("Invalid encrypted SMTP settings")
        plaintext = AESGCM(_encryption_key(settings)).decrypt(
            nonce,
            ciphertext,
            _AAD_PREFIX + account_id.encode("utf-8"),
        )
        data: Any = json.loads(plaintext)
    except (binascii.Error, InvalidTag, UnicodeError, ValueError) as error:
        raise SMTPSettingsEncryptionError(
            "Could not decrypt saved SMTP settings. Reconfigure your SMTP account."
        ) from error

    if (
        not isinstance(data, dict)
        or not isinstance(data.get("host"), str)
        or not isinstance(data.get("port"), int)
        or not (data.get("username") is None or isinstance(data.get("username"), str))
        or not (data.get("password") is None or isinstance(data.get("password"), str))
        or not isinstance(data.get("sender_email"), str)
        or not isinstance(data.get("use_tls"), bool)
    ):
        raise SMTPSettingsEncryptionError(
            "Saved SMTP settings are invalid. Reconfigure your SMTP account."
        )

    return SMTPConfig(
        host=data["host"],
        port=data["port"],
        username=data["username"],
        password=data["password"],
        sender_email=data["sender_email"],
        use_tls=data["use_tls"],
    )


def smtp_config_for_account(
    account: dict[str, Any],
    settings: Settings,
) -> SMTPConfig | None:
    if "smtp_settings_encrypted" in account:
        encrypted = account["smtp_settings_encrypted"]
        if not isinstance(encrypted, str):
            raise SMTPSettingsEncryptionError(
                "Saved SMTP settings are invalid. Reconfigure your SMTP account."
            )
        return decrypt_smtp_config(
            encrypted,
            settings,
            account_id=str(account["_id"]),
        )
    if settings.smtp_configured:
        return SMTPConfig.from_settings(settings)
    return None
