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
TIREDNESS_MODEL_URL = (
    "https://huggingface.co/notgoodkeeper/cnn-based-drowsiness-detection/"
    "resolve/c0f6cd6ebae57c29589201de2bfa230cfc04b3e5/model.onnx"
)
TIREDNESS_MODEL_SIZE = 13_463_428
TIREDNESS_MODEL_SHA256 = (
    "82cdf13a674e2877a2e6adaaa5e6adf6ef0613a06568c4c4528f8aacc55bb9f4"
)
PROJECT_ROOT = Path(__file__).resolve().parents[1]
MODEL_PATHS = (
    PROJECT_ROOT / "vision" / "models" / "face_landmarker.task",
    PROJECT_ROOT / "frontend" / "public" / "models" / "face_landmarker.task",
)
TIREDNESS_MODEL_PATH = (
    PROJECT_ROOT / "frontend" / "public" / "models" / "driver_tiredness.onnx"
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

    if TIREDNESS_MODEL_PATH.is_file():
        tiredness_model_data = TIREDNESS_MODEL_PATH.read_bytes()
    else:
        tiredness_model_data = b""

    if not _is_valid_tiredness_model(tiredness_model_data):
        with urlopen(TIREDNESS_MODEL_URL, timeout=120) as response:
            tiredness_model_data = response.read(TIREDNESS_MODEL_SIZE + 1)

    if not _is_valid_tiredness_model(tiredness_model_data):
        raise RuntimeError("Downloaded tiredness model failed integrity checks")

    TIREDNESS_MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    if (
        not TIREDNESS_MODEL_PATH.is_file()
        or TIREDNESS_MODEL_PATH.read_bytes() != tiredness_model_data
    ):
        TIREDNESS_MODEL_PATH.write_bytes(tiredness_model_data)
    print(f"Experimental tiredness model available at {TIREDNESS_MODEL_PATH}")


def _is_valid_model(model_data: bytes) -> bool:
    digest = base64.b64encode(hashlib.md5(model_data).digest()).decode("ascii")
    return len(model_data) == MODEL_SIZE and digest == MODEL_MD5_BASE64


def _is_valid_tiredness_model(model_data: bytes) -> bool:
    digest = hashlib.sha256(model_data).hexdigest()
    return (
        len(model_data) == TIREDNESS_MODEL_SIZE
        and digest == TIREDNESS_MODEL_SHA256
    )


if __name__ == "__main__":
    main()
