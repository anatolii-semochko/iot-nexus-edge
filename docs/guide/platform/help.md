---
title: "Help in the interface"
description: "The \"?\" in the header - what the page is, what each part of it means, in the system itself and without the internet."
order: 9
---

The screens stay clean: no hints beside the fields, no tours. When a question
comes up, press the **?** in the header (a large window has its own by the
title).

![The help is open: the card explains the page, the dots mark what else can be explained](screen:help)

1. A small card says what the page is and what can be done on it.
2. Dots appear on the parts that have an explanation. Click one - the card
   explains it, and the click does nothing else.
3. **More in the guide** opens the full page in a new tab: what you have open
   here stays as it is. **Ask the AI** starts a conversation about this page.
4. Close the card (the cross or Esc) - the page is as before.

A problem explains itself too: open it in the list, and it says what happened
and what to do.

The texts are this guide's own, so they work without the internet and speak
your language. Below are all of them.

<!-- help: page.dashboard platform/dashboard -->
## The Dashboard

Everything you look after, as cards.

- **A card with a picture** opens its object on the whole page.
- **A folder** opens the next level: Energy, Heating, Aquariums.
- **Under the cards** is the whole picture at once.

You see only what your role allows.

<!-- help: dashboard.cards platform/dashboard -->
## The cards

The picture on a card is alive: it shows the object as it is now. The cards, their order and pictures are chosen in **Service - Config - Dashboard**.

<!-- help: page.ai ai -->
## The AI Assistant

Ask in your own words: what is happening, why, what to do.

- It reads states, charts, logs and this guide.
- What it may change is set by its permissions; by default it proposes, and you accept.
- Your conversations stay on the left.

<!-- help: page.nodes platform/devices/nodes -->
## Nodes

A node is a board or a unit with several devices: a controller, a meter, a heat pump.

- **See at once** which one doesn't answer.
- **Open a row** - the devices of the node and its breaks in the connection.
- **Change** its name, group, photo and place on the map.

<!-- help: nodes.list platform/devices/nodes -->
## A node's state

It is made of its devices: all answer - fine, some don't - a warning, none does - an error. **Simulated** means a model plays the node, there is no hardware behind it.

<!-- help: page.devices platform/devices/devices -->
## Devices

Every sensor, switch and motor with its value right now.

- **Find** one by a part of its name, or filter by state.
- **Control** one by hand, if you may.
- **Open a row** - its data, connection and logging.

<!-- help: devices.list platform/devices/devices -->
## A device's row

**Auto** - the processes control it. **Manual** - your value holds until you return it to Auto.

A value that hasn't come in time is highlighted. An **Error** means the device doesn't answer; the reason is in the row.

<!-- help: page.simulator platform/devices/simulator -->
## The Simulator

Try everything without hardware: move a sensor's value, switch a fault on, and watch how the processes react. Nothing real is switched here.

<!-- help: page.library platform/configuration/library -->
## The Library

Ready descriptions of devices, nodes and processes.

- **Open one** - what it is, what it needs, which real models there are.
- **Add it** to your system with the button in its row.

A new node starts simulated, so you can check everything before the wiring.

<!-- help: page.processes platform/processes -->
## Processes

A process is what does the work: keeps the temperature, charges the batteries, watches the connection.

- **Open a row** - what it does now.
- **Start or stop** it, if you may.
- **The first button** in the row opens its settings.

<!-- help: processes.tabs platform/processes -->
## The tabs

**Dashboard** - the processes' summaries. **Controllable** - people start and stop them. **Permanent** - the system's own, they always run. **Settings** - the messages, the beeps and the logging for all.

<!-- help: page.communication platform/devices/communication -->
## Communication

How the system talks to the equipment.

- **A device is silent?** Start with **Buses**: which line has errors.
- **Not sure it sends anything?** **Frames** shows the exchange itself.
- **Another system reads from here?** Look at **Interfaces**.

<!-- help: communication.tabs platform/devices/communication -->
## The tabs

**Buses** - the lines and the devices on them. **Frames** - every request and answer. **Events** - the values as they come. **Interfaces** - what SCADA and other systems read from here.

<!-- help: page.logs platform/logs/logs -->
## Logs

What happened, when and who did it. Choose a tab, then narrow it by the date, the object or a part of the text.

<!-- help: logs.tabs platform/logs/logs -->
## The tabs

**Commands** - who switched what: a person, a process or the AI. **Devices** - the recorded values. **Messages** - warnings and errors. **AI Proposals** - what the AI offered and what people decided.

<!-- help: page.notifications platform/notifications -->
## Notifications

Problems that need a person, and how you are told of them.

- **Problems now** - take one, and the others see that you are on it.
- **What to tell me** - by email, Telegram or not at all, about what and at what hours.

<!-- help: page.users platform/configuration/users -->
## Users

Who signs in and what they may do.

- **Users** - the people and their roles.
- **Roles** - what each role sees, controls and sets up.
- **Guest** - what is seen without signing in.

Someone has left? Deactivate the account: their name stays in the logs.

<!-- help: page.service platform/configuration/service -->
## Service

The settings of the system itself.

- **Config** - the Dashboard, the AI, the notifications.
- **Database** - save the system's state, see what takes the space.
- **Commands** - restart the computer or switch it off.

<!-- help: service.states platform/configuration/service/database -->
## Saved states

A state is the whole configuration at that moment: devices, processes, roles, the Dashboard. Save one before every larger change.

**Apply** brings that configuration back. Measurements and logs stay. What was added since is removed.

<!-- help: popup.process platform/processes -->
## A process's settings

Everything about the process, saved together: where it is shown, who hears its messages and its own working settings. If someone has changed it meanwhile, your save is refused, and nothing is lost.

<!-- help: popup.device platform/devices/devices -->
## A device's settings

**Connection** - simulated or real; for a real one, its bus and address. A wrong address is refused at once, with the reason.

Before changing the connection of a running motor or valve, put it into a safe state.

<!-- help: popup.node platform/devices/nodes -->
## A node's settings

The name, the group, what it is attached to, the model of the real unit, its photo and place on the map. The photo and the map then show in the unit's window.

<!-- help: popup.unit platform/common -->
## A unit's window

One unit: its readings now and its charts; on the other tabs the model's data, the photo of the real one and the map. On a chart, point at a place to read the value.

<!-- help: popup.bus platform/devices/communication -->
## A bus's settings

The line's name and its data: speed, parity, address. They must be the same as on the devices of this line, otherwise nobody answers.

<!-- help: energy.overview modules/energy -->
## Energy at a glance

Where the energy comes from and where it goes, right now. The arrows show the direction: from the sun and the wind, from or to the grid, into the batteries or out of them.

Click a block for its details and charts.

<!-- help: energy.field modules/energy -->
## The energy field

Every panel, wind turbine, battery and meter of the site.

- **Click a unit** - its power, charts, model and place.
- **The mode** - Auto follows the prices and the surplus, Manual holds your power, Island takes the site off the grid.

<!-- help: energy.batteries modules/energy -->
## The batteries

Each battery's charge and what it does now. **Click one** for its state: the cycles, the real capacity and how long until replacement.

How they share the work - evenly, by wear or otherwise - is chosen in the window of the whole array.

<!-- help: energy.ledger modules/energy/ledger -->
## The Energy Ledger

What the energy costs and how to pay less.

- **Plan** - when to buy, charge and sell in the hours ahead, by the prices and the weather.
- **Journal** - what was spent and saved.
- **Tenants** - what each one used and is to pay.

<!-- help: heating.overview modules/heating -->
## Heating at a glance

All the buildings together: the heat from the air and the electricity, the tanks, the rooms. Click a block for the figures of each building.

<!-- help: heating.system modules/heating -->
## A heating system

From left to right, as the heat goes: heat pumps, tanks, rooms.

Click a pump, a tank or a room to see it and to set its temperature, if you may. In summer the same system cools.

<!-- help: heating.plan modules/heating -->
## The heating plan

When to heat ahead while the energy is cheap, and when to wait. On top - what the plan saves. The chart shows the price and the heat hour by hour; **The plan in words** says the same in sentences.

The set comfort always comes first.

<!-- help: energy.meter modules/energy -->
## An electricity meter

What this room or area uses right now, today's energy and its cost. The chart shows when it was used; point at it to read a value.

<!-- help: heating.room modules/heating -->
## A room's heating

The temperature in the room and the one that is set. Change the set one if you may; the system brings the heat itself. Below - what it took today.

<!-- help: resources platform/processes -->
## The resource monitor

How the computer itself is doing: processor, memory, disk, temperature. Something near its limit for long is a reason to look at **Service - Database** or to give the system a stronger computer.

<!-- help: weather modules/weather -->
## The weather

The station's readings now and the forecast. Click a picture for its chart.

The whole system uses it: how much the sun and the wind will give, how much heat will be needed.

<!-- help: metalshop modules/factory -->
## The metal shop

The shop as it works now. Click a zone: its machines, values and what people may do there. Under the plan are the batches in work and where each one is.
