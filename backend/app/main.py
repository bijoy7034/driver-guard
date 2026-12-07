from contextlib import asynccontextmanager
from datetime import datetime, timezone
from threading import Lock
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Response, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from pymongo import MongoClient

from backend.app.api.vision import router as vision_router
from backend.app.core.config import get_settings
from backend.app.db.mongo import (
    DatabaseHealth,
    create_mongo_client,
    get_database_health,
)

API_PREFIX = "/api/v1"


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
    app.state.mongo_database = client[settings.database_name]
    app.state.vision_analyzer = None
    app.state.vision_lock = Lock()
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
        description="Prototype API foundation; not a medical or vehicle safety system.",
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
    application.include_router(vision_router, prefix=API_PREFIX)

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


app = create_app()
