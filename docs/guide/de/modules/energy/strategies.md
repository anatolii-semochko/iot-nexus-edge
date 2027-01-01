---
title: "Strategien"
description: "Die Strategien des Energy Ledgers, wie eine gewählt und vorgeschlagen wird und wann der Plan neu entsteht."
order: 1
---

Das Ledger plant die Batterien in 15-Minuten-Slots gegen die Day-Ahead-Preise
und die Prognosen:

| Strategie | Was sie tut |
|---|---|
| Geringste Kosten | Laden, wenn Energie günstig oder gratis ist, abgeben, wenn sie teuer ist |
| Autarkie | So wenig wie möglich aus dem Netz - kein Laden aus dem Netz |
| Reserve | Die Batterien hochgehalten - bereit für einen Ausfall (z. B. vor einem Sturm) |
| Lastspitzenkappung | Der Bezug unter der Spitzengrenze - der Leistungspreis eines Betriebs |
| Verkauf | Gespeicherte Energie nur über der Preisschwelle verkauft |

Die Strategie ist **fest** (Sie wählen sie) oder wird nach **ähnlichen Tagen**
gewählt: jeden Morgen und wenn sich die Tagesnotizen ändern, nimmt das Ledger
die Strategie, die an den ähnlichsten aufgezeichneten Tagen am besten war -
Wetter, Preise, Tagesart, Jahreszeit. Dafür braucht es keine KI.

Machen neue Day-Ahead-Preise eine andere Strategie um mehr als die Schwelle
günstiger, wird sie **vorgeschlagen** - sofort angewendet oder sie wartet auf
Ihr Annehmen, je nach KI-Zugriffsstufe des Ledgers (Auto / Confirm / Off).

Der Plan wird alle paar Minuten neu erstellt, bei neuen Preisen, bei
geänderten Tagesnotizen und wenn die Batterieladung vom Plan abweicht.

## Der Plan auf dem Bildschirm

Energy Ledger -> **Plan**: die Preise, die erwartete Erzeugung und der
Verbrauch, wann die Batterien laden und entladen, ihr Ladestand. Darunter jede
Strategie, für dieselben Stunden gerechnet: was der Tag kosten würde, der
Bezug, die Spitze, der tiefste Ladestand. Hier wählen Sie auch zwischen fest,
vorgeschlagen und ähnlichen Tagen.

![Der Plan für die nächsten Stunden und die fünf Strategien im Vergleich](screen:ledger-plan)

## Die Einstellungen

Prozesse -> Energy Ledger -> die Einstellungen: die Reserve für einen Ausfall,
ob Verkauf und Laden aus dem Netz erlaubt sind, die Höhe der Reserve, die
Spitzengrenze, der Mindestpreis für den Verkauf, wie oft der Plan neu entsteht,
der Verschleiß der Batterien in Cent je kWh, das Land der Feiertage.

![Die Einstellungen des Energy Ledger](screen:config-ledger)
