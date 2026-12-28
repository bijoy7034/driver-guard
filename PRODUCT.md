# DriveGuard AI — Product Overview

DriveGuard AI is a prototype driver-monitoring application for exploring
camera-based drowsiness cues, reviewing alerts, and evaluating detection
behavior in controlled tests. It is not a medical device or a certified
automotive safety system.

## What users can do

- Create an account, sign in, and verify an email address.
- View recent activity and seven-day/30-day alert charts on the dashboard.
- Add or update an optional health profile.
- Review saved alert history, export account data, or request account-data
  deletion.
- Configure alert email notifications and a personal SMTP sender in Settings.
  The server tests the sender and encrypts the stored SMTP settings.
- Switch between light and dark appearance.
- Start and stop local camera monitoring from the Local vision page. Camera
  access is requested only when the user starts monitoring.
- View raw AD8232 analog samples from an Arduino Uno on the local ECG graph
  page or in Arduino IDE Serial Plotter. This prototype does not save or upload
  readings and has not been tested with physical hardware.

## Local vision monitoring

Camera analysis runs in the browser using face landmarks. Frames are not
uploaded to the backend or saved by the application. The monitor reports:

- Eye state, closure duration, blink count, and average blink-like closure
  duration.
- Rolling PERCLOS over up to 60 seconds of face-detected samples. It is a
  measurement only and does not independently trigger an alarm.
- Sustained eye closure, approximate head tilt, and sustained mouth opening as
  a possible-yawn cue. Mouth opening can also result from speech.
- A combined 0–100 drowsiness cue score. It weights visual cues at 60%, ECG
  RMSSD change from a session baseline at 25%, and the vision drowsiness-model
  output at 15%. Missing signal groups are omitted and remaining weights are
  rescaled. The score bands are heuristic labels, not probabilities or a
  validated measure of drowsiness.

Prolonged eye closure can turn the face-mesh display red and trigger a local
repeating audio warning. If it continues, the alarm becomes louder and repeats
more frequently. The warning stops when the eyes reopen or the face is lost.
Thresholds are configurable through `VISION_*` environment variables.

### Research model outputs

An ONNX drowsiness CNN runs on local face crops. Its raw 0–1 score is not shown
separately, but contributes 15% to the combined cue score when available. An
optional self-attention autoencoder may also run to calculate image
reconstruction error, but that result is not shown or included in the score.
The visual-cue group contributes 60%, and baseline-relative ECG RMSSD change
contributes 25%; unavailable groups are omitted and the remaining weights are
rescaled. The combined score is not a probability or validated drowsiness
verdict. The models were trained or evaluated with a small public webcam
dataset and heuristic-generated labels; neither is validated for real-world
driver-safety use. The larger autoencoder variant is selected by the
application. Training and model details are in the [README](README.md).

## Controlled observer evaluation

The optional local observer-evaluation mode lets a human observer mark
drowsiness intervals and select lighting and eyewear conditions. It compares
those labels with prolonged-eye-closure and sustained-yawn alerts, and reports:

- Missed and detected events.
- False alerts per hour of observer-labeled non-drowsy time.
- Mean delay from the observer's event start marker to a detection.
- Breakdowns by lighting, eyewear, and recorded threshold profile.

Observer labels, timestamps, conditions, thresholds, and alert events are
stored in browser local storage and can be exported as JSON. Camera frames are
not stored. The results require complete, accurate observer labels and are
not safety validation. Run evaluations only while parked.

To compare thresholds, adjust the relevant API `.env` values between sessions
and restart the API. Each evaluation session records its threshold profile.
This is a manual comparison workflow; the application does not automatically
optimize thresholds.

## Application architecture

- **Frontend:** React, TypeScript, and Vite. It handles sign-in-gated pages,
  camera access, local face analysis, browser-worker model inference, charts,
  and evaluation controls.
- **Backend:** Python FastAPI. It provides account/authentication,
  notification and SMTP settings, health-profile, alert-history, privacy, and
  vision-configuration APIs.
- **Database:** MongoDB stores account data, optional profiles, and saved
  alerts. The health endpoint reports a degraded state when MongoDB is
  unavailable.
- **Vision:** MediaPipe face landmarks and ONNX Runtime Web run locally in the
  browser. The backend provides analysis thresholds; it does not receive camera
  frames.
- **Local ECG prototype:** Arduino Uno streams raw AD8232 samples over USB
  serial; the browser plots them via Web Serial. ECG samples are not persisted
  or sent to the backend.

## Workspace map

| Path | Purpose |
| --- | --- |
| `frontend/` | React web application, styles, API clients, and model worker. |
| `backend/` | FastAPI application, MongoDB integration, account services, and tests. |
| `vision/` | Local vision-related implementation and model support. |
| `scripts/` | Model and dataset download/training utilities. |
| `docs/` | Implementation status and IoT integration boundary. |
| `firmware/esp32_max30102/` | Reserved for future hardware integration; no working firmware is included. |
| `firmware/arduino_uno_ad8232/` | Local raw ECG serial plot prototype; not hardware-validated. |
| `data/` | Local datasets and generated training inputs; not source-controlled. |
| `driveguard_ai_project_plan.md` | Original project plan. |
| `.env.example` | Configuration template. Keep the real `.env` and credentials private. |

## Current status and limitations

The account, dashboard, local vision, alert-history, email, observer
evaluation, and local ECG graph features are implemented. The Uno/AD8232
firmware is a new, untested prototype; hardware validation is outstanding.
Cloud IoT device registration, credentials, telemetry ingestion, and
ESP32/MAX30102 firmware are planned but not implemented. See [the IoT
integration boundary](docs/iot-integration.md) and [implementation
status](docs/implementation-status.md).

Camera thresholds, model outputs, and local ECG display are experimental and
have not been clinically or operationally validated. The ECG stream is
uncalibrated raw ADC data, not a medical reading. This prototype cannot
determine whether someone is fit to drive, must not be relied on for safety
decisions, and must not control vehicle functions. Testing should be conducted
while parked.

For installation, configuration, local startup, tests, and model-training
instructions, see the [README](README.md).
