---
title: "Befehle"
description: "Herunterfahren und Neustart des Hosts."
order: 3
---

![Service - Befehle](screen:service-commands)

Den Rechner herunterfahren oder neu starten, auf dem das System läuft (nicht
nur den Browser-Tab) - jeweils mit Bestätigung; verfügbar, wenn der Host es
erlaubt.

In einer neuen Installation sind beide aus, damit niemand versehentlich einen
gemeinsam genutzten Rechner anhält. Auf einer Maschine, die nur Rasbora
ausführt, etwa einem Raspberry Pi im Schaltschrank, schalten Sie sie in `.env`
ein - `SHUTDOWN_ENABLE=true`, `RESTART_ENABLE=true` - und führen `make up-all`
erneut aus. Die Person braucht außerdem das Recht dazu (Benutzer -> Rollen ->
Bereiche -> Service: steuern).

Nach einem Neustart kommt die Plattform von selbst zurück: die Container
starten mit Docker, die Prozesse machen mit ihrem gespeicherten Zustand weiter.

![Das Recht ist ein Häkchen in der Rolle: Service - steuern](screen:role-sections)
