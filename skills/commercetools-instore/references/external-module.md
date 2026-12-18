---
name: external-module
description: "Build an InStore external module: a Module Federation remote that replaces a built-in POS component (Cart, Catalog, Customer, LookupCustomer, SearchTransaction, SuspendedCarts) or adds a page (Custom), reads and changes POS state through the instoreState contexts, and renders inside the POS host. Covers choosing the module type, the federation setup, the root component, and the rules that fail silently."
metadata:
  contentType: REFERENCE
---

# Build an InStore external module

An external module is a React micro-frontend that the POS host loads at runtime over Module Federation, in place of a built-in component or as a page of its own; its `type` decides which ([Replace InStore POS UI modules](https://docs.commercetools.com/instore/customization/pos-ui-modules.md)). It never calls the InStore backend or the Redux store directly: it reads and changes POS state through React contexts published by the **InStore State module** (the `instoreState` remote), and renders inside the host's layout, router and MUI theme. A Custom module is the external module of type `Custom`.

Out of scope: hosting the built module ([Replace InStore POS UI modules](https://docs.commercetools.com/instore/customization/pos-ui-modules.md)). The tenant theme the module renders on is restyled through [ui-styling](./ui-styling.md#restyle-a-tenant), like every other POS screen.

**Changes on the tenant go through `scripts/instore-external-modules.mjs`:** the external module record, its assignment to a location, and a Custom page's menu item. It uses the InStore Center admin token that `instore-login.mjs` stores, so sign in first as in [setup, Step 1](./setup.md#step-1-sign-in-to-the-tenant); the user signs in in their own terminal and nothing else is needed from them. Run it and read its output as in [How the scripts work](./instore-center.md#how-the-scripts-work). Never ask the user for an API token or a way to call the InStore API, and never send these requests with `curl`: the token would sit on a command line. Workstation assignments are not in the script; set those in the InStore Center.

## Workflow

1. **Pick the module type** from the table below, then read its detail in [external-module-types](./external-module-types.md). The type decides which contexts you use, whether the host passes props, and where you are mounted.
2. **Set up the remote** as in [Remote setup](#remote-setup). Build once so the `instoreState` types are downloaded; they are the contract you code against.
3. **Read and write POS state through contexts**: [external-module-contexts](./external-module-contexts.md) lists each context, who mounts it, its members and release tags, and the traps that fail without an error.
4. **Style with MUI on the tenant theme**: [Style an external module](./ui-styling.md#style-an-external-module) in ui-styling.
5. **Run it in the POS** from a local dev server: [external-module-local-dev](./external-module-local-dev.md).
6. **Check the result** against the [checklist](#checklist).

## Pick the module type

| You are building | `type` | Mounted at | Host passes props? | Main context |
| :--- | :--- | :--- | :--- | :--- |
| The cart screen | `Cart` | cart route | No | Cart |
| Catalog browse and search | `Catalog` | catalog route | No (reads URL query parameters) | Catalog |
| A page that replaces nothing (pick and pack, reports, stock check) | `Custom` | `/<mainPath>/*` | No | Order, Cart or Catalog, as the page needs |
| The full-page customer lookup | `Customer` | customer route | No | Customer |
| The customer control in the POS header | `LookupCustomer` | header, on every route | `enableLookupButton` | Customer |
| Search Transactions (order history) | `SearchTransaction` | transactions route | No | Order |
| The Suspended Carts list | `SuspendedCarts` | `/suspended` | No | Cart (suspend members) |

One remote can expose several surfaces: one `exposes` key per surface, each registered as its own external module record.

## Remote setup

Start from the configuration in [Build a replacement module](https://docs.commercetools.com/instore/customization/pos-module-development.md#configure-module-federation) and add what MUI styling and typed contexts need:

```js
const { ModuleFederationPlugin } = require('@module-federation/enhanced/webpack');
const deps = require('./package.json').dependencies;

new ModuleFederationPlugin({
  // Never reuse a built-in container name (instoreCart, instoreCatalog, instoreCustomer):
  // the POS resolves containers by name, so a reused name competes with the built-in module.
  name: 'acmePickPack',
  filename: 'remoteEntry.js',
  remotes: {
    instoreState: 'instoreState@https://{staticModulesHost}/InStore_State/remoteEntry.js',
  },
  exposes: {
    './PickPackApp': './src/App', // default export = the root component
  },
  shared: {
    // Every entry is a singleton. A second React or Redux breaks the state module's
    // contexts; a second MUI or emotion reads the default MUI theme, not the tenant's.
    react: { singleton: true, requiredVersion: deps.react },
    'react-dom': { singleton: true, requiredVersion: deps['react-dom'] },
    'react-redux': { singleton: true, requiredVersion: false },
    '@reduxjs/toolkit': { singleton: true, requiredVersion: false },
    'react-router-dom': { singleton: true, requiredVersion: deps['react-router-dom'] },
    '@mui/material': { singleton: true, requiredVersion: deps['@mui/material'] },
    '@emotion/react': { singleton: true, requiredVersion: deps['@emotion/react'] },
    '@emotion/styled': { singleton: true, requiredVersion: deps['@emotion/styled'] },
  },
  dts: {
    consumeTypes: {
      remoteTypeUrls: {
        instoreState: {
          alias: 'instoreState',
          api: 'https://{staticModulesHost}/InStore_State/@mf-types.d.ts',
          zip: 'https://{staticModulesHost}/InStore_State/@mf-types.zip',
        },
      },
    },
  },
});
```

- `{staticModulesHost}` is the static modules host of the user's environment: `static.instore-pos.{region}.commercetools.com`, with the same region as the InStore API and the POS (for example `us-central1.gcp`). Confirm the region with the user rather than guessing it, and check that `https://static.instore-pos.{region}.commercetools.com/InStore_State/remoteEntry.js` answers.
- Stack: React 18, React Router 6, MUI 7 (the POS needs `^7.3.7`), `@module-federation/enhanced`.
- `tsconfig.json` maps the downloaded types: `"paths": { "*": ["./@mf-types/*"] }`. Run a build before `tsc --noEmit`, or `instoreState/*` does not resolve.
- `@commercetools/platform-sdk` is useful as a devDependency for types such as `CartUpdateAction` and `Order`. Do not share it.

**The downloaded `@mf-types/instoreState` folder is the source of truth** for what the deployed state module exposes. Copies drift between environments and over time: suspended-cart members (`suspendedCarts`, `suspendCart`, …) exist only in newer state modules. Regenerate before relying on a member, and read its TSDoc for the release tag.

## Root component

```tsx
// src/App.tsx — what `exposes` points at
import { Box } from '@mui/material';
import { Route, Routes } from 'react-router-dom';
import { PickListPage } from './PickListPage';
import { OrderPage } from './OrderPage';

// No ThemeProvider, no CssBaseline, no context providers: the host supplies all three.
// Routes are relative: the host owns the prefix.
const App = () => (
  <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', bgcolor: 'background.default', color: 'text.primary' }}>
    <Routes>
      <Route index element={<PickListPage />} />
      <Route path=":orderId" element={<OrderPage />} />
    </Routes>
  </Box>
);

export default App;
```

Leave the module with `navigate` from `useConfigurationContext()` and an absolute POS path (`navigate('/cart')`, `navigate('/checkout')`); inside the module, React Router's relative navigation is fine.

## Rules that fail silently

Breaking these produces no error, only wrong behaviour:

- **Hooks never throw.** Outside a provider every context returns inert defaults: `cart` is `null`, searches resolve empty, `searchByEmailAndAttach` resolves `not-found`. "Always empty" usually means "no provider", not "no data". A standalone dev server shows exactly that.
- **Don't mount providers.** The POS mounts the context providers around every route. A second `CartModuleProvider` is the dangerous one: it owns the hardware scan queue, so two of them process each scan twice. If a context is inert on a `Custom` route, `OrderModuleProvider` and `CustomerModuleProvider` own no scan queue and can be mounted without that risk.
- **Most operations publish, they don't return.** They write to the shared store and resolve `void`; render from the context value, never from a copy. See [external-module-contexts](./external-module-contexts.md#reading-and-writing-state).
- **Release tags.** Rely on `@public`; treat `@alpha` as changeable without a major version; avoid `@internal` entry points (`instoreState/api`, `apiClient`, `hooks`, `store`, `slices/*`, `theme`, `utilities`, `navigation_tree`, `initialize`). One documented exception: the types tag `useLocalizationContext` and `useConfigurationContext` `@internal`, but [Build a replacement module](https://docs.commercetools.com/instore/customization/pos-module-development.md#read-shared-pos-state) lists both as readable by every module, and there is no other way to get `t` or `navigate`. Use them, and mention the tag conflict to the user. The build does not enforce tags.
- **Errors cross the federation boundary by name.** Check `error.name === 'OrdersNotFoundError'`, not `instanceof`.
- **Ship no global CSS.** The module renders inside the host page: no `html` or `body` rules, no `CssBaseline`, no global resets.

## Data the contexts do not give you

No context passes arbitrary requests through to the commercetools API, and none stores module-owned data. Wishlists, a customer's carts, and records the module owns need the user's own backend, for example a commercetools Connect service called with `fetch`; never put an API client secret in the browser bundle. No `@public` member exposes the current location or workstation key; treat that as a gap to raise with commercetools rather than reading `@internal` state. Suspended carts are the exception: `getSuspendedCarts()` without a filter already lists the workstation's configured location.

## Checklist

- [ ] Container name is unique; the `exposes` key points at a root with a default export
- [ ] `react`, `react-dom`, `react-redux`, `@reduxjs/toolkit`, `react-router-dom`, `@mui/material`, `@emotion/react`, `@emotion/styled` are shared singletons
- [ ] The remote and type URLs use the user's static modules host, not a guessed one
- [ ] Every MUI import is from bare `'@mui/material'`; no `ThemeProvider`, `CssBaseline`, `ScopedCssBaseline`, or global CSS ([ui-styling](./ui-styling.md#style-an-external-module))
- [ ] No `CartModuleProvider` mount; any other provider only after confirming it is missing
- [ ] Only `@public` members, `@alpha` called out as such, nothing from `@internal` entry points beyond the two documented hooks
- [ ] Every operation that can reject is caught; `searchByEmailAndAttach` branches on `status`; empty results are told apart by `error.name`
- [ ] Controls that need a permission check both `checkUserPermission(...)` and the matching parameter
- [ ] Routes are relative; leaving the module uses `navigate('/…')`
