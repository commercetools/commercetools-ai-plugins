---
name: store-roles
description: "Create the StoreAssociate and StoreManager Store Roles of an InStore tenant through the InStore API: list the tenant's roles, then create each missing role with its fixed permissions and the Default parameter set, or leave them to the InStore Center."
metadata:
  contentType: REFERENCE
---

# Create the Store Roles

A Store Role is the set of POS permissions a user gets. The POS matches it by name to the roles in the user's token, so the environment needs the two roles before any location can be activated or any user can sign in ([Store roles](https://docs.commercetools.com/instore/use-the-instore-center/store-roles.md)). Create them after the locations ([locations](./locations.md)), and before the identity provider ([identity-provider](./identity-provider.md)).

## Step 1: List the roles

Run `instore-roles.mjs list --project-key <project-key>`. It prints each role by name, with the permissions it grants.

- Both roles exist and match: go to Step 3 only to confirm.
- A role is missing: go to Step 2.
- A role exists and differs: the script reports the permissions that differ. It does not change a role; the user fixes it in the InStore Center ([identity-provider](./identity-provider.md), Step 1 `roles`).

## Step 2: Choose

Use the AskUserQuestion tool to ask which roles to create, one question:

- **StoreAssociate and StoreManager (Recommended):** create both missing roles.
- **None:** create nothing now. Tell the user the roles can be created in the InStore Center, under **Store Roles**, and continue.

The roles are fixed:

- **StoreAssociate:** sales, payments, receipted returns, reprints and carts; no cash management, discounts, price changes or device management.
- **StoreManager:** every POS permission, including `DeviceManagement`, which registering devices and activating a location need.

Both use the parameter set `Default` ([parameters](./parameters.md)). Administration permissions (managing users, companies, and the defaults) stay off.

## Step 3: Create each role

```bash
node <skill-dir>/scripts/instore-roles.mjs create --role <StoreAssociate|StoreManager> --project-key <project-key>
```

The first run prints the `changes` and the `granted` permissions. Show them as a list, use the AskUserQuestion tool to get a yes, then run the same command with `--confirmed`. The script reads the list back and checks every permission and the parameter set, then reports `saved`.

## Failure reading

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| `list` or `create` returns 401 or 403 | The token expired, or the user is not an InStore Center administrator | The user signs in again with the run's `login.command`. |
| `exists` fails with permission names | The role exists and differs | The user fixes those permissions in InStore Center > Store Roles, then `list` again. |
| `saved` fails | The tenant kept other permissions | Run `list`; report the permission names that differ. |

## Checklist

- [ ] `list` ran, and the user chose StoreAssociate and StoreManager or None
- [ ] Each missing role was created after the user's yes, with `saved` passing
- [ ] Any role that differs is reported to the user to fix in the InStore Center
