#!/usr/bin/env node
// Connects Auth0 to an InStore tenant, so store staff sign in to the InStore POS
// with their Auth0 users and roles.
//
//   roles   the Store Roles to create in the InStore Center, and in the provider
//   urls    the values to enter in the identity provider for this region
//   init    writes the tenant's IdP configuration file from the provider's
//           OIDC discovery document
//   check   validates that file against the provider and, optionally, a test
//           user's access token (decoded locally, never sent anywhere)
//   apply   shows the request that sets the configuration on the tenant; with
//           --confirmed, sends it
//
// Changes nothing remote except `apply --confirmed`. Locally, init writes the configuration
// file, and check fills an empty jwksUri in it from the provider. The IdP client secret and the InStore
// admin token are redacted from every output.

import fs from "node:fs";
import path from "node:path";

import {
  check,
  fetchWithTimeout,
  finish,
  INSTORE_TOKEN_HELP,
  instoreSignIn,
  instoreHosts,
  instoreToken,
  instoreTokenFile,
  parseFlags,
  POS_REGIONS,
  resolveTarget,
  readSecretFile,
  TENANT_ID,
  usageExit,
  UsageError,
  workFile,
  writePrivateFile,
} from "./lib/ctp.mjs";
import { PERMISSION_ORDER, STORE_ROLE_NAMES, STORE_ROLES } from "./lib/store-roles.mjs";

const USAGE = `Usage: node scripts/identity-provider.mjs <roles|urls|init|check|apply> [options]

  roles   Print the Store Roles to create in the InStore Center and as provider roles;
          with the admin token, compare them with the environment's Store Roles.
  urls    Print the values to enter in the identity provider for the region.
  init    Write the tenant's IdP configuration file from OIDC discovery.
  check   Validate the configuration file, and a test user's token if given.
  apply   Show the request that sets the configuration on the tenant;
          with --confirmed, send it.

Options:
  --project-key <key>          The commercetools Project key (default: PROJECT_KEY or CTP_PROJECT_KEY).
                               Names the work folder; init, check and apply need it.
  --region <region>            Region as in api.{region}.commercetools.com (default: from API_URL
                               or CTP_API_URL).
  --tenant-id <id>             InStore tenant ID (Environment > Integration Settings).
  --location-id <id>           With urls: also print the POS URL for this location.
  --workstation-id <id>        With urls: workstation in the POS URL (default 01).
  --authority <url>            init: the Auth0 domain, e.g. https://<tenant>.us.auth0.com. Left out,
                               the file gets an empty authority (and jwksUri) for the user to fill in,
                               and the audience as issuer; check then fills jwksUri from the provider.
  --client-id <id>             init: client ID of the provider's POS application. Left out, the
                               file gets an empty clientId for the user to fill in.
  --audience <url>             init: API identifier the tokens are issued for
                               (default: the region's InStore API identifier).
  --roles-claim <name>         init: claim holding the roles (default roles).
  --roles-namespace <url>      init: namespace prefix of the roles claim (default https://instore.app).
                               A value already ending in /<roles-claim>, such as https://instore.app/roles,
                               is the full claim name.
  --issuer <url|audience>      init: the issuer the tokens are checked against, when it is not the provider's.
                               \`audience\` uses the audience value, as a working InStore tenant does.
                               Default: the provider's issuer.
  --no-roles-namespace         init: the provider puts the roles claim in the token unprefixed.
  --config <path>              The configuration file
                               (default: ./.commercetools-instore/<projectKey>/idp-config.json).
  --replace                    init: overwrite an existing configuration file.
  --token-file <path>          check: file holding a test user's access token.
  --confirmed                  apply: send the request. Only after the user approved it.

Prints one JSON object. Exit 0: done. Exit 1: a check or step failed. Exit 2: bad arguments.`;

const COMMANDS = ["roles", "urls", "init", "check", "apply"];
const DEFAULT_SCOPE = "openid profile email offline_access";

let flags;
let command;
try {
  const parsed = parseFlags(process.argv.slice(2), {
    values: [
      "project-key", "region", "tenant-id", "location-id", "workstation-id", "authority", "client-id",
      "audience", "roles-claim", "roles-namespace", "issuer", "config", "token-file",
    ],
    booleans: ["no-roles-namespace", "replace", "confirmed", "help"],
  });
  flags = parsed.flags;
  if (flags.help) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(0);
  }
  command = parsed.positional[0];
  if (!COMMANDS.includes(command)) throw new UsageError(`First argument must be one of ${COMMANDS.join(", ")}`);
  if (!["roles", "urls"].includes(command) && !resolveTarget(flags).projectKey) {
    throw new UsageError(`${command} needs --project-key`);
  }
  if (command === "apply" && !flags["tenant-id"]) throw new UsageError("apply needs --tenant-id");
} catch (err) {
  if (err instanceof UsageError) usageExit(err.message, USAGE);
  throw err;
}

const checks = [];
const result = { ok: false, stage: command, checks };
const secrets = [];

// --- roles ---------------------------------------------------------------------

// With the admin token instore-login.mjs stored, roles compares with the environment
// instead (below, once the region is known).
const storedTokenProject = resolveTarget(flags).projectKey;
const compareRoles = command === "roles" && Boolean(storedTokenProject && fs.existsSync(instoreTokenFile(storedTokenProject)));

if (command === "roles" && !compareRoles) {
  result.storeRoles = STORE_ROLES.map((r) => ({
    "Role Name": r.name,
    "Role Description": r.description,
    "Parameter Set": r.parameterSet,
    True: Object.keys(r.permissions).filter((p) => r.permissions[p]),
    False: Object.keys(r.permissions).filter((p) => !r.permissions[p]),
  }));
  result.providerRoles = STORE_ROLE_NAMES;
  checks.push(check("roles", "pass", `${STORE_ROLES.length} Store Roles`));
  result.ok = true;
  result.next =
    "Show storeRoles, one table per role. In the InStore Center, Store Roles > Add Store Role, the user enters the name, description and parameter set and sets each permission True or False as listed, then saves. Then they create roles with exactly the names in providerRoles in the identity provider.";
  finish(result, secrets);
}

// --- region and hosts ----------------------------------------------------------

const { projectKey, region } = resolveTarget(flags);
if (!region) usageExit("Pass --region, or export API_URL", USAGE);

const hosts = instoreHosts(region, { projectKey });
if (!hosts) {
  checks.push(check("region", "fail", `InStore POS is not hosted in ${region}. Hosted regions: ${POS_REGIONS.join(", ")}.`));
  finish(result, secrets);
}
result.region = region;
result.hosts = hosts;

if (compareRoles) await compareStoreRoles();
const expectedAudience = `${hosts.backend}/api`;
const expectedRedirect = `${hosts.pos}/callback`;
const configPath = flags.config ? path.resolve(flags.config) : workFile(projectKey, "idp-config.json");

const tenantId = flags["tenant-id"];
if (tenantId && !TENANT_ID.test(tenantId)) {
  checks.push(check("tenant-id", "fail", `${tenantId} is not a tenant ID. It has 16 characters in four groups, like 1971-6e97-2631-13cd, and is shown on Environment > Integration Settings.`));
  finish(result, secrets);
}

// Issuers that differ only by a trailing slash: the usual mistake.
const sameExceptSlash = (a, b) => String(a).replace(/\/$/, "") === String(b).replace(/\/$/, "");

// The claim the roles are read from. rolesNamespace is a prefix (https://instore.app)
// unless it already ends in the claim name (https://instore.app/roles), which is then the claim.
export function rolesClaimName(cfg) {
  const claim = cfg.rolesClaim ?? "roles";
  if (!cfg.rolesNamespace) return claim;
  const ns = cfg.rolesNamespace.replace(/\/$/, "");
  return ns.endsWith(`/${claim}`) ? ns : `${ns}/${claim}`;
}

// --- urls ------------------------------------------------------------------------

if (command === "urls") {
  result.application = {
    "Application type": "Regular Web Application",
    "Allowed Callback URLs": expectedRedirect,
    "Allowed Logout URLs": hosts.pos,
    "Allowed Web Origins": hosts.pos,
  };
  result.api = { "Identifier (audience)": expectedAudience, "Signing Algorithm": "RS256" };
  result.rolesClaim = "https://instore.app/roles";
  if (tenantId && flags["location-id"]) {
    const workstationId = flags["workstation-id"] ?? "01";
    result.posUrl = `${hosts.pos}/${tenantId}/${flags["location-id"]}/${workstationId}/`;
    if (!/^\d{3}$/.test(flags["location-id"])) checks.push(check("location-id", "warn", `Location IDs are usually three digits, like 001; ${flags["location-id"]} is not.`));
    if (!/^\d{2}$/.test(workstationId)) checks.push(check("workstation-id", "warn", `Workstation IDs are two digits, like 01; ${workstationId} is not.`));
  }
  checks.push(check("region", "pass", `InStore POS hosted in ${region}`));
  result.ok = true;
  result.next =
    "Show application and api to the user for their identity provider: application holds the POS application's URL settings, api the API (audience) the tokens are issued for. Roles must reach the access and ID tokens in the claim rolesClaim. Then run init with the application's authority and client ID.";
  finish(result, secrets);
}

// --- init --------------------------------------------------------------------------

if (command === "init") {
  if (fs.existsSync(configPath) && !flags.replace) {
    checks.push(check("config-file", "fail", `${configPath} exists. It may hold the client secret the user added; rerun with --replace only if they want it rewritten.`));
    finish(result, secrets);
  }
  const authority = flags.authority ? withSlash(flags.authority) : "";
  const discovery = authority ? await discover(authority) : null;
  // Without the discovery document the file would be incomplete, and with --replace it would
  // overwrite a working one and its client secret: leave the file as it is.
  if (authority && !discovery) finish(result, secrets);
  const audience = flags.audience ?? expectedAudience;
  const config = {
    type: "auth0",
    authority,
    clientId: flags["client-id"] ?? "",
    // Filled in by the user, in their own editor.
    clientSecret: "",
    // Without an authority there is no discovery document: the audience is the issuer a
    // working InStore tenant uses.
    issuer: flags.issuer === "audience" || (!authority && !flags.issuer) ? audience : flags.issuer ?? discovery?.issuer ?? authority,
    audience,
    redirectUri: expectedRedirect,
    scope: DEFAULT_SCOPE,
    ...(discovery?.jwks_uri ? { jwksUri: discovery.jwks_uri } : authority ? {} : { jwksUri: "" }),
    rolesClaim: flags["roles-claim"] ?? "roles",
    ...(flags["no-roles-namespace"] ? {} : { rolesNamespace: flags["roles-namespace"] ?? "https://instore.app" }),
  };
  writePrivateFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
  result.config = configPath;
  result.values = config;
  result.ok = checks.every((c) => c.status !== "fail");
  const toFill = [!authority && '"authority" (the Auth0 domain, such as https://<tenant>.us.auth0.com)', !flags["client-id"] && '"clientId"', '"clientSecret"'].filter(Boolean);
  result.toFill = toFill;
  result.next = result.ok
    ? `Wrote ${configPath}. The user fills in ${toFill.join(", ")} from the Auth0 application, in their own editor, and never pastes the secret into the chat. Then run check, ideally with --token-file holding a test user's access token.`
    : "Fix the failed checks and rerun init.";
  finish(result, secrets);
}

// --- check / apply -------------------------------------------------------------------

const config = readConfig();
secrets.push(config.clientSecret);
await validate(config);

if (command === "check") {
  if (flags["token-file"]) {
    let token;
    try {
      token = readSecretFile(flags["token-file"], "--token-file");
    } catch (err) {
      if (err instanceof UsageError) usageExit(err.message, USAGE);
      throw err;
    }
    checkToken(config, token);
  }
  else checks.push(check("token", "warn", "No --token-file: the roles in a real token are not checked."));
  result.ok = checks.every((c) => c.status !== "fail");
  result.next = result.ok
    ? "Run apply with --tenant-id to review the request."
    : "Fix the failed checks in the identity provider or the configuration file, then rerun check.";
  finish(result, secrets);
}

if (command === "apply") {
  const url = `${hosts.api}/${projectKey}/instore-tenants/${tenantId}/idp-config`;
  result.request = { method: "PUT", url, body: { ...config, ...(config.clientSecret ? { clientSecret: "***" } : {}) } };
  if (checks.some((c) => c.status === "fail")) {
    result.next = "Fix the failed checks before applying.";
    finish(result, secrets);
  }
  if (!flags.confirmed) {
    result.ok = true;
    result.next =
      "Show request to the user. PUT replaces the tenant's whole IdP configuration, and POS sign-in uses it from then on. Use the AskUserQuestion tool to get their explicit yes, then rerun with --confirmed and the InStore Center admin token.";
    finish(result, secrets);
  }
  let token;
  try {
    token = instoreToken(projectKey);
  } catch (err) {
    if (err instanceof UsageError) usageExit(err.message, USAGE);
    throw err;
  }
  if (!token) {
    checks.push(check("instore-token", "fail", INSTORE_TOKEN_HELP));
    Object.assign(result, instoreSignIn(projectKey, { region }));
    finish(result, secrets);
  }
  secrets.push(token);
  const res = await fetchWithTimeout(fetch, url, {
    method: "PUT",
    headers: { token, "Content-Type": "application/json" },
    body: JSON.stringify(config),
  }).catch((err) => ({ status: 0, text: async () => err.message }));
  const body = await res.text().catch(() => "");
  result.response = { status: res.status, body: tryJson(body) };
  if (res.status >= 200 && res.status < 300) {
    checks.push(check("apply", "pass", `Tenant ${tenantId} uses the IdP configuration`));
    result.ok = true;
    result.next = "Every POS user needs a role in the identity provider whose name matches a Store Role of this environment. Sign in to the POS with a test user to confirm.";
  } else {
    const hint =
      res.status === 401 || res.status === 403
        ? " The InStore token expired, or is for another tenant: the user signs in again with login.command, then instore-tenant.mjs switch picks this tenant if list shows another one."
        : "";
    checks.push(check("apply", "fail", `PUT returned HTTP ${res.status}.${hint}`));
    if (hint) Object.assign(result, instoreSignIn(projectKey, { region }));
  }
  finish(result, secrets);
}

// --- helpers ---------------------------------------------------------------------------

// Reads the environment's Store Roles (GET {InStore API}/role, the tenant comes
// from the token) and lists each expected role that is missing or differs.
async function compareStoreRoles() {
  let token;
  try {
    token = instoreToken(projectKey);
  } catch (err) {
    if (err instanceof UsageError) usageExit(err.message, USAGE);
    throw err;
  }
  secrets.push(token);
  const res = await fetchWithTimeout(fetch, `${hosts.api}/role`, { headers: { token } }).catch((err) => ({ status: 0, json: async () => err.message }));
  const body = await res.json().catch(() => null);
  if (res.status !== 200 || !Array.isArray(body)) {
    const hint = res.status === 401 || res.status === 403 ? " The InStore token expired, or is for another tenant: the user signs in again with login.command, then instore-tenant.mjs switch picks this tenant if list shows another one." : "";
    if (hint) Object.assign(result, instoreSignIn(projectKey, { region }));
    checks.push(check("store-roles", "fail", `Reading the Store Roles returned HTTP ${res.status}.${hint}`));
    finish(result, secrets);
  }
  result.differences = [];
  for (const want of STORE_ROLES) {
    const have = body.find((r) => r.name === want.name);
    if (!have) {
      result.differences.push({ role: want.name, missing: true });
      continue;
    }
    const perms = Object.fromEntries((have.permissions ?? []).map((p) => [p.name, p.value === true]));
    // Every permission the InStore API knows, the administration ones included: a permission the
    // role should not have counts as a difference too.
    const wrong = PERMISSION_ORDER.filter((p) => (perms[p] ?? false) !== (want.permissions[p] === true))
      .map((p) => `${p} should be ${want.permissions[p] === true ? "True" : "False"}`);
    if (have.parameters && have.parameters !== want.parameterSet) wrong.push(`Parameter Set should be ${want.parameterSet}`);
    if (wrong.length) result.differences.push({ role: want.name, change: wrong });
  }
  result.otherRoles = body.map((r) => r.name).filter((n) => !STORE_ROLE_NAMES.includes(n));
  checks.push(
    result.differences.length
      ? check("store-roles", "fail", `${result.differences.length} Store Roles are missing or differ. Show differences; the user fixes them on InStore Center > Store Roles, then rerun roles.`)
      : check("store-roles", "pass", `${STORE_ROLE_NAMES.join(" and ")} exist with the expected permissions`),
  );
  result.providerRoles = STORE_ROLE_NAMES;
  result.ok = !result.differences.length;
  if (result.ok) result.next = "Create roles with exactly the names in providerRoles in the identity provider.";
  finish(result, secrets);
}

function withSlash(url) {
  return url.endsWith("/") ? url : `${url}/`;
}

async function discover(authority) {
  const url = `${authority}.well-known/openid-configuration`;
  try {
    const res = await fetchWithTimeout(fetch, url, {});
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const doc = await res.json();
    checks.push(check("discovery", "pass", `issuer ${doc.issuer}`));
    return doc;
  } catch (err) {
    checks.push(check("discovery", "fail", `No OIDC discovery document at ${url} (${err.message}). Check the authority: it is the provider's base URL, e.g. https://<tenant>.auth0.com/.`));
    return null;
  }
}

function readConfig() {
  if (!fs.existsSync(configPath)) {
    checks.push(check("config-file", "fail", `${configPath} does not exist. Run init first.`));
    finish(result, secrets);
  }
  try {
    return JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch {
    // The parser's message quotes part of the file, which can be the client secret: never print it.
    checks.push(check("config-file", "fail", `${configPath} is not valid JSON. Check that every value, the client secret included, is in double quotes and that commas separate the entries.`));
    finish(result, secrets);
  }
}

async function validate(cfg) {
  result.config = configPath;
  const missing = ["authority", "clientId", "issuer", "audience", "redirectUri"].filter((k) => !cfg[k]);
  checks.push(
    missing.length
      ? check("required-fields", "fail", `Missing ${missing.join(", ")}`)
      : check("required-fields", "pass", "authority, clientId, issuer, audience and redirectUri set"),
  );
  // The POS application is a regular web application, which has a client secret.
  checks.push(cfg.clientSecret
    ? check("client-secret", "pass", "clientSecret is set in the file")
    : check("client-secret", "fail", `clientSecret is missing. The user adds the Auth0 application's Client Secret to ${configPath} as "clientSecret", in their own editor, and never pastes it into the chat.`));
  const notHttps = ["authority", "issuer", "redirectUri", "jwksUri"].filter((k) => cfg[k] && !String(cfg[k]).startsWith("https://"));
  if (notHttps.length) checks.push(check("https", "fail", `Not an https URL: ${notHttps.join(", ")}`));
  checks.push(
    cfg.redirectUri === expectedRedirect
      ? check("redirect-uri", "pass", expectedRedirect)
      : check("redirect-uri", "fail", `redirectUri must be ${expectedRedirect} for ${region}, and the same URL must be an allowed callback URL in the provider.`),
  );
  if (cfg.audience !== expectedAudience) {
    checks.push(check("audience", "warn", `audience is ${cfg.audience}; the region's InStore API identifier is ${expectedAudience}. Keep it only if the provider's API identifier is deliberately different.`));
  }
  if (!cfg.authority) return;
  const doc = await discover(withSlash(cfg.authority));
  if (!doc) return;
  // A file written without --authority, or edited by hand, can have an empty jwksUri or issuer:
  // fill them from the provider, keeping every other value, the client secret included.
  const filled = [];
  if (!cfg.jwksUri && doc.jwks_uri) { cfg.jwksUri = doc.jwks_uri; filled.push(`jwksUri ${doc.jwks_uri}`); }
  if (!cfg.issuer && doc.issuer) { cfg.issuer = doc.issuer; filled.push(`issuer ${doc.issuer}`); }
  if (filled.length) {
    writePrivateFile(configPath, `${JSON.stringify(cfg, null, 2)}\n`);
    checks.push(check("filled", "pass", `Empty values set from the provider: ${filled.join(", ")}.`));
    const i = checks.findIndex((c) => c.id === "required-fields");
    const missing = ["authority", "clientId", "issuer", "audience", "redirectUri"].filter((k) => !cfg[k]);
    checks[i] = missing.length
      ? check("required-fields", "fail", `Missing ${missing.join(", ")}`)
      : check("required-fields", "pass", "authority, clientId, issuer, audience and redirectUri set");
  }
  checks.push(
    doc.issuer === cfg.issuer
      ? check("issuer", "pass", "issuer matches the provider")
      : sameExceptSlash(doc.issuer, cfg.issuer)
        ? check("issuer", "fail", `issuer must be exactly ${doc.issuer}, as the provider publishes it. A missing or extra trailing slash makes every token fail validation.`)
        : check("issuer", "warn", `issuer is ${cfg.issuer}; the provider publishes ${doc.issuer}. A working InStore tenant uses the audience value here, so confirm it with a real sign-in.`),
  );
  if (cfg.jwksUri && doc.jwks_uri && cfg.jwksUri !== doc.jwks_uri) {
    checks.push(check("jwks-uri", "fail", `jwksUri must be ${doc.jwks_uri}, as the provider publishes it.`));
  }
}

// Decodes the token locally; the signature is the backend's job, this checks
// the claims the configuration depends on.
function checkToken(cfg, token) {
  secrets.push(token);
  let claims;
  try {
    claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
  } catch {
    checks.push(check("token", "fail", "The token file does not hold a JWT."));
    return;
  }
  const aud = [claims.aud].flat();
  checks.push(
    aud.includes(cfg.audience)
      ? check("token-audience", "pass", "aud contains the configured audience")
      : check("token-audience", "fail", `aud is ${aud.join(", ") || "missing"}, not ${cfg.audience}. The POS application must be granted user access to that API in the provider; an ID token instead of an access token also fails here.`),
  );
  checks.push(
    claims.iss === cfg.issuer || (!sameExceptSlash(cfg.issuer, cfg.authority) && claims.iss === withSlash(cfg.authority))
      ? check("token-issuer", "pass", "iss matches issuer, or the provider's authority when issuer is set to another URL")
      : check("token-issuer", "fail", `iss is ${claims.iss}, the configuration says ${cfg.issuer}.`),
  );
  if (claims.exp && claims.exp * 1000 < Date.now()) {
    checks.push(check("token-expiry", "warn", "The token has expired; its claims were still checked."));
  }
  const claimName = rolesClaimName(cfg);
  const roles = claims[claimName];
  if (Array.isArray(roles) && roles.length) {
    result.tokenRoles = roles;
    checks.push(check("token-roles", "pass", `${claimName}: ${roles.join(", ")}. Each must match a Store Role name of the environment exactly.`));
    const unknown = roles.filter((r) => !STORE_ROLE_NAMES.includes(r));
    if (unknown.length === roles.length) {
      checks.push(check("token-store-roles", "warn", `None of ${roles.join(", ")} is ${STORE_ROLE_NAMES.join(" or ")}. Fine only if the environment has Store Roles with those exact names; otherwise rename the role in the provider.`));
    }
  } else {
    checks.push(check("token-roles", "fail", `No roles in claim ${claimName}. Assign the user a role in the provider, and make the provider add roles to access and ID tokens under that claim.`));
  }
}

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 500);
  }
}
