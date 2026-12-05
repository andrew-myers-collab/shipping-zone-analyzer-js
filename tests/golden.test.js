'use strict';
// Golden tests: each case in golden/ holds the command, the exit code, and the output of the original.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, SAMPLES, run, tmpDir, readText } = require('./helpers');

const GOLDEN = path.join(ROOT, 'golden');
const cases = fs.readdirSync(GOLDEN, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

// List every file under a folder, as paths relative to it with forward slashes.
function listFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  });
}

for (const name of cases) {
  test(`golden ${name}`, () => {
    const dir = path.join(GOLDEN, name);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'cmd.json'), 'utf8'));
    const out = tmpDir();
    const args = meta.args.map((a) => a.replace('@samples', SAMPLES).replace('@case', dir).replace('@out', out));
    const result = run(args);
    assert.equal(result.code, meta.exit);
    assert.equal(result.stdout, readText(path.join(dir, 'expected_stdout.txt')));
    const errFile = path.join(dir, 'expected_stderr.txt');
    assert.equal(result.stderr.replace(/^usage:.*\n/, ''), fs.existsSync(errFile) ? readText(errFile) : '');
    const expectedDir = path.join(dir, 'expected');
    const expected = fs.existsSync(expectedDir) ? listFiles(expectedDir) : [];
    assert.deepEqual(listFiles(out).sort(), expected.sort());
    for (const file of expected) {
      assert.equal(readText(path.join(out, file)), readText(path.join(expectedDir, file)), file);
    }
    fs.rmSync(out, { recursive: true, force: true });
  });
}

test('golden cases cover clean, defect, edge and error inputs', () => {
  for (const prefix of ['clean_', 'defects_', 'edge_', 'err_', 'sample_']) {
    assert.ok(cases.some((c) => c.startsWith(prefix)), prefix);
  }
});
