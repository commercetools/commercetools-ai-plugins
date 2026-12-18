---
name: external-module-types
description: "The InStore external module types: Cart, Catalog, Custom, Customer, LookupCustomer, SearchTransaction and SuspendedCarts, with what each provides, where it is mounted, the props it receives, the context it uses and its type-specific traps."
metadata:
  contentType: REFERENCE
---

# InStore external module types

An external module record has one `type`, which selects what the module provides in the POS ([Replace InStore POS UI modules](https://docs.commercetools.com/instore/customization/pos-ui-modules.md)). In every case the host mounts the context providers, and the module renders inside the POS layout with the operator signed in. Contexts are detailed in [external-module-contexts](./external-module-contexts.md).

| `type` | What the external module provides | Detail |
| :--- | :--- | :--- |
| `Cart` | The Cart page, in place of the built-in one | [Cart](#cart), [docs guide](https://docs.commercetools.com/instore/customization/pos-cart-module.md) |
| `Catalog` | Catalog browsing and search, in place of the built-in one | [Catalog](#catalog), [docs guide](https://docs.commercetools.com/instore/customization/pos-catalog-module.md) |
| `Custom` | A page of its own at the route it chooses (`mainPath`); replaces nothing | [Custom](#custom-a-new-page) |
| `Customer` | The Customer lookup page, in place of the built-in one | [Customer](#customer), [docs guide](https://docs.commercetools.com/instore/customization/pos-customer-module.md) |
| `LookupCustomer` | The Customer control in the POS header, in place of the built-in one | [LookupCustomer](#lookupcustomer-the-header-control), [docs guide](https://docs.commercetools.com/instore/customization/pos-customer-module.md#provide-the-header-customer-control) |
| `SearchTransaction` | The Search Transactions page, in place of the built-in one | [SearchTransaction](#searchtransaction), [docs guide](https://docs.commercetools.com/instore/customization/pos-search-transaction-module.md) |
| `SuspendedCarts` | The Suspended Carts page, in place of the built-in one | [SuspendedCarts](#suspendedcarts), [docs guide](https://docs.commercetools.com/instore/customization/pos-suspended-carts-module.md) |

## Cart

- Replaces the cart route page. No props.
- Uses the Cart context (`cart`, `isCheckoutAvailable`, `updateLineItemQty`, `updateCart`, permission and parameter checks), plus Localization for `t` and Configuration for `navigate('/checkout')`.
- Barcode scans land on the cart route; their queue belongs to the host's `CartModuleProvider`. Don't mount a second one.
- A screen that composes catalog, cart and customer on one page (a kiosk, a till) is still registered as type `Cart`: it replaces the Cart page.

## Catalog

- Replaces the catalog browse-and-search page. No props beyond the current URL query parameters. The header search bar stays the host's.
- Gate add-to-cart on `checkUserPermission('sellitem')` and `checkCatalogParameter('Allow_Sell_Item')`.
- Read product lists from `productsByCategory[categoryId]` after `getCategoryProducts`, and search results from `searchResults`. Product Search must be active on the Project.

## Custom: a new page

- Served at `/<mainPath>/*`. `mainPath` is 1 to 64 letters and digits only (`pickpack`, not `pick-pack`), unique among the tenant's Custom modules, and must not equal a POS route in any letter case: `auth`, `bankdeposit`, `callback`, `cart`, `cashaudit`, `cashcount`, `checkout`, `customer`, `deviceregistration`, `home`, `login`, `payin`, `payment`, `payout`, `refund`, `reprintpayment`, `reprintrefund`, `safedeposit`, `suspended`, `transferin`, `transferout`.
- **No props.** Cart, Catalog, Customer, Configuration and Localization are mounted on every route. If the Order context comes back inert on the page, mount `OrderModuleProvider` around the page; never `CartModuleProvider`.
- Define routes relative to the root (`<Route index>`, `<Route path=":id">`); the POS owns the prefix.
- The menu label, icon and place come from a navigation item, not from module code: see [Put a Custom page in the POS menu](#put-a-custom-page-in-the-pos-menu).
- Typical sources: orders through the Order context (raw `where` for custom-field filters), stock and prices through Catalog, actions on the active sale through Cart. Anything else needs the user's own backend.
- Several Custom pages can come from one remote, one `exposes` key each.

### Put a Custom page in the POS menu

A registered Custom module has no menu entry until a navigation item points at it. Items are stored on the tenant (a location or workstation can store its own in the InStore Center). Set the tenant's item with the script, signed in as in [setup, Step 1](./setup.md#step-1-sign-in-to-the-tenant):

```bash
node <skill-dir>/scripts/instore-external-modules.mjs list --project-key <project-key>
node <skill-dir>/scripts/instore-external-modules.mjs nav-set --project-key <project-key> --module-id <record id or key> --position 4 --display-hint Inventory --names '{"en-US":"Pick & Pack","de-DE":"Kommissionieren"}'
```

- **Add, or replace on approval.** A Custom item is matched by `module` plus `externalModuleId`. The InStore API has no read of the tenant's stored menu items, so `nav-set` sends `addNavigationConfiguration`. When the API refuses it, the script stops and shows the API's error. Only when that error says the item exists: `updateNavigationConfiguration` replaces the whole item, and its stored permissions and parameters are unknown. Tell the user that an update replaces them, ask which permissions it should have, and after their yes run it again with `--permissions <list> --replace --confirmed`, which sends the update instead of the add. Any other error, such as a taken position, is fixed and the add sent again.
- **`--position`** is a whole number from 1, unique within one stored configuration, and sets the menu order. The script cannot see which positions are taken: ask the user, and expect the API to refuse a taken one. The stored items hold only what was written, not the built-in defaults. Position 1 is the page the POS opens after sign-in, so give a Custom page position 1 only when the user asks for that.
- **`--display-hint`** is a Material UI icon name (`Inventory`, `ShoppingCart`), and `--names` the localized label, at least one locale; without it the record's own name is used.
- **`--permissions`** defaults to `any`, which shows the item to every signed-in user.
- **Deleting the module.** Run `nav-remove` first: the API refuses to delete a module that a navigation item still references. Location and workstation assignments block the delete too; the error names them.
- **Approval.** Each change reaches the tenant's POS in every store. The run without `--confirmed` prints the request and the position it takes and sends nothing: show it to the user, get an explicit yes, then run it again with `--confirmed`.

When the user wants the request for their own code, such as a deploy pipeline, it is an update action on the tenant resource. The pipeline sends add; on a release after the first, the API refuses it because the item exists. Only on that error, not on any refusal, the pipeline sends `updateNavigationConfiguration` with the full payload, including the permissions and parameters it owns, since the update replaces the stored item. There is no `GET` on this URL, so the item's position cannot be checked first; the API refuses a taken one. Have the user confirm the position and the request before the pipeline sends it the first time. Before deleting the module, send `removeNavigationConfiguration` with `{ "module": "Custom", "externalModuleId": "<id>" }`.

```http
POST https://api.instore.{region}.commercetools.com/{projectKey}/instore-tenants/{tenantId}
```

```json
{ "actions": [{
  "action": "addNavigationConfiguration",
  "navigationConfiguration": {
    "module": "Custom", "externalModuleId": "<id of the external module record>",
    "name": { "en-US": "Pick & Pack", "de-DE": "Kommissionieren" },
    "displayHint": "Inventory", "position": 4, "permissions": ["any"], "parameters": []
  }
}] }
```

## Customer

- Replaces the full-page customer lookup. No props.
- `searchCustomer` for result pages, `searchByEmailAndAttach` to attach, `removeCustomer` to detach. Render from `customer`, not from the last lookup.

## LookupCustomer: the header control

- Replaces the customer control in the POS header, which renders **on every route**. Not a page: define no routes.
- One prop, `enableLookupButton`: `true` on the cart route, `false` elsewhere. It controls the lookup button only; show the attached-customer chip and detach regardless.
- The header is small: render the lookup dialog in a portal so the header doesn't clip it. MUI `Dialog` portals by default; a hand-built modal needs `createPortal(…, document.body)`.
- Point the `exposes` key at the component file itself and give it a default export, so the host's `React.lazy` resolves it.
- Often shipped from the same remote as a `Customer` page, with one `exposes` key and one record per surface.

## SearchTransaction

- Replaces the Search Transactions page (order history). No props.
- Use the criteria form of `searchOrders` for the operator's inputs; the raw form (`where`, `withTotal`) for anything else.
- Results live in a slice shared with the built-in page: call `clearSearch()` on leave, and catch `OrdersNotFoundError` by `error.name` for empty searches.

## SuspendedCarts

- Replaces the Suspended Carts list at `/suspended`. No props; no `mainPath`. The suspend dialog in the POS header is not part of this type.
- Uses the Cart context's suspend members; present only in newer state modules, so check the types.
- `getSuspendedCarts()` without a filter lists the till's configured location; show each cart's `suspension.workstationKey` so the operator can tell tills apart. No public member gives the current workstation's own key, so "only this till" needs it from the user or configuration, never from `@internal` state.
- Gate suspend on `suspendcart` and `Allow_Suspend_Cart`. Resume follows the `ResumeCart` store-role permission and `Allow_Resume_Cart` parameter; confirm the permission string in the types. Ask for a reference only when `Capture_Suspend_Cart_Identifier` is `true`.
- After `unsuspendCart`, `navigate('/cart')` to resume selling. It rejects when the till's slot for that cart's `orderType` is occupied; tell the operator to finish or suspend the open sale first.
- Suspend and Retrieve is a controlled feature: the parameters only take effect once commercetools has enabled it for the organization ([Suspend Cart and Resume Cart](https://docs.commercetools.com/instore/customization/parameter-based-features.md#implement-suspend-cart-and-resume-cart)).
