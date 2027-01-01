---
title: "The Ledger"
description: "What the system learns, the day's review, the savings and the accounts."
order: 2
---

![The Ledger](screen:energy-ledger)

## What it learns

- The PV forecast corrected by what the panels really gave this month (the
  shading, the soiling, the forecast's bias); the wind forecast by what the
  turbines gave.
- The consumption forecast corrected by weekday and hour.
- The similar days for the strategy's choice.

## The review and the savings

- **The day's review** - the day as it ran against the best strategy on the
  day as it really was (a perfect forecast): what could have been saved, split
  into the forecast's part and the strategy's part.
- **The savings bridge** - what you would have paid without the system, and
  what you paid.
- **The calendar** - a day, a month, a year; the key figures: saved, paid,
  self-sufficiency, own use of generation, peak import, battery cycles, the
  forecast's accuracy.
- **Accounts** - the private, business and tenants' consumption (electricity
  and heat), with what each tenant consumed and is to pay.

![Tenants: electricity and heat of every rented unit for the month, and the sum to pay](screen:ledger-tenants)

## What the plan should know about a day

**Notes** on the day's card: an outage announced by the grid operator, a
holiday, a working weekend, maintenance. The country's holidays come from the
calendar by themselves; the AI adds what you tell it. A note changes the day's
plan at once.

![The notes of the coming days, with the form that adds one](screen:ledger-notes)
