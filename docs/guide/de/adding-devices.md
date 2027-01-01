---
title: "Ein Gerät hinzufügen"
description: "Wie ein neues Gerät zu Rasbora kommt: ein Typ aus der Bibliothek, ein eigener Typ des Herstellers, der Bus, die Simulation und der echte Anschluss."
---

Jedes Gerät kommt auf dieselbe Weise in Rasbora, ob pH-Sonde, Pumpe,
Stromzähler oder eine ganze Wärmepumpe. Das System muss wissen, **was es ist**
(sein Typ in der Bibliothek) und **wo es ist** (sein Bus und seine Adresse).
Danach hat das Gerät einen Live-Wert, eine Historie, Grenzwerte und einen Platz
auf dem Dashboard, und der KI-Assistent kennt es.

Es gibt drei Fälle, vom einfachsten bis zum aufwendigsten:

| Fall | Was man braucht |
|---|---|
| Der Typ ist schon in der Bibliothek | Ein Formular in der Oberfläche, kein Code |
| Ein neues Gerät an einem bekannten Bus | Ein eigenes Paket: ein paar Textdateien |
| Eine neue Platine ohne eigenes Protokoll | Das Paket und eine Firmware auf der fertigen CANopen-Bibliothek |

## Wie ein Gerät beschrieben wird

- **Gerät** - ein Wert oder eine Aktion: eine Temperatur, ein Durchfluss, die
  Leistung einer Pumpe, ein Relais.
- **Knoten** - was mit einer Adresse am Bus hängt und mehrere Geräte trägt: ein
  Zähler, eine Steuerung, eine Sondenplatine. Jedes Gerät hat darin eine
  **Rolle** (`water-temperature`, `heater`): Prozesse finden ein Gerät über
  seine Rolle, nicht über seinen Namen.
- **Prozess** - die Logik: Er hält eine Temperatur, dosiert, überwacht
  Grenzwerte. Ein Sensor braucht keinen, seinen Wert sieht man auch so.
- **Paket** - der Ordner, der all das in die Bibliothek bringt: Beschreibung,
  Sicherheitsregeln, Symbol, Dokumentation.

## Welche Busse unterstützt werden

| Bus | Wofür | Was das System wissen muss |
|---|---|---|
| **Modbus** TCP / RTU (RS-485) | Zähler, Wechselrichter, Pumpen, Industriesteuerungen | Host oder serielle Leitung, Unit ID, Registertabelle |
| **CANopen** | Eigene Platinen, Antriebe, Sensoren | Node ID und Objekte (Index, Subindex) |
| **CAN** | Einfache Platinen mit eigenen Frames | Die Kennung des Frames und den Versatz darin |
| **MQTT** | Geräte mit WLAN und Ethernet | Die Namen von Knoten und Gerät im Topic |

Ein Gerät, das **nur eine eigene HTTP- oder Cloud-API** hat, lässt sich nicht
über das Formular anbinden: Das Paket braucht einen Adapter, ein kleines
Programmmodul, das die API liest und die Werte weitergibt. So kommen heute
schon die Wettervorhersage und die Strompreise ins System.

## 1. Der Typ ist schon in der Bibliothek

Temperatur, pH, Druck, Durchfluss, Leistung, Relais, Ventil und Dutzende andere
sind schon da.

1. **Bibliothek** -> der Gerätetyp -> **Gerät hinzufügen**.
2. Der Name, der Knoten, an dem es hängt, und seine Rolle.
3. Der Anschluss: **virtuell** (das Gerät wird simuliert) oder **physisch**: der
   Transport, die Adresse und wo der Wert liegt. Einen falschen Wert lehnt das
   System beim Speichern ab und nennt den Grund.
4. Der Wert erscheint sofort unter **Geräte**, ein Neustart ist nicht nötig.

![Gerät hinzufügen - ein Leistungszähler an Modbus TCP: der Transport, seine Adresse und wo der Wert liegt](screen:device-add-physical)

Einen ganzen Knoten, etwa die Basis eines Aquariums oder ein CO2-Modul, fügt man
mit **Knoten hinzufügen** hinzu: Seine Geräte entstehen zusammen, nach der Liste
in seinem Typ. Was Ihr Exemplar nicht hat, wählen Sie ab.

## 2. Ein eigenes Gerät: das Paket

Fehlt der Typ in der Bibliothek, beschreibt man ihn mit einem Paket. Das ist ein
Ordner mit Textdateien; der einfachste Sensor braucht keinen Programmcode.

| Datei | Was darin steht |
|---|---|
| `library.json` | Name und Beschreibung in der Bibliothek |
| `contract.schema.ts` | Der Typ des Werts, die Einheit, nur lesbar oder schreibbar |
| `edgex-device-profile.yaml` | Dasselbe für EdgeX, die Schicht, die mit den Geräten spricht |
| `safety.yaml` | Zustände, in die das Gerät nie geraten darf |
| `config/default-state.yaml` | Der Anfangswert für die Simulation |
| `icon.svg`, `docs/README.md` | Symbol und Dokumentation, die auch der KI-Assistent liest |

Der ganze Vertrag eines Durchflusssensors zum Beispiel:

```ts
export const waterFlowContract = {
  deviceType: 'water-flow',
  readOnly: true,
  valueType: 'Float32',
  units: 'L/h',
  description: 'Water flow rate in a pipe, L/h - read-only sensor',
}
```

### Ein Gerät mit mehreren Werten: der Knoten

Einen Zähler oder eine Steuerung beschreibt die Datei `node.yaml`: der Bus und wo
jeder Wert liegt. Bei Modbus ist das die Registertabelle aus der Anleitung des
Geräts:

```yaml
nodeType: grid-meter
bus:
  type: modbus-tcp
modbus:
  registers:
    voltage-l1: { table: holding, register: 19000, rawType: float32 }
    power:      { table: holding, register: 19026, rawType: float32, scale: 0.001 }
    frequency:  { table: holding, register: 19050, rawType: float32 }
```

Wer das Gerät installiert, gibt nur noch die Adresse ein: Die Register kennt der
Typ schon.

### Ein Gerät mit WLAN oder Ethernet: MQTT

Das Gerät veröffentlicht seinen Wert und hört in zwei Topics auf Befehle, der
Wert ist einfacher Text (`21.5`, `true`):

```
<Wurzel>/<Knoten>/<Gerät>/state   das Gerät -> Rasbora
<Wurzel>/<Knoten>/<Gerät>/set     Rasbora -> das Gerät
<Wurzel>/<Knoten>/status          online / offline (Last Will)
```

Der Broker der Geräte ist nur für das lokale Netz gedacht: Öffnen Sie ihn nicht
zum Internet.

### Eine eigene Platine

Für Mikrocontroller der STM32-Klasse gibt es eine kleine fertige
CANopen-Bibliothek (`devices/firmware-lib/canopen-node`): Heartbeat, Objekte
lesen und schreiben, Werte nach Zeit senden. Die Objekte sind dieselben wie in
`node.yaml`, und eine Prüfung vergleicht die Firmware damit. So arbeiten die
Wetterstation und der Lichtknoten.

## 3. Was bei Bedarf dazukommt

- **Logik** - ein Prozess: ein Zeitplan, ein Zielwert, eine Kalibrierung, die
  Abhängigkeit von anderen Diensten.
- **Sicherheit** - die Regeln der ganzen Anlage: was das Gerät anhält und was
  Alarm auslöst.
- **Ein eigenes Aussehen** - ein Bedienelement, eine Szene auf dem Dashboard.
  Auch ohne sie sieht und steuert man das Gerät auf den gemeinsamen Seiten.
- **Der KI-Assistent** - er liest die Dokumentation des Pakets; das Paket kann
  auch eigene Aufgaben und Prompts mitbringen.

Wie man ein Projekt für eigene Pakete anlegt - [Erweitern](../extending/).

## Erst die Simulation, dann die Hardware

Anfangen kann man, bevor es die Platine gibt:

1. **Ein virtuelles Gerät** - den Wert setzt ein Mensch oder ein Modell. Daran
   stimmt man Steuerung, Grenzwerte und Oberfläche ab.
2. **Der Geräte-Emulator** - derselbe Knoten antwortet über echtes Modbus,
   CANopen oder MQTT, nach seiner Beschreibung aus der Bibliothek. Man kann ihn
   auch schweigen oder mit einem Fehler antworten lassen und sehen, wie sich das
   System verhält.
3. **Das echte Gerät** - in seinen Einstellungen stellt man den Anschluss auf
   physisch um. Prozesse, Historie und Dashboard bleiben.

![Ein emulierter Bus aufgeklappt: jede Adresse des Geräte-Emulators mit ihren Geräten und ihrem Verhalten](screen:communication-emulator)

## Was man vorbereitet

- das Protokoll und die Tabelle der Register, Objekte oder Topics;
- die Einheiten, die Grenzwerte und wie oft sich der Wert ändert;
- welcher Zustand sicher ist, wenn die Verbindung abbricht;
- was von außen gesteuert werden darf und was nicht;
- ein Exemplar zum Testen oder wenigstens einen aufgezeichneten Austausch.

## Wie man es prüft

- **Kommunikation -> Frames** zeigt jeden Austausch: Adresse, Rohdaten, Gerät,
  Antwortzeit.
- Unter **Geräte** sieht man, ob das Gerät antwortet. Trennen Sie es und
  prüfen Sie, dass es DOWN wird und eine Meldung kommt.
- Bei einem Aktor prüfen Sie den sicheren Zustand gesondert: was er tut, wenn die
  Steuerung oder der Bus weg ist.

Etwas funktioniert nicht? Jede Meldung und was zu tun ist: [Fehler und Lösungen](../troubleshooting/).
