# IoT integration boundary

The backend and dashboard include an ESP32/MAX30102 pairing and telemetry
prototype. Physical sensor validation is still required. A separate local
Arduino Uno + AD8232 sketch and browser serial graph are available at
[`../firmware/arduino_uno_ad8232/README.md`](../firmware/arduino_uno_ad8232/README.md).
The ECG prototype displays raw samples locally; it does not send telemetry to
this backend and has not been tested with hardware.

## Planned connection

- Implemented prototypes:
  - Arduino Uno + MAX30102, with a local USB serial bridge.
  - Optional ESP32 + MAX30102 reserved-area firmware.
- Ingestion route: `POST /api/v1/iot/telemetry/heart-rate`.
- Payload fields: device identifier, measured-at timestamp in UTC,
  BPM estimate, finger/contact state, signal-quality metadata, and firmware
  version.
- The backend will authenticate devices with a revocable device credential;
  browser user tokens must not be used by firmware. Device secrets must never
  be embedded in the frontend or committed to source control.
- Only quality-checked estimates should be sent by default. Raw optical
  samples and SpO2 are out of scope unless separately justified and enabled.
- A future simulator must mark generated readings as simulated and keep them
  distinct from measurements made by physical hardware.

## Before connecting hardware

1. Confirm the ESP32 board and MAX30102 breakout model and verify their
   voltage/I2C compatibility.
2. Implement device pairing and credential lifecycle before accepting
   telemetry.
3. Add payload validation, timestamp sanity checks, ownership checks, request
   limits, and safe offline retry/buffering.
4. Test sensor contact and signal quality while parked; the measurements are
   not medical-grade and must not be treated as a diagnosis.

The dashboard's “Prepared” state means only that an integration area is
reserved. It is not evidence that a device is paired or connected.
