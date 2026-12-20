---
title: "Geräte"
description: "Die Geräte - Werte, Modi, Simulation, Protokollierung und Heartbeat-Kontrolle."
order: 2
---

![Die Seite „Geräte“](screen:devices)

Jedes Gerät mit Knoten, Typ, Wert und Messzeit; überfällige Werte sind
hervorgehoben. Ein physisches Gerät, das nicht antwortet (der Bus ist aus,
ein Timeout), steht ebenfalls auf **Fehler**: Den Grund zeigt der Status beim
Überfahren und die Registerkarte „Wert“ der Zeile (**Lesefehler**); das
nächste gelungene Lesen hebt ihn auf.

- **Der Wert** - live (ohne Neuladen); die Einheiten; bei einem steuerbaren
  Gerät - sein manueller Wert oder Befehl.
- **Auto / Manuell** - eine Ressource folgt den Prozessen (Auto) oder dem
  Wert einer Person (Manuell); Sicherheitsregeln lehnen eine verbotene
  Kombination ab.
- **Die Zeile** - aufklappen für die Details (Backend, EdgeX-Name und -Status,
  Fähigkeiten, erstellt), die Werteinstellungen, die Medien (die Bilder einer
  Kamera), Datenprotokollierung und Heartbeat-Kontrolle.
- **Simuliert** - der Wert eines simulierten Geräts lässt sich direkt setzen.
- **Gruppen** - Gerätegruppen für die betriebliche Sicht.

![Ein aufgeklapptes Gerät - Informationen und Einstellungen](screen:devices-expanded)

## Die Einstellungen eines Geräts

Die Einstellungsschaltfläche der Zeile:

- **Name**; **Knoten** - der Knoten, zu dem es gehört (oder keiner - ein
  eigenständiges Gerät);
- **Verbindung** - virtuell oder physisch, bei einem physischen sein Transport
  und seine Adresse (unten);
- **Physische ID** - seine Adresse am Bus oder in EdgeX, für das echte Gerät;
- **Gerätegruppen** - die betrieblichen Gruppen, in denen es ist;
- **Hintergrundfarbe bei Aktivität** - wie seine Zeile und Kachel aufleuchten,
  wenn es an ist;
- **Simulieren** - ob die Simulation dieses Gerät spielt.

Das Gerät einer Kamera hat die Registerkarte **Medien**: das neueste Bild, die
gespeicherten, **Bild hochladen** und **Bild löschen** (samt allem, was dazu
gespeichert ist).

## Die Verbindung - virtuell oder physisch

Ein Gerät ist **virtuell** - die Simulation spielt es - oder **physisch**: ein
echtes Gerät an einem Transport des Gerätedienstes. Die Verbindung legt man
beim Hinzufügen fest (Bibliothek -> der Gerätetyp -> **Gerät hinzufügen**)
und ändert sie in seinen Einstellungen.

![Gerät hinzufügen - ein Leistungszähler an Modbus TCP: der Transport, seine Adresse und wo der Wert liegt](screen:device-add-physical)

- **Transport** - Modbus, CAN, CANopen oder MQTT; das Formular zeigt nur
  dessen Felder. Modbus: der Modus (tcp - Host und Port; rtu - die serielle
  Schnittstelle, ihre Geschwindigkeit und das Rahmenformat) und die Unit-ID.
  CAN: der Bus (bekannte werden vorgeschlagen), die CAN-ID, der Byte-Offset,
  das Frame-Präfix. CANopen: der Bus und die Node-ID. MQTT: Knoten und Gerät
  im Topic.
- **Wo der Wert liegt** - Modbus: Tabelle, Registeradresse, Werttyp,
  Wortreihenfolge, Skalierung und Offset; CANopen: Index, Subindex, Datentyp.
  Meist kennt das schon der Gerätetyp - ein leeres Feld übernimmt seine
  Angabe.
- **Beim Speichern geprüft** - ein falscher Wert (ein unbekannter Modus, ein
  fehlendes Register) wird sofort mit Begründung abgelehnt, nicht erst beim
  ersten Lesen.

![Die Einstellungen eines physischen Geräts - die Leistung des Netzzählers an Modbus TCP](screen:device-connection)

Die Verbindung eines Geräts im Betrieb zu ändern ist ein Schritt der
Inbetriebnahme, kein Schalter: Das Gerät nutzt sie ab dem nächsten Lesen,
ohne Neustart, und der bisherige Wert wird nicht übernommen - einen laufenden
Aktor vorher in einen sicheren Zustand bringen. Einen ganzen Knoten schaltet
man auf der Seite „Knoten“ zwischen echtem Gerät und Simulation um
(**physisch / simuliert**). Die Verbindung sehen und ändern darf, wer Geräte
registrieren darf - sie nennt Hosts und Busse.
