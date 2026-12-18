---
name: ui-styling
description: "Restyle the InStore POS for a tenant through the Theme API with scripts/instore-theme.mjs: read and back up the stored theme, find a surface's component, slot and instore-* hook, write only what changes, and send each touched components.MuiX block whole, so built-in and replaced screens keep every other rule. Also how an external module's Material UI code follows that theme."
metadata:
  contentType: REFERENCE
---

# Style the InStore POS

A tenant's look is one theme stored through the [Theme API](https://docs.commercetools.com/instore/customization/pos-theme-api.md). When the POS loads, it deep-merges that theme over its bundled default theme and provides the result through MUI's theme context ([Customize styles and behavior](https://docs.commercetools.com/instore/customization/pos-theming.md)). Every screen drawn on that context follows it: the built-in Cart, Catalog, Transactions and Receipt reprint, and the external modules that replace them or add a Custom page. The core payment, refund, cash management and device screens of the older modular-store host are themed another way ([Core module styling overrides](https://docs.commercetools.com/instore/customization/override-core-module-styling/overview.md)).

| The user wants to | Read |
| :--- | :--- |
| Change colours, fonts, corners, a component or one surface, the sidebar side, or what the layout shows, for a tenant | [Restyle a tenant](#restyle-a-tenant) |
| Make an external module's code follow the tenant theme | [Style an external module](#style-an-external-module) |

## Restyle a tenant

`scripts/instore-theme.mjs` reads and writes the theme with the InStore Center admin token that `instore-login.mjs` stores; run it and read its output as in [How the scripts work](./instore-center.md#how-the-scripts-work). Reads work for any signed-in user. Writes need an InStore Center administrator of the tenant, on a session switched to it (`instore-tenant.mjs switch`).

### What a write replaces

The API merges `palette`, `typography`, `shape`, `spacing`, `breakpoints` and `customTokens` value by value, but replaces each `components.MuiX` block whole, under `PATCH` as under `PUT` ([leaf merge versus atomic replacement](https://docs.commercetools.com/instore/customization/pos-theming.md#leaf-merge-versus-atomic-component-replacement)). To recolor the coupon chip, the change is one value:

```json
{ "components": { "MuiChip": { "styleOverrides": { "root": {
  "&.instore-cart-coupon-chip": { "backgroundColor": "primary.light" }
} } } } }
```

Sent as written, it becomes the whole `MuiChip` block: the coupon chip loses its height, border and label padding, and every other surface `MuiChip` styles loses all of its rules. What has to be sent is the live block with that one value changed:

```jsonc
{ "components": { "MuiChip": { "styleOverrides": { "root": {
  "&.instore-cart-coupon-chip": {
    "backgroundColor": "primary.light",
    "height": "…", "border": "…",           // and the rest of this rule, as stored
    "& .MuiChip-label": { "padding": "…" }  // as stored
  }
  // every other selector of MuiChip, as stored
} } } } }
```

The script builds that block: the user describes the change, and the agent writes only the change.

### Workflow

1. **Read and back up.**

   ```bash
   node <skill-dir>/scripts/instore-theme.mjs get --project-key <project-key>
   ```

   It prints the stored blocks with the `instore-*` surfaces each styles, and the backup it saved. The API keeps no history: these backups are the only undo. With no stored theme, the POS uses its bundled default.

2. **Find the target.** Ask which element; if the user can, have them right-click it in the POS, choose **Inspect**, and read its class list: `.MuiX-<slot>` names the component and slot, `.Mui-<state>` a state, `instore-*` the hook. Look the hook up in the [POS style reference](https://docs.commercetools.com/instore/customization/pos-style-reference.md#component-class-reference) for its component, slot and how to target it, then read the stored rule with `get --find <instore-class>` (it also finds a colour, such as `#15375C`) or `get --component <MuiX>`.

3. **Pick the most general layer that does the job:**

   | Change | Path | Write |
   | :--- | :--- | :--- |
   | A brand colour, everywhere it is used | `palette.primary.main` (also `secondary`, `tertiary`, `background.*`, `text.*`) | value |
   | Fonts, corners, spacing | `typography`, `shape.borderRadius`, `spacing` | value |
   | Every instance of a component | `components.MuiX.styleOverrides.<slot>` | whole block |
   | One surface | `&.instore-x` inside the slot, or a `variants` entry with a `className` matcher, as the style reference says | whole block |
   | Show or hide the header, status bar, mobile footer, sidebar logo or collapse button | `customTokens.layout.*`, `customTokens.sidebar.*`: `true`, `false` or `{ "xs": …, "md": … }` | value |
   | Sidebar side | `components.MuiDrawer.defaultProps.anchor`: `"left"` or `"right"` | whole block |

   Reference palette tokens (`"primary.main"`, `"text.secondary"`, `"action.hover"`) instead of hex, so one palette edit moves every rule that uses them.

4. **Write the fragment**: a JSON file in theme shape holding only what changes. Inside a block, `null` removes a key, and a `variants` entry is matched to the stored one by its `props`; with `"style": null` it removes that variant. Outside `components` a `PATCH` cannot remove a value.

5. **Plan it** and show the user the result:

   ```bash
   node <skill-dir>/scripts/instore-theme.mjs patch --project-key <project-key> --file <fragment.json>
   ```

   `changes` lists each value (path, from, to). `blocks` lists each block sent whole, with the surfaces it carries unchanged (`keeps.surfaces`) and `alsoSets`: rules in it that set the same property on the same surface, for a state, a child element or a variant. Those rules win there, so ask whether to change them too. Then get an explicit yes with the AskUserQuestion tool.

6. **Apply** with the same command plus `--confirmed`. It reads the theme again, saves it and the request body, sends the `PATCH`, reads the theme back and compares.

7. **Reload and check.** The POS loads the theme at startup, so nothing changes until the user reloads it. If the element looks the same, a more specific rule wins: DevTools shows it struck through, and [Rules that decide what shows](#rules-that-decide-what-shows) says where to look.

8. **Undo** by putting the saved theme back whole, planned and confirmed the same way:

   ```bash
   node <skill-dir>/scripts/instore-theme.mjs restore --project-key <project-key> --file <backupBefore>
   ```

   With no theme stored before the write there is no backup: going back means resetting the tenant to the Default theme with an empty `PUT`, which the script does not send. That is the user's explicit call.

**A block the stored theme lacks.** Stored themes often hold only some blocks; the POS draws the rest from its bundled default theme, which the API does not return. The script then stops rather than send a block that drops the bundled rules. Ask the user for the complete theme file they loaded or a backup, and pass it with `--base <file>`; or, with their yes that the block holds only what the fragment writes, pass `--replace-block MuiX`. Never write a whole block from memory.

### Rules that decide what shows

- **Values resolve as MUI `sx`.** A number is a theme multiple, not pixels: `"borderRadius": 8` is 8 times the base radius and `"padding": 2` is 16px. Use `"8px"` for an exact value. Any value can be a responsive map (`{ "xs": …, "md": … }`).
- **Derived shades.** MUI derives `light`, `dark` and `contrastText` for `primary`, `secondary`, `error`, `warning`, `info` and `success`, not for `tertiary`: set a `tertiary` shade in the palette before a rule references it.
- **Precedence.** A surface is often styled again per state (`&:hover`, `&.Mui-selected`, `&.Mui-disabled`, `&.Mui-focusVisible`), on child elements, by a variant, or with `!important` (the add-coupon and coupon-scan button sizes). `alsoSets` covers one block; the [surfaces that need extra care](https://docs.commercetools.com/instore/customization/pos-style-reference.md#surfaces-that-need-extra-care-for-precedence) span components, such as the sidebar button's icon and label colours on `MuiListItemIcon` and `MuiListItemText`, or the input focus ring on `MuiOutlinedInput`, `MuiInputBase` and `MuiFormControl`.
- **Only documented theming.** Set only the tokens, components and `instore-*` hooks the docs describe. Custom tokens, variants or other strategies are at risk of being overwritten by InStore POS updates.
- **Validation.** String values hold at most 512 characters and no `<`, `>`, backtick or line break; unknown fields are rejected. A prop-conditional style is written as `{ "__fn": "ownerState", "cases": { "size=small": { … }, "default": { … } } }`, the only accepted [`__fn` form](https://docs.commercetools.com/instore/customization/pos-theming.md#the-ownerstate-escape-hatch). The script checks strings and `__fn` before sending and prints the API's `errors[]` paths.
- **`PUT` replaces everything.** Fields it leaves out are unset, and an empty `PUT` resets the tenant to the Default theme. Edit with `patch`; use `restore` only with a saved theme file.
- **Not live.** The POS takes no theme from host code at runtime. A theme switcher or seasonal look is a write through the API and a reload.

## Style an external module

An external module follows the tenant theme only when its MUI components render on the host's theme context; then every restyle above reaches it with no code. A module with its own theme, or none, ignores the tenant theme.

### Get the host theme

Three things together make MUI's `useTheme()` inside the module return the tenant theme:

1. **Share MUI and emotion as singletons** with the host: `@mui/material`, `@emotion/react`, `@emotion/styled` in the federation `shared` block with `singleton: true`. Two copies of emotion mean two theme contexts; the module's copy has no provider above it and falls back to MUI's default theme.
2. **Import from the bare specifier only**: `import { Button, Box, useTheme, alpha } from '@mui/material'`. The share matches `'@mui/material'` exactly; `'@mui/material/Button'` or `'@mui/material/styles'` loads a private copy.
3. **Mount no theme of its own.** No `ThemeProvider` (it shadows the host theme), no `CssBaseline` or `ScopedCssBaseline` (a global reset restyles the host).

Pin `@mui/material` to a version that satisfies the host's `^7.3.7`. The replacement guides say a module renders within the same providers as a built-in component, but the documented sample `shared` block lists no MUI package, and no page states that the host shares MUI with modules. The singleton share is a working pattern, not a documented contract: tell the user, and run the [check](#check-an-external-module) on a real POS before building on it.

### Use tokens, not literals

Anything hard-coded is something the tenant can't re-brand. In `sx`, theme tokens are plain strings:

```tsx
<Paper sx={{ p: 2, borderRadius: 1, bgcolor: 'background.paper' }}>
  <Typography variant="h6" color="text.primary">Pick list</Typography>
  <Typography variant="body2Secondary">12 orders waiting</Typography>
  <Button variant="contained" color="primary" sx={{ mt: 2 }}>Start picking</Button>
</Paper>
```

- Spacing and radius numbers are theme multiples, as in the theme itself.
- Colours: the palette colours above, `text.*`, `background.default` and `background.paper`, `divider`, `action.hover` and `action.selected`. Derived colours need the theme object: `alpha(useTheme().palette.primary.main, 0.12)`.
- Responsive values use the theme breakpoints: `sx={{ gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}`, or `useMediaQuery(theme.breakpoints.up('md'))`.
- Typography uses the variants (`h1` to `h6`, `subtitle1`, `subtitle2`, `body1`, `body2`, `caption`, `button`, `overline`), not font sizes.
- Prefer MUI components over styled `div`s: the tenant's `components.MuiX` rules then apply to the module's buttons, inputs, dialogs and papers as to the POS's own.

The POS theme adds a fixed set of fields to stock MUI ([use the tokens the theme already defines](https://docs.commercetools.com/instore/customization/pos-style-reference.md#use-the-tokens-the-theme-already-defines)); don't invent others:

| Field | Use |
| :--- | :--- |
| `palette.tertiary` | A third brand colour: `<Button color="tertiary">` |
| `palette.background.statusBar` | The status bar surface colour |
| `typography.body2Secondary` | The secondary body text style: `<Typography variant="body2Secondary">` |
| `customTokens` | The layout flags (`layout.*`, `sidebar.*`), read through `useTheme()` with a cast; values can be responsive maps. Use them to keep clear of the mobile footer |

For TypeScript, the state module's types carry the MUI augmentations for `tertiary`, `statusBar` and `body2Secondary`; if they are not picked up, add the same `declare module '@mui/material/styles'` augmentations in a local `.d.ts`.

### Reuse instore-* class hooks

A variant matches only when the prop **equals** its value, so a module button with exactly `className="instore-primary-action"` (no other classes) takes the tenant's primary-action styling. Use it when the module's main call to action should look exactly like the POS's; it couples the module to POS naming.

### Icons

Every `@mui/icons-material` icon is built with `createSvgIcon` from `'@mui/material/utils'`, a deep import that a share keyed on `'@mui/material'` may not cover. If icons render with the wrong colour or size in the POS, draw them with `SvgIcon` from the bare import, copying the path data from the icon's source (`node_modules/@mui/icons-material/esm/<Name>.js`):

```tsx
import { SvgIcon, type SvgIconProps } from '@mui/material';

// path data copied from @mui/icons-material/esm/Inventory.js
export const InventoryIcon = (props: SvgIconProps) => (
  <SvgIcon {...props}>
    <path d="M20 2H4c-1 0-2 .9-2 2v3.01c0 .72.43 1.34 1 1.69V20c0 1.1 1.1 2 2 2h14c.9 0 2-.9 2-2V8.7c.57-.35 1-.97 1-1.69V4c0-1.1-1-2-2-2m-5 12H9v-2h6zm5-7H4V4l16-.02z" />
  </SvgIcon>
);
```

### Keep styles inside the module

- No `html`, `body`, `#root` or bare element selectors; no `GlobalStyles`; no CSS resets.
- Size the module on its own root (`height: '100%'`, flex column); the host decides the space.
- Dialogs and menus portal to `document.body` and inherit the theme through context. A header control should portal its dialog so the header doesn't clip it.
- With plain CSS or Tailwind next to MUI: disable Tailwind's preflight (`corePlugins: { preflight: false }`), scope any reset under a module root class, and wrap it in `:where()`. Tailwind classes don't follow the tenant theme; only MUI components do.

### Check an external module

1. Open the module in the POS next to a built-in screen: fonts, button shapes and colours should match.
2. Change `palette.primary.main` with the [workflow](#workflow) above, reload the POS, and check that the module's primary buttons changed with the POS's; then restore the backup. If they didn't change, the module runs a private MUI or emotion copy: check the `shared` block, deep imports, and versions.
3. A standalone dev server has no host theme and shows MUI's default theme. That is expected.
