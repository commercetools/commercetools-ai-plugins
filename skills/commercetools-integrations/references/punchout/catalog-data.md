---
name: punchout-catalog-data
description: "The product data a punchout integration needs: the unit of measure and classification that e-procurement systems expect on every requisition line, helpful extras such as the manufacturer, the variant attributes the PunchOut connector reads them from, and which products to offer in punchout."
metadata:
  contentType: REFERENCE
  area:
    - connect
    - punchout
    - integration
---

# Catalog data

Part of phase 2 in [overview.md](./overview.md).

## Product data the e-procurement system expects

The e-procurement system shows every line of the transferred cart as a requisition line, which the buyer's company approves, budgets and books. The one that matters most is the **unit of measure**. The rest is optional but helps the buyer book and recognise the item: the **classification**, a code in a scheme such as UNSPSC or eCl@ss, and the **manufacturer name and part number**.

A cart transfers even without them: the connector, or the gateway, fills in what is missing where it can. But a line with a wrong or missing unit is what buyers' systems flag or refuse first, and the merchant only finds out from the buyer.

The connector looks for this data in variant attributes with these names:

| Attribute | What it holds |
|---|---|
| `unitOfMeasure` | The unit the price is for |
| `classification` | The product's classification code |
| `classificationScheme` | The scheme of that code, such as `UNSPSC` |
| `manufacturerName` | The manufacturer |
| `manufacturerPartNumber` | The manufacturer's part number |

The site can also send any of these values for each line when it transfers the cart, and they replace what the connector would read. So what matters is where the merchant's data lives, because that decides how the transfer is built. Ask the merchant, for each piece of data, whether they have it and where it lives:

| Where the data lives | What the transfer does |
|---|---|
| In variant attributes with the names above | Nothing: the connector reads them |
| In commercetools, under other attributes | The site reads those attributes and sends the values with the transfer |
| Outside commercetools, such as a PIM or an ERP, or it depends on the buyer | The site fetches the values and sends them with the transfer |
| Nowhere yet | Decide with the merchant whether to enrich the catalog first, or transfer without it for now |

Record the answer in the requirements block: it is what the transfer in [punchout-session.md](./punchout-session.md#the-transfer-call) implements. Adding or renaming attributes so the connector reads them directly is also an option when the data will be maintained in commercetools.

**Unit of measure.** cXML buyers expect UN/CEFACT Recommendation 20 codes, such as `EA` (each), `BX` (box) or `KGM` (kilogram). The unit must match what the price is for: a product sold in boxes of 12 is `BX` with the price of one box. Which codes a buyer accepts varies, so ask the merchant to confirm them with its main buyers.

**Custom line items** have no product, so they carry the same data as custom fields with the same names. Prefer real products, and keep custom line items for charges and services, such as a handling fee.

Adding attributes changes the merchant's product types and products. Show the plan, the product types and the number of products affected, and wait for the user's yes before running it. Never fill real catalogs with placeholder values: a wrong classification is worse than a missing one, because nobody notices it.

## Which products to offer in punchout

The connector transfers whatever is in the cart, so the site decides what a requisitioner can add. Ask the merchant whether some products should not be offered through punchout, and apply it the way the site already restricts its assortment (store, business unit, product selection). Candidates to propose, some of which will not apply:

- Products that cannot become a requisition line: those without a unit or classification that cannot be filled in, made-to-order or configurable products whose price is only known later, and services priced at checkout.
- Assortments and prices agreed per buyer, such as contract catalogs. They apply when the site resolves the business unit and store at punchout sign-in as it does at a normal login ([punchout-session.md](./punchout-session.md#the-start-url)).
