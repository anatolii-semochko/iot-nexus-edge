---
title: "Base de datos"
description: "Instantáneas del sistema: guardar, descargar, aplicar la configuración; los registros: descargar y borrar."
order: 2
---

![Servicio - Base de datos](screen:service-database)

- **Instantáneas del sistema** - guarde la configuración (dispositivos, nodos,
  procesos, usuarios, roles, grupos, tarjetas del Panel) como un estado; descárguelo como archivo;
  aplique uno guardado o súbalo de nuevo, con una comprobación de
  compatibilidad previa. Aplicar reemplaza toda la configuración; los
  registros se conservan.
- **Registros** - descárguelos o bórrelos hasta una fecha (por objeto,
  mostrando antes los volúmenes). Los avisos activos y las propuestas
  pendientes se conservan.

![Guardar una instantánea: su nombre es la fecha y la hora si no escribe otro](screen:state-save)

![Borrar los registros: hasta una fecha, para los objetos marcados; antes se ve cuánto ocupa cada uno](screen:logs-clear)

Guarde una instantánea antes de cada cambio grande: paquetes nuevos, muchos
ajustes a la vez, una actualización. Si algo sale mal, al aplicarla vuelve la
configuración; los registros y las series temporales quedan como estaban.

Guarde varias, con un nombre que diga para qué: `Versión estable`, `Antes de actualizar`, `Ajustes de prueba`. Un estado guardado
por otra versión del sistema sigue en la lista: se puede descargar o eliminar, pero no aplicar.
