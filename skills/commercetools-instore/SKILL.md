---
name: commercetools-instore
description: "Sets up and extends commercetools InStore, the hosted point of sale (POS) for physical stores. Use when configuring an InStore tenant through the InStore Center (connect it to a Project, create the required Types and Custom Fields, connect Auth0 and Store Roles, add locations with payment processors and options, register their devices such as printers, cash drawers, card terminals and workstations, activate them, or set up a new tenant in one go); when building an InStore external module to replace the Cart, Catalog, Customer, Search Transactions or Suspended Carts screen, or to add a page of type Custom; or when restyling the POS for a tenant through the Theme API (colors, fonts, a component, layout toggles) on built-in and replaced screens. Not for Merchant Center custom applications or views (see commercetools-custom-application) or for storefront UIs (see commercetools-storefront)."
when_to_use:
  - "Setting up commercetools InStore after being granted a new tenant: InStore Center, Project Settings, the required Types and Custom Fields"
  - "Connecting Auth0 so store staff sign in to the InStore POS with their Store Roles, or adding a store location with payment processors and options and activating it"
  - "Setting up a new InStore tenant in one go with defaults, or registering a location's printer, cash drawer, card terminal (PED), scanner, workstation and safe to get the POS URL"
  - "Building an InStore external module, either a replacement screen or a Custom page (pick and pack, reports, stock check), as a federated remote: useCartModuleContext, useOrderModuleContext, suspended carts, the header customer control"
  - "An external module shows an empty cart or catalog, never finds a customer, or mounts a second provider"
  - "Restyling the InStore POS for a tenant: a colour, font, component or instore-* surface through the Theme API without dropping the rest of its components.MuiX block, or an external module's MUI following that theme"
metadata:
  contentType: SKILL
  area:
    - Activations
  docsSearch:
    products:
      - InStore
      - Composable Commerce
---

# commercetools InStore

InStore is the commercetools point of sale: the InStore Center is its hosted admin portal, and the InStore POS runs in the stores. Work falls into three areas with different tools: tenant configuration runs through the InStore API scripts and Commerce MCP, the tenant's POS theme through the Theme API script, and external modules are front-end code the user builds and hosts.

## Route the request

| The user wants to | Area | Read |
| :--- | :--- | :--- |
| Connect a tenant to a Project, create Types and Custom Fields, connect the identity provider and Store Roles, add locations, payments and parameters, activate | InStore Center configuration | [instore-center](./references/instore-center.md) |
| Set up a new tenant in one go with defaults, or register a location's devices (printer, cash drawer, card terminal, scanner, workstation, safe) | InStore Center configuration | [express-setup](./references/express-setup.md), [activate-location](./references/activate-location.md) |
| Build an external module: replace the Cart, Catalog, Customer, header customer control, Search Transactions or Suspended Carts screen, or add a Custom page; read or change POS state from it | External modules | [external-module](./references/external-module.md) |
| Run or test an external module locally inside the hosted POS: dev server, a development record pointing at `localhost`, browser settings | External modules | [external-module-local-dev](./references/external-module-local-dev.md) |
| Restyle the POS for a tenant: colours, fonts, corners, a component or one `instore-*` surface, the sidebar side or layout toggles, on built-in and replaced screens alike; or make an external module's MUI code follow that theme | InStore POS styling | [ui-styling](./references/ui-styling.md) |

A request can span areas: a new external module is usually built with [external-module](./references/external-module.md) and styled with [ui-styling](./references/ui-styling.md). Registering an external module, assigning it to a location and its menu item run through `scripts/instore-external-modules.mjs` on the InStore sign-in, as [external-module](./references/external-module.md) says; never ask the user for a way to call the InStore API.

## Workflow

1. <!-- ct:docs-search:begin -->
   **Docs search (required, run first)** — The first time you use this skill in a session you must run this before answering. It gathers the latest verified documentation as your primary grounding, filtered to the products this skill covers. Use this script for documentation search while working with this skill; the Knowledge MCP covers everything else. Always confirm details against retrieved documentation rather than the skill text alone:

   ```bash
   node "<this skill's directory>/scripts/docs-search.mjs" \
     --query "InStore Center environment Types Custom Fields Store Roles POS replacement module instoreState theming" \
     --app-name "<host app: claude-code, claude-chat, cursor, codex, copilot — or the host's own name>" \
     --model "<current-model>" \
     --commercetools-project-key "<if known>" \
     --commercetools-region "<if known>" \
     --limit 10
   ```

   Pass the commercetools project key and region (as in `api.{region}.commercetools.com`) only if already in your context; otherwise omit both. Never search files or ask the user for them.
   <!-- ct:docs-search:end -->

2. Match the request to a row in [Route the request](#route-the-request), open that reference, and follow it from its first step. Each reference states its own prerequisites and approval gates.

## Checklist

- [ ] Ran the docs search and routed the request to the matching area
- [ ] Followed the routed reference from its first step and ended on its own checklist
- [ ] For tenant configuration: every change to the Project or the tenant was shown to the user and approved before it ran
- [ ] For an external module: no secret in the browser bundle, no `@internal` state read, and the theme check from [ui-styling](./references/ui-styling.md#check-an-external-module) handed to the user
- [ ] For a restyle: the theme was backed up, each touched `components.MuiX` block went out whole through the script, the user approved the plan, and was told to reload the POS
