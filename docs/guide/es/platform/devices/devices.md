---
title: "Dispositivos"
description: "Los dispositivos: sus valores, modos, simulación, registro y control de heartbeat."
order: 2
---

![La página «Dispositivos»](screen:devices)

Cada dispositivo con su nodo, tipo, valor y la hora de lectura; los valores
atrasados se resaltan. Un dispositivo físico que no responde (el bus caído,
un tiempo de espera agotado) también pasa a **Error**: el motivo aparece al
pasar el ratón por el estado y en la pestaña «Valor» de la fila (**Error de
lectura**); la siguiente lectura correcta lo borra.

- **El valor** - en vivo (sin recargar); las unidades; en un dispositivo que
  puede controlar, su valor manual o comando.
- **Auto / Manual** - un recurso sigue a los procesos (Auto) o al valor de una
  persona (Manual); las reglas de seguridad rechazan una combinación
  prohibida.
- **La fila** - despliéguela para la información (backend, nombre y estado en
  EdgeX, capacidades, creado), los ajustes del valor, los medios (las imágenes
  de una cámara), el registro de datos y el control de heartbeat.
- **Simulado** - el valor de un dispositivo simulado se puede fijar en el
  sitio.
- **Grupos** - grupos de dispositivos para la vista de negocio.

![Un dispositivo desplegado - su información y sus ajustes](screen:devices-expanded)

## Los ajustes de un dispositivo

El botón de ajustes de la fila:

- **Nombre**; **Nodo** - el nodo al que pertenece (o ninguno: un dispositivo
  independiente);
- **Conexión** - virtual o física y, si es física, su transporte y su
  dirección (abajo);
- **ID físico** - su dirección en el bus o en EdgeX, para la unidad real;
- **Grupos de dispositivos** - los grupos de negocio en los que está;
- **Color de fondo cuando está activo** - cómo se iluminan su fila y su ficha al
  encenderse;
- **Simular** - si la simulación interpreta este dispositivo.

El dispositivo de una cámara tiene la pestaña **Medios**: la última imagen, las
guardadas, **Subir imagen** y **Eliminar imagen** (con todo lo guardado con
ella).

## La conexión: virtual o física

Un dispositivo es **virtual** (lo interpreta la simulación) o **físico**: un
equipo real en uno de los transportes del servicio de dispositivos. La
conexión se fija al añadirlo (Biblioteca -> el tipo de dispositivo ->
**Añadir dispositivo**) y se cambia en sus ajustes.

![Añadir dispositivo: un medidor de potencia en Modbus TCP, con el transporte, su dirección y dónde está el valor](screen:device-add-physical)

- **Transporte** - Modbus, CAN, CANopen o MQTT; el formulario muestra solo sus
  campos. Modbus: el modo (tcp, con host y puerto; rtu, con el puerto serie,
  su velocidad y su formato de trama) y el Unit ID. CAN: el bus (se sugieren
  los conocidos), el CAN ID, el desplazamiento en bytes y el prefijo de
  trama. CANopen: el bus y el Node ID. MQTT: el nodo y el dispositivo del
  topic.
- **Dónde está el valor** - en Modbus, la tabla, la dirección del registro,
  el tipo de valor, el orden de palabras, la escala y el desplazamiento; en
  CANopen, el índice, el subíndice y el tipo de dato. Normalmente ya lo
  indica el tipo de dispositivo: un campo vacío toma el suyo.
- **Se comprueba al guardar** - un valor erróneo (un modo desconocido, un
  registro que falta) se rechaza en el acto con el motivo, no en la primera
  lectura.

![Los ajustes de un dispositivo físico: la potencia del medidor de red en Modbus TCP](screen:device-connection)

Cambiar la conexión de un dispositivo en uso es un paso de puesta en marcha,
no un interruptor: el dispositivo la usa desde la siguiente lectura, sin
reinicio, y el valor anterior no se conserva; lleva antes a un estado seguro
un actuador en marcha. Un nodo entero pasa del equipo real a la simulación en
la página de nodos (**físico / simulado**). Ver y cambiar la conexión
requiere el derecho de registrar dispositivos, porque muestra hosts y buses.
