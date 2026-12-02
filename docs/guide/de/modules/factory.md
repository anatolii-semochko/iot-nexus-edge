---
title: "Fabrik"
description: "Eine Metallwerkstatt von der Stange bis zur Palette - die Bereiche, der Transportwagen der Eloxallinie, die CNC, Chemie und Abwasser."
order: 4
---

![Der Plan der Metallwerkstatt](screen:factory-shop)

Das Fabrikmodul führt eine kleine Metallwerkstatt, die Aluminiumteile von der
Stange bis zur Palette fertigt: Die Rohlinge werden gesägt, auf CNC-Maschinen
bearbeitet, auf einer Linie mit automatischem Transportwagen eloxiert,
getrocknet, geprüft und verpackt. Ihr Panel (Dashboard -> Fabrik ->
Metallwerkstatt) ist der Plan der Werkstatt: Acht Räume folgen dem Weg der
Teile - das Lager mit dem Stangenvorrat, die Säge, die CNC-Maschinen, die
Eloxallinie, der Trockenofen und die Verpackung, hinter der Linie die
Haustechnik und die Chemie. Die wichtigsten Zahlen jedes Bereichs stehen als
Rundanzeigen direkt auf seinem Boden: die Rohlinge, die an den CNC-Maschinen
warten, die Temperatur des Eloxalbads und des Ofens, der Druckluftdruck, der
Stangenvorrat, die OEE, der Anteil guter Teile, die Füllstände von Chemie und
Abwasser. Im Sollbereich ist eine Anzeige grün, außerhalb gelb. Fährt man mit
der Maus über einen Bereich, leuchtet sein Umriss auf, und ein Klick öffnet
das Fenster des Bereichs mit seinem Bild, den Zahlen, einer Tabelle und den
Kurven des Tages. Unter dem Plan hat jeder Bereich seine Karte: Ein farbiger
Punkt zeigt den Zustand, daneben stehen die Zahlen, auf die es gerade
ankommt. Auch die Karte öffnet das Fenster.
Warum eine Werkstatt so automatisiert wird und was es wert ist, steht im
Abschnitt [Fabrik](/de/solutions/factory/) der Website.

Die Bilder bewegen sich mit der Werkstatt. Der Transportwagen setzt die
Warenträger um, und über jedem Warenträger zählt ein Ring seinen Schritt
herunter. Der Mitarbeiter der Linie lädt die Teile eines neuen Warenträgers an der Tür
des CNC-Raums auf seinen Rollwagen, steckt sie an der Beladestation auf, nimmt
die eloxierten an der Entladestation ab und fährt sie durch die Tür zum Ofen:
Dessen Tür öffnet sich, wenn er kommt, die Teile sind in der Kammer zu sehen,
und sie schließt sich hinter ihnen; getrocknete
Chargen, die auf die Verpackung warten, stehen als Kisten im Regal an der
Ofentür. Die Türen der CNC-Maschinen öffnen sich zum Rüsten, hinter dem Glas
arbeitet der Spindelkopf, die Signalleuchte zeigt den Zustand. Die Säge
schiebt die Stange vor und sägt, dabei sprühen am Schnitt Funken. In der
Chemie laufen Punkte durch die Rohre, solange die Pumpen arbeiten. Auf der
Vorderwand jedes Bads glüht die Heizspirale, solange sie heizt (beim
Eloxalbad die blaue Kühlschlange), ein Röhrchen zeigt den Füllstand und ein
Tropfen die Konzentration, mit einem Plus, solange die Dosierpumpe läuft.
Kompressor, Kühler und Ofen haben eine Betriebsleuchte: Grün blinkt sie im
Betrieb, gelb leuchtet sie in Bereitschaft, rot blinkt sie bei einer Störung.

## Menschen und Bedienpanels

In den Prozessen der Werkstatt arbeiten drei Menschen: der CNC-Bediener, der
Mitarbeiter der Linie mit seinem Rollwagen und der Packer. Jeder hat einen
Plan, den das Panel abspielt: wohin er geht, was er trägt, was er tut. Die
Automatik wartet auf sie: Der Kran holt einen Warenträger erst, wenn die Teile
aufgesteckt sind, die Entladestation bleibt belegt, bis der Mitarbeiter sie
abnimmt, ein CNC-Zyklus startet erst, wenn der Rohling gespannt ist, und der
Ofen öffnet sich nur zum Be- und Entladen - geschlossen hält er seine Wärme.

Jeden Schritt schließt der grüne Taster am Bedienpanel des Geräts ab - an den
CNC-Maschinen, am Ofen, an den beiden vorderen Pfosten der Linie und an der
Leuchtensäule bei der Säge; auf dem Plan blitzt ein gedrückter Taster auf. Der
rote stoppt das Gerät: eine Warnung der Stufe 2 und eine rot blinkende Leuchte,
bis ein Mensch den Stopp mit dem grünen Taster aufhebt (nach
`buttons.resetMin`, standardmäßig 3 min, hebt ihn der Mitarbeiter selbst auf,
damit die Demo nie hängen bleibt). Ein Benutzer mit `processes.control` kann
die Taster ebenfalls drücken, ein Gast sieht sie. Die Statusleuchten: grün -
alles in Ordnung, gelb blinkend - wartet auf einen Menschen, rot blinkend -
eine Störung oder ein Stopp. Die Leuchte des Ofens wird erst rot, wenn seine
Temperatur länger als `oven.recoverMin` außerhalb ihres Bands bleibt: Nach dem
Beladen heizt die Kammer wieder auf, und dieser Abfall ist normal.

## Die Auswertung der Werkstatt

Die Übersichtszeile über dem Plan öffnet die Auswertung der Werkstatt:

- **Aufträge** - die offenen Aufträge, erledigt / in Arbeit, das voraussichtliche
  Ende beim heutigen Tempo und das Terminrisiko;
- **Effizienz** - die OEE aufgeschlüsselt (Verfügbarkeit, Leistung, Qualität)
  für jede Maschine, die Linie und den Ofen; Teile pro Stunde, Ausschuss, kWh
  und € je Teil, das am stärksten ausgelastete Gerät;
- **Auslastung** - die Anteile der Zustände jedes Geräts und jedes Menschen am
  Tag (arbeitet, unterwegs, wartet) und die größte Stillstandsursache;
- **Wartung** - was jetzt, bald und nach Plan fällig ist: Werkzeuge, Stangen,
  Konzentrate, das Filtertuch, das Nachfüllen der Bäder, die DI-Regeneration;
- **Verbrauch** - die Werkstatt, ihre Räume und Geräte: kW jetzt, kWh heute,
  die Wärme in günstigen und teuren Stunden, DI-Wasser, Konzentrate;
- **Ereignisprotokoll** - wer was wann getan hat, das Neueste oben;
- **Rückverfolgung** - der ganze Weg einer Charge: Material, Maschine, jedes Bad
  mit Zeiten und Strom, Trocknung, QC, Palette.

Die Werkstatt der Demo läuft rund um die Uhr (drei Schichten, sieben Tage) und
beschleunigt - CNC-Zyklen von 15 bis 40 s, Chemiebäder von 35 s, Spülen von 15 s,
Trocknung von 20 s -, damit Besucher die Bewegung sehen; die eigenen
Standardwerte der Prozesse sind die Zeiten einer echten Werkstatt.

## Die Eloxallinie

![Das Fenster der Eloxallinie](screen:factory-line)

Acht Bäder nach Rezept: Entfetten, Spülen, Beizen, Spülen, Eloxieren, Spülen,
Färben, Verdichten. Das Fenster zeigt die Temperatur jedes Bads (ein Pfeil
für Heizen oder Kühlen) und den Warenträger darin mit dem Timer seines
Schritts. Darunter stehen die Leistung der Linie, Strom, Spannung und
Stromdichte des Gleichrichters, die Schicht des Warenträgers im Eloxalbad,
die Warenträger, Teile und kWh des Tages, dazu die Tabelle der Bäder und die
Kurven.

Der Transportwagen fährt jeden Zug nach einem Fahrplan: Er fährt nur mit
angehobenem Warenträger und hebt oder senkt ihn nur, wenn er über einem Bad
steht. Zu einem Warenträger kommt er `leadS` Sekunden (Standard 10) vor dem
Ende seines Schritts und wartet über dem Bad. Der Strom des Gleichrichters
folgt der Fläche des Warenträgers und der Stromdichte; die Schichtdicke
rechnet der Prozess aus den Amperestunden.

## CNC-Bearbeitung und Säge

![Das Fenster der CNC-Bearbeitung](screen:factory-cnc)

Für jede Maschine sieht man den Zustand (läuft, Rüsten, wartet,
Werkzeugwechsel), das Programm, wie viele Teile des Auftrags fertig sind, den
Zyklus und die Standzeit des Werkzeugs, die OEE des Tages und als Kurven
Leistung und Teile. Die Säge sägt die Rohlinge für die Maschine, die die
wenigsten hat. Die Meter des Stangenmaterials werden gezählt, und unter dem
Mindestbestand kommt eine Lieferung.

## Chemie und Abwasser

![Das Fenster von Chemie und Abwasser](screen:factory-chem)

Für jeden Behälter eines Konzentrats sieht man Füllstand, Verbrauch pro Tag
und Reichweite in Tagen. Unter dem Bestellstand kommt eine Warnung, eine
kritische Meldung schon bevor die Dosierung stoppt. Jeder Warenträger, der
aus einem Bad gehoben wird, schleppt etwas Lösung aus; fällt die
Konzentration aus ihrem Bereich, dosiert die Dosierpumpe Konzentrat nach. Das
Abwasser: Der Überlauf der Spülen sammelt sich im Sammelbehälter, die
Förderpumpe läuft nach seinen Füllständen, die Pumpen für Lauge und Säure
halten den pH-Wert der Neutralisation, die Kammerfilterpresse presst den
Schlamm aus dem Absetzbecken, danach folgt die Einleitung. Warnungen gibt es
für den Füllstand des Sammelbehälters, den pH-Wert der Einleitung und das
Filtertuch der Presse.

## Energie und KI

Die Werkstatt ist einer der Verbraucher des Standorts: Ihr Strom geht über einen eigenen Zähler in die Bilanz
des Energy Field, das Energy Ledger führt ihr Konto, und das Panel zeigt die Tagesspitze - den höchsten
15-Minuten-Mittelwert, so wie das Netz ihn abrechnet. Die Linie heizt ihre Bäder nach dem Strompreis: In den
günstigen Stunden wird jedes beheizte Bad bis an den oberen Rand seines Bereichs geheizt (das gekühlte
Eloxalbad bis an den unteren), in den teuren hält es sich am anderen Rand. Den Bereich selbst verlässt es nie;
den Modus zeigt das Fenster der Linie.

Der KI-Assistent kennt die ganze Werkstatt: den Zustand der Schicht und was als Nächstes kommt (wann Aufträge
enden und gerüstet wird, Werkzeugwechsel, welches Material und welche Chemikalien zu bestellen sind), den ganzen
Weg einer Charge von der Linie bis zur Prüfung und was gerade nicht stimmt, mit den Zahlen. Bitten Sie ihn um
einen Schichtbericht, einen Chargenbericht oder die Ursache einer Warnung.

## Die Prozesse

Die Werkstatt besteht aus Prozessen, jeder mit eigenen Einstellungen
(Prozesse -> der Prozess -> die Schaltfläche Einstellungen):

- **anodizing-line** - die Bäder (ihre Knoten, Rollen, Volumen, Sollwerte),
  das Rezept (Bad und Minuten jedes Schritts), die Linie (`pitchMm`,
  `speedMmS`, `liftS`, `dripS`, `leadS`, `loadEveryMin`, Fläche und Teile
  eines Warenträgers, die Stromdichte);
- **machining** - die Materialien, die Aufträge (Programm, Teil, Material,
  Rohling, Menge, Zyklus, Rüsten), die Maschinen, die Säge, die Schicht;
- **chem-wastewater** - die Behälter, die Dosierung (Bad, sein Behälter, Ziel
  und Bereich, Konzentrat, Pumpe, Ausschleppung), Füllstände, pH-Bereich,
  Absetzbecken und Presse der Abwasserbehandlung;
- **drying-oven**, **quality-control**, **shop-utilities** (Kompressor,
  Kühler, VE-Wasser) und **metal-shop** - die Übersicht der Werkstatt: ihr
  Strom zum Netzpreis und die Chargen in Arbeit.
