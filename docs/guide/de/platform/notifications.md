---
title: "Benachrichtigungen"
description: "Die Zentrale in der Kopfzeile, die Liste der Störungen und Nachrichten per E-Mail, Telegram oder Webhook."
order: 5
---

![Die Benachrichtigungszentrale](screen:notifications)

Die drei Symbole der Kopfzeile zählen neue Meldungen, aktive Warnungen und
Fehler; ein Klick öffnet die Benachrichtigungszentrale - aktiv, neu, alle;
als gelesen markieren; das Objekt öffnen. Die Stufen bestimmen Ton und LEDs am
Bedienknoten, die Gruppen - wer sie erhält.

- **Aktiv** - das Problem besteht noch. Ein Fehler verschwindet von selbst aus
  dieser Liste, wenn seine Ursache weg ist.
- **Neu** - was noch niemand gelesen hat.
- **Alle** - der Verlauf.

![Die aktiven Fehler: Dosierpumpen und was zu prüfen ist](screen:notifications-errors)

Die Filter beschränken die Liste auf einen Prozess oder einen Teil des Textes.
Die KI-Schaltfläche in einer Zeile fragt den Assistenten nach genau dieser
Meldung: was sie bedeutet und was zuerst zu prüfen ist. Alles, was je gemeldet
wurde, steht unter Protokolle -> Meldungen.

![Dieselben Meldungen in den Protokollen, mit einem Zeitraum](screen:logs-messages)

## Die Seite „Benachrichtigungen“

![Störungen jetzt: wer sich um welche kümmert](screen:notifications-page)

**Störungen jetzt** listet auf, was einen Menschen braucht. Jede Störung steht in einer Zeile, egal wie oft sie gemeldet
wurde. Mit **Ich kümmere mich** sehen die anderen, dass Sie daran arbeiten: Ihr Name steht in der Zeile, und niemand sonst
wird mehr gestört.

**Was ich erfahren will** stellt jeder für sich ein:

![Was ich erfahren will: wohin, worüber und wann](screen:notifications-mine)

1. **Wohin** - E-Mail, Telegram, beides oder nirgendwohin. Für Telegram drücken Sie **Verbinden** und dann **Start** im Bot.
2. **Worüber** - nur Fehler oder auch Warnungen, und wie lange eine Störung dauern muss. Ein kurzer Ausschlag weckt dann
   niemanden.
3. **Wann** - Ruhezeiten und die Uhrzeit der Tagesübersicht: offene Störungen, fällige Arbeiten, was bald zu Ende geht.

Sie erfahren nur, was Ihre Rolle sehen darf. Alles Neue kommt in einer Nachricht, höchstens einmal in fünf Minuten.

Kümmert sich in der eingestellten Zeit niemand um einen Fehler, werden die Ersatzpersonen benachrichtigt, zu jeder Uhrzeit.

## Wege, die die Plattform schon hat

| Weg | Was er braucht | Was man dort tun kann |
|---|---|---|
| Oberfläche | nichts | lesen, eine Störung übernehmen, das Objekt öffnen, die KI fragen |
| Ton und LEDs am Bedienknoten | einen Knoten mit Summer oder LEDs | die Stufe hören oder sehen |
| E-Mail | einen Mailserver (SMTP) | lesen, das Objekt über den Link öffnen |
| Telegram | einen eigenen Bot von @BotFather | lesen, eine Störung per Taste übernehmen, das Objekt öffnen |
| Webhook | eine Adresse Ihres Systems | alles: Ticket, SMS, Bereitschaftsplan |

Die letzten drei richtet die Administration unter **Service -> Konfiguration -> Benachrichtigungen** ein, jeweils mit einer
Testnachricht. Passwörter und Token werden verschlüsselt gespeichert. Für Telegram wird kein Port geöffnet.

![Die Einstellungen der Wege, jeder mit einem Test](screen:notifications-settings)

## Der Webhook für Integratoren

Zu jedem Ereignis sendet die Plattform ein `POST` mit JSON: `opened`, `taken`, `over`, `test`. Jede Antwort 2xx heißt
zugestellt; sonst folgt ein neuer Versuch nach 1, 5, 15, 60, 180 und 360 Minuten. Dieselbe `delivery` kann zweimal kommen:
Überspringen Sie die zweite.

```json
{ "delivery": 7, "version": 1, "event": "opened", "id": 16, "system": "Rasbora",
  "object": { "name": "Tank", "place": "Hall" }, "processId": 19, "type": "error", "code": "check_2",
  "text": "...", "since": "2027-01-01T08:00:00Z", "takenBy": null, "overAt": null }
```

Ist ein Signaturschlüssel gesetzt, enthält der Header `X-Rasbora-Signature: sha256=<hex>` den HMAC-SHA256 des Körpers, genau
wie er ankam.

Wie ein Alarm entsteht und wann er verschwindet, Schritt für Schritt: [das Leben eines Alarms](https://rasbora.org/de/engineers/data-flow/#alarm).
Etwas funktioniert nicht? Jede Meldung und was zu tun ist: [Fehler und Lösungen](../../troubleshooting/).
