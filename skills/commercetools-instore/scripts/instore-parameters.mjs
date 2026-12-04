#!/usr/bin/env node
// Lists the InStore parameter sets or receipt template sets of the signed-in
// tenant, and creates a stored preset. Needs the session from instore-login.mjs.
//
//   list                    the tenant's sets, by name       (--kind parameter|template)
//   create --preset <name>  create a stored preset             (--kind parameter|template)
//
// Parameter presets: default, ipad. Template preset: default.
// create prints a plan and changes nothing without --confirmed. For parameter
// sets, --if-exists update replaces the parameters of an existing set with the
// preset's, keeping the set's fields. Receipt template sets only skip. The token
// is never printed.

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
  SKILL_DIR,
  usageExit,
  UsageError,
} from "./lib/ctp.mjs";
import { InstoreApi } from "./lib/tenant.mjs";

const USAGE = `Usage: node scripts/instore-parameters.mjs <command> --project-key <key> [options]

Commands:
  list                    The tenant's sets of the kind.
  create --preset <name>  Create a stored preset of the kind.

Options:
  --project-key <key>       The commercetools Project key (default: PROJECT_KEY or CTP_PROJECT_KEY).
  --kind <kind>             parameter (default) or template (receipt template set).
  --preset <name>           create: parameter: default (80 parameters) or ipad (4);
                            template: default (12 templates).
  --if-exists <skip|update> create, parameter only: what to do when the set exists (default: skip).
  --region <region>            The Project's region. Used only to print the sign-in command
                               when no InStore session is stored yet.
  --confirmed               The user chose the preset and said yes. Without it nothing changes.

Prints one JSON object. Exit 0: done. Exit 1: a check failed. Exit 2: bad arguments.`;

const COMMANDS = ["list", "create"];
const KINDS = {
  parameter: {
    listPath: "/parametersets",
    presetFile: "parameter-presets.json",
    noun: "parameter set",
    inList: (s) => s.type !== "template",
    allowUpdate: true,
  },
  template: {
    listPath: "/templatesets",
    presetFile: "template-presets.json",
    noun: "receipt template set",
    inList: (s) => s.type === "template",
    allowUpdate: false,
  },
};

let flags;
let command;
try {
  const parsed = parseFlags(process.argv.slice(2), {
    values: ["project-key", "kind", "preset", "if-exists", "region"],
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

const kind = KINDS[flags.kind ?? "parameter"];
if (!kind) usageExit("Pass --kind parameter or template.", USAGE);
const presets = JSON.parse(fs.readFileSync(path.join(SKILL_DIR, "scripts", "lib", kind === KINDS.template ? "template-presets.json" : "parameter-presets.json"), "utf8"));
const checks = [];
const result = { ok: false, stage: command, kind: flags.kind ?? "parameter", checks };
const secrets = [];

const { projectKey } = resolveTarget(flags);
if (!projectKey) usageExit("Pass --project-key.", USAGE);
if (flags["if-exists"] !== undefined && !["skip", "update"].includes(flags["if-exists"])) {
  usageExit("Pass --if-exists skip or update.", USAGE);
}
if (flags["if-exists"] === "update" && !kind.allowUpdate) {
  usageExit(`A ${kind.noun} is only skipped when it exists; pass no --if-exists.`, USAGE);
}
if (command === "create" && !presets[flags.preset]) {
  usageExit(`Pass --preset ${Object.keys(presets).join(" or ")}.`, USAGE);
}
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

const summarySet = (s) => ({ id: s._id, name: s.name, description: s.description ?? "", parameters: (s.parameters ?? []).length });
const listSets = async () => {
  const list = await api.call("GET", kind.listPath);
  return (Array.isArray(list) ? list : list?.results ?? []).filter(kind.inList);
};
// Every value must match, not only the count: template bodies are content.
// A parameter is its value plus its definition: the PUT replaces whole parameters, so a
// difference in type or immutable is a change too. Fields the preset leaves out are not compared.
const PARAMETER_FIELDS = ["value", "type", "immutable"];
const sameParameter = (q, p) => PARAMETER_FIELDS.every((f) => !(f in p) || q[f] === p[f]);
const holdsPreset = (saved, preset) => Boolean(saved)
  && (saved.parameters ?? []).length === preset.parameters.length
  && preset.parameters.every((p) => saved.parameters.some((q) => q.name === p.name && sameParameter(q, p)));
const parameterChanges = (existing, preset) => {
  const before = new Map((existing.parameters ?? []).map((p) => [p.name, p]));
  const after = new Map(preset.parameters.map((p) => [p.name, p]));
  const changes = [];
  for (const [name, p] of after) {
    const q = before.get(name);
    if (!q) {
      changes.push({ setting: name, from: null, to: p.value, ...(p.type ? { type: p.type } : {}), ...("immutable" in p ? { immutable: p.immutable } : {}) });
      continue;
    }
    for (const f of PARAMETER_FIELDS) {
      if (f in p && q[f] !== p[f]) changes.push({ setting: f === "value" ? name : `${name} (${f})`, from: q[f] ?? null, to: p[f] });
    }
  }
  for (const [name, q] of before) if (!after.has(name)) changes.push({ setting: name, from: q.value, to: "(removed)" });
  return changes;
};
const templateNames = (preset) => preset.parameters.map((p) => p.name);

try {
  if (command === "list") {
    const sets = await listSets();
    result.parameterSets = sets.map(summarySet);
    result.ok = true;
    result.next = sets.length
      ? `Show the user the ${kind.noun}s by name.`
      : `The tenant has no ${kind.noun} yet. Continue with the reference: offer the presets, or None.`;
  } else if (command === "create") {
    const preset = presets[flags.preset];
    const sets = await listSets();
    const existing = sets.find((s) => s.name === preset.name);
    const update = flags["if-exists"] === "update";
    if (existing && !update) {
      checks.push(check("exists", "pass", `The tenant already has the ${kind.noun} ${preset.name}. Nothing changed.`));
      result.ok = true;
      result.changed = false;
      result.parameterSet = summarySet(existing);
      result.next = kind.allowUpdate
        ? `Use the AskUserQuestion tool to ask whether to skip ${preset.name} (keep the tenant's set) or update it to the preset. For update, show \`changes\` and run create --preset ${flags.preset} --if-exists update, then --confirmed after the yes.`
        : `Tell the user ${preset.name} already exists and nothing was changed. Continue with the reference.`;
    } else if (existing) {
      // Update: the full existing object, with the preset's parameters in place of its own. Its
      // name, description and other fields stay as the user left them.
      const body = { ...existing, parameters: preset.parameters };
      result.changes = parameterChanges(existing, preset);
      if (!result.changes.length) {
        checks.push(check("unchanged", "pass", `${preset.name} already holds these parameters.`));
        result.ok = true;
        result.changed = false;
      } else if (!flags.confirmed) {
        result.ok = true;
        result.changed = false;
        result.next = "Show the user `changes` as a table (setting, from, to), noting the removed ones and the type or immutable changes, and the set it applies to. Use the AskUserQuestion tool to get their explicit yes, then run the same command with --confirmed.";
      } else {
        await api.call("PUT", "/parameter", body);
        const saved = (await listSets()).find((s) => s.name === preset.name);
        const same = holdsPreset(saved, preset);
        checks.push(same
          ? check("saved", "pass", `The tenant returned ${preset.name} with the preset's ${preset.parameters.length} parameters.`)
          : check("saved", "fail", `${preset.name} does not hold the preset's values. Run list to see what it holds.`));
        result.changed = true;
        result.ok = same;
        result.parameterSet = saved ? summarySet(saved) : null;
      }
    } else {
      // The plan names the set and its contents, never the bodies of the templates.
      result.changes = [{
        setting: kind.noun,
        from: null,
        to: `${preset.name} (${preset.parameters.length} ${kind.allowUpdate ? "parameters" : "templates"})`,
      }];
      if (!kind.allowUpdate) result.templates = templateNames(preset);
      else result.parameters = preset.parameters.map(({ name, type, value, immutable }) => ({ name, type, value, immutable }));
      if (!flags.confirmed) {
        result.ok = true;
        result.changed = false;
        result.next = `Show the user \`changes\`${kind.allowUpdate ? " and every entry of \`parameters\` as a table (name, type, value, immutable)" : " and the template names"}, use the AskUserQuestion tool to get their explicit yes, then run the same command with --confirmed.`;
      } else {
        await api.call("POST", "/parameter", preset);
        const saved = (await listSets()).find((s) => s.name === preset.name);
        const ok = holdsPreset(saved, preset);
        checks.push(ok
          ? check("saved", "pass", `The tenant returned ${preset.name} with its ${preset.parameters.length} ${kind.allowUpdate ? "parameters" : "templates"}.`)
          : check("saved", "fail", `${preset.name} is not in the tenant as created. Run list to see what it holds.`));
        result.changed = true;
        result.ok = ok;
        result.parameterSet = saved ? summarySet(saved) : null;
      }
    }
  }
} catch (err) {
  checks.push(check("request", "fail", err.message));
  if (err.status === 401 || err.status === 403) Object.assign(result, instoreSignIn(projectKey));
}

finish(result, secrets);
