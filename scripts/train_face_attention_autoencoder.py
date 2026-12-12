import argparse
import copy
import csv
import json
import os
import random
from pathlib import Path
from typing import Literal

import numpy as np
import torch
from PIL import Image
from torch import Tensor, nn
from torch.utils.data import DataLoader, Dataset

DATASET_REVISION = "fc26c718cf15a95a5dcace155b1310ba1e8c368a"
INPUT_SIZE = 64
PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATA_ROOT = PROJECT_ROOT / "data" / "face-autoencoder"
ModelSize = Literal["small", "large"]


class FaceImageDataset(Dataset[tuple[Tensor, int]]):
    def __init__(self, split: str, normal_only: bool) -> None:
        csv_name = {"train": "train.csv", "validation": "val.csv", "test": "test.csv"}[
            split
        ]
        csv_path = DATA_ROOT / csv_name
        self.samples: list[tuple[Path, int]] = []
        with csv_path.open(newline="", encoding="utf-8") as csv_file:
            for row in csv.DictReader(csv_file):
                label = int(row["drowsiness_class"])
                if normal_only and label != 0:
                    continue
                self.samples.append((DATA_ROOT / row["image"], label))
        if not self.samples:
            raise RuntimeError(f"No images available for the {split} split.")

    def __len__(self) -> int:
        return len(self.samples)

    def __getitem__(self, index: int) -> tuple[Tensor, int]:
        image_path, label = self.samples[index]
        with Image.open(image_path) as source:
            image = source.convert("L").resize(
                (INPUT_SIZE, INPUT_SIZE), Image.Resampling.BILINEAR
            )
            pixels = np.asarray(image, dtype=np.float32) / 255.0
        return torch.from_numpy(pixels).unsqueeze(0), label


class SelfAttentionBlock(nn.Module):
    def __init__(self, dimension: int = 64, heads: int = 4) -> None:
        super().__init__()
        self.heads = heads
        self.head_dimension = dimension // heads
        self.position = nn.Parameter(
            torch.zeros(1, (INPUT_SIZE // 8) ** 2, dimension)
        )
        self.query_key_value = nn.Linear(dimension, dimension * 3)
        self.projection = nn.Linear(dimension, dimension)
        self.attention_norm = nn.LayerNorm(dimension)
        self.feed_forward = nn.Sequential(
            nn.Linear(dimension, dimension * 2),
            nn.GELU(),
            nn.Linear(dimension * 2, dimension),
        )
        self.feed_forward_norm = nn.LayerNorm(dimension)

    def forward(self, tokens: Tensor) -> Tensor:
        batch, token_count, dimension = tokens.shape
        tokens = tokens + self.position
        query_key_value = self.query_key_value(tokens).reshape(
            batch, token_count, 3, self.heads, self.head_dimension
        )
        query, key, value = query_key_value.permute(2, 0, 3, 1, 4).unbind(0)
        attention = torch.matmul(query, key.transpose(-2, -1))
        attention = torch.softmax(attention / (self.head_dimension**0.5), dim=-1)
        attended = torch.matmul(attention, value)
        attended = attended.transpose(1, 2).reshape(batch, token_count, dimension)
        tokens = self.attention_norm(tokens + self.projection(attended))
        return self.feed_forward_norm(tokens + self.feed_forward(tokens))


class SelfAttentionAutoencoder(nn.Module):
    def __init__(self, model_size: ModelSize = "small") -> None:
        super().__init__()
        channels = (16, 32, 64) if model_size == "small" else (32, 64, 128)
        self.encoder = nn.Sequential(
            nn.Conv2d(1, channels[0], kernel_size=3, padding=1),
            nn.GELU(),
            nn.AvgPool2d(2),
            nn.Conv2d(channels[0], channels[1], kernel_size=3, padding=1),
            nn.GELU(),
            nn.AvgPool2d(2),
            nn.Conv2d(channels[1], channels[2], kernel_size=3, padding=1),
            nn.GELU(),
            nn.AvgPool2d(2),
        )
        self.attention = SelfAttentionBlock(dimension=channels[2])
        self.decoder = nn.Sequential(
            nn.ConvTranspose2d(
                channels[2], channels[1], kernel_size=4, stride=2, padding=1
            ),
            nn.GELU(),
            nn.ConvTranspose2d(
                channels[1], channels[0], kernel_size=4, stride=2, padding=1
            ),
            nn.GELU(),
            nn.ConvTranspose2d(
                channels[0], 1, kernel_size=4, stride=2, padding=1
            ),
            nn.Sigmoid(),
        )

    def forward(self, image: Tensor) -> Tensor:
        encoded = self.encoder(image)
        batch, channels, height, width = encoded.shape
        tokens = encoded.flatten(2).transpose(1, 2)
        tokens = self.attention(tokens)
        attended = tokens.transpose(1, 2).reshape(batch, channels, height, width)
        return self.decoder(attended)


def reconstruction_errors(
    model: SelfAttentionAutoencoder,
    loader: DataLoader[tuple[Tensor, int]],
    device: torch.device,
) -> tuple[np.ndarray, np.ndarray]:
    model.eval()
    errors: list[np.ndarray] = []
    labels: list[np.ndarray] = []
    with torch.inference_mode():
        for images, batch_labels in loader:
            images = images.to(device)
            reconstructed = model(images)
            batch_errors = nn.functional.mse_loss(
                reconstructed, images, reduction="none"
            ).flatten(1).mean(1)
            errors.append(batch_errors.cpu().numpy())
            labels.append(batch_labels.numpy())
    return np.concatenate(errors), np.concatenate(labels)


def output_paths(model_size: ModelSize) -> tuple[Path, Path]:
    model_directory = PROJECT_ROOT / "frontend" / "public" / "models"
    suffix = "" if model_size == "small" else "_large"
    stem = f"face_attention_autoencoder{suffix}"
    return model_directory / f"{stem}.onnx", model_directory / f"{stem}.json"


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Train a normal-face self-attention autoencoder for research."
    )
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument(
        "--model-size",
        choices=("small", "large"),
        default="large",
        help="Train the wider app model or compact experimental baseline.",
    )
    args = parser.parse_args()
    if args.epochs < 1 or args.batch_size < 1:
        parser.error("--epochs and --batch-size must be positive.")

    random.seed(42)
    np.random.seed(42)
    torch.manual_seed(42)
    torch.set_num_threads(max(1, min(4, os.cpu_count() or 1)))
    device = torch.device("cpu")

    train_dataset = FaceImageDataset("train", normal_only=True)
    validation_dataset = FaceImageDataset("validation", normal_only=True)
    test_dataset = FaceImageDataset("test", normal_only=False)
    generator = torch.Generator().manual_seed(42)
    train_loader = DataLoader(
        train_dataset,
        batch_size=args.batch_size,
        shuffle=True,
        num_workers=0,
        generator=generator,
    )
    validation_loader = DataLoader(
        validation_dataset,
        batch_size=args.batch_size,
        shuffle=False,
        num_workers=0,
    )
    test_loader = DataLoader(
        test_dataset,
        batch_size=args.batch_size,
        shuffle=False,
        num_workers=0,
    )

    model_size: ModelSize = args.model_size
    model = SelfAttentionAutoencoder(model_size).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-3)
    best_validation_loss = float("inf")
    best_state: dict[str, Tensor] | None = None
    epochs_without_improvement = 0

    for epoch in range(args.epochs):
        model.train()
        total_loss = 0.0
        sample_count = 0
        for images, _ in train_loader:
            images = images.to(device)
            optimizer.zero_grad(set_to_none=True)
            reconstruction = model(images)
            loss = nn.functional.mse_loss(reconstruction, images)
            loss.backward()
            optimizer.step()
            total_loss += loss.item() * images.size(0)
            sample_count += images.size(0)

        validation_errors, _ = reconstruction_errors(
            model, validation_loader, device
        )
        validation_loss = float(validation_errors.mean())
        print(
            f"Epoch {epoch + 1}/{args.epochs}: "
            f"train_mse={total_loss / sample_count:.6f}, "
            f"validation_mse={validation_loss:.6f}"
        )
        if validation_loss < best_validation_loss:
            best_validation_loss = validation_loss
            best_state = copy.deepcopy(model.state_dict())
            epochs_without_improvement = 0
        else:
            epochs_without_improvement += 1
            if epochs_without_improvement >= 5:
                break

    if best_state is None:
        raise RuntimeError("Training did not produce a usable model.")
    model.load_state_dict(best_state)
    validation_errors, _ = reconstruction_errors(model, validation_loader, device)
    threshold = float(np.quantile(validation_errors, 0.95))
    if not np.isfinite(threshold) or threshold <= 0:
        raise RuntimeError("Could not calibrate the anomaly threshold.")

    test_errors, test_labels = reconstruction_errors(model, test_loader, device)
    normal_test_errors = test_errors[test_labels == 0]
    tired_test_errors = test_errors[test_labels > 0]
    false_positive_rate = float(np.mean(normal_test_errors > threshold))
    weak_label_recall = float(np.mean(tired_test_errors > threshold))
    print(
        "Held-out heuristic-label check only: "
        f"normal_false_positive_rate={false_positive_rate:.3f}, "
        f"nonzero_class_recall={weak_label_recall:.3f}. "
        "These are not real-world tiredness metrics."
    )

    output_model, output_config = output_paths(model_size)
    output_model.parent.mkdir(parents=True, exist_ok=True)
    model.cpu().eval()
    dummy_image = torch.zeros(1, 1, INPUT_SIZE, INPUT_SIZE)
    torch.onnx.export(
        model,
        dummy_image,
        output_model,
        input_names=["face"],
        output_names=["reconstruction"],
        opset_version=17,
        dynamo=False,
    )
    output_config.write_text(
        json.dumps(
            {
                "architecture": f"conv-self-attention-autoencoder-{model_size}",
                "dataset_id": "notgoodkeeper/cnn-based-drowsiness-detection-data",
                "dataset_revision": DATASET_REVISION,
                "input_size": INPUT_SIZE,
                "threshold": threshold,
                "threshold_percentile": 95,
                "training_class": 0,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    parameter_count = sum(parameter.numel() for parameter in model.parameters())
    print(f"Parameters: {parameter_count:,}")
    print(f"Model: {output_model}")
    print(f"Calibration: {output_config}")


if __name__ == "__main__":
    main()
