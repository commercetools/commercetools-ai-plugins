import os from "node:os";

import { readSession } from "./credentials.mjs";
import { workFile, writePrivateFile } from "./ctp.mjs";
import { hasMatchingSession, MC_CLI_INSTALL, mcApiUrl, signInCommand, targetErrors } from "./mc-sign-in.mjs";

// The scope of the client the InStore Center's Project Settings use: the Merchant Center's
// "Admin client" template, which this connection uses. manage_project
// covers every resource of the Project but not API clients, so the client cannot create others.
export const INSTORE_SCOPES = ["manage_project"];

export const DEFAULT_NAME = "InStore Center";
const NAME = /^[\w .()-]{1,128}$/;

// The Merchant Center GraphQL gateway; `ctp` targets the commercetools API of the Project in
// x-project-key. The session token works only on this host, never on api.<region>.
const headers = (token, project) => ({
  Accept: "application/json",
  "Content-Type": "application/json",
  "x-graphql-target": "ctp",
  "x-application-id": "__local:instore",
  Authorization: `Bearer ${token}`,
  "x-project-key": project,
});

export const scopeString = (project) => INSTORE_SCOPES.map((s) => `${s}:${project}`).join(" ");

// The variable names of the Merchant Center's "Environment Variables (.env)" download, so the
// setup reference names the same variables whichever way the client was made.
export function envFile({ project, region, client }) {
  return [
    `CTP_PROJECT_KEY=${project}`,
    `CTP_CLIENT_SECRET=${client.secret}`,
    `CTP_CLIENT_ID=${client.id}`,
    `CTP_AUTH_URL=https://auth.${region}.commercetools.com`,
    `CTP_API_URL=https://api.${region}.commercetools.com`,
    `CTP_SCOPES=${client.scope.split(" ").join(",")}`,
    "",
  ].join("\n");
}

function needsSignIn(flags, reason, opts) {
  return {
    body: {
      ok: false,
      needs: {
        ctx: "signIn",
        reason,
        command: signInCommand(flags.region, flags["project-key"], opts),
        hint: "Show the user this command and say it signs them in to the Merchant Center in a browser with their installed Merchant Center CLI (mc-scripts). Use the AskUserQuestion tool to get their explicit yes before running it. Then run it in the background, show the user the sign-in URL it prints on stderr, and wait for it to end. When it prints \"ok\": true, run this script again.",
        install: MC_CLI_INSTALL,
        installHint: "If the sign-in reports that mc-scripts is not installed, ask the user to run this install command in their own terminal, then run the sign-in again.",
      },
    },
    code: 4,
  };
}

function tokenOverride() {
  return {
    body: {
      ok: false,
      error: "MC_ACCESS_TOKEN is set and cannot manage API clients in this Project. It takes precedence over a Merchant Center sign-in, so signing in again does not help.",
      next: "Ask the user to unset MC_ACCESS_TOKEN in the terminal the agent runs from (or replace it with a token that has manage_api_clients for this Project), restart the agent from there, and run this script again.",
    },
    code: 1,
  };
}

async function graphql(fetchImpl, api, token, project, query, variables) {
  const res = await fetchImpl(`${api}/graphql`, {
    method: "POST",
    headers: headers(token, project),
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json().catch(() => ({}));
  const err = body.errors?.[0] ?? (res.status < 200 || res.status >= 300 ? body : null);
  return { body, err, status: res.status };
}

// Turns a GraphQL error into the JSON result. insufficient_scope means the session is real but
// lacks the scope, which a new sign-in fixes. Any other refusal (usually the user's Merchant
// Center permissions) does not, so the Merchant Center form is the fallback.
function failure(flags, { err, status }, env) {
  if ((err.extensions?.code ?? err.code) === "insufficient_scope") {
    // MC_ACCESS_TOKEN wins over the stored session, so a new browser sign-in would not be used.
    if (env.MC_ACCESS_TOKEN) return tokenOverride();
    return needsSignIn(flags, "The session cannot manage API clients in this Project. Sign in again.", { force: true });
  }
  return {
    body: {
      ok: false,
      error: err.message ?? "The Merchant Center API refused the request.",
      code: err.extensions?.code ?? err.code ?? status,
      fallback: "The user creates the client in the Merchant Center: Settings > Developer settings > Create new API client, with the Admin client scope template, and downloads Environment Variables (.env).",
    },
    code: 1,
  };
}

export async function runCreateApiClient(flags, { home = os.homedir(), env = process.env, fetchImpl = fetch } = {}) {
  const project = flags["project-key"];
  const region = flags.region;
  const name = flags.name ?? DEFAULT_NAME;
  const errors = targetErrors(region, project) ?? {};
  if (!NAME.test(name)) errors.name = "Letters, digits, spaces and . ( ) - _, at most 128 characters.";
  if (Object.keys(errors).length) return { body: { ok: false, errors }, code: 2 };

  const api = mcApiUrl(region);
  const session = readSession({ mcApiUrl: api, home, env });
  if (!session.valid) return needsSignIn(flags, session.reason);
  if (!hasMatchingSession({ api, project, home, env })) {
    return needsSignIn(flags, `The stored session was not made for creating API clients in ${project}.`);
  }

  const scope = scopeString(project);
  const plan = { projectKey: project, region, name, scopes: INSTORE_SCOPES };

  if (!flags.confirmed) {
    // Existing clients with the same name: their secret cannot be read again, so they only help
    // if the user still has its values.
    let r;
    try {
      r = await graphql(fetchImpl, api, session.token, project,
        "query($where: String) { apiClients(where: $where, limit: 20) { results { id name scope createdAt } } }",
        { where: `name = ${JSON.stringify(name)}` });
    } catch (e) {
      return { body: { ok: false, error: `Request failed: ${e.message}` }, code: 1 };
    }
    if (r.err) return failure(flags, r, env);
    const existing = (r.body.data?.apiClients?.results ?? []).map(({ id, createdAt, scope: s }) => ({
      id,
      createdAt,
      sameScopes: s.split(" ").sort().join(" ") === scope.split(" ").sort().join(" "),
    }));
    return {
      body: {
        ok: true,
        stage: "plan",
        changed: false,
        plan,
        existing,
        next: existing.length
          ? "A client with this name exists. Its secret is shown only once, at creation. Use the AskUserQuestion tool to ask whether the user still has its values (then nothing is created) or wants a new client. For a new one, run the same command with --confirmed after their explicit yes."
          : "Show this plan to the user. Use the AskUserQuestion tool to get their explicit yes, then run the same command with --confirmed.",
      },
      code: 0,
    };
  }

  let r;
  try {
    r = await graphql(fetchImpl, api, session.token, project,
      "mutation($draft: CreateApiClient!) { createApiClient(draft: $draft) { id name scope secret } }",
      { draft: { name, scope } });
  } catch (e) {
    return { body: { ok: false, error: `Request failed: ${e.message}` }, code: 1 };
  }
  if (r.err) return failure(flags, r, env);
  const client = r.body.data?.createApiClient;
  if (!client?.id || !client?.secret) {
    return { body: { ok: false, error: "The response carried no client ID or secret." }, code: 1 };
  }

  // The secret goes to a private file only, never to stdout: the agent's output is the chat.
  const file = workFile(project, `api-client-${client.id}.env`);
  writePrivateFile(file, envFile({ project, region, client }));
  return {
    body: {
      ok: true,
      stage: "created",
      changed: true,
      name: client.name,
      clientId: client.id,
      scopes: client.scope.split(" "),
      file,
      next: "Tell the user the client was created and its values are in this file, readable only by them. Do not open the file: pass it to instore-tenant.mjs project-settings as --env-file.",
    },
    code: 0,
    secrets: [client.secret],
  };
}
