---
title: "Dispositivos"
description: "Los nodos y dispositivos de la instalación, y el simulador."
order: 2
---

La parte física del sistema: los nodos del bus, los dispositivos que hay en
ellos y el simulador, que puede sustituir a cualquiera de ellos.

![La página Dispositivos: cada dispositivo con su estado, su backend, su valor en vivo, su nodo y su tipo](screen:devices)

- **Nodos** - los controladores y los equipos del bus: su tipo, grupo y
  ubicación, su estado - si sus dispositivos responden; los comandos y ajustes propios
  de un nodo.
- **Dispositivos** - cada sensor y actuador con su valor en vivo, el nodo en
  el que está y el backend que lo lee; una fila abre su valor, su historial y
  sus ajustes.
- **Comunicación** - el tráfico de los buses (CAN, Modbus: el estado, los
  errores y los dispositivos de cada enlace) y los eventos de la plataforma
  según llegan.
- **Simulador** - nodos y dispositivos simulados con sus valores, para un
  sitio que aún se está construyendo o una demo sin hardware.

Cada lista tiene los mismos filtros - el estado, el grupo, una búsqueda por
cualquier parte del nombre - y en el móvil conserva las columnas que se buscan
primero.

![Los nodos de la instalación](screen:nodes)

![Comunicación -> Buses](screen:communication-buses)

![El simulador](screen:simulator)
