# DriveGuard AI

DriveGuard AI is a prototype driver-monitoring project. Its purpose is to
surface possible drowsiness indicators and sensor readings for review. It is
not a medical device or a certified automotive safety system, and it cannot
guarantee that a driver is safe to drive. Do not use it to control vehicle
functions.

The repository is starting with the independently runnable Phase 1 foundation
from the project plan. It currently provides a React/TypeScript status page,
a FastAPI health endpoint, and an environment-configured MongoDB connection.
It does not yet include authentication, real sensor ingestion, camera
detection, or email alerts. The IoT integration contract is documented in
[`docs/iot-integration.md`](docs/iot-integration.md); no hardware connection is
claimed.

## Requirements

- Python 3.11+
- Node.js 20+
- MongoDB 6+ (local or hosted)

## Run locally

1. Copy `.env.example` to `.env` and set `APP_SECRET_KEY` to a random local
   value. The secret is reserved for later authentication work and is not
   currently used by the Phase 1 service.
2. Start MongoDB, or set `DATABASE_URL` to a MongoDB instance you control.
3. Install and start the API from the repository root:

   ```sh
   python -m venv .venv
   . .venv/bin/activate
   pip install -r backend/requirements.txt
   uvicorn backend.app.main:app --reload
   ```

   The API is at `http://localhost:8000`; its status endpoint is
   `http://localhost:8000/api/v1/health`. API documentation is available at
   `http://localhost:8000/docs`.
4. In another terminal, start the frontend:

   ```sh
   cd frontend
   npm install
   npm run dev
   ```

   Open the Vite URL (normally `http://localhost:5173`). The frontend calls
   the API directly at `http://localhost:8000` by default. To use another API
   origin, create `frontend/.env.local` and set `VITE_API_BASE_URL`.

The API starts even when MongoDB is unavailable so that liveness can still be
checked. Its health endpoint returns `503` with a `degraded` status until the
database responds to a ping; the frontend displays that state rather than
mistaking missing data for normal operation.

## Checks

From the repository root:

```sh
pytest backend/tests
```

In `frontend/`:

```sh
npm run build
```

## Project map

- `backend/` — FastAPI service, MongoDB lifecycle, and tests.
- `frontend/` — React + TypeScript web application.
- `docs/` — implementation status and integration notes.
- `firmware/esp32_max30102/` — reserved hardware integration area; no
  firmware or sensor readings are implemented yet.

See [`docs/implementation-status.md`](docs/implementation-status.md) for what
is implemented and what remains.
