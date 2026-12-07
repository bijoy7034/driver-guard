from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from math import atan2, degrees, hypot
from pathlib import Path
from time import monotonic
from typing import Literal, Protocol
from uuid import uuid4

import cv2
import numpy as np

EyeState = Literal["open", "closed", "unknown"]
FaceState = Literal["detected", "not_detected"]
AlertType = Literal["PROLONGED_EYE_CLOSURE", "SUSTAINED_HEAD_TILT"]


class Landmark(Protocol):
    x: float
    y: float


class MeshResult(Protocol):
    face_landmarks: Sequence[Sequence[Landmark]]


class FaceMesh(Protocol):
    def detect_for_video(self, image: object, timestamp_ms: int) -> MeshResult: ...


@dataclass(frozen=True)
class VisionAlert:
    event_id: str
    event_type: AlertType
    message: str
    occurred_at: datetime


@dataclass(frozen=True)
class VisionResult:
    face_state: FaceState
    eye_state: EyeState
    eye_aspect_ratio: float | None
    head_tilt_degrees: float | None
    alert: VisionAlert | None
    message: str
    processed_at: datetime


def _distance(first: Landmark, second: Landmark) -> float:
    return hypot(first.x - second.x, first.y - second.y)


def eye_aspect_ratio(
    landmarks: Sequence[Landmark],
    eye_indices: tuple[int, int, int, int, int, int],
) -> float:
    first, second, third, fourth, fifth, sixth = (
        landmarks[index] for index in eye_indices
    )
    horizontal = _distance(first, fourth)
    if horizontal == 0:
        return 0.0
    return (_distance(second, sixth) + _distance(third, fifth)) / (2 * horizontal)


def head_tilt_degrees(landmarks: Sequence[Landmark]) -> float:
    first = landmarks[33]
    second = landmarks[263]
    return degrees(atan2(second.y - first.y, second.x - first.x))


class VisionAnalyzer:
    _LEFT_EYE = (33, 160, 158, 133, 153, 144)
    _RIGHT_EYE = (362, 385, 387, 263, 373, 380)

    def __init__(
        self,
        *,
        ear_closed_threshold: float = 0.20,
        prolonged_closure_seconds: float = 2.0,
        head_tilt_threshold_degrees: float = 25.0,
        sustained_tilt_seconds: float = 2.0,
        mesh: FaceMesh | None = None,
        clock: Callable[[], float] = monotonic,
    ) -> None:
        self._ear_closed_threshold = ear_closed_threshold
        self._prolonged_closure_seconds = prolonged_closure_seconds
        self._head_tilt_threshold_degrees = head_tilt_threshold_degrees
        self._sustained_tilt_seconds = sustained_tilt_seconds
        self._clock = clock
        self._mesh = mesh if mesh is not None else self._create_face_mesh()
        self._last_timestamp_ms = -1
        self._eyes_closed_since: float | None = None
        self._eye_alert_sent = False
        self._tilt_since: float | None = None
        self._tilt_alert_sent = False
        self._last_frame_at: float | None = None

    @staticmethod
    def _create_face_mesh() -> FaceMesh:
        try:
            from mediapipe.tasks import python as mp_python
            from mediapipe.tasks.python import vision as mp_vision
        except ImportError as error:
            raise RuntimeError(
                "MediaPipe is required for local camera analysis; "
                "install backend/requirements.txt"
            ) from error

        model_path = Path(__file__).parent / "models" / "face_landmarker.task"
        if not model_path.is_file():
            raise RuntimeError(
                "Face Landmarker model is missing; run "
                "'DriveGuard: Install dependencies' in VS Code"
            )

        options = mp_vision.FaceLandmarkerOptions(
            base_options=mp_python.BaseOptions(model_asset_path=str(model_path)),
            running_mode=mp_vision.RunningMode.VIDEO,
            num_faces=1,
            min_face_detection_confidence=0.5,
            min_face_presence_confidence=0.5,
            min_tracking_confidence=0.5,
        )
        return mp_vision.FaceLandmarker.create_from_options(options)

    def close(self) -> None:
        close = getattr(self._mesh, "close", None)
        if close is not None:
            close()

    def reset(self) -> None:
        self._eyes_closed_since = None
        self._eye_alert_sent = False
        self._tilt_since = None
        self._tilt_alert_sent = False
        self._last_frame_at = None

    def process_jpeg(self, frame_bytes: bytes) -> VisionResult:
        image_buffer = np.frombuffer(frame_bytes, dtype=np.uint8)
        frame = cv2.imdecode(image_buffer, cv2.IMREAD_COLOR)
        if frame is None:
            raise ValueError("The uploaded frame is not a valid image")

        now = self._clock()
        if self._last_frame_at is not None and now - self._last_frame_at > 2.5:
            self.reset()
        self._last_frame_at = now

        rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        timestamp_ms = max(self._last_timestamp_ms + 1, int(now * 1000))
        self._last_timestamp_ms = timestamp_ms
        import mediapipe as mp

        image = mp.Image(
            image_format=mp.ImageFormat.SRGB,
            data=rgb_frame,
        )
        result = self._mesh.detect_for_video(image, timestamp_ms)
        faces = result.face_landmarks
        processed_at = datetime.now(timezone.utc)

        if not faces:
            self.reset()
            return VisionResult(
                face_state="not_detected",
                eye_state="unknown",
                eye_aspect_ratio=None,
                head_tilt_degrees=None,
                alert=None,
                message="No face detected. Check camera position and lighting.",
                processed_at=processed_at,
            )

        landmarks = faces[0]
        ear = (
            eye_aspect_ratio(landmarks, self._LEFT_EYE)
            + eye_aspect_ratio(landmarks, self._RIGHT_EYE)
        ) / 2
        tilt = head_tilt_degrees(landmarks)
        eye_state = "closed" if ear < self._ear_closed_threshold else "open"

        alert = self._update_eye_state(eye_state, now, processed_at)
        tilt_alert = self._update_tilt_state(tilt, now, processed_at)
        if alert is None:
            alert = tilt_alert

        message = (
            "Possible prolonged eye closure. Stop in a safe place and rest."
            if alert and alert.event_type == "PROLONGED_EYE_CLOSURE"
            else "Sustained head tilt detected. Check your posture."
            if alert
            else "Face detected. Measurements are approximate prototype signals."
        )
        return VisionResult(
            face_state="detected",
            eye_state=eye_state,
            eye_aspect_ratio=round(ear, 4),
            head_tilt_degrees=round(tilt, 1),
            alert=alert,
            message=message,
            processed_at=processed_at,
        )

    def _update_eye_state(
        self,
        eye_state: EyeState,
        now: float,
        occurred_at: datetime,
    ) -> VisionAlert | None:
        if eye_state == "open":
            self._eyes_closed_since = None
            self._eye_alert_sent = False
            return None

        if self._eyes_closed_since is None:
            self._eyes_closed_since = now
            return None

        if (
            not self._eye_alert_sent
            and now - self._eyes_closed_since >= self._prolonged_closure_seconds
        ):
            self._eye_alert_sent = True
            return VisionAlert(
                event_id=str(uuid4()),
                event_type="PROLONGED_EYE_CLOSURE",
                message="Possible prolonged eye closure. Stop in a safe place and rest.",
                occurred_at=occurred_at,
            )
        return None

    def _update_tilt_state(
        self,
        tilt: float,
        now: float,
        occurred_at: datetime,
    ) -> VisionAlert | None:
        if abs(tilt) < self._head_tilt_threshold_degrees:
            self._tilt_since = None
            self._tilt_alert_sent = False
            return None

        if self._tilt_since is None:
            self._tilt_since = now
            return None

        if (
            not self._tilt_alert_sent
            and now - self._tilt_since >= self._sustained_tilt_seconds
        ):
            self._tilt_alert_sent = True
            return VisionAlert(
                event_id=str(uuid4()),
                event_type="SUSTAINED_HEAD_TILT",
                message="Sustained head tilt detected. Check your posture.",
                occurred_at=occurred_at,
            )
        return None
