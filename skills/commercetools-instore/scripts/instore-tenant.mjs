#!/usr/bin/env node
// Configures the InStore tenant through the InStore API, as the InStore
// Center's Environment tabs do. Needs the session from instore-login.mjs.
//
//   list                  the tenants (environments) of the signed-in client, and the current one
//   switch                switch the session to another tenant; the new token replaces the old
//   show                  the tenant's configuration by tab, without secrets
//   project-settings      Environment > Project Settings, from the API client's .env file
//   custom-fields         Environment > Custom Fields
//   integration-settings  Environment > Integration Settings
//   general-info          Environment > General Info: languages, base locale, currency and sets
//
// The updates print a plan and change nothing without --confirmed. The token
// and the client secret are never printed.

import fs from "node:fs";
import path from "node:path";

import {
  check,
  finish,
  INSTORE_TOKEN_HELP,
  instoreSignIn,
  instoreToken,
  instoreRefreshFile,
  instoreTokenFile,
  parseFlags,
  readInstoreSession,
  readRefreshToken,
  resolveTarget,
  usageExit,
  UsageError,
  writeInstoreSession,
  writePrivateFile,
} from "./lib/ctp.mjs";
import { DEFAULT_RECEIPT_TEXT_ATTRIBUTE } from "./lib/instore-fields.mjs";
import {
  customFieldsUpdate,
  display,
  generalInfoUpdate,
  InstoreApi,
  integrationSettingsUpdate,
  parseEnvFile,
  projectSettingsUpdate,
  summary,
} from "./lib/tenant.mjs";

const USAGE = `Usage: node scripts/instore-tenant.mjs <command> --project-key <key> [options]

Commands:
  list                  The signed-in client's tenants, and which one the session is on.
  switch                Switch the session to --tenant-id.
  show                  The tenant's configuration by Environment tab, without secrets.
  project-settings      Set Project Settings from --env-file.
  custom-fields         Set Custom Fields.
  integration-settings  Set Integration Settings.
  general-info          Set supported languages, base locale and base currency.

Options:
  --project-key <key>               The commercetools Project key (default: PROJECT_KEY or CTP_PROJECT_KEY);
                                    selects the session instore-login.mjs stored.
  --tenant-id <id>                  switch: the tenant to switch to.
  --env-file <path>                 project-settings: the API client's .env file.
  --cart-key-prefix <digits>        project-settings: 1 to 6 digits; left as is when omitted.
  --cart-key-sequence-length <n>    project-settings: 3 to 12 (default: as is, else 6).
  --barcode-attribute <name>        custom-fields: product attribute holding the scanned barcodes.
  --receipt-text-attribute <name>   custom-fields: product attribute on receipts (default ${DEFAULT_RECEIPT_TEXT_ATTRIBUTE}).
  --languages <list>                general-info: comma-separated supported languages (default: as is).
  --base-locale <locale>            general-info: one of the languages (default: as is).
  --base-currency <code>            general-info: ISO 4217 code (default: as is).
  --parameters <name>               general-info: the parameter set the tenant uses (default: as is, else None).
  --templates <name>                general-info: the receipt template set the tenant uses (default: as is, else None).
  --region <region>                 The Project's region. Used only to print the sign-in command
                                    when no InStore session is stored yet.
  --confirmed                       The user saw the plan and said yes. Without it nothing changes.

Prints one JSON object. Exit 0: done. Exit 1: a check failed. Exit 2: bad arguments.`;

const COMMANDS = ["list", "switch", "show", "project-settings", "custom-fields", "integration-settings", "general-info"];

let flags;
let command;
try {
  const parsed = parseFlags(process.argv.slice(2), {
    values: ["project-key", "tenant-id", "env-file", "cart-key-prefix", "cart-key-sequence-length", "barcode-attribute", "receipt-text-attribute", "languages", "base-locale", "base-currency", "parameters", "templates", "region"],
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
result.environment = session.environment;
result.region = session.region;
const api = new InstoreApi({ apiUrl: session.hosts.api, token });

async function tenantsOfClient() {
  const ctx = await api.context();
  const list = await api.tenants(ctx.client_id);
  const tenants = (Array.isArray(list) ? list : list?.results ?? []).map((t) => ({
    tenantId: t.tenant_id,
    display: display(t),
    production: t.production ?? null,
    status: t.status ?? null,
    current: t.tenant_id === ctx.tenant_id,
  }));
  writeInstoreSession(projectKey, { ...session, clientId: ctx.client_id, tenantId: ctx.tenant_id });
  return { ctx, tenants };
}

// Plan, or apply after --confirmed, one of the updates.
async function update(section, build) {
  const tenant = await api.tenant();
  const u = build(tenant);
  if (u.errors) {
    for (const e of u.errors) checks.push(check("input", "fail", e));
    return;
  }
  secrets.push(...u.secrets);
  result.tenant = display(tenant);
  result.changes = u.changes;
  if (tenant.production) checks.push(check("production", "warn", "This tenant is marked production: changes reach live stores."));
  if (!u.changes.length) {
    checks.push(check("unchanged", "pass", "The tenant already holds these values."));
    result.ok = true;
    result.changed = false;
    return;
  }
  if (!flags.confirmed) {
    result.ok = true;
    result.changed = false;
    result.next = "Show the user `changes` as a table (setting, from, to) and the tenant it applies to. Use the AskUserQuestion tool to get their explicit yes, then run the same command with --confirmed.";
    return;
  }
  let saved;
  if (u.steps) {
    // One PUT per step, each the whole tenant as the previous step left it.
    let current = tenant;
    for (const step of u.steps) current = (await api.put(section, { ...current, ...step })) ?? (await api.tenant());
    saved = current;
  } else {
    saved = await api.put(section, u.body);
  }
  result.changed = true;
  const wrong = u.verify(saved ?? (await api.tenant()));
  checks.push(wrong.length
    ? check("saved", "fail", `The tenant did not save: ${wrong.join(", ")}. Run show to see what it holds.`)
    : check("saved", "pass", "The tenant returned the new values."));
  result.ok = !wrong.length;
}

try {
  if (command === "list") {
    const { tenants } = await tenantsOfClient();
    result.tenants = tenants;
    result.current = tenants.find((t) => t.current)?.display ?? null;
    result.ok = true;
    result.next = tenants.length === 1
      ? "Show the user the one tenant as `display` and use the AskUserQuestion tool to confirm it is the one to set up."
      : "Use the AskUserQuestion tool to ask which tenant to set up, one option per tenant with its `display` text, the current one first. For another tenant, run switch --tenant-id <tenantId>.";
  } else if (command === "switch") {
    if (!flags["tenant-id"]) usageExit("Pass --tenant-id.", USAGE);
    const { ctx, tenants } = await tenantsOfClient();
    const target = tenants.find((t) => t.tenantId === flags["tenant-id"]);
    if (!target) {
      checks.push(check("tenant", "fail", `The client has no tenant ${flags["tenant-id"]}. Run list.`));
    } else if (target.current) {
      checks.push(check("tenant", "pass", `The session is already on ${target.display}.`));
      result.ok = true;
      result.changed = false;
    } else {
      const refresh = readRefreshToken(projectKey);
      if (!refresh) throw new Error("No refresh token is stored. Sign in again with instore-login.mjs, then switch.");
      secrets.push(refresh);
      const res = await api.switchTenant(ctx.client_id, target.tenantId, refresh);
      if (!res.token) throw new Error("The switch returned no token.");
      secrets.push(res.token);
      writePrivateFile(instoreTokenFile(projectKey), res.token + "\n");
      // The switch can rotate the refresh token; keep the newest one.
      if (res.refreshToken) {
        secrets.push(res.refreshToken);
        writePrivateFile(instoreRefreshFile(projectKey), res.refreshToken + "\n");
      }
      writeInstoreSession(projectKey, { ...readInstoreSession(projectKey), tenantId: target.tenantId });
      checks.push(check("tenant", "pass", `Switched to ${target.display}; the new token replaced the stored one.`));
      result.ok = true;
      result.changed = true;
    }
    result.tenant = target?.display ?? null;
  } else if (command === "show") {
    result.configuration = summary(await api.tenant());
    result.ok = true;
  } else if (command === "project-settings") {
    if (!flags["env-file"]) usageExit("Pass --env-file, the API client's .env file.", USAGE);
    const file = path.resolve(flags["env-file"]);
    if (!fs.existsSync(file)) usageExit(`--env-file ${file} does not exist.`, USAGE);
    const env = { ...parseEnvFile(fs.readFileSync(file, "utf8")), __file: file };
    await update("project-settings", (t) => projectSettingsUpdate(t, {
      env,
      projectKey,
      cartKeyPrefix: flags["cart-key-prefix"],
      cartKeySequenceLength: flags["cart-key-sequence-length"],
    }));
  } else if (command === "custom-fields") {
    if (!flags["barcode-attribute"]) usageExit("Pass --barcode-attribute.", USAGE);
    await update("custom-fields", (t) => customFieldsUpdate(t, {
      barcodeAttribute: flags["barcode-attribute"],
      receiptTextAttribute: flags["receipt-text-attribute"] ?? DEFAULT_RECEIPT_TEXT_ATTRIBUTE,
    }));
  } else if (command === "integration-settings") {
    await update("integration-settings", (t) => integrationSettingsUpdate(t, { bffUrl: session.hosts.backend }));
    // The InStore docs: change this tab only on the commercetools representative's instruction.
    const replaced = (result.changes ?? []).filter((c) => c.from !== null && c.from !== undefined);
    if (replaced.length && !flags.confirmed) {
      checks.push(check("already-set", "warn", `This replaces values already set: ${replaced.map((c) => c.setting).join(", ")}. Change them only if the user's commercetools representative asked for it.`));
      result.next = "Use the AskUserQuestion tool to ask whether the user's commercetools representative told them to change these Integration Settings. Only on a yes, show `changes` as a table (setting, from, to), get their explicit yes, and run the same command with --confirmed. Otherwise skip this step.";
    } else if (result.changes?.length && !flags.confirmed) {
      result.next = "Use the AskUserQuestion tool to ask whether the user's commercetools representative told them to fill Integration Settings, or whether they want the empty tab filled. On a yes, show `changes` as a table (setting, from, to), get their explicit yes, and run the same command with --confirmed.";
    }
  } else if (command === "general-info") {
    await update("general-info", (t) => generalInfoUpdate(t, {
      languages: flags.languages,
      baseLocale: flags["base-locale"],
      baseCurrency: flags["base-currency"]?.toUpperCase(),
      parameters: flags.parameters,
      templates: flags.templates,
    }));
  }
} catch (err) {
  checks.push(check("request", "fail", err.message));
  if (err.status === 401 || err.status === 403) Object.assign(result, instoreSignIn(projectKey));
}

finish(result, secrets);
