#include <Arduino.h>
#include <Wire.h>
#include <MAX30105.h>
#include <heartRate.h>

constexpr uint32_t SERIAL_BAUD = 115200;
constexpr uint32_t IR_FINGER_THRESHOLD = 50000;
constexpr uint32_t TELEMETRY_INTERVAL_MS = 5000;
constexpr char FIRMWARE_VERSION[] = "1.0.0";

MAX30105 particleSensor;
const byte RATE_SIZE = 16;
byte rates[RATE_SIZE];
byte rateSpot = 0;
long lastBeat = 0;
int beatAverage = 0;
bool sensorReady = false;
unsigned long lastTelemetryAt = 0;

void setup() {
  Serial.begin(SERIAL_BAUD);
  Wire.begin();

  sensorReady = particleSensor.begin(Wire, I2C_SPEED_FAST);
  if (!sensorReady) {
    Serial.println(F("{\"type\":\"sensor_error\",\"message\":\"MAX30102 not found\"}"));
    return;
  }

  particleSensor.setup();
  particleSensor.setPulseAmplitudeRed(0x1F);
  particleSensor.setPulseAmplitudeIR(0x1F);
  Serial.println(F("{\"type\":\"sensor_ready\",\"firmware_version\":\"1.0.0\"}"));
}

void loop() {
  if (!sensorReady) {
    delay(1000);
    return;
  }

  long irValue = particleSensor.getIR();
  bool fingerContact = irValue > IR_FINGER_THRESHOLD;

  if (fingerContact && checkForBeat(irValue)) {
    long delta = millis() - lastBeat;
    lastBeat = millis();
    float bpmCandidate = 60000.0 / delta;

    if (bpmCandidate > 30 && bpmCandidate < 220) {
      rates[rateSpot++] = static_cast<byte>(bpmCandidate);
      rateSpot %= RATE_SIZE;

      beatAverage = 0;
      for (byte i = 0; i < RATE_SIZE; i++) {
        beatAverage += rates[i];
      }
      beatAverage /= RATE_SIZE;
    }
  }

  unsigned long now = millis();
  if (now - lastTelemetryAt >= TELEMETRY_INTERVAL_MS) {
    lastTelemetryAt = now;
    bool validBpm = beatAverage > 30 && beatAverage < 220;
    float quality = fingerContact ? (validBpm ? 0.8 : 0.4) : 0.0;

    Serial.print(F("{\"type\":\"heart-rate\",\"bpm\":"));
    Serial.print(validBpm ? beatAverage : 0);
    Serial.print(F(",\"finger_contact\":"));
    Serial.print(fingerContact ? "true" : "false");
    Serial.print(F(",\"signal_quality\":"));
    Serial.print(quality, 1);
    Serial.print(F(",\"firmware_version\":\""));
    Serial.print(FIRMWARE_VERSION);
    Serial.println(F("\"}"));
  }

  delay(20);
}
