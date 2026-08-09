# Urban Outfitters Consignee Parser Hardening Design

## Context

The real `UR PO.pdf` renders separate PDF columns into one text line:
`Ship To: Ship via : OCEAN`. The generic explicit-label extractor currently
interprets everything after the first colon as the consignee legal name. This
creates a pending candidate named `Ship via : OCEAN` with the default 98%
field confidence.

The source also contains a usable ship-to block. Its fulfilment-centre name and
address lines are mixed with unrelated right-hand metadata such as Season,
Booking PO, Channel, and VAT Code.

## Approved approach

Use two defensive layers:

1. The generic PDF master-data extractor rejects a value when it starts with a
   second label/value expression. This prevents collapsed adjacent columns from
   becoming a legal name or another master-data value.
2. The Urban Outfitters parser recognises the explicit `Ship To` section and
   extracts the fulfilment-centre name, postal address, and country code. It
   strips known adjacent metadata instead of copying the flattened whole line.

The Urban Outfitters parser version advances so future source-file records show
which extraction behavior produced their data.

## Data flow

The generic extractor runs first and retains only structurally credible,
explicitly labelled fields. The Urban Outfitters parser then adds a customer-
specific consignee group only when all of the following are present:

- an explicit `Ship To` marker;
- a fulfilment-centre name in the following block;
- at least one usable address line.

The consignee group contains source provenance for every field. Candidate
generation remains unchanged: it groups those fields into a pending consignee
candidate which still requires administrator review before becoming formal
master data.

## Confidence and failure behavior

The structured Urban Outfitters block uses a lower confidence than a clean
single-field label because the PDF row layout has been flattened. Missing or
ambiguous blocks produce no consignee candidate. They never fall back to
`Ship via`, booking, channel, VAT, or other operational metadata.

Existing accepted PO records are not rewritten. The known bad local candidate
will be rejected with an audit reason after the parser fix is verified; the
source file and its imported PO remain intact.

## Testing

Automated regression tests cover:

- a generic PDF line with an adjacent nested label;
- a realistic Urban Outfitters ship-to block with flattened metadata;
- a partial or unlabeled address block which must not create a candidate;
- preservation of the existing PO fields and parser detection behavior.

The real `UR PO.pdf` is then parsed in memory to confirm that the candidate is
the fulfilment centre with a cleaned address and not `Ship via : OCEAN`.

## Alternatives considered

- Only suppress the bad candidate: smallest change, but discards usable
  consignee data.
- Rebuild PDF extraction around full page geometry: potentially more general,
  but too broad and risky for this targeted production hardening change.

