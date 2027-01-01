---
title: "Knoten"
description: "Die Knoten - Status (antworten ihre Geräte), Simulation, Einstellungen und Geräte."
order: 1
---

![Die Seite „Knoten“](screen:nodes)

Jeder Knoten der Anlage mit Typ, Status und der Zahl seiner Geräte, die
antworten. Eine Suche, ein Statusfilter (alle, Fehler, Warnung, Simulation)
und Gruppen grenzen die Liste ein.

- **Status** - kommt von seinen Geräten: Alle antworten - OK, einige nicht -
  Warnung, keines - Fehler; das Abzeichen nennt die Zahl (Geräte, „Antwortet
  ein Gerät?“). Ein simulierter Knoten ist gekennzeichnet.
- **Physisch / simuliert** - die Welt eines simulierten Knotens ist die des
  Modells: Die Simulationsprozesse geben ihm seine Werte. Einschalten lässt es
  sich, wenn das Modell den Knoten erreicht - eines seiner Geräte an einem
  emulierten Bus (der Geräte-Emulator - Kommunikation, Busse) oder gar keine
  Hardware-Geräte; der Rest darf echt sein (eine echte Steuerung mit
  emulierter Anlage - Hardware in the Loop). In eine echte Linie schreibt das
  Modell nie.
- **Die Zeile** - aufklappen für die Geräte des Knotens; die Einstellungen
  (Name, Gruppe, übergeordneter Knoten, Herstellermodell, Foto, Ort auf der
  Karte); der Bibliothekslink seines Typs.
- **Gruppen** - Knotengruppen für die betriebliche Sicht (ein Gebäude, ein
  Becken).

## Die Einstellungen eines Knotens

- **Name**, **Gruppe** (die Knotengruppen), **Angehängt an** - der Knoten, an
  dem er hängt (die Steuerung eines Gebäudes, ein Bus-Master), oder **Nicht
  angehängt**;
- **Modell** - das Herstellermodell des echten Geräts (sein Typ in der
  Bibliothek bleibt);
- **Foto des Geräts** - des echten, zu sehen auf der Registerkarte Foto seines
  Fensters; **Aktuelles Foto entfernen**;
- **Position auf der Karte** - Breite und Länge (beide oder keine), zu sehen auf
  der Registerkarte Karte des Fensters.

![Die Einstellungen eines Knotens](screen:node-settings)

## Wie ein Knoten überwacht wird

Der Zustand eines Knotens ist der seiner Geräte - einen eigenen Zähler hat er
nicht. Die Zeiten legt die Ebene fest, die den Bus sieht: Einen Knoten, der
regelmäßig einen Heartbeat sendet - 700h + Node-ID bei CANopen oder den
eigenen Heartbeat-Frame der Plattformknoten (`bus.heartbeat` im Knotentyp:
der Frame und wie lange er schweigen darf, standardmäßig 3 s) -, überwacht der
Gerätedienst so, wie es ein Heartbeat-Consumer bei CANopen tut. Ein
Netzwerkknoten an MQTT meldet sich selbst mit seinem Last Will. Ein früher
installierter Knoten bekommt den Heartbeat seines Typs beim Systemstart auf
seine Geräte.

Den Alarm für einen überwachten Knoten löst Heartbeating Control (Prozesse)
aus: **Einige Geräte nicht erreichbar** und **Alle Geräte nicht erreichbar** -
jeweils aus oder eine Meldungsstufe, ohne eigene Zeit. Die Meldung nennt,
wie viele Geräte des Knotens nicht antworten.

## Was bei einer Unterbrechung verloren ging

Manche Knoten nummerieren ihre Messwerte (`bus.samples` im Knotentyp). Klappen
Sie die Zeile eines solchen Knotens auf, dann sehen Sie:

- **Verlorene Messwerte in 24 h** - der Knoten hat gemessen, aber die Werte
  kamen nie an;
- **Neustarts in 24 h** - der Knoten ist neu gestartet und hat nicht nur die
  Verbindung verloren;
- die letzten Unterbrechungen: von wann bis wann und wie viele Messwerte fehlen.

Das System zählt verlorene Messwerte, stellt sie aber nicht wieder her: Der
Knoten speichert sie nicht. Wie viele er kurz vor dem Neustart gemessen hat,
lässt sich nicht feststellen.

![Ein aufgeklappter Knoten: 18 verlorene Messwerte und drei Neustarts in 24 Stunden, jede Unterbrechung mit ihrer Zeit](screen:node-gaps)
