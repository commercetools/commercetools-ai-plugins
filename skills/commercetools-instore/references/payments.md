---
name: payments
description: "Add the payment methods of an InStore tenant: cash first, then more payment processors, payment options for each processor, and the assignment of those options to the locations, through the InStore API by a script or as a Postman collection."
metadata:
  contentType: REFERENCE
---

# Add payment processors, options and their locations

End state: the tenant has a payment processor for each payment service, at least one payment option for each processor, and each chosen location shows its options as buttons at the POS.

Payments build on each other ([Payment components overview](https://docs.commercetools.com/instore/integration/payments/overview.md)): a **payment processor** connects one payment type (`Cash`, `BankCard`, `GiftCard`, `Wallet`, `PayOnAccount`, `Adyen` or `Custom`) to the service that processes it; a **payment option** is a button colleagues see at checkout, backed by one processor; an **assignment** puts an option on a location. The InStore Center has no screens for them, so they are created through the InStore API ([Build InStore payment components](https://docs.commercetools.com/instore/integration/payments/build-payment-components.md)).

## Prerequisites

1. The environment is set up and active: the [setup](./setup.md) use case is done.
2. The locations exist: [locations](./locations.md).
3. The Store Roles and the identity provider are set up: [store-roles](./store-roles.md) and [identity-provider](./identity-provider.md). A user needs the `DeviceManagement` permission to activate a location.
4. For each payment service other than cash: its callback URL and API key, from whoever runs that service. The user saves each API key in a file of its own; use the AskUserQuestion tool to ask for its path, never for the key.

The requests use the InStore token of [setup](./setup.md#step-1-sign-in-to-the-tenant), Step 1.

## Step 1: Cash

Always add cash first. Use the AskUserQuestion tool to ask "Do you want to add the cash payment now?" On a yes, the processor is:

```json
{ "key": "processor-cash", "name": { "en-US": "Pay with cash" }, "description": { "en-US": "Pay with cash" }, "integrationConfiguration": { "type": "Cash" } }
```

Its option is `option-cash`, method `Cash`, with the same name.

## Step 2: More payment processors

Use the AskUserQuestion tool to ask whether to add another payment processor, one question per processor, and which type: `BankCard`, `GiftCard`, `Wallet`, `PayOnAccount`, `Adyen` or `Custom`. For each one:

- The payload is the docs' sample for its type ([Payment components overview](https://docs.commercetools.com/instore/integration/payments/overview.md)): `key`, `name` and `description`, and `integrationConfiguration` with the fields its type needs. `name` and `description` are both required and localized, like `{ "en-US": "Pay with card" }`, with a value for each store locale the user gives.
- The processor's callback URL goes in `integrationConfiguration.url`.
- A `BankCard` (card) processor also always carries `timeout` and `connectionTimeout` (`15000`), `setupSteps` (`["Initialization", "Connection"]`), `delegatePaymentCreation` (`false`) and `allowCancel` (`false`). `check` fails without them.
- The API key is never written into the payments file: `integrationConfiguration.apiKeyFile` names the file that holds it, and the user saves it there.

Ask again until the user has no more processors.

## Step 3: Options for each processor

Every processor needs at least one option. For each processor, use the AskUserQuestion tool to ask which buttons it has, one option per button:

- `key`: unique on the tenant, and `processor` set to the processor's key.
- `name`: the button label for each store locale the user gives.
- `description`: required, localized like `name`, for each store locale the user gives.
- `method`: a processor of type `BankCard` or `Adyen` takes `Credit`; the other types take their own name.
- `displayHint` (a Material Icon name), `allowSplit`, `allowRepeat`, `minCentAmount`, `maxCentAmount`, `default`, `sortOrder`, `paymentModes`, `allowedOperations`: the docs' values, which the user confirms.

## Step 4: Locations

List the locations with `locations`. Show them by Location ID and name, and use the AskUserQuestion tool to ask which location or locations get the payment methods. Each may get a different set.

```bash
node <skill-dir>/scripts/payments.mjs locations --project-key <project-key> --region <region> --tenant-id <tenant-id>
```

## Step 5: Assign the options to the locations

For each chosen location, each option is assigned to it: one `addPaymentOptionAssignment` request per option. The order of the options does not matter. The location is named by its Location ID, which the script resolves to the location's `id` from the list; the requests go to `{InStore API}/{projectKey}/instore-tenants/{tenantId}/location/{id}`.

## Writing the payments file, then sending

Collect the answers of Steps 1 to 5 into the payments file. Start from:

```bash
node <skill-dir>/scripts/payments.mjs init --project-key <project-key> --region <region> --location-id <Location ID>
```

It writes `./.commercetools-instore/<projectKey>/payments.json` with the cash processor, its option and its assignment. Add the other processors, options and assignments, then check it. Nothing is sent:

```bash
node <skill-dir>/scripts/payments.mjs check --project-key <project-key> --region <region>
```

It checks what the API would reject or the POS would show wrongly: the option's `method` against its processor's type, `sortOrder` on default options, whole-cent amounts, `Offline` only for cash, the processor fields each type needs, and assignment targets. An API key written into the file fails the check.

Then the plan. It reads the tenant first: processors and options whose keys exist are reused, not created again. Show the requests to the user; processors and options are created on the tenant, and each option assignment adds the option to the location. Use the AskUserQuestion tool to get an explicit yes. Then:

```bash
node <skill-dir>/scripts/payments.mjs plan --project-key <project-key> --region <region> --tenant-id <tenant-id>
node <skill-dir>/scripts/payments.mjs apply --project-key <project-key> --region <region> --tenant-id <tenant-id> --confirmed
```

`apply` reads the tenant again, sends the requests one by one, and passes each new ID on to the requests that need it. It stops at the first failure; after the fix, rerun the same command: what was created is found on the tenant and reused. `log` names the file with every request and response of the run; the InStore API keeps no history, so tell the user to keep it.

### With Postman

```bash
node <skill-dir>/scripts/payments.mjs postman --project-key <project-key> --region <region> --tenant-id <tenant-id>
```

It writes a Postman collection and environment next to the payments file. Each request stores the ID it gets back in a collection variable that the later requests use, so they must run in order; a Location ID is resolved by a first request that reads the locations. The collection creates every processor and option in it: a key that exists on the tenant fails its request. The user fills the secrets listed in `postman.secrets` (the admin token and each API key) in the environment file or in the Postman app, never in the chat, and runs the collection in the app or with the Postman CLI:

```bash
postman collection run <collection file> -e <environment file>
```

## Next

The buttons show at checkout once the location is active and the Project is ready for checkouts: continue with [activate-location](./activate-location.md).

## Failure reading

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| `assignment-target` fails | No location on the tenant has that Location ID | Run `locations` and use a Location ID it lists. |
| `option-method` fails | Method and processor type do not match | `BankCard` and `Adyen` take `Credit`; the other types take their own name. |
| `apply` returns 401 or 403 | Expired InStore token, or one for another tenant | The user signs in again with the run's `login.command`; then run `instore-tenant.mjs switch` for this tenant. |
| A Postman request fails because a key exists | The processor or option was created before | Use `apply`, which reuses existing keys, or remove that request. |
| A button is missing at checkout | The option is not assigned to this location | Add it to the assignment and rerun `apply`. |
| An assignment request fails | The API rejected the option for that location | Read the response in `log`; report the message to the user. |

## Checklist

- [ ] The user added cash, and was asked about more processors
- [ ] Each processor and option has a localized `name` and `description`
- [ ] Each processor has at least one option, and its method matches its type
- [ ] API keys sit in files; the payments file names them with `apiKeyFile`
- [ ] The user chose the locations, and each option is assigned to them
- [ ] `check` passed, and the user approved the `plan` before anything was sent
- [ ] `apply` ended with `"ok": true`, or the collection run passed every request
- [ ] The user keeps the `log` file
