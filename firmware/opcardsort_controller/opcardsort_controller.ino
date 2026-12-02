/**
 * OPCardSort Reference Microcontroller Firmware (ESP32 / Arduino / RP2040)
 * Receives newline-delimited commands over USB WebSerial (115200 baud) or UART from Raspberry Pi:
 *   SORT BIN:3 ID:OP05-119_p1
 *   HOME
 *   FEED
 *   PING
 *
 * Responds with status telemetry:
 *   OK BIN:3
 *   OK HOME
 *   PONG
 */

#include <Arduino.h>

// Example carousel stepper or servo diverter pin assignments
const int STEP_PIN = 18;
const int DIR_PIN  = 19;
const int FEED_ROLLER_PWM = 21;
const int STEPS_PER_BIN = 200;

int currentBin = 1;
String inputBuffer = "";

void moveCarouselToBin(int targetBin) {
  if (targetBin < 1) targetBin = 1;
  int deltaBins = targetBin - currentBin;
  digitalWrite(DIR_PIN, deltaBins >= 0 ? HIGH : LOW);
  long totalSteps = abs(deltaBins) * STEPS_PER_BIN;
  for (long i = 0; i < totalSteps; i++) {
    digitalWrite(STEP_PIN, HIGH);
    delayMicroseconds(600);
    digitalWrite(STEP_PIN, LOW);
    delayMicroseconds(600);
  }
  currentBin = targetBin;
}

void pulseFeedRoller() {
  analogWrite(FEED_ROLLER_PWM, 200);
  delay(280);
  analogWrite(FEED_ROLLER_PWM, 0);
}

void handleCommand(String line) {
  line.trim();
  if (line.length() == 0) return;

  if (line == "PING") {
    Serial.println("PONG");
    return;
  }

  if (line == "HOME") {
    moveCarouselToBin(1);
    Serial.println("OK HOME BIN:1");
    return;
  }

  if (line == "FEED") {
    pulseFeedRoller();
    Serial.println("OK FEED");
    return;
  }

  if (line.startsWith("SORT")) {
    int binIdx = line.indexOf("BIN:");
    int targetBin = 1;
    if (binIdx != -1) {
      int endIdx = line.indexOf(' ', binIdx);
      String numStr = (endIdx == -1) ? line.substring(binIdx + 4) : line.substring(binIdx + 4, endIdx);
      targetBin = numStr.toInt();
    }
    moveCarouselToBin(targetBin);
    pulseFeedRoller();
    Serial.print("OK BIN:");
    Serial.println(targetBin);
    return;
  }

  Serial.print("ERR UNKNOWN_CMD:");
  Serial.println(line);
}

void setup() {
  Serial.begin(115200);
  pinMode(STEP_PIN, OUTPUT);
  pinMode(DIR_PIN, OUTPUT);
  pinMode(FEED_ROLLER_PWM, OUTPUT);
  Serial.println("READY OPCARDSORT_FW_V1");
}

void loop() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      if (inputBuffer.length() > 0) {
        handleCommand(inputBuffer);
        inputBuffer = "";
      }
    } else {
      inputBuffer += c;
    }
  }
}
