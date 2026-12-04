#!/usr/bin/env node
// Lists the InStore Store Roles of the signed-in tenant and creates the two this
// setup uses (StoreAssociate, StoreManager). Needs the session from instore-login.mjs.
//
//   list                  the tenant's Store Roles, by name
//   create --role <name>  create a role this setup uses, if the tenant has none of that name
//
// create prints a plan and changes nothing without --confirmed. A role that
// exists is never changed here: it is reported, and the user fixes it in the
// InStore Center. The token is never printed.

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
import { roleBody, STORE_ROLES } from "./lib/store-roles.mjs";

const USAGE = `Usage: node scripts/instore-roles.mjs <command> --project-key <key> [options]

Commands:
  list                  The tenant's Store Roles.
  create --role <name>  Create StoreAssociate or StoreManager, if the tenant has no role of that name.

Options:
  --project-key <key>          The commercetools Project key (default: PROJECT_KEY or CTP_PROJECT_KEY).
  --role <name>                create: StoreAssociate or StoreManager.
  --region <region>            The Project's region. Used only to print the sign-in command
                               when no InStore session is stored yet.
  --confirmed                  The user chose the role and said yes. Without it nothing changes.

Prints one JSON object. Exit 0: done. Exit 1: a check failed. Exit 2: bad arguments.`;

const COMMANDS = ["list", "create"];

let flags;
let command;
try {
  const parsed = parseFlags(process.argv.slice(2), {
    values: ["project-key", "role", "region"],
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

const role = STORE_ROLES.find((r) => r.name === flags.role);
if (command === "create" && !role) usageExit(`Pass --role ${STORE_ROLES.map((r) => r.name).join(" or ")}.`, USAGE);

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

const listRoles = async () => {
  const list = await api.call("GET", "/role");
  return Array.isArray(list) ? list : list?.results ?? [];
};
const summaryRole = (r) => ({
  id: r._id ?? null,
  name: r.name,
  description: r.description ?? "",
  parameters: r.parameters ?? null,
  granted: (r.permissions ?? []).filter((p) => p.value === true).map((p) => p.name),
});
// Every permission and the parameter set must match what the role body sent.
const matches = (saved, body) => {
  if (!saved) return false;
  const have = new Map((saved.permissions ?? []).map((p) => [p.name, p.value === true]));
  return saved.parameters === body.parameters && body.permissions.every((p) => have.get(p.name) === p.value);
};

try {
  if (command === "list") {
    const roles = await listRoles();
    result.roles = roles.map(summaryRole);
    result.ok = true;
    result.next = roles.length
      ? "Show the user the roles by name, with the permissions they grant."
      : "The tenant has no Store Role yet. Continue with the store roles reference: offer StoreAssociate and StoreManager.";
  } else if (command === "create") {
    const body = roleBody(role);
    const existing = (await listRoles()).find((r) => r.name === role.name);
    if (existing) {
      const have = new Map((existing.permissions ?? []).map((p) => [p.name, p.value === true]));
      const differs = body.permissions.filter((p) => have.get(p.name) !== p.value).map((p) => p.name);
      const parameterDiffers = existing.parameters !== body.parameters;
      checks.push(check("exists", differs.length || parameterDiffers ? "fail" : "pass",
        differs.length || parameterDiffers
          ? `${role.name} exists and differs: ${[...differs, ...(parameterDiffers ? ["parameter set"] : [])].join(", ")}. This script does not change it; the user fixes it in InStore Center > Store Roles.`
          : `${role.name} exists with the expected permissions. Nothing created.`));
      result.ok = !differs.length && !parameterDiffers;
      result.changed = false;
      result.role = summaryRole(existing);
    } else {
      result.changes = [{ setting: "Store Role", from: null, to: `${role.name} (${body.permissions.filter((p) => p.value).length} permissions granted, parameter set ${body.parameters})` }];
      result.granted = body.permissions.filter((p) => p.value).map((p) => p.name);
      if (!flags.confirmed) {
        result.ok = true;
        result.changed = false;
        result.next = "Show the user `changes` and the granted permissions as a list, use the AskUserQuestion tool to get their explicit yes, then run the same command with --confirmed.";
      } else {
        await api.call("POST", "/role", body);
        const saved = (await listRoles()).find((r) => r.name === role.name);
        const same = matches(saved, body);
        checks.push(same
          ? check("saved", "pass", `The tenant returned ${role.name} with the expected permissions.`)
          : check("saved", "fail", `${role.name} does not hold the expected permissions. Run list to see what it holds.`));
        result.changed = true;
        result.ok = same;
        result.role = saved ? summaryRole(saved) : null;
      }
    }
  }
} catch (err) {
  checks.push(check("request", "fail", err.message));
  if (err.status === 401 || err.status === 403) Object.assign(result, instoreSignIn(projectKey));
}

finish(result, secrets);
