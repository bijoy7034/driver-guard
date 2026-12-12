import csv
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path, PurePosixPath
from urllib.parse import quote
from urllib.request import urlopen

DATASET_ID = "notgoodkeeper/cnn-based-drowsiness-detection-data"
DATASET_REVISION = "fc26c718cf15a95a5dcace155b1310ba1e8c368a"
SPLIT_FILES = {
    "train": "train.csv",
    "validation": "val.csv",
    "test": "test.csv",
}
PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATA_ROOT = PROJECT_ROOT / "data" / "face-autoencoder"
API_URL = (
    f"https://huggingface.co/api/datasets/{DATASET_ID}/revision/"
    f"{DATASET_REVISION}?blobs=true"
)
FILE_URL = (
    f"https://huggingface.co/datasets/{DATASET_ID}/resolve/"
    f"{DATASET_REVISION}/"
)


def git_blob_sha1(file_data: bytes) -> str:
    digest = hashlib.sha1()
    digest.update(f"blob {len(file_data)}\0".encode("ascii"))
    digest.update(file_data)
    return digest.hexdigest()


def is_valid_file(file_data: bytes, metadata: dict[str, object]) -> bool:
    expected_size = metadata.get("size")
    if not isinstance(expected_size, int) or len(file_data) != expected_size:
        return False

    lfs = metadata.get("lfs")
    if isinstance(lfs, dict) and isinstance(lfs.get("sha256"), str):
        return hashlib.sha256(file_data).hexdigest() == lfs["sha256"]
    blob_id = metadata.get("blobId")
    return isinstance(blob_id, str) and git_blob_sha1(file_data) == blob_id


def download_file(file_metadata: dict[str, object]) -> tuple[Path, bool]:
    relative_name = file_metadata.get("rfilename")
    if not isinstance(relative_name, str):
        raise ValueError("Dataset metadata contains a file without a name.")
    relative_path = PurePosixPath(relative_name)
    if relative_path.is_absolute() or ".." in relative_path.parts:
        raise ValueError(f"Dataset contains an unsafe path: {relative_name}")

    destination = DATA_ROOT.joinpath(*relative_path.parts)
    if destination.is_file() and is_valid_file(
        destination.read_bytes(), file_metadata
    ):
        return destination, False

    encoded_name = quote(relative_name, safe="/")
    with urlopen(FILE_URL + encoded_name, timeout=60) as response:
        file_data = response.read(int(file_metadata["size"]) + 1)
    if not is_valid_file(file_data, file_metadata):
        raise RuntimeError(f"Dataset file failed integrity checks: {relative_name}")

    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = destination.with_name(destination.name + ".tmp")
    temporary_path.write_bytes(file_data)
    temporary_path.replace(destination)
    return destination, True


def main() -> None:
    with urlopen(API_URL, timeout=30) as response:
        metadata = json.load(response)
    if metadata.get("sha") != DATASET_REVISION:
        raise RuntimeError("The public dataset revision did not match the pin.")

    file_metadata = {
        item["rfilename"]: item for item in metadata["siblings"]
    }
    split_rows: dict[str, list[dict[str, str]]] = {}
    for split, filename in SPLIT_FILES.items():
        entry = file_metadata.get(filename)
        if entry is None:
            raise RuntimeError(f"The dataset is missing {filename}.")
        csv_path, _ = download_file(entry)
        with csv_path.open(newline="", encoding="utf-8") as csv_file:
            rows = list(csv.DictReader(csv_file))
        if not rows or "image" not in rows[0] or "drowsiness_class" not in rows[0]:
            raise RuntimeError(f"The dataset split {filename} has an unexpected schema.")
        split_rows[split] = rows

    image_names = {
        row["image"]
        for split, rows in split_rows.items()
        for row in rows
        if split != "train" or int(row["drowsiness_class"]) == 0
    }
    image_entries = []
    for image_name in sorted(image_names):
        entry = file_metadata.get(image_name)
        if entry is None:
            raise RuntimeError(f"The dataset is missing image {image_name}.")
        image_entries.append(entry)

    total_bytes = sum(int(entry["size"]) for entry in image_entries)
    print(
        f"Verifying {len(image_entries)} images "
        f"({total_bytes / (1024 * 1024):.1f} MiB) from {DATASET_ID}."
    )
    downloaded = 0
    with ThreadPoolExecutor(max_workers=6) as executor:
        futures = [executor.submit(download_file, entry) for entry in image_entries]
        for completed, future in enumerate(as_completed(futures), start=1):
            _, was_downloaded = future.result()
            downloaded += int(was_downloaded)
            if completed % 100 == 0 or completed == len(futures):
                print(f"Checked {completed}/{len(futures)} images.")

    print(
        f"Dataset ready at {DATA_ROOT}; downloaded {downloaded} "
        "image files and verified all requested files."
    )


if __name__ == "__main__":
    main()
