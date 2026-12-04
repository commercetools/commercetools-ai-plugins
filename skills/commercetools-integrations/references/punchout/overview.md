---
name: punchout-integration-overview
description: "Adapt a merchant's B2B site to sell through PunchOut with the commercetools PunchOut connector and a punchout gateway such as TradeCentric: interview the merchant, configure the connector, prepare catalog and customer data, then build the three flows (open the punchout session, transfer the cart, turn the purchase order into an order). The punchout sub-area of commercetools-integrations."
when_to_use:
  - "Making a commercetools B2B site work as a PunchOut catalog for SAP Ariba, Coupa, Oracle, Jaggaer or other e-procurement systems through a punchout gateway, for example TradeCentric"
  - "Signing a requisitioner in from a punchout session, showing the site in punchout mode inside an iframe, and adding a Transfer cart button"
  - "Implementing the optional hooks when the merchant wants to override the PunchOut connector's default behavior, such as which customer to sign in or whether to accept a purchase order"
  - "Preparing the product catalog so it provides all the data an e-procurement system requires, such as the unit of measure or the UNSPSC classification"
metadata:
  contentType: REFERENCE
  area:
    - connect
    - punchout
    - b2b
    - integration
---

# PunchOut — integrate a merchant site with the PunchOut connector

PunchOut lets a buyer's employee, the **requisitioner**, shop on the merchant's B2B site from inside their company's e-procurement system (SAP Ariba, Coupa, Oracle, Jaggaer…). Instead of checking out, they transfer the cart back, where it becomes a requisition that their company approves. Some time later the approved **purchase order** comes back and becomes a commercetools order.

The e-procurement systems speak cXML or OCI. A **punchout gateway** translates between all of them and one API, so the merchant integrates once for all its buyers. The **PunchOut connector**, a Connect service, sits between the gateway and commercetools. The connector does the work every merchant needs: finding the customer, opening the commercetools session, building the return cart from the commercetools cart, and validating the purchase order against it. The merchant's site does what only it can do: sign the requisitioner in, show itself in punchout mode, and decide when a hook asks.

This sub-area is about **adapting the merchant's site** to a deployed connector, whatever its stack. Building or deploying the connector itself is [commercetools-connect](../../../commercetools-connect/SKILL.md). Turning an unstructured purchase order (a PDF, an email) into a cart is [commercetools-intake](../../../commercetools-intake/SKILL.md), not this: here the purchase order is structured and the connector processes it.

## The three flows

```text
1. Open the session   e-procurement → gateway → connector: finds the customer (customer hook if none)
                      browser → MERCHANT_START_URL?session=<id> → site: GET /punchout-sessions/{id}, signs the requisitioner in
2. Transfer the cart  requisitioner presses Transfer cart → site: POST /punchout-sessions/{id}/carts { id }
                      connector → gateway: return cart; site redirects the browser to redirectUrl
3. Purchase order     (only if enabled for the buyer) gateway → connector: compares the PO with the transferred cart
                      connector creates the order, or the order hook does
```

Who authenticates to whom, which the site needs from the start:

| Connection | Credential |
|---|---|
| Site → connector (`GET /punchout-sessions/{id}`, `POST /punchout-sessions/{id}/carts`) | `x-api-key: <MERCHANT_INBOUND_API_KEY>`, from the server only |
| Connector → site (customer hook, order hook) | An `x-punchout-signature` header: an HMAC-SHA256 of the request body and a timestamp, made with `MERCHANT_OUTBOUND_HMAC_KEY`. The site checks it over the exact bytes it received, and refuses old timestamps. Format and check: [punchout-session.md](./punchout-session.md#the-customer-hook) |

Both keys are secrets of the site's server. Neither ever reaches the browser.

## Gateways

Everything in this sub-area applies to any connector built from the PunchOut connector template, whatever the gateway. What is specific to a gateway, such as its own configuration keys, is in that connector's README.

| Gateway | Connector |
|---|---|
| TradeCentric | [PunchOut connector for TradeCentric](https://github.com/commercetools/connect-punchout-integration-tradecentric#readme) |

Another gateway means a fork of the connector with another adapter ([connector-selection.md](./connector-selection.md)). The flows, the hooks and the data do not change.

## Workflow

Follow the steps in order. Each step names the references it uses; read a file when you reach its step, not before.

<!-- ct:docs-search:begin -->
### Step 0 — Gather context (run first)

Gather the latest verified documentation as your primary grounding for this sub-area. You must run this before designing anything here; the commercetools Knowledge MCP covers everything the script does not:

```bash
node "<this skill's directory>/scripts/docs-search.mjs" \
  --query "<terms from the user's request, e.g. 'business unit associate customer session store cart freeze'>" \
  --app-name "<host app: claude-code, claude-chat, cursor, codex, copilot — or the host's own name>" \
  --model "<current-model>" \
  --commercetools-project-key "<if known>" \
  --commercetools-region "<if known>" \
  --limit 10
```

Pass the commercetools project key and region (as in `api.{region}.commercetools.com`) only if already in your context; otherwise omit both. Never search files or ask the user for them.
<!-- ct:docs-search:end -->

(Run it from the `commercetools-integrations` skill root.) The connector's own contract is its README and its OpenAPI description, `docs/openapi.yaml` in the connector's repository. When a field name or a status code matters, read it there rather than from this skill.

### Step 1 — Confirm PunchOut is needed and the connector fits

Before reading any code, ask one question: **will the site be offered in any e-procurement system through PunchOut?** If not, stop here and say so. If yes, ask which gateway it will use, and check that the public PunchOut connector covers it. → [connector-selection.md](./connector-selection.md)

### Step 2 — Explore the site and agree on the phases

Read the site's code first: how a customer signs in, where the session lives, how carts are created and scoped to a business unit and store, and how checkout is reached. Then ask only what the code cannot tell you.

The integration splits into three phases, and each one can be tested on its own in the gateway's sandbox before the next starts: **sign the requisitioner in**, **shop and transfer the cart**, and **turn the purchase order into an order**. Ask the merchant whether they want to go phase by phase or build everything at once, and recommend phases. Going by phases, ask questions 1 and 8 now and the rest when their phase starts; building everything at once, ask them all now.

The interview. Each answer feeds a decision in its phase:

1. **Is the connector deployed?** Its URL, and whether it points at the gateway's sandbox or production. → [config-from-requirements.md](./config-from-requirements.md)
2. **What should happen when the connector finds no customer for the requisitioner?** *(phase 1)* The connector only finds customers that exist, and without the customer hook it refuses the rest. The hook is where the merchant's site decides: create a customer on the fly, sign them in as a default customer (for example one per company), or still refuse them on its own rules. Creating or assigning a customer needs a business unit and an associate role to put them in. → [punchout-session.md](./punchout-session.md#the-customer-hook)
3. **How does the site sign the customer in, and should it let in every customer the session brings?** *(phase 1)* Whether the connector found the customer or the hook provided it, the session gives a customer id, not credentials, so the server signs the customer in without a password. Before that, the site can still refuse: not every customer may be allowed to use punchout, for example only some business units or roles. Ask whether everyone is let in, or whether the site should validate something or restrict some users, and how it would know (a flag, a role, a list). → [punchout-session.md](./punchout-session.md#the-start-url)
4. **What in the site can break when it opens inside an iframe of the e-procurement system?** *(phase 1)* Assume it is framed: that makes the site a third-party context, and it has to work there. Read the code to see how the session is kept and whether anything forbids framing or assumes a first-party context, and ask only what the code does not show. → [punchout-session.md](./punchout-session.md#cookies-and-the-iframe)
5. **What should the site hide or restrict in punchout mode, and which products should punchout buyers see?** *(phase 2)* Propose the candidates in [punchout-session.md](./punchout-session.md#punchout-mode) one by one (home page, account, switchers, quotes, wishlists) and let the merchant keep the ones that make sense for it, because some will not apply. The checkout always goes. For the catalog, ask whether punchout buyers see all products or only some. → [catalog-data.md](./catalog-data.md#which-products-to-offer-in-punchout)
6. **Does the merchant have a unit of measure, a classification (UNSPSC, eCl@ss) and manufacturer data for its products, and where does each live?** *(phase 2)* In commercetools attributes, under which names, or in another system. It decides whether the transfer has to send them. → [catalog-data.md](./catalog-data.md#product-data-the-e-procurement-system-expects)
7. **Is purchase order delivery enabled with the buyers' e-procurement systems?** *(phase 3)* If it is, **who decides on the purchase order?** The connector with its rules, or the merchant's own (stock, credit limits, its own order numbers)? Which differences between the purchase order and the cart are acceptable? → [convert-to-order.md](./convert-to-order.md)
8. **Anything else that is not standard?** Always ask it, as an open question.

Write the answers as a short requirements block, mark the defaults you assumed, and confirm it with the user before building. Going by phases, add to the block as each phase starts.

### Step 3 — Phase 1: sign the requisitioner in

Questions 2 to 4. Set the connector's start and error URLs, the customer hook URL if there is a hook, the session URL and the two merchant keys ([config-from-requirements.md](./config-from-requirements.md)). Build the start URL, the cookies for the iframe, the error page and, if needed, the customer hook ([punchout-session.md](./punchout-session.md)). Test it ([verification.md](./verification.md)), and have the user launch from the gateway's test tool before going on.

### Step 4 — Phase 2: shop and transfer the cart

Questions 5 and 6. Decide where each piece of product data comes from ([catalog-data.md](./catalog-data.md)), then build punchout mode and the transfer ([punchout-session.md](./punchout-session.md#punchout-mode)). Test it, and have the user transfer a cart and check the requisition.

### Step 5 — Phase 3: turn the purchase order into an order

Question 7. This phase only applies when purchase order delivery is enabled with the buyer's e-procurement system, and it is strongly recommended: without it, the connector creates no order from the approved requisition. Set the purchase order rules or the order hook URL, check the order custom type ([config-from-requirements.md](./config-from-requirements.md)), and build the order hook if the merchant wants one ([convert-to-order.md](./convert-to-order.md)). Test it, and have the user send purchase orders from the gateway's test connection.

Show reference code in the site's own language and framework. The TypeScript in these files is an example to translate, not to paste.

## Checklist

- [ ] Confirmed the site will be offered in an e-procurement system through PunchOut, and the connector fit checked, before anything else
- [ ] Site explored before asking; phases agreed with the merchant; requirements block written and confirmed with the user
- [ ] Connector URL, environment and the two merchant keys known; keys stored as server secrets
- [ ] `MERCHANT_START_URL` and `MERCHANT_ERROR_URL` point at pages of the site; hook URLs set only for the hooks the merchant implements
- [ ] Decided where each piece of product data comes from, starting with the unit of measure; the transfer sends what the connector cannot read
- [ ] Customers can be found by id or key, or by email, or the customer hook covers the rest
- [ ] Start URL signs the requisitioner in with cookies that survive an iframe, after the merchant's own rules on who may sign in; the error page renders without a session and inside an iframe
- [ ] Punchout mode hides and blocks checkout on the server, shows Transfer cart, and offers only the products agreed for punchout
- [ ] Transfer sends only the cart id (plus overrides) and redirects the whole window
- [ ] Purchase orders: enabled or not for each buyer; if enabled, rules chosen, and the order hook, if used, verifies the signature, is idempotent, and answers the order it created
- [ ] Each phase tested before the next: the agent's own tests pass, and the user ran that phase in the gateway's sandbox
