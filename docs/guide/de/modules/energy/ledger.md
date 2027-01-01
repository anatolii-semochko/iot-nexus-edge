---
title: "Das Ledger"
description: "Was das System lernt, der Tagesrückblick, die Ersparnisse und die Konten."
order: 2
---

![Das Ledger](screen:energy-ledger)

## Was es lernt

- Die PV-Prognose korrigiert nach dem, was die Module diesen Monat wirklich
  lieferten (Verschattung, Verschmutzung, Prognosefehler); die Windprognose
  nach dem, was die Turbinen lieferten.
- Die Verbrauchsprognose korrigiert nach Wochentag und Stunde.
- Die ähnlichen Tage für die Wahl der Strategie.

## Der Rückblick und die Ersparnisse

- **Der Tagesrückblick** - der Tag, wie er lief, gegen die beste Strategie am
  tatsächlichen Tag (perfekte Prognose): was hätte gespart werden können,
  aufgeteilt in den Anteil der Prognose und den der Strategie.
- **Die Ersparnisbrücke** - was Sie ohne das System bezahlt hätten und was Sie
  bezahlt haben.
- **Der Kalender** - Tag, Monat, Jahr; die Kennzahlen: gespart, bezahlt,
  Autarkie, Eigenverbrauch der Erzeugung, Spitzenbezug, Batteriezyklen,
  Prognosegenauigkeit.
- **Konten** - der private, betriebliche und Mieter-Verbrauch (Strom und
  Wärme), mit dem, was jeder Mieter verbrauchte und zahlen muss.

![Mieter: Strom und Wärme jeder vermieteten Einheit im Monat und der Betrag](screen:ledger-tenants)

## Was der Plan über einen Tag wissen muss

**Notizen** auf der Tageskarte: ein vom Netzbetreiber angekündigter Ausfall,
ein Feiertag, ein Arbeitswochenende, eine Wartung. Die Feiertage des Landes
kommen von selbst aus dem Kalender; die KI trägt ein, was Sie ihr sagen. Eine
Notiz ändert den Tagesplan sofort.

![Die Notizen der nächsten Tage und das Formular für eine neue](screen:ledger-notes)
