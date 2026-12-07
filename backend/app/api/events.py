from datetime import datetime, timezone
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from pymongo.database import Database
from pymongo.errors import DuplicateKeyError, PyMongoError

from backend.app.core.auth import get_current_account
from backend.app.core.config import Settings, get_settings
from backend.app.db.mongo import get_mongo_database
from backend.app.services.email import EmailDeliveryError, send_alert_email
from backend.app.services.user_smtp import (
    SMTPSettingsEncryptionError,
    smtp_config_for_account,
)

router = APIRouter(prefix="/events", tags=["alert history"])
CurrentAccount = Annotated[dict[str, Any], Depends(get_current_account)]
MongoDatabase = Annotated[Database[dict[str, Any]], Depends(get_mongo_database)]
EventType = Literal[
    "PROLONGED_EYE_CLOSURE",
    "SUSTAINED_HEAD_TILT",
    "SUSTAINED_YAWNING",
]
EmailDelivery = Literal["not_enabled", "sent", "failed"]


class EventCreate(BaseModel):
    event_id: str = Field(min_length=8, max_length=64)
    event_type: EventType
    message: str = Field(min_length=1, max_length=300)
    occurred_at: datetime


class EventResponse(BaseModel):
    event_id: str
    event_type: EventType
    message: str
    occurred_at: datetime
    email_delivery: EmailDelivery
    email_error: str | None = None


class EventListResponse(BaseModel):
    events: list[EventResponse]


def _event_response(event: dict[str, Any]) -> EventResponse:
    return EventResponse(
        event_id=event["event_id"],
        event_type=event["event_type"],
        message=event["message"],
        occurred_at=event["occurred_at"],
        email_delivery=event.get("email_delivery", "not_enabled"),
        email_error=event.get("email_error"),
    )


@router.get("", response_model=EventListResponse)
def list_events(
    account: CurrentAccount,
    database: MongoDatabase,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> EventListResponse:
    try:
        cursor = (
            database["events"]
            .find({"user_id": str(account["_id"])})
            .sort("occurred_at", -1)
            .limit(limit)
        )
        events = [_event_response(event) for event in cursor]
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Alert history is unavailable",
        ) from error
    return EventListResponse(events=events)


@router.post("", response_model=EventResponse, status_code=status.HTTP_201_CREATED)
def record_event(
    body: EventCreate,
    account: CurrentAccount,
    database: MongoDatabase,
    settings: Annotated[Settings, Depends(get_settings)],
) -> EventResponse:
    user_id = str(account["_id"])
    try:
        existing = database["events"].find_one(
            {"user_id": user_id, "event_id": body.event_id}
        )
        if existing is not None:
            return _event_response(existing)

        event = body.model_dump()
        event.update(
            {
                "user_id": user_id,
                "email_delivery": "not_enabled",
                "created_at": datetime.now(timezone.utc),
            }
        )
        database["events"].insert_one(event)
    except DuplicateKeyError:
        existing = database["events"].find_one(
            {"user_id": user_id, "event_id": body.event_id}
        )
        if existing is not None:
            return _event_response(existing)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not save the alert event",
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not save the alert event",
        ) from error

    if account["email_alerts_enabled"] and account["email_verified"]:
        try:
            smtp_config = smtp_config_for_account(account, settings)
            if smtp_config is None:
                raise EmailDeliveryError("Email delivery is not configured for this account")
            send_alert_email(
                smtp_config,
                recipient=account["email"],
                event_type=body.event_type,
                occurred_at=body.occurred_at.isoformat(),
                message=body.message,
            )
        except (EmailDeliveryError, SMTPSettingsEncryptionError) as error:
            event["email_delivery"] = "failed"
            event["email_error"] = str(error)
        else:
            event["email_delivery"] = "sent"

        try:
            database["events"].update_one(
                {"user_id": user_id, "event_id": body.event_id},
                {
                    "$set": {
                        "email_delivery": event["email_delivery"],
                        "email_error": event.get("email_error"),
                    }
                },
            )
        except PyMongoError as error:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Alert was saved but email status could not be recorded",
            ) from error

    return _event_response(event)
