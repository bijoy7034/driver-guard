# DriveGuard AI

DriveGuard AI is a driver-monitoring application. Its purpose is to
surface possible drowsiness indicators and sensor readings for review. It is
not a medical device or a certified automotive safety system, and it cannot
guarantee that a driver is safe to drive. Do not use it to control vehicle
functions.

The application includes a React/TypeScript interface with a side navigation,
sign-in gate, recent-activity dashboard and dedicated health profile, alert
history, and settings pages. The FastAPI API stores accounts, optional health
profiles, and alerts in MongoDB, and provides privacy controls for exporting
or deleting stored account data. Camera face-mesh, eye-closure, sustained
head-tilt, possible-yawn analysis, a combined drowsiness cue score, and
visual/audio warnings run locally in the browser; camera frames are not
uploaded or saved.
The "possible tiredness signals" state reflects sustained visual cues, not a
reliable determination of whether a driver is tired.
The browser-webcam detection is experimental, not a production-ready driving
safety system, medical device, or certified automotive safety system. It
cannot guarantee that a driver is safe to drive or control vehicle functions.
An Arduino Uno/MAX30102 IoT prototype provides device pairing and heart-rate
telemetry; it remains hardware-unvalidated. A separate Arduino Uno + AD8232
prototype can stream raw samples locally to the ECG graph page or Arduino
IDE Serial Plotter; Local vision can also analyze RR intervals locally. This
path has not been hardware-tested and does not upload ECG readings. The
planned IoT contract is documented in
[`docs/iot-integration.md`](docs/iot-integration.md).

## Requirements

- Python 3.11+
- Node.js 20+
- MongoDB 6+ (local or hosted)

## Run locally

### Start everything with a script

The launcher checks Python and Node.js, prepares the virtual environment,
installs backend/frontend dependencies, downloads the local vision models,
creates `.env` only if it is missing, and starts the API and frontend.
It preserves an existing `.env` and replaces only a missing or placeholder
`APP_SECRET_KEY` with a generated local key. MongoDB must be started separately
or configured in `.env`.

- macOS/Linux: `bash scripts/run_local.sh`
- Windows Command Prompt: `scripts\run_local.bat`
- Windows PowerShell: `.\scripts\run_local.bat`
- To install dependencies/models without starting services, add `--setup-only`.

The Windows batch launcher uses Python 3.11 through the Windows `py` launcher.
Open `http://localhost:5173`. On macOS/Linux, press **Ctrl+C** to stop both
services. On Windows, press **Ctrl+C** in each of the API and frontend windows.

### Start from VS Code

1. Open this repository folder in VS Code.
2. Select **Terminal → Run Task…** (or open the Command Palette and run
   **Tasks: Run Task**).
3. Run **DriveGuard: Install dependencies** once and wait for it to finish.
4. Run **DriveGuard: Start API** and leave its terminal running.
5. Run **DriveGuard: Start frontend** and leave its terminal running.
6. Open `http://localhost:5173`.

The API task uses port `8001` because port `8000` may already be occupied by
another local project. Stop each task from its terminal with **Ctrl+C**.

### Start from a terminal

1. Copy `.env.example` to `.env`. Keep `.env` private and set a unique
   `APP_SECRET_KEY` before exposing the API beyond local development.
2. Start MongoDB, or set `DATABASE_URL` to a MongoDB instance you control.
3. Set a unique, high-entropy `APP_SECRET_KEY` before allowing users to save
   SMTP settings. After signing in, use **Settings → Personal email sender** to
   enter an SMTP server and sender. DriveGuard sends a test email to the
   account's email address and stores the complete SMTP configuration encrypted
   in MongoDB. For Gmail, use `smtp.gmail.com`, port `587`, TLS, the full Gmail
   address, and a Google app password (not the Google account password). Never
   commit `APP_SECRET_KEY` or SMTP credentials. The `SMTP_*` environment
   settings remain available as an optional app-wide fallback.
4. Install and start the API from the repository root:

   ```sh
   python3.11 -m venv .venv311
   .venv311/bin/python -m pip install -r backend/requirements.txt
   .venv311/bin/python scripts/download_vision_model.py
   .venv311/bin/python -m uvicorn backend.app.main:app --reload --host 127.0.0.1 --port 8001
   ```

   The API is at `http://localhost:8001`; its status endpoint is
   `http://localhost:8001/api/v1/health`. API documentation is available at
   `http://localhost:8001/docs`.
5. In another terminal, start the frontend:

   ```sh
   cd frontend
   npm install
   VITE_API_BASE_URL=http://127.0.0.1:8001 npm run dev -- --host 127.0.0.1 --port 5173
   ```

   Open `http://localhost:5173`. The frontend needs the API URL configured as
   above when the API runs on port `8001`.

The API starts even when MongoDB is unavailable so that liveness can still be
checked. Its health endpoint returns `503` with a `degraded` status until the
database responds to a ping; the frontend displays that state rather than
mistaking missing data for normal operation.

## Local camera monitoring

1. Start the API and frontend using the VS Code tasks above.
2. Open `http://localhost:5173`, sign in, and choose **Local vision** from the
   side navigation.
3. Choose **Allow camera and start monitoring** and grant camera permission.
4. Face the camera in a well-lit room. The facial-landmark grid, eye state,
   approximate head tilt, and sustained mouth-opening detection are computed
   locally in the browser. Mouth opening is only a possible-yawn signal and
   may also detect speech. The app only requests thresholds from the API;
   camera frames are not uploaded or saved.
5. After prolonged eye closure is detected, the grid turns red and a repeating
   alarm sounds. If closure continues for five more seconds, the alarm becomes
   louder and more frequent. It stops when the eyes reopen or the face is lost.
   Keep your eyes closed only while seated and parked if checking the warning.
6. **Stop camera** releases the browser camera.

The closure, head-tilt, and mouth-opening thresholds are configurable via the
`VISION_*` variables in `.env`; they are experimental and not clinically
validated. If signed in, detected alerts are stored in that account's history.
The live metrics also show average blink-like closure duration and PERCLOS
(closed-eye time over up to 60 seconds of face-detected samples). These
measurements are experimental and do not independently trigger an alarm.

For controlled validation while parked, enable **local observer evaluation**
before starting the camera, choose lighting and eyewear conditions, and
manually mark each observed drowsy interval. Unmarked time is treated as
non-drowsy. The
results compare prolonged-eye-closure and sustained-yawn alerts with those
labels, reporting missed events, false alerts per negative-labeled hour, and
mean detection delay, grouped by condition and threshold profile. The observer
labels, timestamps, conditions, thresholds, and alert events are stored only
in browser local storage; camera frames are never saved. Evaluation requires
complete observer labels and is not safety validation. Export the session
records as JSON to review or analyze them elsewhere.

To compare thresholds, change the relevant `VISION_*` values in `.env`, restart
the API, and repeat the same controlled conditions. Each session records the
thresholds it used so results from different settings can be compared.
In **Settings**, users can save up to 10 trusted-contact email addresses,
enable alert emails, and set the number of detected alerts required before
contacts receive a message. The count resets when a Local Vision monitoring
session restarts; only one email per contact is sent when the threshold is
reached. Alert messages are HTML with a plain-text alternative and go to
trusted contacts, never to the account owner's address. Email requires a
verified account and a personal or app-wide SMTP sender. Location sharing is
off by default; when enabled, the browser requests location permission only at
the alert threshold. Coordinates are included as a map link only in those
emails and are not saved to alert history.

The
combined drowsiness cue score weights visual cues at 60%, baseline-relative
ECG RMSSD change at 25%, and the vision drowsiness-model output at 15%.
Unavailable signal groups are omitted and the remaining weights are rescaled.
Its Low/Elevated/High bands are heuristic labels, not probabilities or a
validated drowsiness measure.

Local vision also has an optional **ECG RR-interval trend** section for the
Arduino Uno + AD8232 serial prototype. Connect the board from that section to
view approximate heart rate, mean RR interval, and RMSSD. It collects a
30-second personal baseline and compares it with a rolling 30-second window;
a decrease in RMSSD of at least 25% and 10 ms, persisting through a 10-second
confirmation, is labeled only as a possible drowsiness-like change. Baseline-
relative RMSSD change contributes to the combined cue score when the comparison
is ready; heart rate and mean RR are not scored. This beat detection is
experimental and unvalidated, may misidentify beats, and must not be used as a
standalone drowsiness, health, or driving-safety assessment. The ECG stream is
processed locally and is not saved or sent to the API.

For a simple and detailed walkthrough of both the camera cues and ECG RR
indicator, see [the drowsiness detection guide](docs/drowsiness-detection.md).

The local vision page also runs the MIT-licensed
[notgoodkeeper drowsiness CNN](https://huggingface.co/notgoodkeeper/cnn-based-drowsiness-detection)
in a browser worker. Its raw 0–1 score is not displayed separately; when
available, it contributes 15% to the combined cue score. The model and runtime
assets are downloaded during setup; camera frames remain in the browser and are
never sent to the model host. This research model was trained on 2,376 webcam
images with heuristic-generated labels and is not safety-validated. Its original
background-segmentation pipeline is approximated by a tracked-face crop and
mask, so its score is experimental, not a probability or diagnosis. When
available, the normalized drowsiness output contributes 15% to the combined
cue score. The model does not change visual alert rules, trigger or silence
alarms, or control vehicle functions. See the [dataset card](https://huggingface.co/datasets/notgoodkeeper/cnn-based-drowsiness-detection-data)
for its labeling and collection details.

### Optional self-attention image autoencoder

The local vision worker can also run a self-attention autoencoder. It learns to
reconstruct class-0 (“alert”) examples from the same public MIT dataset, then
compares live reconstruction error with the 95th-percentile validation error.
This measures visual unusualness only; it is not a tiredness classification,
probability, or driving-safety signal. The dataset contains only 2,376 webcam
images with heuristic-generated labels, so this is a research experiment.
On the held-out heuristic labels, the wider model flagged 24.0% of
nonzero-class images and 6.3% of class-0 images. These are dataset-specific
experimental results, not real-world tiredness or safety metrics.

Training is optional and downloads roughly 140 MiB of selected dataset images
to the ignored `data/face-autoencoder/` directory. From the repository root:

```sh
python3.11 -m venv .venv-training
.venv-training/bin/python -m pip install -r training-requirements.txt
.venv-training/bin/python scripts/download_face_autoencoder_dataset.py
.venv-training/bin/python scripts/train_face_attention_autoencoder.py --model-size large
```

The training command creates ignored ONNX weights and calibration settings in
`frontend/public/models/`. The app uses the wider model variant. The webcam
image and autoencoder inference remain local in the browser; this public
dataset is used only during optional training. The autoencoder's anomaly score
does not contribute to the combined cue score or affect alerts and alarms.

To train the compact baseline instead, run:

```sh
.venv-training/bin/python scripts/train_face_attention_autoencoder.py --model-size small
```

It writes separate compact-model files and does not change the app's selected
large model. Larger size does not imply better results; both variants remain
research experiments, not tiredness or driving-safety measures.

## Accounts and personal data

Creating an account requires consent. The dashboard shows recent activity and
charts for daily alerts and alert types, including eye closure, head tilt, and
possible yawning. Use **Health profile**, **Alert history**, and **Settings**
in the side navigation to manage optional health details, saved alerts, email
notifications, exports, and deletion. Profile and alert data remain stored
until the account owner deletes them; there is no automatic expiry. Email
verification and delivery can be configured per account in **Settings** after
the server operator sets a unique `APP_SECRET_KEY`.

## Local Arduino ECG graph

The **ECG graph** page can display raw AD8232 analog samples from an Arduino
Uno over Web Serial. It runs locally in the browser and does not save samples
or send them to the backend. The optional RR-interval trend in **Local vision**
uses this same serial stream to show experimental heart-rate and beat-interval
measurements, not a validated drowsiness result. Arduino IDE's Serial Plotter
can show the raw stream.

See [`firmware/arduino_uno_ad8232/README.md`](firmware/arduino_uno_ad8232/README.md)
for the sketch, pin mapping, setup steps, and safety limitations. The firmware
uses a nominal 250 samples/second and 115200 baud. The graph shows uncalibrated
0–1023 ADC counts only. The optional Local vision RR estimate is approximate
and experimental; neither page diagnoses a condition. This is an educational
non-isolated prototype, not a medical device. Start with a signal simulator
and do not attach electrodes while the Arduino is connected to mains-powered
equipment.

## Checks

From the repository root:

```sh
.venv311/bin/python -m pytest backend/tests
```

In `frontend/`:

```sh
cd frontend
npm run build
```

## Project map

- `backend/` — FastAPI service, MongoDB lifecycle, and tests.
- `frontend/` — React + TypeScript web application.
- `vision/` — local face landmark analysis; model weights are downloaded during setup.
- `docs/` — implementation status and integration notes.
- `firmware/arduino_uno_ad8232/` — local serial ECG signal plotter prototype;
  not hardware-validated or medically validated.
- `firmware/esp32_max30102/` — ESP32/MAX30102 pairing and telemetry firmware;
  implemented as a hardware-unvalidated prototype.

See [`docs/implementation-status.md`](docs/implementation-status.md) for what
is implemented and what remains.
