# ESP32 + MAX30102 heart-rate telemetry prototype

This firmware sends an experimental heart-rate estimate from an ESP32 and
MAX30102 to the DriveGuard API. It uses device credentials, not a browser
user token.

## Hardware assumptions

- ESP32 development board with 3.3 V logic
- MAX30102 breakout with I2C SDA/SCL and 3.3 V supply
- USB power or a safely isolated low-voltage supply

Before wiring, verify the exact board and breakout labels. The default pins
are configurable in `esp32_max30102.ino`:

| ESP32 | MAX30102 |
| --- | --- |
| 3V3 | VIN/VCC (only if the breakout is 3.3 V compatible) |
| GND | GND |
| GPIO21 | SDA |
| GPIO22 | SCL |

Do not use 5 V on a breakout that is not rated for 5 V. Verify interrupt and
power pins against the breakout's datasheet.

## Arduino IDE setup

1. Install **ESP32 by Espressif Systems** through Boards Manager.
2. Select the exact ESP32 board model and its USB port.
3. Install the **SparkFun MAX3010x Sensor Library** and
   **ArduinoJson** library.
4. Set `WIFI_SSID`, `WIFI_PASSWORD`, `API_BASE_URL`, `DEVICE_ID`, and
   `DEVICE_CREDENTIAL` in the sketch, or provide equivalent build macros.
5. Pair the device first from a signed-in DriveGuard account.
6. Upload the sketch and open Serial Monitor at 115200 baud.

Keep the device credential private. Never commit it or place it in the
frontend. If a credential is exposed, revoke the device in the application
and pair it again.

## API contract

`POST <API_BASE_URL>/api/v1/iot/telemetry/heart-rate`

Header:

```text
X-Device-Credential: <revocable-device-credential>
Content-Type: application/json
```

Payload:

```json
{
  "device_id": "<pairing device id>",
  "measured_at": "2026-12-22T12:34:56Z",
  "bpm": 72.0,
  "finger_contact": true,
  "signal_quality": 0.8,
  "firmware_version": "1.0.0"
}
```

The backend accepts only paired, active devices, checks the timestamp window,
and stores quality-labelled estimates. It does not interpret the estimate as
medical or driving-safety information.

## Safety limitations

This is an educational, non-medical prototype. MAX30102 contact and BPM
estimates are sensitive to motion, skin, pressure, lighting, and sensor
placement. The firmware can send readings only from the seated and stationary
validation setup. Do not use it to assess health or whether it is safe to
drive. No medical diagnosis or regulatory compliance is provided.
