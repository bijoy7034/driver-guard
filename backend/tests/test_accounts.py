from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from bson import ObjectId
from fastapi import HTTPException
import pytest

from backend.app.api.auth import (
    AlertSettingsUpdate,
    EmailPreferenceRequest,
    RegisterRequest,
    register,
    update_email_preference,
    update_alert_settings,
)
from backend.app.api.events import EventCreate, list_events, record_event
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
    assert stored_account["trusted_contacts"] == []
    assert stored_account["email_alert_threshold"] == 1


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
        monitoring_session_id="75aa4f14-bb0e-4332-8b6a-0e61eec10720",
        event_type="SUSTAINED_YAWNING",
        message="Possible sustained yawn detected.",
        occurred_at=datetime.now(timezone.utc),
    )

    assert event.event_type == "SUSTAINED_YAWNING"


def test_alert_settings_reject_the_account_email_as_a_trusted_contact() -> None:
    users = MagicMock()
    request = AlertSettingsUpdate(
        trusted_contacts=["driver@example.com"],
        email_alert_threshold=3,
        share_location_in_alerts=True,
    )

    with pytest.raises(HTTPException) as exception:
        update_alert_settings(
            request,
            {"_id": ObjectId(), "email": "driver@example.com"},
            {"users": users},
            local_settings(),
        )

    assert exception.value.status_code == 422
    users.update_one.assert_not_called()


def test_alert_settings_save_normalized_contacts_and_threshold() -> None:
    account_id = ObjectId()
    account = {
        "_id": account_id,
        "email": "driver@example.com",
        "display_name": "Driver",
        "email_verified": True,
        "email_alerts_enabled": False,
        "consent": {"accepted_at": datetime.now(timezone.utc)},
    }
    users = MagicMock()
    request = AlertSettingsUpdate(
        trusted_contacts=[" Friend@Example.com ", "friend@example.com"],
        email_alert_threshold=3,
        share_location_in_alerts=True,
    )

    response = update_alert_settings(
        request,
        account,
        {"users": users},
        local_settings(),
    )

    assert response.trusted_contacts == ["friend@example.com"]
    assert response.email_alert_threshold == 3
    assert response.share_location_in_alerts
    users.update_one.assert_called_once_with(
        {"_id": account_id},
        {
            "$set": {
                "trusted_contacts": ["friend@example.com"],
                "email_alert_threshold": 3,
                "share_location_in_alerts": True,
            }
        },
    )


def test_event_below_alert_threshold_is_saved_without_location_or_email() -> None:
    account_id = ObjectId()
    events = MagicMock()
    events.find_one.return_value = None
    sessions = MagicMock()
    sessions.find_one_and_update.return_value = {"alert_count": 1}
    database = {"events": events, "notification_sessions": sessions}
    body = EventCreate(
        event_id="closure-event-0001",
        monitoring_session_id="75aa4f14-bb0e-4332-8b6a-0e61eec10720",
        event_type="PROLONGED_EYE_CLOSURE",
        message="Possible prolonged eye closure.",
        occurred_at=datetime.now(timezone.utc),
        location={"latitude": 51.5, "longitude": -0.12},
    )
    account = {
        "_id": account_id,
        "email": "driver@example.com",
        "display_name": "Driver",
        "email_verified": True,
        "email_alerts_enabled": True,
        "trusted_contacts": ["friend@example.com"],
        "email_alert_threshold": 2,
        "share_location_in_alerts": True,
    }

    with patch("backend.app.api.events.send_alert_email") as send_alert:
        response = record_event(body, account, database, local_settings())

    stored_event = events.insert_one.call_args.args[0]
    assert response.email_delivery == "not_enabled"
    assert "location" not in stored_event
    assert stored_event["monitoring_session_id"] == str(body.monitoring_session_id)
    send_alert.assert_not_called()


def test_threshold_alert_goes_only_to_trusted_contacts_with_opted_in_location() -> None:
    account_id = ObjectId()
    events = MagicMock()
    events.find_one.return_value = None
    sessions = MagicMock()
    sessions.find_one_and_update.return_value = {"alert_count": 2}
    database = {"events": events, "notification_sessions": sessions}
    body = EventCreate(
        event_id="closure-event-0002",
        monitoring_session_id="75aa4f14-bb0e-4332-8b6a-0e61eec10720",
        event_type="PROLONGED_EYE_CLOSURE",
        message="Possible prolonged eye closure.",
        occurred_at=datetime.now(timezone.utc),
        location={"latitude": 51.5, "longitude": -0.12},
    )
    account = {
        "_id": account_id,
        "email": "driver@example.com",
        "display_name": "Driver",
        "email_verified": True,
        "email_alerts_enabled": True,
        "trusted_contacts": [
            "driver@example.com",
            "friend@example.com",
            "family@example.com",
        ],
        "email_alert_threshold": 2,
        "share_location_in_alerts": True,
    }

    with (
        patch(
            "backend.app.api.events.smtp_config_for_account",
            return_value=object(),
        ),
        patch("backend.app.api.events.send_alert_email") as send_alert,
    ):
        response = record_event(body, account, database, local_settings())

    assert response.email_delivery == "sent"
    assert "location" not in events.insert_one.call_args.args[0]
    assert [call.kwargs["recipient"] for call in send_alert.call_args_list] == [
        "friend@example.com",
        "family@example.com",
    ]
    assert all(
        call.kwargs["location"] == (51.5, -0.12)
        for call in send_alert.call_args_list
    )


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
