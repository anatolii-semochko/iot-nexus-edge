---
title: "Energy"
description: "The energy field, the grid connection and the Energy Ledger - strategies, the plan, the review and what was saved."
order: 1
---

![Energy](screen:energy-overview)

Three packages work together:

- **Energy Field** - the site's generation (PV blocks, wind turbines), the
  batteries, the consumption and the grid point: the live scene and the basic
  controls.
- **Grid Connection** - the prices (market or fixed, tariff zones), the import
  and export limits, the connection's quality.
- **Energy Ledger** - the plan for the hours ahead, the strategies, the
  review of each day, the accounts and what was saved.

## The scene

The energy scene shows the flows between the generation, the grid, the
batteries and the consumption, with the power on each arrow and today's
figures. Click a block for its details and today's chart. The colours of the
prices: green - good for us, yellow - middle, red - not (by the quarters of
the next 24 hours' prices).

The controls (for those allowed to control):

- **Auto / Manual / Island** - the batteries follow the plan, run at the power
  you set, or the site runs off the grid on its own generation and batteries;
- **Grid connected**, **Selling allowed**, the **outage reserve** (the charge
  kept for an outage) - each change for a while (20 minutes, an hour, four
  hours, to the day's end, until changed), with an optional reason; the plan
  can adapt to it.

![The energy field's settings](screen:config-energy-field)

The field's settings - Processes -> Energy Field -> the settings button: the groups (generation or batteries) and which unit is in which; the batteries' charge bands (good from, fair from, the lowest and the highest charge); the critical states drawn red on the scene (over the plan by % or kW, over a rating). The strategy - on the field's panel (Auto / Manual / Island, the reserve); a unit's yield factor - in its popup on the scene.

## The batteries' wear

**Wear and use**, beside the batteries' charge on the scene, puts the units side by side; a battery's own popup has the same
in its **Wear** tab.

| Figure | What it says |
|---|---|
| Full cycles | the energy the battery has given, in its full charges, out of the number its maker promises |
| Real capacity | what the battery really stores, against its nameplate - measured from its power and charge |
| Round-trip efficiency | how much of the energy put in comes back |
| Left to replacement | by the cycles, at the present use. The battery's age may shorten it |

The capacity and the efficiency appear when the battery has charged and discharged by 25 % - usually in a day or two; the time
left - after three days. If the battery worked before Rasbora, write its earlier cycles in the field's settings
(**Each battery's own**).

Rasbora warns when a battery is down to 70 % of its capacity, is 10 % behind the others, loses noticeably more than they do, or
is hotter than 45 °C.

### How the batteries share the work

| Way | How it works | When it suits |
|---|---|---|
| Balanced | every battery works by the energy it holds | the usual choice |
| Even wear | the less worn work more | all the batteries are to be replaced together |
| Spare the weak | the stronger work more | an old battery should last longer |
| The weak first | the older work more | their replacement is already planned |

The choice is on the energy scene, **Wear and use**, for those allowed to control; it stays until changed. The AI assistant can propose another way, by the permissions you gave it.

The total power stays as planned; only each battery's part changes. The difference is largest on part cycles. If the
batteries go from full to the reserve every day, it is smaller: the energy of all of them is needed anyway.

## Day notes

Notes tell the plan about the day: a public holiday or a working weekend (the
consumption as a day off or a working day), a grid outage (no import or export
in its window - the batteries charged ahead), maintenance (units out, less
battery power), a closed room. Notes ahead show on the scene and in the plan.
