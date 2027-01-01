---
title: "Fehler und Lösungen"
description: "Was die Meldungen von Rasbora bedeuten und was zu tun ist: Start, Anmeldung, Modbus, CANopen und MQTT, Befehle, KI-Assistent."
---

Eigene Fehlernummern hat Rasbora nicht: Eine Meldung sagt in Worten, was passiert ist. Nummern wie
`SDO abort 0x06020000` stammen aus den Protokollen und werden hier ebenfalls erklärt. Kopieren Sie einen Teil Ihrer
Meldung in die Suche auf dieser Seite.

## Wo Sie zuerst nachsehen

- **Es startet nicht** - `make ps` zeigt, welcher Dienst nicht läuft, `make logs`, warum.
- **Ein Gerät schweigt** - [Kommunikation](../platform/devices/communication/) -> **Busse**: der letzte Fehler jeder
  Leitung mit Uhrzeit; **Frames**: was genau gefragt und geantwortet wurde.
- **Ein Befehl blieb ohne Wirkung** - [Protokolle](../platform/logs/logs/): wer ihn wann gesendet hat und was daraus
  wurde.

Wie eine Warnung entsteht, wer davon erfährt und wann sie verschwindet, zeigt das Schema
[Das Leben eines Alarms](https://rasbora.org/de/engineers/data-flow/#alarm).

## Start

| Meldung | Was sie bedeutet und was zu tun ist |
|---|---|
| `Port 8080 is taken by another program` | Die Meldung nennt die Einstellung. Tragen Sie dort in `.env` eine andere Zahl ein, etwa `UI_PORT=8090`, und starten Sie `make up-all` erneut |
| `Not ready after 180 seconds` | `make ps` zeigt, welcher Dienst nicht läuft, `make logs`, warum. Auf einem langsamen Computer dauert der erste Start manchmal einfach länger: Öffnen Sie die Seite eine Minute später |
| `Cannot connect to the Docker daemon` | Docker ist installiert, läuft aber nicht: `sudo systemctl start docker` |
| `permission denied`, `docker.sock` | Ihr Benutzer darf Docker noch nicht verwenden: `sudo usermod -aG docker $USER`, dann ab- und wieder anmelden |
| `docker: 'compose' is not a docker command` | Das Plugin Compose v2 fehlt: [so installieren Sie es](https://docs.docker.com/compose/install/) |
| `no space left on device` | Die Festplatte ist voll; `docker system df` zeigt, was Docker belegt |
| `SERVICE_API_TOKEN is empty` | An diesem Schlüssel erkennen sich die Dienste. Tragen Sie in `.env` eine lange zufällige Zeichenfolge ein: `openssl rand -hex 32` erzeugt sie |
| `Missing required environment variable: …` | Ihre `.env` ist älter als der Kern. Übernehmen Sie die genannte Zeile aus `.env.example` in `.env` und starten Sie neu |

## Anmeldung und Rechte

| Meldung | Was sie bedeutet und was zu tun ist |
|---|---|
| 502 | Die API startet noch: Warten Sie einige Sekunden. Bleibt es dabei, nennt `make logs` den Grund |
| `invalid username or password` | Die erste Anmeldung: `admin` mit `ADMIN_DEFAULT_PASSWORD` aus `.env`. Bei einem deaktivierten Konto lautet die Meldung genauso - mit Absicht, damit niemand herausfindet, welche Konten es gibt |
| `too many sign-in attempts - try again later` | Fünf falsche Passwörter in 15 Minuten: Warten Sie und versuchen Sie es erneut. Die Grenzen stehen in `.env`: `LOGIN_MAX_FAILURES` und `LOGIN_WINDOW_MINUTES` |
| `the session is over - sign in again` | Die Sitzung wurde beendet. Melden Sie sich neu an, auf dem Server geht nichts verloren |
| `forbidden` | Ihre Rolle erlaubt diese Aktion nicht. Erweitern kann sie, wer die Benutzer verwaltet: [Zugriff](../platform/configuration/users/) |
| `sign in to change this` | Ein Gast darf nur ansehen. Melden Sie sich mit einem eigenen Konto an, um etwas zu ändern |
| `The browser translated the page and the interface lost its place` | Schalten Sie die Übersetzung des Browsers für diese Seite aus und wählen Sie die Sprache oben in der Oberfläche |

## Modbus

Der Text steht unter Kommunikation -> Busse, im Frame-Monitor und im Log des device-service. Eine Ausnahme ist eine gute Nachricht: Das Gerät lebt und hat geantwortet.

| Meldung | Was sie bedeutet und was zu tun ist |
|---|---|
| `request timed out` | Niemand hat geantwortet. Bei RS-485: Geräteadresse, Geschwindigkeit und Parität, dann vertauschte Adern A und B, dann die Abschlusswiderstände. Bei TCP: Adresse, Port 502, Firewall. Ein langsames Gerät braucht in den Einstellungen des Busses ein längeres Timeout |
| `bad crc`, `short frame` | Etwas kam an, aber beschädigt: meist eine andere Geschwindigkeit oder Parität, zwei Geräte mit derselben Adresse oder eine Leitung ohne Abschlusswiderstände |
| `illegal function` (01) | Das Gerät kennt diese Art der Anfrage nicht. Oft ist ein Holding-Register in Wahrheit ein Input-Register oder umgekehrt |
| `illegal data address` (02) | Dieses Register gibt es nicht. Vergleichen Sie mit der Tabelle des Herstellers: Viele zählen ab 1, das Protokoll ab 0 - versuchen Sie es mit eins weniger |
| `illegal data value` (03) | Das Gerät lehnt den Wert oder die Anzahl der Register in einer Anfrage ab. Prüfen Sie Bereich und Skalierung |
| `server device failure` (04) | Das Gerät meldet eine eigene Störung: Sehen Sie auf seine Anzeige und in die Anleitung |
| `server device busy` (06) | Es ist mit etwas Längerem beschäftigt. Eine Pause zwischen den Anfragen in den Einstellungen des Busses hilft |
| `gateway target device failed to respond` (0B), `gateway path unavailable` (0A) | Der Ethernet-Umsetzer hat geantwortet, das Gerät dahinter nicht. Prüfen Sie die RS-485-Seite: Adresse, Geschwindigkeit, Adern |
| `the input table is read-only` | Input-Register und diskrete Eingänge lassen sich bei keinem Gerät schreiben. Suchen Sie für den Befehl das Holding-Register oder die Coil |
| `open: … no such file or directory` | Der Dienst sieht die serielle Schnittstelle nicht. Ihren Namen zeigt `ls /dev/ttyUSB*` auf dem Computer; dieselbe Schnittstelle muss an den Container `device-service` übergeben werden (`devices:` in Ihrer Compose-Datei) |

## CAN und CANopen

| Meldung | Was sie bedeutet und was zu tun ist |
|---|---|
| `lookup CAN interface "can0"` | Der Dienst sieht den Adapter nicht. Prüfen Sie auf dem Computer `ip link show can0`; ist er da, schalten Sie ihn ein: `sudo ip link set can0 up type can bitrate 500000` (die Geschwindigkeit Ihres Busses). Auch der Container `device-service` muss ihn sehen; nach einem Neustart des Containers ist er erneut zu übergeben |
| `write CAN frame: no such device or address` | Die Schnittstelle ist weg: Der Adapter wurde abgezogen, oder der Container `device-service` wurde neu gestartet und `can0` ging an den Computer zurück. Nach dem Wiedereinstecken öffnet der Dienst sie selbst; nach einem Neustart übergeben Sie `can0` erneut an den Container |
| `can0` fehlt nach einem Neustart des Computers | `ip link set` gilt nur bis zum nächsten Neustart. Dauerhaft wird es mit einer `systemd-networkd`-Datei für `can0` samt Geschwindigkeit |
| `no data received yet for CAN ID …` | Noch kein Frame mit dieser Nummer. Sehen Sie im Frame-Monitor nach, was ankommt: Eine andere ID heißt andere Knotenadresse, Stille heißt Geschwindigkeit, Adern oder die beiden 120-Ω-Abschlusswiderstände |
| `no answer on 0x58A within …` | Der CANopen-Knoten hat nicht geantwortet. Seine Adresse ist die Nummer minus 0x580: Vergleichen Sie sie mit den Schaltern oder Einstellungen des Knotens |
| `no TPDO … from node … within …` | Der Knoten sendet diesen Wert nicht von selbst. Er ist nicht gestartet (NMT), oder dieses TPDO ist in ihm abgeschaltet. Lesen über SDO, ohne `pdo`, geht trotzdem |
| `SDO abort 0x06020000: the object does not exist`, `0x06090011: the subindex does not exist` | Der Knoten hat geantwortet: Ein solches Objekt hat er nicht. Vergleichen Sie Index und Subindex mit der EDS-Datei des Herstellers |
| `SDO abort 0x06010002: the object is read-only` | Ein Messwert lässt sich nicht schreiben. Suchen Sie für den Befehl das Objekt mit dem Sollwert |
| `SDO abort 0x06070010: data type does not match (length)` | Der Typ in der Beschreibung hat eine andere Länge: etwa `int32`, wo der Knoten `int16` führt |
| `SDO abort 0x06090030: value range exceeded` | Der Wert liegt außerhalb dessen, was der Knoten zulässt. Prüfen Sie Einheit und Skalierung: 25,0 °C wird oft als 250 geschrieben |
| `SDO abort 0x08000022: data cannot be transferred - the device's state` | Richtiges Objekt, falscher Zeitpunkt: Der Antrieb läuft oder ist noch nicht freigegeben. In welchem Zustand er den Wert annimmt, steht in der Anleitung |

## MQTT und Netzwerkknoten

| Meldung | Was sie bedeutet und was zu tun ist |
|---|---|
| `MQTT transport: not connected to …` | Der Broker ist nicht erreichbar. Läuft `device-mqtt-broker` laut `make ps`? Bei einem eigenen Broker: Stimmt die Adresse? |
| `no data received yet on …` | Der Knoten hat in dieses Topic noch nichts geschrieben. In der Meldung steht genau das erwartete Topic: Vergleichen Sie es Zeichen für Zeichen mit dem, was der Knoten sendet |
| `invalid Bool payload`, `invalid Float32 payload` | Das Topic stimmt, der Inhalt nicht: Erwartet wird der reine Wert, etwa `23.5` oder `true`, ohne Einheit und ohne JSON darum |
| `MQTT topic … is already bound to device …` | Zwei Geräte teilen sich ein Topic. Geben Sie einem von ihnen einen anderen Knoten oder eine andere Rolle |

## Befehle, Prozesse, Einstellungen

| Meldung | Was sie bedeutet und was zu tun ist |
|---|---|
| `forbidden state` | Eine Sicherheitsregel hat den Befehl gestoppt: etwa zwei Relais, die nie gleichzeitig ein sein dürfen. Der Grund daneben nennt die Regel. Das ist Schutz, kein Defekt |
| `EdgeX rejected the write` | Der Befehl kam bis zum Gateway, doch das Gerät hat ihn nicht angenommen. Der Grund daneben ist der Fehler des Busses: Suchen Sie ihn in den Tabellen oben |
| Ein Gerät folgt seinem Prozess nicht | Vermutlich steht es auf MANUAL: Die Hand des Menschen geht vor, der Prozess wartet. Stellen Sie es unter **Geräte** zurück auf AUTO |
| `… was changed by … - reload and edit again` | Während Sie bearbeitet haben, hat jemand dieselben Einstellungen gespeichert. Laden Sie neu, sehen Sie sich die Änderung an und tragen Sie dann Ihre ein: So wird keine Arbeit überschrieben |
| `invalid config: …` | Ein Wert liegt außerhalb der Grenzen des Pakets. Feld und Grenze stehen nach dem Doppelpunkt |
| `Pending restart` | Der Prozess ist da, sein Code noch nicht geladen. Pakete werden beim Start gelesen: Prüfen Sie, ob der Ordner des Pakets im Projekt liegt, dann `make up-all` |
| `the process acts for no one` | Ein Prozess, der Befehle von außen annimmt, braucht eine Person, in deren Namen er handelt. Füllen Sie in seinen Einstellungen das Feld **Handelt als** aus |
| `… altert schneller als die anderen`, `… verliert mehr als die anderen` | Eine Batterie speichert deutlich weniger als die übrigen oder gibt weniger zurück. Vergleichen Sie sie in der Energieszene unter **Verschleiß und Nutzung**: Vielleicht steht sie wärmer oder hat ein schwaches Modul. Mit **Schwache schonen** arbeitet sie weniger |
| `… der Kapazität - Austausch fällig` | Die Batterie ist bis zur Grenze aus den Einstellungen (70 %) verschlissen. Sie arbeitet noch, speichert aber weniger: Planen Sie den Austausch |
| `… zu heiß, so altert sie schneller` | Die Batterie ist wärmer als 45 °C. Prüfen Sie die Lüftung und was daneben steht |

## Keine Meldung, aber etwas stimmt nicht

Diese Fälle stammen aus unserer eigenen Arbeit an Rasbora.

| Meldung | Was sie bedeutet und was zu tun ist |
|---|---|
| Die Werte ändern sich, die Platine tut nichts | Der Knoten ist noch simuliert: Die Befehle gehen an seinen virtuellen Zwilling, nicht auf die Leitung. Schalten Sie ihn unter **Knoten** auf echt um |
| Zeitpläne laufen um ein, zwei Stunden versetzt | Die Container laufen in einer anderen Zeitzone. Setzen Sie `TZ` in `.env`, zum Beispiel `TZ=Europe/Berlin`, und starten Sie `make up-all` |
| Kein Gerät hat einen Wert, im Log der API steht `ECONNREFUSED` | In `.env` wurde ein interner Port geändert. Über `EDGEX_…_PORT` finden sich die Dienste: Lassen Sie diese Werte wie in `.env.example`. Ports für Ihren Computer haben `_HOST_PORT` im Namen |
| Sie haben die Profildatei eines Geräts geändert, aber nichts passiert | Das Gateway liest die Datei nur einmal, beim Registrieren des Geräts; danach steht in seinem Log `using the existing one`. Aktualisieren Sie das registrierte Profil in EdgeX (core-metadata) |

## Eigene Platine

| Meldung | Was sie bedeutet und was zu tun ist |
|---|---|
| Ein ESP32 startet neu, sobald WLAN angeht | Die Versorgung bricht kurz ein (Brownout). Nehmen Sie 5 V aus einer Quelle mit mindestens 1 A und setzen Sie einen Kondensator mit 470-1000 µF neben die Versorgungspins |
| Der Computer erkennt ein Blue Pill über USB nicht | Viele günstige Platinen haben einen falschen Widerstand an der USB-Leitung (PA12). Flashen Sie über einen ST-Link: Das hängt nicht von USB ab |
| `'CAN_HandleTypeDef' was not declared` | Im STM32-Build ist CAN standardmäßig aus. Ergänzen Sie `-D HAL_CAN_MODULE_ENABLED` in den `build_flags` der `platformio.ini` |

## KI-Assistent

| Meldung | Was sie bedeutet und was zu tun ist |
|---|---|
| `the assistant is off for …` | Es ist kein Sprachmodell verbunden. Service -> Config -> AI: [Verbindungen](../ai/connections/) |
| `AI_SECRETS_KEY is not set in .env` | Der Schlüssel des Modells wird verschlüsselt gespeichert, und dafür fehlt der Schlüssel. Tragen Sie die Ausgabe von `openssl rand -hex 32` ein und starten Sie neu. Bewahren Sie den Wert auf: Ohne ihn sind die gespeicherten Schlüssel nicht lesbar |
| `…: 401` vom Anbieter des Modells | Der Anbieter akzeptiert den Schlüssel nicht: unvollständig kopiert oder widerrufen. Tragen Sie in der Verbindung einen neuen ein |
| `…: 429` vom Anbieter des Modells | Die Grenze des Anbieters ist erreicht oder das Guthaben dort aufgebraucht. Rasbora hat die Anfrage bereits wiederholt; sehen Sie in Ihrem Konto beim Anbieter nach |
| `the connection's daily token limit … is reached`, `your daily AI tokens … are used up` | Diese Grenze haben Sie oder Ihr Administrator gesetzt. Morgen beginnt sie von vorn; ändern lässt sie sich in der Verbindung oder im Konto der Person |
| `outside the limits set for the AI: …` | Die KI wollte mehr, als Sie ihr erlauben. Geändert wurde nichts. Ist der Vorschlag sinnvoll, kann ein Mensch die Änderung selbst vornehmen |
| `the proposal has expired - ask for a new one` | Ein Befehl wartet 15 Minuten, eine Änderung der Einstellungen einen Tag. Danach kann die Lage anders sein: Fragen Sie erneut |
| `the readings have changed since the proposal` | Die Werte, auf denen der Rat beruhte, sind inzwischen andere. Die Karte zeigt welche: Entscheiden Sie neu |
| `a valid MCP token is required` | Ein externer Agent kam ohne oder mit einem alten Token. Einen neuen gibt es unter Service -> Config -> AI -> MCP access |

## Ihre Meldung fehlt?

[Schreiben Sie auf GitHub](https://github.com/anatolii-semochko/rasbora/issues/new/choose): die Meldung, was Sie davor
getan haben und die letzten Zeilen von `make logs`. Entfernen Sie vorher Passwörter und Schlüssel. Die Antwort kommt auf
diese Seite, damit der Nächste sie hier findet.
