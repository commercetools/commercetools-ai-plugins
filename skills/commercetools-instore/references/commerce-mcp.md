---
name: commerce-mcp
description: "Connect the agent to the user's commercetools Project through the managed Commerce MCP, which this skill uses to read and configure the Project: Product Types, Types, taxes, Zones, Shipping Methods and Product Search."
metadata:
  contentType: REFERENCE
---

# Connect the agent to the Project

End state: the agent can read the user's Project through Commerce MCP, knows the Project key and region, and the tools can both read and change it (**All** tools).

This skill reads and changes the commercetools Project only through Commerce MCP tools: it holds no API client credentials. The InStore Center and the InStore API are separate, and the scripts in this skill serve those.

## Step 1: Find out what is connected

If Commerce MCP tools are already available, call `read_project`. It proves the connection and returns the Project key, currencies, countries and the API region. Use the AskUserQuestion tool, with the Project key and name as the options' context, to ask whether this is the Project the InStore environment belongs to. If it is, go to Step 3; do not ask about further Projects.

## Step 2: Connect the managed server

Commercetools hosts the server and the user signs in as themselves, so no secret is created. The `commercetools-mcp` skill creates and connects it: follow its repository connection, steps 2 and 3. Its script creates the server with the user's Merchant Center sign-in, after showing its plan and getting a yes, and its connect script writes the connection; the user creates nothing by hand. Two choices for this setup:

- Pass `--environment development` unless the Project is production, so the server gets **All** tools and the agent can also create the Types, taxes and Shipping Method this setup needs.
- Skip that skill's offer to connect another Project: this setup is for one. Relay what its connect step prints, and come back to Step 1 here once `read_project` works.

With **All** tools the agent can create the InStore Types of [setup](./setup.md) and the Tax Category, Zone and Shipping Method of [activate-location](./activate-location.md), each shown first and sent only after an explicit yes. Tools only load when the agent is restarted, so after connecting, the user reopens the conversation and the setup continues.

Do not create API clients through the MCP tools: the response would put the client's secret into the conversation. The API client the InStore Center needs comes from `scripts/create-api-client.mjs`, which writes the secret to a file ([setup](./setup.md#prerequisites)).

## Step 3: Read the Project once

Call `read_project` and keep three values for the scripts, which take them as `--project-key <key>` and `--region <region>`:

- the **Project key**,
- the **region**, the part of the API URL `https://api.{region}.commercetools.com`,
- the **currencies** and **countries**.

If the Project key or its name contains `prod`, `production` or `live`, treat it as production: the server should have **All read**, and every change is made by the user.

## Failure reading

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| No Commerce MCP tools after connecting | The agent was not restarted, or sign-in is incomplete | The user reopens the conversation; if sign-in is incomplete, rerun it. |
| A read returns 403 | The signed-in user lacks view permissions for that resource in the Merchant Center | The user asks their Merchant Center admin for the permission, then signs in again. |
| A create returns 403 | The server has only read tools, or the signed-in user lacks manage permissions | Set the server's tools to **All**, and check the user's Merchant Center permissions. For a production Project, the user makes the change: taxes, Zones and Shipping Methods in the Merchant Center, Types with their own API tooling. |

## Checklist

- [ ] `read_project` returned the Project the InStore environment belongs to
- [ ] The Project key and region are noted for the scripts
- [ ] The server has **All** tools, except for a production Project, which stays read-only
- [ ] No secret was pasted into the chat
