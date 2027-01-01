---
title: "Niveles de acceso"
description: "Off, Confirm y Auto: qué puede cambiar el asistente y quién decide."
order: 2
---

![Las instancias - Servicio -> Configuración -> AI](screen:service-config-ai)

Servicio -> Configuración -> AI -> las instancias: el asistente de todo el
sistema y uno por cada instancia de módulo (un campo de energía, una
calefacción, un acuario). Una fila:

- **Conexión** - el modelo con el que habla; **- (desact.)** - el asistente está
  apagado para esta instancia: no hay conversaciones y sus ejecuciones
  programadas se saltan;
- **Lectura** - puede leer el sistema: estados, registros, series,
  configuraciones, documentación;
- **Configuración** - los ajustes de los procesos; **Control** - comandos y
  valores manuales; **Instalar** - paquetes, nodos, dispositivos (solo la
  instancia de todo el sistema);
- **Informe** - puede escribir informes y propuestas a los desarrolladores;
- **Registros** - las conversaciones se registran completas (el prompt de
  sistema, cada llamada a una herramienta y su resultado);
- **Calendario** - sus ejecuciones programadas.

Cada área de cada instancia tiene un nivel:

- **Off** - el asistente no la toca;
- **Confirm** - propone; una persona con derecho acepta o rechaza cada cambio
  (la tarjeta de la propuesta muestra qué y por qué). Una propuesta espera un
  tiempo limitado: una orden, 15 minutos; un ajuste, un día. Si las lecturas en
  que se apoya han cambiado entretanto, la tarjeta muestra cuáles, y usted la
  aplica de todos modos o la rechaza;
- **Auto** - aplica el cambio él mismo, como la cuenta `ai-agent`; cada
  cambio queda registrado con su autor.

Qué objetos puede leer y cambiar el asistente lo deciden los roles de su cuenta
`ai-agent`: por defecto, el rol **AI Assistant** (todos los objetos, también su
configuración). Para que no toque una parte de la instalación, restrinja ese rol
en Usuarios -> Roles o asigne otros roles a la cuenta en Usuarios. Un rol con
todos los permisos (Administrator, System service) no se le puede dar. Los
niveles de arriba indican cómo actúa dentro de lo que los roles permiten.

## Límites

**Límites**, en cada fila, fija hasta dónde puede la IA cambiar cada ajuste del
proceso o de su grupo: **desde**, **hasta**, el mayor **paso** en un cambio o
**No para la IA**: entonces solo lo cambia una persona. El paquete tiene sus
propios límites para todos; estos son más estrechos y solo afectan a la IA, sea
cual sea el asistente que lo pida, en Confirm y en Auto. Lo que se pase de ahí
se rechaza con su motivo, y el asistente propone otra cosa. En un acuario de
discos, por ejemplo: el calentador de 24 a 30 °C y 1 °C cada vez; el pH al que
se cierra el CO2, no para la IA.

El paso limita un solo cambio: varios seguidos pueden llegar más lejos, pero
nunca más allá de **desde** y **hasta**. Los límites valen para los ajustes, no
para las órdenes (una dosis ahora, un interruptor).

Un cliente MCP tiene sus niveles en su propio token y sus permisos en los roles
de su propia cuenta (Conexiones y MCP).

Los roles limitan lo que una persona - y el asistente que trabaja para ella -
puede ver y hacer.

![Los límites del control de un acuario de discos: el calentador entre 24 y 30 °C, de grado en grado; la parada sin caudal, no para la IA](screen:ai-limits)

![Registros -> Propuestas de IA: qué se propuso y por qué, los valores anteriores y los nuevos, y en qué quedó](screen:ai-proposals)
