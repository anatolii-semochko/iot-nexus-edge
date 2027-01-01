---
title: "Errores y soluciones"
description: "Qué significa cada mensaje de Rasbora y qué hacer: arranque, inicio de sesión, Modbus, CANopen y MQTT, órdenes, asistente de IA."
---

Rasbora no tiene números de error propios: el mensaje dice con palabras qué ha pasado. Los números que sí verá, como
`SDO abort 0x06020000`, son de los protocolos y también se explican aquí. Copie una parte de su mensaje en la búsqueda
de esta página.

## Dónde mirar primero

- **No arranca** - `make ps` muestra qué servicio no funciona y `make logs`, por qué.
- **Un dispositivo no responde** - [Comunicación](../platform/devices/communication/) -> **Buses**: el último error de
  cada línea y su hora; **Tramas**: qué se preguntó y qué se respondió exactamente.
- **Una orden no tuvo efecto** - [Registros](../platform/logs/logs/): quién la envió, cuándo y en qué quedó.

Cómo surge un aviso, quién se entera y cuándo desaparece, en un esquema:
[La vida de una alarma](https://rasbora.org/es/engineers/data-flow/#alarm).

## Arranque

| Mensaje | Qué significa y qué hacer |
|---|---|
| `Port 8080 is taken by another program` | El mensaje indica el ajuste. Ponga otro número en `.env`, por ejemplo `UI_PORT=8090`, y ejecute de nuevo `make up-all` |
| `Not ready after 180 seconds` | `make ps` muestra qué servicio no funciona y `make logs`, por qué. En un ordenador lento el primer arranque puede tardar más: abra la página un minuto después |
| `Cannot connect to the Docker daemon` | Docker está instalado, pero no en marcha: `sudo systemctl start docker` |
| `permission denied`, `docker.sock` | Su usuario aún no puede usar Docker: `sudo usermod -aG docker $USER`; después cierre la sesión y vuelva a entrar |
| `docker: 'compose' is not a docker command` | Falta el complemento Compose v2: [cómo instalarlo](https://docs.docker.com/compose/install/) |
| `no space left on device` | El disco está lleno; `docker system df` muestra lo que ocupa Docker |
| `SERVICE_API_TOKEN is empty` | Los servicios se reconocen por esta clave. Ponga en `.env` una cadena larga y aleatoria: la genera `openssl rand -hex 32` |
| `Missing required environment variable: …` | Su `.env` es más antiguo que el núcleo. Copie la línea indicada de `.env.example` a `.env` y arranque de nuevo |

## Inicio de sesión y permisos

| Mensaje | Qué significa y qué hacer |
|---|---|
| 502 | La API aún está arrancando: espere unos segundos. Si continúa, `make logs` indica el motivo |
| `invalid username or password` | La primera vez entre como `admin` con `ADMIN_DEFAULT_PASSWORD` de `.env`. Si la cuenta está desactivada, el mensaje es el mismo, a propósito: así nadie averigua qué cuentas existen |
| `too many sign-in attempts - try again later` | Cinco contraseñas erróneas en 15 minutos: espere y vuelva a intentarlo. Los límites están en `.env`: `LOGIN_MAX_FAILURES` y `LOGIN_WINDOW_MINUTES` |
| `the session is over - sign in again` | La sesión ha terminado. Vuelva a entrar; en el servidor no se pierde nada |
| `forbidden` | Su rol no permite esta acción. Puede ampliarlo quien administra los usuarios: [acceso](../platform/configuration/users/) |
| `sign in to change this` | Un invitado solo puede mirar. Entre con su propia cuenta para cambiar algo |
| `The browser translated the page and the interface lost its place` | Desactive la traducción del navegador para este sitio y elija el idioma en la cabecera de la interfaz |

## Modbus

El texto aparece en Comunicación -> Buses, en el monitor de tramas y en el registro de device-service. Una excepción es buena noticia: el dispositivo está vivo y ha respondido.

| Mensaje | Qué significa y qué hacer |
|---|---|
| `request timed out` | Nadie ha respondido. En RS-485: la dirección del dispositivo, la velocidad y la paridad; después, A y B cruzados; después, las resistencias terminales. En TCP: la dirección, el puerto 502 y el cortafuegos. Un dispositivo lento necesita más tiempo de espera en los ajustes del bus |
| `bad crc`, `short frame` | Se ha oído algo, pero dañado: suele ser otra velocidad o paridad, dos dispositivos con la misma dirección o una línea sin resistencias terminales |
| `illegal function` (01) | El dispositivo no admite este tipo de petición. A menudo un registro holding es en realidad input, o al revés |
| `illegal data address` (02) | No existe ese registro. Compare con la tabla del fabricante: muchos cuentan desde 1 y el protocolo, desde 0; pruebe con uno menos |
| `illegal data value` (03) | El dispositivo rechaza el valor o la cantidad de registros por petición. Compruebe el rango y la escala |
| `server device failure` (04) | El dispositivo comunica una avería propia: mire su pantalla y su manual |
| `server device busy` (06) | Está ocupado con algo largo. Ayuda una pausa entre peticiones en los ajustes del bus |
| `gateway target device failed to respond` (0B), `gateway path unavailable` (0A) | El conversor Ethernet ha respondido; el dispositivo que hay detrás, no. Revise el lado RS-485: dirección, velocidad, cables |
| `the input table is read-only` | Los registros input y las entradas discretas no se pueden escribir en ningún dispositivo. Para una orden, busque el registro holding o la bobina |
| `open: … no such file or directory` | El servicio no ve el puerto serie. `ls /dev/ttyUSB*` en el ordenador muestra su nombre; el mismo puerto debe pasarse al contenedor `device-service` (`devices:` en su archivo compose) |

## CAN y CANopen

| Mensaje | Qué significa y qué hacer |
|---|---|
| `lookup CAN interface "can0"` | El servicio no ve el adaptador. Compruebe en el ordenador `ip link show can0`; si está, actívelo: `sudo ip link set can0 up type can bitrate 500000` (la velocidad de su bus). También debe verlo el contenedor `device-service`, y hay que volver a pasárselo cuando el contenedor se reinicia |
| `write CAN frame: no such device or address` | La interfaz ha desaparecido: se desenchufó el adaptador o se reinició el contenedor `device-service` y `can0` volvió al ordenador. Al volver a enchufarlo, el servicio la abre solo; tras un reinicio hay que pasar `can0` de nuevo al contenedor |
| `can0` desaparece al reiniciar el ordenador | `ip link set` dura hasta el siguiente reinicio. Para hacerlo permanente, describa `can0` y su velocidad en un archivo de `systemd-networkd` |
| `no data received yet for CAN ID …` | Todavía no ha llegado ninguna trama con ese número. Mire en el monitor qué llega: otro ID indica otra dirección de nodo; silencio, la velocidad, los cables o las dos resistencias de 120 Ω |
| `no answer on 0x58A within …` | El nodo CANopen no ha respondido. Su dirección es el número menos 0x580: compárela con los interruptores o los ajustes del nodo |
| `no TPDO … from node … within …` | El nodo no envía este valor por sí mismo. Quizá no está arrancado (NMT) o tiene ese TPDO desactivado. Se puede leer por SDO, sin `pdo` |
| `SDO abort 0x06020000: the object does not exist`, `0x06090011: the subindex does not exist` | El nodo ha respondido: no tiene ese objeto. Compare el índice y el subíndice con el archivo EDS del fabricante |
| `SDO abort 0x06010002: the object is read-only` | Un valor medido no se puede escribir. Para una orden, busque el objeto del valor de consigna |
| `SDO abort 0x06070010: data type does not match (length)` | El tipo de la descripción tiene otra longitud: por ejemplo, `int32` donde el nodo guarda `int16` |
| `SDO abort 0x06090030: value range exceeded` | El valor está fuera de lo que admite el nodo. Compruebe la unidad y la escala: 25,0 °C suele escribirse como 250 |
| `SDO abort 0x08000022: data cannot be transferred - the device's state` | El objeto es correcto, el momento no: el accionamiento está en marcha o aún no está habilitado. El manual indica en qué estado acepta el valor |

## MQTT y nodos de red

| Mensaje | Qué significa y qué hacer |
|---|---|
| `MQTT transport: not connected to …` | No se llega al broker. Compruebe con `make ps` si `device-mqtt-broker` funciona; si el broker es suyo, su dirección |
| `no data received yet on …` | El nodo aún no ha escrito en este topic. El mensaje muestra exactamente el que se espera: compárelo, letra por letra, con el que envía el nodo |
| `invalid Bool payload`, `invalid Float32 payload` | El topic es correcto; el contenido, no: se espera el valor solo, como `23.5` o `true`, sin unidad y sin JSON alrededor |
| `MQTT topic … is already bound to device …` | Dos dispositivos comparten un topic. Asigne a uno de ellos otro nodo u otro rol |

## Órdenes, procesos, ajustes

| Mensaje | Qué significa y qué hacer |
|---|---|
| `forbidden state` | Una regla de seguridad ha detenido la orden: por ejemplo, dos relés que nunca deben estar activos a la vez. El motivo indica la regla. Es una protección, no una avería |
| `EdgeX rejected the write` | La orden llegó a la pasarela, pero el dispositivo no la aceptó. El motivo es el error del propio bus: búsquelo en las tablas de arriba |
| Un dispositivo no obedece a su proceso | Probablemente está en MANUAL: la mano de la persona manda y el proceso espera. Devuélvalo a AUTO en **Dispositivos** |
| `… was changed by … - reload and edit again` | Mientras editaba, alguien guardó los mismos ajustes. Recargue, vea ese cambio y haga el suyo: así no se sobrescribe el trabajo de nadie |
| `invalid config: …` | Un valor no cabe en los límites del paquete. El campo y el límite se indican tras los dos puntos |
| `Pending restart` | El proceso existe, pero su código aún no está cargado. Los paquetes se leen al arrancar: compruebe que la carpeta del paquete está en el proyecto y ejecute `make up-all` |
| `the process acts for no one` | Un proceso que recibe órdenes de fuera necesita una persona en cuyo nombre actúa. Rellene el campo **Actúa como** en sus ajustes |
| `… envejece antes que las demás`, `… pierde más que las demás` | Una batería almacena o devuelve bastante menos que el resto. Compárelas en **Desgaste y uso**, en la escena de energía: quizá está en un lugar más cálido o tiene un módulo débil. Con **Cuidar las débiles** trabajará menos |
| `… de su capacidad; hay que cambiarla` | La batería se ha gastado hasta el límite de los ajustes (70 %). Sigue funcionando, pero almacena menos: planifique el cambio |
| `… demasiado caliente: así envejece antes` | La batería supera los 45 °C. Revise la ventilación y lo que tiene al lado |

## No hay mensaje, pero algo va mal

Estos casos vienen de nuestro propio trabajo con Rasbora.

| Mensaje | Qué significa y qué hacer |
|---|---|
| Los valores cambian, pero la placa no hace nada | El nodo sigue simulado: las órdenes van a su gemelo virtual, no al cable. Páselo a real en **Nodos** |
| Los horarios se ejecutan con una o dos horas de diferencia | Los contenedores están en otra zona horaria. Defina `TZ` en `.env`, por ejemplo `TZ=Europe/Madrid`, y ejecute `make up-all` |
| Ningún dispositivo tiene valor y en el registro de la API aparece `ECONNREFUSED` | Se ha cambiado un puerto interno en `.env`. Los servicios se encuentran por `EDGEX_…_PORT`: déjelos como en `.env.example`. Los puertos para su ordenador llevan `_HOST_PORT` en el nombre |
| Cambió el archivo de perfil de un dispositivo y no pasa nada | La pasarela lee el archivo una sola vez, al registrar el dispositivo; después su registro dice `using the existing one`. Actualice el perfil ya registrado en EdgeX (core-metadata) |

## Una placa propia

| Mensaje | Qué significa y qué hacer |
|---|---|
| Un ESP32 se reinicia al activarse la Wi-Fi | La alimentación cae un instante (brownout). Use 5 V de una fuente de al menos 1 A y ponga un condensador de 470-1000 µF junto a los pines de alimentación |
| El ordenador no ve una Blue Pill por USB | Muchas placas baratas llevan una resistencia incorrecta en la línea USB (PA12). Grábela con un ST-Link: así no depende del USB |
| `'CAN_HandleTypeDef' was not declared` | En la compilación para STM32, CAN viene desactivado. Añada `-D HAL_CAN_MODULE_ENABLED` a `build_flags` en `platformio.ini` |

## Asistente de IA

| Mensaje | Qué significa y qué hacer |
|---|---|
| `the assistant is off for …` | No tiene ningún modelo de lenguaje conectado. Servicio -> Config -> AI: [conexiones](../ai/connections/) |
| `AI_SECRETS_KEY is not set in .env` | La clave del modelo se guarda cifrada y falta con qué cifrarla. Ponga ahí la salida de `openssl rand -hex 32` y arranque de nuevo. Conserve ese valor: sin él no se pueden leer las claves guardadas |
| `…: 401` del proveedor del modelo | El proveedor no acepta la clave: se copió incompleta o fue revocada. Ponga una nueva en la conexión |
| `…: 429` del proveedor del modelo | Es el límite del proveedor o se ha agotado el saldo. Rasbora ya ha repetido la petición; mire su cuenta en el proveedor |
| `the connection's daily token limit … is reached`, `your daily AI tokens … are used up` | Es el límite que fijó usted o su administrador. Mañana empieza de nuevo; se cambia en la conexión o en la cuenta de la persona |
| `outside the limits set for the AI: …` | La IA ha pedido más de lo que usted le permite. No se ha cambiado nada. Si la propuesta es sensata, una persona puede hacer el cambio a mano |
| `the proposal has expired - ask for a new one` | Una orden espera 15 minutos; un cambio de ajustes, un día. Después la situación puede ser otra: vuelva a pedirla |
| `the readings have changed since the proposal` | Los valores en los que se basaba el consejo ya son otros. La tarjeta muestra cuáles: decida de nuevo |
| `a valid MCP token is required` | Un agente externo ha llegado sin token o con uno antiguo. Se crea otro en Servicio -> Config -> AI -> MCP access |

## ¿No encuentra su mensaje?

[Escríbalo en GitHub](https://github.com/anatolii-semochko/rasbora/issues/new/choose): el mensaje, qué hizo antes y las
últimas líneas de `make logs`. Quite antes las contraseñas y las claves. La respuesta se añadirá a esta página para que
la siguiente persona la encuentre aquí.
