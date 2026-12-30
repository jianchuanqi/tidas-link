const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const test = require("node:test");
const {
  assessTidasUpstream,
  compareJson,
} = require("../scripts/lib/upstream-assessment");
const {
  validateDecision,
} = require("../scripts/assess-tidas-upstream");
const {
  createDraft7Validator,
  projectRoot,
  readJson,
} = require("../scripts/lib/validators");

function git(root, args) {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
  }).trim();
}

function writeJson(root, relativePath, value) {
  const filePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function commit(root, message) {
  git(root, ["add", "--", "static/schemas/example.json"]);
  git(root, ["commit", "-m", message]);
  return git(root, ["rev-parse", "HEAD"]);
}

function temporaryTidasRepository() {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "tidas-link-upstream-assessment-"),
  );
  git(root, ["init"]);
  git(root, ["config", "user.name", "TIDAS Link Test"]);
  git(root, ["config", "user.email", "tidas-link-test@example.invalid"]);
  writeJson(root, "static/schemas/example.json", {
    type: "object",
    additionalProperties: false,
    properties: {
      locator: {
        type: "string",
        format: "uri",
      },
    },
  });
  const baseline = commit(root, "baseline");
  return { root, baseline };
}

test("the detector distinguishes compatible relaxation from breaking changes", () => {
  const fixture = temporaryTidasRepository();
  try {
    writeJson(fixture.root, "static/schemas/example.json", {
      type: "object",
      additionalProperties: false,
      properties: {
        locator: {
          type: "string",
        },
      },
    });
    const relaxed = commit(fixture.root, "relax URI requirement");
    const relaxation = assessTidasUpstream(
      fixture.root,
      fixture.baseline,
      relaxed,
    );
    assert.equal(
      relaxation.schemaCompatibility,
      "compatible-relaxation",
    );
    assert.equal(
      relaxation.schemaChanges[0].differences[0].instancePath,
      "/properties/locator/format",
    );

    writeJson(fixture.root, "static/schemas/example.json", {
      type: "object",
      additionalProperties: false,
      required: ["locator"],
      properties: {
        locator: {
          type: "string",
        },
      },
    });
    const breaking = commit(fixture.root, "require locator");
    const breakingAssessment = assessTidasUpstream(
      fixture.root,
      relaxed,
      breaking,
    );
    assert.equal(breakingAssessment.schemaCompatibility, "breaking");
    assert.ok(
      breakingAssessment.schemaChanges[0].differences.some(
        (item) => item.change === "added" && item.instancePath === "/required",
      ),
    );
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("the detector fails closed when a fixed commit is unavailable", () => {
  const fixture = temporaryTidasRepository();
  try {
    assert.throws(
      () =>
        assessTidasUpstream(
          fixture.root,
          fixture.baseline,
          "0000000000000000000000000000000000000000",
        ),
      /Candidate TIDAS commit is unavailable/,
    );
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("the recorded assessment covers every required TIDAS-Link and SSCM surface", () => {
  const assessment = readJson(
    path.join(
      projectRoot,
      "docs",
      "compatibility-assessments",
      "tidas-e26953d-to-073e182.json",
    ),
  );
  validateDecision(assessment);
  assert.equal(assessment.decision.status, "synchronized");
  assert.equal(
    assessment.architectureBaseline.version,
    "architecture-v0.1.1",
  );
  assert.deepEqual(assessment.provenance.copiedFiles, []);
  assert.equal(
    assessment.decision.compatibility,
    assessment.detection.schemaCompatibility,
  );
  assert.deepEqual(
    assessment.tidasLinkImpact.map((item) => item.surface).sort(),
    ["bindings", "examples", "schemas", "validators"],
  );
  assert.deepEqual(
    assessment.sscmImpactMatrix.map((item) => item.scope).sort(),
    [
      "connector-plugin",
      "contracts",
      "edl-platform",
      "exchange-platform",
      "managed-profile",
    ],
  );
  assert.ok(
    assessment.sscmImpactMatrix.every(
      (item) => item.followUpIssueRequired === false,
    ),
  );
  assert.ok(assessment.failureHandlingEvidence.length >= 3);
});

test("a manual-review result cannot be selected as the synchronized baseline", () => {
  const assessment = readJson(
    path.join(
      projectRoot,
      "docs",
      "compatibility-assessments",
      "tidas-e26953d-to-073e182.json",
    ),
  );
  assessment.detection.schemaCompatibility = "manual-review";
  assessment.decision.compatibility = "manual-review";

  assert.throws(
    () => validateDecision(assessment),
    /explicit compatibility classification/,
  );
});

test("ordinary arrays compare entries at equal length and flag length changes", () => {
  assert.deepEqual(compareJson([1], [1]), []);
  assert.equal(compareJson([1], [2])[0].instancePath, "/0");
  assert.equal(compareJson([1], [1, 2])[0].classification, "manual-review");
});

test("title annotations remain documentation inside a named property", () => {
  const nested = { properties: { properties: { title: "Label" } } };
  const empty = { properties: { properties: {} } };
  assert.equal(compareJson(nested, empty)[0].classification, "documentation-only");
  const before = { properties: { title: { title: "Old" } } };
  const after = { properties: { title: { title: "New" } } };
  assert.equal(compareJson(before, after)[0].classification, "documentation-only");
});

test("named title entries follow property and definition rules", () => {
  for (const key of ["properties", "$defs"]) {
    const empty = { [key]: {} };
    const named = { [key]: { title: true } };
    assert.equal(compareJson(named, empty)[0].classification, "breaking");
    assert.equal(compareJson(empty, named)[0].classification, "additive-compatible");
    const restricted = { [key]: { title: false } };
    assert.equal(compareJson(named, restricted)[0].classification, "breaking");
  }
});

test("new schemas must parse before being classified as additive", (t) => {
  const { root, baseline } = temporaryTidasRepository();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = "static/schemas/new.json";
  fs.writeFileSync(path.join(root, file), "{");
  git(root, ["add", "--", file]);
  const invalid = commit(root, "add malformed schema");
  assert.throws(() => assessTidasUpstream(root, baseline, invalid), SyntaxError);
  writeJson(root, file, {});
  git(root, ["add", "--", file]);
  const valid = commit(root, "repair schema");
  assert.equal(
    assessTidasUpstream(root, baseline, valid).schemaCompatibility,
    "additive-compatible",
  );
});

for (const separate of [false, true]) {
  test(`breaking changes cannot hide manual review in ${separate ? "another" : "the same"} file`, (t) => {
    const { root } = temporaryTidasRepository();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const schema = readJson(path.join(root, "static/schemas/example.json"));
    schema.allOf = [{}];
    if (separate) {
      writeJson(root, "static/schemas/removed.json", {});
      git(root, ["add", "--", "static/schemas/removed.json"]);
    }
    writeJson(root, "static/schemas/example.json", schema);
    const from = commit(root, "prepare mixed changes");
    if (separate) {
      git(root, ["rm", "static/schemas/removed.json"]);
    } else {
      delete schema.properties.locator;
    }
    writeJson(root, "static/schemas/example.json", schema);
    const breaking = commit(root, "breaking change only");
    schema.allOf.push({});
    writeJson(root, "static/schemas/example.json", schema);
    const to = commit(root, "combine breaking and uncertain changes");
    const detection = assessTidasUpstream(root, from, to);
    assert.equal(detection.schemaCompatibility, "breaking");
    const assessment = {
      source: { previousCommit: from, candidateCommit: to },
      detection,
      decision: {
        compatibility: "breaking",
        status: "synchronized",
        migrationCompleted: true,
        deprecationRequired: true,
      },
      tidasLinkImpact: ["schemas", "bindings", "examples", "validators"]
        .map((surface) => ({ surface, status: "unaffected" })),
      sscmImpactMatrix: [
        "contracts", "connector-plugin", "exchange-platform", "edl-platform", "managed-profile",
      ].map((scope) => ({ scope, status: "unaffected" })),
    };
    assert.throws(
      () => validateDecision(assessment),
      /explicit compatibility classification/,
    );
    assessment.source.candidateCommit = breaking;
    assessment.detection = assessTidasUpstream(root, from, breaking);
    assert.doesNotThrow(() => validateDecision(assessment));
  });
}

test("example edits are annotations but removing pattern rules needs review", () => {
  const before = { examples: [{ amount: 1 }] };
  for (const examples of [[], [{ amount: 2 }]]) {
    assert.equal(compareJson(before, { examples })[0].classification, "documentation-only");
  }
  const patterns = { patternProperties: { title: true } };
  for (const after of [{}, { patternProperties: {} }]) {
    assert.equal(compareJson(patterns, after)[0].classification, "manual-review");
  }
  assert.equal(compareJson({ properties: { examples: true } },
    { properties: { examples: false } })[0].classification, "breaking");
});

test("Draft 7 named definitions and constant data retain their constraints", () => {
  const reference = (type) => ({
    definitions: { examples: { type } }, $ref: "#/definitions/examples",
  });
  for (const [before, after, value] of [
    [reference("string"), reference("integer"), "cell"],
    [{ const: { examples: [1] } }, { const: { examples: [2] } }, { examples: [1] }],
  ]) {
    assert.equal(createDraft7Validator(before)(value), true);
    assert.equal(createDraft7Validator(after)(value), false);
    assert.equal(compareJson(before, after)[0].classification, "breaking");
  }
  const annotated = (n) => ({ definitions: { examples: { allOf: [{ examples: [n] }] } } });
  assert.equal(compareJson(annotated(1), annotated(2))[0].classification, "documentation-only");
  const unknown = (n) => ({ custom: { examples: [n] } });
  assert.equal(compareJson(unknown(1), unknown(2))[0].classification, "manual-review");
});
