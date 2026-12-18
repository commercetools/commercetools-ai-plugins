---
name: instore-center
description: "Configure an InStore tenant through the InStore Center and InStore API: connect it to a commercetools Project, create the required Types and Custom Fields, connect the identity provider and Store Roles, add locations with payment processors and options, and activate them. Routes to one reference per step."
metadata:
  contentType: REFERENCE
---

# Configure InStore through the InStore Center

The agent works on the commercetools Project through Commerce MCP, and configures the InStore tenant through the InStore API with the scripts in `scripts/`. The InStore Center is the hosted admin portal where the user confirms and activates what the scripts set.

## Use cases

| The user wants to | Read |
| :--- | :--- |
| Connect the agent to the Project through the managed Commerce MCP, before any Project step | [commerce-mcp](./commerce-mcp.md) |
| Set up InStore after a tenant is granted: sign in, API client, Types, settings, activate | [setup](./setup.md) |
| A setup run fails or a check reports `fail`: sign-in, tenant pick, currency, Types, tenant settings, activation | [setup-failures](./setup-failures.md) |
| Set up a new tenant in one go: all questions first, then every Project and tenant change in one plan, approved as the API client and then the rest | [express-setup](./express-setup.md) |
| After activation: add parameter sets, receipt templates, locations, then Store Roles | [parameters](./parameters.md), [locations](./locations.md), [store-roles](./store-roles.md) |
| Let store staff sign in to the POS: connect Auth0 with the Store Roles, fix sign-in or missing roles | [identity-provider](./identity-provider.md) |
| Add payment processors and payment options to a location, and their order at checkout | [payments](./payments.md) |
| Register a location's devices (printers, cash drawers, PEDs, scanners, workstations, safe), activate it in the POS; checkouts with Tax Rates and Shipping Method | [activate-location](./activate-location.md) |

Match the request to a row and follow that reference from its first step. Each reference starts with the prerequisites the user must have; use the AskUserQuestion tool to confirm them, one question at a time, before running anything.

## Working with the user

- **Ask with the AskUserQuestion tool, one question per turn.** Every question and approval goes through it (in a host without it, one plain question): a single question, then wait for the answer and let it decide the next. Never hand the user a list to read or answer. A set of values to copy into the InStore Center is the exception: show one table, then ask whether they are saved.
- **Guide, don't delegate.** For each step the user performs in a screen, ask "Do you want me to show you where to enter this?" On a yes, write the directions in your message, not inside a question (a command the user must run is the exception, see [Sign-in](#how-the-scripts-work)): the URL with the user's values (InStore Center: `https://center.instore.{region}.commercetools.com`), the menu and tab, then the fields in small groups, each followed by a "done or stuck?" question. Call it the InStore Center, never an admin page. When Commerce MCP can do a missing piece, say you will, show it, get a yes.
- **The Project goes through Commerce MCP.** Reading Product Types, Types, taxes, Zones, Shipping Methods and Product Search, and creating the few missing items, are MCP calls ([commerce-mcp](./commerce-mcp.md)). Connect it first when no Commerce MCP tools are available.
- **Approval gates.** Before a call that changes the Project or the tenant, show exactly what will be sent, then get an explicit yes. A yes to the whole setup is not a yes to these steps. The one exception is a plan of [express-setup](./express-setup.md): a yes to a plan the user was shown covers exactly the changes it lists. A script that sends requests stops first and says in `next` what needs approval.
- **API clients only by script.** `scripts/create-api-client.mjs` writes the secret to a file; through MCP it would land in the conversation. Provider applications and users: the user creates them, and you guide.
- **Secrets stay out of the chat.** The InStore Center password is typed only in the user's own terminal (`instore-login.mjs`). Provider client secrets and payment API keys go in a file the user creates; ask for its path. If the user pastes a secret anyway, do not repeat it; ask them to save it in a file.

## How the scripts work

They serve the InStore tenant, plus the API client it connects with. Run them as `node <skill-dir>/scripts/<name>.mjs`; `--help` lists every option. They need Node 18 or later and nothing installed, and take the Project key and region from `read_project` as `--project-key <key>` and `--region <region>`.

- **Output.** Each run prints one JSON object. Read `ok`, every `checks[]` entry (`status` is `pass`, `warn` or `fail`, with a `detail`), and `next`, which says what to do or show the user. Exit 0: done. Exit 1: a check or step failed. Exit 2: bad arguments. Never assume a step worked without reading the result.
- **Sign-in.** When a run prints `login`, the user has to sign in (again) in their own terminal. Ask with the AskUserQuestion tool, passing `login.ask` as is: it holds `login.command` in the question and its options, because the text you write before a question is hidden while it is open, so a command shown only in your message never reaches the user. Never run it yourself. On "Signed in", repeat the run.

## Checklist

- [ ] Followed the reference for the use case from its first step
- [ ] Asked every question with the AskUserQuestion tool, one per turn, asked for file paths, never for a client secret or token, and did not echo a secret
- [ ] Showed the user every approval gate (a script's or an MCP change) and got an explicit yes before continuing
- [ ] Gave the user the InStore Center values field by field from the script output
- [ ] Changed Integration Settings only on an empty tab or after the user confirmed their commercetools representative asked for it
- [ ] Commerce MCP was connected before any Project step, and the last script run ended with `"ok": true`
