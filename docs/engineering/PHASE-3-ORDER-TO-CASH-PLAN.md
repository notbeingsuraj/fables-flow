# Phase 3 — Order-to-Cash Implementation Plan

## Objective

Turn the Phase 2 master-data and stock-ledger foundation into a usable distributor order-to-cash workflow. The target user is an Indian distributor or wholesaler managing retailer orders, stock availability, GST invoices, collections, and overdue balances.

This phase is deliberately sequenced. Do not implement invoices or payment allocation before the order and stock-reservation invariants are in place.

## Product scope and priority

### P0 — Sales orders and stock reservations

A sales order is a commercial commitment, not a stock movement. Creating or editing a draft order must not change on-hand stock.

Required lifecycle:

- DRAFT → CONFIRMED → PARTIALLY_FULFILLED → FULFILLED
- DRAFT → CANCELLED
- CONFIRMED / PARTIALLY_FULFILLED → CANCELLED only for the unfulfilled remainder
- FULFILLED orders cannot be cancelled; corrections use returns and credit notes.

Requirements:

- Tenant-scoped order number, unique per organization, generated server-side.
- Retailer, warehouse, order date, expected delivery date, notes, and creator.
- Immutable line-item snapshots for SKU, product name, HSN, unit, GST rate, and unit price at confirmation. Product master edits must not rewrite historical orders.
- Decimal-safe quantity, discount, taxable value, CGST, SGST, IGST, and grand-total calculations. Never use JavaScript floating-point arithmetic for money.
- Validate retailer, active products, active warehouse, and organization ownership on every write.
- Confirmation reserves stock. Reservation is separate from the physical stock ledger.
- Available-to-promise = on-hand quantity − active reservations. Reject confirmation if any line exceeds available-to-promise.
- Reservation creation and order confirmation must be one serializable transaction.
- Order edits after confirmation require an explicit revision flow that releases and recalculates reservations atomically. Prefer disallowing edits to confirmed lines in the first release.
- Fulfilment creates immutable SALE_DISPATCH stock movements and reduces reservations atomically. Partial fulfilment is supported.
- Cancellation releases only remaining reservations. It must never delete or rewrite stock movements.
- Every mutating command accepts an idempotency key and persists the result so retrying a timed-out request cannot duplicate a reservation or dispatch.
- Audit log entries for create, confirm, fulfil, cancel, and revision actions.

Acceptance criteria:

1. Two concurrent confirmations for the same last available units cannot both succeed.
2. Two different orders competing for the same stock cannot reserve more than on-hand.
3. A repeated confirm/fulfil/cancel request with the same idempotency key returns the original result without side effects.
4. Partial fulfilment cannot exceed the outstanding order quantity or reservation.
5. Cross-tenant retailer, product, warehouse, order, or reservation IDs are rejected.
6. Cancelling an order releases remaining reservation but preserves fulfilled quantities and ledger history.

### P1 — GST tax invoice and credit note

Required invoice behavior:

- Generate invoice only from fulfilled quantities, not merely confirmed order quantities.
- Invoice number series per organization and financial year; server-side sequence allocation must be concurrency-safe. The initial implementation uses an `INV` prefix and a six-digit sequence.
- Store a permanent snapshot of seller GSTIN/address, buyer GSTIN/address, place of supply, HSN/SAC, quantities, taxable values, tax rates, and tax amounts.
- Determine intra-state vs inter-state supply from place of supply and seller registration state. Apply CGST + SGST for intra-state and IGST for inter-state. Do not infer place of supply solely from a shipping address without an explicit validated rule.
- Round at line/tax-component level using a documented currency precision policy. Persist calculated values; never recalculate historical invoices from current product or retailer data.
- Issued invoices are immutable. Corrections use credit notes or debit notes, not edits.
- PDF rendering is a presentation layer over persisted invoice data. The PDF is not the accounting source of truth.
- Keep invoice status separate from payment status.

Acceptance criteria:

1. Concurrent invoice generation cannot allocate the same invoice number.
2. Re-rendering a PDF produces the same persisted tax values.
3. An issued invoice cannot be edited or deleted.
4. Cross-state and same-state GST calculations have deterministic tests.
5. Credit notes reference the original invoice and cannot exceed eligible quantities/values.

### P2 — Payments, allocations, and receivables

Required behavior:

- Record payment receipt independently from invoice allocation. Support UPI, bank transfer, cash, cheque, and other configured methods.
- Store amount, currency, received date, reference/UTR/cheque number, payer, notes, and recording user.
- Allocate one receipt across multiple invoices and allow multiple receipts against one invoice.
- Unallocated receipt balance remains available for later allocation or refund.
- Allocation and reversal are append-only ledger events. Do not overwrite history.
- Enforce allocation sum ≤ receipt amount and invoice outstanding amount, with serializable transactions.
- Compute invoice outstanding = invoice total − valid allocations − valid credit notes.
- Compute retailer receivable from opening balance + issued invoices − allocations − credit notes − recorded adjustments.
- Ageing buckets use invoice due date: current, 1–30, 31–60, 61–90, 90+ days. Make the report's as-of date explicit.
- Do not silently treat an overpayment as income. Keep it as retailer credit/unallocated balance until explicitly allocated or refunded.

Acceptance criteria:

1. Concurrent allocations cannot over-allocate a receipt or invoice.
2. Retrying a payment or allocation request cannot duplicate financial entries.
3. Reversals preserve the original receipt/allocation and create compensating entries.
4. Ageing totals reconcile to the receivables ledger for the same as-of date.
5. Every report can be traced to source invoices, receipts, allocations, and credit notes.

## Data model direction

Add organization-scoped models with composite tenant-aware foreign keys:

- SalesOrder, SalesOrderLine
- StockReservation
- Invoice, InvoiceLine
- CreditNote, CreditNoteLine
- PaymentReceipt, PaymentAllocation
- FinancialSequence (per organization, document type, financial year)
- IdempotencyRecord (per organization, actor, operation, key, request hash, stored response)

Use immutable line snapshots for commercial and tax data. Use unique constraints for organization + document number and organization + idempotency key scope. All money columns should use PostgreSQL Decimal with explicit precision. Quantity columns should use Decimal with explicit scale.

Do not put payment allocations directly on invoices as a single paidAmount field. The many-to-many allocation ledger is required for partial payments and consolidated receipts.

## API surface (proposed)

- POST /api/sales-orders
- GET /api/sales-orders
- GET /api/sales-orders/:id
- POST /api/sales-orders/:id/confirm
- POST /api/sales-orders/:id/fulfil
- POST /api/sales-orders/:id/cancel
- GET /api/inventory/availability
- POST /api/invoices/from-fulfilment
- GET /api/invoices
- GET /api/invoices/:id
- GET /api/invoices/:id/pdf
- POST /api/credit-notes
- POST /api/payment-receipts
- GET /api/payment-receipts
- POST /api/payment-receipts/:id/allocations
- POST /api/payment-allocations/:id/reverse
- GET /api/receivables/summary
- GET /api/receivables/ageing

All write endpoints require permission checks, tenant context, audit logging, request validation, and idempotency keys.

## Implementation sequence

1. Add schema and migration strategy for order, reservation, idempotency, and financial models. There is currently no migration history. Establish a reviewed baseline before any production schema deployment; never use `prisma db push` against production.
2. Implement idempotency infrastructure and stock availability queries.
3. Implement draft order CRUD and immutable line snapshots.
4. Implement atomic confirmation and reservations, including concurrency tests.
5. Implement partial fulfilment, stock dispatch, and cancellation/release.
6. Implement invoice sequencing, seller/buyer tax-profile capture and immutable GST invoice snapshots. Initial issuance must reject incomplete GST profiles and only invoice fulfilled quantities.
7. Implement credit notes.
8. Implement payment receipts and many-to-many allocations.
9. Implement receivables and ageing reconciliation.
10. Add frontend workflows only after API contracts and permission model stabilize.

## Non-goals for this phase

- E-way bill generation or IRN/IRP integration.
- GST return filing.
- Bank account aggregation or automatic payment reconciliation.
- Accounting general ledger, P&L, balance sheet, or full ERP.
- Multi-currency settlement.
- Purchase order and supplier payable workflows.

These can follow after order-to-cash has been tested with real distributor workflows.

## Release gates

- CI lint, typecheck, build, unit tests, and integration tests pass.
- PostgreSQL integration tests cover transaction isolation and concurrent writes.
- Tenant-isolation tests cover every new relation and endpoint.
- Reviewed migration baseline exists and has a tested backup/rollback plan.
- Financial calculations are verified against manually checked examples by a domain reviewer.
- Permission seed/update strategy is documented.
- API docs and frontend acceptance flows are updated.
- No production rollout until the migration plan and operational backup procedure are approved.
