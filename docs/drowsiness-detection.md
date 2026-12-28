# How DriveGuard shows possible drowsiness signals

## In simple terms

DriveGuard combines up to three local signal groups on the **Local vision**
page:

1. **Visual cues (60%):** eye closure and PERCLOS, sustained head tilt, and
   possible yawns.
2. **ECG (25%):** if connected, the browser compares recent RR-interval
   variability (RMSSD) with a session baseline.
3. **Vision model (15%):** a local model score, when available.

The app combines available groups into a **0–100 drowsiness cue score**.
Unavailable groups are left out and the remaining weights are rescaled. The
score and Low/Elevated/High bands are heuristic indicators, not probabilities
or a validated drowsiness judgment. The separate “Possible tiredness signals”
state and camera alarm still use visual rules only.

## Simple end-to-end flow

1. Open **Local vision**. The camera stays off until you choose **Allow camera
   and start monitoring**.
2. Optionally connect the ECG board using **Connect Arduino**. Use a
   Web-Serial-compatible browser on localhost or HTTPS, and close Arduino IDE's
   Serial Plotter first.
3. The combined score uses whichever signal groups are ready. The ECG panel first
   gathers a 30-second baseline, then a 30-second comparison window. It needs
   enough valid RR intervals and confirms a qualifying change for 10 seconds
   before showing its possible-change status.
4. Stop the camera and disconnect the board when finished. Camera frames and
   ECG samples are processed locally and are not uploaded or saved. If signed
   in, camera alert events can be sent to the API for account history; images
   are not included.

## Detailed flow

### Camera cues

1. **Capture and face landmarks**
   - The camera is requested only after the user starts monitoring. Audio
     capture is disabled.
   - MediaPipe Face Landmarker runs in the browser in video mode and tracks one
     face. The browser uses its landmarks to estimate eye shape, head angle,
     and mouth opening.
   - Frames are not sent to the API or stored by the app.

2. **Per-frame visual measurements**
   - **Eye aspect ratio (EAR):** the ratio of vertical eye distances to eye
     width. With the default threshold, EAR below `0.20` is treated as closed.
   - **Head tilt:** an approximate angle between the two eye landmarks. The
     default alert threshold is an absolute tilt of `25` degrees.
   - **Mouth opening ratio:** vertical mouth opening divided by mouth width.
     The default open-mouth threshold is `0.45`.
   - The backend provides these thresholds when monitoring starts. They can
     be changed with the `VISION_*` environment settings.

3. **Visual alert rules**

   | Cue | Default rule | Result |
   | --- | --- | --- |
   | Prolonged eye closure | EAR stays below `0.20` for `2` seconds | Creates a possible-eye-closure alert and starts a repeating local sound. If closure continues for another `5` seconds, the sound gets louder and repeats faster. It stops when the eyes reopen or the face is lost. |
   | Sustained head tilt | Absolute estimated tilt stays at or above `25°` for `2` seconds | Creates a posture/head-tilt alert. |
   | Possible yawn | Mouth opening ratio stays at or above `0.45` for `1.2` seconds | Creates a possible-yawn alert. Speech can also trigger this cue. |

   Eye closures from `80` milliseconds through the configured maximum blink
   duration (default `0.5` seconds) contribute to the blink count. A rolling
   60-second PERCLOS value and other session metrics are also displayed; they
   do not independently trigger an alert.

4. **What the camera status means**
   - “Possible tiredness signals” appears after at least one visual alert in
     the current session. It does not mean the system has established that a
     person is drowsy.
   - The combined drowsiness cue score is a session heuristic, not a
     probability, diagnosis, or driver-readiness score. It uses 60% visual
     cues, 25% ECG RMSSD change, and 15% vision-model output when all are
     available; missing groups are omitted and weights rescaled.
   - The vision model and ECG do not change the visual alert rules or camera
     alarm. The separate image-autoencoder anomaly score is not included in
     the combined score.
   - When signed in, alert events can be saved to account history. The saved
     event is not a camera image.

### ECG RR-interval indicator

1. **Read the local serial stream**
   - The existing Arduino Uno + AD8232 sketch sends raw ADC values and a
     `LEADS_OFF` flag over Web Serial at `115200` baud. Its nominal sample rate
     is `250` samples per second.
   - The browser reads the samples locally. It does not send ECG samples or
     derived RR measurements to the API.

2. **Find approximate beats**
   - The browser subtracts a slowly adapting baseline from the raw signal,
     using an exponential moving baseline with an approximately `0.6`-second
     time constant.
   - It looks for local peaks in the absolute baseline-adjusted signal. The
     peak threshold is the larger of `8` ADC counts or four times the median
     absolute adjusted amplitude. Peaks must be separated by at least
     `300` milliseconds.
   - It calculates an RR interval from the sample-index distance between
     adjacent detected peaks, assuming the firmware's nominal `250 Hz` sample
     rate. Intervals outside `300`–`2000` milliseconds are discarded. Any
     interval containing a lead-off sample is also discarded.
   - This is a lightweight prototype peak finder, not a clinically validated
     ECG/QRS detector. A bad contact, movement, or noisy waveform can cause
     missed or false beats.

3. **Calculate the displayed measurements**
   - **Mean RR interval:** the average of accepted RR intervals in the latest
     30-second comparison window.
   - **Approximate heart rate:** `60,000 / mean RR interval in milliseconds`.
   - **RMSSD:** the square root of the mean squared difference between
     consecutive accepted RR intervals. It is one measure of variation in
     beat intervals.
   - The first 30 seconds provide the session's baseline RMSSD. The next
     rolling 30-second window is compared with that baseline. At least eight
     accepted intervals are needed in the comparison window.

4. **Apply the possible-change rule**
   - The comparison can qualify only when the baseline RMSSD is at least
     `5 ms`.
   - The current RMSSD must be both at least `25%` lower than baseline and at
     least `10 ms` lower.
   - That qualifying comparison must remain present during ten consecutive
     one-second checks before the UI says **Possible drowsiness-like RR
     change**.
   - This is only an experimental change-from-baseline flag. It is not a
     validated drowsiness classifier, and the chosen threshold has not been
     validated for real people or driving conditions.

5. **Contribute to the combined cue score**
   - Once the ECG comparison is ready, the score uses the size of an RMSSD
     decrease relative to baseline. A decrease of at least `25%` and `10 ms`
     maps to the top of the ECG group's 0–100 range; smaller decreases scale
     proportionally. ECG does not contribute while disconnected, warming up,
     checking a change, or reporting insufficient signal.
   - Heart rate and mean RR are displayed as measurements but are not scored:
     their values alone do not provide a reliable drowsiness direction.

### Combined score

- The **visual group** starts with the existing rule-based eye-closure, tilt,
  and yawn cues. Rolling PERCLOS can raise the eye-related contribution; `20%`
  maps to the top of that visual risk scale. This is a prototype mapping, not
  a validated threshold.
- When available, the normalized vision-model drowsiness output is mapped
  linearly to 0–100. It remains an uncalibrated model score.
- The app takes a weighted average of available groups: visual `60%`, ECG
  `25%`, and vision model `15%`. If groups are unavailable, it rescales the
  weights of the groups that are available. No available groups means no
  combined score.
- Bands are **Low** (`0–34`), **Elevated** (`35–64`), and **High** (`65–100`).
  They describe the prototype's cue score only; they are not probabilities.

## Important limitations

- Neither camera cues nor ECG RR variability can establish whether a person is
  drowsy, medically unwell, attentive, or safe to drive.
- The ECG baseline is short and session-specific. Electrode placement,
  movement, signal quality, individual physiology, and the nominal sample-rate
  assumption can all change the result.
- The combined cue score is a simple weighted fusion, not a validated
  sensor-fusion model. Camera alerts and the eye-closure alarm remain
  independent from that score.
- Do not use either feature to make driving or medical decisions, and do not
  attach electrodes while USB-connected hardware is connected to
  mains-powered equipment. Follow the AD8232 board and electrode safety
  instructions.

## Related implementation

- Camera capture, visual rules, alert behavior, and camera UI:
  [`VisionPanel.tsx`](../frontend/src/components/VisionPanel.tsx)
- ECG serial reader and indicator UI:
  [`EcgPanel.tsx`](../frontend/src/components/EcgPanel.tsx)
- RR peak and interval calculations:
  [`ecgAnalysis.ts`](../frontend/src/services/ecgAnalysis.ts)
- Default camera thresholds:
  [`config.py`](../backend/app/core/config.py)
- AD8232 hardware and safety notes:
  [`Arduino Uno + AD8232 guide`](../firmware/arduino_uno_ad8232/README.md)
