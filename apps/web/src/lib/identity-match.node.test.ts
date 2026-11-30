import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { identityMatchBody } from "./identity-match";

const blank = { fullName: "", phone: "", nationalId: "", dateOfBirth: "", sex: "UNKNOWN" };
describe("identityMatchBody", () => {
  it("stays quiet until there is enough to search", () => {
    assert.equal(identityMatchBody(blank), null);
    assert.equal(identityMatchBody({ ...blank, fullName: "Mona Hassan" }), null);
    assert.equal(identityMatchBody({ ...blank, phone: "01012345678" }), null);
    assert.equal(identityMatchBody({ ...blank, fullName: "Mo", phone: "01012345678" }), null);
  });
  it("searches on name + phone, name + dob, or a full national id; UNKNOWN sex is not sent", () => {
    assert.deepEqual(identityMatchBody({ ...blank, fullName: "Mona Hassan", phone: "01012345678" }), { name: "Mona Hassan", phone: "01012345678", nationalId: undefined, dateOfBirth: undefined, sex: undefined });
    assert.equal(identityMatchBody({ ...blank, fullName: "منى حسن", dateOfBirth: "1990-05-01", sex: "F" })?.sex, "F");
    assert.ok(identityMatchBody({ ...blank, nationalId: "٢٩٨٠١٠١١٢٣٤٥٦٧" }));
    assert.equal(identityMatchBody({ ...blank, nationalId: "2980101123" }), null);
  });
});
