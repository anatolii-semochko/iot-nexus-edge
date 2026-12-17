---
title: "Kommunikation"
description: "Wie die Anlage kommuniziert: der Verkehr auf den Bussen und der interne Ereignisbus der Plattform."
order: 3
---

Der Weg eines Werts - ein Frame auf einem Bus, dann ein Ereignis in der
Plattform - auf einer Seite mit zwei Reitern.

![Die Seite Kommunikation: der Reiter Busse - jede Verbindung mit Zustand, Verkehr, Fehlern und Geräten](screen:communication-buses)

**Busse** - jede Verbindung, die der Gerätedienst benutzt hat: eine
CAN-Schnittstelle, ein Modbus-TCP-Host, eine serielle Leitung (RS-485).

- **Zustand** - aktiv (die Verbindung steht gerade) oder getrennt.
- **Empfangen / Gesendet** - CAN-Frames; Modbus-Antworten und -Anfragen. Die
  Dauer der letzten Antwort steht unter dem Namen der Verbindung.
- **Fehler** - mit den Zählern des Protokolls: Modbus-Zeitüberschreitungen
  (keine Antwort), Ausnahmen (das Gerät meldete "falsche Adresse",
  "beschäftigt"...) und Neuverbindungen; der letzte Fehler mit Zeit.
- **Zuletzt aktiv** und **Geräte** - die Geräte an der Verbindung und ihre
  Knoten.

Die Tabelle wird alle paar Sekunden neu gelesen. Eine Verbindung erscheint
mit ihrem ersten Gerät; wer nur einen Teil der Anlagen sieht, sieht nur die
Verbindungen seiner Geräte. Viele Zeitüberschreitungen auf einer seriellen
Leitung - Verdrahtung, Abschlusswiderstände und Baudrate prüfen; Ausnahmen -
die Registerkarte.

![Der Reiter Ereignisse: jeder Wert und jeder Befehl, sobald er ankommt](screen:live-events)

**Ereignisse** - jeder Wert und jeder Befehl auf dem internen Ereignisbus,
sobald er ankommt, mit einem Filter - um das System atmen zu sehen oder ein
Gerät zu finden, das zu viel oder zu wenig sendet.
