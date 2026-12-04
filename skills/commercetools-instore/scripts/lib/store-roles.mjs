// The two Store Roles every InStore environment of this setup gets, with the
// same names as roles in the identity provider: the POS grants a user the
// permissions of each Store Role whose name matches a role in their token.
// Permission names: https://docs.commercetools.com/instore/use-the-instore-center/store-roles.md#store-role-permissions

const ALL_PERMISSIONS = [
  "Payment", "CashIn", "CashOut", "Refund", "CashCount", "TransferOut", "TransferIn", "SafeDeposit",
  "BankDeposit", "CashAudit", "DeviceManagement", "Reprint", "DeleteLineItemOnPayment",
  "DeleteLineItemOnRefund", "LineItemDiscountPercent", "LineItemDiscountAmount", "LineItemPriceChange",
  "UnreceiptedReturns", "ReceiptedReturns", "OrderItems", "SaveCartAsWishlist", "RemoveCart", "AddCoupon",
  "SellItem", "SaveItemToWishlist", "ResumeCart", "SuspendCart",
];

const ASSOCIATE = new Set([
  "Payment", "Refund", "Reprint", "ReceiptedReturns", "OrderItems", "SaveCartAsWishlist", "RemoveCart",
  "SellItem", "SaveItemToWishlist", "ResumeCart", "SuspendCart",
]);

export const STORE_ROLES = [
  { name: "StoreAssociate", description: "Store Associate", parameterSet: "Default", granted: (p) => ASSOCIATE.has(p) },
  // Every permission, DeviceManagement included: activating a location needs it.
  { name: "StoreManager", description: "Store Manager", parameterSet: "Default", granted: () => true },
].map(({ granted, ...role }) => ({
  ...role,
  permissions: Object.fromEntries(ALL_PERMISSIONS.map((p) => [p, granted(p)])),
}));

export const STORE_ROLE_NAMES = STORE_ROLES.map((r) => r.name);


// Every permission, in the order the InStore API takes them.
export const PERMISSION_ORDER = ["Payment", "CashIn", "CashOut", "Refund", "Manage Users", "Administration", "Manage Companies", "Manage Parameter Defaults", "Manage Default Receipt Templates", "Manage Default Reference Lists", "Manage Administrative Roles", "CashCount", "TransferOut", "TransferIn", "SafeDeposit", "BankDeposit", "CashAudit", "DeviceManagement", "Reprint", "DeleteLineItemOnPayment", "DeleteLineItemOnRefund", "LineItemDiscountPercent", "LineItemDiscountAmount", "LineItemPriceChange", "UnreceiptedReturns", "ReceiptedReturns", "OrderItems", "SaveCartAsWishlist", "RemoveCart", "AddCoupon", "SellItem", "SaveItemToWishlist", "ResumeCart", "SuspendCart"];

// The POST /role body of a Store Role: every permission with its value, and the parameter set.
export function roleBody(role) {
  return {
    name: role.name,
    description: role.description,
    permissions: PERMISSION_ORDER.map((name) => ({ name, value: role.permissions[name] === true })),
    parameters: role.parameterSet,
  };
}

