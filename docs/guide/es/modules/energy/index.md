---
title: "Energía"
description: "El campo energético, la conexión a la red y el Energy Ledger: estrategias, el plan, la revisión y lo ahorrado."
order: 1
---

![Energía](screen:energy-overview)

Tres paquetes trabajan juntos:

- **Energy Field** - la generación del sitio (bloques FV, aerogeneradores),
  las baterías, el consumo y el punto de red: la escena en vivo y los
  controles básicos.
- **Grid Connection** - los precios (de mercado o fijos, zonas tarifarias),
  los límites de importación y exportación, la calidad de la conexión.
- **Energy Ledger** - el plan de las próximas horas, las estrategias, la
  revisión de cada día, las cuentas y lo ahorrado.

## La escena

La escena energética muestra los flujos entre la generación, la red, las
baterías y el consumo, con la potencia en cada flecha y las cifras de hoy.
Haga clic en un bloque para ver detalles y el gráfico de hoy. Los colores de
los precios: verde - nos conviene, amarillo - medio, rojo - no (por los
cuartos de los precios de las próximas 24 horas).

Los controles (para quien pueda controlar):

- **Auto / Manual / Isla** - las baterías siguen el plan, funcionan a la
  potencia que fije, o el sitio funciona sin red con su generación y sus
  baterías;
- **Conectado a la red**, **Venta permitida**, la **reserva para cortes** (la
  carga guardada para un corte) - cada cambio durante un tiempo (20 minutos,
  una hora, cuatro horas, hasta el final del día, hasta que se cambie), con un
  motivo opcional; el plan puede adaptarse.

![Los ajustes del campo de energía](screen:config-energy-field)

Los ajustes del campo, en Procesos -> Energy Field -> el botón Ajustes del
proceso: los grupos (generación o baterías) y qué unidad está en cada uno; los
rangos de carga de las baterías (bueno desde, aceptable desde, carga mínima y
máxima); los estados críticos, en rojo en la escena (sobre el plan en % o kW,
sobre el nominal). La estrategia, en el panel del campo (Auto / Manual / Isla,
la reserva); el factor de rendimiento de una unidad, en su ventana de la escena.

## El desgaste de las baterías

**Desgaste y uso**, junto a la carga de las baterías en la escena, las muestra una al lado de otra. Lo mismo sobre una sola
batería está en su ventana, en la pestaña **Desgaste**.

| Dato | Qué indica |
|---|---|
| Ciclos completos | la energía entregada, en cargas completas, sobre los ciclos que indica el fabricante |
| Capacidad real | lo que la batería almacena de verdad frente a la nominal, medido con la potencia y la carga |
| Eficiencia de ida y vuelta | cuánta de la energía cargada se recupera |
| Hasta el cambio | según los ciclos, con el uso actual. La edad de la batería puede acortarlo |

La capacidad y la eficiencia aparecen cuando la batería se ha cargado y descargado un 25 %, normalmente en uno o dos días; el
tiempo hasta el cambio, a los tres días. Si la batería ya funcionaba antes de Rasbora, escriba sus ciclos anteriores en los
ajustes (**Propio de cada batería**).

Rasbora avisa cuando a una batería le queda el 70 % de su capacidad, va un 10 % por detrás de las demás, pierde bastante más
energía que ellas o supera los 45 °C.

### Cómo se reparten el trabajo las baterías

| Modo | Cómo funciona | Cuándo conviene |
|---|---|---|
| Equilibrado | cada batería trabaja según la energía que tiene | la opción habitual |
| Desgaste uniforme | las menos gastadas trabajan más | se quieren cambiar todas a la vez |
| Cuidar las débiles | las más fuertes trabajan más | una batería vieja debe durar más |
| Primero las débiles | las más viejas trabajan más | su cambio ya está previsto |

Se elige en la escena de energía, en **Desgaste y uso**; hace falta permiso de control. El modo sigue activo hasta que se cambie. El asistente de IA puede proponer otro, según los permisos que usted le dé.

La potencia total sigue el plan; solo cambia la parte de cada batería. La diferencia es mayor en ciclos parciales. Si las
baterías pasan cada día de llenas a la reserva, es menor: hace falta la energía de todas.

## Notas del día

Las notas cuentan al plan cómo es el día: un festivo o un fin de semana
laborable (el consumo como en un día libre o laborable), un corte de red (sin
importación ni exportación en su ventana: las baterías se cargan antes), un
mantenimiento (unidades fuera, menos potencia de batería), una sala cerrada.
Las notas próximas se ven en la escena y en el plan.
