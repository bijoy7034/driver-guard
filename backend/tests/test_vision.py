from collections.abc import Iterator
from types import SimpleNamespace

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from backend.app.api.vision import get_vision_analyzer
from backend.app.main import app
from vision.analyzer import VisionAnalyzer, VisionResult


def face_landmarks(*, eye_open: bool = True, tilt_degrees: float = 0.0):
    landmarks = [SimpleNamespace(x=0.5, y=0.5) for _ in range(468)]
    vertical = 0.015 if eye_open else 0.005

    def set_eye(indices: tuple[int, int, int, int, int, int], left: float) -> None:
        first, second, third, fourth, fifth, sixth = indices
        landmarks[first] = SimpleNamespace(x=left, y=0.3)
        landmarks[second] = SimpleNamespace(x=left + 0.02, y=0.3 + vertical)
        landmarks[third] = SimpleNamespace(x=left + 0.07, y=0.3 + vertical)
        landmarks[fourth] = SimpleNamespace(x=left + 0.1, y=0.3)
        landmarks[fifth] = SimpleNamespace(x=left + 0.07, y=0.3 - vertical)
        landmarks[sixth] = SimpleNamespace(x=left + 0.02, y=0.3 - vertical)

    set_eye(VisionAnalyzer._LEFT_EYE, 0.3)
    set_eye(VisionAnalyzer._RIGHT_EYE, 0.6)
    landmarks[33] = SimpleNamespace(x=0.3, y=0.4)
    landmarks[263] = SimpleNamespace(
        x=0.7,
        y=0.4 + np.tan(np.radians(tilt_degrees)) * 0.4,
    )
    return landmarks


class FakeMesh:
    def __init__(self, faces):
        self.faces = iter(faces)

    def detect_for_video(self, _image, _timestamp_ms):
        landmarks = next(self.faces)
        return SimpleNamespace(
            face_landmarks=[landmarks] if landmarks is not None else []
        )


def jpeg_frame() -> bytes:
    success, encoded = cv2.imencode(".jpg", np.zeros((32, 32, 3), dtype=np.uint8))
    assert success
    return encoded.tobytes()


def test_closed_eye_alert_requires_sustained_frames() -> None:
    current_time = [0.0]
    analyzer = VisionAnalyzer(
        prolonged_closure_seconds=2.0,
        mesh=FakeMesh([face_landmarks(eye_open=False)] * 3),
        clock=lambda: current_time[0],
    )

    first = analyzer.process_jpeg(jpeg_frame())
    current_time[0] = 1.9
    second = analyzer.process_jpeg(jpeg_frame())
    current_time[0] = 2.1
    third = analyzer.process_jpeg(jpeg_frame())

    assert first.eye_state == "closed"
    assert first.alert is None
    assert second.alert is None
    assert third.alert is not None
    assert third.alert.event_type == "PROLONGED_EYE_CLOSURE"


def test_missing_face_is_reported_as_unavailable() -> None:
    analyzer = VisionAnalyzer(mesh=FakeMesh([None]))

    result = analyzer.process_jpeg(jpeg_frame())

    assert result.face_state == "not_detected"
    assert result.eye_state == "unknown"
    assert result.eye_aspect_ratio is None
    assert result.alert is None


class FakeAnalyzer:
    def __init__(self) -> None:
        self.reset_called = False

    def process_jpeg(self, _frame_bytes: bytes) -> VisionResult:
        from datetime import datetime, timezone

        return VisionResult(
            face_state="not_detected",
            eye_state="unknown",
            eye_aspect_ratio=None,
            head_tilt_degrees=None,
            alert=None,
            message="No face detected.",
            processed_at=datetime.now(timezone.utc),
        )

    def reset(self) -> None:
        self.reset_called = True


@pytest.fixture
def vision_client() -> Iterator[tuple[TestClient, FakeAnalyzer]]:
    analyzer = FakeAnalyzer()
    app.dependency_overrides[get_vision_analyzer] = lambda: analyzer
    try:
        with TestClient(app) as client:
            yield client, analyzer
    finally:
        app.dependency_overrides.clear()


def test_camera_frame_endpoint_returns_face_state(
    vision_client: tuple[TestClient, FakeAnalyzer],
) -> None:
    client, _ = vision_client

    response = client.post(
        "/api/v1/vision/frame",
        files={"frame": ("camera.jpg", jpeg_frame(), "image/jpeg")},
    )

    assert response.status_code == 200
    assert response.json()["face_state"] == "not_detected"
    assert response.json()["eye_state"] == "unknown"


def test_vision_config_returns_analysis_thresholds(
    vision_client: tuple[TestClient, FakeAnalyzer],
) -> None:
    client, _ = vision_client

    response = client.get("/api/v1/vision/config")

    assert response.status_code == 200
    assert response.json()["ear_closed_threshold"] == 0.20
    assert response.json()["blink_max_duration_seconds"] == 0.5
    assert response.json()["prolonged_closure_seconds"] == 2.0
    assert response.json()["head_tilt_threshold_degrees"] == 25.0
    assert response.json()["sustained_tilt_seconds"] == 2.0
    assert response.json()["mouth_open_threshold"] == 0.45
    assert response.json()["yawn_sustained_seconds"] == 1.2


def test_camera_frame_endpoint_rejects_non_image_upload(
    vision_client: tuple[TestClient, FakeAnalyzer],
) -> None:
    client, _ = vision_client

    response = client.post(
        "/api/v1/vision/frame",
        files={"frame": ("camera.txt", b"not an image", "text/plain")},
    )

    assert response.status_code == 415
