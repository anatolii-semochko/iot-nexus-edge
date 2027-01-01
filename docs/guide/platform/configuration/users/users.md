---
title: "Users"
description: "Adding people, their roles and AI tokens, service accounts."
order: 1
---

![Users](screen:users)

Users -> Users: add a person (username, name, email, password), give them
roles, set their AI tokens a day (empty - unlimited, 0 - the AI off),
deactivate. Service accounts (the orchestrator, the simulator, the AI agent)
and the guest are built in.

An MCP client's account (`mcp-...`, made with its token - AI Assistant ->
Connections and MCP) is listed here too: no password, it never signs in; its
roles are set here like a person's (never a role with every right).

![Adding a person: the sign-in, the roles with a search, the AI tokens a day and the picture](screen:user-form)

A person with several roles switches between them in the user menu; a person
with none signs in and sees nothing. To take someone's access away without
losing their name in the logs, deactivate the account instead of deleting it.
