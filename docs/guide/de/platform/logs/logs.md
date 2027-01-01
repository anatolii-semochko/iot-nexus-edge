---
title: "Protokolle"
description: "Der Verlauf - Befehle, Gerätewerte, Meldungen, KI-Vorschläge und -Berichte."
order: 2
---

![Die Seite „Protokolle“](screen:logs)

Die Registerkarten:

- **Befehle** - jeder Befehl mit Urheber (eine Person, ein Prozess, die KI,
  der Orchestrator), Ziel und Ergebnis;
- **Geräte** - die protokollierten Gerätewerte;
- **Meldungen** - die Warnungen, Fehler und Meldungen der Prozesse;
- **KI-Vorschläge** - was der Assistent vorschlug, wer annahm oder ablehnte;
- **KI-Berichte** - die Berichte an die Entwickler;
- **KI-Verbrauch** - die KI-Tokens pro Tag: Gäste, geplante Ausführungen und
  Personen übereinander, die Tageslimits als gestrichelte Linien (das gemeinsame
  Budget der Gäste, das jeder Verbindung); ein Balken nennt beim Darüberfahren
  seine Zahlen, die Tabelle darunter hat die genauen Werte; 7, 30 oder 90 Tage;
- **MCP-Aufrufe** - jedes Werkzeug, das ein MCP-Client aufgerufen hat: die Zeit,
  das Token und sein Konto, das Werkzeug, die Dauer, ein Fehler; eine Zeile
  klappt die Eingabe des Aufrufs auf.

![Die Registerkarte KI-Verbrauch](screen:logs-ai-usage)

Auf jeder ein Filter nach Datum, Objekt und Text; Protokolle herunterladen
oder löschen in Service -> Datenbank.

![Die Registerkarte „Meldungen“ mit ihren Filtern: Typ, Prozess, ein Teil des Textes, von und bis](screen:logs-messages)

![Die Registerkarte der KI-Vorschläge: jede Änderung mit Grund und Ergebnis](screen:ai-proposals)

Etwas funktioniert nicht? Jede Meldung und was zu tun ist: [Fehler und Lösungen](../../../troubleshooting/).
