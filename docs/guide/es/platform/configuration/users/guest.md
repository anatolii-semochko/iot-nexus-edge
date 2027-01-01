---
title: "Invitado"
description: "Dejar entrar a visitantes sin iniciar sesión."
order: 3
---

![Invitado](screen:guest)

Usuarios -> Invitado: active el invitado para que los visitantes entren sin
iniciar sesión, con un rol predeterminado (p. ej. un visitante de solo
lectura). Las elecciones del invitado (como el idioma) se quedan en su propio
navegador.

- **Acceso de invitado activado** - si hay invitado o no; desactivado: todos
  inician sesión.
- **Un visitante nuevo empieza como** - el rol que recibe un visitante (lo que
  ve, qué páginas, los tokens de IA al día para todos los visitantes juntos:
  Usuarios -> la cuenta `guest`). Un enlace con `?account=<nombre de enlace de un
  rol>` abre otro rol de invitado.
- **Quién los lee** - las conversaciones de los visitantes con la IA: **Privadas:
  cada navegador las suyas** o **Públicas: cada invitado lee todas**.
- **Conservar, días** - cuánto se guardan las conversaciones de un visitante
  (vacío: siempre).
- **Solo se mantienen las preguntas relevantes** - una pregunta ajena al sistema
  no se responde ni se guarda (sus tokens cuentan igual).

Con el invitado activado, la página de inicio de sesión permite continuar sin
cuenta:

![La página de inicio de sesión con «Continuar como invitado»](screen:login)

Lo que el visitante ve después lo fija la tabla de su rol; por ejemplo, las
páginas:

![La pestaña «Páginas» de un rol: qué páginas muestra y qué permiso necesita cada una](screen:role-pages)
