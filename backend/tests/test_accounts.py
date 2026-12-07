from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock

from bson import ObjectId
from fastapi import HTTPException
import pytest

from backend.app.api.auth import (
    EmailPreferenceRequest,
    RegisterRequest,
    register,
    update_email_preference,
)
from backend.app.api.events import EventCreate
from backend.app.api.events import list_events
from backend.app.api.privacy import export_account_data
from backend.app.core.config import Settings
from backend.app.core.security import hash_password, verify_password


def local_settings() -> Settings:
    return Settings(_env_file=None)


def test_password_hash_verifies_without_storing_plaintext() -> None:
    password = "a-long-test-password"

    password_hash = hash_password(password)

    assert password_hash != password
    assert verify_password(password, password_hash)
    assert not verify_password("different-password", password_hash)


def test_registration_requires_consent_before_writing() -> None:
    users = MagicMock()
    database = {"users": users}
    request = RegisterRequest(
        email="Driver@example.com",
        password="a-long-test-password",
        display_name=" Driver ",
        consent_accepted=False,
    )

    with pytest.raises(HTTPException) as exception:
        register(request, database, local_settings())

    assert exception.value.status_code == 422
    users.insert_one.assert_not_called()


def test_registration_stores_hashed_password_and_normalized_email() -> None:
    user_id = ObjectId()
    users = MagicMock()
    users.insert_one.return_value = SimpleNamespace(inserted_id=user_id)
    database = {"users": users}
    request = RegisterRequest(
        email=" Driver@Example.com ",
        password="a-long-test-password",
        display_name=" Driver ",
        consent_accepted=True,
    )

    response = register(request, database, local_settings())

    stored_account = users.insert_one.call_args.args[0]
    assert response.account.id == str(user_id)
    assert response.account.email == "driver@example.com"
    assert stored_account["password_hash"] != request.password
    assert verify_password(request.password, stored_account["password_hash"])
    assert stored_account["consent"]["version"]


def test_unverified_account_cannot_enable_email_alerts() -> None:
    account = {
        "_id": ObjectId(),
        "email": "driver@example.com",
        "display_name": "Driver",
        "email_verified": False,
        "email_alerts_enabled": False,
        "consent": {"accepted_at": datetime.now(timezone.utc)},
    }
    users = MagicMock()

    with pytest.raises(HTTPException) as exception:
        update_email_preference(
            EmailPreferenceRequest(enabled=True),
            account,
            {"users": users},
            local_settings(),
        )

    assert exception.value.status_code == 409
    users.update_one.assert_not_called()


def test_alert_history_query_is_scoped_to_current_account() -> None:
    user_id = ObjectId()
    events = MagicMock()
    events.find.return_value.sort.return_value.limit.return_value = []

    response = list_events({"_id": user_id}, {"events": events}, limit=100)

    assert response.events == []
    events.find.assert_called_once_with({"user_id": str(user_id)})


def test_yawning_is_a_supported_alert_event() -> None:
    event = EventCreate(
        event_id="yawn-event-1234",
        event_type="SUSTAINED_YAWNING",
        message="Possible sustained yawn detected.",
        occurred_at=datetime.now(timezone.utc),
    )

    assert event.event_type == "SUSTAINED_YAWNING"


def test_export_excludes_internal_identifiers_and_secrets() -> None:
    user_id = ObjectId()
    event_cursor = MagicMock()
    event_cursor.sort.return_value = [
        {
            "_id": ObjectId(),
            "user_id": str(user_id),
            "event_id": "event-12345678",
            "event_type": "PROLONGED_EYE_CLOSURE",
            "message": "Eyes closed",
            "occurred_at": datetime.now(timezone.utc),
            "email_delivery": "failed",
            "email_error": "SMTP detail",
        }
    ]
    account = {
        "_id": user_id,
        "email": "driver@example.com",
        "display_name": "Driver",
        "email_verified": True,
        "email_alerts_enabled": True,
        "password_hash": "must-not-export",
        "consent": {"accepted_at": datetime.now(timezone.utc)},
        "created_at": datetime.now(timezone.utc),
    }
    profile = {
        "_id": ObjectId(),
        "user_id": str(user_id),
        "conditions": ["Asthma"],
    }
    database = {
        "health_profiles": MagicMock(find_one=MagicMock(return_value=profile)),
        "events": MagicMock(find=MagicMock(return_value=event_cursor)),
    }

    result = export_account_data(account, database)

    assert "password_hash" not in result["account"]
    assert "_id" not in result["health_profile"]
    assert "user_id" not in result["health_profile"]
    assert "user_id" not in result["alert_events"][0]
    assert "email_error" not in result["alert_events"][0]
    database["events"].find.assert_called_once_with({"user_id": str(user_id)})
