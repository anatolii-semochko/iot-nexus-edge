---
title: "Comandos"
description: "Apagar y reiniciar el host."
order: 3
---

![Servicio - Comandos](screen:service-commands)

Apague o reinicie la máquina en la que funciona el sistema (no solo la
pestaña del navegador), cada acción con confirmación; disponible cuando el
host lo permite.

En una instalación nueva ambas están desactivadas, para que nadie pare por
accidente un ordenador compartido. En una máquina que solo ejecuta Rasbora, por
ejemplo una Raspberry Pi en un armario, actívelas en `.env`
(`SHUTDOWN_ENABLE=true`, `RESTART_ENABLE=true`) y vuelva a ejecutar `make
up-all`. La persona también necesita el permiso (Usuarios -> Roles -> Secciones
-> Servicio: controlar).

Tras un reinicio la plataforma vuelve sola: los contenedores arrancan con
Docker y los procesos continúan desde su estado guardado.

![El permiso es una casilla del rol: Servicio, controlar](screen:role-sections)
