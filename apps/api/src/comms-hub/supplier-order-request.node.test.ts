import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateCommunicationRequest } from "@kiorly/contracts";
import { CommsHubService } from "./comms-hub.service";

/** The supplier order message, when lab.comms_via_hub is on: catalogue template lab.supplier_order, recipient kind SUPPLIER, business variables only. */
describe("hub request for a supplier order link (contracts 1.45.0)", () => {
  const base = { orgId: "org_syn", orgName: "Synthetic Lab", idempotencyKey: "na_syn_0001", purpose: "SUPPLIER_ORDER" as never, channel: "EMAIL" as never, recipientRef: "orders@supplier.example", recipientKind: "SUPPLIER" as const, attemptRef: "na_syn_0001" };
  it("is a valid communication request with reference, link token and date; the e-mail is only the contact point", () => {
    const token = "sl1" + "A".repeat(65);
    const r = CommsHubService.toRequest({ ...base, variables: { reference: "PO-2026-0007", link: token, date: "2027-01-15", value: "92" } })!;
    assert.equal(r.templateKey, "lab.supplier_order");
    assert.deepEqual(r.variables, { org: "Synthetic Lab", reference: "PO-2026-0007", link: token, date: "2027-01-15" }, "only declared variables travel");
    assert.deepEqual([r.recipient.kind, r.recipient.email, r.recipient.ref], ["SUPPLIER", "orders@supplier.example", "nr_na_syn_0001"]);
    const { attemptRef: _local, ...wire } = r; // the outbox strips the local attempt reference before the request leaves the Lab
    void _local;
    const v = validateCommunicationRequest(wire);
    assert.equal(v.valid, true, JSON.stringify(v));
  });
  it("a missing reference is refused before anything is queued", () => {
    assert.throws(() => CommsHubService.toRequest({ ...base, variables: {} }), /COMMS_/);
  });
});
