#include <Arduino.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <MAX30105.h>
#include <heartRate.h>
#include <WiFi.h>
#include <Wire.h>

#ifndef WIFI_SSID
#define WIFI_SSID ""
#endif
#ifndef WIFI_PASSWORD
#define WIFI_PASSWORD ""
#endif
#ifndef API_BASE_URL
#define API_BASE_URL "http://192.168.1.10:8001"
#endif
#ifndef DEVICE_ID
#define DEVICE_ID ""
#endif
#ifndef DEVICE_CREDENTIAL
#define DEVICE_CREDENTIAL ""
#endif

constexpr uint8_t SDA_PIN = 21;
constexpr uint8_t SCL_PIN = 22;
constexpr uint32_t IR_FINGER_THRESHOLD = 50000;
constexpr uint32_t SERIAL_BAUD = 115200;
constexpr uint32_t TELEMETRY_INTERVAL_MS = 5000;
constexpr char FIRMWARE_VERSION[] = "1.0.0";

MAX30105 particleSensor;
bool sensorReady = false;
const byte RATE_SIZE = 16;
byte rates[RATE_SIZE];
byte rateSpot = 0;
long lastBeat = 0;
float beatsPerMinute = 0;
int beatAverage = 0;
unsigned long lastTelemetryAt = 0;

bool configPresent() {
  return strlen(WIFI_SSID) > 0 &&
         strlen(API_BASE_URL) > 0 &&
         strlen(DEVICE_ID) > 0 &&
         strlen(DEVICE_CREDENTIAL) > 0;
}

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) {
    return;
  }
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Connecting to WiFi");
  unsigned long started = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - started < 15000) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("Connected: ");
    Serial.println(WiFi.localIP());
  }
}

void sendTelemetry(float bpm, bool fingerContact, float signalQuality) {
  if (!fingerContact || bpm < 30 || bpm > 220) {
    return;
  }
  connectWiFi();
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Telemetry skipped: WiFi unavailable");
    return;
  }

  time_t now = time(nullptr);
  if (now < 1700000000) {
    configTime(0, 0, "pool.ntp.org", "time.nist.gov");
    now = time(nullptr);
  }
  struct tm timeInfo;
  gmtime_r(&now, &timeInfo);
  char timestamp[30];
  strftime(timestamp, sizeof(timestamp), "%Y-%m-%dT%H:%M:%SZ", &timeInfo);

  StaticJsonDocument<384> payload;
  payload["device_id"] = DEVICE_ID;
  payload["measured_at"] = timestamp;
  payload["bpm"] = bpm;
  payload["finger_contact"] = fingerContact;
  payload["signal_quality"] = signalQuality;
  payload["firmware_version"] = FIRMWARE_VERSION;

  String body;
  serializeJson(payload, body);

  HTTPClient http;
  String url = String(API_BASE_URL) + "/api/v1/iot/telemetry/heart-rate";
  http.begin(url);
  http.setTimeout(5000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Credential", DEVICE_CREDENTIAL);
  int statusCode = http.POST(body);
  if (statusCode > 0) {
    Serial.printf("Telemetry: HTTP %d\n", statusCode);
  } else {
    Serial.printf("Telemetry failed: %s\n",
                  http.errorToString(statusCode).c_str());
  }
  http.end();
}

void setup() {
  Serial.begin(SERIAL_BAUD);
  delay(100);
  if (!configPresent()) {
    Serial.println("Missing WiFi, API, device ID, or credential configuration");
  }

  Wire.begin(SDA_PIN, SCL_PIN);
  sensorReady = particleSensor.begin(Wire, I2C_SPEED_FAST);
  if (!sensorReady) {
    Serial.println("MAX30102 not found. Check wiring and voltage.");
  } else {
    particleSensor.setup();
    particleSensor.setPulseAmplitudeRed(0x1F);
    particleSensor.setPulseAmplitudeIR(0x1F);
  }

  connectWiFi();
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");
}

void loop() {
  if (!configPresent()) {
    delay(1000);
    return;
  }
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
      beatsPerMinute = beatAverage;
    }
  }

  unsigned long now = millis();
  if (now - lastTelemetryAt >= TELEMETRY_INTERVAL_MS) {
    lastTelemetryAt = now;
    float signalQuality =
        fingerContact ? (beatsPerMinute > 30 && beatsPerMinute < 220 ? 0.8 : 0.4) : 0.0;
    if (fingerContact) {
      Serial.printf("IR=%ld BPM=%.1f quality=%.1f\n",
                    irValue, beatsPerMinute, signalQuality);
    } else {
      Serial.println("Place a finger gently on the sensor");
    }
    sendTelemetry(beatsPerMinute, fingerContact, signalQuality);
  }

  delay(20);
}
