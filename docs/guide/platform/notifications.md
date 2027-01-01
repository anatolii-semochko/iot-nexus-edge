---
title: "Notifications"
description: "The notification centre in the header, the problems list and the messages by email, Telegram or a webhook."
order: 5
---

![The notification centre](screen:notifications)

The header's three icons count the new messages, the active warnings and
errors; a click opens the notification centre - the new ones first, all,
unread; mark as read; open the object. The levels decide the sound and the
LEDs on an operator's node; the groups - who receives them.

- **Active** - the problem is still there. An error leaves this list by itself
  when its cause is gone.
- **New** - what nobody has read yet.
- **All** - the history.

![The active errors: the same dosing pump problem, with what to check](screen:notifications-errors)

The filters narrow the list to one process or a part of the text. The AI button
in a row asks the assistant about that very message - what it means and what to
check first. Everything ever raised is in Logs -> Messages.

![The same messages in the Logs, with a period](screen:logs-messages)

## The Notifications page

![The problems now: who is on each](screen:notifications-page)

**Problems now** is the list of what needs a person, one line per problem however many times it was reported.
**I am on it** tells the others that you have taken it: your name stands in the line, and nobody else is told any more.

**What to tell me** is each person's own:

![What to tell me: where, about what and when](screen:notifications-mine)

1. **Where** - email, Telegram, both or nowhere. To connect Telegram press **Connect**, then **Start** in the bot.
2. **About what** - errors only or warnings too, and how long a problem must last. A short spike then wakes nobody.
3. **When** - quiet hours, and at what hour to send the day's summary: open problems, works due, what runs out soon.

You are told only about what your role lets you see. Everything new comes in one message, and no more than one in five
minutes.

If nobody takes an error in the set time, the backup people are told, whatever the hour.

## Channels the platform has

| Channel | What it needs | What a person can do in it |
|---|---|---|
| Interface | nothing | read, take a problem, open the object, ask the AI |
| Sound and LEDs on an operator's node | a node with a buzzer or LEDs | hear or see the level |
| Email | a mail server (SMTP) | read, open the object by the link |
| Telegram | your own bot from @BotFather | read, take a problem with a button, open the object |
| Webhook | an address of your system | anything: a ticket, SMS, a duty schedule |

The administrator sets up the last three in **Service -> Config -> Notifications**, each with a test message. Passwords
and tokens are stored encrypted. No port is opened for Telegram.

![The channels' settings, with a test for each](screen:notifications-settings)

## The webhook, for integrators

The platform sends `POST` with JSON for each event: `opened`, `taken`, `over`, `test`. Any answer 2xx means delivered;
otherwise it tries again after 1, 5, 15, 60, 180 and 360 minutes. One `delivery` may come twice: skip the second.

```json
{ "delivery": 7, "version": 1, "event": "opened", "id": 16, "system": "Rasbora",
  "object": { "name": "Tank", "place": "Hall" }, "processId": 19, "type": "error", "code": "check_2",
  "text": "...", "since": "2027-01-01T08:00:00Z", "takenBy": null, "overAt": null }
```

With a signing key set, the header `X-Rasbora-Signature: sha256=<hex>` is the HMAC-SHA256 of the body exactly as it came.

How a warning is born and when it goes, step by step: [the life of an alarm](https://rasbora.org/engineers/data-flow/#alarm).
Something does not work? Each message and what to do about it - [Errors and fixes](../../troubleshooting/).
