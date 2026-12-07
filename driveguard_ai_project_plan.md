# DriveGuard AI --- Project Implementation Plan

**Document type:** Product and engineering implementation specification\
**Version:** 1.0\
**Target stack:** React + FastAPI + ESP32/Arduino + MAX30102 + Computer
Vision\
**Primary goal:** Build a prototype driver-safety platform that detects
signs of drowsiness, monitors pulse readings from a finger sensor,
maintains an individual health profile, and sends configurable email
alerts.

------------------------------------------------------------------------

## 1. Project vision

Build a web-connected driver monitoring system with two monitoring
channels:

1.  **Camera-based driver monitoring**
    -   Detect prolonged eye closure and repeated blinking patterns.
    -   Detect head nodding, unusual head tilt, and sustained head
        movement.
    -   Identify possible drowsiness events and issue local warnings.
2.  **Finger-based pulse monitoring**
    -   Read pulse/heart-rate data from a MAX30102 sensor connected to
        an ESP32 or Arduino-compatible controller.
    -   Send timestamped readings to the backend.
    -   Identify readings outside the user's configured review
        thresholds and raise an event for review.

A React application lets users register, maintain their health and alert
profiles, pair a device, view live/recent readings, review incidents,
and configure email recipients.

**Important safety boundary:** This is a prototype/decision-support
system, not a medical device or certified automotive safety system. It
must never be presented as diagnosing a medical condition or
guaranteeing that a driver is safe to drive. A finger sensor generally
requires the user to keep a finger still on the sensor; do not position
it where it encourages the driver to take a hand off the wheel or look
away from the road. Test sensor placement only in a parked vehicle.
Consider a validated wearable for real-world driving. Do not let this
system control steering, braking, or other vehicle functions.

------------------------------------------------------------------------

## 2. Scope and key features

### 2.1 Authentication and user management

-   User registration, login, logout, and password reset.
-   Secure password hashing and authenticated API access.
-   Each user can manage their own profile, devices, readings,
    incidents, and alert settings.
-   Enforce ownership checks on every user-specific API.
-   Optional administrator role for device/user support; do not expose
    health details to admins by default.

### 2.2 Health profile

Collect only information needed to contextualize readings and configure
the prototype. Profile fields should be optional unless essential for
account operation.

Suggested fields:

  -----------------------------------------------------------------------
  Field                   Type                    Purpose
  ----------------------- ----------------------- -----------------------
  Full name               String                  Display name

  Date of birth or age    Date / enum             Optional context
  range                                           

  Height                  Number, optional        Profile context

  Weight                  Number, optional        Profile context

  Known conditions        User-entered text/tags, User-provided context
                          optional                only

  Medications             User-entered text,      Optional context; do
                          optional                not infer effects

  Resting heart-rate      Number, optional        User-entered reference,
  reference                                       not a diagnosis

  Personal notes          Text, optional          Additional user context

  Emergency contact name  String, optional        Optional contact
                                                  information

  Emergency contact email Email, optional         Optional alert
                                                  recipient
  -----------------------------------------------------------------------

Requirements: - Explain why each sensitive field is requested. - Allow
users to skip optional fields, edit them, and delete their profile. -
Obtain explicit consent before collecting or processing health-related
information. - Do not infer a diagnosis or automatically create a
medical baseline from a small number of readings. - Clearly label
user-entered values separately from measured sensor values. - Store
timestamps and units with all measurements.

### 2.3 Camera-based drowsiness detection

Use a camera connected to the computer/edge device running the vision
module. The first implementation should use a local Python vision
process; the browser should not be responsible for safety-critical
detection.

**Detection capabilities** - Face detection and face tracking. - Eye
landmarks and eye-open/closed estimation. - Prolonged eye closure. -
Blink frequency and duration trends. - Head pose estimation: yaw, pitch,
and roll. - Repeated head nodding and sustained unusual head angle. -
Face-not-visible or camera-obstructed state. - Confidence score and
quality status for each detection.

**Suggested implementation** - Python + OpenCV. - MediaPipe Face
Landmarker or another maintained facial-landmark model. - Calculate
eye-closure metrics from landmarks (for example, Eye Aspect Ratio) and
head pose from facial landmarks. - Use configurable, experimentally
validated time windows and thresholds. - Apply temporal smoothing and a
cooldown to avoid repeated alerts for one continuous event.

**Initial event categories** - `EYES_CLOSED_WARNING` -
`PROLONGED_EYE_CLOSURE` - `FREQUENT_BLINKING` - `HEAD_NODDING` -
`SUSTAINED_HEAD_TILT` - `FACE_NOT_DETECTED` - `CAMERA_BLOCKED`

Do not rely on one frame or one landmark measurement. Require sustained
evidence over a time window, track confidence, and handle sunglasses,
poor lighting, camera angle, face occlusion, and different users.
Thresholds must be configurable for testing and must not be represented
as clinically validated.

### 2.4 Local warning system

Warnings should happen locally with minimal latency, even if internet
connectivity is unavailable.

-   Audio warning for possible drowsiness.
-   Optional visual warning on the local monitoring display.
-   Different warning levels, such as advisory and high-priority
    warning.
-   Cooldown and event-state handling to prevent alert spam.
-   Local warning must not depend on the FastAPI server or email
    delivery.

The prototype must advise the driver to stop in a safe location when
drowsiness is suspected. It must not instruct the driver to continue
driving.

### 2.5 MAX30102 heart-rate monitoring

**Hardware** - MAX30102 pulse oximetry/heart-rate sensor module. - ESP32
development board recommended for built-in Wi-Fi and easier network
communication. - Arduino Uno can be used for sensor experiments, but it
needs a suitable network module or a serial-connected gateway to
communicate with the backend. - I2C wiring, stable power, and correct
logic-level compatibility must be verified for the selected board and
breakout module.

**Firmware responsibilities** - Initialize the sensor and validate that
it is responding. - Detect finger presence/contact. - Read raw sensor
values and calculate heart-rate estimates using a suitable
signal-processing library/algorithm. - Reject poor-quality/no-contact
readings. - Include device ID, timestamp, reading, and signal-quality
metadata in each upload. - Buffer a limited number of readings when the
network is unavailable and retry safely. - Send data over HTTPS where
supported; authenticate each device with a revocable device
credential. - Do not upload raw optical samples by default unless
required for debugging and explicitly enabled.

**Measurement limitations** - MAX30102 readings are sensitive to motion,
pressure, ambient light, fit, circulation, and sensor quality. -
Heart-rate estimates from a finger sensor are not automatically
clinically accurate. - Do not treat heart rate as a reliable standalone
indicator of drowsiness or a medical emergency. - SpO2 should be
considered out of scope for the first release unless separately
validated. - Do not create medical alerts based on unvalidated
thresholds.

### 2.6 Health and alert rules

The backend should evaluate incoming readings and detection events
against user-configured settings.

-   Support per-user configurable heart-rate review thresholds, with
    safe defaults clearly marked as prototype defaults.
-   Support camera event severity and cooldown configuration.
-   Distinguish `warning`, `critical_review`, `sensor_quality_issue`,
    and `informational` events.
-   Never label an event as a diagnosis.
-   Do not combine camera and heart-rate signals into a medical risk
    score in the MVP.
-   Record which rule and threshold caused each event.
-   Provide an explanation, measured value, confidence/quality, and
    timestamp for every event.

### 2.7 Email notifications

When an eligible event occurs, send an email to the user's configured
alert recipient(s).

-   User can add, verify, edit, and remove alert email addresses.
-   Support a primary recipient and optional secondary recipient.
-   Send a verification email before activating a new address.
-   Use an email provider API (for example, Resend) rather than relying
    on SMTP from a restricted hosting environment.
-   Keep provider API keys in backend environment variables, never in
    React or firmware.
-   Queue email sending in a background task/worker; never block sensor
    ingestion on email delivery.
-   Apply deduplication and cooldown rules.
-   Log delivery status, provider message ID, retry count, and failure
    reason.
-   Do not include unnecessary health-profile details in email.

Suggested email content: - Event type and severity. - Event timestamp
and device name. - Brief factual description (for example, "Prolonged
eye closure detected"). - Link to sign in and review the event. - Clear
disclaimer that this is an automated prototype alert and is not a
medical diagnosis.

### 2.8 Dashboard and history

-   Current device connection status.
-   Camera monitoring status.
-   Latest heart-rate reading and signal-quality status.
-   Recent events and severity.
-   Daily/weekly trend charts.
-   Filter history by event type, device, and date.
-   Event detail view with timestamp, trigger rule, confidence/quality,
    and notification status.
-   Export user data in a common format (CSV/JSON).
-   Show "No recent data" rather than treating missing data as normal.

------------------------------------------------------------------------

## 3. Recommended architecture

``` text
                         +-----------------------+
                         |       React UI        |
                         | Dashboard / Profile   |
                         | Devices / Events      |
                         +-----------+-----------+
                                     |
                                  HTTPS
                                     |
                         +-----------v-----------+
                         |      FastAPI API      |
                         | Auth / Profiles       |
                         | Device / Telemetry    |
                         | Events / Alert Rules  |
                         +---+---------+---------+
                             |         |
                      Database       Background
                             |       Email Worker
                             |           |
                         +---v---+   +---v----------+
                         | MongoDB|   | Email API    |
                         +-------+   +--------------+
                             ^
                             |
                 +-----------+----------------+
                 |                            |
        +--------+---------+        +---------+---------+
        | ESP32 + MAX30102 |        | Python Vision App |
        | Pulse readings   |        | Camera / OpenCV   |
        +------------------+        | Face landmarks    |
                                    | Head pose / eyes  |
                                    +---------+---------+
                                              |
                                     Local audio warning
```

### Architecture decisions

-   **Frontend:** React, TypeScript, Vite, React Router.
-   **Backend:** Python, FastAPI, Pydantic.
-   **Database:** MongoDB with PyMongo or Motor-compatible approach
    selected for the chosen FastAPI/Python version. Use one supported
    MongoDB driver consistently.
-   **Vision:** Separate Python process/service using OpenCV and
    MediaPipe (or a tested alternative).
-   **Firmware:** ESP32 Arduino framework or ESP-IDF; start with Arduino
    framework for a simpler prototype.
-   **Charts:** Recharts or another maintained React chart library.
-   **Email:** Resend or another transactional email provider.
-   **Deployment:** React static hosting, FastAPI hosting, managed
    MongoDB, and a separately deployed worker if required.

Keep the camera pipeline and local audio warning operational if the
cloud API is offline. The vision process can queue event metadata for
later synchronization.

------------------------------------------------------------------------

## 4. Suggested repository structure

``` text
driveguard-ai/
├── frontend/
│   ├── src/
│   │   ├── app/
│   │   ├── components/
│   │   ├── pages/
│   │   │   ├── auth/
│   │   │   ├── dashboard/
│   │   │   ├── profile/
│   │   │   ├── devices/
│   │   │   ├── monitoring/
│   │   │   ├── events/
│   │   │   └── settings/
│   │   ├── features/
│   │   ├── services/
│   │   ├── hooks/
│   │   ├── types/
│   │   └── utils/
│   └── package.json
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── core/
│   │   ├── db/
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── api/v1/
│   │   ├── services/
│   │   ├── workers/
│   │   └── tests/
│   └── requirements.txt
├── vision/
│   ├── camera/
│   ├── detection/
│   ├── alerting/
│   ├── api_client/
│   ├── config/
│   └── tests/
├── firmware/
│   └── esp32_max30102/
│       ├── src/
│       ├── include/
│       └── README.md
├── docs/
│   ├── architecture.md
│   ├── api-specification.md
│   ├── hardware-setup.md
│   └── testing-plan.md
├── .env.example
└── README.md
```

The coding agent may adjust this structure if it has a clear reason, but
it should keep the frontend, API, vision process, and firmware
separated.

------------------------------------------------------------------------

## 5. Main UI pages

### 5.1 Authentication

-   Register.
-   Login.
-   Forgot/reset password.
-   Consent and privacy information.

### 5.2 Onboarding and health profile

-   Personal details.
-   Optional health context.
-   User-entered reference values.
-   Alert email setup and verification.
-   Consent settings.
-   Skip optional fields and complete later.

### 5.3 Main dashboard

-   Overall monitoring status.
-   Camera status.
-   ESP32/device status.
-   Latest heart-rate reading and signal quality.
-   Recent warnings.
-   Recent alert delivery status.
-   Quick links to profile and devices.

### 5.4 Live monitoring

-   Camera preview with face/landmark overlays for development mode.
-   Eye state and head-pose status.
-   Detection confidence.
-   Local warning status.
-   Sensor connection and latest reading.
-   Clear indicator when monitoring is paused or unavailable.

Camera video should be processed locally by default. Do not store or
upload video frames unless the user explicitly enables a separately
explained feature.

### 5.5 Devices

-   Pair/register ESP32 device.
-   Device name and unique identifier.
-   Connection/last-seen status.
-   Device credential rotation/revocation.
-   Firmware version and last upload time.

### 5.6 Events and reports

-   Event list with filters.
-   Event details.
-   Timeline and trends.
-   Email notification status.
-   CSV export.

### 5.7 Settings

-   Alert recipients.
-   Email verification.
-   Heart-rate review thresholds.
-   Camera detection settings.
-   Notification cooldown.
-   Privacy and data-retention controls.

------------------------------------------------------------------------

## 6. Initial database design

Use MongoDB collections with indexes on `user_id`, timestamps, and
device IDs as appropriate.

### `users`

``` json
{
  "_id": "ObjectId",
  "email": "user@example.com",
  "password_hash": "...",
  "full_name": "Example User",
  "role": "user",
  "is_active": true,
  "created_at": "ISODate",
  "updated_at": "ISODate"
}
```

### `health_profiles`

``` json
{
  "_id": "ObjectId",
  "user_id": "ObjectId",
  "date_of_birth": null,
  "height_cm": null,
  "weight_kg": null,
  "known_conditions": [],
  "medications": [],
  "resting_heart_rate_reference": null,
  "personal_notes": null,
  "updated_at": "ISODate"
}
```

### `devices`

``` json
{
  "_id": "ObjectId",
  "user_id": "ObjectId",
  "device_name": "Driver Sensor 01",
  "device_type": "esp32_max30102",
  "device_id": "DG-DEVICE-001",
  "firmware_version": "0.1.0",
  "is_active": true,
  "last_seen_at": null,
  "created_at": "ISODate"
}
```

Never store a raw device secret in a readable field. Store a securely
hashed credential or use a suitable token-management design.

### `heart_rate_readings`

``` json
{
  "_id": "ObjectId",
  "user_id": "ObjectId",
  "device_id": "ObjectId",
  "bpm": 75,
  "signal_quality": "good",
  "finger_detected": true,
  "measured_at": "ISODate",
  "received_at": "ISODate"
}
```

### `detection_events`

``` json
{
  "_id": "ObjectId",
  "user_id": "ObjectId",
  "source": "camera",
  "event_type": "PROLONGED_EYE_CLOSURE",
  "severity": "warning",
  "confidence": 0.91,
  "duration_ms": 2200,
  "details": {},
  "occurred_at": "ISODate",
  "received_at": "ISODate"
}
```

### `alert_settings`

``` json
{
  "_id": "ObjectId",
  "user_id": "ObjectId",
  "recipients": [
    {
      "email": "alert@example.com",
      "verified": false,
      "is_primary": true
    }
  ],
  "email_enabled": true,
  "cooldown_seconds": 300,
  "updated_at": "ISODate"
}
```

### `notification_logs`

``` json
{
  "_id": "ObjectId",
  "user_id": "ObjectId",
  "event_id": "ObjectId",
  "channel": "email",
  "recipient": "alert@example.com",
  "status": "queued",
  "provider_message_id": null,
  "attempts": 0,
  "last_error": null,
  "created_at": "ISODate",
  "sent_at": null
}
```

Use UTC timestamps in storage and convert to the user's local timezone
in the UI. Validate all values and enforce ownership at the service/API
layer.

------------------------------------------------------------------------

## 7. API endpoint plan

Prefix: `/api/v1`

  ------------------------------------------------------------------------------------------
  Method                  Endpoint                                   Purpose
  ----------------------- ------------------------------------------ -----------------------
  POST                    `/auth/register`                           Register user

  POST                    `/auth/login`                              Login

  POST                    `/auth/forgot-password`                    Start password reset

  POST                    `/auth/reset-password`                     Complete password reset

  GET                     `/users/me`                                Get current user

  PATCH                   `/users/me`                                Update account details

  GET                     `/health-profile`                          Get health profile

  PUT                     `/health-profile`                          Create/update profile

  DELETE                  `/health-profile`                          Delete profile

  POST                    `/devices`                                 Register device

  GET                     `/devices`                                 List user's devices

  GET                     `/devices/{device_id}`                     Device details

  POST                    `/devices/{device_id}/rotate-credential`   Rotate device
                                                                     credential

  DELETE                  `/devices/{device_id}`                     Revoke device

  POST                    `/telemetry/heart-rate`                    Receive sensor reading

  POST                    `/events`                                  Receive camera/device
                                                                     event

  GET                     `/events`                                  List events

  GET                     `/events/{event_id}`                       Event detail

  GET                     `/dashboard/summary`                       Dashboard summary

  GET                     `/alerts/settings`                         Get alert settings

  PUT                     `/alerts/settings`                         Update alert settings

  POST                    `/alerts/verify-email`                     Send recipient
                                                                     verification

  POST                    `/alerts/confirm-email`                    Confirm recipient

  GET                     `/notifications`                           Notification history

  GET                     `/reports/export`                          Export user data
  ------------------------------------------------------------------------------------------

Device ingestion endpoints must use device authentication, not a user's
browser access token. Apply request validation, payload limits, rate
limiting, replay protection where practical, and timestamp sanity
checks.

------------------------------------------------------------------------

## 8. Detection and event processing logic

### Camera pipeline

1.  Read camera frame locally.
2.  Detect and track the face.
3.  Extract eye and facial landmarks.
4.  Estimate eye state and head pose.
5.  Smooth measurements over time.
6.  Evaluate configurable temporal rules.
7.  If a rule is met, create one event with evidence metadata.
8.  Trigger local audio/visual warning immediately.
9.  Send event metadata to FastAPI when online.
10. Apply cooldown/deduplication before email notification.

### Sensor pipeline

1.  ESP32 reads MAX30102.
2.  Check finger presence and signal quality.
3.  Calculate an estimated BPM only when signal quality is acceptable.
4.  Send the reading to FastAPI.
5.  Backend validates device identity and payload.
6.  Store reading.
7.  Evaluate user-configured review thresholds.
8.  Create a review event if a rule is met.
9.  Queue an email if enabled and eligible.

### Event severity model

Use simple, explainable event levels: - `info`: device state or
informational event. - `warning`: possible drowsiness or a reading
requiring attention. - `critical_review`: a configured rule was crossed
and should be reviewed promptly. - `sensor_quality_issue`: measurement
is unreliable or unavailable.

Do not describe `critical_review` as a medical emergency. Heart-rate
thresholds must be configurable and must be accompanied by a statement
that they are not clinical guidance.

------------------------------------------------------------------------

## 9. Development phases

Implement the project in the following order. Keep each phase
independently testable and update documentation as implementation
progresses.

### Phase 1 --- Foundation and application setup

-   Create repository structure.
-   Set up React + TypeScript frontend.
-   Set up FastAPI backend.
-   Configure MongoDB connection and environment management.
-   Add health-check endpoint and frontend/backend connectivity.
-   Add linting, formatting, and basic tests.
-   Create `.env.example` without real secrets.

**Deliverable:** Running frontend and backend with database
connectivity.

### Phase 2 --- Authentication and user profile

-   Implement registration/login/password hashing.
-   Add authentication and authorization dependencies.
-   Build onboarding and profile UI.
-   Add optional health profile fields and consent flow.
-   Implement profile read/update/delete.
-   Add tests for user isolation and validation.

**Deliverable:** Users can securely create accounts and maintain their
own profile.

### Phase 3 --- Dashboard, devices, and event foundation

-   Build dashboard layout and navigation.
-   Implement device registration and revocation.
-   Create event and notification data models.
-   Implement event history and event detail UI.
-   Add device last-seen status.

**Deliverable:** Functional dashboard with device and event management.

### Phase 4 --- MAX30102 and ESP32 integration

-   Document wiring and supported board.
-   Implement sensor initialization and finger detection.
-   Add BPM estimation and signal-quality checks.
-   Implement device authentication and telemetry upload.
-   Add offline buffering/retry.
-   Show readings and device status in the dashboard.
-   Test with known limitations documented.

**Deliverable:** ESP32 can send validated pulse readings to FastAPI and
the UI can display them.

### Phase 5 --- Camera drowsiness detection

-   Build standalone Python vision application.
-   Implement face/landmark detection.
-   Implement eye-closure and blink metrics.
-   Implement head-pose estimation and head-nodding rules.
-   Add local warning sound and cooldown.
-   Add event metadata upload and reconnect handling.
-   Provide a calibration/test mode and detection confidence.

**Deliverable:** Local camera process detects test scenarios and warns
locally; event metadata synchronizes with backend.

### Phase 6 --- Rules and email notifications

-   Implement configurable alert settings.
-   Implement event-rule evaluation and deduplication.
-   Integrate transactional email API.
-   Add recipient verification.
-   Add background sending, retries, and delivery logs.
-   Test provider failure and duplicate-event behavior.

**Deliverable:** Eligible events produce correctly routed, auditable
email notifications.

### Phase 7 --- Analytics, privacy, and hardening

-   Add trends and CSV export.
-   Add retention and account deletion workflows.
-   Add audit logging for security-relevant changes.
-   Add API rate limits, device credential rotation, and secret
    management.
-   Review consent, privacy copy, and data minimization.
-   Test poor lighting, camera obstruction, sensor movement, network
    loss, and invalid readings.

**Deliverable:** Integrated prototype with documented limitations and
operational guidance.

### Phase 8 --- End-to-end validation and deployment

-   Run end-to-end tests across React, FastAPI, MongoDB, vision process,
    ESP32, and email provider.
-   Deploy frontend and backend.
-   Configure production environment variables and HTTPS.
-   Configure database backups and monitoring.
-   Prepare hardware setup and user guide.
-   Conduct supervised, parked-vehicle testing before any controlled
    driving evaluation.

**Deliverable:** Deployable prototype, setup documentation, test report,
and known-issues list.

------------------------------------------------------------------------

## 10. Non-functional requirements

### Security

-   Hash passwords with Argon2id or bcrypt using a maintained library.
-   Use short-lived access tokens and a secure refresh-token strategy.
-   Enforce per-user data access at every endpoint.
-   Use HTTPS in deployed environments.
-   Keep API keys and device secrets out of source control.
-   Hash or securely manage device credentials; support revocation.
-   Validate and rate-limit all ingestion endpoints.
-   Avoid logging passwords, tokens, raw health details, or unnecessary
    personal data.

### Privacy

-   Obtain clear consent for health-related data collection.
-   Process camera frames locally by default.
-   Do not save video or images by default.
-   Collect the minimum data needed.
-   Provide data export and deletion.
-   Set a documented retention policy.
-   Restrict health data access to the account owner unless the user
    explicitly authorizes sharing.

### Reliability

-   Local camera warnings must work without cloud access.
-   Sensor readings should be buffered during brief connectivity loss.
-   Failed email requests must not lose detection events.
-   Handle disconnected sensors, missing camera, poor signal, and stale
    telemetry explicitly.
-   Display last successful update time.

### Performance

-   Keep local detection responsive on the target hardware.
-   Avoid blocking API requests on email sending.
-   Use pagination for event and reading history.
-   Use suitable indexes for user/time/device queries.
-   Define and measure latency targets during testing rather than
    claiming unmeasured real-time performance.

------------------------------------------------------------------------

## 11. Testing and acceptance criteria

### Authentication and profile

-   A user can register, log in, and update their profile.
-   One user cannot read or modify another user's profile or events.
-   Optional health fields can be left blank.
-   Consent state is recorded and can be changed.

### Camera

-   Eye closure is detected only after the configured sustained
    interval.
-   Head nodding/head tilt rules can be exercised using recorded test
    clips or controlled test scenarios.
-   Poor lighting and face-not-visible conditions are reported as
    unavailable/low confidence, not as normal.
-   Local warning works when the API is offline.
-   A continuous event does not generate an email on every frame.

### Sensor

-   ESP32 detects sensor availability and finger contact.
-   No-contact and poor-quality readings are not treated as valid BPM.
-   Valid test readings are uploaded with timestamps and device
    identity.
-   Invalid credentials and malformed payloads are rejected.
-   Temporary network loss does not crash firmware.

### Alerts

-   Only verified configured recipients receive notifications.
-   Disabled email alerts do not send messages.
-   Duplicate events respect cooldown rules.
-   Provider errors are logged and retried safely.
-   Email contains factual event information and no unsupported
    diagnosis.

### UI and integration

-   Dashboard shows stale/offline state when telemetry stops.
-   Event filters and event detail pages work.
-   Device revocation prevents further uploads.
-   Export returns only the authenticated user's data.
-   End-to-end flow is tested from detection/reading through event
    creation and email delivery.

------------------------------------------------------------------------

## 12. Configuration and environment variables

Create `.env.example` with placeholders only:

``` dotenv
APP_ENV=development
APP_SECRET_KEY=replace_me
DATABASE_URL=mongodb://localhost:27017
DATABASE_NAME=driveguard

ACCESS_TOKEN_EXPIRE_MINUTES=30
REFRESH_TOKEN_EXPIRE_DAYS=7

CORS_ORIGINS=http://localhost:5173

RESEND_API_KEY=re_xxxxxxxxx
RESEND_FROM_EMAIL=alerts@example.com
RESEND_FROM_NAME=DriveGuard AI

VISION_EVENT_API_URL=http://localhost:8000/api/v1/events
DEVICE_INGESTION_API_URL=http://localhost:8000/api/v1/telemetry/heart-rate

DEFAULT_ALERT_COOLDOWN_SECONDS=300
```

The actual email sender domain must be verified with the selected email
provider. Use separate development and production credentials. Do not
commit `.env`.

------------------------------------------------------------------------

## 13. MVP priorities

### Must have

-   Registration and login.
-   User profile and consent.
-   Alert email setup and verification.
-   ESP32 + MAX30102 pulse reading ingestion.
-   Camera eye-closure and head-movement detection.
-   Local audio warning.
-   Event history.
-   Email alerts.
-   Device online/offline status.

### Should have

-   Dashboard trend charts.
-   Configurable thresholds and cooldowns.
-   Offline buffering.
-   CSV export.
-   Device credential rotation.
-   Profile deletion and data retention controls.

### Later enhancements

-   Multiple vehicle/device profiles.
-   Additional validated wearable integrations.
-   More robust driver-specific calibration.
-   Optional mobile application.
-   Advanced analytics after sufficient validation data is available.

------------------------------------------------------------------------

## 14. Instructions for the coding agent

Treat this document as the source of truth for the initial
implementation.

1.  **Inspect the repository first.** If an existing codebase is
    supplied, understand its structure and preserve working conventions
    before changing files.
2.  **Do not generate the entire system in one unreviewable code dump.**
    Implement the phases in order, keeping each phase runnable and
    testable.
3.  **Start with Phase 1.** Before moving to the next phase, report
    files created/changed, commands to run, environment variables
    required, tests executed, and known issues.
4.  **Use TypeScript in React** and typed Pydantic request/response
    schemas in FastAPI.
5.  **Separate concerns.** Keep camera detection, firmware, API routes,
    business logic, database access, and email delivery in separate
    modules.
6.  **Do not fake hardware integration.** If hardware is unavailable,
    create a clearly labelled simulator/mock mode and keep it separate
    from real sensor readings.
7.  **Do not fake detection.** Add test fixtures and simulation
    controls, but clearly label simulated events in the UI and database.
8.  **Do not invent medical thresholds or diagnoses.** Make prototype
    thresholds configurable, explain their limitations, and avoid
    clinical claims.
9.  **Keep secrets secure.** Use environment variables and never expose
    email API keys or device credentials in frontend code.
10. **Write tests** for authentication, authorization, validation,
    device ingestion, event processing, deduplication, and notification
    retries.
11. **Document hardware wiring** for the exact ESP32 board and MAX30102
    breakout selected. Confirm voltage and pin compatibility rather than
    assuming all modules are identical.
12. **Maintain a `docs/implementation-status.md`** with completed work,
    pending work, test results, and decisions.
13. **Ask before introducing paid services, storing camera footage, or
    adding new sensitive profile fields.**
14. At the end of each phase, provide a concise completion report and
    exact local run instructions.

### First task

Begin with **Phase 1 --- Foundation and application setup**. Inspect the
existing project (if any), propose the final folder structure, create
the frontend and backend foundations, configure MongoDB through
environment variables, add a health-check endpoint, and verify that the
React application can communicate with FastAPI. Do not begin hardware or
camera implementation until this foundation is working.
