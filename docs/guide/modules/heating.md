---
title: "Heating"
description: "Heat pumps, tanks, fan coils and rooms - the heating control and the heating planner."
order: 2
---

![Heating](screen:heating-overview)

## Heating control

A heating system is its heat pumps, the tanks (heat storage), the fan coils
and the rooms. The scene shows the outdoor air, the heat pumps, the heat
storage and the rooms, with the heat flows between them; a block opens its
details and charts.

- **The mode** - heating, cooling, or automatic by the outdoor temperature
  (heat below the first, cool above the second; between them it keeps what it
  was doing); off.
- **Staged starts** - only as many heat pumps run as the tanks need; the next
  to start is the least run (the wear spread evenly) or by your priority; they
  start and stop one by one, never all the inrush currents at once.
- **The tanks** - two exchangers (in from the heat pumps, out to the rooms),
  the stratification, the stored heat over the lowest useful temperature.
- **The rooms** - each with its setpoint, its fan coil and valve; a room
  closed by a day note is set back.
- **The Energy Ledger's signal (SG-Ready)** - when energy is dear the heat
  pumps hold off and the tanks carry the rooms; when it is cheap or the sun
  gives more than the site takes, the tanks store more heat.

![A heating system's settings](screen:config-heating)

A heating system's settings - Processes -> its heating -> the settings button: the groups (heat pumps, tanks, fan coils) and which unit is in which; the auto mode (heat below, cool above, °C); the heat pumps' start order (automatic - the least run hours first, or by priority), the pause between the starts, the start / stop temperatures; the tanks' bands (good from, fair from); a closed room's set back (K); the COP shown on the card.

## The heating planner

The planner makes the heat pumps' plan ahead, slot by slot, for every heating
system - the heat, the units, the store, the rooms' comfort margin - against
the prices, the sun and the Ledger's signal, and shows what it saves against
the plain band control. It starts from the rooms as they are: a room colder
than its setpoint is brought back first - a small deficit from the rooms'
comfort margin, the rest as extra heat over the next two hours.

| Strategy | What it does |
|---|---|
| Least cost | The heat made when energy is cheapest; the rooms' comfort margin used in the dear hours |
| Gentle | As few starts and as low a power as possible - the heat pumps' wear and the peaks spared |
| Comfort | The rooms always at their setpoint - the tanks alone carry the dear hours |
| The sun | The sun's surplus stored as heat - the tanks filled higher while it shines |

The strategy is **fixed** (you choose it), **cheapest** - at each plan, the
one with the least electricity - or **balanced**: at each plan, the one whose
electricity, heat pump wear (starts, running hours) and room comfort cost the
least together, each at the system's own weights. Balanced won't save a few
cents with extra starts or rooms below their setpoint. The AI can make the
day's heating plan on a schedule.
