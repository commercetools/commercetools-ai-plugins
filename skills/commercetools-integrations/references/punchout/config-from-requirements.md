---
name: punchout-config-from-requirements
description: "Turn the merchant's punchout requirements into the PunchOut connector's connect.yaml values and the matching settings of the merchant site: start and error URLs, hook URLs, purchase order rules, order custom type and the two merchant keys."
metadata:
  contentType: REFERENCE
  area:
    - connect
    - punchout
    - integration
---

# Configuration from requirements

Used in every phase of [overview.md](./overview.md): each phase sets the keys it needs. The connector and the site share three things: URLs of the site that the connector calls or redirects to, the connector's URL, and two keys. Derive both sides together, because a mismatch shows up as a failure on the other side.

The connector's `connect.yaml` for the version being deployed is the reference for every key, its default and its format. The table below says which requirement sets each key.

## Connector configuration

| Key | Set from | Why it matters |
|---|---|---|
| `MERCHANT_START_URL` | The site's route that signs the requisitioner in, for example `https://shop.example.com/punchout/start` | The connector sends the requisitioner here with the session id |
| `MERCHANT_ERROR_URL` | A page of the site that explains why punchout could not open | The connector sends the requisitioner here with the reason in the URL. They see it inside their e-procurement system, so it must make sense there |
| `MERCHANT_CUSTOMER_HOOK_URL` | Question 2: set only if the site decides what happens to requisitioners with no customer | Without it, a requisitioner with no matching customer is refused |
| `MERCHANT_ORDER_HOOK_URL` | Question 7: set only if the merchant decides on the purchase order | With it, the hook decides and `PURCHASE_ORDER_ACCEPTED_ISSUES` is ignored |
| `PURCHASE_ORDER_ACCEPTED_ISSUES` | Question 7, without an order hook | Which differences between the purchase order and the cart are accepted. The value replaces the default list. See [convert-to-order.md](./convert-to-order.md#which-differences-are-accepted) |
| `PURCHASE_ORDER_MAX_CART_AGE_DAYS` | Question 7: how long a quoted price stays valid | After that, a purchase order with a changed price is refused, hook or not. The cart's custom field `purchaseOrderMaxAgeDays` replaces it for that cart |
| `ORDER_CUSTOM_TYPE_KEY` | Whether the merchant's orders already have a custom type | The type that keeps the gateway's references on the order, and on the cart a purchase order becomes. Use the merchant's own order type key to have the post-deploy script add the fields to it instead of creating a second type, because an order has only one custom type |
| `CTP_SESSION_URL` | The project's region | The Session API host of that region. Check it whenever the project is not in the default region |
| `MERCHANT_INBOUND_API_KEY` (secured) | A generated random key | The site sends it to call the connector |
| `MERCHANT_OUTBOUND_HMAC_KEY` (secured) | A generated random key | The connector signs hook calls with it |
| Gateway keys | Question 1 | The gateway's own keys, such as its API URL (sandbox or production) and the key the gateway sends to the connector. The connector's `connect.yaml` lists them |

Every URL must be HTTPS. The API client scopes come from the connector's `inheritAs`, so the merchant does not create a client for the connector. Never invent values for the secured keys: list their names and let the user generate and store them. A value the connector cannot use stops it at startup with an error naming the variable, so the deployment fails visibly rather than misbehaving later.

## Site configuration

The site needs three settings, all server-side secrets or server-side configuration:

| Site setting | Must equal |
|---|---|
| Connector URL | The deployment's URL |
| Connector API key | `MERCHANT_INBOUND_API_KEY` |
| Hook signing key | `MERCHANT_OUTBOUND_HMAC_KEY`. Needed only if the site implements a hook |

## Worked example

Requirements, with the TradeCentric gateway: sandbox; requisitioners of known companies with no customer get one through the customer hook; the connector creates orders; prices valid 30 days; the default accepted differences are fine.

The values to pass to the deployment, grouped as Connect splits them:

```yaml
standardConfiguration:
  MERCHANT_START_URL: https://shop.example.com/punchout/start
  MERCHANT_ERROR_URL: https://shop.example.com/punchout/error
  MERCHANT_CUSTOMER_HOOK_URL: https://shop.example.com/punchout/hooks/customers
  TRADECENTRIC_API_URL: <TradeCentric sandbox URL, from the connector's README>
  PURCHASE_ORDER_MAX_CART_AGE_DAYS: "30"
securedConfiguration:
  - MERCHANT_INBOUND_API_KEY
  - MERCHANT_OUTBOUND_HMAC_KEY
  - TRADECENTRIC_INBOUND_API_KEY
```

## Check both sides before the first test

A mismatch here does not fail where it is made. It fails later, on the other side, looking like a bug of the connector or of the site. Check each pair before the first launch:

- **The two keys are not swapped.** The site sends `MERCHANT_INBOUND_API_KEY` and verifies hooks with `MERCHANT_OUTBOUND_HMAC_KEY`. Both look alike, so swapping them is easy, and then the connector rejects the site's calls or the hooks reject every call.
- **The hook URLs reach the hooks.** Each points at a route that exists, accepts `POST` from the internet, and is not behind the site's login, a basic-auth gate or a firewall rule. The connector reads an authentication or not-found answer as a broken hook, not as a refusal, so a wrong path or a blocked route fails every session or purchase order instead of refusing one.
- **The start and error URLs open for a browser with no session.** No login, no site-wide gate, no redirect to a home page that drops the session id, and nothing that forbids framing.
- **`ORDER_CUSTOM_TYPE_KEY` fits.** If it names an existing type, the type must be for orders, and any of the gateway's fields it already has must be text fields. Otherwise the post-deploy script fails and the deployment does not finish.
