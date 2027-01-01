---
title: "Simulador"
description: "Manejar a mano los dispositivos simulados: desarrollar y mostrar sin hardware."
order: 4
---

![La página «Simulador»](screen:simulator)

Los controles de los dispositivos simulados: mueva el valor de un sensor,
conmute una entrada y vea cómo reaccionan los procesos; desarrollar, probar y
mostrar sin el hardware. Los procesos de simulación modelan por sí mismos la
física más lenta (un acuario que se calienta, una batería que carga).

Un proceso de simulación desplegado: un acuario. A la izquierda, lo que hay
realmente en el modelo (lo que leerían unos sensores perfectos); en el centro,
los fallos que se pueden activar: una sonda averiada, una bomba atascada, una
fuga; a la derecha, lo que haría una persona: limpiar el filtro, rellenar las
botellas.

![La simulación de un acuario: los valores del modelo, los fallos y las acciones de una persona](screen:simulator-tank)

## Una sola capa de simulación

Una simulación tiene dos partes, como en las pruebas hardware in the loop:

- **El modelo del mundo** - los procesos de simulación: lo que hace la planta
  (el horno calienta, el taller consume potencia, un contador cuenta).
- **Los dispositivos** - donde los valores del modelo se encuentran con Rasbora
  . De dos clases:
  - **Dispositivos virtuales** - un valor sin protocolo que guarda el propio
    Rasbora: rápido para una demo grande o un valor calculado.
  - **Dispositivos emulados** - el **emulador de dispositivos** reproduce los
    reales con su protocolo real (Modbus TCP y RTU, CANopen, MQTT), a partir de
    sus descripciones en la Biblioteca. Rasbora los lee y escribe como en
    una instalación real, así que una instalación simulada y una real se
    distinguen por la dirección de la línea, no por el camino en el software -
    y Wireshark o un cliente Modbus ven tramas corrientes.

Lo que mide un dispositivo emulado se lo da el modelo por el canal propio del
emulador, nunca como una escritura del maestro por el bus: un contador real
tampoco deja escribir sus medidas. En su bus emulado se puede hacer fallar un
dispositivo (que no responda, que responda con una excepción) - Comunicación,
Buses - para ver cómo reacciona la instalación. Un nodo es simulado cuando el
modelo lo alcanza (Nodos).

Las líneas del emulador son su configuración (la de quien despliega): cada
una, un receptor - un puerto Modbus TCP, una línea RS-485 por TCP o un puerto
serie, un bus CAN, un broker MQTT - con los dispositivos detrás según su
dirección y su tipo de la Biblioteca. Un registro de bus cuyo **Emulador**
nombra la línea la une a Rasbora.
