#!/usr/bin/env node
// Registers InStore external modules on the signed-in tenant, assigns them to
// locations, and puts Custom pages in the POS menu, through the InStore API
// ({api}/{projectKey}/instore-tenants/{tenantId}/...). Needs the session from
// instore-login.mjs, like the other InStore scripts.
//
//   list        the tenant's external module records
//   create      one external module record
//   delete      one record
//   assign      assign a record to a location
//   unassign    remove a record's assignment from a location
//   nav-set     add or update the menu item of a Custom record
//   nav-remove  remove the menu item of a Custom record
//
// Every command but list prints a plan and changes nothing without --confirmed.
// The confirmed run reads the records again, so it never acts on a stale plan. The API
// serves no read of the tenant's stored menu items: nav-set sends add, and update when
// add is refused, and the API itself refuses a taken position.
// The token is never printed.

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
} from "./lib/ctp.mjs";
import { InstoreApi } from "./lib/tenant.mjs";
import { allLocations } from "./lib/locations.mjs";

const TYPES = ["Cart", "Catalog", "Custom", "Customer", "LookupCustomer", "SearchTransaction", "SuspendedCarts"];

// Routes the POS serves itself: a Custom page's mainPath must avoid them.
const RESERVED_PATHS = [
  "auth", "bankdeposit", "callback", "cart", "cashaudit", "cashcount", "checkout", "customer",
  "deviceregistration", "home", "login", "payin", "payment", "payout", "refund", "reprintpayment",
  "reprintrefund", "safedeposit", "suspended", "transferin", "transferout",
];

const USAGE = `Usage: node scripts/instore-external-modules.mjs <command> --project-key <key> [options]

Commands:
  list        The tenant's external module records.
  create      Register a record: --key, --url, --type, --scope, --module; Custom also
              --main-path and --names.
  delete      Delete the record --module-id.
  assign      Assign the record --module-id to the location --location-id.
  unassign    Remove that assignment.
  nav-set     Add the menu item of the Custom record --module-id: --position,
              --display-hint, --names, --permissions. When it exists and its stored
              restrictions are unknown, it stops; --replace sends the update instead.
  nav-remove  Remove the menu item of the Custom record --module-id.

Options:
  --project-key <key>      The commercetools Project key (default: PROJECT_KEY or CTP_PROJECT_KEY);
                           selects the session instore-login.mjs stored.
  --key <key>              create: the record's key.
  --url <url>              create: the remote's remoteEntry.js URL.
  --type <type>            create: ${TYPES.join(", ")}.
  --scope <name>           create: the remote's Module Federation name.
  --module <./Name>        create: the exposes key, such as ./PickPackApp.
  --main-path <path>       create, Custom: the route the POS serves the page under (letters and digits).
  --names <json>           create (Custom) and nav-set: the localized label, such as
                           '{"en-US":"Pick & Pack","de-DE":"Kommissionieren"}'.
  --default                create: the record applies to every workstation without its own
                           assignment. Left out: it applies only where it is assigned.
  --module-id <id|key>     delete, assign, unassign, nav-set, nav-remove: the record, by id or key.
  --location-id <key>      assign, unassign: the location, by its locationId.
  --position <n>           nav-set: whole number from 1, not taken by another menu item.
  --display-hint <icon>    nav-set: a Material UI icon name, such as Inventory (default: Extension).
  --permissions <list>     nav-set: comma-separated (default: any). Required with --replace.
  --replace                nav-set: replace the existing item, permissions and parameters
                           included, with the payload sent (an update, no add).
  --region <region>        The Project's region. Used only to print the sign-in command
                           when no InStore session is stored yet.
  --confirmed              The user saw the plan and said yes. Without it nothing changes.

Prints one JSON object. Exit 0: done. Exit 1: a check failed. Exit 2: bad arguments.`;

const COMMANDS = ["list", "create", "delete", "assign", "unassign", "nav-set", "nav-remove"];
let flags;
let command;
try {
  const parsed = parseFlags(process.argv.slice(2), {
    values: [
      "project-key", "key", "url", "type", "scope", "module", "main-path", "names", "module-id",
      "location-id", "position", "display-hint", "permissions", "region",
    ],
    booleans: ["default", "confirmed", "replace", "help"],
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

function parseNames(raw) {
  if (raw === undefined) return undefined;
  let names;
  try {
    names = JSON.parse(raw);
  } catch {
    usageExit('--names takes a JSON object of locale to label, such as \'{"en-US":"Pick & Pack"}\'.', USAGE);
  }
  if (!names || typeof names !== "object" || Array.isArray(names) || !Object.keys(names).length
    || Object.values(names).some((v) => typeof v !== "string" || !v.trim())) {
    usageExit("--names needs at least one locale with a non-empty label.", USAGE);
  }
  return names;
}
const names = parseNames(flags.names);
const needs = {
  create: ["key", "url", "type", "scope", "module"],
  delete: ["module-id"],
  assign: ["module-id", "location-id"],
  unassign: ["module-id", "location-id"],
  "nav-set": ["module-id", "position"],
  "nav-remove": ["module-id"],
}[command] ?? [];
for (const f of needs) if (!flags[f]) usageExit(`${command} needs --${f}.`, USAGE);

const checks = [];
const result = { ok: false, stage: command, checks };
const secrets = [];

const { projectKey } = resolveTarget(flags);
if (!projectKey) usageExit("Pass --project-key.", USAGE);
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
  result.next = `Run instore-tenant.mjs list --project-key ${projectKey}, ask the user which tenant to change, and switch to it; then run this again.`;
  finish(result, secrets);
}
const tenantId = session.tenantId;
result.tenantId = tenantId;
const api = new InstoreApi({ apiUrl: session.hosts.api, token });

// The list envelopes are not pinned down: accept a bare array or a common wrapper.
function listOf(data, keys) {
  if (Array.isArray(data)) return data;
  for (const k of keys) if (Array.isArray(data?.[k])) return data[k];
  return [];
}
// Spellings the stored menu items may come under; GET /tenant uses snake_case for its own fields.
const NAV_FIELDS = ["navigationConfiguration", "navigationConfigurations", "navigation_configuration", "navigation_configurations"];
const navOf = (tenantResource) => listOf(tenantResource, NAV_FIELDS);
const summaryRecord = (m) => ({
  id: m.id, key: m.key, type: m.type, url: m.url, scope: m.scope, module: m.module,
  mainPath: m.mainPath ?? null, name: m.name ?? null, default: m.default ?? false,
});
const isLocal = (url) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(url ?? "");

function fail(id, detail, next) {
  checks.push(check(id, "fail", detail));
  if (next) result.next = next;
  finish(result, secrets);
}

try {
  const tenant = await api.tenant();
  result.tenant = `${tenant.tenant_label} (${tenant.tenant_name}, Tenant ID: ${tenantId})`;
  result.production = tenant.production ?? null;
  // The path takes the Project the tenant is connected to.
  const base = `/${encodeURIComponent(tenant?.ct_config?.project_key || projectKey)}/instore-tenants/${encodeURIComponent(tenantId)}`;

  const readRecords = async () => listOf(await api.call("GET", `${base}/external-modules`), ["results", "items", "data", "externalModules"]);
  // The InStore API serves no GET on the tenant resource (404). GET /tenant is the tenant record,
  // and a tenant without menu items has no navigation field there; the stored items are known
  // only when that record or a navigation update's response carries them.
  const hasNav = (o) => NAV_FIELDS.some((f) => Array.isArray(o?.[f]));
  const storedNav = hasNav(tenant) ? navOf(tenant) : null;
  const navFor = (list, id) => list?.find((n) => n.module === "Custom" && n.externalModuleId === id);
  const NAV_UNKNOWN = "The InStore API does not return the tenant's stored menu items, so they could not be checked.";
  // A navigation update; the stored list from its response, when it returns one.
  const sendNav = async (actions) => {
    const res = await api.call("POST", base, { actions });
    return hasNav(res) ? navOf(res) : null;
  };
  const findRecord = (records, idOrKey) => records.find((m) => m.id === idOrKey || m.key === idOrKey);
  const plan = (next) => {
    result.ok = true;
    result.changed = false;
    result.next = next;
    finish(result, secrets);
  };
  const askNext = (what) => `Show the user ${what}${result.production ? ", and that this tenant is a production tenant" : ""}. Use the AskUserQuestion tool to get their explicit yes, then run the same command with --confirmed.`;

  if (command === "list") {
    const records = await readRecords();
    result.externalModules = records.map(summaryRecord);
    if (storedNav) {
      result.navigation = storedNav.filter((n) => n.module === "Custom");
      result.usedPositions = storedNav.map((n) => n.position).filter((p) => p !== undefined).sort((a, b) => a - b);
    } else {
      checks.push(check("navigation", "warn", `${NAV_UNKNOWN} Ask the user which menu positions are in use when a position matters.`));
    }
    result.ok = true;
    result.next = "Show the user the records by key, type and url" + (storedNav ? ", and the Custom menu items with their position." : ".");
  } else if (command === "create") {
    const body = {
      key: flags.key, url: flags.url, type: flags.type, scope: flags.scope, module: flags.module,
      ...(flags.type === "Custom" ? { mainPath: flags["main-path"], name: names } : {}),
      default: Boolean(flags.default),
    };
    if (!TYPES.includes(body.type)) fail("input", `--type takes one of ${TYPES.join(", ")}.`);
    if (!/^https?:\/\/\S+\/remoteEntry\.js$/.test(body.url)) fail("input", "--url must end in /remoteEntry.js.");
    // The POS runs the remote's code: a hosted remote must be https, so it cannot be altered in
    // transit. Plain http is for a dev server on this machine only.
    if (!body.url.startsWith("https://") && !isLocal(body.url)) fail("input", "--url must be https://, except for a dev server on localhost, 127.0.0.1 or [::1].");
    if (!body.module.startsWith("./")) fail("input", "--module is the exposes key and starts with ./, such as ./PickPackApp.");
    const records = await readRecords();
    if (body.type === "Custom") {
      if (!body.mainPath || !/^[A-Za-z0-9]+$/.test(body.mainPath)) fail("input", "A Custom record needs --main-path of letters and digits.");
      if (RESERVED_PATHS.includes(body.mainPath.toLowerCase())) fail("input", `--main-path ${body.mainPath} is a route the POS serves itself. Reserved: ${RESERVED_PATHS.join(", ")}.`);
      if (!body.name) fail("input", "A Custom record needs --names.");
      const clash = records.find((m) => m.type === "Custom" && m.mainPath?.toLowerCase() === body.mainPath.toLowerCase() && m.key !== body.key);
      if (clash) fail("input", `The Custom record ${clash.key} already uses mainPath ${body.mainPath}.`);
    }
    const existing = records.find((m) => m.key === body.key);
    if (existing) {
      checks.push(check("exists", "pass", `The tenant already has the record ${body.key}. Nothing created.`));
      result.externalModule = summaryRecord(existing);
      plan(`Tell the user the key ${body.key} is taken and show the record. Delete it first, or create under another key.`);
    }
    result.externalModule = body;
    result.changes = [{ setting: "externalModule", from: null, to: `${body.key} (${body.type}) ${body.url}` }];
    if (body.default) {
      checks.push(check("scope", "warn", "default is true: every workstation of the tenant without its own assignment loads this record."
        + (isLocal(body.url) ? " Its URL is localhost, so each of them fetches its own device and loses the component." : "")));
    }
    if (!flags.confirmed) plan(askNext("`externalModule` and which workstations it reaches (default, or only where it is assigned)"));
    const saved = await api.call("POST", `${base}/external-modules`, body);
    result.changed = true;
    result.externalModule = saved ? summaryRecord(saved) : null;
    result.ok = Boolean(saved?.id);
    if (!result.ok) checks.push(check("saved", "fail", "The API returned no record id. Run list to see what the tenant holds."));
    result.next = body.type === "Custom"
      ? "Next: assign it to a test location, then give it a menu item with nav-set."
      : "Next: assign it to a test location, unless it is the tenant default.";
  } else {
    const records = await readRecords();
    const record = findRecord(records, flags["module-id"]);
    if (!record) fail("input", `The tenant has no external module record with id or key ${flags["module-id"]}.`, "Run list and show the user the records.");
    result.externalModule = summaryRecord(record);

    if (command === "delete") {
      if (!storedNav) checks.push(check("navigation", "warn", `${NAV_UNKNOWN} A menu item that still references the record blocks the delete; the API's error says so, and nav-remove clears it.`));
      if (navFor(storedNav, record.id)) {
        fail("navigation", `The menu item of ${record.key} still references it; the API refuses the delete.`,
          `Run nav-remove --module-id ${record.key} first (after the user's yes), then delete.`);
      }
      result.changes = [{ setting: "externalModule", from: `${record.key} (${record.type}) ${record.url}`, to: null }];
      if (!flags.confirmed) plan(askNext("the record to delete. Location assignments also block the delete; the API's error names them"));
      await api.call("DELETE", `${base}/external-modules/${encodeURIComponent(record.id)}`);
      result.changed = true;
      result.ok = !findRecord(await readRecords(), record.id);
      checks.push(result.ok ? check("deleted", "pass", `${record.key} is gone.`) : check("deleted", "fail", `${record.key} is still listed.`));
    } else if (command === "assign" || command === "unassign") {
      const location = (await allLocations(api, tenantId)).find((l) => l.key === flags["location-id"]);
      if (!location) fail("input", `The tenant has no location with locationId ${flags["location-id"]}.`, "Run instore-locations.mjs list and show the user the locations.");
      // The location update takes the location's record id, not its Location ID (as in payments.mjs).
      const locationRecordId = location.id ?? location._id ?? null;
      if (!locationRecordId) fail("input", `The tenant returned location ${location.key} without a record id.`);
      result.location = { locationId: location.key, id: locationRecordId, name: location.name };
      const action = command === "assign" ? "addExternalModuleAssignment" : "removeExternalModuleAssignment";
      result.request = { actions: [{ action, externalModuleId: record.id }] };
      result.changes = [{ setting: `location ${location.key}`, from: command === "assign" ? null : record.key, to: command === "assign" ? record.key : null }];
      if (isLocal(record.url) && command === "assign") {
        checks.push(check("scope", "warn", "The record's URL is localhost: only a browser on the developer's machine, with the dev server running, loads it at this location."));
      }
      if (!flags.confirmed) {
        plan(askNext(`the ${action} request for location ${location.key} (${location.name}). A location takes one module per type: if it has one already, the API refuses and the current one is unassigned first`));
      }
      await api.call("POST", `${base}/location/${encodeURIComponent(locationRecordId)}`, result.request);
      result.changed = true;
      result.ok = true;
      checks.push(check("sent", "pass", `${action} for ${record.key} at location ${location.key} was accepted.`));
    } else {
      if (record.type !== "Custom") fail("input", `${record.key} is a ${record.type} record. Only Custom records get a menu item.`);
      const current = navFor(storedNav, record.id) ?? null;
      if (!storedNav) checks.push(check("navigation", "warn", NAV_UNKNOWN));
      if (command === "nav-remove") {
        if (storedNav && !current) {
          checks.push(check("absent", "pass", `${record.key} has no menu item. Nothing to remove.`));
          plan("Tell the user there is no menu item to remove.");
        }
        result.request = { actions: [{ action: "removeNavigationConfiguration", navigationConfiguration: { module: "Custom", externalModuleId: record.id } }] };
        result.changes = [{ setting: "navigation", from: current ?? `the menu item of ${record.key}`, to: null }];
        if (!flags.confirmed) plan(askNext("the menu item to remove; the change reaches every store of the tenant"));
        const after = await sendNav(result.request.actions);
        result.changed = true;
        result.ok = !after || !navFor(after, record.id);
        checks.push(result.ok
          ? check("sent", "pass", `removeNavigationConfiguration for ${record.key} was accepted.`)
          : check("saved", "fail", `The tenant still returns the menu item of ${record.key}.`));
      } else {
        const position = Number(flags.position);
        if (!Number.isInteger(position) || position < 1) fail("input", "--position takes a whole number from 1.");
        const taken = storedNav?.find((n) => n.position === position && !(n.module === "Custom" && n.externalModuleId === record.id));
        if (taken) {
          fail("input", `Position ${position} is taken by ${taken.module}${taken.externalModuleId ? ` ${taken.externalModuleId}` : ""}.`,
            `Used positions: ${storedNav.map((n) => n.position).sort((a, b) => a - b).join(", ")}. Ask the user for a free one.`);
        }
        const label = names ?? current?.name ?? record.name;
        if (!label) fail("input", "Pass --names: the record has no name to use as the label.");
        const item = {
          module: "Custom",
          externalModuleId: record.id,
          name: label,
          displayHint: flags["display-hint"] ?? current?.displayHint ?? "Extension",
          position,
          permissions: flags.permissions ? flags.permissions.split(",").map((p) => p.trim()).filter(Boolean) : current?.permissions ?? ["any"],
          parameters: current?.parameters ?? [],
        };
        // Adding an item that exists fails. When the stored items are unknown, an update would
        // overwrite restrictions nobody has seen, so it is sent only under --replace, with the
        // permissions passed explicitly. --replace sends the update itself: no add first, so an
        // unrelated refusal is never retried as an update.
        const replace = Boolean(flags.replace);
        if (replace && !current && !flags.permissions) {
          fail("input", "--replace needs --permissions: the stored permissions are unknown, and the update replaces them.");
        }
        const first = current || replace ? "updateNavigationConfiguration" : "addNavigationConfiguration";
        result.request = { actions: [{ action: first, navigationConfiguration: item }] };
        result.changes = [{
          setting: "navigation",
          from: current ?? (storedNav ? null : replace ? "(unknown: replaced, permissions and parameters included)" : "(unknown: add; stops if the API refuses it)"),
          to: item,
        }];
        if (position === 1) checks.push(check("position", "warn", "Position 1 is the page the POS opens after sign-in."));
        if (!storedNav) checks.push(check("position", "warn", `Position ${position} could not be checked against the stored items; the API refuses a taken one.`));
        if (!flags.confirmed) plan(askNext("the menu item (label, icon, position); the change reaches every store of the tenant"));
        let after;
        try {
          after = await sendNav(result.request.actions);
        } catch (err) {
          if (first !== "addNavigationConfiguration" || err.status === 401 || err.status === 403 || !(err.status >= 400 && err.status < 500)) throw err;
          result.changed = false;
          if (Array.isArray(err.body?.errors)) result.errors = err.body.errors;
          fail("refused", `addNavigationConfiguration was refused (${err.message}). Nothing changed.`,
            "Show the user the API's error. Only if it says the menu item already exists: tell them an update replaces its permissions and parameters (any restriction to certain Store Roles is lost unless passed again), ask which permissions it should have, and after their explicit yes run the same command with --permissions <list> --replace --confirmed. Otherwise fix what the error names, such as a taken position, and run it again.");
        }
        const saved = navFor(after, record.id);
        result.changed = true;
        result.navigation = saved ?? null;
        result.ok = !after || Boolean(saved && saved.position === position);
        checks.push(result.ok
          ? check("sent", "pass", `${result.request.actions[0].action} for ${record.key} was accepted${saved ? " and returned as sent" : ""}.`)
          : check("saved", "fail", "The tenant does not return the menu item as sent."));
      }
    }
  }
} catch (err) {
  checks.push(check("request", "fail", err.message));
  if (Array.isArray(err.body?.errors)) result.errors = err.body.errors;
  if (err.status === 401 || err.status === 403) Object.assign(result, instoreSignIn(projectKey));
}

finish(result, secrets);
