---
name: parameters
description: "Add the InStore parameter sets and receipt template sets to a tenant after setup: list the existing sets, then create the stored Default and iPad parameter presets, or the Default receipt template set, through the InStore API, or skip them and add them later in the InStore Center."
metadata:
  contentType: REFERENCE
---

# Add parameter sets and receipt templates to the tenant

A parameter set holds the POS settings of a group of devices: what cash and cards a store accepts, the timeouts, the line item rules. A location's devices use one set. The tenant needs at least one before its locations are set up ([payments](./payments.md)).

The skill ships two presets: `default` (the Default set, 80 parameters) and `ipad` (4 parameters). Their payloads come from the parameter sets of a tenant, with IDs and tenant fields removed, and are sent exactly as they are.

## Step 1: Check the existing sets

Run `instore-parameters.mjs list --project-key <project-key>`. It prints each set by name.

- The tenant has **Default** or **iPad**: `create` leaves that preset alone.
- The tenant has no set: go to Step 2.

## Step 2: Choose

Use the AskUserQuestion tool to ask which sets to add, one question:

- **Default and iPad (Recommended):** create both presets from the skill.
- **None:** add nothing now. Tell the user parameter sets can be added later in the InStore Center, and continue.

On "Default and iPad", create each preset that is missing, one at a time.

## Step 3: Create each preset

For each preset (`default`, then `ipad`):

```bash
node <skill-dir>/scripts/instore-parameters.mjs create --preset <default|ipad> --project-key <project-key>
```

The first run prints `changes` (the set and its parameter count). Show them, use the AskUserQuestion tool to get a yes, then run the same command with `--confirmed`. The script reads the list back and reports `saved`.

If the tenant already has a set with the preset's name, the script reports `exists` and changes nothing. Use the AskUserQuestion tool to ask:

- **Skip (Recommended):** keep the tenant's set as it is.
- **Update to the preset:** the set keeps its ID and other fields, and gets the preset's parameters in place of its own. Parameters the preset does not have are removed.

For update, run the command with `--if-exists update`. It prints `changes` (each parameter whose value changes, and each one removed); show them, get a yes, then run it with `--confirmed`. The script sends the whole set with `PUT /parameter`, reads it back and reports `saved`.

## Receipt templates

The receipt templates are a template set: the text of each receipt the POS prints (sale, refund, bank deposit and so on). Add them after the parameter sets, the same way, with `--kind template`.

1. `instore-parameters.mjs list --kind template --project-key <project-key>`. The set is `Default` with 12 templates.
2. Use the AskUserQuestion tool to ask: **Create the Default set (Recommended)** or **Leave it alone**. Leave it alone: tell the user receipt templates can be added later in the InStore Center, and continue.
3. On create, run `create --kind template --preset default`, then the same command with `--confirmed` after the yes. The plan names the 12 templates and does not print their text. The script reads all values back and reports `saved`.

A template set that exists is reported as `exists` and is not changed: a template set can be skipped, not updated, by this script.

## Link the sets to the tenant

Once a set is created or was already there, the tenant must name it, or the POS uses none. Use the AskUserQuestion tool to ask whether to link **Default** to the tenant (Recommended), for the parameter set and the template set separately. On a yes, show the change: the tenant's `parameters` and `templates` go from its current value to `Default`. Then run:

```bash
node <skill-dir>/scripts/instore-tenant.mjs general-info --project-key <project-key> --parameters Default --templates Default
```

Without `--confirmed` it prints the change. Pass only the flag for the set the user linked; the other keeps its value. The name must be the set's name, as `list` shows it.

## Failure reading

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| `list` or `create` returns 401 or 403 | The token expired, or the user is not an InStore Center administrator | The user signs in again with the run's `login.command`, then the step runs again. |
| `saved` fails | The tenant did not keep the set, or kept fewer parameters | Run `list`, then `create` again; report the set name. |
| The set exists under a different name | The tenant's own set, not a skill preset | Leave it; the user can manage it in the InStore Center. |
| `create --kind template` reports `saved` as failed | The tenant kept other template text | Run `list --kind template`; report the template names that differ. |
| The link is not saved (`saved` fails) | The tenant returned the set name differently, or the name is not a set | Run `show`, and `list` for the sets; the name must match `list`. |
| `update` reports `saved` as failed | The tenant kept other values | Run `list`; report the parameter names that differ. |

## Checklist

- [ ] `list` ran, and the user chose Default and iPad or None
- [ ] Each preset was created after the user's yes, or was already there and the user chose skip or update
- [ ] An update was sent only after the user saw the `changes`, including the removed parameters
- [ ] `saved` passed for each created set, or the user chose None and was told where to add sets later
- [ ] The receipt template set was created after the user's yes, or left alone, and the user was told where to add it later
- [ ] The tenant links the sets it uses, after the user's yes, or the user chose not to link them
