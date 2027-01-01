---
title: "Simulator"
description: "Simulierte Geräte von Hand steuern - entwickeln und vorführen ohne Hardware."
order: 4
---

![Die Seite „Simulator“](screen:simulator)

Die Bedienelemente der simulierten Geräte: einen Sensorwert verschieben,
einen Eingang schalten und zusehen, wie die Prozesse reagieren - entwickeln,
testen und vorführen ohne Hardware. Die langsamere Physik bilden die
Simulationsprozesse selbst ab (ein Becken erwärmt sich, eine Batterie lädt).

Ein aufgeklappter Simulationsprozess - ein Aquarium. Links steht, was im Modell
wirklich gilt (was perfekte Sensoren messen würden); in der Mitte die Fehler,
die Sie einschalten können: eine defekte Sonde, eine blockierte Pumpe, ein
Leck; rechts, was ein Mensch tun würde: den Filter reinigen, die Flaschen
auffüllen.

![Die Simulation eines Beckens: die Werte des Modells, die Fehler und die Handgriffe](screen:simulator-tank)

## Eine Simulationsschicht

Eine Simulation besteht aus zwei Teilen, wie bei Hardware-in-the-Loop-Tests:

- **Das Modell der Welt** - die Simulationsprozesse: was die Anlage tut (der
  Ofen heizt, die Werkstatt zieht Leistung, ein Zähler zählt).
- **Die Geräte** - wo die Werte des Modells auf Rasbora treffen. Zwei Arten:
  - **Virtuelle Geräte** - ein Wert ohne Protokoll, den Rasbora selbst
    hält: schnell für eine große Demo oder einen berechneten Wert.
  - **Emulierte Geräte** - der **Geräte-Emulator** spielt die echten über ihr
    echtes Protokoll (Modbus TCP und RTU, CANopen, MQTT), gebaut aus ihren
    Beschreibungen in der Bibliothek. Rasbora liest und schreibt sie wie in
    einer echten Anlage, also unterscheiden sich simulierte und echte Anlage
    durch die Adresse der Linie, nicht durch den Weg in der Software - und
    Wireshark oder ein Modbus-Client sehen gewöhnliche Telegramme.

Was ein emuliertes Gerät misst, gibt ihm das Modell über den eigenen Kanal
des Emulators, nie als Schreibzugriff eines Masters über den Bus - auch ein
echter Zähler lässt seine Messwerte nicht beschreiben. Auf seinem emulierten
Bus lässt sich ein Gerät ausfallen lassen (keine Antwort, eine Ausnahme) -
Kommunikation, Busse -, um zu sehen, wie die Anlage reagiert. Simuliert ist
ein Knoten, wenn das Modell ihn erreicht (Knoten).

Die Linien des Emulators sind seine Konfiguration (die des Betreibers): jede
ein Listener - ein Modbus-TCP-Port, eine RS-485-Linie über TCP oder ein
serieller Port, ein CAN-Bus, ein MQTT-Broker - mit den Geräten dahinter nach
ihrer Adresse und ihrem Bibliothekstyp. Ein Bus-Eintrag, dessen **Emulator**
die Linie nennt, verbindet sie mit Rasbora.
