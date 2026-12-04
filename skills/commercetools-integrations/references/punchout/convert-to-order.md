---
name: punchout-convert-to-order
description: "Flow 3 of a punchout integration: how the PunchOut connector turns an approved purchase order into a commercetools order, the differences it detects against the transferred cart, the configuration that accepts or refuses them, and the optional order hook through which the merchant decides and creates the order itself."
metadata:
  contentType: REFERENCE
  area:
    - connect
    - punchout
    - integration
---

# Flow 3 — turn the purchase order into an order

Covers phase 3 in [overview.md](./overview.md). The issue codes, their defaults and the order hook's request and response are in the connector's OpenAPI description and `connect.yaml`; this file covers the decisions and what the hook has to do.

This flow only runs when purchase order delivery is enabled with the buyer's e-procurement system (question 7 of the interview). Without it, the flow ends at the transfer and the connector creates no order. It is strongly recommended: it turns an approved requisition into an order with no one re-entering it, and the connector does most of the work by default, so the merchant only decides what to accept and, if it wants, writes the order hook.

Hours or days after the transfer, the buyer's company approves the requisition and its e-procurement system sends a purchase order through the gateway to the connector. Nobody is on the site. The purchase order does not always match the transferred cart, because the buyer's company can change quantities or remove lines before approving. **What the buyer approved wins over the original cart**: the connector builds a new cart from the purchase order and creates the order from it.

## What the connector does

1. **Answers the order it already created** for the same purchase order number, and stops. The gateway can send the same purchase order more than once.
2. **Finds the original cart** through references it put in the return cart. Without it, the purchase order is refused, so do not delete transferred carts while a purchase order can still come.
3. **Builds a new cart** from the purchase order: its lines and addresses, with the customer, business unit, store and shipping method of the original cart, the purchase order number, and the custom fields with the gateway's references. A changed price takes the purchase order's price; a line the buyer added takes the catalog price.
4. **Lists the differences** ("issues") between the purchase order and the original cart: changed prices or quantities, removed or added lines, a missing shipping address or method.
5. **Creates the order**, or lets the order hook do it.

If anything fails before the order exists, the connector deletes the new cart, so the purchase order can be sent again.

## Which differences are accepted

**Without an order hook**, the connector accepts the issues listed in `PURCHASE_ORDER_ACCEPTED_ISSUES` and refuses the purchase order for any other. Its default accepts changed prices and quantities, removed lines and a missing shipping method, and refuses added lines and a missing address; check the current list in `connect.yaml`. **With an order hook**, the hook receives every issue and decides.

**Old offers.** A changed price is accepted only while the original cart is recent: `PURCHASE_ORDER_MAX_CART_AGE_DAYS`, or the cart's custom field `purchaseOrderMaxAgeDays` for that cart. After that, a purchase order with a changed price is refused, with or without a hook. Set the per-cart field when a cart carries a quote with its own validity.

## The gateway's references on the order

Some gateways, such as TradeCentric, require their reference to the purchase order on every later document about the order: invoices, shipping notices, acknowledgments. The connector keeps that reference, and the gateway's session id, in text custom fields of the cart it builds from the purchase order, so the order inherits them whether the connector or the order hook creates it. Any system that later sends those documents to the gateway reads them from the order.

The fields live in the custom type that `ORDER_CUSTOM_TYPE_KEY` names. The connector's post-deploy script creates it, or adds the fields to it when it exists. If the merchant's orders already have a custom type, point the key at it, because an order holds only one. The field names are in the connector's README.

## Choosing: connector rules or order hook

Ask the user (question 7 of the interview). The connector's rules are enough when the merchant accepts what the buyer approved within a known set of differences. Implement the order hook when the merchant has rules the connector cannot know:

- Stock or availability checks before accepting.
- Credit limits or payment terms per business unit.
- The merchant's own order numbers. Without a hook, the connector creates the order without one.
- Rules per issue that a list cannot express, such as accepting a price change within a tolerance, or refusing quantity changes on made-to-order items.
- Adjusting the cart before ordering, such as adding a handling fee.

## Implementing the order hook

The connector calls `MERCHANT_ORDER_HOOK_URL`, signed like every hook, with the original cart, the new cart built from the purchase order, the issues it found, and the purchase order itself.

1. **Verify the signature** over the raw body, as for the customer hook ([punchout-session.md](./punchout-session.md#the-customer-hook)).
2. **Be idempotent.** The connector can call the hook again for the same purchase order. Look the order up by its purchase order number first, and answer it if it exists instead of creating another.
3. **Decide** on the merchant's rules, using the issues and the purchase order.
4. **Adjust the new cart if needed**, with the site's own API client.
5. **Create the order from the new cart** as it is. The cart already carries the purchase order number and the custom fields with the gateway's references, which the order inherits and later documents about the order refer to. Keep the purchase order number on the order: it is how the connector recognises the purchase order when the gateway sends it again. If the merchant uses its own order numbers, generate one and retry on a collision.
6. **Answer** with the order's id and number, or refuse with a business error such as `400` or `422`. The connector logs the refusal and answers the gateway with its own message. Do not use `401`, `403`, `404` or `405` to refuse: like a timeout or a `5xx`, the connector reads them as a broken hook, not as a decision.
