#!/usr/bin/env node
// Adds payment methods to the InStore POS of a tenant, in the order the
// InStore API needs: payment processors, then payment options that use them,
// then the options' assignment to locations (and optionally workstations).
//
//   locations  lists the tenant's locations with their Location ID and id
//   init       writes a payments file to start from: one Cash processor and option
//   check      validates the payments file locally
//   plan       prints the requests apply would send, secrets masked
//   apply      with --confirmed, sends them and logs every response
//   postman    writes the same requests as a Postman collection and environment
//
// With the admin token, plan and apply read the tenant first: processors and
// options whose key exists are reused, not created again, and Location IDs
// are resolved to the location's id, which the assignment endpoint takes.
// Only `apply --confirmed` changes the tenant. API keys of payment services
// are read from files named in the payments file and redacted everywhere.

import fs from "node:fs";
import path from "node:path";

import {
  check,
  fetchWithTimeout,
  finish,
  INSTORE_TOKEN_HELP,
  instoreSignIn,
  instoreHosts,
  instoreToken,
  parseFlags,
  POS_REGIONS,
  readSecretFile,
  redact,
  resolveTarget,
  TENANT_ID,
  usageExit,
  UsageError,
  workFile,
  writePrivateFile,
} from "./lib/ctp.mjs";

const USAGE = `Usage: node scripts/payments.mjs <locations|init|check|plan|apply|postman> [options]

  locations  List the tenant's locations: name, Location ID, id.
  init     Write a payments file to start from: one Cash processor and option.
  check    Validate the payments file. Nothing is sent.
  plan     Print the requests apply sends, in order, secrets masked.
  apply    With --confirmed, send them. Without it, the same as plan.
  postman  Write the requests as a Postman collection and environment.

Options:
  --project-key <key>          The commercetools Project key (default: PROJECT_KEY or CTP_PROJECT_KEY).
  --region <region>            Region as in api.{region}.commercetools.com (default: from API_URL
                               or CTP_API_URL).
  --tenant-id <id>             InStore tenant ID (Environment > Integration Settings).
  --file <path>                The payments file
                               (default: ./.commercetools-instore/<projectKey>/payments.json).
  --location-id <id>           init: assign the Cash option to this location
                               (its Location ID, as the locations list shows it).
  --replace                    init: overwrite an existing payments file.
  --confirmed                  apply: send the requests. Only after the user approved the plan.

Prints one JSON object. Exit 0: done. Exit 1: a check or request failed. Exit 2: bad arguments.`;

const COMMANDS = ["locations", "init", "check", "plan", "apply", "postman"];

// Processor types, the payment option method each one takes, and what its
// integrationConfiguration needs. Source: Build InStore payment components.
const PROCESSOR_TYPES = {
  Cash: { method: "Cash" },
  BankCard: { method: "Credit", url: true, apiKey: true },
  GiftCard: { method: "GiftCard", url: true, apiKey: true },
  Wallet: { method: "Wallet", url: true, apiKey: true },
  PayOnAccount: { method: "PayOnAccount", url: true, apiKey: true },
  Adyen: { method: "Credit", apiKey: true },
  Custom: { method: "Custom", url: true },
};
// Fields every BankCard (card) processor carries, next to its url and apiKeyFile.
const BANK_CARD_FIELDS = ["timeout", "connectionTimeout", "setupSteps", "delegatePaymentCreation", "allowCancel"];
const ENUMS = {
  setupSteps: ["Initialization", "Connection"],
  enableFields: ["PaymentAccountIDs", "PurchaseOrder", "CompanyName", "AuthorizedPurchaser"],
  cardNumberMethod: ["Requested", "Manual", "Injected"],
  cardBalanceMethod: ["Requested", "Injected"],
  accountMethod: ["Cart"],
  environment: ["test", "live"],
  paymentModes: ["Online", "Offline"],
  allowedOperations: ["Sale"],
};
// Database IDs of locations, workstations, processors and options. An
// assignment may name a location by its Location ID instead (the one entered
// on the InStore Center form); it is resolved through the locations list.
const OBJECT_ID = /^[0-9a-f]{24}$/;
// Fields of a location record that may hold its Location ID. The list
// response is not documented, so several spellings are accepted.
const LOCATION_ID_FIELDS = ["location_id", "locationId", "external_id", "externalId", "code", "key"];
const LOCATION_NAME_FIELDS = ["location_name", "locationName", "name", "label"];

let flags;
let command;
try {
  const parsed = parseFlags(process.argv.slice(2), {
    values: ["project-key", "region", "tenant-id", "file", "location-id"],
    booleans: ["replace", "confirmed", "help"],
  });
  flags = parsed.flags;
  if (flags.help) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(0);
  }
  command = parsed.positional[0];
  if (!COMMANDS.includes(command)) throw new UsageError(`First argument must be one of ${COMMANDS.join(", ")}`);
  const target = resolveTarget(flags);
  if (!target.projectKey || !target.region) throw new UsageError(`${command} needs --project-key and --region`);
  if (["locations", "plan", "apply", "postman"].includes(command) && !flags["tenant-id"]) throw new UsageError(`${command} needs --tenant-id`);
} catch (err) {
  if (err instanceof UsageError) usageExit(err.message, USAGE);
  throw err;
}

const checks = [];
const result = { ok: false, stage: command, checks };
const secrets = [];

const { projectKey, region } = resolveTarget(flags);
const hosts = instoreHosts(region, { projectKey });
if (!hosts) {
  checks.push(check("region", "fail", `InStore is not hosted in ${region}. Hosted regions: ${POS_REGIONS.join(", ")}.`));
  finish(result, secrets);
}
const tenantId = flags["tenant-id"];
if (tenantId && !TENANT_ID.test(tenantId)) {
  checks.push(check("tenant-id", "fail", `${tenantId} is not a tenant ID. It has 16 characters in four groups, like 1971-6e97-2631-13cd, and is shown on Environment > Integration Settings.`));
  finish(result, secrets);
}
const filePath = flags.file ? path.resolve(flags.file) : workFile(projectKey, "payments.json");
const fileDir = path.dirname(filePath);
const baseUrl = tenantId ? `${hosts.api}/${projectKey}/instore-tenants/${tenantId}` : null;
const locationsUrl = tenantId ? `${hosts.api}/${tenantId}/locations` : null;
result.file = filePath;

// --- locations -------------------------------------------------------------------

if (command === "locations") {
  const token = adminToken(true);
  const records = await getList(token, locationsUrl, "locations");
  result.locations = records.map((r) => ({
    name: pick(r, LOCATION_NAME_FIELDS) ?? null,
    locationId: pick(r, LOCATION_ID_FIELDS) ?? null,
    databaseId: recordId(r),
    ...(r.status ? { status: r.status } : {}),
  }));
  if (records.length && result.locations.every((l) => !l.locationId)) {
    result.recordFields = Object.keys(records[0]);
    checks.push(check("locations", "warn", "No known field holds the Location ID; recordFields lists the fields of a location record."));
  }
  checks.push(check("locations", "pass", `${records.length} locations`));
  result.ok = true;
  result.next = "Show locations by Location ID and name. An assignment takes the Location ID.";
  finish(result, secrets);
}

// --- init ----------------------------------------------------------------------

if (command === "init") {
  if (fs.existsSync(filePath) && !flags.replace) {
    checks.push(check("payments-file", "fail", `${filePath} exists. Use the AskUserQuestion tool to ask whether the user wants it rewritten, and only then rerun with --replace.`));
    finish(result, secrets);
  }
  const starter = {
    processors: [
      { key: "processor-cash", name: { "en-US": "Cash" }, description: { "en-US": "Pay with cash" }, integrationConfiguration: { type: "Cash" } },
    ],
    options: [
      {
        key: "option-cash",
        processor: "processor-cash",
        method: "Cash",
        name: { "en-US": "Cash" },
        description: { "en-US": "Pay with cash" },
        tenderTypeLabel: "Cash",
        displayHint: "BuildOutlined",
        allowSplit: true,
        allowRepeat: true,
        minCentAmount: 0,
        maxCentAmount: 0,
        default: false,
        paymentModes: ["Online"],
        allowedOperations: ["Sale"],
      },
    ],
    assignments: [{ location: flags["location-id"] ?? "<location id>", options: ["option-cash"] }],
  };
  writePrivateFile(filePath, `${JSON.stringify(starter, null, 2)}\n`);
  if (!flags["location-id"]) {
    checks.push(check("assignment-target", "warn", "The assignment has a placeholder: the user replaces <location id> with the location's Location ID, as the InStore Center shows it."));
  }
  result.ok = true;
  result.next =
    `Wrote ${filePath}. Edit it with the user: one processor per payment service, one option per button the colleagues see, and the locations that show them. ` +
    "API keys of payment services go into separate files, named with apiKeyFile; never write a key into the payments file. Then run check.";
  finish(result, secrets);
}

// --- check / plan / apply / postman ----------------------------------------------

const payments = readPayments();
validate(payments);
if (checks.some((c) => c.status === "fail")) {
  result.next = "Fix the payments file and run check again.";
  finish(result, secrets);
}

if (command === "check") {
  result.ok = true;
  result.next = "Run plan with --tenant-id to see the requests.";
  finish(result, secrets);
}

// What exists on the tenant, by key, and Location IDs resolved to the locations' ids.
const known = { processors: {}, options: {}, locations: {} };
const token = command === "apply" && flags.confirmed ? adminToken(true) : command === "plan" ? adminToken(false) : null;
if (token) await readTenant(token);
else if (command === "plan") {
  checks.push(check("tenant-lookup", "warn", "Planned without the admin token: processors and options are shown as created even if their keys exist, and Location IDs are not resolved. The user signs in with login.command to plan against the tenant."));
  result.login = instoreSignIn(projectKey, { region }).login;
}
const requests = buildRequests(payments);
result.requests = requests.map(display);

if (command === "postman") {
  writePostman(payments);
  finish(result, secrets);
}

if (command === "plan" || !flags.confirmed) {
  const unresolved = unresolvedLocations();
  if (token && unresolved.length) {
    checks.push(check("assignment-target", "fail", `No location with Location ID ${unresolved.join(", ")} on this tenant. Run locations to see them.`));
    finish(result, secrets);
  }
  result.ok = true;
  result.next = requests.length
    ? "Show requests to the user in order. Processors and options are created on the tenant; each option assignment adds that option to the location or workstation; the order of the options does not matter. Use the AskUserQuestion tool to get their explicit yes, then run apply with --confirmed and the InStore Center admin token."
    : "Nothing to send: every processor and option exists, and there are no assignments.";
  finish(result, secrets);
}

await apply(requests);

// --- helpers ----------------------------------------------------------------------

function readPayments() {
  if (!fs.existsSync(filePath)) {
    checks.push(check("payments-file", "fail", `${filePath} does not exist. Run init first.`));
    finish(result, secrets);
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    checks.push(check("payments-file", "fail", `${filePath} is not valid JSON: ${err.message}`));
    finish(result, secrets);
  }
}

function fail(id, detail) {
  checks.push(check(id, "fail", detail));
}

function validate(p) {
  const before = checks.length;
  const processors = p.processors ?? [];
  const options = p.options ?? [];
  const assignments = p.assignments ?? [];
  const processorKeys = new Map();
  for (const [i, pr] of processors.entries()) {
    const at = `processors[${i}]${pr.key ? ` (${pr.key})` : ""}`;
    if (!pr.key) fail("processor-key", `${at}: key is required and must be unique across the tenant's processors.`);
    else if (processorKeys.has(pr.key)) fail("processor-key", `${at}: key ${pr.key} is used twice.`);
    if (!isLocalized(pr.name)) fail("processor-name", `${at}: name must be a localized object like {"en-US": "Cash"}.`);
    if (!isLocalized(pr.description)) fail("processor-description", `${at}: description is required: a localized object like {"en-US": "Pay with cash"}.`);
    const ic = pr.integrationConfiguration ?? {};
    const spec = PROCESSOR_TYPES[ic.type];
    if (!spec) {
      fail("processor-type", `${at}: integrationConfiguration.type must be one of ${Object.keys(PROCESSOR_TYPES).join(", ")}.`);
      continue;
    }
    processorKeys.set(pr.key, ic.type);
    if (spec.url && !/^https:\/\//.test(ic.url ?? "")) fail("processor-url", `${at}: ${ic.type} needs integrationConfiguration.url, the https URL of the payment service${ic.type === "Custom" ? "'s remoteEntry.js" : ""}.`);
    if (ic.type === "Custom" && !ic.module) fail("processor-module", `${at}: Custom needs integrationConfiguration.module, the exposed module key such as ./Component.`);
    if (ic.type === "Adyen" && (!ENUMS.environment.includes(ic.environment) || !ic.merchantId)) {
      fail("processor-adyen", `${at}: Adyen needs environment (test or live) and merchantId, the Adyen merchant account.`);
    }
    if ("apiKey" in ic) {
      fail("processor-api-key", `${at}: the API key is written into the payments file. The user moves it into a file of its own and names that file in integrationConfiguration.apiKeyFile.`);
    } else if (ic.apiKeyFile) {
      const keyFile = path.resolve(fileDir, ic.apiKeyFile);
      if (!fs.existsSync(keyFile)) fail("processor-api-key", `${at}: apiKeyFile ${keyFile} does not exist.`);
    } else if (spec.apiKey) {
      fail("processor-api-key", `${at}: ${ic.type} needs an API key: the user saves it in a file and names it in integrationConfiguration.apiKeyFile (relative to the payments file).`);
    }
    for (const field of ["setupSteps", "enableFields"]) {
      if (ic[field] !== undefined && !(Array.isArray(ic[field]) && ic[field].every((v) => ENUMS[field].includes(v)))) {
        fail("processor-config", `${at}: ${field} takes values from ${ENUMS[field].join(", ")}.`);
      }
    }
    for (const field of ["cardNumberMethod", "cardBalanceMethod", "accountMethod"]) {
      if (ic[field] !== undefined && !ENUMS[field].includes(ic[field])) fail("processor-config", `${at}: ${field} must be one of ${ENUMS[field].join(", ")}.`);
    }
    if (ic.type === "GiftCard" && (!ic.cardNumberMethod || !ic.cardBalanceMethod)) {
      fail("processor-config", `${at}: GiftCard needs cardNumberMethod and cardBalanceMethod.`);
    }
    if (ic.type === "BankCard") {
      const missing = BANK_CARD_FIELDS.filter((field) => ic[field] === undefined);
      if (missing.length) fail("processor-config", `${at}: BankCard needs ${missing.join(", ")}. Card processors take timeout and connectionTimeout (15000), setupSteps (["Initialization", "Connection"]), delegatePaymentCreation (false) and allowCancel (false).`);
    }
  }

  const optionKeys = new Set();
  for (const [i, op] of options.entries()) {
    const at = `options[${i}]${op.key ? ` (${op.key})` : ""}`;
    if (!op.key) fail("option-key", `${at}: key is required and must be unique across the tenant's payment options.`);
    else if (optionKeys.has(op.key)) fail("option-key", `${at}: key ${op.key} is used twice.`);
    optionKeys.add(op.key);
    if (!isLocalized(op.name)) fail("option-name", `${at}: name, the label of the POS button, must be a localized object with a value for each store locale.`);
    if (!isLocalized(op.description)) fail("option-description", `${at}: description is required: a localized object like {"en-US": "Pay with cash"}.`);
    let type = null;
    if (op.processor) {
      type = processorKeys.get(op.processor);
      if (!type) fail("option-processor", `${at}: processor ${op.processor} is not a processor key in this file.`);
    } else if (!op.paymentProcessorId) {
      fail("option-processor", `${at}: set processor to a processor key from this file, or paymentProcessorId to the ID of an existing processor.`);
    }
    if (type && op.method !== PROCESSOR_TYPES[type].method) {
      fail("option-method", `${at}: a ${type} processor takes method ${PROCESSOR_TYPES[type].method}, not ${op.method ?? "nothing"}.`);
    } else if (!type && !Object.values(PROCESSOR_TYPES).some((s) => s.method === op.method)) {
      fail("option-method", `${at}: method must be one of Cash, Credit, PayOnAccount, Wallet, GiftCard, Custom.`);
    }
    if (op.default === true && !(typeof op.sortOrder === "number" && op.sortOrder >= 0 && op.sortOrder <= 1)) {
      fail("option-sort-order", `${at}: default true needs sortOrder, a number from 0 to 1 that places the button.`);
    }
    for (const field of ["minCentAmount", "maxCentAmount"]) {
      if (op[field] !== undefined && !(Number.isInteger(op[field]) && op[field] >= 0)) fail("option-amount", `${at}: ${field} is a whole number of cents, like 500 for 5.00.`);
    }
    for (const field of ["paymentModes", "allowedOperations"]) {
      if (!Array.isArray(op[field]) || !op[field].length || !op[field].every((v) => ENUMS[field].includes(v))) {
        fail("option-config", `${at}: ${field} must be a non-empty list from ${ENUMS[field].join(", ")}.`);
      }
    }
    if (op.paymentModes?.includes("Offline") && op.method !== "Cash") fail("option-config", `${at}: only Cash options work Offline.`);
  }

  for (const [i, as] of assignments.entries()) {
    const at = `assignments[${i}]`;
    const target = as.location ?? as.workstation;
    if (!target || (as.location && as.workstation)) {
      fail("assignment-target", `${at}: set either location or workstation.`);
    } else if (as.workstation && !OBJECT_ID.test(target)) {
      fail("assignment-target", `${at}: ${target} is not a workstation ID. It is the 24-character database ID, like 683ec8c5f71306095b351b14.`);
    } else if (as.location && !/^[A-Za-z0-9_-]+$/.test(target)) {
      fail("assignment-target", `${at}: ${target} is not a Location ID: those have no spaces or special characters. Use the Location ID entered on the location's form, or run locations.`);
    }
    if (!Array.isArray(as.options) || !as.options.length) {
      fail("assignment-options", `${at}: options lists the option keys (or existing option IDs) in button order, top first.`);
    } else {
      for (const o of as.options) if (!optionKeys.has(o) && !OBJECT_ID.test(o)) fail("assignment-options", `${at}: ${o} is not an option key in this file or an option ID.`);
    }
  }
  if (!options.length && !assignments.length && !processors.length) fail("payments-file", "The payments file has no processors, options or assignments.");
  if (checks.length === before) {
    checks.push(check("payments-file", "pass", `${processors.length} processors, ${options.length} options, ${assignments.length} assignments`));
  }
}

function isLocalized(v) {
  return v && typeof v === "object" && !Array.isArray(v) && Object.values(v).some((s) => typeof s === "string" && s);
}

function adminToken(required) {
  let t;
  try {
    t = instoreToken(projectKey);
  } catch (err) {
    if (err instanceof UsageError) usageExit(err.message, USAGE);
    throw err;
  }
  if (!t && required) {
    checks.push(check("instore-token", "fail", INSTORE_TOKEN_HELP));
    Object.assign(result, instoreSignIn(projectKey, { region }));
    finish(result, secrets);
  }
  if (t) secrets.push(t);
  return t;
}

async function getList(t, url, what) {
  const res = await fetchWithTimeout(fetch, url, { headers: { token: t } }).catch((err) => ({ status: 0, json: async () => err.message }));
  const body = await res.json().catch(() => null);
  if (res.status !== 200) {
    const hint = res.status === 401 || res.status === 403 ? " The InStore token expired, or is for another tenant: the user signs in again with login.command, then instore-tenant.mjs switch picks this tenant if list shows another one." : "";
    if (hint) Object.assign(result, instoreSignIn(projectKey, { region }));
    checks.push(check(what, "fail", `Reading ${what} returned HTTP ${res.status}.${hint}`));
    finish(result, secrets);
  }
  return Array.isArray(body) ? body : (body?.results ?? body?.data ?? body?.items ?? []);
}

// Function declarations, not consts: the top-level code above calls them.
function pick(r, fields) {
  return fields.map((f) => r?.[f]).find((v) => typeof v === "string" && v);
}

function recordId(r) {
  return r?.id ?? r?._id ?? null;
}

// Reads the tenant's processors and options (and its locations, when an
// assignment names a Location ID), so keys that exist are reused.
async function readTenant(t) {
  for (const [kind, p] of [["processors", "/payment-processors"], ["options", "/payment-options"]]) {
    for (const r of await getList(t, `${baseUrl}${p}`, `payment ${kind}`)) if (r.key) known[kind][r.key] = recordId(r);
  }
  const byLocationId = (payments.assignments ?? []).filter((a) => a.location && !OBJECT_ID.test(a.location));
  if (byLocationId.length) {
    for (const r of await getList(t, locationsUrl, "locations")) {
      for (const f of LOCATION_ID_FIELDS) if (typeof r[f] === "string") known.locations[r[f]] ??= recordId(r);
    }
  }
  checks.push(check("tenant-lookup", "pass", `${Object.keys(known.processors).length} processors and ${Object.keys(known.options).length} options on the tenant`));
}

function unresolvedLocations() {
  return (payments.assignments ?? []).filter((a) => a.location && !OBJECT_ID.test(a.location) && !known.locations[a.location]).map((a) => a.location);
}

function buildRequests(p) {
  const out = [];
  for (const pr of p.processors ?? []) {
    if (known.processors[pr.key]) {
      checks.push(check("processor-exists", "warn", `Processor ${pr.key} exists on the tenant as ${known.processors[pr.key]} and is reused. Changes to it in the file are not sent.`));
      continue;
    }
    const { apiKeyFile, ...ic } = pr.integrationConfiguration;
    const body = { ...pr, integrationConfiguration: ic };
    if (apiKeyFile) {
      ic.apiKey = readSecretFile(path.resolve(fileDir, apiKeyFile), "apiKeyFile");
      secrets.push(ic.apiKey);
    }
    out.push({ step: "processor", key: pr.key, method: "POST", path: "/payment-processors", body, apiKey: Boolean(apiKeyFile) });
  }
  for (const op of p.options ?? []) {
    if (known.options[op.key]) {
      checks.push(check("option-exists", "warn", `Option ${op.key} exists on the tenant as ${known.options[op.key]} and is reused. Changes to it in the file are not sent.`));
      continue;
    }
    const { processor, ...rest } = op;
    out.push({ step: "option", key: op.key, method: "POST", path: "/payment-options", body: rest, processor });
  }
  // One request per option: addPaymentOptionAssignment adds that option to the target.
  for (const as of p.assignments ?? []) {
    const kind = as.location ? "location" : "workstation";
    for (const option of as.options) {
      out.push({ step: "assignment", key: `${kind} ${as.location ?? as.workstation} ${option}`, method: "POST", kind, target: as.location ?? as.workstation, options: [option] });
    }
  }
  return out;
}

// The request as shown to the user: IDs not yet known stay placeholders.
function display(r) {
  const body = materialize(r, (kind, key) => `<id of ${kind} ${key}>`);
  if (r.apiKey) body.integrationConfiguration = { ...body.integrationConfiguration, apiKey: "***" };
  return { step: r.step, key: r.key, method: r.method, url: `${baseUrl}${pathOf(r, (id) => `<id of location ${id}>`)}`, body };
}

// Assignments go to the location's id from the locations list; its Location ID (key) is resolved to it.
function pathOf(r, unresolved) {
  if (r.step !== "assignment") return r.path;
  const id = OBJECT_ID.test(r.target) ? r.target : (known.locations[r.target] ?? unresolved(r.target));
  return `/${r.kind}/${id}`;
}

function materialize(r, idOf) {
  if (r.step === "processor") return structuredClone(r.body);
  if (r.step === "option") {
    return r.processor ? { ...r.body, paymentProcessorId: known.processors[r.processor] ?? idOf("processor", r.processor) } : { ...r.body };
  }
  const ids = r.options.map((o) => known.options[o] ?? (OBJECT_ID.test(o) && !(payments.options ?? []).some((x) => x.key === o) ? o : idOf("option", o)));
  return { actions: ids.map((paymentOptionId) => ({ action: "addPaymentOptionAssignment", paymentOptionId })) };
}

async function apply(reqs) {
  const unresolved = unresolvedLocations();
  if (unresolved.length) {
    checks.push(check("assignment-target", "fail", `No location with Location ID ${unresolved.join(", ")} on this tenant; nothing was sent. Run locations to see them.`));
    finish(result, secrets);
  }
  const log = [];
  const logPath = workFile(projectKey, path.join("payments-log", `${tenantId}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`));
  result.log = logPath;
  for (const r of reqs) {
    const body = materialize(r, () => null);
    const res = await fetchWithTimeout(fetch, `${baseUrl}${pathOf(r)}`, {
      method: r.method,
      headers: { token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch((err) => ({ status: 0, text: async () => err.message }));
    const text = await res.text().catch(() => "");
    const response = tryJson(text);
    log.push({ request: display(r), response: { status: res.status, body: response } });
    if (res.status < 200 || res.status >= 300) {
      const hint =
        res.status === 401 || res.status === 403
          ? " The InStore token expired, or is for another tenant: the user signs in again with login.command, then instore-tenant.mjs switch picks this tenant if list shows another one."
          : res.status === 409 || /exist|duplicate|unique/i.test(text)
            ? " A resource with this key exists already: rerun apply, which reuses existing keys."
            : "";
      checks.push(check(r.step, "fail", `${r.method} for ${r.key} returned HTTP ${res.status}.${hint} Later requests were not sent; read response, fix, and run apply again: what was created is reused.`));
      result.response = { status: res.status, body: response };
      if (res.status === 401 || res.status === 403) Object.assign(result, instoreSignIn(projectKey, { region }));
      break;
    }
    if (r.step === "processor") known.processors[r.key] = recordId(response);
    if (r.step === "option") known.options[r.key] = recordId(response);
    checks.push(check(r.step, "pass", `${r.key}${response?.id ? ` → ${response.id}` : ""}`));
  }
  // Responses may echo the API key, so the log is redacted like stdout.
  writePrivateFile(logPath, `${redact(JSON.stringify(log, null, 2), secrets)}\n`);
  result.ids = { processors: known.processors, options: known.options };
  result.ok = !checks.some((c) => c.status === "fail");
  if (result.ok) {
    result.next = "The payment options show at checkout on the assigned locations. The user opens the POS for one of them and checks the buttons and their order. The log file holds every request and response: the InStore API keeps no history.";
  }
  finish(result, secrets);
}

function writePostman(p) {
  const v = (kind, key) => `${kind}_${key.replace(/[^A-Za-z0-9_]/g, "_")}`;
  const header = [{ key: "token", value: "{{token}}" }];
  const items = [];
  // Location IDs resolve at run time: the first request reads the locations
  // and stores each needed database ID in a variable.
  const byLocationId = [...new Set(unresolvedLocations())];
  if (byLocationId.length) {
    items.push({
      name: "locations: resolve Location IDs",
      event: [{ listen: "test", script: { type: "text/javascript", exec: [
        'pm.test("succeeded", () => pm.expect(pm.response.code).to.equal(200));',
        "const body = pm.response.json();",
        "const records = Array.isArray(body) ? body : (body.results || body.data || body.items || []);",
        `const fields = ${JSON.stringify(LOCATION_ID_FIELDS)};`,
        `for (const wanted of ${JSON.stringify(byLocationId)}) {`,
        "  const r = records.find((x) => fields.some((f) => x[f] === wanted));",
        "  pm.test(`location ${wanted} exists`, () => pm.expect(r).to.be.an(\"object\"));",
        "  if (r) pm.collectionVariables.set(`location_${wanted.replace(/[^A-Za-z0-9_]/g, \"_\")}`, r.id || r._id);",
        "}",
      ] } }],
      request: { method: "GET", header, url: { raw: "{{locationsUrl}}", host: ["{{locationsUrl}}"] } },
    });
  }
  for (const r of requests) {
    const body = materialize(r, (kind, key) => `{{${v(kind, key)}}}`);
    if (r.apiKey) body.integrationConfiguration = { ...body.integrationConfiguration, apiKey: `{{${v("apiKey", r.key)}}}` };
    const exec = ['pm.test("succeeded", () => pm.expect(pm.response.code).to.be.within(200, 299));'];
    if (r.step !== "assignment") exec.push(`pm.collectionVariables.set("${v(r.step, r.key)}", pm.response.json().id);`);
    const p = pathOf(r, (id) => `{{${v("location", id)}}}`);
    items.push({
      name: `${r.step}: ${r.key}`,
      event: [{ listen: "test", script: { type: "text/javascript", exec } }],
      request: {
        method: r.method,
        header: [...header, { key: "Content-Type", value: "application/json" }],
        url: { raw: `{{baseUrl}}${p}`, host: ["{{baseUrl}}"], path: p.split("/").filter(Boolean) },
        body: { mode: "raw", raw: JSON.stringify(body, null, 2), options: { raw: { language: "json" } } },
      },
    });
  }
  const collection = {
    info: {
      name: `InStore payments ${tenantId}`,
      description: `Generated by payments.mjs from ${path.basename(filePath)}. Run the requests in order: each one stores the ID the next ones use.`,
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    variable: [
      { key: "baseUrl", value: baseUrl },
      ...(byLocationId.length ? [{ key: "locationsUrl", value: locationsUrl }] : []),
    ],
    item: items,
  };
  const environment = {
    name: `InStore ${tenantId}`,
    values: [
      { key: "token", value: "", type: "secret", enabled: true },
      ...requests.filter((r) => r.apiKey).map((r) => ({ key: v("apiKey", r.key), value: "", type: "secret", enabled: true })),
    ],
  };
  const dir = path.dirname(filePath);
  const collectionPath = path.join(dir, `payments-${tenantId}.postman_collection.json`);
  const environmentPath = path.join(dir, `payments-${tenantId}.postman_environment.json`);
  writePrivateFile(collectionPath, `${JSON.stringify(collection, null, 2)}\n`);
  if (!fs.existsSync(environmentPath)) writePrivateFile(environmentPath, `${JSON.stringify(environment, null, 2)}\n`);
  result.postman = { collection: collectionPath, environment: environmentPath, secrets: environment.values.map((x) => x.key) };
  result.ok = true;
  result.next =
    "The user fills the values listed in postman.secrets in the environment file (or in the Postman app after importing both files), never in the chat. " +
    "Show requests first and use the AskUserQuestion tool to get an explicit yes: running the collection creates processors and options on the tenant, and assignments replace each location's list. " +
    "Then the user runs it in the Postman app, or with the Postman CLI: postman collection run <collection> -e <environment>. " +
    "The collection creates every processor and option in it: a key that exists on the tenant makes that request fail. To reuse existing ones, use apply, which checks the tenant first.";
}

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 500);
  }
}
