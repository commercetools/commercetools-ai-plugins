---
name: locations
description: "Add the locations of an InStore tenant: list the existing ones (paged), then create a location through the InStore API with its locationId, name, locale, location type, address and the parameter and receipt template sets it uses."
metadata:
  contentType: REFERENCE
---

# Add locations to the tenant

A location is a store or outlet: the POS of its devices reads its parameter set, its receipt templates and its payment methods. Create a location after the parameter sets and receipt templates ([parameters](./parameters.md)), and before payment methods ([payments](./payments.md)).

## Step 1: List the locations

Run `instore-locations.mjs list --project-key <project-key>`. It reads every page (10 at a time) and prints each location by `locationId`, name, type and status.

- A location exists with the ID the user wants: do not create it again.
- None exists: go to Step 2.

## Step 2: Gather the fields

Ask one question per field group with the AskUserQuestion tool. The API calls the location key `key`; show it to the user as **locationId**.

1. **locationId:** three digits (`\d\d\d`), such as `003`: offer the next free one. It must be unused (Step 1). The POS URL carries it, next to a two-digit workstation ID.
2. **Name and description:** both required.
3. **Locale:** one of the tenant's supported languages. Offer them, with the tenant's base locale first.
4. **Location type:** one of the four types, shown with their names:
   - `01` Retail Store
   - `02` Popup Store
   - `03` Outlet Store
   - `04` Kiosk
5. **Address:** ask for the street (`addressLine1`), city, state and postal code, all required. Address line 2 is optional. Phone is optional.
6. **Sets:** the parameter set and the receipt template set the location uses. Offer `Default` for each (the sets from [parameters](./parameters.md)).

The payment processors, the tax ID and the reference list are not asked. They are empty when the location is created: `None` processors and no names, and the processors are set in [payments](./payments.md).

The location is created with status `pending` and safe `default`. Both are fixed.

## Step 3: Create the location

```bash
node <skill-dir>/scripts/instore-locations.mjs create --project-key <project-key> \
  --location-id <id> --name "<name>" --description "<description>" --locale <locale> --location-type <01-04> \
  --address-line-1 "<street>" [--address-line-2 "<line 2>"] --city "<city>" --state "<state>" --postal-code "<postal code>" \
  [--phone "<phone>"] --parameters <set> --templates <set>
```

The first run prints the `location` as a table. Show it, use the AskUserQuestion tool to get a yes, then run the same command with `--confirmed`. The script reads the list back and reports `saved`, which checks the name, address, locale and type.

## Failure reading

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| `--locale ... is not a supported language` | The language is not among the tenant's supported languages | Pick one of them, or add the language in the general info step ([setup](./setup.md)). |
| `The locationId ... is taken` | A location with that key exists | Ask for another locationId. |
| `list` or `create` returns 401 or 403 | The token expired, or the user is not an InStore Center administrator | The user signs in again with the run's `login.command`. |
| `saved` fails | The tenant kept other values | Run `list`; report the fields that differ. |

## Checklist

- [ ] `list` ran, and the locationId is not taken
- [ ] The user chose the locale, the location type and the sets; name, description, street, city, state and postal code are filled in
- [ ] The location was created after the user's yes, and `saved` passed
- [ ] The user was told the payment methods come next ([payments](./payments.md))
