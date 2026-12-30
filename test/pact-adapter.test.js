const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const {
  createPactProductFootprintValidator,
  loadPactOpenApi,
  pactOpenApiPath,
  projectRoot,
  readJson,
  validationResult,
} = require("../scripts/lib/validators");
const {
  fromPact,
  resultFieldMappings,
  toPact,
} = require("../bindings/pact-v3.0.3/adapter");
const {
  schemaContext,
  validatePayload,
} = require("../scripts/validate");

const pactExampleRoot = path.join(
  path.dirname(pactOpenApiPath()),
  "examples",
);
const pactValidate = createPactProductFootprintValidator();

function officialExample(number) {
  return readJson(
    path.join(pactExampleRoot, `example-${number}.json`),
  );
}

test("both conversions validate the actual input before the output", () => {
  const calls = [];
  const record = (kind) => (value) => {
    calls.push([kind, value]);
    return true;
  };
  const context = {
    pactValidate: record("PACT"),
    linkContext: { validatePcf: record("Link") },
  };
  const source = officialExample(1);
  const { result, bindingMetadata } = fromPact(source, context);
  const output = toPact(result, bindingMetadata, context);

  assert.deepEqual(calls.map(([kind]) => kind), ["PACT", "Link", "Link", "PACT"]);
  assert.equal(calls[0][1], source);
  assert.equal(calls[1][1], result);
  assert.equal(calls[2][1], result);
  assert.equal(calls[3][1], output);
  assert.deepEqual(fromPact(source), { result, bindingMetadata });
  assert.deepEqual(toPact(result, bindingMetadata), output);
});

test("both conversions stop at the first invalid input or output", () => {
  const source = officialExample(1);
  const { result, bindingMetadata } = fromPact(source);
  const reject = () => false;
  reject.errors = [{ instancePath: "/field", message: "invalid" }];
  const pactError = { message: "/field invalid" };
  assert.throws(() => fromPact(source, {
    pactValidate: reject,
    get linkContext() { assert.fail("unexpected Link validation"); },
  }), pactError);
  assert.throws(() => toPact(result, bindingMetadata, { pactValidate: reject }), pactError);

  source.pcf.referencePeriodEnd = source.pcf.referencePeriodStart;
  result.referencePeriod.end = result.referencePeriod.start;
  const linkContext = { validatePcf: reject };
  const linkError = {
    message: "/field invalid\n/referencePeriod/end must be later than the period start",
  };
  assert.throws(() => fromPact(source, { pactValidate: () => true, linkContext }), linkError);
  assert.throws(() => toPact(result, undefined, {
    linkContext,
    get pactValidate() { assert.fail("unexpected PACT validation"); },
  }), linkError);
});

test("all official PACT examples import as TIDAS Link PCF profiles", () => {
  for (const number of [1, 2, 3, 4]) {
    const { result } = fromPact(officialExample(number), {
      pactValidate,
    });
    const validation = validatePayload(result);

    assert.equal(result.resultType, "lcia");
    assert.equal(result.profile, "pcf");
    assert.equal(
      validation.valid,
      true,
      JSON.stringify(validation, null, 2),
    );
  }
});

test("all imported PACT examples export as valid PACT payloads", () => {
  for (const number of [1, 2, 3, 4]) {
    const converted = fromPact(officialExample(number), {
      pactValidate,
    });
    const payload = toPact(
      converted.result,
      converted.bindingMetadata,
      { pactValidate },
    );

    assert.equal(validationResult(pactValidate, payload).valid, true);
  }
});

test("mapped PACT carbon values survive an import and export", () => {
  const source = officialExample(4);
  const converted = fromPact(source, { pactValidate });
  const output = toPact(
    converted.result,
    converted.bindingMetadata,
    { pactValidate },
  );

  for (const { pactField } of resultFieldMappings) {
    if (source.pcf[pactField] !== undefined) {
      assert.equal(output.pcf[pactField], source.pcf[pactField]);
    }
  }
});

test("PACT-only fields stay in adapter metadata", () => {
  const source = officialExample(1);
  const converted = fromPact(source, { pactValidate });

  assert.equal(converted.result.specVersion, undefined);
  assert.equal(converted.result.created, undefined);
  assert.equal(
    converted.bindingMetadata.specVersion,
    source.specVersion,
  );
  assert.equal(converted.bindingMetadata.created, source.created);
});

test("PACT export rejects non-PCF TIDAS Link results", () => {
  const lci = readJson(
    path.join(
      path.dirname(__dirname),
      "examples",
      "battery-cell-lci.json",
    ),
  );

  assert.throws(
    () =>
      toPact(lci, {
        specVersion: "3.0.0",
        created: "2026-07-30T00:00:00Z",
      }),
    /requires a TIDAS Link PCF profile/,
  );
});

test("the repository PCF example exports as a valid PACT payload", () => {
  const result = readJson(
    path.join(projectRoot, "examples", "battery-cell-pcf.json"),
  );
  const payload = toPact(
    result,
    {
      specVersion: "3.0.0",
      created: "2026-05-27T00:00:00Z",
    },
    { pactValidate },
  );

  assert.equal(validationResult(pactValidate, payload).valid, true);
});

test("PACT validates the cell footprint converted from grams", () => {
  const result = readJson(
    path.join(projectRoot, "examples", "battery-cell-pcf.json"),
  );
  for (const item of result.impactResults) {
    Object.assign(item, { value: "74200", unit: "g CO2e" });
  }
  const payload = toPact(
    result,
    { specVersion: "3.0.0", created: "2026-05-27T00:00:00Z" },
    { pactValidate },
  );
  assert.equal(payload.pcf.pcfExcludingBiogenicUptake, "74.2");
  const { result: restored } = fromPact(payload, { pactValidate });
  assert.equal(restored.impactResults.length, 3);
  for (const item of restored.impactResults) {
    assert.equal(item.value, "74.2");
    assert.equal(item.unit, "kg CO2e");
  }
});

// Derive expectations from the pinned OpenAPI, independently of the adapter.
test("all 21 mapped units and signs agree with PACT 3.0.3", () => {
  const properties = loadPactOpenApi().components.schemas.CarbonFootprint.properties;
  const units = {
    "kgCO2e/declared unit": "kg CO2e",
    "kgC/declared unit": "kg C",
    "(m2/year) / declared unit": "m2/year",
  };
  const fields = Object.entries(properties).filter(
    ([name, spec]) => name !== "declaredUnitAmount" && spec["x-unit"],
  );
  assert.equal(fields.length, 21);
  const context = { pactValidate, linkContext: schemaContext() };
  const source = toPact(
    readJson(path.join(projectRoot, "examples", "battery-cell-pcf.json")),
    { specVersion: "3.0.0", created: "2026-05-27T00:00:00Z" },
    context,
  );
  for (const [index, [name, spec]] of fields.entries()) {
    const sign = spec.$ref.endsWith("/NegativeOrZeroDecimal") ? "-" : "";
    source.pcf[name] = sign + (index + 1) + ".25";
  }
  const { result, bindingMetadata } = fromPact(source, context);
  const items = [...result.impactResults, ...result.reportedParameters];
  for (const [name, spec] of fields) {
    const item = items.find((entry) => entry.value === source.pcf[name]);
    assert.ok(item, name);
    const unit = units[spec["x-unit"]];
    assert.equal(item.unit, unit, name);
    const sign = spec.$ref.endsWith("/NegativeOrZeroDecimal") ? "-" : "";
    const original = item.value;
    for (const invalid of ["MJ", "lb CO2e"]) {
      item.unit = invalid;
      assert.throws(() => toPact(result, bindingMetadata, context), new RegExp(name));
    }
    const cases = [[unit, "0", "0"]];
    if (unit.startsWith("kg ")) {
      cases.push(
        [unit.replace("kg", "g"), sign + "1250", sign + "1.25"],
        [unit.replace("kg", "t"), sign + "0.00125", sign + "1.25"],
      );
    }
    for (const [inputUnit, value, expected] of cases) {
      Object.assign(item, { unit: inputUnit, value });
      const payload = toPact(result, bindingMetadata, context);
      assert.equal(payload.pcf[name], expected, name);
      const restored = fromPact(payload, context).result;
      const entry = [...restored.impactResults, ...restored.reportedParameters]
        .find((candidate) => candidate.resultItemId === item.resultItemId);
      assert.equal(entry.unit, unit, name);
      assert.equal(entry.value, expected, name);
      assert.deepEqual(restored.referenceQuantity, result.referenceQuantity);
    }
    Object.assign(item, { unit, value: original });
  }
  const output = toPact(result, bindingMetadata, context);
  for (const [name] of fields) assert.equal(output.pcf[name], source.pcf[name], name);
});

test("capture, removals and uptake require nonpositive CO2 equivalents", () => {
  const context = { pactValidate, linkContext: schemaContext() };
  const metadata = { specVersion: "3.0.0", created: "2026-05-27T00:00:00Z" };
  for (const [field, target, indicator] of [
    ["ccsTechnologicalCO2Capture", "reportedParameters", "CCS technological CO2 capture"],
    ["technologicalCO2Removals", "reportedParameters", "technological CO2 removals"],
    ["biogenicCO2Uptake", "impactResults", "biogenic CO2 uptake"],
    ["landManagementBiogenicCO2Removals", "impactResults", "land-management biogenic CO2 removals"],
  ]) {
    const result = readJson(path.join(projectRoot, "examples", "battery-cell-pcf.json"));
    const item = { ...result[target][0], resultItemId: "tmp", indicator };
    result[target].push(item);
    for (const [unit, value, expected] of [
      ["kg CO2e", "-1.25", "-1.25"],
      ["g CO2e", "-1250", "-1.25"],
      ["t CO2e", "-0.01", "-10"],
      ["t CO2e", "0", "0"],
    ]) {
      Object.assign(item, { unit, value });
      const payload = toPact(result, metadata, context);
      assert.equal(payload.pcf[field], expected);
      assert.equal(payload.pcf.declaredUnitOfMeasurement, "piece");
      assert.equal(payload.pcf.declaredUnitAmount, result.referenceQuantity.amount);
      const restored = fromPact(payload, context).result[target]
        .find((entry) => entry.indicator === indicator);
      assert.equal(restored.unit, "kg CO2e");
      assert.equal(restored.value, expected);
      payload.pcf[field] = "1000";
      assert.throws(() => fromPact(payload, context), new RegExp(field));
    }
    for (const [unit, value] of [
      ["g CO2", "-1250"], ["kg CO2", "-1.25"], ["t CO2e", "1"],
      ["t CO2e", "0.01"], ["kg CO2e", "10"], ["g CO2e", "1e-400"],
    ]) {
      Object.assign(item, { unit, value });
      assert.throws(() => toPact(result, metadata, context), new RegExp(field));
    }
  }
});

test("PACT decimals preserve scale and accept numeric Link declarations", () => {
  const source = officialExample(1);
  source.pcf.pcfExcludingBiogenicUptake = "+74.20";
  source.pcf.declaredUnitAmount = "+1.00";
  source.pcf.dqi.temporalDQR = "+2.40";
  const { result, bindingMetadata } = fromPact(source);
  assert.equal(result.referenceQuantity.amount, "1.00");
  assert.equal(result.dataQuality.temporalDQR, "2.40");
  Object.assign(result.referenceQuantity, { amount: 1, massKg: "8.2e-1" });
  result.modeling.excludedSharePercent = 0;
  Object.assign(result.dataQuality, {
    primaryDataShare: 50, technologicalDQR: 1, geographicalDQR: 2, temporalDQR: 3,
  });
  const { pcf } = toPact(result, bindingMetadata);
  assert.equal(pcf.pcfExcludingBiogenicUptake, "74.20");
  assert.equal(pcf.declaredUnitAmount, "1");
  assert.equal(pcf.productMassPerDeclaredUnit, "0.82");
  assert.equal(pcf.exemptedEmissionsPercent, "0");
  assert.equal(pcf.primaryDataShare, "50");
  assert.deepEqual(pcf.dqi, { technologicalDQR: "1", geographicalDQR: "2", temporalDQR: "3" });
});
