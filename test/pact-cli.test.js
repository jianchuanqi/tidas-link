const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { pactOpenApiPath } = require("../scripts/lib/validators");

test("CLI preserves sources and previous outputs, and reads back a successful pair", (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pact-cli-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const file = (name) => path.join(cwd, name);
  const run = (...args) => spawnSync(process.execPath, [
    require.resolve("../bindings/pact-v3.0.3/adapter"), ...args,
  ], { cwd, encoding: "utf8" });
  const source = fs.readFileSync(path.join(path.dirname(pactOpenApiPath()), "examples/example-1.json"), "utf8");
  fs.writeFileSync(file("source"), source);
  fs.linkSync(file("source"), file("alias"));
  fs.writeFileSync(file("meta"), "previous");
  const load = (out) => run("import", "--input", "source", "--metadata", "meta", "--output", out);
  for (const out of ["./meta", "alias", "missing/result"]) {
    assert.equal(load(out).status, 1, out);
    assert.equal(fs.readFileSync(file("source"), "utf8"), source);
    assert.equal(fs.readFileSync(file("meta"), "utf8"), "previous");
  }
  // A read-only output channel fails after metadata publication.
  const fd = fs.openSync(file("source"), "r");
  try {
    const failed = spawnSync(process.execPath, [
      require.resolve("../bindings/pact-v3.0.3/adapter"),
      "import", "--input", "source", "--metadata", "meta",
    ], { cwd, stdio: ["ignore", fd, "pipe"] });
    assert.equal(failed.status, 1);
    assert.equal(fs.readFileSync(file("meta"), "utf8"), "previous");
  } finally {
    fs.closeSync(fd);
  }
  assert.deepEqual(fs.readdirSync(cwd).sort(), ["alias", "meta", "source"]);
  const imported = load("result");
  assert.equal(imported.status, 0, imported.stderr);
  const args = ["export", "--input", "result", "--metadata", "meta"];
  const exported = run(...args);
  assert.equal(exported.status, 0, exported.stderr);
  assert.equal(JSON.parse(exported.stdout).id, JSON.parse(source).id);
  assert.equal(run(...args, "--output", "meta").status, 1);
  assert.equal(run(...args, "--output", "out").status, 0);
  assert.equal(fs.readFileSync(file("out"), "utf8"), exported.stdout);
});
