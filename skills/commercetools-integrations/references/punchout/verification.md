---
name: punchout-verification
description: "Verify a punchout integration: what the agent tests on its own (unit tests, signed calls to the site's hooks, the start URL and its headers), the round trip a person runs in the punchout gateway's sandbox, and the symptoms to diagnose what they report."
metadata:
  contentType: REFERENCE
  area:
    - connect
    - punchout
    - integration
---

# Verify the punchout integration

Used at the end of each phase in [overview.md](./overview.md): run the tests of that phase before starting the next. The full flow involves the e-procurement system, the gateway, the connector, the site and a browser inside an iframe, so the agent cannot run it alone. Test in two layers: what the agent can prove by itself, then what a person runs in the gateway's sandbox. Never test against a buyer's production e-procurement system.

## Layer 1 — what the agent tests on its own

**Unit tests.** Each pins a rule that is invisible at the call site. Mock the connector and commercetools at the HTTP boundary, and assert on what the site sent and decided:

- The hook signature check accepts a valid signature, and refuses a wrong key, a modified body and an old timestamp.
- The hooks refuse with a business error, never with an authentication or not-found status.
- The start URL refuses a customer the merchant's rules do not allow, without signing them in.
- The checkout endpoint refuses a punchout session.
- The transfer sends only the cart id and the overrides decided for the catalog, never prices or quantities.
- Every write of the session cookie in a punchout session keeps `SameSite=None; Secure; Partitioned`.
- The order hook answers the existing order when one with the purchase order number exists.

**Calls to the running site**, locally or in its test environment, without the gateway:

- **Hooks.** Sign a sample request with the hook signing key, as the connector would, and call each hook: a valid signature, a wrong one, and a case the merchant's rules refuse. The hooks do their real work even for a test call: an accepted customer hook call can create a customer, and an accepted order hook call creates an order. Run these calls only against a test project, and ask the user before running them.
- **Start URL.** Open it with an invented session id: the site shows its error page, without a stack trace.
- **Headers.** On the punchout pages, check that nothing forbids framing (`X-Frame-Options`, `frame-ancestors`).

## Layer 2 — what a person runs in the sandbox

This needs the gateway's sandbox, a test connection the gateway sets up for the merchant, and its test tool. At the end of each phase, give the user the steps of that phase, ask them to run them, and diagnose what they report with the table below.

**Phase 1, sign the requisitioner in:**

1. Launch from the gateway's test tool with a requisitioner who has a customer. The site opens inside the frame, signed in, in punchout mode, with the right business unit, store and prices.
2. Launch with a requisitioner who has no customer. The customer hook does what the merchant decided, or the requisitioner lands on the error page.
3. If the merchant restricts who may use punchout, launch with a customer it does not allow. The site shows its error page.

**Phase 2, shop and transfer the cart:**

4. Shop. The checkout is gone, the features the merchant chose to hide are gone, and only the products agreed for punchout are offered.
5. Transfer. The browser goes back to the e-procurement side. In the requisition, the unit of measure, the classification, the manufacturer data, the prices, shipping and tax are as expected.

**Phase 3, turn the purchase order into an order:**

6. Send a purchase order for the transferred cart: an order exists in commercetools with the purchase order number. Send it again: no second order. Send one with a changed quantity or an added line: the outcome follows the configured rules or the order hook.

## Diagnosing what the user reports

| What the user reports | What it actually is |
|---|---|
| Signed in on the start URL, signed out on the next page | The redirect worked but the cookie was not sent in the iframe. See [punchout-session.md](./punchout-session.md#cookies-and-the-iframe) |
| The start URL fails on the first real launch | A single-use guard spent by a server-side fetch before the browser |
| The error page for every requisitioner without a customer, with a customer hook configured | The hook answers an authentication or not-found status: wrong path or failed signature check |
| List prices, or carts fail to create | Business unit or store not resolved at punchout sign-in |
| The requisition shows the default unit everywhere | No `unitOfMeasure` on the variants and no override |
| The purchase order is refused for a changed price on a cart that worked last month | The cart is older than `PURCHASE_ORDER_MAX_CART_AGE_DAYS` allows |
| The purchase order is refused, no order hook configured | An issue outside `PURCHASE_ORDER_ACCEPTED_ISSUES`, by default an added line or a missing address |
