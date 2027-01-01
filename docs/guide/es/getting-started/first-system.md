---
title: "Su primer sistema"
description: "Paso a paso, de un ordenador vacío a una página con el tiempo en vivo: sin hardware y sin código."
---

Al final de esta página tendrá Rasbora funcionando en su propio ordenador y un
Panel que muestra el tiempo de su localidad, ahora y en los próximos días. No
hace falta ningún sensor ni escribir código.

![El resultado: la escena del tiempo en su propio Panel](screen:first-result)

## 1. Qué necesita

- Un ordenador con Linux: un portátil, un servidor o una máquina como la
  Raspberry Pi;
- Docker con Compose v2, `git` y `make`;
- internet, para las imágenes y el pronóstico. La plataforma en marcha ocupa
  algo más de 1 GB de memoria.

Compruebe que Docker responde: `docker compose version` muestra una versión.

## 2. Arránquelo

```
git clone https://github.com/anatolii-semochko/rasbora.git
cd rasbora
make up-all
```

La primera vez se descarga y se construye todo, lo que lleva varios minutos;
los arranques siguientes duran segundos. El primer arranque crea también el
archivo de ajustes `.env` con contraseñas y claves aleatorias: las suyas, no
las del ejemplo.

Cuando todo responde, el comando lo indica:

```
Waiting for the services...

Rasbora is ready: http://localhost:8080
Sign in: admin; the first password - ADMIN_DEFAULT_PASSWORD in .env
```

## 3. Inicie sesión

Abra `http://localhost:8080` en el navegador. El usuario es `admin`; la
contraseña se ha creado para usted y la muestra este comando:

```
grep ADMIN_DEFAULT_PASSWORD .env
```

![La página de inicio de sesión](screen:login)

El Panel todavía está vacío; lo llenan los pasos siguientes.

![Una instalación nueva: aún no hay nada en el Panel](screen:first-dashboard)

## 4. Añada un proceso

Un proceso es la parte que hace el trabajo. El del tiempo ya está en la
Biblioteca:

1. **Biblioteca** en el menú -> **Procesos**, escriba `weather` en la búsqueda.
2. En la fila **Weather Control** pulse **Añadir proceso**.
3. Elija el grupo **System**, deje el resto como está y pulse **Crear**.

![El formulario, listo para crear](screen:first-process)

## 5. Dígale dónde está

1. **Procesos** en el menú -> la fila **Weather Control** -> el botón del
   engranaje.
2. La pestaña **Configuración** -> el pronóstico: la latitud, la longitud y el
   nombre del lugar. Cualquier mapa muestra las coordenadas de un punto.
3. **Guardar**. El servidor obtiene el pronóstico en unos segundos.

![Los ajustes con el lugar rellenado](screen:first-settings)

## 6. Llévelo al Panel

1. **Servicio** en el menú -> **Configuración** -> **Panel** -> **+ Componente**.
2. El título: Tiempo; lo que muestra: Weather - Weather Control.
3. **Añadir**.

![La tarjeta nueva](screen:first-card)

Abra el **Panel**: el tiempo está ahí, como en la primera imagen. Es la misma
escena que muestra la demo pública, y con el mismo pronóstico planifican los
módulos de energía y de calefacción.

## Si algo no funciona

| Lo que ve | Qué hacer |
|---|---|
| `Port 8080 is taken by another program` al arrancar | Otro programa usa el puerto y el mensaje nombra el ajuste. Ponga otro número en `.env`, por ejemplo `UI_PORT=8090`, y ejecute `make up-all` de nuevo. La dirección de la página cambia con él |
| `Not ready after 180 seconds` | `make ps` muestra qué servicio no funciona y `make logs`, por qué |
| `permission denied` con `docker.sock` | Su usuario todavía no puede usar Docker: `sudo usermod -aG docker $USER`; después cierre la sesión y vuelva a entrar |
| `docker: 'compose' is not a docker command` | Falta el complemento Compose v2: [cómo instalarlo](https://docs.docker.com/compose/install/) |
| `no space left on device` | El disco está lleno; `docker system df` muestra lo que ocupa Docker |
| La página se abre, pero el inicio de sesión responde 502 | La API todavía está arrancando: espere unos segundos. Si sigue igual, `make logs` dice el motivo |
| Guiones en lugar del tiempo | Faltan las coordenadas o el servidor no tiene internet; **Actualizar** en la escena vuelve a pedirlo |

¿Algo no funciona? Cada mensaje y qué hacer con él: [Errores y soluciones](../../troubleshooting/).

¿Otra cosa? [Escriba en GitHub](https://github.com/anatolii-semochko/rasbora/issues/new/choose) con las últimas líneas del
comando y la salida de `make ps`. Si el primer arranque falla, es un error que hay que corregir.

`make down-all` lo detiene todo; los datos se conservan hasta el siguiente
`make up-all`.

## Cómo seguir

- [Su equipo](../your-equipment/): los mismos pasos para una máquina real: un
  nodo, sus dispositivos, un proceso, primero en la simulación.
- [Añadir un dispositivo](../../adding-devices/): un sensor en Modbus, CAN o
  MQTT.
- [Ampliar](../../extending/): su propio proyecto con sus propios paquetes.
- Una pregunta, un error, una idea: las
  [issues en GitHub](https://github.com/anatolii-semochko/rasbora/issues).
