---
title: "Usuarios"
description: "Añadir personas, sus roles y tokens de IA, cuentas de servicio."
order: 1
---

![Usuarios](screen:users)

Usuarios -> Usuarios: añada una persona (usuario, nombre, correo,
contraseña), asígnele roles, fije sus tokens de IA al día (vacío: sin límite;
0: IA desactivada), desactívela. Las cuentas de servicio (el orquestador, el
simulador, el agente de IA) y el invitado vienen integrados.

La cuenta de un cliente MCP (`mcp-...`, creada con su token: Asistente de IA ->
Conexiones y MCP) también aparece aquí: sin contraseña, nunca inicia sesión;
sus roles se asignan aquí como los de una persona (nunca un rol con todos los
permisos).

![Una persona nueva: los datos de acceso, los roles con búsqueda, los tokens de IA al día y la foto](screen:user-form)

Quien tiene varios roles cambia de uno a otro en el menú de usuario; quien no
tiene ninguno puede iniciar sesión, pero no ve nada. Para retirar el acceso a
alguien sin perder su nombre en los registros, desactive la cuenta en lugar de
eliminarla.
