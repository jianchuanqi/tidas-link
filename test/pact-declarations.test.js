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

test("reject duplicate indicators and conflicting identifiers in either order", () => {
  for (const reverse of [false, true]) {
    const result = structuredClone(cell);
    const items = result.impactResults;
    items.push({ ...items[0], resultItemId: "other", value: "99" });
    if (reverse) items.reverse();
    assert.throws(() => convert(result), /pcfExcludingBiogenicUptake: ambiguous/);

    const conflict = structuredClone(cell);
    conflict.impactResults[2].indicator = "aircraft GHG emissions";
    if (reverse) conflict.impactResults.reverse();
    assert.throws(() => convert(conflict), /aircraftGhgEmissions: conflicting/);
  }
});

test("use the same unique impact for amounts and factors in either order", () => {
  for (const [unit, value, expected] of [
    ["g CO2e", "74200", "74.2"],
    ["kg CO2e", "74.20", "74.20"],
    ["t CO2e", "0.0742", "74.2"],
  ]) {
    const result = structuredClone(cell);
    const items = result.impactResults;
    Object.assign(items[0], { resultItemId: "local", unit, value });
    Object.assign(items[1], { indicator: "local total", unit: "g CO2e", value: "-1e-400" });
    items.push({ ...items[0], indicator: "unmapped", resultItemId: "other",
      method: { name: "IPCC", version: "AR5" } });
    const tiny = "-0." + "0".repeat(402) + "1";
    for (const impactResults of [items, items.toReversed()]) {
      const payload = convert({ ...result, impactResults });
      assert.equal(payload.pcf.pcfExcludingBiogenicUptake, expected);
      assert.equal(payload.pcf.pcfIncludingBiogenicUptake, tiny);
      assert.deepEqual(payload.pcf.ipccCharacterizationFactors, ["AR6"]);
      const restored = fromPact(payload, context).result.impactResults;
      assert.equal(restored[0].value, expected);
      assert.equal(restored[1].value, tiny);
      assert.equal(restored[1].unit, "kg CO2e");
    }
    for (const item of items.slice(0, 2)) {
      item.method.version = "AR5";
      assert.throws(() => convert(result), /identical IPCC versions/);
      item.method.version = "AR6";
    }
  }
});

test("PACT export requires a whole cradle-to-gate result per declared unit", () => {
  for (const type of ["gate-to-gate", "cradle-to-grave"]) {
    assert.throws(() => convert({ ...cell, systemBoundary: { type, description: "Test" } }), /cradle-to-gate/);
  }
  for (const field of ["includedStages", "excludedStages"]) {
    const result = structuredClone(cell);
    result.systemBoundary[field] = ["assembly"];
    assert.throws(() => convert(result), /stage/);
  }
  const result = structuredClone(cell);
  result.referenceQuantity.basis = "functional-unit";
  assert.throws(() => convert(result), /declared-unit/);
  result.referenceQuantity.basis = "declared-unit";
  result.impactResults[0].module = "A1";
  assert.throws(() => convert(result), /stage/);
  delete result.impactResults[0].module;
  result.impactResults[0].lifeCycleStage = "assembly";
  assert.throws(() => convert(result), /stage/);
});

test("percentage limits apply before export and on import without rounding", () => {
  for (const [group, field, pactField] of [
    ["dataQuality", "primaryDataShare", "primaryDataShare"],
    ["modeling", "excludedSharePercent", "exemptedEmissionsPercent"],
  ]) {
    const result = structuredClone(cell);
    const error = new RegExp(field + " must be between");
    for (const [value, expected] of [
      [0, "0"], ["1e-400", "0." + "0".repeat(399) + "1"],
      ["99.999999999999999999", "99.999999999999999999"],
      ["100", "100"], ["0.01000E+4", "100"],
    ]) {
      result[group][field] = value;
      const restored = fromPact(convert(result), context).result;
      assert.equal(restored[group][field], expected);
    }
    for (const value of ["100000000000000000001e-18", "100.000000000000000001", "-1e-400"]) {
      result[group][field] = value;
      assert.throws(() => convert(result), error, value);
    }
    const payload = convert(cell);
    payload.pcf[pactField] = "100.000000000000000001";
    assert.throws(() => fromPact(payload, context), error);
  }
});
