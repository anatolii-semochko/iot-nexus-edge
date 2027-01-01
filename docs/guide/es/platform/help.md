---
title: "Ayuda en la interfaz"
description: "El «?» de la cabecera: qué es la página y qué significa cada parte, en el propio sistema y sin internet."
order: 9
---

Las pantallas siguen limpias: sin avisos junto a los campos ni visitas guiadas.
Cuando surja una duda, pulse el **?** de la cabecera (una ventana grande tiene el
suyo junto al título).

![La ayuda abierta: la tarjeta explica la página y los puntos señalan qué más se puede explicar](screen:help)

1. Una tarjeta pequeña dice qué es la página y qué se puede hacer en ella.
2. Aparecen puntos en las partes que tienen explicación. Pulse una: la tarjeta la
   explica y no ocurre nada más.
3. **Más en la guía** abre la página completa en otra pestaña: lo que tenga
   abierto aquí se queda como está. **Preguntar a la IA** empieza una conversación
   sobre esta página.
4. Cierre la tarjeta (la cruz o Esc) y la página queda como antes.

Un problema también se explica solo: ábralo en la lista y dirá qué ha pasado y qué
hacer.

Los textos salen de esta misma guía, así que funcionan sin internet y en su
idioma. Aquí están todos.

<!-- help: page.dashboard platform/dashboard -->
## El Panel

Todo lo que usted cuida, en tarjetas.

- **Una tarjeta con imagen** abre su objeto a toda página.
- **Una carpeta** abre el nivel siguiente: energía, calefacción, acuarios.
- **Debajo de las tarjetas** está el conjunto de un vistazo.

Usted ve solo lo que permite su rol.

<!-- help: dashboard.cards platform/dashboard -->
## Las tarjetas

La imagen de una tarjeta está viva: muestra el objeto tal como está ahora. Las tarjetas, su orden y sus imágenes se eligen en **Servicio - Configuración - Panel**.

<!-- help: page.ai ai -->
## El asistente de IA

Pregunte con sus palabras: qué pasa, por qué, qué hacer.

- Lee estados, gráficos, registros y esta guía.
- Lo que puede cambiar lo fijan sus permisos; normalmente propone y usted acepta.
- Sus conversaciones quedan a la izquierda.

<!-- help: page.nodes platform/devices/nodes -->
## Nodos

Un nodo es una placa o un equipo con varios dispositivos: un controlador, un contador, una bomba de calor.

- **Vea al momento** cuál no responde.
- **Abra una fila**: los dispositivos del nodo y los cortes de conexión.
- **Cambie** el nombre, el grupo, la foto y el lugar en el mapa.

<!-- help: nodes.list platform/devices/nodes -->
## El estado de un nodo

Sale de sus dispositivos: si responden todos, bien; si faltan algunos, una advertencia; si no responde ninguno, un error. **Simulado** significa que un modelo hace de nodo, sin equipo real detrás.

<!-- help: page.devices platform/devices/devices -->
## Dispositivos

Cada sensor, interruptor y motor con su valor en este momento.

- **Encuentre** uno por parte de su nombre o filtre por estado.
- **Contrólelo** a mano, si tiene permiso.
- **Abra una fila**: sus datos, su conexión y su registro.

<!-- help: devices.list platform/devices/devices -->
## La fila de un dispositivo

**Auto**: lo controlan los procesos. **Manual**: vale su valor hasta que vuelva a **Auto**.

Un valor que no llegó a tiempo aparece resaltado. **Error** significa que el dispositivo no responde; el motivo está en la fila.

<!-- help: page.simulator platform/devices/simulator -->
## El simulador

Pruébelo todo sin equipos: cambie el valor de un sensor, active una avería y vea cómo reaccionan los procesos. Aquí no se acciona nada real.

<!-- help: page.library platform/configuration/library -->
## La biblioteca

Descripciones listas de dispositivos, nodos y procesos.

- **Ábrala**: qué es, qué necesita, qué modelos reales hay.
- **Añádala** a su sistema con el botón de la fila.

Un nodo nuevo empieza simulado, así puede comprobarlo todo antes de cablear.

<!-- help: page.processes platform/processes -->
## Procesos

Un proceso es quien hace el trabajo: mantiene la temperatura, carga las baterías, vigila la conexión.

- **Abra una fila**: qué está haciendo ahora.
- **Inícielo o deténgalo**, si tiene permiso.
- **El primer botón** de la fila abre sus ajustes.

<!-- help: processes.tabs platform/processes -->
## Las pestañas

**Panel**: los resúmenes. **Controlable**: los que inician y detienen las personas. **Permanente**: los propios del sistema, que siempre funcionan. **Ajustes**: mensajes, avisos sonoros y registro para todos.

<!-- help: page.communication platform/devices/communication -->
## Comunicación

Cómo habla el sistema con los equipos.

- **¿Un dispositivo calla?** Empiece por **Buses**: qué línea tiene errores.
- **¿Envía algo?** **Tramas** muestra el intercambio tal cual.
- **¿Otro sistema lee desde aquí?** Mire **Interfaces**.

<!-- help: communication.tabs platform/devices/communication -->
## Las pestañas

**Buses**: las líneas y sus dispositivos. **Tramas**: cada petición y cada respuesta. **Eventos**: los valores según llegan. **Interfaces**: lo que leen desde aquí SCADA y otros sistemas.

<!-- help: page.logs platform/logs/logs -->
## Registros

Qué pasó, cuándo y quién lo hizo. Elija una pestaña y acote por fecha, objeto o parte del texto.

<!-- help: logs.tabs platform/logs/logs -->
## Las pestañas

**Comandos**: quién accionó qué, una persona, un proceso o la IA. **Dispositivos**: los valores registrados. **Mensajes**: advertencias y errores. **Propuestas de IA**: qué propuso la IA y qué decidieron las personas.

<!-- help: page.notifications platform/notifications -->
## Notificaciones

Problemas que necesitan a una persona y cómo se le avisa.

- **Problemas ahora**: asuma uno y los demás verán que está en ello.
- **De qué avisarme**: por correo, por Telegram o de ninguna forma, sobre qué y a qué horas.

<!-- help: page.users platform/configuration/users -->
## Usuarios

Quién entra y qué puede hacer.

- **Usuarios**: las personas y sus roles.
- **Roles**: qué ve, controla y ajusta cada rol.
- **Invitado**: qué se ve sin iniciar sesión.

¿Alguien se ha ido? Desactive la cuenta: su nombre sigue en los registros.

<!-- help: page.service platform/configuration/service -->
## Servicio

Los ajustes del propio sistema.

- **Configuración**: el Panel, la IA, las notificaciones.
- **Base de datos**: guardar el estado del sistema y ver qué ocupa espacio.
- **Comandos**: reiniciar o apagar el ordenador.

<!-- help: service.states platform/configuration/service/database -->
## Estados guardados

Un estado es toda la configuración de ese momento: dispositivos, procesos, roles y Panel. Guarde uno antes de cada cambio grande.

**Aplicar** recupera esa configuración. Las mediciones y los registros se conservan. Lo añadido después se elimina.

<!-- help: popup.process platform/processes -->
## Los ajustes de un proceso

Todo sobre el proceso, guardado a la vez: dónde se muestra, quién recibe sus mensajes y sus propios ajustes. Si entretanto lo ha cambiado otra persona, su cambio se rechaza y no se pierde nada.

<!-- help: popup.device platform/devices/devices -->
## Los ajustes de un dispositivo

**Conexión**: simulada o real; si es real, su bus y su dirección. Una dirección errónea se rechaza al momento, con el motivo.

Antes de cambiar la conexión de un motor o una válvula en marcha, póngalos en un estado seguro.

<!-- help: popup.node platform/devices/nodes -->
## Los ajustes de un nodo

El nombre, el grupo, a qué está conectado, el modelo del equipo real, su foto y su lugar en el mapa. La foto y el mapa aparecen luego en la ventana del equipo.

<!-- help: popup.unit platform/common -->
## La ventana de un equipo

Un equipo: sus lecturas de ahora y sus gráficos; en las demás pestañas, los datos del modelo, la foto del real y el mapa. Señale un punto del gráfico para leer el valor.

<!-- help: popup.bus platform/devices/communication -->
## Los ajustes de un bus

El nombre de la línea y sus datos: velocidad, paridad, dirección. Deben coincidir con los de los dispositivos de la línea; si no, nadie responde.

<!-- help: energy.overview modules/energy -->
## La energía de un vistazo

De dónde viene la energía y adónde va en este momento. Las flechas indican el sentido: del sol y del viento, desde la red o hacia ella, a las baterías o desde ellas.

Pulse un bloque para ver detalles y gráficos.

<!-- help: energy.field modules/energy -->
## El campo de energía

Cada panel, aerogenerador, batería y contador de la instalación.

- **Pulse un equipo**: potencia, gráficos, modelo y lugar.
- **El modo**: Auto sigue los precios y el excedente, Manual mantiene su potencia, Isla separa la instalación de la red.

<!-- help: energy.batteries modules/energy -->
## Las baterías

La carga de cada batería y qué hace ahora. **Pulse una** para ver su estado: los ciclos, la capacidad real y cuánto falta para cambiarla.

Cómo se reparten el trabajo, por igual, según el desgaste o de otro modo, se elige en la ventana del conjunto.

<!-- help: energy.ledger modules/energy/ledger -->
## Energy Ledger

Cuánto cuesta la energía y cómo pagar menos.

- **Plan**: cuándo comprar, cargar y vender en las próximas horas, según los precios y el tiempo.
- **Diario**: lo gastado y lo ahorrado.
- **Inquilinos**: qué consumió cada uno y cuánto debe pagar.

<!-- help: heating.overview modules/heating -->
## La calefacción de un vistazo

Todos los edificios juntos: el calor del aire y la electricidad, los depósitos, las salas. Pulse un bloque para ver las cifras de cada edificio.

<!-- help: heating.system modules/heating -->
## Un sistema de calefacción

De izquierda a derecha, como va el calor: bombas de calor, depósitos, salas.

Pulse una bomba, un depósito o una sala para verlos y fijar la temperatura, si tiene permiso. En verano el mismo sistema enfría.

<!-- help: heating.plan modules/heating -->
## El plan de calefacción

Cuándo calentar por adelantado, mientras la energía es barata, y cuándo esperar. Arriba, lo que ahorra el plan. El gráfico muestra el precio y el calor hora a hora; **El plan en palabras** dice lo mismo con frases.

El confort fijado siempre va primero.

<!-- help: energy.meter modules/energy -->
## Un contador de electricidad

Lo que esta sala o zona consume ahora, lo consumido hoy y lo que cuesta. El gráfico muestra cuándo; señálelo para leer un valor.

<!-- help: heating.room modules/heating -->
## La calefacción de una sala

La temperatura de la sala y la fijada. Cambie la fijada si tiene permiso; el calor lo aporta el propio sistema. Debajo, lo que ha hecho falta hoy.

<!-- help: resources platform/processes -->
## El monitor de recursos

Cómo está el propio ordenador: procesador, memoria, disco, temperatura. Si algo pasa mucho tiempo cerca del límite, mire en **Servicio - Base de datos** o dé al sistema un ordenador más potente.

<!-- help: weather modules/weather -->
## El tiempo

Las lecturas de la estación y la previsión. Pulse una imagen para abrir su gráfico.

Lo usa todo el sistema: cuánto darán el sol y el viento, cuánto calor hará falta.

<!-- help: metalshop modules/factory -->
## El taller de metal

El taller tal como trabaja ahora. Pulse una zona: sus máquinas, sus valores y lo que las personas pueden hacer allí. Bajo el plano están los lotes en curso y dónde está cada uno.
