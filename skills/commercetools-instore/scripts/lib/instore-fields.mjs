// The Custom Fields InStore requires, as the InStore Center's Environment >
// Custom Fields tab maps them: the tenant setting key (upper-cased, it is the
// "Required Attribute" label on that tab) and the field name the Custom Field
// Type defines. null: the tab leaves that attribute unmapped.
// The field names differ in places from the defaults in the docs' Custom
// Fields reference; these names are what the environment uses.
export const TENANT_FIELD_MAPPING = {
  customer_paymentaccountids_field: "paymentAccountIds",
  lineitem_fulfillment_field: "fulfillment",
  lineitem_isgift_field: "isGift",
  lineitem_mistid_field: "instoreTransactionId",
  lineitem_priceoverrideapprover_field: "priceOverrideApprover",
  lineitem_priceoverridecode_field: "priceOverrideCode",
  lineitem_priceoverridetype_field: "priceOverrideType",
  lineitem_priceoverridevalue_field: "priceOverrideValue",
  lineitem_purchaselineitemid_field: "purchaseLineItemId",
  lineitem_purchaseorderid_field: "purchaseOrderId",
  lineitem_returncomment_field: "returnComment",
  lineitem_salespersonid_field: "salespersonId",
  order_emailtriggered_field: null,
  order_locationid_field: "locationId",
  order_ordertype_field: "orderType",
  order_sequence_number_field: "sequenceNumber",
  order_userid_field: "inStore-userId",
  order_workstationid_field: "workstationId",
  payment_accountname_field: "creditAccountName",
  payment_accountnumber_field: "creditAccountNumber",
  payment_barcode_field: "walletBarcode",
  payment_cashrounding_field: "cashRounding",
  payment_customernumber_field: "customerNumber",
  payment_externalId_field: null,
  payment_issuerid_field: "issuerId",
  payment_mistid_field: "instoreTransactionId",
  payment_processor_field: "paymentProcessor",
};

export const DEFAULT_RECEIPT_TEXT_ATTRIBUTE = "receipt-text";

// Environment > Integration Settings: each URL is a path on the region's
// InStore POS backend.
export const INTEGRATION_SETTINGS = {
  cart_retrieval_url: ["Cart Retrieval URL", "/checkout/"],
  key_sync_url: ["Key Sync URL", "/tenant/"],
  return_cart_retrieval_url: ["Return Cart Retrieval URL", "/refund/"],
  token_retrieval_url: ["Token Retrieval URL", "/usertoken/"],
  webhook_url: ["Webhook URL", "/webhook/"],
};

