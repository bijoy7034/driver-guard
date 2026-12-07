import re
from datetime import date, datetime, timezone
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from pymongo.database import Database
from pymongo.errors import PyMongoError

from backend.app.core.auth import get_current_account
from backend.app.db.mongo import get_mongo_database

router = APIRouter(prefix="/account/profile", tags=["health profile"])
CurrentAccount = Annotated[dict[str, Any], Depends(get_current_account)]
MongoDatabase = Annotated[Database[dict[str, Any]], Depends(get_mongo_database)]
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class HealthProfileUpdate(BaseModel):
    date_of_birth: date | None = None
    emergency_contact_name: str | None = Field(default=None, max_length=80)
    emergency_contact_email: str | None = Field(default=None, max_length=254)
    conditions: list[str] = Field(default_factory=list, max_length=50)
    allergies: list[str] = Field(default_factory=list, max_length=50)
    medications: list[str] = Field(default_factory=list, max_length=50)

    @field_validator("date_of_birth")
    @classmethod
    def validate_birth_date(cls, value: date | None) -> date | None:
        if value is not None and value > date.today():
            raise ValueError("Date of birth cannot be in the future")
        return value

    @field_validator("emergency_contact_name")
    @classmethod
    def normalize_contact_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        return normalized or None

    @field_validator("emergency_contact_email")
    @classmethod
    def normalize_contact_email(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        normalized = value.strip().lower()
        if not EMAIL_PATTERN.fullmatch(normalized):
            raise ValueError("Enter a valid emergency contact email")
        return normalized

    @field_validator("conditions", "allergies", "medications")
    @classmethod
    def normalize_optional_entries(cls, values: list[str]) -> list[str]:
        normalized = [value.strip() for value in values if value.strip()]
        if any(len(value) > 120 for value in normalized):
            raise ValueError("Each health detail must be 120 characters or fewer")
        return normalized


class HealthProfileResponse(HealthProfileUpdate):
    retention_policy: Literal["no_automatic_expiry"] = "no_automatic_expiry"
    updated_at: datetime | None = None


def _response(profile: dict[str, Any] | None) -> HealthProfileResponse:
    if profile is None:
        return HealthProfileResponse()
    return HealthProfileResponse(
        date_of_birth=profile.get("date_of_birth"),
        emergency_contact_name=profile.get("emergency_contact_name"),
        emergency_contact_email=profile.get("emergency_contact_email"),
        conditions=profile.get("conditions", []),
        allergies=profile.get("allergies", []),
        medications=profile.get("medications", []),
        updated_at=profile.get("updated_at"),
    )


@router.get("", response_model=HealthProfileResponse)
def get_profile(
    account: CurrentAccount,
    database: MongoDatabase,
) -> HealthProfileResponse:
    try:
        profile = database["health_profiles"].find_one(
            {"user_id": str(account["_id"])}
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Health profile storage is unavailable",
        ) from error
    return _response(profile)


@router.put("", response_model=HealthProfileResponse)
def update_profile(
    body: HealthProfileUpdate,
    account: CurrentAccount,
    database: MongoDatabase,
) -> HealthProfileResponse:
    now = datetime.now(timezone.utc)
    values = body.model_dump()
    if values["date_of_birth"] is not None:
        values["date_of_birth"] = values["date_of_birth"].isoformat()
    values.update(
        {
            "user_id": str(account["_id"]),
            "updated_at": now,
        }
    )
    try:
        database["health_profiles"].update_one(
            {"user_id": str(account["_id"])},
            {"$set": values, "$setOnInsert": {"created_at": now}},
            upsert=True,
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Health profile storage is unavailable",
        ) from error
    return _response(values)
