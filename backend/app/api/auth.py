import re
from datetime import datetime, timedelta, timezone
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Response, status
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, Field, SecretStr, field_validator, model_validator
from pymongo.database import Database
from pymongo.errors import DuplicateKeyError, PyMongoError

from backend.app.core.auth import bearer_scheme, get_current_account
from backend.app.core.config import Settings, get_settings
from backend.app.core.security import (
    hash_password,
    hash_secret,
    issue_secret,
    verify_password,
)
from backend.app.db.mongo import get_mongo_database
from backend.app.services.email import (
    EmailDeliveryError,
    SMTPConfig,
    send_test_email,
    send_verification_email,
)
from backend.app.services.user_smtp import (
    SMTPSettingsEncryptionError,
    decrypt_smtp_config,
    encrypt_smtp_config,
    smtp_config_for_account,
)

router = APIRouter(prefix="/auth", tags=["accounts"])
SESSION_LIFETIME = timedelta(hours=12)
VERIFICATION_LIFETIME = timedelta(hours=24)
CONSENT_VERSION = "2026-12-07"
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
SMTP_HOST_PATTERN = re.compile(
    r"^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+"
    r"[a-zA-Z]{2,63}$"
)
CurrentAccount = Annotated[dict[str, Any], Depends(get_current_account)]
MongoDatabase = Annotated[Database[dict[str, Any]], Depends(get_mongo_database)]


class RegisterRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=12, max_length=128)
    display_name: str = Field(min_length=1, max_length=80)
    consent_accepted: bool

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not EMAIL_PATTERN.fullmatch(normalized):
            raise ValueError("Enter a valid email address")
        return normalized

    @field_validator("display_name")
    @classmethod
    def normalize_display_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Display name cannot be empty")
        return normalized


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not EMAIL_PATTERN.fullmatch(normalized):
            raise ValueError("Enter a valid email address")
        return normalized


class VerifyEmailRequest(BaseModel):
    token: str = Field(min_length=20, max_length=256)


class EmailPreferenceRequest(BaseModel):
    enabled: bool


class AlertSettingsUpdate(BaseModel):
    trusted_contacts: list[str] = Field(default_factory=list, max_length=10)
    email_alert_threshold: int = Field(default=1, ge=1, le=100)
    share_location_in_alerts: bool = False

    @field_validator("trusted_contacts")
    @classmethod
    def normalize_trusted_contacts(cls, values: list[str]) -> list[str]:
        normalized: list[str] = []
        for value in values:
            email = value.strip().lower()
            if not EMAIL_PATTERN.fullmatch(email):
                raise ValueError("Enter valid email addresses for trusted contacts")
            if email not in normalized:
                normalized.append(email)
        return normalized


class SMTPSettingsRequest(BaseModel):
    host: str = Field(min_length=1, max_length=253)
    port: int = Field(ge=1, le=65535)
    username: str | None = Field(default=None, max_length=254)
    password: SecretStr | None = Field(default=None, max_length=512)
    sender_email: str = Field(min_length=3, max_length=254)
    use_tls: bool = True

    @field_validator("host")
    @classmethod
    def normalize_host(cls, value: str) -> str:
        normalized = value.strip().rstrip(".").lower()
        if not SMTP_HOST_PATTERN.fullmatch(normalized):
            raise ValueError("Enter a public SMTP server hostname")
        return normalized

    @field_validator("username")
    @classmethod
    def normalize_username(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        return normalized or None

    @field_validator("sender_email")
    @classmethod
    def normalize_sender_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not EMAIL_PATTERN.fullmatch(normalized):
            raise ValueError("Enter a valid sender email address")
        return normalized

    @model_validator(mode="after")
    def validate_credentials(self) -> "SMTPSettingsRequest":
        if bool(self.username) != bool(self.password and self.password.get_secret_value()):
            raise ValueError("Enter both SMTP username and password, or leave both blank")
        if self.username and not self.use_tls and self.port != 465:
            raise ValueError("TLS must be enabled when SMTP credentials are provided")
        return self

    def to_smtp_config(self) -> SMTPConfig:
        return SMTPConfig(
            host=self.host,
            port=self.port,
            username=self.username,
            password=self.password.get_secret_value()
            if self.password is not None
            else None,
            sender_email=self.sender_email,
            use_tls=self.use_tls,
        )


class SMTPSettingsResponse(BaseModel):
    configured: bool
    host: str | None = None
    port: int | None = None
    username: str | None = None
    sender_email: str | None = None
    use_tls: bool | None = None


class AccountSummary(BaseModel):
    id: str
    email: str
    display_name: str
    email_verified: bool
    email_alerts_enabled: bool
    trusted_contacts: list[str]
    email_alert_threshold: int
    share_location_in_alerts: bool
    smtp_configured: bool
    consent_accepted_at: datetime


class AuthResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_at: datetime
    account: AccountSummary


class RegisterResponse(BaseModel):
    account: AccountSummary
    verification_email_sent: bool
    message: str


class MessageResponse(BaseModel):
    message: str


def account_summary(account: dict[str, Any], settings: Settings) -> AccountSummary:
    return AccountSummary(
        id=str(account["_id"]),
        email=account["email"],
        display_name=account["display_name"],
        email_verified=account["email_verified"],
        email_alerts_enabled=account["email_alerts_enabled"],
        trusted_contacts=account.get("trusted_contacts", []),
        email_alert_threshold=account.get("email_alert_threshold", 1),
        share_location_in_alerts=account.get("share_location_in_alerts", False),
        smtp_configured=(
            isinstance(account.get("smtp_settings_encrypted"), str)
            or settings.smtp_configured
        ),
        consent_accepted_at=account["consent"]["accepted_at"],
    )


@router.post(
    "/register",
    response_model=RegisterResponse,
    status_code=status.HTTP_201_CREATED,
)
def register(
    body: RegisterRequest,
    database: MongoDatabase,
    settings: Annotated[Settings, Depends(get_settings)],
) -> RegisterResponse:
    if not body.consent_accepted:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="You must accept the privacy and data-use consent to create an account",
        )

    now = datetime.now(timezone.utc)
    verification_token = issue_secret()
    account = {
        "email": body.email,
        "password_hash": hash_password(body.password),
        "display_name": body.display_name,
        "email_verified": False,
        "email_alerts_enabled": False,
        "trusted_contacts": [],
        "email_alert_threshold": 1,
        "share_location_in_alerts": False,
        "verification_token_hash": hash_secret(verification_token),
        "verification_expires_at": now + VERIFICATION_LIFETIME,
        "consent": {
            "version": CONSENT_VERSION,
            "accepted_at": now,
        },
        "created_at": now,
    }
    try:
        inserted = database["users"].insert_one(account)
        account["_id"] = inserted.inserted_id
    except DuplicateKeyError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists",
        ) from error
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Account storage is unavailable",
        ) from error

    email_sent = False
    message = (
        "Account created. Configure SMTP and resend the verification email "
        "to enable email alerts."
    )
    if settings.smtp_configured:
        try:
            send_verification_email(
                SMTPConfig.from_settings(settings),
                frontend_base_url=settings.frontend_base_url,
                recipient=body.email,
                token=verification_token,
            )
        except EmailDeliveryError:
            message = (
                "Account created, but the verification email could not be sent. "
                "Sign in and resend it after checking SMTP settings."
            )
        else:
            email_sent = True
            message = "Account created. Check your email to verify the address."

    return RegisterResponse(
        account=account_summary(account, settings),
        verification_email_sent=email_sent,
        message=message,
    )


@router.post("/login", response_model=AuthResponse)
def login(
    body: LoginRequest,
    database: MongoDatabase,
    settings: Annotated[Settings, Depends(get_settings)],
) -> AuthResponse:
    try:
        account = database["users"].find_one({"email": body.email})
        if account is None or not verify_password(
            body.password,
            account.get("password_hash", ""),
        ):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Email or password is incorrect",
                headers={"WWW-Authenticate": "Bearer"},
            )

        token = issue_secret()
        expires_at = datetime.now(timezone.utc) + SESSION_LIFETIME
        database["sessions"].insert_one(
            {
                "user_id": str(account["_id"]),
                "token_hash": hash_secret(token),
                "created_at": datetime.now(timezone.utc),
                "expires_at": expires_at,
            }
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Account storage is unavailable",
        ) from error

    return AuthResponse(
        access_token=token,
        expires_at=expires_at,
        account=account_summary(account, settings),
    )


@router.get("/me", response_model=AccountSummary)
def current_account(
    account: CurrentAccount,
    settings: Annotated[Settings, Depends(get_settings)],
) -> AccountSummary:
    return account_summary(account, settings)


@router.post("/verify", response_model=MessageResponse)
def verify_email(
    body: VerifyEmailRequest,
    database: MongoDatabase,
) -> MessageResponse:
    now = datetime.now(timezone.utc)
    try:
        result = database["users"].update_one(
            {
                "verification_token_hash": hash_secret(body.token),
                "verification_expires_at": {"$gt": now},
            },
            {
                "$set": {"email_verified": True},
                "$unset": {
                    "verification_token_hash": "",
                    "verification_expires_at": "",
                },
            },
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Account storage is unavailable",
        ) from error

    if result.modified_count != 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Verification link is invalid or expired",
        )
    return MessageResponse(message="Email verified. You can now enable email alerts.")


@router.post("/resend-verification", response_model=MessageResponse)
def resend_verification(
    account: CurrentAccount,
    database: MongoDatabase,
    settings: Annotated[Settings, Depends(get_settings)],
) -> MessageResponse:
    if account["email_verified"]:
        return MessageResponse(message="This email address is already verified.")
    try:
        smtp_config = smtp_config_for_account(account, settings)
    except SMTPSettingsEncryptionError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    if smtp_config is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Configure a sender in Settings before resending verification.",
        )

    token = issue_secret()
    now = datetime.now(timezone.utc)
    try:
        database["users"].update_one(
            {"_id": account["_id"]},
            {
                "$set": {
                    "verification_token_hash": hash_secret(token),
                    "verification_expires_at": now + VERIFICATION_LIFETIME,
                }
            },
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Account storage is unavailable",
        ) from error

    try:
        send_verification_email(
            smtp_config,
            frontend_base_url=settings.frontend_base_url,
            recipient=account["email"],
            token=token,
        )
    except EmailDeliveryError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    return MessageResponse(message="Verification email sent.")


@router.patch("/notifications", response_model=AccountSummary)
def update_email_preference(
    body: EmailPreferenceRequest,
    account: CurrentAccount,
    database: MongoDatabase,
    settings: Annotated[Settings, Depends(get_settings)],
) -> AccountSummary:
    if body.enabled and not account["email_verified"]:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Verify your email address before enabling email alerts",
        )
    trusted_contacts = [
        email
        for email in account.get("trusted_contacts", [])
        if email.lower() != account["email"].lower()
    ]
    if body.enabled and not trusted_contacts:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Add at least one trusted contact before enabling email alerts",
        )
    if body.enabled:
        try:
            smtp_config = smtp_config_for_account(account, settings)
        except SMTPSettingsEncryptionError as error:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=str(error),
            ) from error
        if smtp_config is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Email delivery is not configured",
            )

    try:
        database["users"].update_one(
            {"_id": account["_id"]},
            {"$set": {"email_alerts_enabled": body.enabled}},
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Account storage is unavailable",
        ) from error
    account["email_alerts_enabled"] = body.enabled
    return account_summary(account, settings)


@router.put("/alert-settings", response_model=AccountSummary)
def update_alert_settings(
    body: AlertSettingsUpdate,
    account: CurrentAccount,
    database: MongoDatabase,
    settings: Annotated[Settings, Depends(get_settings)],
) -> AccountSummary:
    if account["email"].lower() in body.trusted_contacts:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Trusted contacts must not include your own account email",
        )
    values = body.model_dump()
    if account.get("email_alerts_enabled") and (
        not account.get("trusted_contacts") or not values["trusted_contacts"]
    ):
        values["email_alerts_enabled"] = False
    try:
        database["users"].update_one(
            {"_id": account["_id"]},
            {"$set": values},
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Alert settings could not be saved",
        ) from error
    account.update(values)
    return account_summary(account, settings)


@router.get("/smtp", response_model=SMTPSettingsResponse)
def get_smtp_settings(
    account: CurrentAccount,
    settings: Annotated[Settings, Depends(get_settings)],
) -> SMTPSettingsResponse:
    if "smtp_settings_encrypted" not in account:
        return SMTPSettingsResponse(configured=False)
    encrypted = account["smtp_settings_encrypted"]
    if not isinstance(encrypted, str):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Saved SMTP settings are invalid. Reconfigure your SMTP account.",
        )
    try:
        config = decrypt_smtp_config(
            encrypted,
            settings,
            account_id=str(account["_id"]),
        )
    except SMTPSettingsEncryptionError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    return SMTPSettingsResponse(
        configured=True,
        host=config.host,
        port=config.port,
        username=config.username,
        sender_email=config.sender_email,
        use_tls=config.use_tls,
    )


@router.put("/smtp", response_model=SMTPSettingsResponse)
def save_smtp_settings(
    body: SMTPSettingsRequest,
    account: CurrentAccount,
    database: MongoDatabase,
    settings: Annotated[Settings, Depends(get_settings)],
) -> SMTPSettingsResponse:
    config = body.to_smtp_config()
    try:
        encrypted = encrypt_smtp_config(
            config,
            settings,
            account_id=str(account["_id"]),
        )
    except SMTPSettingsEncryptionError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error

    try:
        send_test_email(config, recipient=account["email"])
    except EmailDeliveryError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error

    try:
        database["users"].update_one(
            {"_id": account["_id"]},
            {"$set": {"smtp_settings_encrypted": encrypted}},
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="SMTP settings could not be saved",
        ) from error

    account["smtp_settings_encrypted"] = encrypted
    return SMTPSettingsResponse(
        configured=True,
        host=config.host,
        port=config.port,
        username=config.username,
        sender_email=config.sender_email,
        use_tls=config.use_tls,
    )


@router.delete("/smtp", response_model=SMTPSettingsResponse)
def delete_smtp_settings(
    account: CurrentAccount,
    database: MongoDatabase,
    settings: Annotated[Settings, Depends(get_settings)],
) -> SMTPSettingsResponse:
    updates: dict[str, Any] = {"$unset": {"smtp_settings_encrypted": ""}}
    if not settings.smtp_configured:
        updates["$set"] = {"email_alerts_enabled": False}
    try:
        database["users"].update_one({"_id": account["_id"]}, updates)
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="SMTP settings could not be removed",
        ) from error

    account.pop("smtp_settings_encrypted", None)
    if not settings.smtp_configured:
        account["email_alerts_enabled"] = False
    return SMTPSettingsResponse(configured=False)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    account: CurrentAccount,
    credentials: Annotated[
        HTTPAuthorizationCredentials | None,
        Depends(bearer_scheme),
    ],
    database: MongoDatabase,
) -> Response:
    del account
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sign in to continue",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        database["sessions"].delete_one(
            {"token_hash": hash_secret(credentials.credentials)}
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not end the session",
        ) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)
