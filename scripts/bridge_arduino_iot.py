import argparse
from datetime import datetime, timezone
import json
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import serial
import serial.tools.list_ports


def find_uno_port() -> str:
    candidates = list(serial.tools.list_ports.comports())
    for port in candidates:
        description = f"{port.description} {port.manufacturer or ''}".lower()
        if "arduino" in description or "usb serial" in description:
            return port.device
    if len(candidates) == 1:
        return candidates[0].device
    raise RuntimeError(
        "Could not identify the Uno port. Pass --port explicitly."
    )


def send_reading(
    api_url: str,
    device_id: str,
    credential: str,
    sample: dict,
) -> None:
    payload = {
        "device_id": device_id,
        "measured_at": datetime.now(timezone.utc).isoformat(),
        "bpm": float(sample["bpm"]),
        "finger_contact": bool(sample["finger_contact"]),
        "signal_quality": float(sample["signal_quality"]),
        "firmware_version": str(sample["firmware_version"]),
    }
    request = Request(
        f"{api_url.rstrip('/')}/api/v1/iot/telemetry/heart-rate",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "X-Device-Credential": credential,
        },
        method="POST",
    )
    with urlopen(request, timeout=5) as response:
        if response.status not in {202, 200}:
            raise RuntimeError(f"Unexpected API status: {response.status}")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Forward Arduino Uno MAX30102 JSON samples to DriveGuard.",
    )
    parser.add_argument("--port", help="USB serial port, for example /dev/cu.usbmodem1101")
    parser.add_argument("--baud", type=int, default=115200)
    parser.add_argument("--api-url", default="http://127.0.0.1:8001")
    parser.add_argument("--device-id", required=True)
    parser.add_argument("--credential", required=True)
    args = parser.parse_args()

    port = args.port or find_uno_port()
    print(f"Opening {port} at {args.baud} baud")

    while True:
        try:
            with serial.Serial(port, args.baud, timeout=2) as connection:
                print("Serial bridge connected")
                while True:
                    line = connection.readline().decode("utf-8", errors="replace").strip()
                    if not line:
                        continue
                    try:
                        sample = json.loads(line)
                    except json.JSONDecodeError:
                        print(f"Ignored non-JSON line: {line}", file=sys.stderr)
                        continue
                    if sample.get("type") == "sensor_ready":
                        print("MAX30102 ready")
                        continue
                    if sample.get("type") == "sensor_error":
                        print(sample.get("message", "Sensor error"), file=sys.stderr)
                        continue
                    if sample.get("type") != "heart-rate":
                        continue

                    try:
                        send_reading(
                            args.api_url,
                            args.device_id,
                            args.credential,
                            sample,
                        )
                        print(
                            f"Sent: {sample['bpm']} BPM, "
                            f"quality {sample['signal_quality']}"
                        )
                    except (HTTPError, URLError, RuntimeError) as error:
                        print(f"Telemetry send failed: {error}", file=sys.stderr)
        except serial.SerialException as error:
            print(f"Serial connection failed: {error}; reconnecting in 3 seconds", file=sys.stderr)
            time.sleep(3)


if __name__ == "__main__":
    raise SystemExit(main())
