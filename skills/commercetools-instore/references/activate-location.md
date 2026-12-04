---
name: activate-location
description: "First sign-in to the InStore POS at a new location with a StoreManager account, registering its devices and activating it, then preparing the Project for checkouts: Tax Rates for the country and the in-store Shipping Method."
metadata:
  contentType: REFERENCE
---

# Activate a location and prepare checkouts

End state: the location is active with its devices, and the Project has a Tax Rate for the stores' country and the `in-store` Shipping Method, confirmed through Commerce MCP ([commerce-mcp](./commerce-mcp.md)).

## Prerequisites

1. The location exists in the InStore Center, with its payment options: the [payments](./payments.md) use case is done.
2. A user in the identity provider with the `StoreManager` role ([store-roles](./store-roles.md)): activating a location needs the `DeviceManagement` permission.
3. The tenant ID and the location's Location ID.

## Step 1: Sign in to the POS as the store manager

```bash
node <skill-dir>/scripts/identity-provider.mjs urls --project-key <project-key> --region <region> --tenant-id <tenant-id> --location-id <Location ID>
```

Give the user `posUrl`. Its format is `{POS host}/{tenant ID}/{location ID}/{workstation ID}/`, and the first sign-in at a location uses workstation `01`, which the script sets. Use the AskUserQuestion tool to ask "Do you want me to walk you through the first sign-in?" If yes, tell them to open that URL and sign in with the `StoreManager` user. A location that is still **Pending** opens device registration.

## Step 2: Register the devices and activate the location

Use the AskUserQuestion tool to ask "Do you want me to walk you through registering the devices?" If yes, go through them in the POS, in **Manage Devices**, one device at a time, in this order, because each device refers to the ones before it ([Activate a location](https://docs.commercetools.com/instore/use-the-instore-center/location.md#activate-a-location)):

1. Printers.
2. Cash drawers, each with its **Connected Printer**.
3. Workstations, each with its **Default Printer** and **Default Cash Drawer**.
4. Optionally scanners and PEDs (card terminals for the payment processors).
5. A safe: a physical safe, or a cash drawer marked as eligible as safe.

Then **Activate Location** and **Done**. If the button stays disabled, a device is missing a required field. Afterwards the user signs in again with the new workstation ID in the URL (rerun `urls` with `--workstation-id`), and in the InStore Center sets the location's **Store Safe** to the safe just registered ([Add the safe to the InStore Center](https://docs.commercetools.com/instore/use-the-instore-center/location.md#add-the-safe-to-the-instore-center)).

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
| **Activate Location** stays disabled | A device misses its printer, cash drawer, or the safe is missing | Complete the devices in the order of Step 2. |
| The country is not in the Project's `countries` | The store's country is not a Project country | The user adds it in Merchant Center > Settings > Project settings. |
| `in-store` exists but has no rate | `in-store` has no rate for the currency in the country's Zone | The user adds the rate in the Merchant Center. |
| Several Tax Categories have a rate for the country | The agent cannot tell which one taxes shipping | Use the AskUserQuestion tool to ask which one. |
| Products cannot be sold at checkout | They have no Tax Category | The user sets a Tax Category on those Products. |

## Checklist

- [ ] The StoreManager user signed in at the location
- [ ] Devices registered in order, location activated, Store Safe set in the InStore Center
- [ ] The tax rate came from the user, and the user approved each payload before the agent created anything
- [ ] A read through Commerce MCP found a Tax Rate for the country and the `in-store` Shipping Method with a rate, and the user knows about untaxed Products and Product Search
- [ ] A test checkout showed the payment buttons
