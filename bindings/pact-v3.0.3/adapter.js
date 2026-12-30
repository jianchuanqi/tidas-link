#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const {
  createPactProductFootprintValidator,
  formatValidationErrors,
  readJson,
  validationResult,
} = require("../../scripts/lib/validators");
const {
  schemaContext: linkSchemaContext,
  validatePayload: validateLinkPayload,
} = require("../../scripts/validate");

const DETAILS_EXTENSION_NAME = "PACT carbon-footprint details";

const resultFieldMappings = [
  {
    pactField: "pcfExcludingBiogenicUptake",
    resultItemId: "gwp-excluding-biogenic-uptake",
    target: "impactResults",
    impactCategory: "climate change",
    indicator: "GWP excluding biogenic uptake",
    unit: "kg CO2e",
  },
  {
    pactField: "pcfIncludingBiogenicUptake",
    resultItemId: "gwp-including-biogenic-uptake",
    target: "impactResults",
    impactCategory: "climate change",
    indicator: "GWP including biogenic uptake",
    unit: "kg CO2e",
  },
  {
    pactField: "fossilCarbonContent",
    resultItemId: "pact-fossil-carbon-content",
    target: "reportedParameters",
    indicator: "fossil carbon content",
    unit: "kg C",
  },
  {
    pactField: "biogenicCarbonContent",
    resultItemId: "pact-biogenic-carbon-content",
    target: "reportedParameters",
    indicator: "biogenic carbon content",
    unit: "kg C",
  },
  {
    pactField: "recycledCarbonContent",
    resultItemId: "pact-recycled-carbon-content",
    target: "reportedParameters",
    indicator: "recycled carbon content",
    unit: "kg C",
  },
  {
    pactField: "fossilGhgEmissions",
    resultItemId: "pact-fossil-ghg-emissions",
    target: "impactResults",
    impactCategory: "climate change",
    indicator: "fossil GHG emissions",
    unit: "kg CO2e",
  },
  {
    pactField: "landUseChangeGhgEmissions",
    resultItemId: "pact-land-use-change-ghg-emissions",
    target: "impactResults",
    impactCategory: "climate change",
    indicator: "land-use-change GHG emissions",
    unit: "kg CO2e",
  },
  {
    pactField: "landCarbonLeakage",
    resultItemId: "pact-land-carbon-leakage",
    target: "impactResults",
    impactCategory: "climate change",
    indicator: "land carbon leakage",
    unit: "kg CO2e",
  },
  {
    pactField: "landManagementFossilGhgEmissions",
    resultItemId: "pact-land-management-fossil-ghg-emissions",
    target: "impactResults",
    impactCategory: "climate change",
    indicator: "land-management fossil GHG emissions",
    unit: "kg CO2e",
  },
  {
    pactField: "landManagementBiogenicCO2Emissions",
    resultItemId: "pact-land-management-biogenic-co2-emissions",
    target: "impactResults",
    impactCategory: "climate change",
    indicator: "land-management biogenic CO2 emissions",
    unit: "kg CO2e",
  },
  {
    pactField: "landManagementBiogenicCO2Removals",
    nonPositive: true,
    resultItemId: "pact-land-management-biogenic-co2-removals",
    target: "impactResults",
    impactCategory: "climate change",
    indicator: "land-management biogenic CO2 removals",
    unit: "kg CO2e",
  },
  {
    pactField: "biogenicCO2Uptake",
    nonPositive: true,
    resultItemId: "pact-biogenic-co2-uptake",
    target: "impactResults",
    impactCategory: "climate change",
    indicator: "biogenic CO2 uptake",
    unit: "kg CO2e",
  },
  {
    pactField: "biogenicNonCO2Emissions",
    resultItemId: "pact-biogenic-non-co2-emissions",
    target: "impactResults",
    impactCategory: "climate change",
    indicator: "biogenic non-CO2 emissions",
    unit: "kg CO2e",
  },
  {
    pactField: "landAreaOccupation",
    resultItemId: "pact-land-area-occupation",
    target: "reportedParameters",
    indicator: "land area occupation",
    unit: "m2/year",
  },
  {
    pactField: "aircraftGhgEmissions",
    resultItemId: "pact-aircraft-ghg-emissions",
    target: "impactResults",
    impactCategory: "climate change",
    indicator: "aircraft GHG emissions",
    unit: "kg CO2e",
  },
  {
    pactField: "packagingGhgEmissions",
    resultItemId: "pact-packaging-ghg-emissions",
    target: "impactResults",
    impactCategory: "climate change",
    indicator: "packaging GHG emissions",
    unit: "kg CO2e",
  },
  {
    pactField: "packagingBiogenicCarbonContent",
    resultItemId: "pact-packaging-biogenic-carbon-content",
    target: "reportedParameters",
    indicator: "packaging biogenic carbon content",
    unit: "kg C",
  },
  {
    pactField: "outboundLogisticsGhgEmissions",
    resultItemId: "pact-outbound-logistics-ghg-emissions",
    target: "impactResults",
    impactCategory: "climate change",
    indicator: "outbound logistics GHG emissions",
    unit: "kg CO2e",
  },
  {
    pactField: "ccsTechnologicalCO2Capture",
    nonPositive: true,
    resultItemId: "pact-ccs-technological-co2-capture",
    target: "reportedParameters",
    indicator: "CCS technological CO2 capture",
    unit: "kg CO2e",
  },
  {
    pactField: "technologicalCO2Removals",
    nonPositive: true,
    resultItemId: "pact-technological-co2-removals",
    target: "reportedParameters",
    indicator: "technological CO2 removals",
    unit: "kg CO2e",
  },
  {
    pactField: "ccuCarbonContent",
    resultItemId: "pact-ccu-carbon-content",
    target: "reportedParameters",
    indicator: "CCU carbon content",
    unit: "kg C",
  },
];

const detailFields = [
  "packagingEmissionsIncluded",
  "ccsTechnologicalCO2CaptureIncluded",
  "technologicalCO2CaptureOrigin",
  "ccuCalculationApproach",
  "ccuCreditCertification",
];

function compactObject(value) {
  if (Array.isArray(value)) {
    return value.map(compactObject);
  }
  if (!value || typeof value !== "object") {
    return value;
  }

  const output = {};
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined) {
      output[key] = compactObject(item);
    }
  }
  return output;
}

function asLinkId(value) {
  return value.startsWith("urn:") ? value : `urn:uuid:${value}`;
}

function asPactId(value) {
  return value.startsWith("urn:uuid:")
    ? value.slice("urn:uuid:".length)
    : value;
}

function pactStatusToLink(status) {
  return status === "Active" ? "active" : "superseded";
}

function linkStatusToPact(status) {
  if (status === "active") return "Active";
  if (status === "superseded") return "Deprecated";
  throw new Error(`PACT cannot represent resultStatus: ${status}`);
}

// PACT declares one factor list for the entire footprint. Import applies
// that same list to every mapped impact, so never pool different methods.
function pactFactors(impacts) {
  let version;
  for (const item of impacts) {
    const method = item.method;
    if (item.impactCategory !== "climate change" || method.name !== "IPCC" ||
        method.reference !== undefined) {
      throw new Error(`Unsupported PACT impact method for ${item.resultItemId}`);
    }
    if (version !== undefined && version !== method.version) {
      throw new Error("PACT requires identical IPCC versions across mapped impacts");
    }
    version = method.version;
  }
  return version.split(",").map((value) => value.trim());
}

function impactMethod(pcf) {
  return {
    name: "IPCC",
    version: pcf.ipccCharacterizationFactors.join(", "),
  };
}

// PACT 3.0.3 NegativeOrZeroDecimal also matches a trailing zero in "1000".
// Inspect the significand without rounding tiny positive values to zero.
function checkSign(mapping, value) {
  if (!mapping.nonPositive) return;
  const significand = String(value).split(/[eE]/, 1)[0];
  if (!significand.startsWith("-") && /[1-9]/.test(significand)) {
    throw new Error(`${mapping.pactField}: expected a nonpositive value`);
  }
}

function linkDecimal(value) {
  return typeof value === "string" ? value.replace(/^\+/, "") : value;
}

function pactResults(pcf) {
  const output = {
    impactResults: [],
    reportedParameters: [],
  };
  for (const mapping of resultFieldMappings) {
    if (pcf[mapping.pactField] === undefined) {
      continue;
    }
    checkSign(mapping, pcf[mapping.pactField]);
    const item = {
      resultItemId: mapping.resultItemId,
      value: linkDecimal(pcf[mapping.pactField]),
      unit: mapping.unit,
      indicator: mapping.indicator,
    };
    if (mapping.target === "impactResults") {
      item.impactCategory = mapping.impactCategory;
      item.method = impactMethod(pcf);
    }
    output[mapping.target].push(item);
  }
  return {
    impactResults:
      output.impactResults.length > 0
        ? output.impactResults
        : undefined,
    reportedParameters:
      output.reportedParameters.length > 0
        ? output.reportedParameters
        : undefined,
  };
}

function pactDetailsExtension(payload) {
  const details = {};
  for (const field of detailFields) {
    if (payload.pcf[field] !== undefined) {
      details[field] = payload.pcf[field];
    }
  }
  if (
    payload.pcf.otherOperatorName !== undefined &&
    !payload.pcf.productOrSectorSpecificRules?.some(
      (rule) => rule.otherOperatorName,
    )
  ) {
    details.otherOperatorName = payload.pcf.otherOperatorName;
  }
  if (Object.keys(details).length === 0) {
    return undefined;
  }
  return {
    name: DETAILS_EXTENSION_NAME,
    version: payload.specVersion,
    data: details,
  };
}

function productRules(pcf) {
  const rules = structuredClone(
    pcf.productOrSectorSpecificRules || [],
  );
  if (pcf.otherOperatorName !== undefined) {
    const other = rules.find((rule) => rule.operator === "Other");
    if (other && other.otherOperatorName === undefined) {
      other.otherOperatorName = pcf.otherOperatorName;
    }
  }
  return rules;
}

function geography(pcf) {
  const value = compactObject({
    regionOrSubregion: pcf.geographyRegionOrSubregion,
    country: pcf.geographyCountry,
    countrySubdivision: pcf.geographyCountrySubdivision,
  });
  return Object.keys(value).length > 0 ? value : undefined;
}

function verificationFromPact(value) {
  if (value === undefined) {
    return undefined;
  }
  return {
    status: "third-party",
    ...structuredClone(value),
  };
}

function assertValidPact(payload, context) {
  const pactValidate =
    context.pactValidate || createPactProductFootprintValidator();
  const pactValidation = validationResult(pactValidate, payload);
  if (!pactValidation.valid) {
    throw new Error(formatValidationErrors(pactValidation.errors));
  }
}

function assertValidLink(result, context) {
  const linkContext = context.linkContext || linkSchemaContext();
  const linkValidation = validateLinkPayload(result, linkContext);
  if (!linkValidation.valid) {
    throw new Error(
      formatValidationErrors([
        ...linkValidation.schema.errors,
        ...linkValidation.semantic.errors,
      ]),
    );
  }
}

function fromPact(payload, context = {}) {
  assertValidPact(payload, context);

  const pcf = payload.pcf;
  const extension = pactDetailsExtension(payload);
  const result = compactObject({
    resultType: "lcia",
    profile: "pcf",
    resultId: asLinkId(payload.id),
    resultVersion: payload.created,
    precedingResultIds: payload.precedingPfIds?.map(asLinkId),
    resultStatus: pactStatusToLink(payload.status),
    dataOwner: {
      ids: payload.companyIds,
      name: payload.companyName,
    },
    subject: {
      type: "product",
      ids: payload.productIds,
      name: payload.productNameCompany,
      description: payload.productDescription,
      classifications: payload.productClassifications,
      granularity: "product-variant",
    },
    referenceQuantity: {
      basis: "declared-unit",
      amount: linkDecimal(pcf.declaredUnitAmount),
      unit: pcf.declaredUnitOfMeasurement,
      massKg: linkDecimal(pcf.productMassPerDeclaredUnit),
    },
    systemBoundary: {
      type: "cradle-to-gate",
      description:
        pcf.boundaryProcessesDescription ||
        "PACT cradle-to-gate product carbon-footprint boundary.",
    },
    referencePeriod: {
      start: pcf.referencePeriodStart,
      end: pcf.referencePeriodEnd,
    },
    validityPeriod:
      payload.validityPeriodStart && payload.validityPeriodEnd
        ? {
            start: payload.validityPeriodStart,
            end: payload.validityPeriodEnd,
          }
        : undefined,
    geography: geography(pcf),
    modeling: {
      standards: pcf.crossSectoralStandards,
      productOrSectorRules: productRules(pcf),
      allocationRulesDescription: pcf.allocationRulesDescription,
      cutOffRulesDescription: pcf.exemptedEmissionsDescription,
      excludedSharePercent: linkDecimal(pcf.exemptedEmissionsPercent),
      secondaryDataSources: pcf.secondaryEmissionFactorSources,
    },
    ...pactResults(pcf),
    dataQuality: {
      primaryDataShare: linkDecimal(pcf.primaryDataShare),
      technologicalDQR: linkDecimal(pcf.dqi?.technologicalDQR),
      geographicalDQR: linkDecimal(pcf.dqi?.geographicalDQR),
      temporalDQR: linkDecimal(pcf.dqi?.temporalDQR),
    },
    verification: verificationFromPact(pcf.verification),
    limitations: payload.comment,
    lcaExtensions: extension ? [extension] : undefined,
  });

  assertValidLink(result, context);

  return {
    result,
    bindingMetadata: compactObject({
      protocol: "PACT",
      specVersion: payload.specVersion,
      created: payload.created,
      extensions: payload.extensions,
    }),
  };
}

// Shift decimal digits directly so long decimal strings never pass through Number.
function shiftDecimal(value, shift, field) {
  const [, sign, whole, fraction = "", exponent = "0"] =
    /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(String(value));
  // Bound zero padding for scientific notation supplied by the caller.
  if (Math.abs(Number(exponent)) > 10000 ||
      (typeof value === "number" && Math.abs(value) > Number.MAX_SAFE_INTEGER)) {
    throw new Error(`${field}: use a plain decimal string for this magnitude`);
  }
  const digits = whole + fraction;
  const point = whole.length + Number(exponent) + shift;
  const integer = point <= 0 ? "0" : digits.padEnd(point, "0").slice(0, point);
  const decimal = point < 0 ? "0".repeat(-point) + digits : digits.slice(point);
  let end = decimal.length;
  while (end && decimal[end - 1] === "0") end--;
  const tail = decimal.slice(0, end);
  return sign + integer.replace(/^0+(?=\d)/, "") + (tail ? "." + tail : "");
}

function selectResult(result, mapping) {
  const matches = (result[mapping.target] || []).filter(
    (item) =>
      item.resultItemId === mapping.resultItemId ||
      item.indicator === mapping.indicator,
  );
  if (!matches.length) return undefined;
  const { pactField } = mapping;
  if (matches.length > 1) {
    throw new Error(`${pactField}: ambiguous result items`);
  }
  const [item] = matches;
  const conflictingId = resultFieldMappings.some(
    (other) => other !== mapping && other.resultItemId === item.resultItemId,
  );
  if (conflictingId) throw new Error(`${pactField}: conflicting result identifier`);

  return item;
}

function exportResults(result) {
  const values = {};
  const impacts = [];
  for (const mapping of resultFieldMappings) {
    const item = selectResult(result, mapping);
    if (!item) continue;
    const { pactField, unit } = mapping;
    checkSign(mapping, item.value);
    const value = convertUnit(item, unit, pactField);
    checkSign(mapping, value);
    values[pactField] = value;
    if (mapping.target === "impactResults") impacts.push(item);
  }
  return { ...values, ipccCharacterizationFactors: pactFactors(impacts) };
}

function pactDecimal(value, field) {
  if (value === undefined || (typeof value === "string" && !/[eE]/.test(value))) {
    return value;
  }
  return shiftDecimal(value, 0, field);
}

function convertUnit(item, unit, pactField) {
  if (item.unit === unit) return pactDecimal(item.value, pactField);
  if (unit.startsWith("kg ")) {
    const quantity = unit.slice(2);
    if (item.unit === "g" + quantity) return shiftDecimal(item.value, -3, pactField);
    if (item.unit === "t" + quantity) return shiftDecimal(item.value, 3, pactField);
  }
  throw new Error(`${pactField}: unsupported unit, expected ${unit}`);
}

function detailsFromResult(result) {
  return (
    result.lcaExtensions?.find(
      (extension) => extension.name === DETAILS_EXTENSION_NAME,
    )?.data || {}
  );
}

function pactProductRules(result, details) {
  const rules = structuredClone(
    result.modeling?.productOrSectorRules || [],
  );
  if (details.otherOperatorName !== undefined) {
    const other = rules.find((rule) => rule.operator === "Other");
    if (other && other.otherOperatorName === undefined) {
      other.otherOperatorName = details.otherOperatorName;
    }
  }
  return rules;
}

function pactVerification(value) {
  if (value === undefined) {
    return undefined;
  }
  if (value.status !== "third-party") {
    throw new Error(`PACT cannot represent verification.status: ${value.status}`);
  }
  const output = structuredClone(value);
  delete output.status;
  if (output.coverage === "product footprint") {
    output.coverage = "product level";
  }
  return output;
}

function nonEmptyArray(value) {
  return Array.isArray(value) && value.length > 0 ? value : undefined;
}

function toPact(result, bindingMetadata, context = {}) {
  assertValidLink(result, context);
  if (result.resultType !== "lcia" || result.profile !== "pcf") {
    throw new Error("PACT export requires a TIDAS Link PCF profile");
  }
  const { type, includedStages, excludedStages } = result.systemBoundary;
  if (type !== "cradle-to-gate" || result.referenceQuantity.basis !== "declared-unit") {
    throw new Error("PACT export requires cradle-to-gate and declared-unit");
  }
  const staged = (item) => item.lifeCycleStage !== undefined || item.module !== undefined;
  if (includedStages || excludedStages ||
      result.impactResults.some(staged) ||
      result.reportedParameters?.some(staged)) {
    throw new Error("PACT cannot preserve structured stage declarations");
  }
  if (!bindingMetadata?.specVersion || !bindingMetadata?.created) {
    throw new Error(
      "PACT export requires bindingMetadata.specVersion and bindingMetadata.created",
    );
  }

  const details = detailsFromResult(result);
  const pcf = compactObject({
    declaredUnitOfMeasurement: result.referenceQuantity.unit,
    declaredUnitAmount: pactDecimal(result.referenceQuantity.amount, "declaredUnitAmount"),
    productMassPerDeclaredUnit: pactDecimal(result.referenceQuantity.massKg, "productMassPerDeclaredUnit"),
    referencePeriodStart: result.referencePeriod.start,
    referencePeriodEnd: result.referencePeriod.end,
    geographyRegionOrSubregion: result.geography?.regionOrSubregion,
    geographyCountry: result.geography?.country,
    geographyCountrySubdivision: result.geography?.countrySubdivision,
    boundaryProcessesDescription: result.systemBoundary.description,
    ...exportResults(result),
    ...Object.fromEntries(
      detailFields
        .map((field) => [field, details[field]])
        .filter(([, value]) => value !== undefined),
    ),
    crossSectoralStandards: result.modeling?.standards,
    productOrSectorSpecificRules: nonEmptyArray(
      pactProductRules(result, details),
    ),
    exemptedEmissionsPercent:
      pactDecimal(result.modeling?.excludedSharePercent, "exemptedEmissionsPercent"),
    exemptedEmissionsDescription:
      result.modeling?.cutOffRulesDescription,
    allocationRulesDescription:
      result.modeling?.allocationRulesDescription,
    secondaryEmissionFactorSources: nonEmptyArray(
      result.modeling?.secondaryDataSources?.map(
        ({ name, version }) => ({
          name,
          version,
        }),
      ),
    ),
    primaryDataShare: pactDecimal(result.dataQuality?.primaryDataShare, "primaryDataShare"),
    dqi:
      result.dataQuality?.technologicalDQR !== undefined &&
      result.dataQuality?.geographicalDQR !== undefined &&
      result.dataQuality?.temporalDQR !== undefined
        ? {
            technologicalDQR:
              pactDecimal(result.dataQuality.technologicalDQR, "technologicalDQR"),
            geographicalDQR:
              pactDecimal(result.dataQuality.geographicalDQR, "geographicalDQR"),
            temporalDQR: pactDecimal(result.dataQuality.temporalDQR, "temporalDQR"),
          }
        : undefined,
    verification: pactVerification(result.verification),
  });

  const payload = compactObject({
    id: asPactId(result.resultId),
    specVersion: bindingMetadata.specVersion,
    precedingPfIds: result.precedingResultIds?.map(asPactId),
    created: bindingMetadata.created,
    status: linkStatusToPact(result.resultStatus),
    validityPeriodStart: result.validityPeriod?.start,
    validityPeriodEnd: result.validityPeriod?.end,
    companyName: result.dataOwner.name,
    companyIds: result.dataOwner.ids,
    productDescription: result.subject.description,
    productIds: result.subject.ids,
    productClassifications: result.subject.classifications,
    productNameCompany: result.subject.name,
    comment: result.limitations,
    pcf,
    extensions: bindingMetadata.extensions,
  });

  assertValidPact(payload, context);
  return payload;
}

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function checkPaths(paths) {
  const seen = new Set();
  for (const name of paths.filter(Boolean)) {
    const file = path.resolve(name);
    const stat = fs.statSync(file, { bigint: true, throwIfNoEntry: false });
    const key = stat ? stat.dev + ":" + stat.ino
      : path.join(fs.realpathSync(path.dirname(file)), path.basename(file));
    if (seen.has(key)) throw new Error("PACT file paths must be distinct");
    seen.add(key);
  }
}

function writeOutputs(entries) {
  const outputs = entries.map(([file, value]) => ({
    file: file && path.resolve(file),
    text: JSON.stringify(value, null, 2) + "\n",
  }));
  const staged = [];
  try {
    for (const item of outputs) {
      if (!item.file) continue;
      const previous = fs.lstatSync(item.file, { throwIfNoEntry: false });
      if (previous && !previous.isFile()) throw new Error("Expected a regular output file");
      item.dir = fs.mkdtempSync(path.join(path.dirname(item.file), ".pact-"));
      staged.push(item);
      item.temp = path.join(item.dir, "new");
      fs.writeFileSync(item.temp, item.text, { mode: 0o600 });
      if (previous) {
        item.backup = path.join(item.dir, "previous");
        fs.linkSync(item.file, item.backup);
      }
    }
    for (const item of staged) {
      if (item.backup) fs.renameSync(item.temp, item.file);
      else fs.linkSync(item.temp, item.file);
      item.published = true;
    }
    for (const item of outputs) {
      if (!item.file) fs.writeFileSync(1, item.text);
    }
  } catch (error) {
    for (const item of staged.reverse()) {
      if (!item.published) continue;
      try {
        if (item.backup) fs.renameSync(item.backup, item.file);
        else fs.unlinkSync(item.file);
      } catch (recovery) {
        item.keep = true;
        console.error("Check retained PACT files:", item.dir, recovery.message);
      }
    }
    throw error;
  } finally {
    for (const item of staged) {
      if (!item.keep) fs.rmSync(item.dir, { recursive: true, force: true });
    }
  }
}

function runCli() {
  const command = process.argv[2];
  const inputPath = argument("--input");
  const outputPath = argument("--output");
  const metadataPath = argument("--metadata");
  if (!inputPath || !["import", "export"].includes(command)) {
    throw new Error(
      "Usage: adapter.js <import|export> --input <json> [--metadata <json>] [--output <json>]",
    );
  }

  checkPaths([inputPath, metadataPath, outputPath]);
  if (command === "import") {
    const converted = fromPact(readJson(path.resolve(inputPath)));
    const outputs = [[outputPath, converted.result]];
    if (metadataPath) outputs.unshift([metadataPath, converted.bindingMetadata]);
    writeOutputs(outputs);
    return;
  }

  if (!metadataPath) {
    throw new Error("PACT export requires --metadata <json>");
  }
  const payload = toPact(
    readJson(path.resolve(inputPath)),
    readJson(path.resolve(metadataPath)),
  );
  writeOutputs([[outputPath, payload]]);
}

if (require.main === module) {
  try {
    runCli();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = {
  DETAILS_EXTENSION_NAME,
  fromPact,
  resultFieldMappings,
  toPact,
};
