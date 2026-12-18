#!/usr/bin/env node
// Registers the devices of an InStore location through the InStore API, the
// devices the POS's Manage Devices screen registers: printers, cash drawers,
// PEDs (card terminals), scanners, workstations and safes. Needs the session from
// instore-login.mjs, like the other InStore scripts.
//
//   dictionary  the device models the tenant supports, with what each needs
//   list        the devices of one location, by type
//   add         register one device at a location
//   rename      change the name (description) of a cash drawer or safe
//
// add and rename print a plan and change nothing without --confirmed. The
// confirmed run reads the location's devices again, so it never acts on a stale
// plan, and reads them back afterwards. The token is never printed.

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

// Device types as the API names them, the path that lists them per location,
// and the order to register them in: each type can refer to the ones before it.
const TYPES = {
  Printer: "printer",
  Cashdrawer: "cashdrawers",
  PED: "ped",
  Scanner: "scanner",
  Workstation: "workstations",
  Safe: "safes",
};
const MOBILITY = { Stationary: "Fixed", Fixed: "Fixed", Mobile: "Mobile" };

const USAGE = `Usage: node scripts/instore-devices.mjs <command> --project-key <key> [options]

Commands:
  dictionary  The device models the tenant supports (--type to filter).
  list        The devices of the location --location-id.
  add         Register one device at --location-id: --type, --device-model, --name, and what
              the type needs (below).
  rename      Rename the cash drawer or safe --device of --type at --location-id to --name.

Options:
  --project-key <key>          The commercetools Project key (default: PROJECT_KEY or CTP_PROJECT_KEY).
  --location-id <key>          list, add, rename: the location's locationId, such as 001.
  --type <type>                ${Object.keys(TYPES).join(", ")}.
  --device-model <name>        add: the model's name in dictionary, such as "Epson TM88VI Printer".
  --name <text>                add, rename: the device's name, shown in the POS (3 characters or more).
  --not-shared                 add: the device belongs to one workstation (default: the model's shareable).
  --printer-address <ip>       add, Printer: the printer's address.
  --print-server-address <ip>  add, Printer: the print server's address.
  --cashdrawer-id <id>         add, Cashdrawer: the drawer's ID, unique at the location.
  --printer <id|name>          add, Cashdrawer: the connected printer.
  --safe-eligible              add, Cashdrawer: the drawer may serve as the safe.
  --registration-code <code>   add, PED: the terminal's registration code, when the model needs one.
  --workstation-id <id>        add, Workstation: two digits, such as 02, unique at the location.
  --mobility <kind>            add, Workstation: Stationary or Mobile (default: Stationary).
  --parameters <set>           add, Workstation: a parameter set; left out, the location's set applies.
  --no-keypad                  add, Workstation: turn the on-screen keypad off.
  --default-printer <id|name>  add, Workstation: default devices; each optional.
  --default-cashdrawer <id>
  --default-ped <id|name>
  --default-scanner <id|name>
  --safe-id <id>               add, Safe: the safe's ID, unique among the location's drawers.
  --device <id|name>           rename: the drawer or safe, by the id list shows or its name.
  --region <region>            The Project's region. Used only to print the sign-in command
                               when no InStore session is stored yet.
  --confirmed                  The user saw the plan and said yes. Without it nothing changes.

Prints one JSON object. Exit 0: done. Exit 1: a check failed. Exit 2: bad arguments.`;

const COMMANDS = ["dictionary", "list", "add", "rename"];
let flags;
let command;
try {
  const parsed = parseFlags(process.argv.slice(2), {
    values: [
      "project-key", "location-id", "type", "device-model", "name", "printer-address", "print-server-address",
      "cashdrawer-id", "printer", "registration-code", "workstation-id", "mobility", "parameters",
      "default-printer", "default-cashdrawer", "default-ped", "default-scanner", "safe-id", "device", "region",
    ],
    booleans: ["not-shared", "safe-eligible", "no-keypad", "confirmed", "help"],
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
if (flags.type && !TYPES[flags.type]) usageExit(`--type takes one of ${Object.keys(TYPES).join(", ")}.`, USAGE);
if (["list", "add", "rename"].includes(command) && !flags["location-id"]) usageExit("Pass --location-id.", USAGE);
if (["add", "rename"].includes(command) && !flags.type) usageExit("Pass --type.", USAGE);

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
const api = new InstoreApi({ apiUrl: session.hosts.api, token });
const fail = (id, detail) => checks.push(check(id, "fail", detail));

// The id a device is referred to by: drawers and safes by their own ID, workstations
// by theirs, the rest by the database id.
const refOf = (type, d) => (type === "Cashdrawer" || type === "Safe" ? d.cashdrawer_id
  : type === "Workstation" ? d.workstation_id : d.id ?? d._id);

const summaryDevice = (type, d) => ({
  id: refOf(type, d),
  name: d.description,
  model: d.name,
  status: d.status,
  shared: d.shared ?? null,
  ...(type === "Printer" ? { printerAddress: d.ip_address ?? null, printServerAddress: d.proxy_address ?? null } : {}),
  ...(type === "Cashdrawer" ? { printer: d.proxy_device_id ?? null, safeEligible: Boolean(d.safe_eligible) } : {}),
  ...(type === "PED" ? { paymentProvider: d.managing_agent ?? null } : {}),
  ...(type === "Workstation" ? {
    mobility: d.mobility ?? null,
    defaults: { printer: d.default_printer ?? null, cashdrawer: d.default_cashdrawer ?? null, ped: d.default_PED ?? null, scanner: d.default_scanner ?? null },
  } : {}),
});

async function devicesAt(locationId) {
  const out = {};
  for (const [type, p] of Object.entries(TYPES)) {
    const items = await api.call("GET", `/${p}/${encodeURIComponent(locationId)}`);
    const list = Array.isArray(items) ? items : [];
    // The drawer list holds the safes too; list them once, under Safe.
    out[type] = type === "Cashdrawer" ? list.filter((d) => d.usage_type !== "safe") : list;
  }
  return out;
}

// Finds a device of a type by the id list shows, its database id, or its name.
function findDevice(devices, type, ref) {
  const list = devices[type] ?? [];
  const byId = list.filter((d) => [refOf(type, d), d.id, d._id].includes(ref));
  if (byId.length) return { device: byId[0] };
  const byName = list.filter((d) => d.description === ref);
  if (byName.length === 1) return { device: byName[0] };
  return { error: byName.length ? `${byName.length} ${type} devices are named "${ref}": pass the id from list.` : `No ${type} "${ref}" at the location.` };
}

async function dictionary() {
  const items = await api.call("GET", "/devicedictionary");
  return Array.isArray(items) ? items : [];
}

const summaryModel = (m) => ({
  model: m.name,
  type: m.type,
  description: m.description,
  brand: m.brand,
  needs: [
    m.ip_address_required && "--printer-address",
    m.proxy_server_required && "--print-server-address",
    m.proxy_required && "--printer",
    m.registration_code_required && "--registration-code",
  ].filter(Boolean),
  ...(m.managing_agent ? { paymentProvider: m.managing_agent } : {}),
  shareable: Boolean(m.shareable),
});

// The body the POS sends for a new device: the model's fields, the location, the
// name, and what the type adds.
function addBody(type, model, refs, tenant) {
  const body = {
    location: flags["location-id"],
    location_id: flags["location-id"],
    name: model.name,
    type: model.type,
    brand: model.brand,
    model: model.model,
    description: flags.name,
    status: "Active",
    shared: flags["not-shared"] ? false : Boolean(model.shareable),
  };
  if (type === "Printer") {
    if (model.width !== undefined) body.width = model.width;
    if (flags["printer-address"]) body.ip_address = flags["printer-address"];
    if (flags["print-server-address"]) body.proxy_address = flags["print-server-address"];
  } else if (type === "Cashdrawer") {
    Object.assign(body, {
      cashdrawer_id: flags["cashdrawer-id"],
      proxy_device_id: refs.printer,
      usage_type: "shared",
      currency: tenant.base_currency,
      safe_eligible: Boolean(flags["safe-eligible"]),
    });
  } else if (type === "PED") {
    if (model.managing_agent) body.managing_agent = model.managing_agent;
    if (flags["registration-code"]) body.registration_code = flags["registration-code"];
  } else if (type === "Workstation") {
    Object.assign(body, {
      shared: false,
      workstation_id: flags["workstation-id"],
      mobility: MOBILITY[flags.mobility ?? "Stationary"],
      onscreen_keypad: !flags["no-keypad"],
    });
    if (flags.parameters) body.parameters = flags.parameters;
    // The API refuses a workstation whose default fields are missing ("Expected string but got
    // undefined"), so a default left out is sent as an empty string.
    for (const [k, v] of Object.entries({ printer: refs.printer, cashdrawer: refs.cashdrawer, PED: refs.ped, scanner: refs.scanner })) {
      Object.assign(body, { [`default_${k}`]: v ?? "", [`default_${k}_id`]: v ?? "" });
    }
  } else if (type === "Safe") {
    Object.assign(body, {
      shared: true,
      cashdrawer_id: flags["safe-id"],
      usage_type: "safe",
      currency: tenant.base_currency,
      safe_eligible: true,
    });
  }
  return body;
}

function addErrors(type, model, devices, refs) {
  const errors = [];
  if (!flags.name || flags.name.trim().length < 3) errors.push("--name is required, 3 characters or more.");
  if (model.ip_address_required && !flags["printer-address"]) errors.push(`--printer-address is required for ${model.name}.`);
  if (model.proxy_server_required && !flags["print-server-address"]) errors.push(`--print-server-address is required for ${model.name}.`);
  if (model.registration_code_required && !flags["registration-code"]) errors.push(`--registration-code is required for ${model.name}.`);
  const drawerIds = [...devices.Cashdrawer, ...devices.Safe].map((d) => d.cashdrawer_id);
  if (type === "Cashdrawer") {
    if (!flags["cashdrawer-id"]) errors.push("--cashdrawer-id is required.");
    else if (drawerIds.includes(flags["cashdrawer-id"])) errors.push(`The location already has a drawer or safe with the ID ${flags["cashdrawer-id"]}.`);
    if (!flags.printer) errors.push("--printer is required: the printer the drawer is connected to.");
  }
  if (type === "Safe") {
    if (!flags["safe-id"]) errors.push("--safe-id is required.");
    else if (drawerIds.includes(flags["safe-id"])) errors.push(`The location already has a drawer or safe with the ID ${flags["safe-id"]}.`);
  }
  if (type === "Workstation") {
    if (!/^\d{2}$/.test(flags["workstation-id"] ?? "")) errors.push("--workstation-id is required: two digits, such as 02.");
    else if (devices.Workstation.some((d) => d.workstation_id === flags["workstation-id"])) errors.push(`The location already has the workstation ${flags["workstation-id"]}.`);
    if (flags.mobility && !MOBILITY[flags.mobility]) errors.push("--mobility takes Stationary or Mobile.");
  }
  if (devices[type].some((d) => d.description === flags.name)) errors.push(`The location already has a ${type} named "${flags.name}": pick another --name.`);
  return errors.concat(refs.errors);
}

// Resolves the devices the new one refers to, by id or name, to the ids the API stores.
function resolveRefs(type, devices) {
  const refs = { errors: [] };
  const want = type === "Cashdrawer" ? { printer: ["Printer", flags.printer] }
    : type === "Workstation" ? {
      printer: ["Printer", flags["default-printer"]],
      cashdrawer: ["Cashdrawer", flags["default-cashdrawer"]],
      ped: ["PED", flags["default-ped"]],
      scanner: ["Scanner", flags["default-scanner"]],
    } : {};
  for (const [key, [t, ref]] of Object.entries(want)) {
    if (!ref || ref === "None") continue;
    const found = findDevice(devices, t, ref);
    if (found.error) refs.errors.push(found.error);
    // A workstation's default drawer is its drawer ID; every other link is the database id.
    else refs[key] = t === "Cashdrawer" ? found.device.cashdrawer_id : found.device.id ?? found.device._id;
  }
  return refs;
}

const shown = (body) => Object.fromEntries(Object.entries(body).filter(([k]) => !["location", "location_id"].includes(k)));

try {
  const tenant = await api.tenant();
  result.tenant = `${tenant.tenant_label} (${tenant.tenant_name}, Tenant ID: ${tenant.tenant_id})`;

  if (command === "dictionary") {
    const models = (await dictionary()).filter((m) => !flags.type || m.type === flags.type);
    result.models = models.map(summaryModel);
    result.ok = true;
    result.next = "Offer the models of the type the user wants by `model`; `needs` lists the flags add requires for it.";
  } else {
    const locationId = flags["location-id"];
    const location = (await allLocations(api, tenant.tenant_id)).find((l) => l.key === locationId);
    if (!location) {
      fail("location", `The tenant has no location ${locationId}. Run instore-locations.mjs list.`);
    } else {
      result.location = `${location.key} ${location.name} (${location.status ?? "unknown status"})`;
      const devices = await devicesAt(locationId);

      if (command === "list") {
        result.devices = Object.fromEntries(Object.entries(devices).map(([t, l]) => [t, l.map((d) => summaryDevice(t, d))]));
        result.ok = true;
        result.next = "Show the user the devices by type, with their names and ids. Register missing ones in this order: printers, cash drawers, PEDs and scanners, workstations, a safe.";
      } else if (command === "add") {
        const type = flags.type;
        const models = (await dictionary()).filter((m) => m.type === type);
        const model = models.find((m) => m.name === flags["device-model"]);
        if (!model) {
          fail("model", `--device-model must be one of the ${type} models: ${models.map((m) => m.name).join(", ") || "none"}.`);
        } else {
          const refs = resolveRefs(type, devices);
          const errors = addErrors(type, model, devices, refs);
          if (errors.length) {
            for (const e of errors) fail("input", e);
          } else {
            const body = addBody(type, model, refs, tenant);
            result.changes = [{ setting: `${type} at ${locationId}`, from: null, to: `${flags.name} (${model.name})` }];
            result.device = shown(body);
            if (location.status === "active") checks.push(check("location-active", "warn", `Location ${locationId} is active: the device is available to its POS at once.`));
            if (!/^\d{3}$/.test(locationId)) checks.push(check("location-id", "warn", `Location IDs are usually three digits, like 001; ${locationId} is not.`));
            // The POS URL handed to the user opens the location's first workstation, 01
            // unless identity-provider.mjs urls gets another --workstation-id.
            if (type === "Workstation" && devices.Workstation.length === 0) {
              result.posWorkstationId = flags["workstation-id"];
              checks.push(flags["workstation-id"] === "01"
                ? check("first-workstation", "pass", "The location's first workstation is 01, the one the POS URL opens by default.")
                : check("first-workstation", "warn", `The location's first workstation is ${flags["workstation-id"]}: get the POS URL with identity-provider.mjs urls --workstation-id ${flags["workstation-id"]}.`));
            }
            if (!flags.confirmed) {
              result.ok = true;
              result.changed = false;
              result.next = "Show the user `device` as a table, and say which location it is registered at. Use the AskUserQuestion tool to get their explicit yes, then run the same command with --confirmed.";
            } else {
              const res = await api.call("POST", "/device", body);
              const after = await devicesAt(locationId);
              const saved = after[type].find((d) => d.description === flags.name && d.name === model.name);
              checks.push(saved
                ? check("saved", "pass", `The location lists the ${type} "${flags.name}".`)
                : check("saved", "fail", `The API answered, but location ${locationId} does not list the ${type} "${flags.name}". Run list.`));
              result.changed = true;
              result.ok = Boolean(saved);
              result.saved = saved ? summaryDevice(type, saved) : res ?? null;
              result.next = saved
                ? "Tell the user the device is registered. Continue with the next device in order, or with activating the location in the POS."
                : "Report the failed check and the device to the user.";
            }
          }
        }
      } else if (command === "rename") {
        const type = flags.type;
        // Only the drawer update has been seen; other types may take another body.
        if (!["Cashdrawer", "Safe"].includes(type)) usageExit("rename takes --type Cashdrawer or Safe. Rename other devices in the POS.", USAGE);
        if (!flags.device) usageExit("Pass --device.", USAGE);
        if (!flags.name || flags.name.trim().length < 3) usageExit("--name is required, 3 characters or more.", USAGE);
        const found = findDevice(devices, type, flags.device);
        if (found.error) {
          fail("device", found.error);
        } else {
          const d = found.device;
          // The update body is the stored record with the new name. Drawers and safes
          // name their device record and their drawer record separately.
          const { _id, id, tenant_id, created_at, updated_at, __v, ...fields } = d;
          const deviceId = d.device_id ?? id ?? _id;
          const body = { ...fields, currency: fields.currency ?? tenant.base_currency, description: flags.name, device: deviceId, device_id: deviceId, docId: _id, doc_id: _id };
          result.changes = [{ setting: `${type} ${refOf(type, d)} name`, from: d.description, to: flags.name }];
          if (!flags.confirmed) {
            result.ok = true;
            result.changed = false;
            result.next = "Show the user `changes`. Use the AskUserQuestion tool to get their explicit yes, then run the same command with --confirmed.";
          } else {
            await api.call("PUT", "/device", body);
            const after = await devicesAt(locationId);
            const saved = after[type].find((x) => refOf(type, x) === refOf(type, d) && x.description === flags.name);
            checks.push(saved
              ? check("saved", "pass", `The ${type} ${refOf(type, d)} is named "${flags.name}".`)
              : check("saved", "fail", `The ${type} ${refOf(type, d)} does not show the new name. Run list.`));
            result.changed = true;
            result.ok = Boolean(saved);
          }
        }
      }
    }
  }
} catch (err) {
  checks.push(check("request", "fail", err.message));
  if (err.body !== undefined) result.response = err.body;
  if (err.status === 401 || err.status === 403) Object.assign(result, instoreSignIn(projectKey));
}

finish(result, secrets);
