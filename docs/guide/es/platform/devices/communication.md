---
title: "Comunicación"
description: "Cómo se comunica la instalación: los buses y sus tramas, el bus de eventos interno de la plataforma y Rasbora como equipo Modbus para un SCADA."
order: 3
---

El camino de un valor - un enlace, las tramas que pasan por él, un evento
dentro de la plataforma y lo que un sistema externo lee y escribe - en una
página con cuatro pestañas.

![La página Comunicación: la pestaña Buses - cada enlace con su estado, su tráfico, sus errores y sus dispositivos](screen:communication-buses)

**Buses** - cada enlace que ha usado el servicio de dispositivos: una interfaz
CAN, un host Modbus TCP, una línea serie (RS-485) - en el puerto propio del
dispositivo o tras un convertidor Ethernet (`rtuovertcp://host:port`: las
tramas RTU viajan por TCP) -, el broker de los nodos de red (MQTT).

- **Estado** - activo (el enlace está abierto ahora) o caído.
- **Recibidos / Enviados** - tramas CAN; respuestas y peticiones Modbus;
  mensajes MQTT. El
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

**Ajustes del bus** - el engranaje de una fila (o **Nuevo bus**) da a un
enlace un nombre y una descripción. Un bus se reconoce por la dirección que ya
indican sus dispositivos (`tcp://10.0.0.5:502`, `rtu:///dev/ttyUSB0`,
`tcp://can-hub:7000`), así que no hay que cambiar ningún dispositivo. En
Modbus el bus guarda además los ajustes del propio enlace, que prevalecen
sobre lo que repite cada dispositivo: la velocidad, la paridad y los bits de
parada de una línea serie, el tiempo de espera de una petición, sus reintentos
y una pausa entre peticiones (para un dispositivo lento). Un puerto serie es
una línea: si un dispositivo pide otra velocidad u otro formato, aparece bajo
el enlace (**Dispositivos que piden otros parámetros de línea**). Basta con
fijar la línea una vez en el bus para que todos sus dispositivos la sigan. Un
bus que aún no usa ningún dispositivo aparece como "aún sin dispositivos". La
velocidad de CAN la fija el sistema operativo y el broker MQTT el servicio,
por eso sus buses solo tienen nombre y descripción.

![Un bus emulado desplegado: cada dirección del emulador de dispositivos con sus dispositivos y lo que hace](screen:communication-emulator)

**Un bus emulado** - un bus en cuyos ajustes figura un **Emulador** (la
dirección de una línea del emulador de dispositivos) lleva la marca
**Emulado**: sus dispositivos no son hardware, sino el emulador, que los
reproduce con el mismo protocolo a partir de sus descripciones en la
Biblioteca - el mapa de registros de un contador, los objetos de un nodo
CANopen, los topics de un nodo de red - y responde como ellos: rechaza una
dirección fuera del mapa y no deja escribir una medida. Rasbora habla con él
igual que con la línea real; solo los valores de la simulación siguen otro
camino - el canal propio del emulador, no el bus, igual que un contador real
mide la tensión en sus bornes y no la recibe del maestro. Despliegue la fila:
cada dirección (una unidad Modbus, un nodo CANopen, un nodo MQTT) con sus
dispositivos y lo que hace - **Responde**, **No responde** (el maestro agota el
tiempo; un nodo CANopen desaparece del bus, un nodo de red queda offline) o
una excepción (Modbus 04, 06, 0B; un aborto SDO de CANopen). Rasbora ve
entonces cómo es un fallo real - los dispositivos DOWN, el estado del nodo, los
tiempos agotados en el monitor de tramas - y se recupera del mismo modo.
Cambiarlo requiere el permiso de simular. Un bus sin emulador es real: ninguna
simulación escribe en él.

![La pestaña Tramas: el monitor de tramas en vivo - cada intercambio con su dirección, sus datos, sus dispositivos y su tiempo de respuesta](screen:communication-frames)

**Tramas** - el monitor de tramas en vivo: cada intercambio en los buses en el
momento en que ocurre, el más reciente arriba. Como un analizador de bus, pero
se ve al instante a qué dispositivo pertenece cada trama.

- **Dirección** - un identificador CAN, una dirección de dispositivo Modbus con la
  función y su rango (`03 holding 19026 x2` - leer dos registros holding desde
  19026), un topic MQTT; RX / TX - una trama CAN recibida o enviada.
- **Datos** - los bytes de una trama CAN, los registros de una respuesta o de
  una escritura Modbus, el contenido de un mensaje MQTT - en hexadecimal, tal
  como pasaron por el cable.
- **Dispositivos** - de quién es el valor que lleva la trama, con sus nodos.
- **Resultado** - el tiempo de respuesta o el error: un tiempo agotado, una
  excepción Modbus, un enlace perdido.

Filtre por bus, enlace, dispositivo y resultado, o busque una dirección, un
registro o un valor; Pausa detiene el flujo para leerlo, la papelera lo vacía.
El servicio de dispositivos guarda los últimos intercambios de cada enlace
para el monitor (`BUS_MONITOR_FRAMES`, 2000 por defecto), así que un
dispositivo que se lee de vez en cuando no se pierde junto a un medidor
consultado cada segundo. Elegir un bus, un enlace o un dispositivo busca en
todo lo guardado, y las listas ofrecen cada enlace y dispositivo que conoce el
servicio, aunque aún no haya ninguna trama suya en pantalla. Aquí un orden de palabras cruzado o
un registro vecino se ve enseguida: los registros en bruto junto al
dispositivo que los lee.

![La pestaña Eventos: cada valor y cada comando según llega](screen:live-events)

**Eventos** - cada valor y cada comando del bus de eventos interno según
llega, con un filtro: para ver respirar al sistema o encontrar un dispositivo
que habla demasiado o demasiado poco.

![La pestaña Interfaces: el servidor Modbus TCP - sus mapas de exportación, sus clientes, las escrituras desde fuera con su resultado](screen:communication-interfaces)

**Interfaces** - Rasbora visto desde fuera: un SCADA, un PLC o un sistema de
gestión de edificios lee la instalación como un equipo Modbus TCP corriente.

- **Mapas de exportación** - cada proceso **Modbus TCP Server** (Procesos): su
  dirección de equipo (Unit ID), cuántos tags exporta, si se permiten
  escrituras desde fuera, en nombre de quién actúa, sus peticiones, rechazos y
  errores. Un problema del mapa (dos tags en un mismo registro, una Unit ID
  ocupada dos veces) aparece bajo su nombre.
- **Clientes** - quién ha preguntado últimamente: la dirección, la Unit ID,
  las peticiones.
- **Escrituras desde fuera** - cada escritura que pidió un cliente, hecha o
  rechazada, con el dispositivo y el valor; un rechazo - con la excepción
  Modbus que recibió el cliente y el motivo.

El mapa es la configuración del proceso: cada tag - un dispositivo, una tabla
(registros holding / input, coils, entradas discretas), el registro, el tipo
(entero de 16 / 32 bits o float, el orden de palabras) y la escala. Las
escrituras siguen desactivadas hasta que el mapa las permite y el tag está
marcado como escribible; entonces una escritura va como un comando de la
persona indicada en el campo **Acts as** del proceso - con sus derechos, al
registro de comandos ("via" el proceso), a través de los estados prohibidos y
los enclavamientos. El puerto solo se publica en esta máquina, salvo que
`MODBUS_SERVER_BIND` indique la dirección de la red.

El engranaje de la fila de un mapa abre los ajustes de su proceso en esta
misma pestaña: el unit ID (el grupo y el nodo, la carpeta, el bus y el node
ID), las escrituras activadas o no y las etiquetas, cada una con su
dispositivo (se busca por una parte de su nombre o del de su nodo) y su lugar.
El formulario sigue el esquema del tipo de proceso, y ese mismo esquema
comprueba lo que se guarda. Sobre los mapas de cada adaptador se ven los
ajustes del propio servicio (su puerto, su broker, su identidad). Se fijan en
el entorno donde se despliega el sistema, no en esta página: abrir un puerto a
una red lo decide quien responde del despliegue.

![La pestaña Interfaces, Sparkplug B: el nodo en el broker - su topic, BIRTH y DATA, sus comandos](screen:communication-sparkplug)

**Sparkplug B** - la misma instalación en un Unified Namespace de MQTT: cada
proceso **Sparkplug B Edge Node** es un nodo (`spBv1.0/<grupo>/.../<nodo>`)
cuyos valores de dispositivos ve un host como Ignition o HiveMQ sin
configurar nada. El nodo anuncia cada métrica con su nombre, su tipo y su
valor (BIRTH) y después solo envía lo que cambia (DATA); si se corta la
conexión, el broker anuncia su fin (el Will de la sesión). Un comando del host
(NCMD / DCMD) es una escritura como cualquier otra: desactivada hasta que el
mapa permite comandos y la métrica es escribible, y entonces un comando de la
persona en cuyo nombre actúa el proceso. Un host siempre puede pedir de nuevo
los anuncios (Node Control/Rebirth). La tabla muestra el topic del nodo, sus
mensajes BIRTH y DATA y el bdSeq de la sesión; las escrituras - el comando
(DCMD / NCMD), el dispositivo Sparkplug y la métrica.

![La pestaña Interfaces, OPC UA: el endpoint del servidor, la carpeta del proceso, las escrituras desde fuera](screen:communication-opcua)

**OPC UA** - la instalación como servidor OPC UA (`opc.tcp://<host>:4840`):
cada proceso **OPC UA Server** es una carpeta bajo Objects / Rasbora, y sus
tags, variables en subcarpetas (una "/" en el nombre), con la unidad en la
descripción. Un cliente - UaExpert, un SCADA, un MES - recorre el árbol, lee
los valores y se suscribe a ellos; un cambio le llega en cuanto los valores
se vuelven a leer. Un Write se rechaza (BadNotWritable) hasta que el mapa
permite escrituras y el tag es escribible; entonces va como un comando de la
persona en cuyo nombre actúa el proceso, y un rechazo vuelve como
BadUserAccessDenied (derechos), BadOutOfRange (el valor) o BadInvalidState (un
enclavamiento). El servidor funciona sin cifrado ni inicio de sesión, así que
su puerto se queda en esta máquina salvo que `OPCUA_SERVER_BIND` indique una
red de confianza.

**Un dispositivo que no responde** (DOWN - Dispositivos, «¿Responde un
dispositivo?») llega a cada interfaz en su propio estándar, no como un valor
viejo: el servidor Modbus TCP responde con la excepción **0B** (el dispositivo
de destino de la pasarela no responde); OPC UA devuelve
**Bad_CommunicationError** y avisa a la suscripción; Sparkplug B publica la
métrica como **null**, y un dispositivo Sparkplug cuyas métricas no responden
todas muere (**DDEATH**) y nace de nuevo (**DBIRTH**) en cuanto una responde;
el nodo CANopen aborta el SDO con **0606 0000h** (acceso fallido por un error
de hardware).

**CANopen** - en los dos sentidos. Hacia dentro, un dispositivo puede ser un
objeto del diccionario de un nodo CANopen (el transporte `canopen`): Rasbora
lo lee y lo escribe por SDO - un texto de más de 4 bytes (las líneas de
una pantalla) por segmentos - en el mismo bus CAN que sus propios nodos,
arranca el nodo (NMT) - y de nuevo cuando se reinicia - y vigila su latido
(700h + Node-ID); un valor que el nodo envía por sí mismo en un TPDO lo toma
de su última trama (`pdo` y `pdoOffset` del dispositivo), sin preguntar nada
en el bus; una trama demasiado antigua no da valor. Los nodos propios de la
plataforma (el nodo de control, la estación meteorológica, la luz del acuario
y su panel) son nodos CANopen desde su firmware 2.0. Hacia fuera, cada proceso **CANopen Device**
convierte al propio Rasbora en un nodo CANopen: sus tags como objetos del
área del fabricante (0x2000-0x5FFF), un TPDO con los valores elegidos en
estado operativo, su heartbeat - para un PLC o el maestro CANopen de una
máquina, que importa el archivo **EDS** del nodo desde esta pestaña. Una
escritura del maestro se rechaza (abort 0x06010002) hasta que el mapa permite
escrituras; entonces va como el comando de la persona en cuyo nombre actúa el
proceso. Un stack sin interfaz CAN usa el bus software (`tcp://can-hub:7000`),
como la demo.

¿Algo no funciona? Cada mensaje y qué hacer con él: [Errores y soluciones](../../../troubleshooting/).
