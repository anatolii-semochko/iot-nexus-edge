---
title: "Roles"
description: "Los objetos, secciones y páginas que un rol puede ver y hacer; actuar en un rol."
order: 2
---

![Roles](screen:roles)

Usuarios -> Roles: un rol es una tabla de lo que puede hacer:

- **Objetos** - cada instancia de proceso (un campo energético, un sistema de
  calefacción, un acuario) y «todos los demás objetos», con un nivel: ver,
  controlar, configurar (y los niveles de la IA);
- **Secciones** - las áreas del sistema (dispositivos, registros, usuarios,
  servicio, ...);
- **Páginas** - qué páginas muestra el menú (un rol puede mostrar solo el
  Panel: entonces no hay menú).

Una persona con varios roles actúa en uno a la vez - **Actuar como** en el
menú de usuario; la cabecera muestra el rol actual. Un enlace con
`?account=<nombre de enlace del rol>` abre la aplicación en ese rol. Con `lang=<en|uk|de|es>`, el
idioma de la interfaz en esa visita (p. ej. `?account=owner&lang=es#/dashboard?at=Energy`). Una tarjeta por la ruta de sus títulos (`#/dashboard?at=Energy/Energy Ledger`) se encuentra en cualquier instalación - los números de las tarjetas son propios de cada una.

## Un rol paso a paso

El ejemplo es un operador de energía. Copie un rol parecido o cree uno nuevo y
recorra las pestañas:

1. **General**: el nombre, el nombre de enlace, los tokens de IA al día, los
   miembros.
2. **Secciones**: hablar con el asistente de IA, leer los registros; sin
   servicio ni usuarios.

![Las secciones del rol del operador de energía](screen:role-sections)

3. **Objetos**: «todos los demás objetos» no reciben nada; el campo energético
   y el contador de red, control; el Ledger y el tiempo, solo ver. La fila de
   un proceso abarca todas sus instalaciones: en el campo energético son 62.

![Los objetos: cuatro filas propias y todo lo demás cerrado](screen:role-objects)

4. **Panel**: las tarjetas que ve el rol.
5. **Páginas**: lo que muestra el menú. Una página que los permisos no abren
   aparece en gris, con el permiso que falta al lado.

![Las páginas: la última línea resume lo que recibe el rol](screen:role-pages)
