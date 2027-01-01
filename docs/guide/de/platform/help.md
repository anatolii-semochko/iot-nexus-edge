---
title: "Hilfe in der Oberfläche"
description: "Das „?“ in der Kopfzeile: was diese Seite ist und was jeder Teil bedeutet - im System selbst, ohne Internet."
order: 9
---

Die Bildschirme bleiben aufgeräumt: keine Hinweise neben den Feldern, keine
Rundgänge. Kommt eine Frage auf, drücken Sie das **?** in der Kopfzeile (ein
großes Fenster hat sein eigenes neben dem Titel).

![Die Hilfe ist offen: Die Karte erklärt die Seite, die Punkte zeigen, was sich noch erklären lässt](screen:help)

1. Eine kleine Karte sagt, was die Seite ist und was Sie hier tun können.
2. Auf den Teilen mit einer Erklärung erscheinen Punkte. Klicken Sie darauf -
   die Karte erklärt den Teil, sonst geschieht nichts.
3. **Mehr im Handbuch** öffnet die ganze Seite in einem neuen Tab: Was Sie hier
   offen haben, bleibt, wie es ist. **KI fragen** beginnt eine Unterhaltung über
   diese Seite.
4. Schließen Sie die Karte (Kreuz oder Esc) - die Seite ist wie zuvor.

Auch eine Störung erklärt sich selbst: Öffnen Sie sie in der Liste, und sie sagt,
was geschehen ist und was zu tun ist.

Die Texte stammen aus diesem Handbuch, deshalb gibt es sie ohne Internet und in
Ihrer Sprache. Hier stehen sie alle.

<!-- help: page.dashboard platform/dashboard -->
## Das Dashboard

Alles, worum Sie sich kümmern, als Karten.

- **Eine Karte mit Bild** öffnet ihr Objekt auf der ganzen Seite.
- **Ein Ordner** öffnet die nächste Ebene: Energie, Heizung, Aquarien.
- **Unter den Karten** steht das Gesamtbild.

Sie sehen nur, was Ihre Rolle erlaubt.

<!-- help: dashboard.cards platform/dashboard -->
## Die Karten

Das Bild auf einer Karte lebt: Es zeigt das Objekt, wie es gerade ist. Karten, Reihenfolge und Bilder wählen Sie unter **Service - Konfiguration - Dashboard**.

<!-- help: page.ai ai -->
## Der KI-Assistent

Fragen Sie in eigenen Worten: was passiert, warum, was ist zu tun.

- Er liest Zustände, Diagramme, Protokolle und dieses Handbuch.
- Was er ändern darf, legen seine Befugnisse fest; meist schlägt er vor, und Sie nehmen an.
- Ihre Unterhaltungen bleiben links.

<!-- help: page.nodes platform/devices/nodes -->
## Knoten

Ein Knoten ist eine Platine oder ein Gerät mit mehreren Teilen: ein Regler, ein Zähler, eine Wärmepumpe.

- **Sofort sehen**, wer nicht antwortet.
- **Eine Zeile öffnen** - die Geräte des Knotens und die Unterbrechungen der Verbindung.
- **Ändern** - Name, Gruppe, Foto und Platz auf der Karte.

<!-- help: nodes.list platform/devices/nodes -->
## Der Zustand eines Knotens

Er ergibt sich aus seinen Geräten: Alle antworten - in Ordnung, einige nicht - eine Warnung, keines - ein Fehler. **Simuliert** heißt: Ein Modell spielt den Knoten, echte Hardware steht nicht dahinter.

<!-- help: page.devices platform/devices/devices -->
## Geräte

Jeder Sensor, Schalter und Motor mit seinem Wert in diesem Moment.

- **Finden** - ein Teil des Namens genügt, oder filtern Sie nach Zustand.
- **Von Hand steuern**, wenn Sie dürfen.
- **Eine Zeile öffnen** - Daten, Verbindung, Aufzeichnung.

<!-- help: devices.list platform/devices/devices -->
## Die Zeile eines Geräts

**Auto** - die Prozesse steuern es. **Manuell** - Ihr Wert gilt, bis Sie zu **Auto** zurückkehren.

Ein Wert, der nicht rechtzeitig kam, ist hervorgehoben. **Fehler** heißt, das Gerät antwortet nicht; der Grund steht in der Zeile.

<!-- help: page.simulator platform/devices/simulator -->
## Der Simulator

Probieren Sie alles ohne Hardware aus: Ändern Sie einen Sensorwert, schalten Sie eine Störung ein und sehen Sie, wie die Prozesse reagieren. Hier wird nichts Echtes geschaltet.

<!-- help: page.library platform/configuration/library -->
## Die Bibliothek

Fertige Beschreibungen von Geräten, Knoten und Prozessen.

- **Öffnen** - was es ist, was es braucht, welche echten Modelle es gibt.
- **Hinzufügen** - mit der Taste in der Zeile.

Ein neuer Knoten ist zuerst simuliert, so können Sie vor der Verdrahtung alles prüfen.

<!-- help: page.processes platform/processes -->
## Prozesse

Ein Prozess erledigt die Arbeit: Er hält die Temperatur, lädt die Batterien, überwacht die Verbindung.

- **Eine Zeile öffnen** - was er gerade tut.
- **Starten oder anhalten**, wenn Sie dürfen.
- **Die erste Taste** der Zeile öffnet die Einstellungen.

<!-- help: processes.tabs platform/processes -->
## Die Reiter

**Dashboard** - die Zusammenfassungen. **Steuerbar** - diese starten und stoppen Menschen. **Dauerhaft** - die eigenen des Systems, sie laufen immer. **Einstellungen** - Meldungen, Töne und Aufzeichnung für alle.

<!-- help: page.communication platform/devices/communication -->
## Kommunikation

Wie das System mit der Technik spricht.

- **Ein Gerät schweigt?** Beginnen Sie mit **Busse**: Auf welcher Leitung gibt es Fehler?
- **Sendet es überhaupt?** **Frames** zeigt den Austausch selbst.
- **Ein anderes System liest mit?** Sehen Sie unter **Schnittstellen** nach.

<!-- help: communication.tabs platform/devices/communication -->
## Die Reiter

**Busse** - die Leitungen und ihre Geräte. **Frames** - jede Anfrage und Antwort. **Ereignisse** - die Werte, wie sie eintreffen. **Schnittstellen** - was SCADA und andere Systeme von hier lesen.

<!-- help: page.logs platform/logs/logs -->
## Protokolle

Was geschah, wann und durch wen. Wählen Sie einen Reiter und grenzen Sie dann nach Datum, Objekt oder einem Teil des Textes ein.

<!-- help: logs.tabs platform/logs/logs -->
## Die Reiter

**Befehle** - wer was geschaltet hat: ein Mensch, ein Prozess oder die KI. **Geräte** - die aufgezeichneten Werte. **Meldungen** - Warnungen und Fehler. **KI-Vorschläge** - was die KI vorschlug und was Menschen entschieden.

<!-- help: page.notifications platform/notifications -->
## Benachrichtigungen

Störungen, die einen Menschen brauchen, und wie Sie davon erfahren.

- **Störungen jetzt** - übernehmen Sie eine, und die anderen sehen es.
- **Was ich erfahren will** - per E-Mail, über Telegram oder gar nicht, worüber und zu welchen Zeiten.

<!-- help: page.users platform/configuration/users -->
## Benutzer

Wer sich anmeldet und was er darf.

- **Benutzer** - die Menschen und ihre Rollen.
- **Rollen** - was jede Rolle sieht, steuert und einstellt.
- **Gast** - was ohne Anmeldung zu sehen ist.

Jemand ist gegangen? Deaktivieren Sie das Konto: Der Name bleibt in den Protokollen.

<!-- help: page.service platform/configuration/service -->
## Service

Die Einstellungen des Systems selbst.

- **Konfiguration** - Dashboard, KI, Benachrichtigungen.
- **Datenbank** - den Zustand speichern und sehen, was Platz braucht.
- **Befehle** - den Rechner neu starten oder ausschalten.

<!-- help: service.states platform/configuration/service/database -->
## Gespeicherte Zustände

Ein Zustand ist die ganze Konfiguration dieses Moments: Geräte, Prozesse, Rollen, Dashboard. Speichern Sie einen vor jeder größeren Änderung.

**Anwenden** holt diese Konfiguration zurück. Messwerte und Protokolle bleiben. Was seitdem dazukam, wird entfernt.

<!-- help: popup.process platform/processes -->
## Die Einstellungen eines Prozesses

Alles zum Prozess, zusammen gespeichert: wo er erscheint, wer seine Meldungen hört und seine eigenen Einstellungen. Hat ihn inzwischen jemand geändert, wird Ihr Speichern abgelehnt, und nichts geht verloren.

<!-- help: popup.device platform/devices/devices -->
## Die Einstellungen eines Geräts

**Verbindung** - simuliert oder echt; beim echten Bus und Adresse. Eine falsche Adresse wird sofort abgelehnt, mit Begründung.

Bevor Sie die Verbindung eines laufenden Motors oder Ventils ändern, bringen Sie es in einen sicheren Zustand.

<!-- help: popup.node platform/devices/nodes -->
## Die Einstellungen eines Knotens

Name, Gruppe, woran er angeschlossen ist, das Modell des echten Geräts, sein Foto und sein Platz auf der Karte. Foto und Karte erscheinen dann im Fenster des Geräts.

<!-- help: popup.unit platform/common -->
## Das Fenster eines Geräts

Ein Gerät: seine Werte jetzt und seine Diagramme; auf den anderen Reitern die Daten des Modells, das Foto des echten und die Karte. Zeigen Sie im Diagramm auf eine Stelle, um den Wert zu lesen.

<!-- help: popup.bus platform/devices/communication -->
## Die Einstellungen eines Busses

Name und Daten der Leitung: Geschwindigkeit, Parität, Adresse. Sie müssen mit denen der Geräte an dieser Leitung übereinstimmen, sonst antwortet niemand.

<!-- help: energy.overview modules/energy -->
## Energie auf einen Blick

Woher die Energie gerade kommt und wohin sie geht. Die Pfeile zeigen die Richtung: von Sonne und Wind, aus dem Netz oder hinein, in die Batterien oder heraus.

Klicken Sie auf einen Block für Einzelheiten und Diagramme.

<!-- help: energy.field modules/energy -->
## Das Energiefeld

Jedes Modul, Windrad, jede Batterie und jeder Zähler des Standorts.

- **Auf ein Gerät klicken** - Leistung, Diagramme, Modell und Standort.
- **Die Betriebsart** - Auto folgt Preisen und Überschuss, Manuell hält Ihre Leistung, Insel trennt den Standort vom Netz.

<!-- help: energy.batteries modules/energy -->
## Die Batterien

Die Ladung jeder Batterie und was sie gerade tut. **Klicken Sie auf eine**, um ihren Zustand zu sehen: Zyklen, echte Kapazität und Zeit bis zum Austausch.

Wie sie sich die Arbeit teilen - gleichmäßig, nach Verschleiß oder anders -, wählen Sie im Fenster des ganzen Speichers.

<!-- help: energy.ledger modules/energy/ledger -->
## Energy Ledger

Was die Energie kostet und wie Sie weniger zahlen.

- **Plan** - wann in den nächsten Stunden gekauft, geladen und verkauft wird, nach Preisen und Wetter.
- **Journal** - was ausgegeben und gespart wurde.
- **Mieter** - was jeder verbraucht hat und zahlen soll.

<!-- help: heating.overview modules/heating -->
## Heizung auf einen Blick

Alle Gebäude zusammen: Wärme aus der Luft und Strom, Speicher, Räume. Klicken Sie auf einen Block für die Zahlen jedes Gebäudes.

<!-- help: heating.system modules/heating -->
## Ein Heizsystem

Von links nach rechts, wie die Wärme fließt: Wärmepumpen, Speicher, Räume.

Klicken Sie auf eine Pumpe, einen Speicher oder einen Raum, um ihn zu sehen und, wenn Sie dürfen, die Temperatur einzustellen. Im Sommer kühlt dasselbe System.

<!-- help: heating.plan modules/heating -->
## Der Heizplan

Wann vorausgeheizt wird, solange die Energie billig ist, und wann gewartet. Oben steht, was der Plan spart. Das Diagramm zeigt Preis und Wärme Stunde für Stunde, **Der Plan in Worten** sagt dasselbe in Sätzen.

Der eingestellte Komfort geht immer vor.

<!-- help: energy.meter modules/energy -->
## Ein Stromzähler

Was dieser Raum oder Bereich gerade verbraucht, der Verbrauch von heute und seine Kosten. Das Diagramm zeigt, wann; zeigen Sie darauf, um einen Wert zu lesen.

<!-- help: heating.room modules/heating -->
## Die Heizung eines Raums

Die Temperatur im Raum und die eingestellte. Ändern Sie die eingestellte, wenn Sie dürfen; die Wärme bringt das System selbst. Darunter steht, was heute dafür nötig war.

<!-- help: resources platform/processes -->
## Der Ressourcenmonitor

Wie es dem Rechner selbst geht: Prozessor, Speicher, Festplatte, Temperatur. Bleibt etwas lange nahe am Limit, sehen Sie unter **Service - Datenbank** nach oder geben Sie dem System einen stärkeren Rechner.

<!-- help: weather modules/weather -->
## Das Wetter

Die Messwerte der Station und die Vorhersage. Klicken Sie auf ein Bild, um sein Diagramm zu öffnen.

Das ganze System nutzt sie: wie viel Sonne und Wind liefern, wie viel Wärme nötig wird.

<!-- help: metalshop modules/factory -->
## Die Metallwerkstatt

Die Werkstatt, wie sie gerade arbeitet. Klicken Sie auf einen Bereich: Maschinen, Werte und was Menschen dort tun können. Unter dem Plan stehen die Chargen in Arbeit und wo jede gerade ist.
