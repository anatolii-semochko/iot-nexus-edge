---
title: "Kommunikation"
description: "Wie die Anlage kommuniziert: die Busse und ihre Frames, der interne Ereignisbus der Plattform und Rasbora als Modbus-Gerät für ein SCADA."
order: 3
---

Der Weg eines Werts - eine Verbindung, die Frames darauf, ein Ereignis in der
Plattform und was ein System von außen liest und schreibt - auf einer Seite mit
vier Reitern.

![Die Seite Kommunikation: der Reiter Busse - jede Verbindung mit Zustand, Verkehr, Fehlern und Geräten](screen:communication-buses)

**Busse** - jede Verbindung, die der Gerätedienst benutzt hat: eine
CAN-Schnittstelle, ein Modbus-TCP-Host, eine serielle Leitung (RS-485) - am
eigenen Port des Geräts oder hinter einem Ethernet-Umsetzer
(`rtuovertcp://host:port`: die RTU-Telegramme laufen über TCP) -, der Broker
der Netzwerkknoten (MQTT).

- **Zustand** - aktiv (die Verbindung steht gerade) oder getrennt.
- **Empfangen / Gesendet** - CAN-Frames; Modbus-Antworten und -Anfragen;
  MQTT-Nachrichten. Die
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

**Bus-Einstellungen** - das Zahnrad einer Zeile (oder **Neuer Bus**) gibt
einer Verbindung einen Namen und eine Beschreibung. Ein Bus wird an der Adresse
erkannt, die seine Geräte schon angeben (`tcp://10.0.0.5:502`,
`rtu:///dev/ttyUSB0`, `tcp://can-hub:7000`) - kein Gerät muss geändert werden.
Bei Modbus hält der Bus auch die Einstellungen der Verbindung selbst, und sie
gehen dem vor, was jedes Gerät wiederholt: Geschwindigkeit, Parität und
Stoppbits einer seriellen Leitung, das Timeout einer Anfrage, ihre
Wiederholungen und eine Pause zwischen den Anfragen (für ein langsames Gerät).
Ein serieller Port ist eine Leitung: Verlangt ein Gerät eine andere
Geschwindigkeit oder ein anderes Format, steht es unter der Verbindung
(**Geräte verlangen andere Leitungswerte**). Legen Sie die Leitung einmal im
Bus fest, dann folgen ihr alle Geräte daran. Ein Bus, den noch kein Gerät
nutzt, steht mit "noch keine Geräte" in der Tabelle. Die Bitrate von CAN legt
das Betriebssystem fest, den MQTT-Broker der Dienst - ihre Busse haben nur
einen Namen und eine Beschreibung.

![Ein emulierter Bus aufgeklappt: jede Adresse des Geräte-Emulators mit ihren Geräten und ihrem Verhalten](screen:communication-emulator)

**Ein emulierter Bus** - ein Bus, in dessen Einstellungen ein **Emulator**
steht (die Adresse einer Linie des Geräte-Emulators), trägt die Marke
**Emuliert**. Seine Geräte sind keine Hardware, sondern der Emulator: Er
spielt sie über dasselbe Protokoll nach ihren Beschreibungen aus der
Bibliothek - die Registerkarte eines Zählers, die Objekte eines
CANopen-Knotens, die Topics eines Netzwerkknotens - und antwortet wie sie:
Eine Adresse außerhalb der Karte lehnt er ab, einen Messwert lässt er nicht
schreiben. Rasbora spricht mit ihm genauso wie mit der echten Linie; nur die
Werte der Simulation nehmen einen anderen Weg - den eigenen Kanal des
Emulators, nicht den Bus, so wie ein echter Zähler seine Spannung an den
Klemmen misst und nicht vom Master bekommt. Die Zeile aufklappen: jede Adresse
(eine Modbus-Unit, ein CANopen-Knoten, ein MQTT-Knoten) mit ihren Geräten und
ihrem Verhalten - **Antwortet**, **Keine Antwort** (der Master läuft in den
Timeout; ein CANopen-Knoten verschwindet vom Bus, ein Netzwerkknoten geht
offline) oder eine Ausnahme (Modbus 04, 06, 0B; ein CANopen-SDO-Abbruch). Rasbora
sieht dann, wie ein echter Ausfall aussieht - die Geräte DOWN, den
Zustand des Knotens, die Timeouts im Telegramm-Monitor - und erholt sich auf
dieselbe Weise. Ändern darf es, wer simulieren darf. Ein Bus ohne Emulator ist
echt: In ihn schreibt keine Simulation.

![Der Reiter Frames: der Live-Frame-Monitor - jeder Austausch mit Adresse, Daten, Geräten und Antwortzeit](screen:communication-frames)

**Frames** - der Live-Frame-Monitor: jeder Austausch auf den Bussen, sobald er
stattfindet, der neueste oben - wie ein Bus-Sniffer, nur dass gleich zu sehen
ist, zu welchem Gerät ein Frame gehört.

- **Adresse** - eine CAN-ID, eine Modbus-Geräteadresse mit Funktion und
  Bereich (`03 holding 19026 x2` - zwei Holding-Register ab 19026 lesen), ein
  MQTT-Topic; RX / TX - ein CAN-Frame empfangen oder gesendet.
- **Daten** - die Bytes eines CAN-Frames, die Register einer Modbus-Antwort
  oder eines Schreibzugriffs, der Inhalt einer MQTT-Nachricht - hexadezimal,
  so wie sie über die Leitung gingen.
- **Geräte** - wessen Wert der Frame trägt, mit ihren Knoten.
- **Ergebnis** - die Antwortzeit oder der Fehler: eine Zeitüberschreitung,
  eine Modbus-Ausnahme, eine verlorene Verbindung.

Filtern Sie nach Bus, Verbindung, Gerät und Ergebnis oder suchen Sie eine
Adresse, ein Register oder einen Wert; Pause hält den Strom zum Lesen an, der
Papierkorb leert ihn. Der Gerätedienst hält die letzten Austausche jeder
Verbindung für den Monitor vor (`BUS_MONITOR_FRAMES`, standardmäßig 2000) -
ein selten gelesenes Gerät geht neben einem sekündlich abgefragten Zähler
nicht unter. Die Wahl eines Busses, einer Verbindung oder eines Geräts durchsucht
alles Gespeicherte, und die Listen bieten jede Verbindung und jedes Gerät an,
das der Dienst kennt, auch bevor ein Frame davon zu sehen ist. Eine vertauschte
Wortreihenfolge oder ein Nachbarregister fällt hier sofort auf: die rohen
Register stehen neben dem Gerät, das sie liest.

![Der Reiter Ereignisse: jeder Wert und jeder Befehl, sobald er ankommt](screen:live-events)

**Ereignisse** - jeder Wert und jeder Befehl auf dem internen Ereignisbus,
sobald er ankommt, mit einem Filter - um das System atmen zu sehen oder ein
Gerät zu finden, das zu viel oder zu wenig sendet.

![Der Reiter Schnittstellen: der Modbus-TCP-Server - seine Exportkarten, seine Clients, die Schreibzugriffe von außen mit ihrem Ergebnis](screen:communication-interfaces)

**Schnittstellen** - Rasbora von außen gesehen: ein SCADA, eine SPS oder
eine Gebäudeleittechnik liest die Anlage wie ein gewöhnliches Modbus-TCP-Gerät.

- **Exportkarten** - jeder Prozess **Modbus TCP Server** (Prozesse): seine
  Geräteadresse (Unit ID), wie viele Tags er exportiert, ob Schreibzugriffe von
  außen erlaubt sind, für wen er handelt, seine Anfragen, Ablehnungen und
  Fehler. Ein Problem der Karte (zwei Tags auf einem Register, eine doppelt
  vergebene Unit ID) steht unter seinem Namen.
- **Clients** - wer zuletzt angefragt hat: Adresse, Unit ID, Anfragen.
- **Schreibzugriffe von außen** - jeder Schreibzugriff eines Clients,
  ausgeführt oder abgelehnt, mit Gerät und Wert; eine Ablehnung - mit der
  Modbus-Ausnahme, die der Client erhielt, und dem Grund.

Die Karte ist die Konfiguration des Prozesses: jedes Tag - ein Gerät, eine
Tabelle (Holding- / Input-Register, Coils, digitale Eingänge), das Register,
der Typ (16- / 32-Bit-Ganzzahl oder Float, die Wortreihenfolge) und die
Skalierung. Schreibzugriffe bleiben aus, bis die Karte sie erlaubt und das Tag
als beschreibbar markiert ist; dann geht ein Schreibzugriff als Befehl der
Person, die im Feld **Acts as** des Prozesses steht - mit ihren Rechten, ins
Befehlsprotokoll ("via" der Prozess), durch die verbotenen Zustände und
Verriegelungen. Der Port ist nur auf diesem Rechner erreichbar, solange
`MODBUS_SERVER_BIND` keine Netzwerkadresse nennt.

Das Zahnrad in der Zeile einer Karte öffnet die Einstellungen ihres Prozesses
direkt auf diesem Reiter: die Unit-ID (Gruppe und Node, Ordner, Bus und
Node-ID), Schreibzugriffe an oder aus und die Tags - jeder mit seinem Gerät,
gefunden über einen Teil seines Namens oder des Node-Namens, und seiner
Stelle. Das Formular folgt dem Schema der Prozessart, und dasselbe Schema
prüft, was gespeichert wird. Über den Karten jedes Adapters stehen die
Einstellungen des Dienstes selbst (Port, Broker, Kennung). Sie werden in der
Umgebung festgelegt, in der das System bereitgestellt wird, nicht auf dieser
Seite: Einen Port ins Netz zu öffnen entscheidet, wer die Bereitstellung
verantwortet.

![Der Reiter Schnittstellen, Sparkplug B: der Edge Node am Broker - sein Topic, BIRTH und DATA, seine Befehle](screen:communication-sparkplug)

**Sparkplug B** - dieselbe Anlage in einem MQTT-Unified-Namespace: jeder
Prozess **Sparkplug B Edge Node** ist ein Edge Node
(`spBv1.0/<Gruppe>/.../<Knoten>`), dessen Gerätewerte ein Host wie Ignition
oder HiveMQ ohne jede Einrichtung sieht. Der Knoten meldet jede Metrik mit
Name, Typ und Wert an (BIRTH) und sendet danach nur, was sich ändert (DATA);
bricht die Verbindung ab, meldet der Broker sein Ende (das Will der Sitzung).
Ein Befehl des Hosts (NCMD / DCMD) ist ein Schreibzugriff wie jeder andere -
aus, bis die Karte Befehle erlaubt und die Metrik beschreibbar ist, dann ein
Befehl der Person, für die der Prozess handelt. Ein Host kann die Anmeldung
jederzeit neu anfordern (Node Control/Rebirth). Die Tabelle zeigt das Topic
des Knotens, seine BIRTH- und DATA-Nachrichten und das bdSeq der Sitzung; die
Schreibzugriffe - den Befehl (DCMD / NCMD), das Sparkplug-Gerät und die
Metrik.

![Der Reiter Schnittstellen, OPC UA: der Endpunkt des Servers, der Ordner des Prozesses, die Schreibzugriffe von außen](screen:communication-opcua)

**OPC UA** - die Anlage als OPC-UA-Server (`opc.tcp://<Host>:4840`): jeder
Prozess **OPC UA Server** ist ein Ordner unter Objects / Rasbora, seine Tags
Variablen in Unterordnern (ein "/" im Namen), die Einheit in der
Beschreibung. Ein Client - UaExpert, ein SCADA, ein MES - durchsucht den Baum,
liest die Werte und abonniert sie; eine Änderung erreicht ihn, sobald die
Werte neu gelesen sind. Ein Write wird abgelehnt (BadNotWritable), bis die
Karte Schreibzugriffe erlaubt und das Tag beschreibbar ist; dann geht er als
Befehl der Person, für die der Prozess handelt, und eine Ablehnung kommt als
BadUserAccessDenied (Rechte), BadOutOfRange (der Wert) oder BadInvalidState
(eine Verriegelung) zurück. Der Server läuft ohne Verschlüsselung und ohne
Anmeldung - sein Port bleibt auf diesem Rechner, solange `OPCUA_SERVER_BIND`
kein vertrauenswürdiges Netz nennt.

**Ein Gerät, das nicht antwortet** (DOWN - Geräte, „Antwortet ein Gerät?“),
erreicht jede Schnittstelle in ihrem eigenen Standard, nicht als veralteter
Wert: Der Modbus-TCP-Server antwortet mit der Exception **0B** (Gateway-Zielgerät
antwortet nicht); OPC UA liefert **Bad_CommunicationError** und benachrichtigt
das Abonnement; Sparkplug B veröffentlicht die Metrik als **null**, und ein
Sparkplug-Gerät, dessen Metriken alle nicht antworten, stirbt (**DDEATH**) und
wird neu geboren (**DBIRTH**), sobald eine antwortet; der CANopen-Knoten bricht
den SDO mit **0606 0000h** ab (Zugriff wegen Hardwarefehler fehlgeschlagen).

**CANopen** - in beide Richtungen. Nach innen kann ein Gerät ein Objekt im
Verzeichnis eines CANopen-Knotens sein (der Transport `canopen`): Rasbora
liest und schreibt es per SDO - einen Text über 4 Byte (die Zeilen eines
Displays) segmentiert - auf demselben CAN-Bus wie seine eigenen Knoten,
startet den Knoten (NMT) - auch erneut nach einem Neustart - und überwacht
seinen Heartbeat (700h + Node-ID); einen Wert, den der Knoten von sich aus in
einem TPDO sendet, nimmt es aus dessen letztem Telegramm (`pdo` und
`pdoOffset` des Geräts), ohne eine Anfrage auf dem Bus - ein zu altes
Telegramm ergibt keinen Wert. Die eigenen Knoten der Plattform (der
Kontrollknoten, die Wetterstation, das Aquarienlicht und sein Panel) sind seit
ihrer Firmware 2.0 CANopen-Knoten. Nach außen macht jeder
Prozess **CANopen Device** Rasbora selbst zu einem CANopen-Knoten: seine
Tags als Objekte des Herstellerbereichs (0x2000-0x5FFF), im Betriebszustand
ein TPDO mit ausgewählten Werten, sein Heartbeat - für eine SPS oder den
CANopen-Master einer Maschine, der die **EDS**-Datei des Knotens auf diesem
Reiter herunterlädt. Ein Schreibzugriff des Masters wird abgelehnt (Abort
0x06010002), bis die Karte Schreibzugriffe erlaubt; dann geht er als Befehl
der Person, für die der Prozess handelt. Ein Stack ohne CAN-Schnittstelle
nutzt den Software-Bus (`tcp://can-hub:7000`), wie die Demo.

Etwas funktioniert nicht? Jede Meldung und was zu tun ist: [Fehler und Lösungen](../../../troubleshooting/).
