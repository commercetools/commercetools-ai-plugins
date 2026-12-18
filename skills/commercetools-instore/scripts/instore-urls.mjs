#!/usr/bin/env node
// Prints the InStore API and POS URLs of a region. Without --region, lists the
// regions InStore is hosted in, so the agent asks only about real choices. With
// --project-key too, it also prints the filled-in instore-login.mjs command
// for the user to run in their own terminal. Sends no request.

import { instoreHosts, instoreLoginCommand, LOGIN_NEXT, parseFlags, POS_REGIONS, usageExit, UsageError } from "./lib/ctp.mjs";

const USAGE = `Usage: node scripts/instore-urls.mjs [--region <region>] [--project-key <key>]

Options:
  --region <region>     Region as in api.instore.{region}.commercetools.com, for example us-central1.gcp.
                        Without it, the regions are listed.
  --project-key <key>   With --region: also print the sign-in command (login.command) for the user.

Prints one JSON object. Exit 0: URLs printed or regions listed. Exit 1: not hosted there.
Exit 2: bad arguments.`;

let flags;
try {
  ({ flags } = parseFlags(process.argv.slice(2), { values: ["region", "project-key"], booleans: ["help"] }));
} catch (err) {
  if (err instanceof UsageError) usageExit(err.message, USAGE);
  throw err;
}
if (flags.help) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}

if (!flags.region) {
  process.stdout.write(JSON.stringify({
    ok: true,
    regions: POS_REGIONS,
    next: "Use the AskUserQuestion tool to ask which region the InStore tenant is in, the Project's region first, then run again with --region and --project-key.",
  }, null, 2) + "\n");
  process.exit(0);
}

const hosts = instoreHosts(flags.region);
if (!hosts) {
  process.stdout.write(JSON.stringify({ ok: false, error: `InStore is not hosted in ${flags.region}.`, regions: POS_REGIONS }, null, 2) + "\n");
  process.exit(1);
}
const projectKey = flags["project-key"];
const login = projectKey ? instoreLoginCommand(projectKey, flags.region) : null;
process.stdout.write(JSON.stringify({
  ok: true, region: flags.region, apiUrl: hosts.api, posApiUrl: hosts.backend, centerUrl: hosts.center,
  ...(login
    ? {
        login,
        next: LOGIN_NEXT,
      }
    : {}),
}, null, 2) + "\n");
