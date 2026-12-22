---
name: express-setup
description: "Express setup of an InStore tenant: after the Commerce MCP connection and the InStore sign-in, ask every question, then show every Project and tenant change as one plan. One yes creates the API client; a second yes creates the Types, Tax Category, Zone and in-store Shipping Method in the Project and sets the tenant's API client, languages, currency, Integration Settings, parameter and template sets, Store Roles and location 001, with the user activating the environment in between."
metadata:
  contentType: REFERENCE
---

# Express setup of an InStore tenant

Express setup runs the same steps and scripts as [setup](./setup.md), [parameters](./parameters.md), [store-roles](./store-roles.md), [locations](./locations.md), [activate-location, Step 3](./activate-location.md#step-3-taxes-and-the-in-store-shipping-method), [identity-provider](./identity-provider.md) and [payments](./payments.md), in fewer turns: the questions come first, then every change to the Project and the tenant is shown as one plan, approved in two parts. Use it when the user asks to set up the whole tenant in one go. The [working rules](./instore-center.md#working-with-the-user) still apply: one question per turn, secrets never in the chat, the user signs in in their own terminal.

The plan is approved in two parts because the API client comes first: it needs its own Merchant Center sign-in, and its `.env` file is the input of the tenant's Project Settings. Each yes covers exactly the rows it names.

## When not to use it

Offer the step-by-step references instead when:

- `instore-tenant.mjs list` shows the tenant with `production: true`: a live tenant gets a yes per change.
- The tenant is not new: `show` reports values in Project Settings, Custom Fields or Integration Settings that the plan would replace, or the tenant already has locations.
- Commerce MCP has read-only tools, or the user treats the Project as production: the Project changes are then theirs to send ([setup](./setup.md#step-4-create-the-instore-types-and-custom-fields)).

## Phase 1: Connect, sign in and collect

1. Connect Commerce MCP ([commerce-mcp](./commerce-mcp.md)) and read the Project (`read_project`), its Types, Product Types, Tax Categories, Zones and Shipping Methods.
2. Sign in to the tenant as in [setup, Step 1](./setup.md#step-1-sign-in-to-the-tenant): region, the user's own sign-in in their terminal, then the tenant pick. Then run `instore-tenant.mjs show`, `instore-locations.mjs list` and `instore-devices.mjs dictionary` (for the test devices of Phase 3), and check the [When not to use it](#when-not-to-use-it) cases. Look for the admin API client `.env` file of this Project in the working directory: row 7 reads the client from it, so with the file, row 1 is left out. `show` reports only whether a client secret is set, never the secret: if `projectSettings` has a client but no file is here, ask the user for the path of its `.env` file. Without one, keep row 1; leave out row 7 only when every other Project Setting already matches the plan and the user keeps the stored client.
3. Fill in the defaults below from what you read, show them as one table, and ask one question: **Use these defaults (Recommended)** or **Choose each one**. The yes is the user's answer to every setting in the table, so a step-by-step reference's question about one of them is already answered. On "Choose each one", ask each as its reference does, the location's fields included ([locations, Step 2](./locations.md#step-2-gather-the-fields)), and offer further locations with the next free three-digit ID (`002`).

   | Setting | Default |
   | :--- | :--- |
   | Barcode attribute | An existing text attribute named like a barcode (`ean`, `gtin`, `upc`, `barcode`, `sku`) on every Product Type; otherwise a new `pos-id` text attribute added to every Product Type ([setup, Step 6](./setup.md#step-6-map-the-custom-fields)) |
   | Cart Key Prefix | None: one InStore environment on this Project ([setup, Step 5](./setup.md#step-5-set-project-settings)) |
   | Languages | The Project languages InStore supports ([setup, Step 8](./setup.md#step-8-set-languages-base-locale-and-currency)); base locale the first of them |
   | Currency | The tenant's `baseCurrency` if it is a Project currency, else the Project's first currency |
   | Parameter sets | Default and iPad presets ([parameters](./parameters.md)) |
   | Receipt templates | Default template set, linked to the tenant with the Default parameter set |
   | Store Roles | StoreAssociate and StoreManager ([store-roles](./store-roles.md)) |
   | Location | One location: locationId `001` (below, "the first location"), name `Main Store`, description `Main retail store`, type `01` Retail Store, the base locale, the Default sets, and a placeholder address in the Project's first country, such as `1 Main Street`, `New York`, `NY`, `10001` for the US. The user edits it in the InStore Center later |
   | Payments | Cash on the first location ([payments](./payments.md#step-1-cash)) |
   | Integration Settings, with the webhook URL | Filled only if the tab is empty ([setup, Step 7](./setup.md#step-7-set-integration-settings)) |

   A default you cannot fill (no Project language InStore supports, no Project currency) becomes a question in step 4.

4. Ask only what has no default, one per turn, in this order:
   1. The stores' country (offer the Project's `countries`), the tax rate, and whether prices include it. The rate is the user's decision; never assume one. With several Tax Categories that have a rate for the country, ask which one taxes shipping ([activate-location, Step 3](./activate-location.md#step-3-taxes-and-the-in-store-shipping-method)).
   2. Payment processors besides cash, with their options and the path of each API key file the user saves ([payments, Steps 2 and 3](./payments.md#step-2-more-payment-processors)). Never ask for a key.

   The country and the currency must be in the Project's `countries` and `currencies`. If one is not, the user adds it in the Merchant Center (**Settings > Project settings**) before the plan ([setup, Step 2](./setup.md#step-2-check-the-currency)).

   Express setup always connects Auth0: never ask whether to, or for the Auth0 tenant URL. Devices are asked in [Phase 3](#phase-3-api-client-and-devices), not here.

5. **Auth0 file.** Right after the payments question. Writing it changes nothing in Auth0 or the tenant, so it needs no yes. Run `identity-provider.mjs urls` and `init --issuer audience` without `--authority` or `--client-id` ([identity-provider, Steps 2 and 4](./identity-provider.md#step-4-write-the-tenants-idp-configuration)): the file gets the region's values and an empty `authority`, `clientId` and `clientSecret`. In one message, give the user the file path, the three fields to fill in (`authority`, the Auth0 domain such as `https://<tenant>.us.auth0.com`; `clientId` and `clientSecret` of the Auth0 application), the `urls` values, and the Auth0 screens of [identity-provider, Step 3](./identity-provider.md#step-3-configure-auth0). They fill it in in their own editor; never ask for the secret in the chat.
6. Ask "Did you fill in `<file path>`?": **Yes, it's filled** or **Not yet**. On yes, run `check`: it reads the file for the three fields (the secret only for presence) and fills `jwksUri` from Auth0. When it reports `fail`, tell the user which field is missing or wrong, using that reference's failure reading, and ask again. Continue only when `check` passes; on **Not yet**, wait and ask again.

Nothing has changed the Project or the tenant so far.

## Phase 2: Show the whole plan

Build the plan from the answers and the read-only runs: every script command without `--confirmed` prints its `changes` and sends nothing. A command whose input does not exist yet (Project Settings need the `.env` file of row 1, the devices and the payments file need the location) is listed with what it will send, and checked again when it runs. Read the Project through Commerce MCP and leave out what exists: a Type with every field, a Tax Category with a rate for the country, a Zone with the country, an `in-store` Shipping Method with a rate in the currency for that Zone. An existing `in-store` method without that rate is never created again or edited by the agent: row 6 becomes "The user adds the rate to `in-store` in the Merchant Center (**Settings > Project settings > Shipping methods**)", run as in [activate-location, Step 3](./activate-location.md#step-3-taxes-and-the-in-store-shipping-method), and read back through Commerce MCP before row 7.

Show every row as one table, in run order:

| # | Change | Where | Command or tool |
| :--- | :--- | :--- | :--- |
| 1 | Create the admin API client `<name>` | Project | `create-api-client.mjs` |
| 2 | Create the InStore Types, or add the missing fields (names listed) | Project | Commerce MCP |
| 3 | Add the `pos-id` text attribute to the Product Types (names listed) | Project | Commerce MCP |
| 4 | Tax Category with the rate for the country | Project | Commerce MCP |
| 5 | Zone for the country | Project | Commerce MCP |
| 6 | Shipping Method `in-store`, free, in the currency, taxed with row 4; or the user adds the missing rate | Project | Commerce MCP, or the user |
| 7 | Project Settings: API client from the `.env` file, Type keys, Cart Key Prefix | Tenant | `instore-tenant.mjs project-settings` |
| 8 | Custom Fields mapping with the barcode attribute | Tenant | `instore-tenant.mjs custom-fields` |
| 9 | Integration Settings with the webhook URL, only if the tab is empty | Tenant | `instore-tenant.mjs integration-settings` |
| 10 | Languages, base locale, currency | Tenant | `instore-tenant.mjs general-info` |
| | The user activates the environment in the InStore Center | Tenant | (the user) |
| 11 | Parameter sets Default and iPad | Tenant | `instore-parameters.mjs create --preset …` |
| 12 | Receipt template set Default | Tenant | `instore-parameters.mjs create --kind template --preset default` |
| 13 | Link the Default sets to the tenant | Tenant | `instore-tenant.mjs general-info --parameters Default --templates Default` |
| 14 | Store Roles StoreAssociate and StoreManager | Tenant | `instore-roles.mjs create --role …` |
| 15 | The first location, then one row per further location | Tenant | `instore-locations.mjs create …` |
| 16 | Devices at the first location, as chosen in Phase 3, one row each, in order: printer, cash drawer, card terminal, scanner, workstation `01`, safe | Tenant | `instore-devices.mjs add …` |
| 17 | Replace the tenant's IdP configuration from the Auth0 file of Phase 1 (a `PUT`; POS sign-in uses it at once) | Tenant | `identity-provider.mjs apply` |
| 18 | The payment processors, options and assignments in the payments file | Tenant | `payments.mjs check`, `plan`, then `apply` |

Show the payloads of rows 2 to 6 below the table, and leave out the rows that change nothing, saying so. Rows 4 to 6 refer to each other, so they run in that order. Activation stays the user's and is never a row the agent runs: it fixes the environment's currency for good, so the sets, locations and payments come after it.

## Phase 3: API client and devices

Everything that needs the user's own hands or choices happens here, before the long run, so Phase 4 runs without stopping for them.

1. **API client.** Only when row 1 is in the plan. Ask one question: **Create the API client** or **Go step by step**. The yes covers row 1 alone. Run it as in [setup, Step 3](./setup.md#step-3-create-the-admin-api-client), including the Merchant Center sign-in when it exits with 4, and never open the `.env` file. Then rerun `project-settings` without `--confirmed` with the file, and update row 7 if its `changes` differ from the plan.
2. **Devices.** Show the test devices for the first location as one table, the models taken from `instore-devices.mjs dictionary` (else the closest model of the type), and ask one question: **Register these test devices (Recommended)**, **Use my real printer instead**, or **No devices**.

   | Device | Model | Name and ID |
   | :--- | :--- | :--- |
   | Printer | Epson TM-m30II Printer, printer address `192.0.2.10`, print server address `192.0.2.11` | `Test printer` |
   | Cash drawer | Generic Cash Drawer, connected to the printer | `Test drawer`, ID `drawer1` |
   | Card terminal (PED) | Custom: the one model without a registration code | `Test terminal` |
   | Scanner | Camera | `Camera` |
   | Workstation | iPad Pro, Stationary, defaults: the printer, drawer, terminal and scanner | ID `01`, the workstation of the POS URL in Phase 5 |
   | Safe | Store Safe | `safe1` |

   Say that the printer addresses are reserved example addresses: the printer registers but prints nothing until the user enters the real ones in the InStore Center. For **Use my real printer instead**, ask the printer model, its printer address and print server address, one per turn, and put them in the table. The choice sets row 16; **No devices** leaves it out, and the user registers them in the POS or later with [activate-location, Step 1](./activate-location.md#step-1-register-the-devices). The devices are created in Phase 4, once the first location exists, all at once, in the table's order: each refers to the ones above it.

## Phase 4: Create everything else

Ask one question: **Apply the rest of the plan** or **Go step by step**. The yes covers exactly the plan's remaining rows, the ones after activation included; anything else needs its own yes. Run them in order, and read each result as its reference says. Some scripts send before they report `changes`, and the tenant may have changed since the plan was shown, so run each script command first without `--confirmed`: when its `changes` match the plan's row, the user's yes to the plan is the approval for that row, so run it with `--confirmed`; when they differ, stop (see below). Read each MCP change back. The references' own approval questions for these rows are answered by the same yes:

1. Rows 2 to 10.
2. Activation: confirm the currency once more with its own question, then give the directions of [setup, Step 9](./setup.md#step-9-activate-the-environment) and ask the user to confirm that they clicked **Activate environment**. `show` has no activation status, so continue on the user's confirmation; if they report the button disabled, use setup's check for an empty setting.
3. Rows 11 to 16. A preset or role that exists and differs reports `exists`: leave it and tell the user, as its reference says; express setup never updates an existing set or role.
4. Row 17: run `check` on the Auth0 file again, then `apply`.
5. Row 18: ask the user to confirm each payment API key file is saved, then write the payments file ([payments](./payments.md#writing-the-payments-file-then-sending)) for the new locations. Its `check` and `plan` resolve Location IDs, so they run now; if `plan` lists requests the table did not show, ask before `apply`.

Stop and ask the user, with the reference's own question, when:

- A run fails, or a check reports `fail`. Report it with the reference's failure reading ([setup-failures](./setup-failures.md) for rows 2 to 10); continue only after the fix.
- A run's `changes` hold something the plan did not show, such as a value it would replace or a field conflict on a Type.
- A run needs the user: a new InStore sign-in after a 401 or 403. Ask as the reference says, then repeat the run. A new sign-in is not a new change, so the yes still holds.

## Phase 5: Hand over

Report what was created, with the `saved` result of each run and the `log` file of `payments.mjs apply`, which the user keeps. Then continue with [activate-location](./activate-location.md) for the first location:

- With the devices of row 16: give the POS URL of workstation `01`, `identity-provider.mjs urls --location-id <first location ID> --workstation-id 01` ([activate-location, Step 2](./activate-location.md#step-2-activate-the-location-in-the-pos)), and continue from its Step 2. Activating the location with a StoreManager user and setting its Store Safe are the user's.
- With **No devices**: start at its [Step 1](./activate-location.md#step-1-register-the-devices) to register them, and give the POS URL only once a workstation exists, with that workstation's ID.

Its Step 3 is a read-back only: the Tax Category, Zone and `in-store` Shipping Method exist from rows 4 to 6; untaxed Products and Product Search stay with the user.

## Checklist

- [ ] The tenant is not production and not already configured, or the user was sent to the step-by-step references
- [ ] Every question was asked before the first change, one per turn; the tax rate came from the user, and no secret was asked for or echoed
- [ ] The whole plan, Project and tenant rows, was shown as one table before anything was sent
- [ ] The API client was created on its own yes, the Auth0 file filled and checked in Phase 1, the devices chosen before Phase 4, and the rest done on **Apply the rest of the plan**; anything else got its own yes
- [ ] Every run was read for `ok`, `checks` and `saved`, every MCP change was read back, and the setup stopped at the first failure
- [ ] The user signed in, activated the environment after confirming the currency, configured Auth0 and saved the secret files themselves
- [ ] The user was handed over to [activate-location](./activate-location.md) with the payments log
