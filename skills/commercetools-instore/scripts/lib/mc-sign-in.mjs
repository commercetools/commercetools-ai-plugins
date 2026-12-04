import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readExpiry, readMarker, readSession, writeMarker } from "./credentials.mjs";

// The one scope creating an API client needs. The API Clients API accepts only
// manage_api_clients, not manage_project.
export const API_CLIENT_SCOPE = "manage_api_clients";

const REGION = /^[a-z0-9-]+\.(gcp|aws)$/;
const PROJECT = /^[a-z0-9_-]+$/i;
const POLL_MS = 500;

// The region and project key are interpolated into the Merchant Center API host and headers
// that carry the session token, so a value that could change the host is rejected.
export function targetErrors(region, project) {
  const errors = {};
  if (!region || !REGION.test(region)) errors.region = "Use the region part of mc.<region>.commercetools.com, for example europe-west1.gcp.";
  if (!project || !PROJECT.test(project)) errors["project-key"] = "Pass the Project key.";
  return Object.keys(errors).length ? errors : null;
}

export function mcApiUrl(region) {
  return `https://mc-api.${region}.commercetools.com`;
}

// The sign-in runs the user's own installed Merchant Center CLI; the skill never downloads it.
export const MC_CLI_INSTALL = "npm install --global @commercetools-frontend/mc-scripts";

// Absolute, so the command works from the user's working directory, which does not hold the skill.
const SIGN_IN_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "sign-in.mjs");
const shellQuote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

export function signInCommand(region, project, { force = false } = {}) {
  return `node ${shellQuote(SIGN_IN_SCRIPT)} --project-key ${project} --region ${region}${force ? " --force" : ""}`;
}

// True when a session this skill's sign-in stored for this project and scope is still valid.
export function hasMatchingSession({ api, project, home, env }) {
  if (env.MC_ACCESS_TOKEN) return true;
  const marker = readMarker({ mcApiUrl: api, home });
  return Boolean(
    marker &&
      marker.project === project &&
      marker.scope === API_CLIENT_SCOPE &&
      marker.expiresAt === readExpiry({ mcApiUrl: api, home }) &&
      readSession({ mcApiUrl: api, home, env }).valid,
  );
}

// The login the custom-application and commercetools-mcp scripts start, with the project and
// scope passed explicitly. mc-scripts falls back to CTP_PROJECT_KEY and CTP_OAUTH_SCOPES from the
// environment, which would bind the session to whatever the shell has, so the child doesn't see them.
const loginArgs = (api, project) => [
  "login", "--mc-api-url", api,
  "--project-key", project, "--oauth-scope", API_CLIENT_SCOPE, "--force",
];

export function notInstalled() {
  return {
    ok: false,
    error: "The Merchant Center CLI (mc-scripts) is not installed.",
    needs: {
      ctx: "install",
      command: MC_CLI_INSTALL,
      hint: "Show the user this command and ask them to run it in their own terminal. Then run the sign-in again.",
    },
  };
}

function signedIn(region, via, expiry) {
  return {
    ok: true,
    signedIn: true,
    region,
    via,
    ...(expiry ? { expiresAt: new Date(expiry * 1000).toISOString() } : {}),
    next: "Run scripts/create-api-client.mjs again.",
  };
}

// Starts the login, forwards its output to stderr (the sign-in URL is on one of its streams), and
// returns when a new valid session is stored, the login ends, or the timeout passes. The login
// gets its own process group: mc-scripts can leave a callback server running after it reports
// success, and ending the group ends that server too.
export async function runSignIn(flags, { home = os.homedir(), env = process.env, spawnImpl = spawn, platform = process.platform } = {}) {
  const region = flags.region;
  const project = flags["project-key"];
  const timeoutSec = Number(flags.timeout ?? 300);
  const errors = targetErrors(region, project) ?? {};
  if (!Number.isInteger(timeoutSec) || timeoutSec < 1 || timeoutSec > 3600) errors.timeout = "Pass a whole number of seconds between 1 and 3600.";
  if (Object.keys(errors).length) return { body: { ok: false, errors }, code: 2 };

  const api = mcApiUrl(region);
  const before = readExpiry({ mcApiUrl: api, home });
  if (!flags.force && !env.MC_ACCESS_TOKEN && hasMatchingSession({ api, project, home, env })) {
    return { body: signedIn(region, "session", before), code: 0 };
  }

  const { CTP_PROJECT_KEY, CTP_OAUTH_SCOPES, ...cleanEnv } = env;
  // On Windows the global install is a .cmd shim, which only a shell can start. Every argument
  // is fixed or validated by targetErrors (region and project key patterns), so none comes
  // unchecked from the user.
  const windows = platform === "win32";
  const child = spawnImpl("mc-scripts", loginArgs(api, project), {
    detached: !windows,
    shell: windows,
    env: { ...cleanEnv, FORCE_COLOR: "0", NO_COLOR: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let exited = false;
  let exitCode = null;
  let spawnError = null;
  child.on("exit", (code) => { exited = true; exitCode = code; });
  child.on("error", (e) => { exited = true; spawnError = e; });
  // Everything the login prints goes to stderr, so stdout stays one JSON object.
  // The Windows shell reports a missing command on stderr instead of ENOENT.
  let missingOnWindows = false;
  child.stdout?.on("data", (d) => process.stderr.write(d));
  child.stderr?.on("data", (d) => {
    if (windows && /is not recognized as an internal or external command/i.test(String(d))) missingOnWindows = true;
    process.stderr.write(d);
  });

  const finish = (body, code) => {
    if (child.pid) {
      if (windows) {
        // No process groups on Windows: end the shell and everything it started.
        try { spawnImpl("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch { child.kill?.(); }
      } else {
        try { process.kill(-child.pid, "SIGTERM"); } catch { child.kill?.(); }
      }
    }
    return { body, code };
  };
  // Ready only for a session that differs from the one found at the start: the new login's own.
  const sessionReady = () => {
    if (!readSession({ mcApiUrl: api, home, env }).valid) return null;
    const expiry = readExpiry({ mcApiUrl: api, home });
    return expiry !== before ? expiry ?? true : null;
  };

  const deadline = Date.now() + timeoutSec * 1000;
  for (;;) {
    const expiry = sessionReady();
    if (expiry) {
      if (expiry !== true) writeMarker({ mcApiUrl: api, home, project, scope: API_CLIENT_SCOPE, expiresAt: expiry });
      return finish(signedIn(region, "mc-scripts", expiry === true ? null : expiry), 0);
    }
    if (spawnError?.code === "ENOENT" || (exited && missingOnWindows)) return finish(notInstalled(), 1);
    if (spawnError) return finish({ ok: false, error: `Could not start mc-scripts: ${spawnError.message}` }, 1);
    if (exited) {
      if (sessionReady()) continue;
      const error = exitCode === 0
        ? "The login finished but no new session was stored."
        : `mc-scripts login exited with ${exitCode}. Its output is on stderr.`;
      return finish({ ok: false, error }, 1);
    }
    if (Date.now() >= deadline) {
      return finish({ ok: false, error: `The sign-in was not completed within ${timeoutSec} seconds. Run it again for a new URL.` }, 3);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}
