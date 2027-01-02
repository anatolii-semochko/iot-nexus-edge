---
title: "Procesos"
description: "Los procesos: arrancar, detener, sus paneles, grupos y ajustes."
order: 3
---

![La página «Procesos»](screen:processes)

Cada proceso con su tipo, estado y avisos. Las pestañas: **Todos**,
**Controlable** (los arrancan y detienen personas), **Permanente** (siempre en
marcha: los del sistema), **Panel** (los resúmenes de los procesos) y
**Ajustes**.

- **La fila** - despliéguela para el panel del proceso (su escena, controles y
  cifras); arrancar, detener, simular.
- **Ajustes** - los ajustes de cada tipo, comprobados contra su esquema; un
  cambio hecho mientras tanto por otra persona se rechaza, no se sobrescribe.
- **Grupos** - grupos de procesos y grupos de pestañas.

![Un proceso desplegado - su panel](screen:processes-expanded)

## Cada cuánto trabajan los procesos: el ciclo

Cada proceso recibe su turno una vez por ciclo. El ciclo dura un segundo, salvo
que el `.env` del servidor diga otra cosa:

```
ORCHESTRATOR_TICK_INTERVAL_MS=1000
```

- **De 500 a 5000** ms, un solo valor para todo el sistema; si queda fuera, se
  aplica el límite más cercano. Después reinicie el orquestador y la API.
- **Más corto** (500) - las alarmas y las órdenes llegan antes, pero el ordenador
  trabaja más (en la demo, cerca de una sexta parte). Cada 60 ciclos el orquestador escribe en su
  registro la línea "tick load": la media debe quedar muy por debajo del ciclo y
  `skippedTicks`, cerca de cero.
- **Más largo** (2000 - 5000) - procesos lentos, equipos antiguos, muchísimos
  dispositivos, un ordenador modesto. Las alarmas también llegarán más tarde, y
  los «ciclos» de los umbrales de heartbeat durarán más.
- Un proceso lento no es motivo para frenarlo todo: cada tipo de proceso puede
  tener su propio paso.
- Un lazo que necesita milisegundos debe vivir en un nodo, un PLC o un servicio
  propio.

## La ventana de ajustes de un proceso

El primer botón de la fila de un proceso (**Ajustes del proceso**) abre sus
ajustes: una sola ventana para todo lo suyo, que se guarda junta:

- **Pestañas** - las pestañas de esta página en las que aparece el proceso;
- **Grupos de difusión de mensajes** - los grupos a los que van sus avisos y
  errores (quién los oye, cómo suenan: la pestaña Ajustes, más abajo);
- **Actúa como** (solo el administrador de personas) - una persona para la que
  trabaja el proceso: lo que hace "como esa persona" lleva sus permisos y su
  nombre en los registros (p. ej. un proceso de mantenimiento que hace el
  trabajo de un técnico); **Nadie** - el proceso actúa por sí mismo;
- **su propio bloque** - lo que añade el tipo: los ajustes de trabajo de un
  módulo (los grupos y unidades del campo de energía; las bombas de calor, los
  depósitos y las salas de una calefacción; el lugar y la previsión del tiempo),
  cada uno comprobado con el esquema del tipo (véase la página del módulo); en
  un tipo pequeño, lo suyo (p. ej. qué casilla del panel de alarmas muestra qué
  mensaje).

Un acuario guarda sus ajustes en su propia ventana **Servicio** del Panel (la
tarjeta del acuario -> Servicio).

![Los ajustes de los procesos](screen:processes-settings)

Aquí están también los ajustes del sistema: niveles de mensajes (pitidos,
repeticiones), grupos de mensajes y tiempos de señal, umbrales de heartbeat,
registro de datos.
