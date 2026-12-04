// Locations of an InStore tenant: the location types, the create payload and
// its checks, and the paged list. Used by scripts/instore-locations.mjs.

// The location types (entry codes), with their English labels.
export const LOCATION_TYPES = {
  "01": "Retail Store",
  "02": "Popup Store",
  "03": "Outlet Store",
  "04": "Kiosk",
};

export const PAGE_SIZE = 10;

const REQUIRED = [
  ["locationId", "--location-id"],
  ["name", "--name"],
  ["description", "--description"],
  ["addressLine1", "--address-line-1"],
  ["city", "--city"],
  ["state", "--state"],
  ["postalCode", "--postal-code"],
];


// The create payload: the fields the user supplies, plus the fixed ones the
// InStore Center sends for a new location.
export function locationPayload(input, tenant) {
  return {
    key: input.locationId,
    name: input.name,
    description: input.description,
    locale: input.locale,
    locationType: input.locationType,
    parameterName: input.parameters ?? "Default",
    templateName: input.templates ?? "Default",
    status: "pending",
    safeId: "default",
    addressLine1: input.addressLine1,
    addressLine2: input.addressLine2 ?? "",
    city: input.city,
    state: input.state,
    postalCode: input.postalCode,
    phone: input.phone ?? "",
    cardPaymentProcessor: "None",
    cardProcessorName: "",
    giftCardProcessor: "None",
    giftCardProcessorName: "",
    walletProcessor: "None",
    walletProcessorName: "",
    payOnAccountProcessor: "None",
    payOnAccountProcessorName: "",
    taxId: "",
    referenceList: [],
  };
}

// Checks the input against the tenant. Returns the list of problems.
export function locationErrors(input, tenant) {
  const errors = [];
  for (const [field, flag] of REQUIRED) {
    if (!input[field] || !String(input[field]).trim()) errors.push(`${flag} is required.`);
  }
  const langs = tenant.supported_languages ?? [];
  if (!input.locale) errors.push("--locale is required: one of the tenant's supported languages.");
  else if (!langs.includes(input.locale)) errors.push(`--locale ${input.locale} is not a supported language of the tenant (${langs.join(", ") || "none"}).`);
  if (!LOCATION_TYPES[input.locationType]) errors.push(`--location-type takes one of ${Object.keys(LOCATION_TYPES).join(", ")}.`);
  return errors;
}

// Every location, read page by page with limit, offset and withTotal.
export async function allLocations(api, tenantId) {
  const out = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await api.call("GET", `/${encodeURIComponent(tenantId)}/locations?limit=${PAGE_SIZE}&offset=${offset}&withTotal=true`);
    const items = Array.isArray(page) ? page : page?.results ?? [];
    out.push(...items);
    const total = Array.isArray(page) ? null : page?.total;
    if (items.length < PAGE_SIZE || (total !== null && total !== undefined && out.length >= total)) break;
  }
  return out;
}

export const summaryLocation = (l) => ({
  id: l.id ?? l._id ?? null,
  locationId: l.key,
  name: l.name,
  locationType: l.locationType,
  status: l.status ?? null,
  city: l.city ?? null,
});
