---
name: punchout-connector-selection
description: "Decide whether a merchant needs PunchOut at all, whether the public PunchOut connector for a gateway such as TradeCentric covers it, and when to fork the connector for another punchout gateway or build one from the PunchOut connector template."
metadata:
  contentType: REFERENCE
  area:
    - connect
    - punchout
    - integration
---

# Native, use, customise, or build?

Owns Step 1 of [overview.md](./overview.md). Work top to bottom and stop at the first rung that fits.

## Rung 0 — does the merchant need PunchOut?

PunchOut is how a site is offered inside a buyer's e-procurement system, where their employees purchase with their company's approvals, budgets and accounting. The merchant, as the supplier, has to make its site compatible with it. The question is simple: will the site be made available in any e-procurement system through PunchOut? If not, do not build it. If the goal is only an approval process, quotes or reorders on the merchant's own site, the native B2B features cover that without any connector:

| What the merchant says | Native answer | PunchOut? |
|---|---|---|
| "Buyers need managers to approve orders" | Business units, associate roles, approval rules and approval flows | No |
| "Buyers ask for a quote before ordering" | Quote requests and quotes | No |
| "Buyers reorder the same items" | Shopping lists, recurring orders | No |
| "Our customers' procurement teams require SAP Ariba / Coupa / Oracle / Jaggaer" | — | **Yes** |
| "Our customers send us purchase orders by email or PDF" | Not punchout: [commercetools-intake](../../../commercetools-intake/SKILL.md) | No |

Native B2B storefront patterns live in [commercetools-storefront](../../../commercetools-storefront/SKILL.md). State the answer to this rung explicitly before going on.

## Rung 1 — the public PunchOut connector

Today the public PunchOut connector is the one for the TradeCentric gateway, listed on the [Connect marketplace](https://marketplace.commercetools.com/connectors). Check it live, never from memory, and name the version you checked: search the marketplace, or query the registry with `GET {connect-host}/connectors/search?text=punchout`.

It covers the merchant when:

- The buyers' e-procurement systems can reach the merchant **through the gateway the connector supports**. The merchant needs an account with that gateway, which sets up a connection for each buyer.
- The flows are **create** sessions, one cart transfer per session, and purchase orders for that cart. Rung 3 lists what it does not handle.

What the connector does, so the site does not have to: finds the customer by the requisitioner's id (as id or key) or email, opens the commercetools session, builds the return cart from the commercetools cart (prices, discounts, shipping and tax included), freezes the cart, finds the original cart when the purchase order arrives, compares them, and creates the order.

Installing it is a Connect deployment with the configuration from [config-from-requirements.md](./config-from-requirements.md). The deployment lifecycle is [commercetools-connect](../../../commercetools-connect/SKILL.md).

## Rung 2 — the gap is configuration

Before calling something a gap, check whether configuration or a hook closes it:

| Apparent gap | Closed by |
|---|---|
| Unknown buyers must get a customer, or be refused on the merchant's rules | Customer hook |
| The merchant's own rules decide the order: stock, credit limits, order numbers | Order hook |
| Some purchase order differences must be accepted or refused | `PURCHASE_ORDER_ACCEPTED_ISSUES`, or the order hook |
| Price changes accepted for longer or shorter | `PURCHASE_ORDER_MAX_CART_AGE_DAYS`, or the cart's custom field `purchaseOrderMaxAgeDays` |
| Product data lives under other attribute names | Add the attributes the connector reads, or override them in the transfer request. See [catalog-data.md](./catalog-data.md) |
| The order must use the merchant's existing order type | `ORDER_CUSTOM_TYPE_KEY` |

## Rung 3 — fork

The connector is open source and split in two layers: `src/core`, generic and shared with the PunchOut connector template, and a gateway adapter (`src/tradecentric` in the public connector), which adapts the gateway's API to core. Fork it, add only the delta outside `core`, and deploy it as an organization connector, when:

- The merchant uses **another punchout gateway**. Replace the adapter with one for that gateway, and keep `core`.
- The merchant needs **edit or inspect sessions** (reopening a transferred cart), or **purchase order changes and cancellations** applied to an existing order. The connector does not handle them today.

The repository's README explains where custom code goes and how to upgrade `core` later.

## Rung 4 — build

Only when neither the connector nor its template fits, for example a direct cXML integration with one buyer with no gateway in between. This is a large project: cXML or OCI parsing, session handling, the return cart, purchase order matching. Prefer rung 3 with a gateway adapter. Building a Connect service is [commercetools-connect](../../../commercetools-connect/SKILL.md).

## Present the choice

Give the rung you recommend and why, let the user choose, and record the decision with the connector version in the requirements block.
