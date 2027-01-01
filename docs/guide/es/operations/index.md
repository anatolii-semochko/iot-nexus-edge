---
title: "Operación"
description: "Poner en marcha Rasbora: requisitos, el primer arranque, los ajustes, el hardware, las copias y las actualizaciones."
order: 9
---

## Requisitos

- Una máquina Linux - para un sitio basta un ordenador de la clase Raspberry Pi;
- Docker con Compose v2 - todo se construye y funciona en contenedores.

## El primer arranque

```
make up-all
```

El primer arranque crea `.env` a partir de `.env.example` con contraseñas y
claves aleatorias (`make env`: solo eso); un `.env` existente no se cambia nunca.
Con imágenes y hasta el primer resultado: [Su primer sistema](../getting-started/first-system/).

Así arranca la plataforma (PostgreSQL con TimescaleDB, Redis, RabbitMQ, el
orquestador, la API, la pasarela de mensajes, la UI) con el núcleo de EdgeX y
el device-service. Entre como `admin` con `ADMIN_DEFAULT_PASSWORD` de `.env` y
cámbiela enseguida si la máquina es accesible desde fuera.

## Ajustes

Todos los ajustes están en `.env` (vea `.env.example`: cada valor está
comentado): los puertos, las contraseñas, la zona horaria del host (`TZ`), los
límites (tamaños de subida, los idiomas de la interfaz), la clave de cifrado
de la IA, los comandos del host. Nada está fijado en el código.

## Hardware

Los nodos del bus CAN necesitan el adaptador CAN del host conectado al
device-service; los nodos de red usan el broker MQTT. Mientras un nodo no esté
cableado, ejecútelo simulado: Nodos -> su fila -> simulado.

![Comunicación -> Buses: el estado, los errores y los dispositivos de cada línea](screen:communication-buses)

## Copias y actualizaciones

- Servicio -> Base de datos -> **Instantáneas del sistema**: guarde la
  configuración (dispositivos, nodos, procesos, usuarios, grupos) como un
  estado, descárguelo, aplíquelo o súbalo de nuevo, con una comprobación de
  compatibilidad previa.
- Registros: descárguelos o bórrelos hasta una fecha.
- Una actualización: obtenga la versión nueva y vuelva a `make up-all`: las
  migraciones se ejecutan al arrancar la API; los datos se conservan.

![Servicio -> Base de datos: qué ocupa espacio, las instantáneas y los registros](screen:service-database)

![Borrar los registros: una fecha, los objetos y cuánto ocupa cada uno](screen:logs-clear)

¿Algo no funciona? Cada mensaje y qué hacer con él: [Errores y soluciones](../troubleshooting/).
