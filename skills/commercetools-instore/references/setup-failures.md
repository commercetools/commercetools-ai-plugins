---
name: setup-failures
description: "Failure reading for the InStore tenant setup: symptoms of sign-in, tenant pick, currency, API client, Types, tenant settings and activation, with the cause and fix of each."
metadata:
  contentType: REFERENCE
---

# InStore setup: failure reading

Read this when a run of [setup](./setup.md) or [express-setup](./express-setup.md) fails or a check reports `fail`. Find the symptom, tell the user the cause, and apply the fix before continuing. Step numbers refer to [setup](./setup.md).

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| `instore-login.mjs` says to run it in your own terminal | It was run through the agent or with `!` | The user runs it in a terminal window. |
| The login is rejected | Wrong username, password or region | Check them; the credentials come with the tenant. |
| A run reports 401 or 403 | The token expired, or the user is not an InStore Center administrator | The user signs in again with the run's `login.command`, which switches back to the tenant picked before. Run `instore-tenant.mjs list` and confirm `current` is that tenant before the next change; if not, run `switch`. |
| `instore-login.mjs` ends with `"ok": false` and "could not switch back to tenant" | The sign-in worked, but the tenant picked before could not be restored | Nothing was saved. Ask whether that tenant still exists for them. To start over on the default tenant, they run the login command again with `--reset-tenant`; then do Step 1's tenant pick again with `list`. |
| `list` shows no tenant the user expects | Signed in to another region | Sign in again with the right `--region`. |
| `baseCurrency` is not in the Project's `currencies` | The environment's currency is not a Project currency | The user adds it in Merchant Center Project settings before activating. |
| `project-settings` rejects the `.env` file | It is for another Project, or misses a `CTP_` variable | Use the file from Step 3, or a new download. |
| `saved` fails | The tenant did not keep a value | Run `show`, then the update again; report the setting names. |
| A Type create fails because the key exists | The Type was created earlier | Read it and add only the missing field definitions. |
| The Type calls return 403 | Read-only tools, or no permission to manage Types | Set the server's tools to **All** ([commerce-mcp](./commerce-mcp.md)). |
| `general-info` rejects a language | InStore does not support it | Pick from the list in Step 8. |
| **Activate environment** stays disabled | A setting is missing, or no supported language | Run `show` and set what is empty; run Step 8. |
