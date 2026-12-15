const assert = require("node:assert/strict");
const test = require("node:test");
const { createPactProductFootprintValidator } = require("../scripts/lib/validators");
const { schemaContext } = require("../scripts/validate");
const { fromPact, toPact } = require("../bindings/pact-v3.0.3/adapter");
const cell = require("../examples/battery-cell-pcf.json");

const context = {
  linkContext: schemaContext(),
  pactValidate: createPactProductFootprintValidator(),
};
const metadata = { specVersion: "3.0.0", created: "2026-05-27T00:00:00Z" };
const convert = (result) => toPact(result, metadata, context);

test("SCI-08: do not relabel or pool methods from individual impacts", () => {
  for (const index of [0, 1, 2]) {
    const result = structuredClone(cell);
    const item = result.impactResults[index];
    item.method.reference = { objectType: "lcia-method", id: "example" };
    assert.throws(() => convert(result), /Unsupported PACT impact method/);
    delete item.method.reference;
    item.method.name = "Other";
    assert.throws(() => convert(result), /Unsupported PACT impact method/);
    item.method = { name: "IPCC", version: "AR5" };
    assert.throws(() => convert(result), /identical IPCC versions/);
  }
});

test("SCI-09: never promote a result or its verification", () => {
  for (const resultStatus of ["draft", "withdrawn"]) {
    assert.throws(() => convert({ ...cell, resultStatus }), /resultStatus/);
  }
  for (const status of ["first-party", "second-party", "not-verified"]) {
    const verification = { ...cell.verification, status };
    assert.throws(() => convert({ ...cell, verification }), /verification.status/);
  }
});

test("SCI-08/09: check PACT declarations before and after import", () => {
  for (const [resultStatus, status] of [["active", "Active"], ["superseded", "Deprecated"]]) {
    const result = { ...cell, resultStatus };
    const payload = convert(result);
    assert.equal(payload.status, status);
    assert.deepEqual(payload.pcf.ipccCharacterizationFactors, ["AR6"]);
    assert.deepEqual(payload.pcf.verification, {
      coverage: "product level",
      providerName: "Example Assurance Provider",
      completedAt: "2026-04-30T00:00:00Z",
      standardName: "ISO 14067",
      comments: "Illustrative verification metadata.",
    });
    const restored = fromPact(payload, context).result;
    assert.equal(restored.resultStatus, resultStatus);
    assert.equal(restored.verification.status, "third-party");
    assert.equal(restored.impactResults.length, 3);
    for (const item of restored.impactResults) {
      assert.deepEqual(item.method, { name: "IPCC", version: "AR6" });
    }
    assert.equal(restored.resultVersion, metadata.created);
  }
  const unverified = structuredClone(cell);
  delete unverified.verification;
  const payload = convert(unverified);
  assert.equal(payload.pcf.verification, undefined);
  assert.equal(fromPact(payload, context).result.verification, undefined);
});
