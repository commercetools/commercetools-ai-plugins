#!/usr/bin/env node
// Prints the InStore API and POS URLs of an environment
// and region. Without --region, lists the environments and regions this
// install can reach, so the agent asks only about real choices. With
// --project-key too, it also prints the filled-in instore-login.mjs command
// for the user to run in their own terminal. Sends no request.

import { instoreEnvironments, instoreHosts, instoreLoginCommand, LOGIN_NEXT, parseFlags, usageExit, UsageError } from "./lib/ctp.mjs";

const USAGE = `Usage: node scripts/instore-urls.mjs [--environment <name>] [--region <region>] [--project-key <key>]

Options:
  --environment <name>  InStore environment (default: production). Without --region,
                        every environment is listed.
  --region <region>     Region as in api.instore.{region}.commercetools.com, for example us-central1.gcp.
  --project-key <key>   With --region: also print the sign-in command (login.command) for the user.

Prints one JSON object. Exit 0: URLs printed or environments listed. Exit 1: not hosted there.
Exit 2: bad arguments.`;

let flags;
try {
  ({ flags } = parseFlags(process.argv.slice(2), { values: ["environment", "region", "project-key"], booleans: ["help"] }));
} catch (err) {
  if (err instanceof UsageError) usageExit(err.message, USAGE);
  throw err;
}
if (flags.help) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}

const environments = instoreEnvironments();
if (!flags.region) {
  const names = Object.keys(environments);
  process.stdout.write(JSON.stringify({
    ok: true,
    environments,
    next: names.length > 1
      ? "Use the AskUserQuestion tool to ask which InStore environment the tenant is in, then which region, and run again with --environment, --region and --project-key."
      : "Use the AskUserQuestion tool to ask which region the InStore tenant is in, then run again with --region and --project-key.",
  }, null, 2) + "\n");
  process.exit(0);
}

const environment = flags.environment ?? "production";
const hosts = instoreHosts(flags.region, { environment });
if (!hosts) {
  process.stdout.write(JSON.stringify({ ok: false, error: `InStore ${environment} is not hosted in ${flags.region}.`, environments }, null, 2) + "\n");
  process.exit(1);
}
const projectKey = flags["project-key"];
const login = projectKey ? instoreLoginCommand(projectKey, flags.region, environment) : null;
process.stdout.write(JSON.stringify({
  ok: true, environment, region: flags.region, apiUrl: hosts.api, posApiUrl: hosts.backend, centerUrl: hosts.center,
  ...(login
    ? {
        login,
        next: LOGIN_NEXT,
      }
    : {}),
}, null, 2) + "\n");
