const uint8_t ECG_OUTPUT_PIN = A0;
const uint8_t LEAD_OFF_POSITIVE_PIN = 10;
const uint8_t LEAD_OFF_NEGATIVE_PIN = 11;
const unsigned long SAMPLE_INTERVAL_US = 4000;

unsigned long nextSampleAt = 0;

void setup() {
  pinMode(LEAD_OFF_POSITIVE_PIN, INPUT);
  pinMode(LEAD_OFF_NEGATIVE_PIN, INPUT);
  Serial.begin(115200);
  nextSampleAt = micros();
}

void loop() {
  const unsigned long now = micros();
  if (static_cast<long>(now - nextSampleAt) < 0) {
    return;
  }

  nextSampleAt = now + SAMPLE_INTERVAL_US;
  const int ecgValue = analogRead(ECG_OUTPUT_PIN);
  const bool leadsOff =
      digitalRead(LEAD_OFF_POSITIVE_PIN) == HIGH ||
      digitalRead(LEAD_OFF_NEGATIVE_PIN) == HIGH;

  Serial.print(F("ECG:"));
  Serial.print(ecgValue);
  Serial.print(F("\tLEADS_OFF:"));
  Serial.println(leadsOff ? 1 : 0);
}
