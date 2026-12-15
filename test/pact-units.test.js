const assert = require("node:assert/strict");
const test = require("node:test");
const { schemaContext } = require("../scripts/validate");
const {
  fromPact, resultFieldMappings, toPact,
} = require("../bindings/pact-v3.0.3/adapter");
const cell = require("../examples/battery-cell-pcf.json");

// Isolate unit arithmetic. pact-adapter.test.js exercises the PACT schema.
const context = { linkContext: schemaContext(), pactValidate: () => true };
const metadata = { specVersion: "3.0.0", created: "2026-05-27T00:00:00Z" };
const convert = (result) => toPact(result, metadata, context);

test("SCI-02: equivalent cell emissions round-trip in kg per piece", () => {
  for (const [unit, value, expected] of [
    ["kg CO2e", "74.20", "74.20"],
    ["g CO2e", "74200", "74.2"],
    ["t CO2e", "0.0742", "74.2"],
  ]) {
    const result = structuredClone(cell);
    for (const item of result.impactResults) Object.assign(item, { unit, value });
    const payload = convert(result);
    assert.equal(payload.pcf.declaredUnitOfMeasurement, "piece");
    assert.equal(payload.pcf.declaredUnitAmount, cell.referenceQuantity.amount);
    const restored = fromPact(payload, context).result;
    assert.equal(restored.impactResults.length, 3);
    for (const item of restored.impactResults) {
      assert.equal(item.unit, "kg CO2e");
      assert.equal(item.value, expected);
    }
    assert.equal(result.impactResults[0].unit, unit);
  }
});

test("SCI-09: every mapping checks its own quantity and preserves decimals", () => {
  for (const mapping of resultFieldMappings) {
    const { target, pactField, resultItemId, indicator, unit } = mapping;
    const result = structuredClone(cell);
    let item = result[target].find((entry) => entry.resultItemId === resultItemId);
    if (!item) {
      item = { ...result[target][0], resultItemId, indicator };
      result[target].push(item);
    }
    for (const invalid of ["MJ", "kg C", "kg CO2", "kg CO2e", "lb CO2e"]) {
      if (invalid === unit) continue;
      item.unit = invalid;
      assert.throws(() => convert(result), new RegExp(pactField));
    }
    if (unit === "m2/year") {
      item.unit = unit;
      assert.equal(convert(result).pcf[pactField], item.value);
      continue;
    }
    const sign = [
      "landManagementBiogenicCO2Removals", "biogenicCO2Uptake",
      "ccsTechnologicalCO2Capture", "technologicalCO2Removals",
    ].includes(pactField) ? "-" : "";
    for (const [prefix, value, expected] of [
      ["g", "0.01234567890123456789", "0.00001234567890123456789"],
      ["t", 0, "0"],
      ["t", "1.234567890123456789", "1234.567890123456789"],
    ]) {
      item.unit = unit.replace(/^kg/, prefix);
      item.value = value === 0 ? 0 : sign + value;
      const payload = convert(result);
      const normalized = value === 0 ? "0" : sign + expected;
      assert.equal(payload.pcf[pactField], normalized);
      const restored = fromPact(payload, context).result[target]
        .find((entry) => entry.resultItemId === resultItemId);
      assert.equal(restored.unit, unit);
      assert.equal(restored.value, normalized);
    }
  }
});

test("reject ambiguous indicators instead of selecting the first match", () => {
  const result = structuredClone(cell);
  result.impactResults.push({ ...result.impactResults[0], resultItemId: "other" });
  assert.throws(() => convert(result), /pcfExcludingBiogenicUptake/);
});

test("preserve signs and bound exponent expansion", () => {
  const result = structuredClone(cell);
  const item = result.impactResults[1];
  Object.assign(item, { unit: "t CO2e", value: "-1.25e-5" });
  assert.equal(convert(result).pcf.pcfIncludingBiogenicUptake, "-0.0125");
  for (const value of ["1e999999999", Number.MAX_SAFE_INTEGER + 1]) {
    item.value = value;
    assert.throws(() => convert(result), /plain decimal string/);
  }
});

test("one item cannot supply two mapped fields by ID and indicator", () => {
  const result = structuredClone(cell);
  result.impactResults[2].indicator = "aircraft GHG emissions";
  assert.throws(() => convert(result), /aircraftGhgEmissions: conflicting/);
});
