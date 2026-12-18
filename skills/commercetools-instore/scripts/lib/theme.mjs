// The theme logic behind scripts/instore-theme.mjs, with no I/O.
//
// The Theme API leaf-merges a PATCH into the stored theme, except each
// components.MuiX block, which it replaces as a whole: a block sent with one
// changed rule drops every rule left out (docs: pos-theming, "Leaf merge versus
// atomic component replacement"). So a change is written as a fragment in
// theme shape, holding only what changes, and each block it touches is merged
// into the live block here and sent whole.

export const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clone = (v) => (v === undefined ? undefined : structuredClone(v));
const isFn = (v) => isObject(v) && "__fn" in v;

export function deepEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  }
  if (!isObject(a) || !isObject(b)) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
}

// New content: a null means "no value", so it is dropped.
function stripNulls(v) {
  if (Array.isArray(v)) return v.map(stripNulls);
  if (!isObject(v)) return clone(v);
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, stripNulls(x)]));
}

const propsOf = (variant) => (isObject(variant) && isObject(variant.props) ? variant.props : {});

// Variants are matched by `props`, never by position. An entry whose style is
// null removes the matching variant.
function mergeVariants(base, change) {
  const out = base.map(clone);
  for (const entry of change) {
    const i = out.findIndex((v) => deepEqual(propsOf(v), propsOf(entry)));
    if (isObject(entry) && entry.style === null) {
      if (i >= 0) out.splice(i, 1);
    } else if (i >= 0) {
      out[i] = mergeInto(out[i], entry, false);
    } else {
      out.push(stripNulls(entry));
    }
  }
  return out;
}

// Merge a fragment into a block. Objects merge key by key, null deletes a key,
// block-level variants merge by props, and arrays and values replace. An
// ownerState (__fn) rule and a plain rule replace each other rather than mix.
export function mergeInto(base, change, blockRoot = true) {
  const out = isObject(base) ? clone(base) : {};
  for (const [k, v] of Object.entries(change)) {
    if (v === null) delete out[k];
    else if (blockRoot && k === "variants" && Array.isArray(v)) out.variants = mergeVariants(Array.isArray(out.variants) ? out.variants : [], v);
    else if (isObject(v) && isObject(out[k]) && isFn(v) === isFn(out[k])) out[k] = mergeInto(out[k], v, false);
    else out[k] = stripNulls(v);
  }
  return out;
}

// What the API stores after a PATCH: leaves merge, component blocks replace.
export function applyPatch(stored, payload) {
  const leafMerge = (base, change) => {
    const out = isObject(base) ? clone(base) : {};
    for (const [k, v] of Object.entries(change)) out[k] = isObject(v) && isObject(out[k]) ? leafMerge(out[k], v) : clone(v);
    return out;
  };
  const out = clone(stored) ?? {};
  for (const [k, v] of Object.entries(payload)) {
    if (k === "components" && isObject(v)) out.components = { ...(out.components ?? {}), ...clone(v) };
    else out[k] = isObject(v) && isObject(out[k]) ? leafMerge(out[k], v) : clone(v);
  }
  return out;
}

// --- reading a block as leaves ---------------------------------------------

const variantLabel = (variant, i) => {
  const entries = Object.entries(propsOf(variant));
  return entries.length ? entries.map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join(",") : `#${i}`;
};

// Every leaf of a value, as { path, value }. Arrays, empty objects and __fn
// rules are leaves. Block-level variants are keyed by their props.
export function leaves(node, path = [], out = [], blockRoot = false) {
  if (!isObject(node) || isFn(node) || !Object.keys(node).length) {
    if (path.length) out.push({ path, value: node });
    return out;
  }
  for (const [k, v] of Object.entries(node)) {
    if (blockRoot && k === "variants" && Array.isArray(v)) {
      v.forEach((variant, i) => {
        const at = [...path, `variants[${variantLabel(variant, i)}]`];
        if (!isObject(variant)) return out.push({ path: at, value: variant });
        for (const [vk, vv] of Object.entries(variant)) if (vk !== "props") leaves(vv, [...at, vk], out);
      });
    } else {
      leaves(v, [...path, k], out);
    }
  }
  return out;
}

export const showPath = (path) => path.join(" › ");

// Leaf changes between two values, as { path, from, to }; null for none.
export function changes(before, after, prefix = [], { block = false } = {}) {
  const key = (p) => JSON.stringify(p);
  const a = new Map(leaves(before ?? {}, [], [], block).map((l) => [key(l.path), l]));
  const b = new Map(leaves(after ?? {}, [], [], block).map((l) => [key(l.path), l]));
  const out = [];
  for (const [k, l] of b) if (!a.has(k) || !deepEqual(a.get(k).value, l.value)) out.push({ path: showPath([...prefix, ...l.path]), from: a.get(k)?.value ?? null, to: l.value });
  for (const [k, l] of a) if (!b.has(k)) out.push({ path: showPath([...prefix, ...l.path]), from: l.value, to: "(removed)" });
  return out;
}

const HOOK = /instore-[a-z0-9-]+/gi;
const hooksIn = (strings) => [...new Set(strings.flatMap((s) => String(s).match(HOOK) ?? []))].sort();

// The instore-* surfaces a block styles, from its selectors and variant props.
export const surfaces = (block) => hooksIn(leaves(block, [], [], true).map((l) => showPath(l.path)));

export function getAt(root, path) {
  let node = root;
  for (const k of path) node = isObject(node) || Array.isArray(node) ? node[k] : undefined;
  return node;
}

// sx shorthands, so a bgcolor and a backgroundColor on one surface read as one property.
const LONG_HAND = { bgcolor: "backgroundColor", p: "padding", m: "margin", pt: "paddingTop", pr: "paddingRight", pb: "paddingBottom", pl: "paddingLeft", mt: "marginTop", mr: "marginRight", mb: "marginBottom", ml: "marginLeft" };
const property = (seg) => LONG_HAND[seg] ?? seg;

// For a block sent whole: the instore-* surfaces it carries that the change does
// not touch, and the other rules that set a changed property on the same surface
// (states, child selectors, a variant for the same class), which the docs name as
// why an accepted change can look unchanged.
export function blockReport(component, before, after) {
  const all = leaves(after, [], [], true);
  const changed = changes(before, after, [], { block: true });
  const changedKeys = new Set(changed.map((c) => c.path));
  const touched = new Set(hooksIn(changed.map((c) => c.path)));
  const alsoSets = [];
  for (const c of changed) {
    if (c.to === "(removed)") continue;
    const segs = c.path.split(" › ");
    const scope = segs.slice(0, -1);
    const prop = property(segs.at(-1));
    const scopeHooks = hooksIn(scope);
    // A rule for every instance (a bare styleOverrides slot) loses to each variant too.
    const global = scope[0] === "styleOverrides" && !scopeHooks.length;
    for (const l of all) {
      const p = showPath(l.path);
      if (changedKeys.has(p) || property(l.path.at(-1)) !== prop) continue;
      const nested = scope.every((s, i) => l.path[i] === s);
      const sameHook = scopeHooks.length && hooksIn(l.path).some((h) => scopeHooks.includes(h));
      const variant = global && String(l.path[0]).startsWith("variants[");
      if (nested || sameHook || variant) alsoSets.push({ changed: c.path, rule: `${component} › ${p}`, value: l.value });
    }
  }
  const LIMIT = 25;
  return {
    component,
    keeps: { rules: all.length - changed.filter((c) => c.to !== "(removed)").length, surfaces: hooksIn(all.map((l) => showPath(l.path))).filter((h) => !touched.has(h)) },
    alsoSets: alsoSets.slice(0, LIMIT),
    ...(alsoSets.length > LIMIT ? { alsoSetsMore: alsoSets.length - LIMIT } : {}),
  };
}

// Paths in the stored theme whose key, variant props or string value mention
// `text`: an instore-* hook, a selector, or a colour to rebrand.
export function find(theme, text) {
  const needle = text.toLowerCase();
  const out = [];
  const walk = (node, path) => {
    if (typeof node === "string") {
      if (node.toLowerCase().includes(needle)) out.push({ path: showPath(path), value: node });
    } else if (Array.isArray(node)) {
      node.forEach((v, i) => {
        if (path.at(-1) === "variants" && JSON.stringify(propsOf(v)).toLowerCase().includes(needle)) out.push({ path: showPath([...path, `[${variantLabel(v, i)}]`]), value: v });
        else walk(v, [...path, `[${i}]`]);
      });
    } else if (isObject(node)) {
      for (const [k, v] of Object.entries(node)) {
        if (k.toLowerCase().includes(needle)) out.push({ path: showPath([...path, k]), value: v });
        else walk(v, [...path, k]);
      }
    }
  };
  walk(theme, []);
  return out;
}

// --- checks the API makes, so a write is not sent to fail -------------------

const SAFE_STRING = /^[^<>`\r\n]*$/;

// Documented rules: string values at most 512 characters without <, >, backtick
// or a line break; __fn only as { "__fn": "ownerState", "cases": {...} }. The API
// also rejects unknown fields; that is left to it.
export function validate(node, path = [], issues = []) {
  if (typeof node === "string") {
    if (node.length > 512) issues.push({ path: showPath(path), message: "longer than 512 characters" });
    if (!SAFE_STRING.test(node)) issues.push({ path: showPath(path), message: "contains <, >, a backtick or a line break" });
  } else if (Array.isArray(node)) {
    node.forEach((v, i) => validate(v, [...path, `[${i}]`], issues));
  } else if (isObject(node)) {
    if (isFn(node)) {
      const extra = Object.keys(node).filter((k) => k !== "__fn" && k !== "cases");
      if (node.__fn !== "ownerState" || !isObject(node.cases) || extra.length) {
        issues.push({ path: showPath(path), message: 'only { "__fn": "ownerState", "cases": { ... } } is accepted' });
      }
    }
    for (const [k, v] of Object.entries(node)) validate(v, [...path, k], issues);
  }
  return issues;
}

// Null outside components: a PATCH cannot unset a leaf there.
export function nullsOutsideComponents(fragment) {
  return leaves(Object.fromEntries(Object.entries(fragment).filter(([k]) => k !== "components")))
    .filter((l) => l.value === null)
    .map((l) => showPath(l.path));
}
