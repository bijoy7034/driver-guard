from pathlib import Path
import secrets
import shutil


PROJECT_ROOT = Path(__file__).resolve().parents[1]
ENV_PATH = PROJECT_ROOT / ".env"
EXAMPLE_PATH = PROJECT_ROOT / ".env.example"
PLACEHOLDER_KEYS = {
    "",
    "replace_with_a_random_local_value",
    "development-only-change-me",
}


def main() -> None:
    if not ENV_PATH.exists():
        shutil.copyfile(EXAMPLE_PATH, ENV_PATH)
        print("Created .env from .env.example.")

    lines = ENV_PATH.read_text(encoding="utf-8").splitlines()
    secret_line = next(
        (index for index, line in enumerate(lines) if line.startswith("APP_SECRET_KEY=")),
        None,
    )
    if secret_line is None:
        lines.append("")
        lines.append(f"APP_SECRET_KEY={secrets.token_urlsafe(48)}")
        ENV_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")
        print("Added a unique local APP_SECRET_KEY to .env.")
        return

    current_secret = lines[secret_line].partition("=")[2].strip().strip("\"'")
    if current_secret.lower() in PLACEHOLDER_KEYS:
        lines[secret_line] = f"APP_SECRET_KEY={secrets.token_urlsafe(48)}"
        ENV_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")
        print("Replaced the placeholder APP_SECRET_KEY with a unique local key.")


if __name__ == "__main__":
    main()
