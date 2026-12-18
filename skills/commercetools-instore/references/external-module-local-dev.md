---
name: external-module-local-dev
description: "Develop and test an InStore external module against the hosted POS: serve its remoteEntry.js from a local webpack dev server, register a development external module record that points at it without replacing the component for every store, allow the browser to load it, and clean up afterwards."
metadata:
  contentType: REFERENCE
---

# Run an external module locally in the POS

There is no local POS to run. The hosted POS loads the module's `remoteEntry.js` from the developer's own machine: the dev server serves the remote, a development external module record points the POS at it, and the browser is allowed to fetch it. A module opened on its own dev server shows an empty page, inert contexts and MUI's default theme ([Rules that fail silently](./external-module.md#rules-that-fail-silently)), so test it inside the POS.

## Workflow

1. [Serve the remote](#1-serve-the-remote) from a webpack dev server.
2. [Register a development record](#2-register-a-development-record) that points at it, scoped to a test location or tenant.
3. [Allow the browser to load it](#3-allow-the-browser-to-load-it): the user changes one browser profile.
4. [Test in the POS](#4-test-in-the-pos), then [clean up](#5-clean-up).

## 1. Serve the remote

Add a dev server to the webpack config from [Remote setup](./external-module.md#remote-setup):

```js
module.exports = {
  // …
  output: { publicPath: 'auto' }, // chunks load from the dev server, not from the POS host
  devServer: {
    port: 8099,                   // one free port per remote
    hot: true,
    historyApiFallback: true,
    allowedHosts: 'all',
    headers: { 'Access-Control-Allow-Origin': '*' }, // the POS origin fetches the remote cross-origin
  },
};
```

- Run the project's own dev script (`npm start`). The entry only re-exports the exposed components and never calls `createRoot(...).render`: the POS mounts them. A blank page at `http://localhost:8099` is expected.
- Check that `http://localhost:8099/remoteEntry.js` answers before registering it.
- Keep the `instoreState` remote on the deployed static modules host, as in Remote setup: the module needs the POS's own state module.

## 2. Register a development record

Sign in first if no session is stored ([setup, Step 1](./setup.md#step-1-sign-in-to-the-tenant)), then create an external module record whose `url` is the dev server ([Replace InStore POS UI modules](https://docs.commercetools.com/instore/customization/pos-ui-modules.md)) and assign it to a test location:

```bash
node <skill-dir>/scripts/instore-external-modules.mjs list --project-key <project-key>
node <skill-dir>/scripts/instore-external-modules.mjs create --project-key <project-key> --key dev-pick-pack --url http://localhost:8099/remoteEntry.js --type Custom --scope acmePickPack --module ./PickPackApp --main-path pickpack --names '{"en-US":"Pick & Pack (dev)"}'
node <skill-dir>/scripts/instore-external-modules.mjs assign --project-key <project-key> --module-id dev-pick-pack --location-id <locationId>
```

- **Scope it.** Every workstation the record applies to fetches `localhost` on its own device, where nothing answers, and loses the component. `--default` would make that every workstation of the tenant without its own assignment, so leave it out unless the tenant is a test tenant, and assign the record to a test location only. A location takes one module per type: if it has one, the API refuses; `unassign` the current one first. A workstation assignment is set in the InStore Center.
- `scope` and `module` must equal the dev server's `name` and `exposes` key, or the POS fails to load the module.
- A `Custom` page also needs its menu item: [Put a Custom page in the POS menu](./external-module-types.md#put-a-custom-page-in-the-pos-menu).
- **Approval.** Each command first prints a plan (`changes`, the request, warnings) and sends nothing. Show the user the plan and which workstations it affects, get an explicit yes, then run the same command with `--confirmed`.

## 3. Allow the browser to load it

The POS is served over HTTPS from `https://app.instore-pos.{region}.commercetools.com`; a script from `http://localhost` is mixed content and a local network request, and Chrome blocks both. The user changes this in their own browser; give them the steps, never change browser settings yourself:

- `chrome://settings/content/siteDetails?site=https%3A%2F%2Fapp.instore-pos.{region}.commercetools.com`: set **Insecure content**, **Local network** and **Apps on device** to **Allow**.
- `chrome://flags/#unsafely-treat-insecure-origin-as-secure`: enable it and list the dev origins with their ports, for example `http://localhost:8099,http://127.0.0.1:8099`. Chrome asks for a relaunch.

These settings lower the browser's protection for the POS site. Tell the user to use a separate Chrome profile for development and to revert them when done.

## 4. Test in the POS

- Open the POS at the test location and workstation (`{POS host}/{tenant ID}/{location ID}/{workstation ID}/`) and sign in. Hot reload does not cross into the host: reload the POS page after each change.
- `remoteEntry.js` missing in DevTools' Network tab: the record is not assigned to this workstation, or the browser blocked it (the console names mixed content or local network access). Loaded but nothing renders: `scope` or `module` does not match the dev server.
- Contexts behave as in production here, so check the module's [checklist](./external-module.md#checklist) and the [theme check](./ui-styling.md#check-an-external-module) in this setup.

## 5. Clean up

Remove what points at `localhost` once testing is done, in this order, each with its plan shown and the user's yes before `--confirmed`: `unassign` from the location, then, for a `Custom` page, `nav-remove`, then `delete`. The API refuses to delete a record that is still assigned or referenced by a menu item. Remind the user to revert the browser settings.

## Checklist

- [ ] `http://localhost:<port>/remoteEntry.js` answers, with `publicPath: 'auto'` and the CORS header
- [ ] The development record's `scope` and `module` match the dev server; `default` is false unless the tenant is a test tenant
- [ ] It is assigned only to a test location, through `instore-external-modules.mjs`, and the user approved each plan before `--confirmed`
- [ ] The user, not the agent, changed the browser settings, in a development profile
- [ ] Assignment, navigation item and record were removed after testing, and the user was reminded to revert the browser settings
