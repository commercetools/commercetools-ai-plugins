// Shared helpers for the InStore scripts: the Project key and region, the
// InStore hosts of a region, the InStore Center admin token, and the JSON
// result every script prints. The scripts never hold commercetools credentials:
// the Project itself is read and changed through Commerce MCP.
// Node 18+ built-ins only, so the skill runs without an install step.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// Regions with a hosted InStore Center (docs: /instore/implement-instore/general/hosts).
export const INSTORE_REGIONS = [
  "us-central1.gcp",
  "europe-west1.gcp",
  "eu-central-1.aws",
  "australia-southeast1.gcp",
];

// Regions with a hosted InStore POS, its backend (the audience the POS
// requests tokens for) and the InStore API.
export const POS_REGIONS = [...INSTORE_REGIONS, "us-east-2.aws"];

// Hosts outside production are not public. A source-only file next to this one
// lists them by region as the domain that replaces commercetools.com; it is
// never published, so a public install offers production only.
const OTHER_ENVIRONMENTS_FILE = path.join(SKILL_DIR, "scripts", "lib", ".instore-environments.json");

function otherEnvironments() {
  try {
    return JSON.parse(fs.readFileSync(OTHER_ENVIRONMENTS_FILE, "utf8"));
  } catch {
    return {};
  }
}

// The InStore environments this install can reach, each with its regions.
export function instoreEnvironments() {
  return { production: POS_REGIONS, ...Object.fromEntries(Object.entries(otherEnvironments()).map(([env, byRegion]) => [env, Object.keys(byRegion)])) };
}

// Every InStore host of an environment and region, or null where InStore is not
// hosted. With a Project key, the hosts saved by instore-login.mjs win: they are
// the environment and region the user chose, which can differ from the Project's.
export function instoreHosts(region, { environment = "production", projectKey } = {}) {
  if (projectKey) {
    const saved = readInstoreSession(projectKey);
    if (saved?.hosts) return saved.hosts;
  }
  let domain = null;
  if (environment === "production") domain = POS_REGIONS.includes(region) ? "commercetools.com" : null;
  else domain = otherEnvironments()[environment]?.[region] ?? null;
  if (!domain) return null;
  return {
    pos: `https://app.instore-pos.${region}.${domain}`,
    backend: `https://instore-bff.${region}.${domain}`,
    api: `https://api.instore.${region}.${domain}`,
    center: environment === "production" ? instoreCenterUrl(region) : `https://center.instore.${region}.${domain}`,
  };
}

// The Project and region the script works for: --project-key and --region,
// else the PROJECT_KEY / API_URL (or CTP_PROJECT_KEY / CTP_API_URL) variables
// the user exported for Commerce MCP. A region is the part of
// https://api.{region}.commercetools.com.
export function resolveTarget(flags, env = process.env) {
  const projectKey = flags["project-key"] ?? env.PROJECT_KEY ?? env.CTP_PROJECT_KEY ?? null;
  const apiUrl = env.API_URL ?? env.CTP_API_URL;
  const region = flags.region ?? (apiUrl ? regionOf(apiUrl, "api") : null);
  return { projectKey, region };
}

// https://api.us-central1.gcp.commercetools.com -> "us-central1.gcp"
export function regionOf(url, service) {
  try {
    const host = new URL(url).hostname;
    const m = host.match(new RegExp(`^${service}\\.(.+)\\.commercetools\\.com$`));
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

export function instoreCenterUrl(region) {
  return INSTORE_REGIONS.includes(region) ? `https://center.instore.${region}.commercetools.com` : null;
}

export class UsageError extends Error {}

// Minimal flag parser: --name value, --flag (boolean when listed in booleans).
export function parseFlags(argv, { values = [], booleans = [] } = {}) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const [name, inline] = arg.slice(2).split(/=(.*)/s, 2);
    if (booleans.includes(name)) {
      // A switch takes no value: --confirmed=false must not read as a yes.
      if (inline !== undefined) throw new UsageError(`--${name} takes no value; leave it out instead`);
      flags[name] = true;
    } else if (values.includes(name)) {
      const value = inline ?? argv[++i];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`--${name} needs a value`);
      flags[name] = value;
    } else {
      throw new UsageError(`unknown option --${name}`);
    }
  }
  return { flags, positional };
}

export async function fetchWithTimeout(fetchImpl, url, init, ms = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// `secrets` is one value or a list; empty values are skipped. Each is also redacted as it
// appears inside serialized JSON (quotes, backslashes and control characters escaped).
export function redact(text, secrets) {
  if (!text) return text;
  let out = String(text);
  for (const s of [secrets].flat()) {
    if (!s) continue;
    const str = String(s);
    for (const form of new Set([JSON.stringify(str).slice(1, -1), str])) out = out.split(form).join("***");
  }
  return out;
}

// Every script prints one JSON object on stdout. Exit 0: ok. Exit 1: a check
// or step failed (read `checks` and `error`). Exit 2: bad arguments.
export function finish(result, secrets) {
  process.stdout.write(redact(JSON.stringify(result, null, 2), secrets) + "\n");
  process.exit(result.ok ? 0 : 1);
}

export function usageExit(message, usage) {
  process.stderr.write(`${message}\n\n${usage}\n`);
  process.exit(2);
}

export const check = (id, status, detail) => ({ id, status, detail });

// InStore tenant IDs: four groups of four, like 1971-6e97-2631-13cd.
export const TENANT_ID = /^[0-9a-z]{4}(-[0-9a-z]{4}){3}$/i;

// Per-Project files the scripts write live under ./.commercetools-instore,
// which is git-ignored as a whole the first time one is written.
export function workFile(projectKey, name) {
  return path.resolve(".commercetools-instore", projectKey ?? "unknown-project", name);
}

export function writePrivateFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const root = path.resolve(".commercetools-instore");
  if (file.startsWith(root + path.sep) && !fs.existsSync(path.join(root, ".gitignore"))) {
    fs.writeFileSync(path.join(root, ".gitignore"), "*\n");
  }
  // `mode` applies only when the file is created, so an existing file is narrowed first.
  const fd = fs.openSync(file, "w", 0o600);
  try {
    fs.fchmodSync(fd, 0o600);
    fs.writeFileSync(fd, content);
  } finally {
    fs.closeSync(fd);
  }
}

// A secret the user saved to a file: an InStore token copied with its header
// name, or an API key. Throws UsageError when the file is missing.
export function readSecretFile(file, flag) {
  const p = path.resolve(file);
  if (!fs.existsSync(p)) throw new UsageError(`${flag} ${p} does not exist`);
  return fs.readFileSync(p, "utf8").trim().replace(/^(Bearer|token:)\s*/i, "");
}

// Where instore-login.mjs keeps the InStore Center admin token (mode 600) and
// the non-secret session: environment, region, hosts, client and tenant IDs.
// Both sit next to the API client's .env file.
export const instoreTokenFile = (projectKey) => workFile(projectKey, "instore-token");
export const instoreSessionFile = (projectKey) => workFile(projectKey, "instore-session.json");
export const instoreRefreshFile = (projectKey) => workFile(projectKey, "instore-refresh-token");

// The refreshToken cookie the InStore API sets on login and switch. Switching
// tenants needs it; the switch can set a new one, which replaces the stored one.
export function refreshTokenFrom(res) {
  const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
  for (const c of cookies) {
    const m = c.match(/(?:^|,\s*)refreshToken=([^;,\s]+)/);
    if (m) return m[1];
  }
  return null;
}

export function readRefreshToken(projectKey) {
  try {
    return fs.readFileSync(instoreRefreshFile(projectKey), "utf8").trim() || null;
  } catch {
    return null;
  }
}

export function readInstoreSession(projectKey) {
  try {
    return JSON.parse(fs.readFileSync(instoreSessionFile(projectKey), "utf8"));
  } catch {
    return null;
  }
}

export function writeInstoreSession(projectKey, session) {
  writePrivateFile(instoreSessionFile(projectKey), JSON.stringify(session, null, 2) + "\n");
}

// The InStore Center admin token: the file instore-login.mjs wrote for this Project.
// There is no override: the token comes from the user's own sign-in only.
export function instoreToken(projectKey) {
  if (projectKey && fs.existsSync(instoreTokenFile(projectKey))) return readSecretFile(instoreTokenFile(projectKey), "token file");
  return null;
}

export const INSTORE_TOKEN_HELP =
  "No InStore Center admin token for this Project. The user signs in in their own terminal with login.command; it stores the token for this Project.";

// Quotes a value for a command the user pastes into their own shell.
export const shellQuote = (s) => (/^[\w@%+=:,./-]+$/.test(String(s)) ? String(s) : `'${String(s).replace(/'/g, `'\\''`)}'`);

const scriptPath = (name) => path.join(SKILL_DIR, "scripts", name);

// The instore-login.mjs command for the user's own terminal, with the absolute
// path and every value filled in. It starts with a cd into the directory the
// scripts run from, because the token is stored there: run anywhere else, the
// sign-in lands where the agent never looks.
//
// `ask` is the AskUserQuestion input that carries the command. In Claude Code the
// text the agent writes before a question is collapsed while the question is
// open, so a command shown only in the message never reaches the user.
export function instoreLoginCommand(projectKey, region, environment) {
  const command = `cd ${shellQuote(process.cwd())} && node ${shellQuote(scriptPath("instore-login.mjs"))} --project-key ${shellQuote(projectKey)} --region ${shellQuote(region)} --environment ${shellQuote(environment)}`;
  return {
    command,
    runIn: "The user's own terminal (a new Terminal window), not through the agent and not with !: it asks for the InStore Center username and password. The command changes into the right directory itself.",
    ask: {
      questions: [{
        header: "Sign in",
        question: `Sign in to InStore ${environment} (${region}) in your own terminal, not in this chat: it asks for your InStore Center username and password. Copy and run:\n\n${command}\n\nSigned in, or stuck?`,
        multiSelect: false,
        options: [
          {
            label: "Signed in",
            description: `I ran ${command} in my terminal and it printed "ok": true.`,
            preview: `${command}`,
          },
          {
            label: "Stuck",
            description: `Running ${command} printed an error, or I can't run it.`,
            preview: `${command}`,
          },
        ],
      }],
    },
  };
}

// What every run that prints `login` tells the agent.
export const LOGIN_NEXT = "The user signs in in their own terminal. Ask with the AskUserQuestion tool, passing login.ask as is: it carries login.command in the question and in each option, because the text you write before a question is hidden while it is open. You may also show login.command in a bash code block, but never only there. Do not run it yourself.";

// The sign-in the user runs in their own terminal, as `login` (an absolute path
// with every value filled in, so the agent shows it as printed) and the `next`
// that says so. The stored session's environment and region win: they are the
// ones the user picked. With no session, a region given and only production
// reachable, it is production in that region. Otherwise there is no command
// yet, and `next` sends the agent to instore-urls.mjs to ask for the choice.
export function instoreSignIn(projectKey, { region, environment } = {}) {
  const session = readInstoreSession(projectKey);
  const env = session?.environment ?? environment ?? (Object.keys(instoreEnvironments()).length === 1 ? "production" : null);
  const reg = session?.region ?? region;
  if (env && reg && instoreHosts(reg, { environment: env })) {
    return {
      login: instoreLoginCommand(projectKey, reg, env),
      next: LOGIN_NEXT + " On \"Signed in\", run this command again." +
        (session ? "" : ` No InStore session is stored, so this is ${env} in ${reg}, the region passed: if the user said the tenant is in another region or environment, get the command from node ${shellQuote(scriptPath("instore-urls.mjs"))} instead.`),
    };
  }
  return {
    next: `Run node ${shellQuote(scriptPath("instore-urls.mjs"))} to list the InStore environments and regions, use the AskUserQuestion tool to ask which one the tenant is in, then run it again with --region, --environment and --project-key ${shellQuote(projectKey)}, and show the user its login.command as that run's next says.`,
  };
}
