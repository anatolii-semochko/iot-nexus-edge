---
title: "Añadir un dispositivo"
description: "Cómo entra un dispositivo nuevo en Rasbora: un tipo de la Biblioteca, un tipo propio del fabricante, el bus, la simulación y la conexión real."
---

Todos los dispositivos entran en Rasbora de la misma manera, sea una sonda de
pH, una bomba, un contador eléctrico o una bomba de calor entera. El sistema
tiene que saber **qué es** (su tipo en la Biblioteca) y **dónde está** (su bus y
su dirección). A partir de ahí el dispositivo tiene un valor en vivo, un
historial, límites y un lugar en el Panel, y el asistente de IA lo conoce.

Hay tres casos, del más fácil al que da más trabajo:

| Caso | Qué hace falta |
|---|---|
| El tipo ya está en la Biblioteca | Un formulario en la interfaz, sin código |
| Un dispositivo nuevo en un bus conocido | Su propio paquete: unos pocos archivos de texto |
| Una placa nueva sin protocolo propio | El paquete y un firmware sobre la biblioteca CANopen ya hecha |

## Cómo se describe un dispositivo

- **Dispositivo** - un valor o una acción: una temperatura, un caudal, la
  potencia de una bomba, un relé.
- **Nodo** - lo que cuelga del bus con una dirección y lleva varios
  dispositivos: un contador, un controlador, una placa de sondas. Cada
  dispositivo tiene en él un **rol** (`water-temperature`, `heater`): los
  procesos lo encuentran por el rol, no por el nombre.
- **Proceso** - la lógica: mantiene una temperatura, dosifica, vigila límites.
  Un sensor no lo necesita; su valor se ve igualmente.
- **Paquete** - la carpeta que lleva todo esto a la Biblioteca: la descripción,
  las reglas de seguridad, el icono, la documentación.

## Qué buses se admiten

| Bus | Para qué | Qué tiene que saber el sistema |
|---|---|---|
| **Modbus** TCP / RTU (RS-485) | Contadores, inversores, bombas, controladores industriales | El host o la línea serie, el Unit ID, el mapa de registros |
| **CANopen** | Placas propias, variadores, sensores | El Node ID y los objetos (índice, subíndice) |
| **CAN** | Placas sencillas con tramas propias | El identificador de la trama y el desplazamiento en ella |
| **MQTT** | Dispositivos con Wi-Fi y Ethernet | Los nombres del nodo y del dispositivo en el topic |

Un dispositivo que **solo tiene su propia API HTTP o en la nube** no se conecta
con el formulario: el paquete necesita un adaptador, un pequeño módulo que lee la
API y pasa los valores. Así llegan ya al sistema la previsión del tiempo y los
precios de la electricidad.

## 1. El tipo ya está en la Biblioteca

Temperatura, pH, presión, caudal, potencia, relé, válvula y decenas de otros ya
están ahí.

1. **Biblioteca** -> el tipo de dispositivo -> **Añadir dispositivo**.
2. El nombre, el nodo en el que está y su rol.
3. La conexión: **virtual** (el dispositivo se simula) o **física**: el
   transporte, la dirección y dónde está el valor. Si un valor es erróneo, el
   sistema lo rechaza al guardar y explica por qué.
4. El valor aparece al momento en **Dispositivos**, sin reiniciar nada.

![Añadir dispositivo: un medidor de potencia en Modbus TCP, con el transporte, su dirección y dónde está el valor](screen:device-add-physical)

Un nodo entero, por ejemplo la base de un acuario o un módulo de CO2, se añade
con **Añadir nodo**: sus dispositivos se crean juntos, según la lista de su tipo.
Desmarque lo que su unidad no tenga.

## 2. Un dispositivo propio: el paquete

Si la Biblioteca no tiene ese tipo, se describe con un paquete. Es una carpeta
con archivos de texto; el sensor más sencillo no necesita código.

| Archivo | Qué dice |
|---|---|
| `library.json` | El nombre y la descripción en la Biblioteca |
| `contract.schema.ts` | El tipo del valor, su unidad, si es de solo lectura o también de escritura |
| `edgex-device-profile.yaml` | Lo mismo para EdgeX, la capa que habla con los dispositivos |
| `safety.yaml` | Los estados en los que el dispositivo no debe estar nunca |
| `config/default-state.yaml` | El valor inicial para la simulación |
| `icon.svg`, `docs/README.md` | El icono y la documentación, que también lee el asistente de IA |

Por ejemplo, el contrato completo de un sensor de caudal de agua:

```ts
export const waterFlowContract = {
  deviceType: 'water-flow',
  readOnly: true,
  valueType: 'Float32',
  units: 'L/h',
  description: 'Water flow rate in a pipe, L/h - read-only sensor',
}
```

### Un dispositivo con varios valores: el nodo

Un contador o un controlador se describe en su `node.yaml`: el bus y dónde está
cada valor. En Modbus es el mapa de registros del manual del dispositivo:

```yaml
nodeType: grid-meter
bus:
  type: modbus-tcp
modbus:
  registers:
    voltage-l1: { table: holding, register: 19000, rawType: float32 }
    power:      { table: holding, register: 19026, rawType: float32, scale: 0.001 }
    frequency:  { table: holding, register: 19050, rawType: float32 }
```

Quien lo instala solo escribe la dirección: el tipo ya conoce los registros.

### Un dispositivo con Wi-Fi o Ethernet: MQTT

El dispositivo publica su valor y escucha las órdenes en dos topics; el valor es
texto simple (`21.5`, `true`):

```
<raíz>/<nodo>/<dispositivo>/state   el dispositivo -> Rasbora
<raíz>/<nodo>/<dispositivo>/set     Rasbora -> el dispositivo
<raíz>/<nodo>/status                online / offline (Last Will)
```

El broker de los dispositivos es solo para la red local: no lo abra a internet.

### Una placa propia

Para microcontroladores de la clase STM32 hay una pequeña biblioteca CANopen ya
hecha (`devices/firmware-lib/canopen-node`): el heartbeat, la lectura y escritura
de objetos, el envío de valores por temporizador. Los objetos son los mismos que
en `node.yaml`, y una comprobación compara con él el firmware. Así funcionan la
estación meteorológica y el nodo de luz.

## 3. Lo que se añade encima, si hace falta

- **Lógica** - un proceso: un horario, un objetivo, una calibración, la
  dependencia de otros servicios.
- **Seguridad** - las reglas de toda la instalación: qué detiene el dispositivo y
  qué da la alarma.
- **Un aspecto propio** - un control, una escena en el Panel. También sin ellos
  el dispositivo se ve y se maneja en las páginas comunes.
- **El asistente de IA** - lee la documentación del paquete; el paquete puede
  traer también sus propias tareas y prompts.

Cómo crear un proyecto para sus paquetes - [Ampliar](../extending/).

## Primero la simulación, luego el hardware

Se puede empezar antes de que exista la placa:

1. **Un dispositivo virtual** - el valor lo pone una persona o un modelo. Con él
   se ajustan el control, los límites y la interfaz.
2. **El emulador de dispositivos** - el mismo nodo responde por Modbus, CANopen o
   MQTT de verdad, según su descripción en la Biblioteca. También se le puede
   hacer callar o responder con un error, para ver cómo reacciona el sistema.
3. **El dispositivo real** - en sus ajustes la conexión se cambia a física. Los
   procesos, el historial y el Panel se quedan.

![Un bus emulado desplegado: cada dirección del emulador de dispositivos con sus dispositivos y lo que hace](screen:communication-emulator)

## Qué preparar

- el protocolo y el mapa de registros, objetos o topics;
- las unidades, los límites y cada cuánto cambia el valor;
- qué estado es seguro cuando se pierde la conexión;
- qué se puede controlar desde fuera y qué no;
- una unidad para las pruebas o, al menos, un intercambio grabado.

## Cómo comprobarlo

- **Comunicación -> Tramas** muestra cada intercambio: la dirección, los datos en
  bruto, el dispositivo, el tiempo de respuesta.
- En **Dispositivos** se ve si el dispositivo responde. Desconéctelo y compruebe
  que pasa a DOWN y que llega un mensaje.
- En un actuador, compruebe aparte el estado seguro: qué hace cuando falta el
  controlador o el bus.

¿Algo no funciona? Cada mensaje y qué hacer con él: [Errores y soluciones](../troubleshooting/).
