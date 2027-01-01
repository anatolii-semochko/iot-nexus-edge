---
title: "Rollen"
description: "Die Objekte, Bereiche und Seiten, die eine Rolle sehen und ändern darf; in einer Rolle handeln."
order: 2
---

![Rollen](screen:roles)

Benutzer -> Rollen: eine Rolle ist eine Tabelle dessen, was sie darf:

- **Objekte** - jede Prozessinstanz (ein Energiefeld, ein Heizungssystem, ein
  Becken) und „alle anderen Objekte“, mit einer Stufe: ansehen, steuern,
  konfigurieren (und die Stufen der KI);
- **Bereiche** - die Bereiche des Systems (Geräte, Protokolle, Benutzer,
  Service, ...);
- **Seiten** - welche Seiten das Menü zeigt (eine Rolle kann nur das Dashboard
  zeigen - dann gibt es gar kein Menü).

Eine Person mit mehreren Rollen handelt jeweils in einer - **Handeln als** im
Benutzermenü; die Kopfzeile zeigt die aktuelle Rolle. Ein Link mit
`?account=<Linkname der Rolle>` öffnet die Anwendung in dieser Rolle. Mit `lang=<en|uk|de|es>` -
die Sprache der Oberfläche für diesen Besuch (z. B. `?account=owner&lang=de#/dashboard?at=Energy`). Eine Karte über den Pfad ihrer Titel (`#/dashboard?at=Energy/Energy Ledger`) findet der Link in jeder Installation - die Nummern der Karten hat jede für sich.

## Eine Rolle Schritt für Schritt

Das Beispiel ist ein Energiebediener. Kopieren Sie eine ähnliche Rolle oder
legen Sie eine neue an und gehen Sie die Registerkarten durch:

1. **Allgemein** - der Name, der Linkname, die KI-Tokens pro Tag, die
   Mitglieder.
2. **Bereiche** - mit dem KI-Assistenten sprechen, die Protokolle lesen; kein
   Service, keine Benutzer.

![Die Bereiche der Rolle des Energiebedieners](screen:role-sections)

3. **Objekte** - „alle anderen Objekte“ bekommen nichts; das Energiefeld und
   der Netzzähler dürfen gesteuert, das Ledger und das Wetter angesehen werden.
   Die Zeile eines Prozesses gilt für alle seine Anlagen: im Energiefeld sind
   es 62.

![Die Objekte: vier eigene Zeilen, alles andere ist zu](screen:role-objects)

4. **Dashboard** - die Karten, die die Rolle sieht.
5. **Seiten** - was das Menü zeigt. Eine Seite, die die Rechte nicht öffnen,
   ist grau, und das fehlende Recht steht daneben.

![Die Seiten: die letzte Zeile fasst zusammen, was die Rolle bekommt](screen:role-pages)
