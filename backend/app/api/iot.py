from datetime import datetime, timedelta, timezone
from typing import Annotated, Any
from uuid import uuid4

from bson import ObjectId
from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from pymongo.database import Database
from pymongo.errors import DuplicateKeyError, PyMongoError

from backend.app.core.auth import get_current_account
from backend.app.core.security import hash_secret, issue_secret
from backend.app.db.mongo import get_mongo_database

router = APIRouter(prefix="/iot", tags=["IoT"])
CurrentAccount = Annotated[dict[str, Any], Depends(get_current_account)]
MongoDatabase = Annotated[Database[dict[str, Any]], Depends(get_mongo_database)]


class PairDeviceRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Device name cannot be empty")
        return normalized


class PairedDevice(BaseModel):
    id: str
    name: str
    paired_at: datetime
    last_seen_at: datetime | None = None
    active: bool


class PairDeviceResponse(PairedDevice):
    credential: str
    device_id: str


class DeviceListResponse(BaseModel):
    devices: list[PairedDevice]


class HeartRateTelemetry(BaseModel):
    device_id: str = Field(min_length=8, max_length=64)
    measured_at: datetime
    bpm: float = Field(ge=30, le=220)
    finger_contact: bool
    signal_quality: float = Field(ge=0, le=1)
    firmware_version: str = Field(min_length=1, max_length=32)

    @field_validator("measured_at")
    @classmethod
    def require_recent_timestamp(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            raise ValueError("measured_at must include a timezone")
        now = datetime.now(timezone.utc)
        measured = value.astimezone(timezone.utc)
        if measured < now - timedelta(minutes=5) or measured > now + timedelta(minutes=1):
            raise ValueError("measured_at must be within the accepted time window")
        return measured


class HeartRateReading(BaseModel):
    device_id: str
    measured_at: datetime
    bpm: float
    finger_contact: bool
    signal_quality: float
    firmware_version: str


class LatestTelemetryResponse(BaseModel):
    readings: list[HeartRateReading]


def _device_response(device: dict[str, Any]) -> PairedDevice:
    return PairedDevice(
        id=str(device["_id"]),
        name=device["name"],
        paired_at=device["paired_at"],
        last_seen_at=device.get("last_seen_at"),
        active=device["active"],
    )


@router.post("/devices", response_model=PairDeviceResponse, status_code=status.HTTP_201_CREATED)
def pair_device(
    body: PairDeviceRequest,
    account: CurrentAccount,
    database: MongoDatabase,
) -> PairDeviceResponse:
    device_id = str(uuid4())
    credential = issue_secret()
    now = datetime.now(timezone.utc)
    device = {
        "device_id": device_id,
        "user_id": str(account["_id"]),
        "name": body.name,
        "credential_hash": hash_secret(credential),
        "paired_at": now,
        "last_seen_at": None,
        "active": True,
    }
    try:
        result = database["iot_devices"].insert_one(device)
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not pair the IoT device",
        ) from error

    return PairDeviceResponse(
        id=str(result.inserted_id),
        name=body.name,
        paired_at=now,
        last_seen_at=None,
        active=True,
        credential=credential,
        device_id=device_id,
    )


@router.get("/devices", response_model=DeviceListResponse)
def list_devices(
    account: CurrentAccount,
    database: MongoDatabase,
) -> DeviceListResponse:
    try:
        devices = list(
            database["iot_devices"]
            .find({"user_id": str(account["_id"])})
            .sort("paired_at", -1)
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not load IoT devices",
        ) from error
    return DeviceListResponse(devices=[_device_response(device) for device in devices])


@router.delete("/devices/{device_database_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_device(
    device_database_id: str,
    account: CurrentAccount,
    database: MongoDatabase,
) -> None:
    try:
        database_id = ObjectId(device_database_id)
    except (ValueError, TypeError) as error:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Device not found") from error

    try:
        result = database["iot_devices"].update_one(
            {"_id": database_id, "user_id": str(account["_id"])},
            {"$set": {"active": False, "revoked_at": datetime.now(timezone.utc)}},
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not revoke the IoT device",
        ) from error
    if result.matched_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Device not found")
    return None


@router.post("/telemetry/heart-rate", status_code=status.HTTP_202_ACCEPTED)
def record_heart_rate(
    body: HeartRateTelemetry,
    database: MongoDatabase,
    x_device_credential: Annotated[str, Header(min_length=20, max_length=256)],
) -> dict[str, str]:
    try:
        device = database["iot_devices"].find_one(
            {
                "device_id": body.device_id,
                "credential_hash": hash_secret(x_device_credential),
                "active": True,
            }
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="IoT device storage is unavailable",
        ) from error
    if device is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Device is not paired or the credential is invalid",
        )

    reading = body.model_dump()
    reading.update(
        {
            "user_id": device["user_id"],
            "received_at": datetime.now(timezone.utc),
        }
    )
    try:
        database["iot_heart_rate"].insert_one(reading)
        database["iot_devices"].update_one(
            {"_id": device["_id"]},
            {"$set": {"last_seen_at": reading["received_at"]}},
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not store the heart-rate reading",
        ) from error
    return {"status": "accepted"}


@router.get("/telemetry/latest", response_model=LatestTelemetryResponse)
def latest_telemetry(
    account: CurrentAccount,
    database: MongoDatabase,
) -> LatestTelemetryResponse:
    try:
        device_ids = [
            device["device_id"]
            for device in database["iot_devices"].find(
                {"user_id": str(account["_id"])},
                {"device_id": 1},
            )
        ]
        readings = list(
            database["iot_heart_rate"]
            .find({"device_id": {"$in": device_ids}})
            .sort("measured_at", -1)
            .limit(500)
        )
    except PyMongoError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not load IoT telemetry",
        ) from error

    return LatestTelemetryResponse(
        readings=[
            HeartRateReading(
                device_id=reading["device_id"],
                measured_at=reading["measured_at"],
                bpm=reading["bpm"],
                finger_contact=reading["finger_contact"],
                signal_quality=reading["signal_quality"],
                firmware_version=reading["firmware_version"],
            )
            for reading in readings
        ]
    )
