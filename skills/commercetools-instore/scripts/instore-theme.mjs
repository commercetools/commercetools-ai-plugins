#!/usr/bin/env node
// Reads and restyles the tenant's InStore POS theme through the Theme API
// ({api}/{projectKey}/instore-tenants/{tenantId}/theme). Needs the session from
// instore-login.mjs; writes need an InStore Center administrator of the tenant.
//
//   get                      the stored theme: a summary, one block (--component) or matches (--find)
//   patch --file <fragment>  merge a fragment into the live theme and PATCH it, each touched
//                            components.MuiX block sent whole
//   restore --file <theme>   PUT a saved theme, such as a backup this script wrote
//
// patch and restore print a plan and change nothing without --confirmed. The
// confirmed run reads the theme again, so the plan never goes stale, and saves
// the theme before and after, and the request body, under
// .commercetools-instore/<project>/theme-backups/: the API keeps no history.
// The token is never printed.

import fs from "node:fs";
import path from "node:path";

import {
  check,
  finish,
  INSTORE_TOKEN_HELP,
  instoreSignIn,
  instoreToken,
  parseFlags,
  readInstoreSession,
  resolveTarget,
  usageExit,
  UsageError,
  workFile,
  writePrivateFile,
} from "./lib/ctp.mjs";
import { InstoreApi } from "./lib/tenant.mjs";
import {
  applyPatch,
  blockReport,
  changes,
  deepEqual,
  find,
  getAt,
  isObject,
  leaves,
  mergeInto,
  nullsOutsideComponents,
  showPath,
  surfaces,
  validate,
} from "./lib/theme.mjs";

const USAGE = `Usage: node scripts/instore-theme.mjs <command> --project-key <key> [options]

Commands:
  get                     The stored theme as a summary, one block (--component) or the rules
                          that match (--find). Saves a backup.
  patch --file <file>     Apply a fragment: a JSON file in theme shape holding only what changes.
                          Each components.MuiX block it touches is merged into the live block and
                          sent whole; other fields are leaf-merged by the API.
  restore --file <file>   Replace the whole theme with a saved one (PUT), such as a backup.

Options:
  --project-key <key>       The commercetools Project key (default: PROJECT_KEY or CTP_PROJECT_KEY).
  --component <MuiX>        get: print that components block.
  --find <text>             get: every rule whose selector, variant props or value contains the
                            text, such as instore-cart-coupon-chip or #15375C.
  --base <file>             patch: a full theme file to take a block from when the stored theme has
                            none. The POS then draws that block from its bundled default theme,
                            which the API does not return.
  --replace-block <names>   patch: comma-separated blocks to send exactly as the fragment writes
                            them, dropping every rule it leaves out.
  --region <region>         The Project's region. Used only to print the sign-in command when no
                            InStore session is stored yet.
  --confirmed               The user saw the plan and said yes. Without it nothing changes.

In a fragment, null removes a key inside a components block, and a variants entry with
"style": null removes the variant with the same props. Outside components a PATCH cannot
remove a value: edit a backup and restore it.

Prints one JSON object. Exit 0: done. Exit 1: a check failed. Exit 2: bad arguments.`;

const COMMANDS = ["get", "patch", "restore"];

let flags;
let command;
try {
  const parsed = parseFlags(process.argv.slice(2), {
    values: ["project-key", "component", "find", "file", "base", "replace-block", "region"],
    booleans: ["confirmed", "help"],
  });
  flags = parsed.flags;
  command = parsed.positional[0];
} catch (err) {
  if (err instanceof UsageError) usageExit(err.message, USAGE);
  throw err;
}
if (flags.help) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}
if (!COMMANDS.includes(command)) usageExit(`Pass one command: ${COMMANDS.join(", ")}.`, USAGE);

const { projectKey } = resolveTarget(flags);
if (!projectKey) usageExit("Pass --project-key.", USAGE);
if (command === "get" && flags.file) usageExit("get takes no --file.", USAGE);
if (command !== "get" && (flags.component || flags.find)) usageExit("--component and --find belong to get.", USAGE);
if (command !== "patch" && (flags.base || flags["replace-block"])) usageExit("--base and --replace-block belong to patch.", USAGE);
if (command !== "get" && !flags.file) usageExit(`${command} needs --file.`, USAGE);
if (flags.component && flags.find) usageExit("Pass --component or --find, not both.", USAGE);

function readJson(file, flag) {
  const p = path.resolve(file);
  if (!fs.existsSync(p)) usageExit(`${flag} ${p} does not exist.`, USAGE);
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch (err) {
    return usageExit(`${flag} ${p} is not JSON: ${err.message}`, USAGE);
  }
}

// Input is checked before any request.
let fragment;
let baseTheme = null;
let replace = new Set();
let saved;
if (command === "patch") {
  fragment = readJson(flags.file, "--file");
  if (!isObject(fragment) || !Object.keys(fragment).length) usageExit("--file must hold a JSON object with what changes, in theme shape.", USAGE);
  const nulls = nullsOutsideComponents(fragment);
  if (nulls.length) usageExit(`A PATCH cannot remove ${nulls.join(", ")}: outside components it only sets values. Edit a backup and restore it instead.`, USAGE);
  if (fragment.components !== undefined) {
    if (!isObject(fragment.components)) usageExit("components must be an object keyed by MUI component name.", USAGE);
    const bad = Object.entries(fragment.components).filter(([n, b]) => !/^Mui[A-Z][A-Za-z]*$/.test(n) || !isObject(b)).map(([n]) => n);
    if (bad.length) usageExit(`components are keyed by MUI component name (MuiButton, MuiChip, …), each with an object: ${bad.join(", ")}.`, USAGE);
  }
  replace = new Set((flags["replace-block"] ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  const stray = [...replace].filter((n) => !fragment.components?.[n]);
  if (stray.length) usageExit(`--replace-block names blocks the fragment does not hold: ${stray.join(", ")}.`, USAGE);
  if (flags.base) baseTheme = readJson(flags.base, "--base");
} else if (command === "restore") {
  saved = readJson(flags.file, "--file");
  if (!isObject(saved) || !Object.keys(saved).length) {
    usageExit("--file holds no theme. A PUT with an empty body resets the tenant to the Default theme, not to a backup: pass a saved theme file.", USAGE);
  }
}

const checks = [];
const result = { ok: false, stage: command, checks };
const secrets = [];

const session = readInstoreSession(projectKey);
let token;
try {
  token = instoreToken(projectKey);
} catch (err) {
  if (err instanceof UsageError) usageExit(err.message, USAGE);
  throw err;
}
if (!session?.hosts || !token) {
  checks.push(check("session", "fail", INSTORE_TOKEN_HELP));
  Object.assign(result, instoreSignIn(projectKey, { region: flags.region }));
  finish(result, secrets);
}
secrets.push(token);
result.region = session.region;
if (!session.tenantId) {
  checks.push(check("tenant", "fail", "The session names no tenant."));
  result.next = `Run instore-tenant.mjs list --project-key ${projectKey}, ask the user which tenant to restyle, and switch to it; then run this again.`;
  finish(result, secrets);
}
result.tenantId = session.tenantId;
const api = new InstoreApi({ apiUrl: session.hosts.api, token });

// The theme path takes the Project the tenant is connected to.
async function themePath() {
  let key = projectKey;
  try {
    key = (await api.tenant())?.ct_config?.project_key || projectKey;
  } catch (err) {
    if (err.status === 401 || err.status === 403) throw err;
  }
  return `/${encodeURIComponent(key)}/instore-tenants/${encodeURIComponent(session.tenantId)}/theme`;
}

// No stored theme reads as {}: the POS then uses its bundled default theme.
async function readTheme(at) {
  try {
    const theme = await api.call("GET", at);
    return isObject(theme) ? theme : {};
  } catch (err) {
    if (err.status === 404) return {};
    throw err;
  }
}

function backup(theme, label) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = workFile(projectKey, path.join("theme-backups", `${session.tenantId}-${stamp}-${label}.json`));
  writePrivateFile(file, JSON.stringify(theme, null, 2) + "\n");
  return file;
}

const NOT_STORED = "is not in the stored theme, so the POS draws it from its bundled default theme, which the API does not return";

function summary(theme) {
  return {
    stored: Object.keys(theme).length > 0,
    name: theme.name ?? null,
    fields: Object.keys(theme),
    palette: theme.palette ?? null,
    typography: theme.typography ? Object.keys(theme.typography) : [],
    shape: theme.shape ?? null,
    spacing: theme.spacing ?? null,
    customTokens: theme.customTokens ?? null,
    // Each stored block with the instore-* surfaces it styles.
    components: Object.fromEntries(Object.entries(theme.components ?? {}).map(([n, b]) => [n, surfaces(b)])),
  };
}

// Where a sent value differs from the theme read back.
function differences(payload, after) {
  const out = [];
  for (const [name, block] of Object.entries(payload.components ?? {})) {
    if (!deepEqual(after.components?.[name], block)) out.push(...changes(block, after.components?.[name], ["components", name], { block: true }).map((c) => c.path));
  }
  const rest = Object.fromEntries(Object.entries(payload).filter(([k]) => k !== "components"));
  for (const l of leaves(rest)) if (!deepEqual(getAt(after, l.path), l.value)) out.push(showPath(l.path));
  return out;
}

const readBack = (diffs, what) => diffs.length
  ? check("saved", "warn", `The theme read back differs from what was sent at ${diffs.slice(0, 10).join("; ")}${diffs.length > 10 ? ` and ${diffs.length - 10} more` : ""}. The API normalizes values: compare backupAfter with ${what}.`)
  : check("saved", "pass", `The theme read back holds everything ${what === "the plan" ? "sent" : "in the file"}.`);

const RELOAD = "The POS loads the theme at startup: the user reloads the POS and checks the element. If it looks unchanged, a more specific rule wins (see alsoSets, or inspect the element in DevTools).";

// How to go back from a write. With no theme stored before it, there is no file to
// restore: only a PUT with an empty body resets the tenant, to the Default theme.
const undo = (before, verb) => Object.keys(before).length
  ? `To ${verb}, run restore --file with backupBefore.`
  : "No theme was stored before this write, so there is no backup to restore. Going back means resetting the tenant to the Default theme with an empty PUT /theme, which this script does not send: that is the user's explicit call.";

// The theme before a write, or null when none was stored (an empty file cannot be restored).
const backupBefore = (stored, label) => (Object.keys(stored).length ? backup(stored, label) : null);

try {
  const at = await themePath();
  const stored = await readTheme(at);

  if (command === "get") {
    result.backup = Object.keys(stored).length ? backup(stored, "get") : null;
    if (flags.component) {
      result.component = flags.component;
      result.block = stored.components?.[flags.component] ?? null;
      if (!result.block) checks.push(check("block", "warn", `${flags.component} ${NOT_STORED}. A patch that touches it needs --base or --replace-block.`));
    } else if (flags.find) {
      const matches = find(stored, flags.find);
      result.matchCount = matches.length;
      result.matches = matches.slice(0, 40);
      if (!matches.length) checks.push(check("find", "warn", `No stored rule mentions ${flags.find}.`));
    } else {
      result.theme = summary(stored);
    }
    result.ok = true;
    result.next = Object.keys(stored).length
      ? "Find the element's rule (--find with its instore-* class, or --component), write a fragment holding only what changes, and run patch --file with it to see the plan."
      : "No theme is stored: the POS uses its bundled default theme, which the API does not return. A palette, typography, shape, spacing or customTokens value can be patched on its own; a components block needs the whole block (ask the user for the theme file they loaded, for --base) or their yes to write it from scratch (--replace-block).";
  } else if (command === "patch") {
    const payload = Object.fromEntries(Object.entries(fragment).filter(([k]) => k !== "components"));
    const blocks = [];
    const blockChanges = [];
    const missing = [];
    for (const [name, change] of Object.entries(fragment.components ?? {})) {
      const live = isObject(stored.components?.[name]) ? stored.components[name] : null;
      let base;
      let source;
      if (replace.has(name)) [base, source] = [{}, "the fragment alone (--replace-block)"];
      else if (live) [base, source] = [live, "the stored theme"];
      else if (isObject(baseTheme?.components?.[name])) [base, source] = [baseTheme.components[name], `--base ${path.resolve(flags.base)}`];
      else {
        missing.push(name);
        continue;
      }
      const block = mergeInto(base, change);
      (payload.components ??= {})[name] = block;
      const before = live ?? (replace.has(name) ? null : base);
      blocks.push({ ...blockReport(name, before, block), mergedInto: source });
      blockChanges.push(...changes(before, block, ["components", name], { block: true }));
    }
    if (missing.length) {
      checks.push(check("base", "fail", `${missing.join(", ")} ${NOT_STORED}. Sending only the fragment would replace the whole block and drop every bundled rule in it.`));
      result.next = "Nothing was sent. Use the AskUserQuestion tool to ask whether the user has the complete theme file they loaded (a theme payload or a backup), to pass with --base, or wants the block to hold only what the fragment writes (--replace-block). Never write a whole block from memory.";
      finish(result, secrets);
    }
    const issues = validate(payload);
    if (issues.length) {
      checks.push(check("validate", "fail", "The API would reject these values; nothing was sent."));
      result.issues = issues;
      finish(result, secrets);
    }
    const after = applyPatch(stored, payload);
    if (deepEqual(after, stored)) {
      checks.push(check("unchanged", "pass", "The stored theme already holds this."));
      result.ok = true;
      result.changed = false;
      finish(result, secrets);
    }
    const rest = Object.keys(payload).filter((k) => k !== "components");
    const pick = (t) => Object.fromEntries(rest.map((k) => [k, t[k]]));
    result.changes = [...changes(pick(stored), pick(after)), ...blockChanges];
    result.blocks = blocks;
    result.payload = payload;
    if (!flags.confirmed) {
      result.ok = true;
      result.changed = false;
      result.next = "Show the user `changes` as a table (path, from, to); from null means no stored value, so the POS used its bundled default. For each entry of `blocks`, say the whole block is sent and its `keeps.surfaces` are resent unchanged. List `alsoSets`: rules that set the same property on the same surface (a state, a child or a variant), which win there; ask whether to change them too, by adding them to the fragment. Then use the AskUserQuestion tool to get an explicit yes and run the same command with --confirmed.";
    } else {
      result.backupBefore = backupBefore(stored, "before-patch");
      result.request = backup(payload, "patch-request");
      await api.call("PATCH", at, payload);
      const read = await readTheme(at);
      result.backupAfter = backup(read, "after-patch");
      result.changed = true;
      checks.push(readBack(differences(payload, read), "the plan"));
      result.ok = true;
      result.next = `${RELOAD} ${undo(stored, "undo")}`;
    }
  } else if (command === "restore") {
    const issues = validate(saved);
    if (issues.length) {
      checks.push(check("validate", "fail", "The API would reject these values; nothing was sent."));
      result.issues = issues;
      finish(result, secrets);
    }
    if (deepEqual(saved, stored)) {
      checks.push(check("unchanged", "pass", "The stored theme already is this file."));
      result.ok = true;
      result.changed = false;
      finish(result, secrets);
    }
    const names = (t) => Object.keys(t.components ?? {});
    const all = changes(stored, saved);
    result.plan = {
      file: path.resolve(flags.file),
      // A PUT unsets every field the file leaves out; the POS then uses the bundled default.
      unset: Object.keys(stored).filter((k) => !(k in saved)),
      componentsDropped: names(stored).filter((n) => !(n in (saved.components ?? {}))),
      componentsAdded: names(saved).filter((n) => !(n in (stored.components ?? {}))),
      componentsChanged: names(saved).filter((n) => n in (stored.components ?? {}) && !deepEqual(stored.components[n], saved.components[n])),
      changeCount: all.length,
      changes: all.filter((c) => !c.path.startsWith("components ›")).slice(0, 40),
    };
    if (!flags.confirmed) {
      result.ok = true;
      result.changed = false;
      result.next = "Show the user `plan`: a PUT replaces the whole theme, and every field in `unset` and block in `componentsDropped` goes back to the bundled default. Use the AskUserQuestion tool to get an explicit yes, then run the same command with --confirmed.";
    } else {
      result.backupBefore = backupBefore(stored, "before-restore");
      result.request = backup(saved, "restore-request");
      await api.call("PUT", at, saved);
      const read = await readTheme(at);
      result.backupAfter = backup(read, "after-restore");
      result.changed = true;
      checks.push(deepEqual(read, saved) ? check("saved", "pass", "The theme read back is the file.") : readBack(changes(saved, read).map((c) => c.path), "the file"));
      result.ok = true;
      result.next = `${RELOAD} ${undo(stored, "go back")}`;
    }
  }
} catch (err) {
  checks.push(check("request", "fail", err.message));
  if (Array.isArray(err.body?.errors)) result.apiErrors = err.body.errors.map(({ path: p, message }) => ({ path: p, message }));
  if (err.status === 401 || err.status === 403) Object.assign(result, instoreSignIn(projectKey));
}

finish(result, secrets);
