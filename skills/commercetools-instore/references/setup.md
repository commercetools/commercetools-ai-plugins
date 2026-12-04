---
name: setup
description: "Set up commercetools InStore after a tenant is granted: sign in to the InStore API and pick the tenant, create the admin API client and the required Types, then set the tenant's Project Settings, Custom Fields, Integration Settings and languages through the InStore API, and activate the environment."
metadata:
  contentType: REFERENCE
---

# Set up InStore after the tenant is granted

End state: the tenant's Project Settings hold the admin API client of the user's Project and the Type keys, the Project has every Type and Custom Field InStore requires, the tenant's Custom Fields, Integration Settings, languages, base locale and currency are set, and the environment is active.

The Project is read and changed through Commerce MCP ([commerce-mcp](./commerce-mcp.md)); connect it first. The tenant is configured through the InStore API with `instore-tenant.mjs`, the same settings the InStore Center's **Environment** tabs show ([Environment](https://docs.commercetools.com/instore/use-the-instore-center/environment.md)). Only activation stays in the InStore Center.

Every `instore-tenant.mjs` update first prints `changes` (setting, from, to) and changes nothing. Show them as a table, use the AskUserQuestion tool to get an explicit yes, then run the same command with `--confirmed`. It reads the result back and reports `saved`.

## Prerequisites

Use the AskUserQuestion tool to check each one, one question at a time, before Step 1. For one the user does not have yet, ask "Do you want me to show you how?" and walk them through it.

1. **InStore tenant access:** an InStore Center administrator's username and password, which come from commercetools with the tenant ([Get started, Prerequisites](https://docs.commercetools.com/instore/general/getting-started.md#prerequisites)).
2. **A Project in the Merchant Center**, connected through Commerce MCP.

## Step 1: Sign in to the tenant

1. Run `node <skill-dir>/scripts/instore-urls.mjs`. It lists the InStore environments and regions this install reaches. If it lists more than one environment, use the AskUserQuestion tool to ask which one the tenant is in. Then ask which region, offering the listed regions, the Project's region first.
2. Run it again with the answers: `node <skill-dir>/scripts/instore-urls.mjs --region <region> --environment <environment> --project-key <project-key>`. Its `login.command` is the sign-in command with every value filled in, and it starts with a `cd` into your working directory, because the token is stored under `.commercetools-instore/<project-key>/` there, next to the API client's `.env` file. It has this form:

   ```bash
   cd <working-directory> && node <skill-dir>/scripts/instore-login.mjs --project-key <project-key> --region <region> --environment <environment>
   ```

   The user runs it in their own terminal, because it asks for their InStore Center username and password, and neither may reach the chat. In Claude Code, `!` does not work for it: the password prompt needs a real terminal. Ask with the AskUserQuestion tool, passing `login.ask` as is: the question and its options carry the command, so the user sees it while the question is open. The token is valid for a limited time; when a later run reports 401 or 403, it prints `login` again and the user signs in the same way.
3. Run `node <skill-dir>/scripts/instore-tenant.mjs list --project-key <project-key>`. It shows each tenant (environment) of the user's client as `<label> (<name>, Tenant ID: <id>)`:
   - **One tenant:** show it, and use the AskUserQuestion tool to confirm it is the one to set up.
   - **Several:** use the AskUserQuestion tool to ask which one, one option per tenant with its `display` text, the current one first. For another than the current one, run `switch --tenant-id <id>`: it replaces the stored token with one for that tenant. It uses the refresh token login stored, which the switch can also replace; no value is shown.
   - A tenant with `production: true` serves live stores. Say so before setting it up.

## Step 2: Check the currency

Run `instore-tenant.mjs show --project-key <project-key>`. Its `configuration.baseCurrency` must be one of the Project's `currencies` from `read_project`. If not, offer to show the user where to add it: the Merchant Center, `https://mc.{region}.commercetools.com/{projectKey}/welcome`, then **Settings > Project settings**. It must be done before going on: the environment's currency cannot change after activation ([Localization tab](https://docs.commercetools.com/instore/use-the-instore-center/environment.md#localization-tab)).

`show` also prints what each tab holds now. Keep it to explain the coming changes.

## Step 3: Create the admin API client

Say that you will create it with the user's Merchant Center sign-in, and run, from the user's working directory:

```bash
node <skill-dir>/scripts/create-api-client.mjs --project-key <project-key> --region <region>
```

- **Exit 4 (`needs.ctx` `signIn`):** show the user `needs.command` (`scripts/sign-in.mjs`) and say that it opens a Merchant Center sign-in with their installed Merchant Center CLI, `mc-scripts`. When the result has `needs.install`, `mc-scripts` is missing: ask the user to run that install command in their own terminal first. Use the AskUserQuestion tool to get their explicit yes. Then run it in the background, read its stderr, and show the user the sign-in URL it prints: they open it in a browser and finish there. It asks for one scope, `manage_api_clients`, for this Project only (the API Clients API accepts no other), stores a session of about an hour in `~/.commercetools/mc-credentials.json`, and ends the login it started. When it prints `"ok": true`, run the create script again. The Commerce MCP sign-in does not cover this: it asks for another scope.
- **Exit 0 with `stage` `plan`:** nothing was created. Show the name and scopes in `plan`, and any client of the same name in `existing`, and follow `next`. After an explicit yes, run the same command with `--confirmed`.
- **Exit 0 with `stage` `created`:** the values are in `file`, a `.env` file only the user can read. Do not open it; Step 5 reads it.
- **Exit 1:** usually the user's Merchant Center role cannot manage API clients. Guide the user through `fallback`: **Settings > Developer settings > Create new API client** with the **Admin client** scope template, then **Environment Variables (.env)**, saved into the user's working directory ([Get your API Client](https://docs.commercetools.com/api/getting-started/create-api-client.md)).

The client has the **Admin client** scope, `manage_project` for this Project, and cannot manage API clients. The InStore docs also describe narrower clients ([Create an API Client for InStore](https://docs.commercetools.com/instore/implement-instore/integrate-with-instore/create-an-api-client-for-instore.md)); this setup uses the admin client. The secret is shown only once, at creation, so the file is the only copy: it stays out of version control, and the script adds a `.gitignore` to its folder.

## Step 4: Create the InStore Types and Custom Fields

InStore stores its data on Carts, Orders, Line Items, Payments, Transactions and Customers in Custom Fields, so the Project needs Types that define them ([Add Types and Custom Fields](https://docs.commercetools.com/instore/implement-instore/integrate-with-instore/types-and-custom-fields.md)). `<skill-dir>/types/` holds one Type payload per resource:

| File | Type key | `resourceTypeIds` |
| :--- | :--- | :--- |
| `instore-order-type.json` | `instore-order-type` | `order` |
| `instore-lineitem-type.json` | `instore-lineitem-type` | `line-item` |
| `instore-customer-type.json` | `instore-customer-type` | `customer` |
| `instore-payment-type.json` | `instore-payment-type` | `payment` |
| `instore-transaction-type.json` | `instore-transaction-type` | `transaction` |

`instore-category-type.json` (Header Title and Header Image on Categories) is not part of the tenant's settings; create it only if the user asks for it.

Through Commerce MCP with the **All** tools ([commerce-mcp](./commerce-mcp.md)):

1. Read the Project's Types. For each payload, find out which case applies:
   - **No Type with that key:** create it from the payload.
   - **A Type with that key exists:** compare `fieldDefinitions` by name. For a field it lacks, add a field definition from the payload. A field with the same name but another type is a conflict: stop and use the AskUserQuestion tool to ask the user how to proceed. Never change or remove a field, because that changes the data of every resource using it.
2. Show the user which Types will be created and which fields added, with the payloads. Use the AskUserQuestion tool to get an explicit yes before sending anything.
3. Send them, then read the Types back: every field of each payload must be there.

The tenant settings in Step 5 take these keys, and Step 6 maps the payloads' field names, so keep them as they are. With read-only tools, or in a Project treated as production, the agent changes nothing: give the user the payloads to send with their own API tooling.

## Step 5: Set Project Settings

Project Settings connect the tenant to the Project: the API client, the five Type keys from Step 4, and the cart keys.

Cart Key Prefix is the one real decision. Explain it in a sentence: each environment on the same Project needs its own numeric prefix, or order numbers collide, and changing the prefix or the sequence length later can duplicate order numbers. Then use the AskUserQuestion tool to ask whether this Project will be connected to more than one InStore environment. If so, suggest a prefix of 1 to 6 digits for this one; if not, leave it out.

```bash
node <skill-dir>/scripts/instore-tenant.mjs project-settings --project-key <project-key> \
  --env-file <the .env file from Step 3> [--cart-key-prefix <digits>]
```

It reads the client ID, secret, Auth URL, API URL and scopes from the file and the Type keys from `types/`. The secret goes only to the InStore API: the plan and the result show it as `(from <file>)`. After saving, the tenant reports only that a secret is set. An API client cannot be edited: for other scopes or a new secret, create a new client in Step 3 and run this again.

## Step 6: Map the Custom Fields

The tenant's Custom Fields tell InStore which product attributes and which Custom Fields of the Types from Step 4 hold its data ([Map Custom Fields](https://docs.commercetools.com/instore/implement-instore/integrate-with-instore/map-custom-fields.md)). InStore needs one product attribute on every Product Type, the barcodes the POS scans, with values on the Product Variants ([Custom Fields tab](https://docs.commercetools.com/instore/use-the-instore-center/environment.md#custom-fields-tab)).

Read the Product Types through Commerce MCP, then use the AskUserQuestion tool to ask which attribute holds the barcodes. Offer the existing text attributes you found, and always one more option: "Create a new attribute: I will add `pos-id` to your Product Types". If the user picks an attribute that no Product Type has, or the new one, say plainly that you will create it:

- It is a plain **text** attribute: not localized, and not a set. It is not required and is searchable, with a label in a Project language, and it is added to every Product Type that lacks it.
- Show the attribute definition and the Product Types it will be added to, and use the AskUserQuestion tool to get an explicit yes. Then send one update per Product Type through Commerce MCP and read them back.
- Say what stays with the user: the barcode values on each Product Variant. They come from their catalog or import.

The receipt text is not a product attribute: do not add it to any Product Type, and do not ask the user about it. Set the receipt text field to its default, `receipt-text`, with the same command, which sends it by default.

```bash
node <skill-dir>/scripts/instore-tenant.mjs custom-fields --project-key <project-key> \
  --barcode-attribute <attribute>
```

The endpoint takes every mapping at once, so the script always sends all of them: the field names of the payloads in `types/`, and `None` for the two InStore leaves unmapped.

## Step 7: Set Integration Settings

The InStore docs say to change this tab only when the commercetools representative says so ([Integration Settings tab](https://docs.commercetools.com/instore/use-the-instore-center/environment.md)). A newly granted tenant can have it empty, and an empty tab is what this step fills. Run the command without `--confirmed` first: it changes nothing and returns `changes`.

```bash
node <skill-dir>/scripts/instore-tenant.mjs integration-settings --project-key <project-key>
```

It plans the tab's required values for the tenant's environment and region, and leaves values that are already set as they are.

- **Every `from` is `null`** (the tab is empty): use the AskUserQuestion tool to ask whether their commercetools representative told them to fill it, or whether they want the skill to fill the empty tab. On a yes, show `changes` and get the usual yes for the run with `--confirmed`.
- **A row replaces a value** (`from` is not `null`, and `checks` has `already-set`): use the AskUserQuestion tool to ask whether their commercetools representative told them to change these values. Only on a yes, continue as above. Otherwise skip this step: the tab stays as it is.

Note the **tenant ID** from `show` or `list`: the identity provider setup needs it.

## Step 8: Set languages, base locale and currency

The **Activate environment** button stays disabled until the tenant has its languages ([Localization tab](https://docs.commercetools.com/instore/use-the-instore-center/environment.md#localization-tab)). InStore supports a fixed set of languages, which can differ from the Project's `languages`:

`en-US`, `en-GB`, `en-CA`, `en-AU`, `en-NZ`, `en-IE`, `fr-CA`, `fr-FR`, `es-ES`, `es-MX`, `nb-NO`, `de-DE`, `de-AT`, `sv-SE`, `fi-FI`, `da-DK`

1. **Supported languages:** list them in your message, the ones that are also Project languages first, and use the AskUserQuestion tool (multiSelect) to have the user pick at least one. The POS shows product data in these languages, so a language the Project has no data for shows nothing.
2. **Base locale and currency:** `show` prints the current `baseLocale` and `baseCurrency`; they may already be set. Use the AskUserQuestion tool to confirm each or pick another. The base locale must be one of the chosen languages; the currency must be one of the Project's `currencies` (Step 2).

```bash
node <skill-dir>/scripts/instore-tenant.mjs general-info --project-key <project-key> \
  --languages <locale,locale> --base-locale <locale> --base-currency <code>
```

The script saves the languages first, then base locale and currency, then the parameter and template sets, each as its own call, the order the InStore Center uses. A flag left out keeps the tenant's value; a tenant with no set gets `None`. The sets are created after activation ([parameters](./parameters.md)), so the link to them is made there, not here.

## Step 9: Activate the environment

Activation is done in the InStore Center. Activation fixes the environment's currency for good, so use the AskUserQuestion tool to confirm the currency once more, then ask "Do you want me to show you where to activate it?" If yes, write the directions in your message with the center URL from `instore-urls.mjs`:

> Open the InStore Center: `<centerUrl>`
>
> Sign in, click **Environment** in the left menu, and click **Activate environment** above the tabs.

If the button stays disabled, run `show` and look for an empty setting in `projectSettings`, `customFields` or `integrationSettings`, or no supported language.

## Next

Store staff sign in to the POS through the retailer's identity provider: continue with [identity-provider](./identity-provider.md). Locations and their payment methods follow in [payments](./payments.md). Both use the token from Step 1.

## Failure reading

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| `instore-login.mjs` says to run it in your own terminal | It was run through the agent or with `!` | The user runs it in a terminal window. |
| The login is rejected | Wrong username, password, environment or region | Check them; the credentials come with the tenant. |
| A run reports 401 or 403 | The token expired, or the user is not an InStore Center administrator | The user signs in again with the run's `login.command`, which switches back to the tenant picked before. Run `instore-tenant.mjs list` and confirm `current` is that tenant before the next change; if not, run `switch`. |
| `instore-login.mjs` ends with `"ok": false` and "could not switch back to tenant" | The sign-in worked, but the tenant picked before could not be restored | Nothing was saved. Ask whether that tenant still exists for them. To start over on the default tenant, they run the login command again with `--reset-tenant`; then do Step 1's tenant pick again with `list`. |
| `list` shows no tenant the user expects | Signed in to another environment or region | Sign in again with the right `--environment` and `--region`. |
| `baseCurrency` is not in the Project's `currencies` | The environment's currency is not a Project currency | The user adds it in Merchant Center Project settings before activating. |
| `project-settings` rejects the `.env` file | It is for another Project, or misses a `CTP_` variable | Use the file from Step 3, or a new download. |
| `saved` fails | The tenant did not keep a value | Run `show`, then the update again; report the setting names. |
| A Type create fails because the key exists | The Type was created earlier | Read it and add only the missing field definitions. |
| The Type calls return 403 | Read-only tools, or no permission to manage Types | Set the server's tools to **All** ([commerce-mcp](./commerce-mcp.md)). |
| `general-info` rejects a language | InStore does not support it | Pick from the list in Step 8. |
| **Activate environment** stays disabled | A setting is missing, or no supported language | Run `show` and set what is empty; run Step 8. |

## Checklist

- [ ] The user signed in in their own terminal, never in the chat, and confirmed the tenant
- [ ] The tenant's currency is one of the Project's currencies
- [ ] The API client was created after the user's yes, and you did not open its `.env` file
- [ ] The user approved the Type payloads (or the added fields) before anything was sent, and they were read back
- [ ] Project Settings, Custom Fields, Integration Settings and General Info each ended with `saved` passing, after the user approved their `changes`
- [ ] Integration Settings were changed only on an empty tab or on the commercetools representative's instruction, as the user confirmed
- [ ] The user chose the supported languages and confirmed the base locale and currency
- [ ] The tenant ID is noted, and the user confirmed the currency and activated the environment
