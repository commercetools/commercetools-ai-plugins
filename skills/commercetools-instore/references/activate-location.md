---
name: activate-location
description: "Registering the devices of a new InStore location (printers, cash drawers, PEDs, scanners, workstations, safe) through the InStore API, activating the location in the POS with a StoreManager account, then preparing the Project for checkouts: Tax Rates for the country and the in-store Shipping Method."
metadata:
  contentType: REFERENCE
---

# Activate a location and prepare checkouts

End state: the location is active with its devices, and the Project has a Tax Rate for the stores' country and the `in-store` Shipping Method, confirmed through Commerce MCP ([commerce-mcp](./commerce-mcp.md)).

## Prerequisites

1. The location exists in the InStore Center, with its payment options: the [payments](./payments.md) use case is done.
2. A user in the identity provider with the `StoreManager` role ([store-roles](./store-roles.md)): activating a location needs the `DeviceManagement` permission.
3. The tenant ID and the location's Location ID.

## Step 1: Register the devices

Register the location's devices with `instore-devices.mjs`, on the session of `instore-login.mjs`, in this order, because each device refers to the ones before it ([Activate a location](https://docs.commercetools.com/instore/use-the-instore-center/location.md#activate-a-location)):

1. Printers.
2. Cash drawers, each with its connected printer.
3. PEDs (card terminals for the payment processors) and scanners, optional.
4. Workstations, each with its default printer, cash drawer, PED and scanner.
5. A safe: a physical safe, or a cash drawer added with `--safe-eligible`.

```bash
node <skill-dir>/scripts/instore-devices.mjs list --project-key <project-key> --location-id <Location ID>
node <skill-dir>/scripts/instore-devices.mjs dictionary --project-key <project-key> --type <Printer|Cashdrawer|PED|Scanner|Workstation|Safe>
node <skill-dir>/scripts/instore-devices.mjs add --project-key <project-key> --location-id <Location ID> \
  --type <type> --device-model "<model from dictionary>" --name "<device name>" [the flags the model needs]
```

1. Run `list` and keep the devices the location has. Run `dictionary` for each type to offer its models; `needs` names the flags a model requires.
2. Ask, one question per device, in the order above: the model, the device name (3 characters or more), then what `needs` lists: the printer address and print server address of a printer, the drawer ID and connected printer of a cash drawer, the registration code of a PED, the workstation ID (two digits, `\d\d`; the first workstation of a location is `01`, the ID the POS URL of Step 2 opens), mobility (Stationary or Mobile) and default devices of a workstation, the safe ID of a safe. Refer to existing devices by the name or the `id` that `list` shows. A PED's payment provider comes with its model.
3. Show all the devices as one table and use the AskUserQuestion tool to get an explicit yes for exactly that list. Then run `add` for each, in order, with `--confirmed`; each run reads the location's devices back and reports `saved`. Stop at the first failure and report its `checks` and `response`.

To rename a cash drawer or safe, run `rename --type <Cashdrawer|Safe> --device <id or name> --name "<new name>"`, with its own yes. Renaming other devices and deleting any device stay in the POS.

## Step 2: Activate the location in the POS

```bash
node <skill-dir>/scripts/identity-provider.mjs urls --project-key <project-key> --region <region> --tenant-id <tenant-id> --location-id <Location ID> --workstation-id <first workstation ID>
```

Pass `--workstation-id` with the ID of the first workstation registered in Step 1 (`01` unless the user chose another), so the URL opens a workstation that exists. Give the user `posUrl`. Its format is `{POS host}/{tenant ID}/{location ID}/{workstation ID}/`, with a three-digit location ID and a two-digit workstation ID. Use the AskUserQuestion tool to ask "Do you want me to walk you through activating the location?" If yes, tell them to open that URL and sign in with the `StoreManager` user. A location that is still **Pending** opens device registration, which lists the devices of Step 1: they check them, then **Activate Location** and **Done**. If the button stays disabled, a device misses a required field: run `list`. Afterwards, in the InStore Center, they set the location's **Store Safe** to the safe from Step 1 ([Add the safe to the InStore Center](https://docs.commercetools.com/instore/use-the-instore-center/location.md#add-the-safe-to-the-instore-center)).

## Step 3: Taxes and the in-store Shipping Method

InStore calculates taxes with the Platform tax mode, and every InStore Cart and Order uses the Shipping Method with key `in-store` ([Set up your Project](https://docs.commercetools.com/instore/implement-instore/integrate-with-instore/set-up-your-composable-commerce-project.md#taxes)). Both live in the Project, so read them through Commerce MCP. Use the AskUserQuestion tool to ask for the stores' country and the environment's currency, then check:

1. The Project's `countries` and `currencies` include them.
2. A **Tax Category** has a rate for the country. The Project needs a Tax Rate per country the stores sell in.
3. A **Shipping Method** with key `in-store` exists, with a rate in the environment's currency for a **Zone** that contains the country.
4. Optionally, how many Products have no Tax Category (they cannot be sold at checkout), and whether **Product Search** is active in the Project's `searchIndexing` (barcode scanning in the POS uses it).

Show the user what you found, then fix the gaps:

- A country or currency the Project lacks, untaxed Products, and an inactive Product Search stay with the user in the Merchant Center (**Settings > Project settings**).
- An existing `in-store` method without a rate for the currency in the country's Zone is never edited by the agent: offer to show the user where to add the rate (Merchant Center, **Settings > Project settings > Shipping methods**) and walk them through it.
- The **tax rate** is the user's decision. Use the AskUserQuestion tool to ask for the rate and whether prices include it; never assume one. Several Tax Categories with a rate for the country: use the AskUserQuestion tool to ask which one taxes shipping.
- Missing items the agent may create, only with the **All** MCP tools: a Tax Category with that rate, a Zone for the country, and the `in-store` Shipping Method, free of charge, in the currency and taxed with the country's Tax Category. Create them in that order, because each refers to the one before. Show the exact payloads, use the AskUserQuestion tool to get an explicit yes, and read them back afterwards. Never edit or delete. With read-only tools, or in a production Project, offer to walk the user through creating them in the Merchant Center (**Taxes, Zones, Shipping methods**), then check again.

## Step 4: Check a checkout

The user opens the POS at the location's workstation and starts a checkout: the payment buttons appear in the assigned order. A button that is missing is not assigned to this location or workstation; see [payments](./payments.md).

## Failure reading

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| No device registration after sign-in | The user lacks `DeviceManagement` | Sign in with a `StoreManager` user. |
| **Activate Location** stays disabled | A device misses its printer, cash drawer, or the safe is missing | Run `instore-devices.mjs list`, then add what is missing in the order of Step 1. |
| `add` fails with `request` and a `response` from the API | The API refused the device: a taken ID, or a field the model needs | Report `response` to the user; fix the flag and plan again. |
| The country is not in the Project's `countries` | The store's country is not a Project country | The user adds it in Merchant Center > Settings > Project settings. |
| `in-store` exists but has no rate | `in-store` has no rate for the currency in the country's Zone | The user adds the rate in the Merchant Center. |
| Several Tax Categories have a rate for the country | The agent cannot tell which one taxes shipping | Use the AskUserQuestion tool to ask which one. |
| Products cannot be sold at checkout | They have no Tax Category | The user sets a Tax Category on those Products. |

## Checklist

- [ ] The user approved the device table, each `add` reported `saved`, and the devices went in the order of Step 1
- [ ] The StoreManager user activated the location in the POS and set the Store Safe in the InStore Center
- [ ] The tax rate came from the user, and the user approved each payload before the agent created anything
- [ ] A read through Commerce MCP found a Tax Rate for the country and the `in-store` Shipping Method with a rate, and the user knows about untaxed Products and Product Search
- [ ] A test checkout showed the payment buttons
