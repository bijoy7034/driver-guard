from contextlib import asynccontextmanager
from datetime import datetime, timezone
import logging
from threading import Lock
from typing import Annotated, Any, Literal

from fastapi import Depends, FastAPI, Response, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from pymongo.errors import PyMongoError

from backend.app.api.auth import router as auth_router
from backend.app.api.events import router as events_router
from backend.app.api.iot import router as iot_router
from backend.app.api.privacy import router as privacy_router
from backend.app.api.profile import router as profile_router
from backend.app.api.vision import router as vision_router
from backend.app.core.config import get_settings
from backend.app.db.mongo import (
    DatabaseHealth,
    create_mongo_client,
    get_database_health,
)

API_PREFIX = "/api/v1"
logger = logging.getLogger(__name__)


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str
    database: DatabaseHealth
    checked_at: datetime


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    client = create_mongo_client(
        settings.database_url,
        settings.mongo_server_selection_timeout_ms,
    )
    app.state.mongo_client = client
    database = client[settings.database_name]
    app.state.mongo_database = database
    app.state.vision_analyzer = None
    app.state.vision_lock = Lock()
    _ensure_indexes(database)
    try:
        yield
    finally:
        if app.state.vision_analyzer is not None:
            app.state.vision_analyzer.close()
        client.close()


def create_app() -> FastAPI:
    settings = get_settings()
    application = FastAPI(
        title="DriveGuard AI API",
        description=(
            "DriveGuard account and monitoring services; local vision signals "
            "are informational and are not a safety system."
        ),
        version="0.1.0",
        lifespan=lifespan,
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    application.include_router(auth_router, prefix=API_PREFIX)
    application.include_router(profile_router, prefix=API_PREFIX)
    application.include_router(events_router, prefix=API_PREFIX)
    application.include_router(privacy_router, prefix=API_PREFIX)
    application.include_router(vision_router, prefix=API_PREFIX)
    application.include_router(iot_router, prefix=API_PREFIX)

    @application.get(f"{API_PREFIX}/health", response_model=HealthResponse, tags=["system"])
    def health_check(
        response: Response,
        database: Annotated[DatabaseHealth, Depends(get_database_health)],
    ) -> HealthResponse:
        is_healthy = database.status == "ok"
        if not is_healthy:
            response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return HealthResponse(
            status="ok" if is_healthy else "degraded",
            service="driveguard-api",
            database=database,
            checked_at=datetime.now(timezone.utc),
        )

    return application


def _ensure_indexes(database: Any) -> None:
    try:
        database["users"].create_index("email", unique=True)
        database["users"].create_index("verification_token_hash", sparse=True)
        database["sessions"].create_index("token_hash", unique=True)
        database["sessions"].create_index("expires_at", expireAfterSeconds=0)
        database["health_profiles"].create_index("user_id", unique=True)
        database["events"].create_index(
            [("user_id", 1), ("event_id", 1)],
            unique=True,
        )
        database["events"].create_index([("user_id", 1), ("occurred_at", -1)])
        database["notification_sessions"].create_index(
            [("user_id", 1), ("monitoring_session_id", 1)],
            unique=True,
        )
        database["notification_sessions"].create_index(
            "expires_at",
            expireAfterSeconds=0,
        )
        database["iot_devices"].create_index("credential_hash", unique=True)
        database["iot_devices"].create_index(
            [("user_id", 1), ("device_id", 1)],
            unique=True,
        )
        database["iot_heart_rate"].create_index(
            [("device_id", 1), ("measured_at", -1)]
        )
        database["iot_heart_rate"].create_index([("user_id", 1), ("measured_at", -1)])
    except PyMongoError:
        logger.exception(
            "Could not ensure account indexes; account API operations may fail"
        )


app = create_app()
