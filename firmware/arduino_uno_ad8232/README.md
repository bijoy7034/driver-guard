# Arduino Uno + AD8232 ECG signal plot

This sketch samples the AD8232 analog output at a nominal 250 samples/second
and streams raw Arduino ADC counts over USB serial at 115200 baud. It does not
calculate heart rate or diagnose a condition.

## Connections

Check the labels and documentation for your exact AD8232 breakout before
connecting it. A common breakout uses:

| AD8232 breakout | Arduino Uno |
| --- | --- |
| GND | GND |
| 3.3V / VCC | 3.3V |
| OUTPUT | A0 |
| LO+ | D10 |
| LO- | D11 |

Do not connect the breakout to the Uno's 5V pin unless its documentation
explicitly permits 5V. Leave optional pins such as SDN according to the
breakout manufacturer's instructions.

## View the graph in Arduino IDE

1. Open `arduino_uno_ad8232.ino` in Arduino IDE.
2. Select **Arduino Uno** and the board's serial port, then upload the sketch.
3. Close Serial Monitor if it is open.
4. Open **Tools → Serial Plotter** and select **115200 baud**.

The plotter receives two labelled traces: `ECG` (raw 0–1023 ADC counts) and
`LEADS_OFF` (0 or 1). The lead-off trace is only a contact-status indication,
not a signal-quality guarantee.

The DriveGuard **ECG graph** page can read this same serial stream in a Web
Serial-compatible browser. The **Local vision** page optionally estimates RR
interval metrics and displays an experimental trend from the stream; it is not
a drowsiness diagnosis. Stop the Arduino IDE Serial Plotter before connecting
the browser; a serial port can generally be opened by only one application at
a time.

## Safety and limitations

This is an educational, non-isolated prototype, not a medical device. Do not
use its readings to assess health or make medical or driving decisions. Begin
with a signal simulator rather than attaching electrodes to a person. Never
attach electrodes while the Arduino is connected to mains-powered equipment;
USB-connected microcontrollers are not medical-grade isolated. Follow the
breakout and electrode manufacturer's safety instructions. Do not use this
setup with a person who has an implanted electronic medical device.

The sample rate is nominal and the ADC counts are uncalibrated. The graph does
not apply filtering, conversion to millivolts, beat detection, or diagnosis.
