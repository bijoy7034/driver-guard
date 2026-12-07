# Implementation status

## Phase 1 — Foundation and application setup

**Status: Complete**

- Created the React + TypeScript + Vite frontend.
- Created the FastAPI backend and API health endpoint.
- Configured MongoDB through environment variables and a managed client
  lifecycle.
- Added CORS configuration and a frontend health check that distinguishes an
  unavailable API from a degraded database connection.
- Added a MongoDB-free test path for both healthy and degraded health responses.
- Added local setup, environment, and IoT-boundary documentation.

**Verification:** `python -m pytest backend/tests` (2 passed); `npm run build`
in `frontend/` passed; live API/frontend smoke check passed (health response,
MongoDB ping, CORS origin, and Vite page).

## Pending phases

- Authentication, user and health profiles, and consent.
- Devices, device credential management, telemetry and event storage.
- ESP32/MAX30102 firmware and real hardware validation.
- Local camera detection and audio warnings.
- Alert rules, verified recipients, and asynchronous email delivery.
- History, export, retention/deletion, and deployment.

## Decisions and limitations

- PyMongo's synchronous client is used consistently for the MongoDB foundation.
- The API starts when MongoDB is offline and reports `503`/`degraded` from its
  health endpoint rather than claiming the whole service is ready.
- No sensor board, breakout pinout, clinical threshold, camera model, or
  hardware capability is assumed.
- This is a prototype foundation, not a medical or automotive safety system.
