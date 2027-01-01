---
title: "Notifications"
description: "The notification centre in the header - messages, warnings and errors."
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

How a warning is born and when it goes, step by step: [the life of an alarm](https://rasbora.org/engineers/data-flow/#alarm).
Something does not work? Each message and what to do about it - [Errors and fixes](../../troubleshooting/).
