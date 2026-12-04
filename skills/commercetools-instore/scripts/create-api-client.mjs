#!/usr/bin/env node
// Creates the API client the InStore Center's Project Settings use, with the user's own
// Merchant Center sign-in (scripts/sign-in.mjs), so no existing API client or secret is needed.
//
// Without --confirmed nothing is created: the plan and any client of the same name are printed.
// With --confirmed the client is created, and its values are written to a file only the user can
// read. The secret is never printed: it is shown only once, at creation, and the agent's output
// is the conversation.

import { DEFAULT_NAME, INSTORE_SCOPES, runCreateApiClient } from "./lib/api-client.mjs";
import { parseFlags, redact, resolveTarget, usageExit, UsageError } from "./lib/ctp.mjs";

const USAGE = `Usage: node scripts/create-api-client.mjs --project-key <key> --region <region> [--name <name>] [--confirmed]

Options:
  --project-key <key>  The commercetools Project key (default: PROJECT_KEY or CTP_PROJECT_KEY).
  --region <region>    Region as in mc.{region}.commercetools.com, for example europe-west1.gcp.
  --name <name>        Name of the API client (default: ${DEFAULT_NAME}).
  --confirmed          The user saw the plan and said yes. Without it nothing is created.

Scope: the Merchant Center's Admin client, ${INSTORE_SCOPES.join(", ")} for this Project only.
The session comes from scripts/sign-in.mjs; the token is read from
~/.commercetools/mc-credentials.json and never printed. The values are written to
./.commercetools-instore/<projectKey>/api-client-<clientId>.env (mode 600).

Prints one JSON object. Exit 0: plan printed or client created. Exit 1: the request failed.
Exit 2: bad arguments. Exit 4: sign-in needed (needs.command).`;

let flags;
try {
  ({ flags } = parseFlags(process.argv.slice(2), {
    values: ["project-key", "region", "name"],
    booleans: ["confirmed", "help"],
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
const { body, code, secrets } = await runCreateApiClient({ ...flags, "project-key": target.projectKey, region: target.region });
process.stdout.write(redact(JSON.stringify(body, null, 2), secrets) + "\n");
process.exit(code);
