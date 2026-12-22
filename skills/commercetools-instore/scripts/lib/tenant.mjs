// The InStore API calls behind scripts/instore-tenant.mjs: the client's tenants,
// switching between them, reading the tenant's configuration, and the three
// settings updates the InStore Center's Environment tabs make. Every request
// carries the InStore Center admin token from instore-login.mjs in the `token`
// header. Secrets (the token, the API client secret, the integration keys) are
// never part of a result.

import fs from "node:fs";
import path from "node:path";

import { fetchWithTimeout, refreshTokenFrom, SKILL_DIR } from "./ctp.mjs";
import { INTEGRATION_SETTINGS, TENANT_FIELD_MAPPING } from "./instore-fields.mjs";

// Project Settings: the Type key setting of each resource, matched to the
// Type payloads in types/ by resourceTypeIds.
const TYPE_KEY_FIELDS = {
  order: "order_type",
  "line-item": "lineitem_type",
  customer: "customer_type",
  payment: "payment_type",
  transaction: "transaction_type",
};

// The Project connection settings, in the order the Project Settings tab shows them.
const CONNECTION_FIELDS = ["project_key", "client_id", "auth_url", "host", "scopes"];

// Integration Settings keys: the tenant reports only whether each is set. They
// are required to save the tab, but InStore no longer uses their values, so an
// unset key gets the fixed placeholder INTEGRATION_KEY_PLACEHOLDER.
// At least 12 characters: the InStore API rejects shorter values (400, MinLength<12>).
export const INTEGRATION_KEY_PLACEHOLDER = "instore-placeholder";
export const INTEGRATION_SECRETS = {
  sync_api_key: "hasSyncApiKey",
  callback_api_key: "hasCallbackApiKey",
  webhook_verification_key: "hasWebhookVerificationKey",
};

export const BARCODE_ATTRIBUTE = /^[A-Za-z0-9_-]{2,256}$/;

export const display = (t) => `${t.tenant_label} (${t.tenant_name}, Tenant ID: ${t.tenant_id})`;

export function typeKeys(dir = path.join(SKILL_DIR, "types")) {
  const keys = {};
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const type = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    for (const resource of type.resourceTypeIds) if (TYPE_KEY_FIELDS[resource]) keys[TYPE_KEY_FIELDS[resource]] = type.key;
  }
  return keys;
}

// What the tenant holds, by Environment tab, without any secret.
export function summary(tenant) {
  const c = tenant.ct_config ?? {};
  const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k] ?? null]));
  return {
    tenantId: tenant.tenant_id,
    tenant: display(tenant),
    production: tenant.production ?? null,
    baseCurrency: tenant.base_currency ?? null,
    baseLocale: tenant.base_locale ?? null,
    supportedLanguages: tenant.supported_languages ?? [],
    projectSettings: {
      ...pick(c, [...CONNECTION_FIELDS, ...Object.values(TYPE_KEY_FIELDS)]),
      hasClientSecret: c.hasClientSecret ?? false,
      cart_key_prefix: tenant.cart_key_prefix ?? null,
      cart_key_sequence_length: tenant.cart_key_sequence_length ?? null,
    },
    customFields: pick(c, [...Object.keys(TENANT_FIELD_MAPPING), "product_barcode_scan_attribute", "product_receipt_text_attribute"]),
    integrationSettings: {
      ...pick(tenant, Object.keys(INTEGRATION_SETTINGS)),
      ...Object.fromEntries(Object.values(INTEGRATION_SECRETS).map((k) => [k, tenant[k] ?? false])),
    },
  };
}

// Each setting whose value changes, as { setting, from, to }.
export function diff(before, after) {
  return Object.keys(after)
    .filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k]))
    .map((k) => ({ setting: k, from: before[k] ?? null, to: after[k] }));
}

// KEY=VALUE lines, as the Merchant Center's "Environment Variables (.env)" download.
export function parseEnvFile(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

export class InstoreApi {
  constructor({ apiUrl, token, fetchImpl = fetch }) {
    this.apiUrl = apiUrl;
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  async call(method, pathname, body, headers = {}) {
    return (await this.request(method, pathname, body, headers)).json;
  }

  async request(method, pathname, body, headers = {}) {
    const res = await fetchWithTimeout(this.fetchImpl, `${this.apiUrl}${pathname}`, {
      method,
      headers: { "Content-Type": "application/json", token: this.token, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(
        res.status === 401 || res.status === 403
          ? `The InStore API refused the token (${res.status}). It expired, or the user is not an InStore Center administrator: the user signs in again with login.command.`
          : `${method} ${pathname} returned ${res.status}${json?.message ? `: ${json.message}` : ""}.`,
      );
      err.status = res.status;
      // The API's error body, for callers that report its errors[] (path, message).
      err.body = json;
      throw err;
    }
    return { json, res };
  }

  context() { return this.call("GET", "/context"); }
  tenants(clientId) { return this.call("GET", `/clienttenants/${encodeURIComponent(clientId)}`); }
  // The switch needs the refreshToken cookie from login; it returns a new token
  // and, usually, a new refreshToken cookie. Returns { token, refreshToken }.
  async switchTenant(clientId, tenantId, refreshToken) {
    const { json, res } = await this.request("POST", "/switchtenant", { client_id: clientId, tenant_id: tenantId }, { Cookie: `refreshToken=${refreshToken}` });
    return { token: json?.token ?? null, refreshToken: refreshTokenFrom(res) };
  }
  tenant() { return this.call("GET", "/tenant"); }
  put(section, body) { return this.call("PUT", `/tenant/${section}`, body); }
}

// --- the updates: each returns { body or steps, changes, secrets, verify } ----

export function projectSettingsUpdate(tenant, { env, projectKey, cartKeyPrefix, cartKeySequenceLength, keys = typeKeys() }) {
  const errors = [];
  for (const k of ["CTP_PROJECT_KEY", "CTP_CLIENT_ID", "CTP_CLIENT_SECRET", "CTP_AUTH_URL", "CTP_API_URL", "CTP_SCOPES"]) {
    if (!env[k]) errors.push(`The .env file has no ${k}.`);
  }
  if (env.CTP_PROJECT_KEY && env.CTP_PROJECT_KEY !== projectKey) errors.push(`The .env file is for ${env.CTP_PROJECT_KEY}, not ${projectKey}.`);
  if (cartKeyPrefix !== undefined && !/^\d{1,6}$/.test(cartKeyPrefix)) errors.push("--cart-key-prefix takes 1 to 6 digits.");
  if (cartKeySequenceLength !== undefined && !(/^\d+$/.test(cartKeySequenceLength) && +cartKeySequenceLength >= 3 && +cartKeySequenceLength <= 12)) {
    errors.push("--cart-key-sequence-length takes a number from 3 to 12.");
  }
  if (errors.length) return { errors };

  const connection = {
    project_key: env.CTP_PROJECT_KEY,
    client_id: env.CTP_CLIENT_ID,
    auth_url: env.CTP_AUTH_URL.replace(/\/+$/, ""),
    host: env.CTP_API_URL.replace(/\/+$/, ""),
    scopes: env.CTP_SCOPES.split(/[\s,]+/).filter(Boolean).join(","),
    ...keys,
  };
  const cart = {
    ...(cartKeyPrefix !== undefined ? { cart_key_prefix: Number(cartKeyPrefix) } : {}),
    cart_key_sequence_length: cartKeySequenceLength !== undefined ? Number(cartKeySequenceLength) : tenant.cart_key_sequence_length ?? 6,
  };
  const before = summary(tenant).projectSettings;
  const changes = [
    ...diff(before, { ...connection, ...cart }),
    { setting: "client_secret", from: before.hasClientSecret ? "(set)" : null, to: `(from ${env.__file ?? "the .env file"})` },
  ];
  return {
    body: { ...tenant, ct_config: { ...tenant.ct_config, ...connection, client_secret: env.CTP_CLIENT_SECRET }, ...cart },
    changes,
    secrets: [env.CTP_CLIENT_SECRET],
    verify: (saved) => {
      const s = summary(saved).projectSettings;
      const wrong = Object.entries({ ...connection, ...cart }).filter(([k, v]) => String(s[k]) !== String(v)).map(([k]) => k);
      if (!s.hasClientSecret) wrong.push("hasClientSecret");
      return wrong;
    },
  };
}

export function customFieldsUpdate(tenant, { barcodeAttribute, receiptTextAttribute }) {
  if (!BARCODE_ATTRIBUTE.test(barcodeAttribute ?? "")) return { errors: ["--barcode-attribute takes 2 to 256 letters, digits, - or _."] };
  if (!BARCODE_ATTRIBUTE.test(receiptTextAttribute ?? "")) return { errors: ["--receipt-text-attribute takes 2 to 256 letters, digits, - or _."] };
  // The endpoint wants every field: one left out is an error. Unmapped ones are "None".
  const ctConfig = {
    ...Object.fromEntries(Object.entries(TENANT_FIELD_MAPPING).map(([k, v]) => [k, v ?? "None"])),
    product_barcode_scan_attribute: barcodeAttribute,
    product_receipt_text_attribute: receiptTextAttribute,
  };
  return {
    // tenant_id here is the tenant's database _id (24 characters), not its Tenant ID:
    // the API rejects the Tenant ID with 400.
    body: { ct_config: ctConfig, tenant_id: tenant._id },
    changes: diff(summary(tenant).customFields, ctConfig),
    secrets: [],
    verify: (saved) => {
      const s = summary(saved).customFields;
      return Object.entries(ctConfig).filter(([k, v]) => s[k] !== v).map(([k]) => k);
    },
  };
}

export function integrationSettingsUpdate(tenant, { bffUrl }) {
  const urls = Object.fromEntries(Object.entries(INTEGRATION_SETTINGS).map(([k, [, p]]) => [k, `${bffUrl}${p}`]));
  // Only keys not set yet get the placeholder, so a set key is left as is.
  const keys = Object.fromEntries(Object.entries(INTEGRATION_SECRETS).filter(([, has]) => !tenant[has]).map(([k]) => [k, INTEGRATION_KEY_PLACEHOLDER]));
  const changes = [
    ...diff(summary(tenant).integrationSettings, urls),
    ...Object.keys(keys).map((k) => ({ setting: k, from: null, to: INTEGRATION_KEY_PLACEHOLDER })),
  ];
  return {
    body: { ...tenant, ...urls, ...keys },
    changes,
    secrets: [],
    verify: (saved) => {
      const s = summary(saved).integrationSettings;
      return [
        ...Object.entries(urls).filter(([k, v]) => s[k] !== v).map(([k]) => k),
        ...Object.values(INTEGRATION_SECRETS).filter((has) => !s[has]),
      ];
    },
  };
}

// The languages InStore supports; a tenant's supported languages come from this
// list, whatever languages the Project has.
export const SUPPORTED_LANGUAGES = [
  "en-US", "en-GB", "en-CA", "fr-CA", "fr-FR", "es-ES", "es-MX", "en-AU",
  "en-NZ", "en-IE", "nb-NO", "de-DE", "de-AT", "sv-SE", "fi-FI", "da-DK",
];

// Environment > General Info, in the order the InStore Center saves it:
// supported languages, then base locale and currency (the locale must be one of
// the languages), then parameters and templates. Each step is one PUT of the
// whole tenant with that step's fields.
export function generalInfoUpdate(tenant, { languages, baseLocale, baseCurrency, parameters, templates }) {
  const errors = [];
  const langs = languages === undefined
    ? tenant.supported_languages ?? []
    : [...new Set(languages.split(",").map((l) => l.trim()).filter(Boolean))];
  const unknown = langs.filter((l) => !SUPPORTED_LANGUAGES.includes(l));
  if (unknown.length) errors.push(`InStore does not support ${unknown.join(", ")}. Supported: ${SUPPORTED_LANGUAGES.join(", ")}.`);
  if (!langs.length) errors.push(`Pass --languages: at least one of ${SUPPORTED_LANGUAGES.join(", ")}.`);
  const locale = baseLocale ?? tenant.base_locale ?? langs[0];
  if (langs.length && !langs.includes(locale)) errors.push(`The base locale ${locale} must be one of the supported languages (${langs.join(", ")}).`);
  const currency = baseCurrency ?? tenant.base_currency;
  if (!/^[A-Z]{3}$/.test(currency ?? "")) errors.push("--base-currency takes a three-letter ISO 4217 code, such as USD.");
  if (errors.length) return { errors };

  // The parameter and template sets the tenant uses, by name. Without a name, the
  // tenant keeps what it has, and a tenant with none gets "None".
  const sets = {
    parameters: parameters ?? (tenant.parameters && tenant.parameters !== "None" ? tenant.parameters : "None"),
    templates: templates ?? (tenant.templates && tenant.templates !== "None" ? tenant.templates : "None"),
  };
  const steps = [
    { supported_languages: langs },
    { base_locale: locale, base_currency: currency },
    { parameters: sets.parameters, templates: sets.templates },
  ];
  const target = Object.assign({}, ...steps);
  const changes = diff(tenant, target);
  return {
    // Only the steps that change something are sent.
    steps: steps.filter((st) => diff(tenant, st).length),
    changes,
    secrets: [],
    verify: (saved) => Object.entries(target).filter(([k, v]) => JSON.stringify(saved[k]) !== JSON.stringify(v)).map(([k]) => k),
  };
}
