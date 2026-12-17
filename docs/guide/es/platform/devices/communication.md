---
title: "Comunicación"
description: "Cómo se comunica la instalación: el tráfico de los buses y el bus de eventos interno de la plataforma."
order: 3
---

El camino de un valor - una trama en un bus y luego un evento dentro de la
plataforma - en una página con dos pestañas.

![La página Comunicación: la pestaña Buses - cada enlace con su estado, su tráfico, sus errores y sus dispositivos](screen:communication-buses)

**Buses** - cada enlace que ha usado el servicio de dispositivos: una interfaz
CAN, un host Modbus TCP, una línea serie (RS-485).

- **Estado** - activo (el enlace está abierto ahora) o caído.
- **Recibidos / Enviados** - tramas CAN; respuestas y peticiones Modbus. El
  tiempo de la última respuesta aparece bajo el nombre del enlace.
- **Errores** - con los contadores del propio protocolo: tiempos agotados de
  Modbus (sin respuesta), excepciones (el dispositivo respondió "dirección
  incorrecta", "ocupado"...) y reconexiones; el último error con su hora.
- **Última actividad** y **Dispositivos** - los dispositivos que atiende el
  enlace y sus nodos.

La tabla se vuelve a leer cada pocos segundos. Un enlace aparece con su primer
dispositivo; quien solo ve parte de las instalaciones ve solo los enlaces de
sus dispositivos. Muchos tiempos agotados en una línea serie: revise el
cableado, las resistencias de terminación y la velocidad; las excepciones: el
mapa de registros.

![La pestaña Eventos: cada valor y cada comando según llega](screen:live-events)

**Eventos** - cada valor y cada comando del bus de eventos interno según
llega, con un filtro: para ver respirar al sistema o encontrar un dispositivo
que habla demasiado o demasiado poco.
