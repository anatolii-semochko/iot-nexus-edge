# Notifications outside the interface

Email, Telegram and webhooks about the problems of the log (`log_messages`: open warnings and errors). Code:
`apps/api/src/notify/`, `routes/notify.ts`; tables - migration 122; UI - the Notifications page (`/notifications`) and
Service -> Config -> Notifications.

## Set up

1. `.env`: `AI_SECRETS_KEY` (the passwords and tokens are stored encrypted with it), `NOTIFY_SEND=on`.
2. Service -> Config -> Notifications (the right "Service: Configure"): the mail server, the Telegram bot (made with
   @BotFather), webhooks. Each has a test.
3. This system's address - where a message's link leads; who is told when nobody takes a problem.
4. Each person, on their own Notifications page: where, about what, when. Telegram: Connect -> Start in the bot.

## Who is told what

- Every 15 s the open messages become problems (`notify_incidents`): one per process, type and code. One that comes back
  within 15 min is the same problem; it is over once it has been gone for 15 min. Simulations' messages are left out.
- A person is told only of objects they may see (`processes.view`), at their level, once the problem has lasted as long as
  they asked, outside their quiet hours, in one message with everything new, at most once in 5 min - and once per problem.
  Of its end - only if they were told of it.
- "I am on it" (the page, the button in Telegram) needs `processes.control` on the object. The others then see who it is and
  are not told any more. A message hidden in the interface counts as taken by who hid it.
- Nobody took an error in the set time after somebody was told - the backup people are told, at any hour, in every channel
  they have.
- The day's summary: open problems, the works due, the forecasts the packages give (link objects, `docs/LINK.md`). Nothing
  to say - no message.

## Sending

The messages go through a queue (`notify_deliveries`): a failed one is tried again after 1, 5, 15, 60, 180, 360 min, then
given up; a wrong address or password - at once. The list is in Service -> Config -> Notifications and is kept for
`NOTIFY_KEEP_DAYS`. `NOTIFY_SEND=off` - everything is worked out and listed as held, nothing goes out (demos, test copies).

Telegram is asked by the api itself (long polling) - no port is opened. A chat is linked by a one-time code that lives
15 min, in a private chat only.

## The webhook

`POST` with JSON, one per event; any 2xx - delivered. The same `delivery` can come twice - ignore the second.

```json
{ "delivery": 7, "version": 1, "event": "opened", "id": 16, "system": "Rasbora", "object": { "name": "Tank", "place": "Hall" },
  "processId": 19, "type": "error", "code": "check_2", "text": "...", "since": "2027-01-01T08:00:00Z", "takenBy": null, "overAt": null }
```

`event`: `opened`, `taken`, `over`, `test`. With a signing key the header `X-Rasbora-Signature: sha256=<hex>` is the
HMAC-SHA256 of the body as it came.
