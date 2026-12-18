---
name: external-module-contexts
description: "The instoreState contexts an InStore external module reads data from and writes it back through (Configuration, Localization, Cart with suspended carts, Catalog, Customer, Order, Print): import paths, who mounts them, members and release tags, and the traps that fail without an error."
metadata:
  contentType: REFERENCE
---

# instoreState contexts: reading and writing POS state

Every piece of POS state a module may touch is behind one of these React contexts, published by the `instoreState` remote. Member details are in each replacement guide under [Customize the InStore POS UI](https://docs.commercetools.com/instore/customization/pos-overview.md) and in the TSDoc of the downloaded types; **the user's own regenerated `@mf-types/instoreState` wins** where it differs from this file. A "—" tag means not stated here: read the member's TSDoc before relying on it.

## Contents

- [Reading and writing state](#reading-and-writing-state)
- [Who mounts what](#who-mounts-what)
- [Configuration and Localization](#configuration-and-localization)
- [Cart](#cart), [Suspended carts](#suspended-carts), [Catalog](#catalog), [Customer](#customer), [Order](#order), [Print](#print)
- [Off limits](#off-limits)

## Reading and writing state

All shared state lives in the host's Redux store; a context is a typed window onto part of it plus the operations that change it:

- **Read from the context value on every render.** The provider re-renders the module when the store changes, including changes the module did not cause (a cart resumed elsewhere, a customer adopted from a cart). Don't copy context data into `useState`; derive with `useMemo`.
- **Most operations publish rather than return.** `getCart`, `getCategories`, `getCategoryProducts`, `searchOrders`, `loadOrderByNumber`, `getSuspendedCarts`, `updateCart`, `updateLineItemQty` resolve `void` after writing to the store. Await them to sequence work, then read the context.
- **A few also return a value** the caller needs before the next render: `searchProducts` (the results), `searchCustomer` (a result page, not stored), `searchByEmailAndAttach` (an outcome union).
- **No loading or error state is kept for you.** Track busy flags in component state and catch rejections.
- **Module-owned data:** there is no store slot for it. Keep UI state in React state; anything that must persist needs the user's own backend.

## Who mounts what

The POS mounts the context providers around every route ([Read shared POS state](https://docs.commercetools.com/instore/customization/pos-module-development.md#read-shared-pos-state)), so a module imports only the hooks.

| Context | Import from | Hook |
| :--- | :--- | :--- |
| Configuration | `instoreState/configuration/context` | `useConfigurationContext` |
| Localization | `instoreState/locale` | `useLocalizationContext` |
| Cart, incl. suspended carts | `instoreState/context/CartModuleContext` | `useCartModuleContext` |
| Catalog | `instoreState/context/CatalogModuleContext` | `useCatalogModuleContext` |
| Customer | `instoreState/context/CustomerModuleContext` | `useCustomerModuleContext` |
| Order | `instoreState/context/OrderModuleContext` | `useOrderModuleContext` |
| Print | `instoreState/context/PrintModuleContext` | `usePrintModuleContext` |

## Configuration and Localization

Both hooks are tagged `@internal` in the generated types while the docs list them as readable by every module; follow the docs and tell the user about the conflict.

- `useConfigurationContext()` → `{ navigate, reloadInjectConfig }`. `navigate(path)` takes an absolute POS route (`'/cart'`, `'/checkout'`). Leave `reloadInjectConfig` alone.
- `useLocalizationContext()` → `{ locale, setLocale, localizations, t }`. `locale` is a full tag such as `en-GB`; localized commercetools maps are often keyed `en`, and the POS applies no fallback chain, so resolve exact, then language, then first entry. `t(key)` is a plain lookup with no interpolation that returns **the key itself** when missing, so an invented key renders as `Some.key.path`. Wrap `t` with an English fallback for keys the host does not ship.

## Cart

`useCartModuleContext()` — guide: [Replace the Cart module](https://docs.commercetools.com/instore/customization/pos-cart-module.md).

| Member | Tag | Notes |
| :--- | :--- | :--- |
| `cart` | `@public` | `null` until a cart is started |
| `locale`, `isCheckoutAvailable` | `@public` | `isCheckoutAvailable` is `false` while an add, a customer attach or a queued barcode is in flight; gate Checkout on it |
| `getCart(cartKey)` | `@public` | Loads a cart and makes it active; no-ops (does not reject) when the fetch fails, so check `cart` afterwards |
| `updateCart(cartKey, actions)` | `@public` | Any [cart update action](https://docs.commercetools.com/api/projects/carts.md#update-actions) |
| `updateLineItemQty(cartKey, itemId, qty)` | `@public` | `qty <= 0` removes the line; always writes the `takeWith` fulfillment |
| `checkUserPermission(p)`, `checkCartParameter(p)` | `@public` | Enums `CartModuleUserPermission`, `CartModuleParameter`, or the equivalent strings |
| `returnCart`, `returnReasonList`, `hasHardwareScanRunner` | `@alpha` | Return flow and scanner state |
| `addLineItem(request)` | — | Prefer the Catalog context's `addProductToCart` |

- `updateCart` supplies the cart version itself, **silently no-ops when there is no cart** (gate controls on `cart`), and **rejects** on failure. `setCustomerEmail` sets an e-mail only and links no customer record; use the Customer context's `searchByEmailAndAttach` for that.
- Money is Dinero: format with `.toFormat()`, never read `centAmount`. Totals are precomputed on `cart.totals` (`totalPriceDinero` includes tax, `taxedPriceDinero` is the tax inside it, `cartLevelDiscounts`).
- Line item names match the active locale exactly and fall back to `''`.
- Not exposed: coupons, item discounts, save-to-wishlist, shipping capture. Implement them with `updateCart` if needed.

## Suspended carts

Members of the Cart context, documented `@public` in [Replace the Suspended Carts module](https://docs.commercetools.com/instore/customization/pos-suspended-carts-module.md); present only in newer state modules, so check the types.

- `getSuspendedCarts({ locationKey?, workstationKey? })` fills `suspendedCarts` (most recent first). Without a filter it lists the workstation's configured location; `workstationKey` narrows it and requires `locationKey`. No tenant-wide listing. Rejects on failure and keeps the old list; an empty list before the first call proves nothing.
- Each suspended cart carries `suspension`: `byUser`, `locationKey`, `workstationKey`, `reason` (a code), `reference`.
- `getSuspendReasonList()` returns `{ code, label }[]` from the `suspendreason` reference list; empty when not configured. Show `label`, store `code`.
- `suspendCart(cartKey, { reason, reference })`: the key decides what the till unloads (exchange key clears sale and return slots, sale or return key clears its own slot, an unmatched key unloads nothing). It prints a receipt when `Print_Receipt_for_Suspend_Cart` is `true`, `Suspend_Cart_Receipt_Template` is set and a printer is configured. A print failure **rejects after the cart is already suspended**: report "suspended, receipt did not print", never retry the suspend.
- `unsuspendCart(cartKey)` loads the cart into the slot of its `orderType`, and rejects without a request when that slot holds a cart. Offer to finish or suspend the open sale, then `navigate('/cart')` after success.
- Gating: suspend needs `checkUserPermission('suspendcart')` and `checkCartParameter('Allow_Suspend_Cart')`. Resume is governed by the `ResumeCart` store-role permission and the `Allow_Resume_Cart` parameter ([administration parameters](https://docs.commercetools.com/instore/customization/administration-parameters.md#store-front-parameters)); the context enum has no resume value, so confirm the permission string in the types before gating on it. `Capture_Suspend_Cart_Identifier` decides whether to ask the operator for the `reference`. A parameter counts only when its value is the string `true`.

## Catalog

`useCatalogModuleContext()`, all `@public` — guide: [Replace the Catalog module](https://docs.commercetools.com/instore/customization/pos-catalog-module.md).

- State: `categoryList` (flat), `productsByCategory`, `searchResults`, `returnReasonList`.
- `getCategories(options?)` and `getCategoryProducts(categoryId)` resolve `void`; read the state afterwards. One page of 100 products, truncated without an error, no subcategories.
- `productsByCategory` holds lists per category **and** single products per product id; check `Array.isArray` before treating a value as a list.
- `searchProducts({ query, sort, limit, offset })` runs a [Product Search](https://docs.commercetools.com/api/search-query-language.md) query, resolves with the results and stores them. Default 10; no total. Localized fields (`name`, `description`, `slug`) need a `language` on every expression or the call fails.
- `addProductToCart({ productId, variantId?, quantity?, target?, fulfillment?, comment? })` creates the sale cart if needed and **rejects** on failure, including for a product not loaded yet.
- Gate add-to-cart on `checkUserPermission('sellitem')` and `checkCatalogParameter('Allow_Sell_Item')`.
- Helpers: `buildCategoryTree`, `selectRootCategories`, `findCategoryNode`, `toCategoryView`, `toProductView`; memoise them. `toProductView` picks a price by the locale's country, so `locale: 'en'` can leave `price` undefined.
- The cache is never invalidated: prices and stock stay as first loaded until the POS reloads. An unconfigured workstation returns empty results, which proves nothing.

## Customer

`useCustomerModuleContext()`, all `@public` — guide: [Replace the Customer module](https://docs.commercetools.com/instore/customization/pos-customer-module.md).

- `customer`: the attached customer, normalised (flat names) with an `attachStrategy`, reconciled against the cart, so it changes without the module calling anything.
- `searchCustomer({ query, sort, limit, offset })` returns `{ limit, offset, count, total, results }` without storing it, and **rejects** on transport failure. Page until `offset + count >= total`.
- `searchByEmailAndAttach(email)` finds by exact e-mail, creates a cart if needed, attaches, and writes back. It **never rejects**: branch on `status`. `attached` is success; `not-found` means the search worked and no one matched, so retrying is pointless; `no-cart`, `search-failed` and `attach-failed` are failures worth a retry. To attach a row from `searchCustomer`, re-look it up by its e-mail: this is the only public attach path.
- `removeCustomer()` detaches; it also clears cached wishlists and transaction history even when the cart update fails.
- Requires Customer Search to be active with its index ready; there is no fallback.
- Custom fields: `customer.custom` is declared flat (`Record<string, unknown>`) but can arrive as `{ type, fields }`. Read the nested shape first, then the flat one, narrowing explicitly:

```ts
const asRecord = (v: unknown) =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export const readCustomField = (customer: { custom?: unknown } | null, key: string): unknown => {
  const custom = asRecord(customer?.custom);
  const fields = asRecord(custom?.fields);
  return fields && key in fields ? fields[key] : custom?.[key];
};
```

  An Enum or LocalizedEnum Custom Field stores only the key, for example `gold` ([CustomFieldValue](https://docs.commercetools.com/api/projects/custom-fields.md#customfieldvalue)); map keys to display labels from the Type definition or a module-side table. The type has an index signature, so a misspelled key compiles and reads `undefined`; render nothing rather than a placeholder.

## Order

`useOrderModuleContext()`, all `@public` — guide: [Replace the Search Transaction module](https://docs.commercetools.com/instore/customization/pos-search-transaction-module.md).

- State: `orderSearch` (commercetools' own page envelope) and `selectedOrder`; raw commercetools orders with localized names and custom fields under `custom.fields`.
- `searchOrders(input)` resolves `void`. Criteria form `{ orderNumber, customerId, locationId, dateFrom, dateTo, page, rowsPerPage }` needs no predicate syntax. Raw form `{ where, sort, expand, limit, offset, withTotal }` passes a [query predicate](https://docs.commercetools.com/api/predicates/query.md) through, for example `where: 'lineItems(custom(fields(fulfillment="pickup")))'`. Pass one form only.
- `loadOrderByNumber(n)` serves the order from the current page when present (as fresh as that search) and fetches otherwise. `clearSearch()` makes no backend call.
- An empty result **rejects** with `OrdersNotFoundError` and keeps the previous page; `loadOrderByNumber` can reject with `OrderNotFoundError`. Check `error.name`.
- Server defaults: `limit` 10, `sort` `createdAt desc`. A raw query without `withTotal: true` returns no `total` for a pager.
- Results live in a shared slice that the built-in Search Transactions page also reads; call `clearSearch()` when leaving. Bound line-item predicates with `createdAt` to keep them fast.

## Print

`usePrintModuleContext()` → `{ isPrinterConfigured, printReceipt }`. Not covered by the module guides; rely on its TSDoc.

- `printReceipt({ template, data, locale?, currency?, timeoutMs? })` renders a Handlebars template to receipt markup and sends it to the workstation printer. Pass amounts as decimals, not cents. Offer printing only when `isPrinterConfigured`.
- Rejects with `PrinterNotConfiguredError`, `PrintFailedError` or `PrintTimeoutError` (the printer did not answer; something may still have printed). Branch on `error.name`.

## Off limits

`@internal` entry points work today and can change in any release: `instoreState/api`, `apiClient`, `hooks` (including `useCustomer`), `store`, `slices/*`, `theme`, `utilities`, `navigation_tree`, `initialize`. The Payment context drives the checkout and refund flows and is `@alpha`; don't build ordinary modules on it.
