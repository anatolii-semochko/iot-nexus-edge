---
title: "Geräte"
description: "Die Knoten und Geräte der Anlage und der Simulator."
order: 2
---

Die Hardwareseite des Systems: die Knoten am Bus, die Geräte daran und der
Simulator, der jeden von ihnen vertreten kann.

![Die Seite Geräte: jedes Gerät mit Status, Backend, Live-Wert, Knoten und Typ](screen:devices)

- **Knoten** - die Steuerungen und Einheiten am Bus: Typ, Gruppe und Ort, ihr
  Zustand - ob ihre Geräte antworten; die eigenen Befehle und Einstellungen eines
  Knotens.
- **Geräte** - jeder Sensor und Aktor mit seinem Live-Wert, dem Knoten, an dem
  er hängt, und dem Backend, das ihn liest; eine Zeile öffnet Wert, Verlauf und
  Einstellungen.
- **Kommunikation** - der Verkehr auf den Bussen (CAN, Modbus: Zustand,
  Fehler und Geräte jeder Verbindung) und die Ereignisse der Plattform, sobald
  sie ankommen.
- **Simulator** - simulierte Knoten und Geräte mit ihren Werten, für einen
  Standort im Bau oder eine Demo ohne Hardware.

Jede Liste hat dieselben Filter - Status, Gruppe, Suche nach jedem Teil eines
Namens - und behält auf dem Smartphone die Spalten, die man zuerst sucht.

![Die Knoten der Anlage](screen:nodes)

![Kommunikation -> Busse](screen:communication-buses)

![Der Simulator](screen:simulator)
