from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

from backend.app.api.iot import (
    HeartRateTelemetry,
    PairDeviceRequest,
    pair_device,
    record_heart_rate,
)
from backend.app.core.security import hash_secret


def test_pair_device_returns_one_time_credential() -> None:
    account = {"_id": "account-123"}
    devices = MagicMock()
    devices.insert_one.return_value = SimpleNamespace(inserted_id="mongo-id")

    response = pair_device(
        PairDeviceRequest(name="  Test ESP32  "),
        account,
        {"iot_devices": devices},
    )

    assert response.name == "Test ESP32"
    assert len(response.credential) >= 40
    stored = devices.insert_one.call_args.args[0]
    assert stored["credential_hash"] == hash_secret(response.credential)
    assert stored["credential_hash"] != response.credential
    assert stored["active"] is True


def test_telemetry_requires_paired_active_device() -> None:
    devices = MagicMock()
    devices.find_one.return_value = None
    body = HeartRateTelemetry(
        device_id="a-device-id",
        measured_at=datetime.now(timezone.utc),
        bpm=72,
        finger_contact=True,
        signal_quality=0.8,
        firmware_version="1.0.0",
    )

    with pytest.raises(HTTPException) as exception:
        record_heart_rate(body, {"iot_devices": devices, "iot_heart_rate": MagicMock()}, "invalid-secret")

    assert exception.value.status_code == 401


def test_telemetry_rejects_naive_timestamp() -> None:
    with pytest.raises(ValueError):
        HeartRateTelemetry(
            device_id="a-device-id",
            measured_at=datetime.now(),
            bpm=72,
            finger_contact=True,
            signal_quality=0.8,
            firmware_version="1.0.0",
        )
