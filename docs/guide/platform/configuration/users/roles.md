---
title: "Roles"
description: "The objects, sections and pages a role may see and do; acting in a role."
order: 2
---

![Roles](screen:roles)

Users -> Roles: a role is a table of what it may do:

- **Objects** - each process instance (an energy field, a heating system, a
  tank) and "every other object", with a level: view, control, configure
  (and the AI's levels);
- **Sections** - the system's areas (devices, logs, users, service, ...);
- **Pages** - which pages the menu shows (a role may show only the Dashboard -
  then there is no menu at all).

A person with several roles acts in one at a time - **Act as** in the user
menu; the header shows the role now. A link with `?account=<role link name>`
opens the application in that role. Add `lang=<en|uk|de|es>` for
the interface's language on that visit (e.g. `?account=owner&lang=uk#/dashboard?at=Energy`). A card by its titles' path holds in every installation (the ids are each one's own): `#/dashboard?at=Energy/Energy Ledger`.

## A role step by step

An energy operator as the example. **Copy** a similar role or press **Add
role**, then go through the tabs:

1. **General** - the name, the link name, the AI tokens a day, the members.
2. **Sections** - the AI Assistant to talk to, the logs to read; no service, no
   users.

![The sections of the energy operator's role](screen:role-sections)

3. **Objects** - "Every other object" gets nothing; the energy field and the
   grid meter get control, the Ledger and the weather - view. A process's row
   covers all its installations: 62 of them in the energy field.

![The objects: four rows of their own, everything else closed](screen:role-objects)

4. **Dashboard** - the cards the role sees.
5. **Pages** - what the menu shows. A page the rights do not open is grey, with
   the missing right named.

![The pages: the last line sums up what the role gets](screen:role-pages)
