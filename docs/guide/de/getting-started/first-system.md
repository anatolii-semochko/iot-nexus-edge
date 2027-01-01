---
title: "Ihr erstes System"
description: "Schritt für Schritt vom leeren Rechner zu einer Seite mit aktuellem Wetter - ohne Hardware, ohne Code."
---

Am Ende dieser Seite läuft Rasbora auf Ihrem eigenen Rechner, und das Dashboard
zeigt das Wetter Ihres Ortes, jetzt und für die nächsten Tage. Sie brauchen
keinen Sensor und schreiben keinen Code.

![Das Ergebnis: die Wetterszene auf Ihrem eigenen Dashboard](screen:first-result)

## 1. Was Sie brauchen

- Einen Rechner mit Linux - Laptop, Server oder ein Gerät wie der Raspberry Pi;
- Docker mit Compose v2, `git` und `make`;
- Internet - für die Images und die Prognose. Die laufende Plattform belegt
  etwas mehr als 1 GB Arbeitsspeicher.

Prüfen Sie, ob Docker antwortet: `docker compose version` zeigt eine Version.

## 2. Starten

```
git clone https://github.com/anatolii-semochko/rasbora.git
cd rasbora
make up-all
```

Beim ersten Mal wird alles geladen und gebaut, das dauert einige Minuten;
spätere Starts dauern Sekunden. Der erste Start legt auch die
Einstellungsdatei `.env` mit zufälligen Passwörtern und Schlüsseln an - Ihren
eigenen, nicht denen aus dem Beispiel.

Sobald alles antwortet, meldet der Befehl:

```
Waiting for the services...

Rasbora is ready: http://localhost:8080
Sign in: admin; the first password - ADMIN_DEFAULT_PASSWORD in .env
```

## 3. Anmelden

Öffnen Sie `http://localhost:8080` im Browser. Der Benutzername ist `admin`;
das Passwort wurde für Sie erzeugt, dieser Befehl zeigt es:

```
grep ADMIN_DEFAULT_PASSWORD .env
```

![Die Anmeldeseite](screen:login)

Das Dashboard ist noch leer - die nächsten Schritte füllen es.

![Eine neue Installation: noch nichts auf dem Dashboard](screen:first-dashboard)

## 4. Einen Prozess hinzufügen

Ein Prozess ist der Teil, der die Arbeit macht. Der für das Wetter liegt schon
in der Bibliothek:

1. **Bibliothek** im Menü -> **Prozesse**, `weather` in die Suche eingeben.
2. In der Zeile **Weather Control** auf **Prozess hinzufügen** klicken.
3. Die Gruppe **System** wählen, den Rest lassen, **Erstellen**.

![Das ausgefüllte Formular](screen:first-process)

## 5. Den Ort angeben

1. **Prozesse** im Menü -> die Zeile **Weather Control** -> das Zahnrad.
2. Die Registerkarte **Konfiguration** -> die Prognose: Breite, Länge und Name
   Ihres Ortes. Die Koordinaten eines Punktes zeigt jede Karte.
3. **Speichern**. Der Server holt die Prognose innerhalb weniger Sekunden.

![Die Einstellungen mit eingetragenem Ort](screen:first-settings)

## 6. Auf das Dashboard bringen

1. **Service** im Menü -> **Konfiguration** -> **Dashboard** -> **+ Komponente**.
2. Der Titel - Wetter; angezeigt wird - Weather - Weather Control.
3. **Hinzufügen**.

![Die neue Karte](screen:first-card)

Öffnen Sie das **Dashboard**: das Wetter ist da, wie auf dem ersten Bild. Es ist
dieselbe Szene wie in der öffentlichen Demo, und mit derselben Prognose planen
die Module für Energie und Heizung.

## Wenn etwas nicht geht

| Was Sie sehen | Was zu tun ist |
|---|---|
| `Port 8080 is taken by another program` beim Start | Ein anderes Programm belegt den Port; die Meldung nennt die Einstellung. Tragen Sie in `.env` eine andere Zahl ein, zum Beispiel `UI_PORT=8090`, und führen Sie `make up-all` erneut aus. Die Adresse der Seite ändert sich mit |
| `Not ready after 180 seconds` | `make ps` zeigt, welcher Dienst nicht läuft, `make logs`, warum |
| `permission denied` mit `docker.sock` | Ihr Benutzer darf Docker noch nicht verwenden: `sudo usermod -aG docker $USER`, dann ab- und wieder anmelden |
| `docker: 'compose' is not a docker command` | Das Plugin Compose v2 fehlt: [so wird es installiert](https://docs.docker.com/compose/install/) |
| `no space left on device` | Die Festplatte ist voll; `docker system df` zeigt, was Docker belegt |
| Die Seite öffnet sich, die Anmeldung meldet 502 | Die API startet noch - einige Sekunden warten. Bleibt es dabei, nennt `make logs` den Grund |
| Striche statt Wetter | Die Koordinaten fehlen oder der Server hat kein Internet; **Aktualisieren** auf der Szene fragt erneut ab |

Etwas funktioniert nicht? Jede Meldung und was zu tun ist: [Fehler und Lösungen](../../troubleshooting/).

Etwas anderes? [Schreiben Sie auf GitHub](https://github.com/anatolii-semochko/rasbora/issues/new/choose) und fügen Sie die
letzten Zeilen des Befehls und die Ausgabe von `make ps` bei. Ein misslungener erster Start ist ein Fehler, den wir beheben.

`make down-all` hält alles an; die Daten bleiben bis zum nächsten `make up-all`.

## Wie es weitergeht

- [Ihre Ausrüstung](../your-equipment/) - dieselben Schritte für eine echte
  Maschine: ein Knoten, seine Geräte, ein Prozess, zuerst in der Simulation.
- [Ein Gerät hinzufügen](../../adding-devices/) - ein Sensor an Modbus, CAN oder
  MQTT.
- [Erweitern](../../extending/) - ein eigenes Projekt mit eigenen Paketen.
- Eine Frage, ein Fehler, eine Idee - die
  [Issues auf GitHub](https://github.com/anatolii-semochko/rasbora/issues).
