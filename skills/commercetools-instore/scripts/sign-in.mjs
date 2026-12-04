#!/usr/bin/env node
// Merchant Center sign-in for creating the InStore API client: the same mc-scripts login the
// custom-application scripts use, limited to one Project and the manage_api_clients scope.
//
// Starts the user's installed `mc-scripts login` in the background (it never downloads it; when
// mc-scripts is missing it returns the install command for the user), passes on the sign-in
// URL it prints (on stderr), and waits until a new session is stored in
// ~/.commercetools/mc-credentials.json. What it asked for is recorded, without the token, in
// ~/.commercetools/mc-instore-session.json. The login's whole process group is ended when it is
// done, so nothing keeps running.

import { parseFlags, resolveTarget, usageExit, UsageError } from "./lib/ctp.mjs";
import { runSignIn } from "./lib/mc-sign-in.mjs";

const USAGE = `Usage: node scripts/sign-in.mjs --project-key <key> --region <region> [--force] [--timeout <seconds>]

Options:
  --project-key <key>    The Project the session is bound to (default: PROJECT_KEY or CTP_PROJECT_KEY).
  --region <region>      Region as in mc.{region}.commercetools.com, for example europe-west1.gcp.
  --force                Start a new login even when a matching session is stored.
  --timeout <seconds>    How long to wait for the user in the browser (default 300, at most 3600).

Prints one JSON object. Exit 0: signed in, or a matching session was stored. Exit 1: the
sign-in failed. Exit 2: bad arguments. Exit 3: not finished in time; run it again for a new URL.`;

let flags;
try {
  ({ flags } = parseFlags(process.argv.slice(2), {
    values: ["project-key", "region", "timeout"],
    booleans: ["force", "help"],
  }));
} catch (err) {
  if (err instanceof UsageError) usageExit(err.message, USAGE);
  throw err;
}
if (flags.help) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}

const target = resolveTarget(flags);
const { body, code } = await runSignIn({ ...flags, "project-key": target.projectKey, region: target.region });
process.stdout.write(JSON.stringify(body, null, 2) + "\n");
process.exit(code);
