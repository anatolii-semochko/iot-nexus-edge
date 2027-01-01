---
title: "Energie"
description: "Das Energiefeld, der Netzanschluss und das Energy Ledger - Strategien, der Plan, der Rückblick und das Gesparte."
order: 1
---

![Energie](screen:energy-overview)

Drei Pakete arbeiten zusammen:

- **Energy Field** - die Erzeugung des Standorts (PV-Blöcke, Windräder), die
  Batterien, der Verbrauch und der Netzpunkt: die Live-Szene und die
  Grundsteuerung.
- **Grid Connection** - die Preise (Markt oder fest, Tarifzonen), die Bezugs-
  und Einspeisegrenzen, die Qualität des Anschlusses.
- **Energy Ledger** - der Plan für die kommenden Stunden, die Strategien, der
  Rückblick jedes Tages, die Konten und das Gesparte.

## Die Szene

Die Energieszene zeigt die Flüsse zwischen Erzeugung, Netz, Batterien und
Verbrauch, mit der Leistung an jedem Pfeil und den heutigen Werten. Ein Klick
auf einen Block zeigt Details und das heutige Diagramm. Die Farben der Preise:
grün - gut für uns, gelb - mittel, rot - nicht (nach den Vierteln der Preise
der nächsten 24 Stunden).

Die Steuerung (für alle, die steuern dürfen):

- **Auto / Manuell / Insel** - die Batterien folgen dem Plan, laufen mit der
  eingestellten Leistung, oder der Standort läuft vom Netz getrennt mit
  eigener Erzeugung und Batterien;
- **Netz verbunden**, **Verkauf erlaubt**, die **Ausfallreserve** (die für
  einen Ausfall gehaltene Ladung) - jede Änderung für eine Weile (20 Minuten,
  eine Stunde, vier Stunden, bis Tagesende, bis zur Änderung), mit optionalem
  Grund; der Plan kann sich anpassen.

![Die Einstellungen des Energiefelds](screen:config-energy-field)

Die Einstellungen des Felds - Prozesse -> Energy Field -> die Schaltfläche
Prozesseinstellungen: die Gruppen (Erzeugung oder Batterien) und welche Einheit
in welcher ist; die Ladebereiche der Batterien (gut ab, mittel ab, niedrigste
und höchste Ladung); die kritischen Zustände, rot in der Szene (über dem Plan in
% oder kW, über Nennwert). Die Strategie - im Panel des Felds (Auto / Manuell /
Insel, die Reserve); der Ertragsfaktor einer Einheit - in ihrem Fenster in der
Szene.

## Verschleiß der Batterien

**Verschleiß und Nutzung** neben dem Ladestand der Batterien stellt sie nebeneinander. Dasselbe zu einer einzelnen Batterie
steht in ihrem Fenster unter **Verschleiß**.

| Wert | Was er sagt |
|---|---|
| Vollzyklen | die abgegebene Energie in vollen Ladungen, von der Zyklenzahl, die der Hersteller angibt |
| Tatsächliche Kapazität | was die Batterie wirklich speichert, verglichen mit dem Typenschild - aus Leistung und Ladung gemessen |
| Wirkungsgrad Laden/Entladen | wie viel der geladenen Energie zurückkommt |
| Bis zum Austausch | nach Zyklen bei heutiger Nutzung. Das Alter der Batterie kann die Zeit verkürzen |

Kapazität und Wirkungsgrad erscheinen, sobald sich die Batterie um 25 % geladen und entladen hat, meist nach ein, zwei Tagen;
die Zeit bis zum Austausch nach drei Tagen. Lief die Batterie schon vor Rasbora, tragen Sie ihre früheren Zyklen in den
Einstellungen ein (**Für jede Batterie einzeln**).

Rasbora warnt, wenn eine Batterie nur noch 70 % ihrer Kapazität hat, 10 % hinter den anderen liegt, deutlich mehr Energie
verliert als sie oder wärmer als 45 °C wird.

### Wie sich die Batterien die Arbeit teilen

| Art | So funktioniert sie | Wann sie passt |
|---|---|---|
| Ausgewogen | jede Batterie arbeitet nach der Energie, die sie hat | die übliche Wahl |
| Gleichmäßiger Verschleiß | weniger verschlissene arbeiten mehr | alle Batterien sollen gemeinsam ersetzt werden |
| Schwache schonen | die stärkeren arbeiten mehr | eine alte Batterie soll länger halten |
| Schwache zuerst | die älteren arbeiten mehr | ihr Austausch ist schon geplant |

Gewählt wird in der Energieszene unter **Verschleiß und Nutzung**; dafür braucht man das Recht zu steuern. Die Wahl gilt, bis sie geändert wird. Der KI-Assistent kann eine andere Art vorschlagen, im Rahmen der Rechte, die Sie ihm geben.

Die Gesamtleistung bleibt wie geplant, nur der Anteil jeder Batterie ändert sich. Am größten ist der Unterschied bei
Teilzyklen. Werden die Batterien täglich von voll bis zur Reserve entladen, ist er kleiner: Dann wird die Energie aller
gebraucht.

## Tagesnotizen

Notizen erzählen dem Plan vom Tag: ein Feiertag oder ein Arbeitswochenende
(der Verbrauch wie an einem freien oder einem Arbeitstag), ein Netzausfall
(kein Bezug, keine Einspeisung im Fenster - die Batterien vorab geladen),
Wartung (Einheiten aus, weniger Batterieleistung), ein geschlossener Raum.
Kommende Notizen erscheinen in der Szene und im Plan.
