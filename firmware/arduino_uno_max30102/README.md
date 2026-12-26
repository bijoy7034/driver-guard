# Arduino Uno + MAX30102 heart-rate prototype

Use this implementation if you only have an Arduino Uno. The Uno reads the
MAX30102 over I2C and sends JSON to the DriveGuard Python bridge over USB.
The Uno does not upload telemetry directly and does not need Wi-Fi.

## Wiring

Verify that the exact MAX30102 breakout supports the Uno supply voltage.
The Uno's SDA and SCL pins are **A4** and **A5**.

| MAX30102 breakout | Arduino Uno |
| --- | --- |
| VIN/VCC | 3.3 V when the breakout requires 3.3 V |
| GND | GND |
| SDA | A4 |
| SCL | A5 |

Do not assume a 5 V connection is safe. Check the breakout's voltage
regulator and I2C level requirements.

## Arduino IDE setup

1. Install **SparkFun MAX3010x Sensor Library**.
2. Open `arduino_uno_max30102.ino`.
3. Select **Arduino Uno** and the Uno's USB port.
4. Upload the sketch.
5. Close Arduino IDE Serial Monitor. Only the Python bridge should access
   the serial port while it is running.

The sketch emits one JSON line every five seconds:

```json
{"type":"heart-rate","bpm":72,"finger_contact":true,"signal_quality":0.8,"firmware_version":"1.0.0"}
```

## Pair the device

In the signed-in DriveGuard web app:

1. Open **Heart-rate sensor**.
2. Pair a device and copy the displayed **Device ID** and **Device credential**.
3. The credential is displayed only once. Revoke and re-pair if it is lost.

## Start the local serial bridge

From the repository root:

```sh
.venv311/bin/python -m pip install pyserial
.venv311/bin/python scripts/bridge_arduino_iot.py \
  --port /dev/cu.usbmodem1101 \
  --device-id "DEVICE_ID_FROM_THE_PANEL" \
  --credential "DEVICE_CREDENTIAL_FROM_THE_PANEL"
```

Find the Uno port in Arduino IDE under **Tools → Port**. macOS ports commonly
look like `/dev/cu.usbmodem1101`. The bridge can also locate a common Uno
port automatically:

```sh
.venv311/bin/python scripts/bridge_arduino_iot.py \
  --device-id "DEVICE_ID_FROM_THE_PANEL" \
  --credential "DEVICE_CREDENTIAL_FROM_THE_PANEL"
```

Keep the API running at `http://127.0.0.1:8001`. Override `--api-url` if it
uses another address.

## Safety

This is an experimental, non-medical prototype. It is not electrically
isolated and must not be attached to mains-powered equipment or used to judge
health or whether it is safe to drive. Check sensor contact, signal quality,
motion, and wiring before any stationary testing.
