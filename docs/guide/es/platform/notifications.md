---
title: "Notificaciones"
description: "El centro de la cabecera, la lista de problemas y los mensajes por correo, Telegram o webhook."
order: 5
---

![El centro de notificaciones](screen:notifications)

Los tres iconos de la cabecera cuentan los mensajes nuevos y los avisos y
errores activos; un clic abre el centro de notificaciones: activos, nuevos,
todos; marcar como leído; abrir el objeto. Los niveles deciden el sonido y los
LED del nodo del operador; los grupos, quién los recibe.

- **Activos**: el problema sigue ahí. Un error sale solo de esta lista cuando
  desaparece su causa.
- **Nuevos**: lo que nadie ha leído todavía.
- **Todos**: el historial.

![Los errores activos: bombas dosificadoras y qué revisar](screen:notifications-errors)

Los filtros dejan un solo proceso o parte del texto. El botón de IA de una fila
pregunta al asistente por ese mensaje concreto: qué significa y qué revisar
primero. Todo lo que ha ocurrido está en Registros -> Mensajes.

![Los mismos mensajes en los registros, con un periodo](screen:logs-messages)

## La página «Notificaciones»

![Problemas ahora: quién se ocupa de cada uno](screen:notifications-page)

**Problemas ahora** es la lista de lo que necesita a una persona. Cada problema ocupa una línea, por muchas veces que se haya
avisado. Con **Me encargo** los demás ven que usted ya está en ello: su nombre aparece en la línea y no se molesta a nadie
más.

**De qué avisarme** lo ajusta cada persona para sí:

![De qué avisarme: dónde, sobre qué y cuándo](screen:notifications-mine)

1. **Dónde**: por correo, por Telegram, por ambos o por ninguno. Para conectar Telegram pulse **Conectar** y luego **Start** en
   el bot.
2. **Sobre qué**: solo errores o también avisos, y cuánto debe durar un problema. Así un pico breve no despierta a nadie.
3. **Cuándo**: las horas de silencio y la hora del resumen del día: problemas abiertos, trabajos pendientes, lo que se acaba
   pronto.

Solo se avisa de lo que su rol permite ver. Todo lo nuevo llega en un único mensaje, como mucho uno cada cinco minutos.

Si nadie asume un error en el tiempo fijado, se avisa a las personas de reserva, sea la hora que sea.

## Canales que ya tiene la plataforma

| Canal | Qué necesita | Qué se puede hacer en él |
|---|---|---|
| Interfaz | nada | leer, asumir un problema, abrir el objeto, preguntar a la IA |
| Sonido y LED en el nodo del operador | un nodo con zumbador o LED | oír o ver el nivel |
| Correo | un servidor de correo (SMTP) | leer, abrir el objeto con el enlace |
| Telegram | un bot propio de @BotFather | leer, asumir un problema con un botón, abrir el objeto |
| Webhook | una dirección de su sistema | cualquier cosa: un tique, un SMS, un turno de guardia |

Los tres últimos los configura el administrador en **Servicio -> Configuración -> Notificaciones**, cada uno con un mensaje de
prueba. Las contraseñas y los tokens se guardan cifrados. Telegram no exige abrir ningún puerto.

![Los ajustes de los canales, cada uno con su prueba](screen:notifications-settings)

## El webhook, para integradores

Por cada evento la plataforma envía un `POST` con JSON: `opened`, `taken`, `over`, `test`. Cualquier respuesta 2xx significa
entregado; si no, lo reintenta a los 1, 5, 15, 60, 180 y 360 minutos. El mismo `delivery` puede llegar dos veces: omita el
segundo.

```json
{ "delivery": 7, "version": 1, "event": "opened", "id": 16, "system": "Rasbora",
  "object": { "name": "Tank", "place": "Hall" }, "processId": 19, "type": "error", "code": "check_2",
  "text": "...", "since": "2027-01-01T08:00:00Z", "takenBy": null, "overAt": null }
```

Con una clave de firma, la cabecera `X-Rasbora-Signature: sha256=<hex>` es el HMAC-SHA256 del cuerpo tal como llegó.

Cómo nace una alarma y cuándo desaparece, paso a paso: [la vida de una alarma](https://rasbora.org/es/engineers/data-flow/#alarm).
¿Algo no funciona? Cada mensaje y qué hacer con él: [Errores y soluciones](../../troubleshooting/).
