from threading import Lock
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from pydantic import BaseModel

from backend.app.core.config import get_settings
from vision.analyzer import VisionAnalyzer, VisionResult

router = APIRouter(prefix="/vision", tags=["local vision"])
MAX_FRAME_BYTES = 500_000
ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png"}


class AlertResponse(BaseModel):
    event_id: str
    event_type: Literal["PROLONGED_EYE_CLOSURE", "SUSTAINED_HEAD_TILT"]
    message: str
    occurred_at: str


class VisionFrameResponse(BaseModel):
    face_state: Literal["detected", "not_detected"]
    eye_state: Literal["open", "closed", "unknown"]
    eye_aspect_ratio: float | None
    head_tilt_degrees: float | None
    alert: AlertResponse | None
    message: str
    processed_at: str


class VisionConfigResponse(BaseModel):
    ear_closed_threshold: float
    blink_max_duration_seconds: float
    prolonged_closure_seconds: float
    head_tilt_threshold_degrees: float
    sustained_tilt_seconds: float
    mouth_open_threshold: float
    yawn_sustained_seconds: float


def get_vision_analyzer(request: Request) -> VisionAnalyzer:
    lock: Lock = request.app.state.vision_lock
    with lock:
        analyzer = request.app.state.vision_analyzer
        if analyzer is not None:
            return analyzer

        settings = get_settings()
        try:
            analyzer = VisionAnalyzer(
                ear_closed_threshold=settings.vision_ear_closed_threshold,
                prolonged_closure_seconds=settings.vision_prolonged_closure_seconds,
                head_tilt_threshold_degrees=settings.vision_head_tilt_threshold_degrees,
                sustained_tilt_seconds=settings.vision_sustained_tilt_seconds,
            )
        except (ImportError, RuntimeError) as error:
            raise HTTPException(status_code=503, detail=str(error)) from error
        request.app.state.vision_analyzer = analyzer
        return analyzer


@router.get("/config", response_model=VisionConfigResponse)
def get_vision_config(request: Request) -> VisionConfigResponse:
    require_local_request(request)
    settings = get_settings()
    return VisionConfigResponse(
        ear_closed_threshold=settings.vision_ear_closed_threshold,
        blink_max_duration_seconds=settings.vision_blink_max_duration_seconds,
        prolonged_closure_seconds=settings.vision_prolonged_closure_seconds,
        head_tilt_threshold_degrees=settings.vision_head_tilt_threshold_degrees,
        sustained_tilt_seconds=settings.vision_sustained_tilt_seconds,
        mouth_open_threshold=settings.vision_mouth_open_threshold,
        yawn_sustained_seconds=settings.vision_yawn_sustained_seconds,
    )


def require_local_request(request: Request) -> None:
    if request.client is None or request.client.host not in {
        "127.0.0.1",
        "::1",
        "testclient",
    }:
        raise HTTPException(
            status_code=403,
            detail="Vision processing is restricted to localhost",
        )


@router.post("/frame", response_model=VisionFrameResponse)
async def analyze_frame(
    request: Request,
    frame: Annotated[UploadFile, File()],
    analyzer: Annotated[VisionAnalyzer, Depends(get_vision_analyzer)],
) -> VisionFrameResponse:
    require_local_request(request)
    if frame.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(status_code=415, detail="Upload a JPEG or PNG camera frame")

    frame_bytes = await frame.read(MAX_FRAME_BYTES + 1)
    if len(frame_bytes) > MAX_FRAME_BYTES:
        raise HTTPException(status_code=413, detail="Camera frame exceeds the 500 KB limit")
    if not frame_bytes:
        raise HTTPException(status_code=400, detail="Camera frame is empty")

    lock: Lock = request.app.state.vision_lock
    try:
        with lock:
            result = analyzer.process_jpeg(frame_bytes)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error

    return _to_response(result)


@router.post("/reset", status_code=204)
def reset_vision(
    analyzer: Annotated[VisionAnalyzer, Depends(get_vision_analyzer)],
    request: Request,
) -> None:
    require_local_request(request)
    lock: Lock = request.app.state.vision_lock
    with lock:
        analyzer.reset()


def _to_response(result: VisionResult) -> VisionFrameResponse:
    alert = (
        AlertResponse(
            event_id=result.alert.event_id,
            event_type=result.alert.event_type,
            message=result.alert.message,
            occurred_at=result.alert.occurred_at.isoformat(),
        )
        if result.alert is not None
        else None
    )
    return VisionFrameResponse(
        face_state=result.face_state,
        eye_state=result.eye_state,
        eye_aspect_ratio=result.eye_aspect_ratio,
        head_tilt_degrees=result.head_tilt_degrees,
        alert=alert,
        message=result.message,
        processed_at=result.processed_at.isoformat(),
    )
