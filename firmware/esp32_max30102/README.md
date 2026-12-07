# ESP32 + MAX30102 firmware area

This directory is reserved for the hardware integration phase. No firmware is
implemented and no physical sensor has been tested.

Before adding code, record the exact ESP32 board and MAX30102 breakout, verify
their I2C pinout and voltage compatibility, and implement device pairing and
revocable credentials on the backend. See [`../../docs/iot-integration.md`](../../docs/iot-integration.md)
for the planned ingestion boundary and safety limitations.
