'use strict';
// Shared test helpers: run the CLI in process and capture its output.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { main } = require('../src/cli');

const ROOT = path.join(__dirname, '..');
const SAMPLES = path.join(ROOT, 'samples');
const RATES = path.join(SAMPLES, 'rates.json');
const CENTROIDS = path.join(SAMPLES, 'centroids.csv');
const COMMON = ['--rates', RATES, '--centroids', CENTROIDS];

// Run the CLI with an argument list. Returns { code, stdout, stderr }.
function run(args) {
  const out = [];
  const err = [];
  const code = main(args, { out: (t) => out.push(`${t}\n`), err: (t) => err.push(`${t}\n`) });
  return { code, stdout: out.join(''), stderr: err.join('') };
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'zone-js-'));
}

// Read a text file and turn CRLF into LF.
function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}

module.exports = { ROOT, SAMPLES, RATES, CENTROIDS, COMMON, run, tmpDir, readText };
