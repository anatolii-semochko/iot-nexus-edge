---
title: "Datenbank"
description: "Systemstempel - die Konfiguration speichern, herunterladen, anwenden; die Protokolle - herunterladen und löschen."
order: 2
---

![Service - Datenbank](screen:service-database)

- **Systemstempel** - die Konfiguration (Geräte, Knoten, Prozesse, Benutzer,
  Rollen, Gruppen, Karten des Dashboards) als Zustand speichern; als Datei herunterladen; einen
  gespeicherten anwenden oder wieder hochladen - mit vorheriger
  Kompatibilitätsprüfung. Anwenden ersetzt die gesamte Konfiguration; die
  Protokolle bleiben.
- **Protokolle** - herunterladen oder bis zu einem Datum löschen (je Objekt,
  mit vorheriger Anzeige der Volumen). Aktive Warnungen und offene Vorschläge
  bleiben erhalten.

![Einen Stempel speichern: der Name ist Datum und Uhrzeit, wenn Sie keinen eigenen eingeben](screen:state-save)

![Protokolle löschen: bis zu einem Datum, für die angekreuzten Objekte; die Größe steht vorher da](screen:logs-clear)

Speichern Sie vor jeder größeren Änderung einen Stempel - neue Pakete, viele
Einstellungen auf einmal, ein Update. Geht etwas schief, bringt er die
Konfiguration zurück; Protokolle und Zeitreihen bleiben, wie sie sind.

Behalten Sie mehrere, jeweils mit einem Namen, der den Grund nennt: `Stabile Version`, `Vor dem Update`, `Testeinstellungen`.
Ein Zustand aus einer anderen Version des Systems bleibt in der Liste; Sie können ihn herunterladen oder löschen, aber nicht
anwenden.
