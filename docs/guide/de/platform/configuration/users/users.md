---
title: "Benutzer"
description: "Personen hinzufügen, ihre Rollen und KI-Tokens, Dienstkonten."
order: 1
---

![Benutzer](screen:users)

Benutzer -> Benutzer: eine Person hinzufügen (Benutzername, Name, E-Mail,
Passwort), Rollen geben, ihre KI-Tokens pro Tag festlegen (leer - unbegrenzt,
0 - KI aus), deaktivieren. Dienstkonten (der Orchestrator, der Simulator, der
KI-Agent) und der Gast sind eingebaut.

Das Konto eines MCP-Clients (`mcp-...`, mit seinem Token angelegt - KI-Assistent
-> Verbindungen und MCP) steht auch hier: ohne Passwort, es meldet sich nie an;
seine Rollen werden hier vergeben wie bei einer Person (nie eine Rolle mit allen
Rechten).

![Eine neue Person: die Anmeldung, die Rollen mit Suche, die KI-Tokens pro Tag und das Bild](screen:user-form)

Wer mehrere Rollen hat, wechselt sie im Benutzermenü; wer keine hat, kann sich
anmelden, sieht aber nichts. Soll jemand keinen Zugang mehr haben, sein Name in
den Protokollen aber bleiben, deaktivieren Sie das Konto, statt es zu löschen.
