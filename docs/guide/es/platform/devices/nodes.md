---
title: "Nodos"
description: "Los nodos: su estado (si sus dispositivos responden), simulación, ajustes y dispositivos."
order: 1
---

![La página «Nodos»](screen:nodes)

Cada nodo de la instalación con su tipo, su estado y cuántos de sus
dispositivos responden. Una búsqueda, un filtro de estado (todos, error,
aviso, simulación) y los grupos acotan la lista.

- **Estado** - sale de sus dispositivos: responden todos - OK, algunos no -
  aviso, ninguno - error; la insignia dice cuántos (Dispositivos, «¿Responde
  un dispositivo?»). Un nodo simulado se marca como tal.
- **Físico / simulado** - el mundo de un nodo simulado es el del modelo: los
  procesos de simulación le dan sus valores. Se puede activar cuando el modelo
  alcanza el nodo - uno de sus dispositivos en un bus emulado (el emulador de
  dispositivos - Comunicación, Buses) o ningún dispositivo de hardware; el
  resto puede ser real (un controlador real con una planta emulada - hardware
  in the loop). El modelo nunca escribe en una línea real.
- **La fila** - despliéguela para ver los dispositivos del nodo; los ajustes
  (nombre, grupo, nodo padre, el modelo del fabricante, su foto, el lugar en
  el mapa); el enlace de su tipo en la biblioteca.
- **Grupos** - grupos de nodos para la vista de negocio (un edificio, un
  acuario).

## Los ajustes de un nodo

- **Nombre**, **Grupo** (los grupos de nodos), **Adjunto a** - el nodo al que se
  conecta (el controlador de un edificio, un maestro de bus) o **No adjunto**;
- **Modelo** - el modelo del fabricante de la unidad real (su tipo de la
  Biblioteca se mantiene);
- **Foto de la unidad** - la real, visible en la pestaña Foto de su ventana;
  **Quitar la foto actual**;
- **Posición en el mapa** - latitud y longitud (las dos o ninguna), visible en la
  pestaña Mapa de la ventana.

![Los ajustes de un nodo](screen:node-settings)

## Cómo se vigila un nodo

El estado de un nodo es el de sus dispositivos: no tiene un contador propio.
Los tiempos los fija el nivel que ve el bus: a un nodo que repite un latido
(heartbeat) - el 700h + Node-ID de CANopen o la trama de latido propia de los
nodos de la plataforma (`bus.heartbeat` en su tipo: la trama y cuánto puede
callar, 3 s por defecto) - lo vigila el servicio de dispositivos, como lo hace
un consumidor de heartbeat en CANopen. Un nodo de red en MQTT lo dice él mismo
con su último mensaje (Last Will). Un nodo instalado antes recibe el latido de
su tipo en sus dispositivos al arrancar el sistema.

La alarma de un nodo vigilado la lanza Heartbeating Control (Procesos):
**Algunos dispositivos caídos** y **Todos los dispositivos caídos**, cada uno
apagado o con un nivel de mensaje, sin tiempo propio. El mensaje dice cuántos
dispositivos del nodo no responden.

## Qué se perdió durante un corte

Algunos nodos numeran sus muestras (`bus.samples` en su tipo). Al desplegar la
fila de uno de ellos se ve:

- **Muestras perdidas en 24 h** - el nodo las tomó, pero nunca llegaron;
- **Reinicios en 24 h** - el nodo arrancó de nuevo, no solo perdió la conexión;
- los últimos cortes: desde cuándo, hasta cuándo y cuántas muestras se
  perdieron.

El sistema cuenta las muestras perdidas, pero no las recupera: el nodo no las
guarda. No se puede saber cuántas tomó justo antes de reiniciarse.

![Un nodo desplegado: 18 muestras perdidas y tres reinicios en 24 horas, cada interrupción con su hora](screen:node-gaps)
