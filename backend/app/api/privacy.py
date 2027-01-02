from datetime import datetime, timezone
from typing import Annotated, Any

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from pymongo.database import Database
from pymongo.errors import PyMongoError

from backend.app.core.auth import get_current_account
from backend.app.core.security import verify_password
from backend.app.db.mongo import get_mongo_database

router = APIRouter(prefix="/account", tags=["privacy and data"])
CurrentAccount = Annotated[dict[str, Any], Depends(get_current_account)]
MongoDatabase = Annotated[Database[dict[str, Any]], Depends(get_mongo_database)]


class DeleteAccountRequest(BaseModel):
    password: str = Field(min_length=1, max_length=128)


@router.get("/export")
def export_account_data(
    account: CurrentAccount,
    database: MongoDatabase,
) -> dict[str, Any]:
    user_id = str(account["_id"])
    try:
        profile = database["health_profiles"].find_one({"user_id": user_id})
        events = list(
            database["events"]
            .find({"user_id": user_id})
            .sort("occurred_at", -1)
        )
        devices = (
            list(database["iot_devices"].find({"user_id": user_id}))
            if "iot_devices" in database
            else []
        )
        telemetry = (
            list(
                database["iot_heart_rate"]
                .find({"user_id": user_id})
                .sort("measured_at", -1)
                .limit(500)
            )
            if "iot_heart_rate" in database
            else []
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not export account data",
        ) from error

    public_profile = None
    if profile is not None:
        public_profile = {
            key: value
            for key, value in profile.items()
            if key not in {"_id", "user_id"}
        }
    public_events = [
        {
            "event_id": event["event_id"],
            "event_type": event["event_type"],
            "message": event["message"],
            "occurred_at": event["occurred_at"],
            "email_delivery": event.get("email_delivery", "not_enabled"),
        }
        for event in events
    ]

    return {
        "exported_at": datetime.now(timezone.utc),
        "retention_policy": "no_automatic_expiry",
        "account": {
            "id": user_id,
            "email": account["email"],
            "display_name": account["display_name"],
            "email_verified": account["email_verified"],
            "email_alerts_enabled": account["email_alerts_enabled"],
            "trusted_contacts": account.get("trusted_contacts", []),
            "email_alert_threshold": account.get("email_alert_threshold", 1),
            "share_location_in_alerts": account.get(
                "share_location_in_alerts",
                False,
            ),
            "consent": account["consent"],
            "created_at": account["created_at"],
        },
        "health_profile": public_profile,
        "alert_events": public_events,
        "iot_devices": [
            {
                "device_id": device["device_id"],
                "name": device["name"],
                "paired_at": device["paired_at"],
                "active": device["active"],
            }
            for device in devices
        ],
        "heart_rate_readings": [
            {
                "device_id": reading["device_id"],
                "measured_at": reading["measured_at"],
                "bpm": reading["bpm"],
                "finger_contact": reading["finger_contact"],
                "signal_quality": reading["signal_quality"],
                "firmware_version": reading["firmware_version"],
            }
            for reading in telemetry
        ],
    }


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(
    body: DeleteAccountRequest,
    account: CurrentAccount,
    database: MongoDatabase,
) -> Response:
    if not verify_password(body.password, account.get("password_hash", "")):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Password is incorrect",
        )

    user_id = str(account["_id"])
    try:
        database["events"].delete_many({"user_id": user_id})
        database["health_profiles"].delete_one({"user_id": user_id})
        database["iot_heart_rate"].delete_many({"user_id": user_id})
        database["iot_devices"].delete_many({"user_id": user_id})
        database["sessions"].delete_many({"user_id": user_id})
        database["notification_sessions"].delete_many({"user_id": user_id})
        database["users"].delete_one({"_id": ObjectId(user_id)})
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Account deletion did not finish. Sign in and retry; "
                "already-removed records are safe to delete again."
            ),
        ) from error

    return Response(status_code=status.HTTP_204_NO_CONTENT)
