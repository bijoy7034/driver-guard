# Implementation status

## Application

- React + TypeScript frontend with a responsive side navigation and dedicated
  overview, local vision, health profile, alert history, and settings pages.
- Sign-in is required before the application dashboard or user features are
  available. Account creation is available from the sign-in page.
- The signed-in dashboard shows recent activity and seven-day/30-day charts
  for eye-closure, head-tilt, and possible-yawn alerts.
- FastAPI backend with MongoDB-backed accounts, profile storage, alert history,
  account export/deletion, and service health reporting.
- Signed-in users can configure a personal SMTP sender in Settings. The server
  tests the connection before storing all settings encrypted in MongoDB.
  Verification and opted-in alert emails go only to the account email address;
  app-wide environment SMTP settings remain an optional fallback.
- Light/dark appearance can be toggled and is retained in browser storage.
- The ECG graph page can read labelled raw AD8232 samples from an Arduino Uno
  over browser Web Serial. Samples are displayed locally only; no ECG data is
  persisted or sent to the API. Browser support and USB serial access are
  required.
- Local vision can optionally use the same AD8232 serial stream to display
  approximate heart-rate and RR-interval measurements, plus an experimental
  change-from-baseline indicator. Baseline-relative RMSSD change also
  contributes to the combined drowsiness cue score when the ECG comparison is
  ready. This is not a validated drowsiness detector. See
  [`drowsiness-detection.md`](drowsiness-detection.md) for the calculation and
  limitations.

## Local ECG graph prototype

- `firmware/arduino_uno_ad8232/` contains an Arduino Uno sketch for nominal
  250-sample/second AD8232 sampling and a setup guide for Arduino IDE Serial
  Plotter and the browser graph.
- The sketch streams uncalibrated ADC counts and a lead-off indicator. It does
  not filter the signal, calculate heart rate, or provide a diagnosis.
- The firmware and graph have not been tested with physical hardware. This
  educational prototype is not a medical device and is not electrically
  isolated.

## Local camera monitoring

- Face mesh, eye-closure, head-tilt, and sustained mouth-opening analysis run
  locally in the browser. Camera frames are not uploaded or saved.
- The camera page shows an experimental-feature notice only while the camera
  is active. The grid turns red after prolonged eye closure.
- Prolonged eye closure triggers a repeating local alarm. If closure continues
  for five seconds after the alert, the sound becomes louder and repeats more
  frequently; it stops when eyes reopen or the face is lost.
- Sustained mouth opening is recorded as a possible yawn. It can also detect
  speech, so it is only an approximate indicator.
- The monitor shows a live combined drowsiness cue score, weighted as 60%
  visual cues, 25% baseline-relative ECG RMSSD change, and 15% vision-model
  output. Missing groups are omitted and remaining weights rescaled. The
  Low/Elevated/High bands are heuristic labels, not probabilities. The monitor
  also shows blink count, eye closure duration,
  average blink-like closure duration, rolling 60-second
  PERCLOS, possible-yawn count, sustained head-tilt count, session alert
  count, and monitoring duration. Blink duration is configurable by
  `VISION_BLINK_MAX_DURATION_SECONDS`. Each detected possible yawn subtracts
  five points from the rule-based visual attention component before it is
  converted to a visual cue score. A "possible tiredness signals" state
  appears after any sustained eye-closure, head-tilt, or possible-yawn alert;
  "no sustained signs" does not mean the driver is alert. These are visual
  heuristics and must not be used as a driver-readiness score.
- A local observer-evaluation mode stores only event labels, timestamps,
  condition tags, threshold values, and detector alerts. It reports missed
  events, false alerts per negative-labeled hour, mean detection delay, and
  breakdowns by lighting/eyewear and threshold profile. Camera frames remain
  unsaved. Results depend on complete manual labels and are not safety
  validation.
- An MIT-licensed ONNX research model returns a raw 0–1 drowsiness score from
  local face crops. When available, the normalized score contributes 15% to
  the combined drowsiness cue score. Its raw score is not shown separately.
  Inference runs in a worker and does not change alert or alarm behavior. The
  model was trained on 2,376 webcam images with heuristic-generated labels and
  is not safety-validated; its original segmentation preprocessing is
  approximated, so the score is experimental, not a probability or diagnosis.
  Model details:
  [model card](https://huggingface.co/notgoodkeeper/cnn-based-drowsiness-detection)
  and [dataset card](https://huggingface.co/datasets/notgoodkeeper/cnn-based-drowsiness-detection-data).
- An optional self-attention image autoencoder can be trained on the same
  dataset's heuristic class-0 images. It reports whether live-image
  reconstruction error exceeds a threshold calibrated on validation images;
  unusual images are not necessarily tiredness. The dataset downloader,
  isolated training requirements, and training script are documented in
  `README.md`. Generated weights are local and ignored by Git. This score is
  experimental and is not included in the combined cue score or alert rules.
- Local alerts can be stored in account history and emailed when notifications
  are enabled and SMTP is configured.

## Verification and limitations

- Backend tests cover account security and data isolation, alert-event
  validation, API behavior, and camera configuration.
- Frontend production build/type-check is available with `npm run build`.
- Camera thresholds are experimental, not clinically validated, and need
  testing across real cameras, lighting, glasses, and individual differences.
- The current browser-webcam implementation is not production-ready for
  driving safety, is not a medical device, and cannot determine whether it is
  safe to drive. Production use would require a dedicated validation program
  under real vehicle camera placement, day/night and motion conditions,
  failure-mode testing, and deployment-specific safety review. It must not
  control vehicle functions.

## Planned work

- Arduino Uno/MAX30102 and optional ESP32/MAX30102 pairing, firmware,
  credential revocation, and telemetry ingestion are implemented as unvalidated
  prototypes. Physical hardware
  testing and medical/safety validation remain required.
- Production hosting, a unique secret key, operational email credentials, and
  deployment-specific security configuration must be supplied by the operator.
