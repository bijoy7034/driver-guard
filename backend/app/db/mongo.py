from typing import Annotated, Any, Literal

from fastapi import Depends, Request
from pydantic import BaseModel
from pymongo import MongoClient
from pymongo.database import Database
from pymongo.errors import PyMongoError


class DatabaseHealth(BaseModel):
    status: Literal["ok", "unavailable"]
    detail: str


def create_mongo_client(database_url: str, timeout_ms: int) -> MongoClient:
    return MongoClient(
        database_url,
        serverSelectionTimeoutMS=timeout_ms,
        tz_aware=True,
    )


def get_mongo_database(request: Request) -> Database[dict[str, Any]]:
    return request.app.state.mongo_database


def get_database_health(
    database: Annotated[Database[dict[str, Any]], Depends(get_mongo_database)],
) -> DatabaseHealth:
    try:
        database.command("ping")
    except PyMongoError:
        return DatabaseHealth(status="unavailable", detail="MongoDB ping failed")
    return DatabaseHealth(status="ok", detail="MongoDB connection is available")
