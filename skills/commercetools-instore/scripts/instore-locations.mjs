#!/usr/bin/env node
// Lists the InStore locations of the signed-in tenant, and creates one. Needs the
// session from instore-login.mjs.
//
//   list      every location of the tenant, read in pages
//   create    one location; the payload's fixed fields are set here
//
// create prints a plan and changes nothing without --confirmed. The token is
// never printed.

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
import { allLocations, LOCATION_TYPES, locationErrors, locationPayload, summaryLocation } from "./lib/locations.mjs";

const USAGE = `Usage: node scripts/instore-locations.mjs <command> --project-key <key> [options]

Commands:
  list      The tenant's locations.
  create    Create a location; the fields below, and the fixed ones (status pending, safe default).

Options:
  --project-key <key>          The commercetools Project key (default: PROJECT_KEY or CTP_PROJECT_KEY).
  --location-id <key>          create: the location's key, referred to as locationId.
  --name <text>                create: the location's name.
  --description <text>         create: the location's description.
  --locale <locale>            create: one of the tenant's supported languages (default: the base locale).
  --location-type <code>       create: ${Object.entries(LOCATION_TYPES).map(([c, l]) => `${c} ${l}`).join(", ")}.
  --address-line-1 <text>      create: street address.
  --address-line-2 <text>      create: optional.
  --city <text>                create.
  --state <text>               create.
  --postal-code <text>         create.
  --phone <text>               create: optional.
  --parameters <name>          create: the parameter set the location uses (default: Default).
  --templates <name>           create: the receipt template set the location uses (default: Default).
  --region <region>            The Project's region. Used only to print the sign-in command
                               when no InStore session is stored yet.
  --confirmed                  The user saw the plan and said yes. Without it nothing changes.

Prints one JSON object. Exit 0: done. Exit 1: a check failed. Exit 2: bad arguments.`;

const COMMANDS = ["list", "create"];
let flags;
let command;
try {
  const parsed = parseFlags(process.argv.slice(2), {
    values: [
      "project-key", "location-id", "name", "description", "locale", "location-type",
      "address-line-1", "address-line-2", "city", "state", "postal-code", "phone",
      "parameters", "templates", "region",
    ],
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

try {
  const tenant = await api.tenant();
  const tenantId = tenant.tenant_id;
  result.tenant = `${tenant.tenant_label} (${tenant.tenant_name}, Tenant ID: ${tenantId})`;

  if (command === "list") {
    const locations = await allLocations(api, tenantId);
    result.locations = locations.map(summaryLocation);
    result.ok = true;
    result.next = locations.length
      ? "Show the user the locations by locationId and name."
      : "The tenant has no location yet. Continue with the locations reference: create one, or continue to the next step.";
  } else if (command === "create") {
    const input = {
      locationId: flags["location-id"],
      name: flags.name,
      description: flags.description,
      locale: flags.locale ?? tenant.base_locale,
      locationType: flags["location-type"],
      addressLine1: flags["address-line-1"],
      addressLine2: flags["address-line-2"],
      city: flags.city,
      state: flags.state,
      postalCode: flags["postal-code"],
      phone: flags.phone,
      parameters: flags.parameters,
      templates: flags.templates,
    };
    const errors = locationErrors(input, tenant);
    if (errors.length) {
      for (const e of errors) checks.push(check("input", "fail", e));
    } else {
      if (!/^\d{3}$/.test(input.locationId)) {
        checks.push(check("location-id", "warn", `Location IDs are usually three digits, like 001, and the POS URL carries them; ${input.locationId} is not. Confirm it with the user.`));
      }
      const body = locationPayload(input, tenant);
      const existing = (await allLocations(api, tenantId)).find((l) => l.key === body.key);
      if (existing) {
        checks.push(check("exists", "pass", `The tenant already has the location ${body.key}. Nothing created.`));
        result.ok = true;
        result.changed = false;
        result.location = summaryLocation(existing);
        result.next = `Tell the user the locationId ${body.key} is taken; ask for another locationId, then create again.`;
      } else {
        result.changes = [{ setting: "location", from: null, to: `${body.key} ${body.name} (${LOCATION_TYPES[body.locationType]}, ${body.locale})` }];
        // The payload's key is shown as locationId, the name the user knows it by.
        const { key, ...fields } = body;
        result.location = { locationId: key, ...fields };
        if (!flags.confirmed) {
          result.ok = true;
          result.changed = false;
          result.next = "Show the user `location` as a table of the fields the user gave, plus the fixed ones (status, safe, processors). Use the AskUserQuestion tool to get their explicit yes, then run the same command with --confirmed.";
        } else {
          await api.call("POST", `/${encodeURIComponent(tenantId)}/locations`, body);
          const saved = (await allLocations(api, tenantId)).find((l) => l.key === body.key);
          const same = saved && saved.name === body.name && saved.addressLine1 === body.addressLine1
            && saved.city === body.city && saved.postalCode === body.postalCode && saved.locale === body.locale
            && saved.locationType === body.locationType;
          checks.push(same
            ? check("saved", "pass", `The tenant returned the location ${body.key} with the values sent.`)
            : check("saved", "fail", `The location ${body.key} is not in the tenant as created. Run list to see what it holds.`));
          result.changed = true;
          result.ok = Boolean(same);
          result.location = saved ? summaryLocation(saved) : null;
        }
      }
    }
  }
} catch (err) {
  checks.push(check("request", "fail", err.message));
  if (err.status === 401 || err.status === 403) Object.assign(result, instoreSignIn(projectKey));
}

finish(result, secrets);
