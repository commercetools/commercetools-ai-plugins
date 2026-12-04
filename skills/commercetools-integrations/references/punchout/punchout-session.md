---
name: punchout-session
description: "Flows 1 and 2 of a punchout integration, the requisitioner's visit to the merchant site: the start URL that reads the PunchOut connector session and signs the requisitioner in, cookies that survive an e-procurement iframe, the error page, the optional customer hook, punchout mode, and transferring the cart back to the e-procurement system."
metadata:
  contentType: REFERENCE
  area:
    - connect
    - punchout
    - integration
---

# Flows 1 and 2 — the punchout session

Covers phases 1 and 2 in [overview.md](./overview.md). Both happen in one visit of the requisitioner's browser: they arrive from the e-procurement system, shop in punchout mode, transfer the cart and go back. Request and response shapes, status codes and the signature format are in the connector's OpenAPI description; this file covers what the site has to do and why.

The requisitioner opens the merchant's catalog in their e-procurement system. The gateway asks the connector for a session. The connector finds the commercetools customer (asking the customer hook when there is none), opens a commercetools session, and returns `MERCHANT_START_URL` with the session id. The e-procurement system opens that URL in the requisitioner's browser, usually inside an iframe. From there on it is the site's job.

## The start URL

One server route, the value of `MERCHANT_START_URL`. It must work for a browser that has never seen the site:

1. **Read the session id** from the URL and treat it as untrusted input.
2. **Read the session from the connector**, from the server, with the merchant API key (`GET /punchout-sessions/{id}`). A session that does not exist or is no longer valid ends on the site's error page, never on a stack trace.
3. **Start from a new cart.** Every punchout session shops into a new cart, not the customer's web cart: the connector freezes the cart after the transfer, so a reused web cart would stay frozen for normal shopping and could hold lines from another visit. Reopening a cart transferred earlier, which some e-procurement systems ask for as edit or inspect, is not supported.
4. **Apply the merchant's own rules on who may sign in**, if it has any. The session brings a customer, found by the connector or given by the customer hook, but not every customer may be allowed to use punchout, for example only some business units or roles. The site knows how it marks that (a flag, a role, a list). If the customer is not allowed, show the site's error page and do not sign in. The customer hook does not cover this, because it only runs when the connector finds no customer.
5. **Sign the customer in** by the customer id in the session, the way the site signs in any customer, but without a password: the connector already established who the requisitioner is. Resolve the business unit and store as a normal login does, so the requisitioner gets their assortment and prices; the connector later copies the cart's business unit and store to the order. If carts belong to business units, the customer needs a role there that can create and update carts. The session also carries what the e-procurement system calls the buyer's company, a useful hint for the business unit.
6. **Mark the session as punchout**, keeping the punchout session id on the server side of the session. The browser only needs to know that it is in punchout mode, which changes what the site shows ([Punchout mode](#punchout-mode)).
7. **Redirect** to the page where punchout shopping starts: a category or search page when the home page is hidden in punchout mode.

**Do not make the start URL work only once.** Invalidating it after the first visit looks safer, but the first visit is not always the requisitioner's: a link preview or a test tool can open the URL from a server before the browser does. The requisitioner then arrives at a URL already used and is refused. Letting the URL work while the session is valid is safe enough, because the session expires on its own and can transfer only one cart.

## Cookies and the iframe

Inside an iframe the site is a third-party context. A session cookie with the usual `SameSite=Lax` is not sent, so the redirect after sign-in lands signed out, which is the most common first failure.

- Write the session cookie of a punchout session with `SameSite=None; Secure; Partitioned; HttpOnly`. `Partitioned` keeps the cookie to the e-procurement system's site, which is what browsers that phase out third-party cookies still allow.
- Keep those attributes on **every** later rewrite of the cookie, for example when the cart id changes. One rewrite with the default attributes silently drops the session.
- When starting a punchout session, also delete any unpartitioned cookie of the same name. A partitioned and an unpartitioned cookie can coexist, and the stale one can shadow the new session.
- Keep normal logins on `SameSite=Lax`. Relax the attributes only for punchout sessions.
- Do not forbid framing. Remove any `X-Frame-Options: DENY` or `SAMEORIGIN` and any `frame-ancestors 'self'` on the punchout pages, or allow the buyers' e-procurement origins in `frame-ancestors`.
- Browsers that block third-party cookies entirely still drop the session. Show a clear message when a punchout page loads without a session, so the requisitioner and the buyer's administrators know why.

Beyond the cookie, the site must simply work inside an iframe. Read the merchant's code and configuration to find anything else that assumes a first-party context, such as how the session or cart is stored, how requests are protected, or security headers set outside the code, and decide with the merchant how to handle it.

## The error page

The connector sends the requisitioner to `MERCHANT_ERROR_URL` when it cannot open the session. Ask the merchant what that page should show.

## The customer hook

The connector looks for a customer whose id or key is the requisitioner's id sent by the e-procurement system, then for one with their email. 

The connector calls the hook only when no customer matches and `MERCHANT_CUSTOMER_HOOK_URL` is set. Implement it when the site decides what happens to requisitioners with no customer (question 2 of the interview).

The request carries only what the e-procurement system chose to send about the requisitioner: an id, an email, a name, their company. Any of it can be missing.

1. **Verify the signature first**, over the raw body, before parsing it, and refuse old timestamps. The connector's repository has the reference implementation (`verifySignature`); translate it to the site's language. Answer an invalid signature with `401`. Many frameworks parse JSON before the handler runs: read the raw body, or the signature never matches.
2. **Decide**, on the merchant's rules. Typical policies:
   - Create a customer when there is an email and the company maps to a known business unit. Create it without a password (`authenticationMode: ExternalAuth`), then add it as an associate of that business unit with a role that can create carts.
   - Sign them in as a default customer, for example one per company.
   - Refuse anyone else.
3. **Answer** with the id of the customer to sign in, which must exist, or refuse with a business error such as `400` or `422`. The connector sends a refused requisitioner to the error page. Do not use `401`, `403`, `404` or `405` to refuse: the connector reads them as a broken hook, not as a decision.

When the hook creates a customer, give it the requisitioner's id as `key` if one arrived and it is a valid key, so the connector finds it directly next time and does not call the hook again.

## Punchout mode

In punchout mode the site is a catalog inside someone else's purchasing process. Anything that completes a purchase on the site, or takes the requisitioner out of the flow, works against that.

**Required:**

- **No checkout.** Replace the checkout entry points with Transfer cart, and **refuse checkout on the server** for a punchout session, not only in the UI. Hiding the button leaves the checkout API open, and an order placed there bypasses the buyer's approval and is never invoiced through their system.
- **A Transfer cart button** on the cart, and ideally in the mini cart, disabled while the cart is empty. Suggest "Transfer cart" as the label, but ask the merchant how they want to call it, and add it to the site's translations like any other label.

**Usually hidden, the merchant's choice** (question 5 of the interview):

| Feature | Why hide it |
|---|---|
| Home page, marketing banners | The requisitioner came to buy; land them on a category or search page |
| Account, order history, logout | The identity comes from the e-procurement system; logging out or switching accounts breaks the session |
| Business unit and store switchers | The connector copies the cart's business unit and store to the order; switching mid-session mixes contexts |
| Quotes, wishlists, purchase lists, recurring orders | They create commitments outside the requisition |

Which products punchout buyers see is decided with the catalog: see [catalog-data.md](./catalog-data.md#which-products-to-offer-in-punchout).

## Transfer the cart

The requisitioner shops as usual, then presses **Transfer cart** instead of checking out. The site sends the cart id to the connector, which builds the return cart, hands it to the gateway and answers with a URL to redirect the browser to. The site sends the browser there, back into the e-procurement system, where the cart becomes a requisition.

### Before the transfer

- **Set the shipping address and method** if the cart has none, for example the business unit's default address and the first matching shipping method. The connector reuses them for the order it builds from the purchase order: without an address commercetools cannot tax that order's cart, and without a method the order has no shipping.
- **Refuse an empty cart** with a clear message, without calling the connector.

### The transfer call

From the server, never from the browser, because it carries the merchant API key (`POST /punchout-sessions/{id}/carts`).

Send the cart id, and nothing else unless the merchant chose to override product data. The connector checks that the cart belongs to the session's customer and reads everything else from it: lines, quantities, prices, discounts, shipping and tax. The site never sends money; the connector owns it.

**Overrides** are optional and per line. For a line of the cart, the site can replace the product data the connector would otherwise read from the catalog, such as the unit of measure or the classification. Whether the site sends them, and where it reads them from, follows from where the merchant's data lives ([catalog-data.md](./catalog-data.md#product-data-the-e-procurement-system-expects)). It can also send the line's lead time, which depends on the address and the stock, so it belongs to the line, not the product; otherwise the connector reads it from the line's custom field `leadTimeDays`. An override for an id that is not a line of the cart has no effect.

**When it fails**, the cart and the session stay as they were, so the requisitioner can try again. Show a short message and do not retry automatically. A session transfers one cart, once: a second transfer is refused.

### Back to the e-procurement system

Answer the browser with the redirect URL only, never the connector's body or error text, and navigate the **whole window** to it from the page (`window.location.assign`), not a navigation inside a nested frame. Accept only an `https` URL. Clear the site's punchout session at that point, deleting both the partitioned and any unpartitioned cookie.

```ts
// Example only: the button calls the site's own route, which calls the connector.
async function transferCart(): Promise<void> {
  const response = await fetch('/punchout/transfer', { method: 'POST' });

  if (!response.ok) {
    return showTransferError(response);
  }

  const { redirectUrl } = await response.json();

  window.location.assign(redirectUrl);
}
```
