#!/usr/bin/env node
// Signs in to the InStore API as an InStore Center administrator and stores the
// session token for the other scripts. The user runs this in their own
// terminal: it asks for the username and password there (the password is not
// echoed), so neither ever reaches the agent or the conversation.
//
// Writes, next to the API client's .env file:
//   .commercetools-instore/<projectKey>/instore-token         the token (mode 600)
//   .commercetools-instore/<projectKey>/instore-refresh-token the refreshToken cookie, for switch (mode 600)
//   .commercetools-instore/<projectKey>/instore-session.json  environment, region, hosts and tenant
// The token, the refresh token and the password are never printed.
//
// A sign-in lands on the user's default tenant. When an earlier session picked another one (with
// instore-tenant.mjs switch), it switches back and checks the result. If that fails, nothing is
// written: the stored files stay as they were, so no later run changes another tenant.

import readline from "node:readline";

import {
  fetchWithTimeout,
  instoreHosts,
  instoreRefreshFile,
  instoreSessionFile,
  instoreTokenFile,
  parseFlags,
  readInstoreSession,
  resolveTarget,
  usageExit,
  UsageError,
  writeInstoreSession,
  refreshTokenFrom,
  writePrivateFile,
} from "./lib/ctp.mjs";
import { InstoreApi } from "./lib/tenant.mjs";

const USAGE = `Usage: node scripts/instore-login.mjs --project-key <key> --region <region> [--environment <name>] [--reset-tenant]

Run it in your own terminal: it asks for your InStore Center username and password.

Options:
  --project-key <key>   The commercetools Project the InStore environment connects to; the token
                        is stored next to that Project's files.
  --region <region>     InStore region, as in api.instore.{region}.commercetools.com.
  --environment <name>  InStore environment (default: production); see scripts/instore-urls.mjs.
  --reset-tenant        Forget the tenant picked before and keep the default tenant of the sign-in.
                        Pick the tenant again afterwards with instore-tenant.mjs list and switch.

Exit 0: signed in. Exit 1: the sign-in failed, or the tenant picked before could not be restored
(nothing was written). Exit 2: bad arguments or no terminal.`;

let flags;
try {
  ({ flags } = parseFlags(process.argv.slice(2), { values: ["project-key", "region", "environment"], booleans: ["help", "reset-tenant"] }));
} catch (err) {
  if (err instanceof UsageError) usageExit(err.message, USAGE);
  throw err;
}
if (flags.help) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}

const { projectKey } = resolveTarget(flags);
const region = flags.region;
const environment = flags.environment ?? "production";
if (!projectKey || !region) usageExit("Pass --project-key and --region.", USAGE);
const hosts = instoreHosts(region, { environment });
if (!hosts) usageExit(`InStore ${environment} is not hosted in ${region}. See scripts/instore-urls.mjs.`, USAGE);
if (!process.stdin.isTTY) {
  usageExit("Run this in your own terminal, not through the agent: it asks for your InStore Center password.", USAGE);
}

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    if (hidden) {
      // Print the prompt, then swallow the echo of every key typed.
      rl._writeToOutput = (text) => {
        if (text.includes(question)) process.stderr.write(question);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stderr.write("\n");
      resolve(answer);
    });
  });
}

process.stderr.write(`InStore Center sign-in (${environment}, ${region})\n`);
const username = (await ask("Username: ")).trim();
const password = await ask("Password: ", { hidden: true });
if (!username || !password) usageExit("Username and password are both needed.", USAGE);

let res;
try {
  res = await fetchWithTimeout(fetch, `${hosts.api}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
} catch (err) {
  process.stdout.write(JSON.stringify({ ok: false, error: `Request failed: ${err.message}` }, null, 2) + "\n");
  process.exit(1);
}
const body = await res.json().catch(() => ({}));
if (!res.ok || !body.success || !body.token) {
  process.stdout.write(JSON.stringify({ ok: false, status: res.status, error: "The InStore API rejected the sign-in. Check the username and password, and that this is the right environment and region." }, null, 2) + "\n");
  process.exit(1);
}

// The tenant picked before this sign-in (with switch). A login lands on the user's default tenant,
// so without restoring it the next commands would change another tenant than the one confirmed.
const previous = readInstoreSession(projectKey);
const wantTenant = !flags["reset-tenant"] && previous?.environment === environment && previous?.region === region
  ? previous.tenantId ?? null
  : null;

let token = body.token;
// The refreshToken cookie is needed to switch tenants later.
let refreshToken = refreshTokenFrom(res);
let tenantId = null;
let clientId = null;
let tenantNote = null;
try {
  const ctx = await new InstoreApi({ apiUrl: hosts.api, token }).context();
  tenantId = ctx.tenant_id ?? null;
  clientId = ctx.client_id ?? null;
  if (wantTenant && tenantId !== wantTenant) {
    if (!refreshToken) throw new Error("the sign-in returned no refresh token");
    const sw = await new InstoreApi({ apiUrl: hosts.api, token }).switchTenant(clientId, wantTenant, refreshToken);
    if (!sw.token) throw new Error("the switch returned no token");
    // Check the new token, not the switch's word for it.
    const after = await new InstoreApi({ apiUrl: hosts.api, token: sw.token }).context();
    if (after.tenant_id !== wantTenant) throw new Error("the token is still for another tenant");
    token = sw.token;
    if (sw.refreshToken) refreshToken = sw.refreshToken;
    tenantId = wantTenant;
    clientId = after.client_id ?? clientId;
    tenantNote = `Switched back to tenant ${wantTenant}, the one picked before this sign-in.`;
  }
} catch (err) {
  if (wantTenant) {
    // Fail closed: keep the stored files as they were, so no later run changes another tenant.
    process.stdout.write(JSON.stringify({
      ok: false,
      signedIn: false,
      environment,
      region,
      tenantId: wantTenant,
      error: `Signed in, but could not switch back to tenant ${wantTenant}, the one picked before (${String(err.message).replace(/\.$/, "")}). Nothing was saved.`,
      next: "Go back to the agent and say the sign-in failed. To start over on your default tenant, run this command again with --reset-tenant, then pick the tenant again with the agent.",
    }, null, 2) + "\n");
    process.exit(1);
  }
  // No tenant to restore: the token is saved, and the agent confirms the tenant with list.
  tenantId = null;
}

writePrivateFile(instoreTokenFile(projectKey), token + "\n");
if (refreshToken) writePrivateFile(instoreRefreshFile(projectKey), refreshToken + "\n");
writeInstoreSession(projectKey, {
  environment, region, hosts, signedInAt: new Date().toISOString(),
  ...(clientId ? { clientId } : {}),
  ...(tenantId ? { tenantId } : {}),
});
process.stdout.write(JSON.stringify({
  ok: true,
  signedIn: true,
  environment,
  region,
  tenantId,
  ...(tenantNote ? { tenant: tenantNote } : {}),
  tokenFile: instoreTokenFile(projectKey),
  refreshTokenFile: refreshToken ? instoreRefreshFile(projectKey) : null,
  sessionFile: instoreSessionFile(projectKey),
  next: "Signed in. Go back to the agent and say you are done.",
}, null, 2) + "\n");
