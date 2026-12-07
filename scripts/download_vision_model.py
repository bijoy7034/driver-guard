import base64
import hashlib
from pathlib import Path
from urllib.request import urlopen

MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/face_landmarker/"
    "face_landmarker/float16/1/face_landmarker.task"
)
MODEL_SIZE = 3_758_596
MODEL_MD5_BASE64 = "sOcnSQehZEQE/vZrKN1thQ=="
PROJECT_ROOT = Path(__file__).resolve().parents[1]
MODEL_PATHS = (
    PROJECT_ROOT / "vision" / "models" / "face_landmarker.task",
    PROJECT_ROOT / "frontend" / "public" / "models" / "face_landmarker.task",
)


def main() -> None:
    existing_model = MODEL_PATHS[0]
    if existing_model.is_file() and _is_valid_model(existing_model.read_bytes()):
        model_data = existing_model.read_bytes()
    else:
        with urlopen(MODEL_URL, timeout=60) as response:
            model_data = response.read(MODEL_SIZE + 1)

    if not _is_valid_model(model_data):
        raise RuntimeError("Downloaded Face Landmarker model failed integrity checks")

    for model_path in MODEL_PATHS:
        model_path.parent.mkdir(parents=True, exist_ok=True)
        if not model_path.is_file() or model_path.read_bytes() != model_data:
            model_path.write_bytes(model_data)
        print(f"Face Landmarker model available at {model_path}")


def _is_valid_model(model_data: bytes) -> bool:
    digest = base64.b64encode(hashlib.md5(model_data).digest()).decode("ascii")
    return len(model_data) == MODEL_SIZE and digest == MODEL_MD5_BASE64


if __name__ == "__main__":
    main()
