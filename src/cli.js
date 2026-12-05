'use strict';
// Command line: audit, report, zone, demo. Exit codes: 0 ok, 1 findings (audit), 2 usage or input error.
const fs = require('node:fs');
const path = require('node:path');
const core = require('./core');
const report = require('./report');
const { toCsv } = require('./csv');

const SAMPLES = path.join(__dirname, '..', 'samples');

// The options and the positional arguments of each command.
const COMMANDS = {
  audit: { positional: ['shipments'], options: ['findings'], common: true },
  report: { positional: ['shipments'], options: ['csv-dir'], common: true },
  zone: { positional: ['origin', 'dest'], options: [], common: true },
  demo: { positional: [], options: [], common: false },
};

const USAGE = 'usage: shipping-zone-analyzer {audit,report,zone,demo} ...';

class UsageError extends Error {}
class HelpRequest extends Error {}

const looksNegative = (t) => /^-(\d+|\d*\.\d+)$/.test(t);

// Parse the arguments of one command. Long options may be shortened to a unique prefix.
function parseArgs(argv) {
  if (argv.length === 0) throw new UsageError('the following arguments are required: cmd');
  const [cmd, ...rest] = argv;
  if (cmd === '-h' || cmd === '--help') throw new HelpRequest();
  if (!Object.hasOwn(COMMANDS, cmd)) throw new UsageError(`invalid choice: '${cmd}'`);
  const spec = COMMANDS[cmd];
  const known = [...(spec.common ? ['rates', 'centroids'] : []), ...spec.options];
  const opts = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const tok = rest[i];
    if (tok === '--') { positional.push(...rest.slice(i + 1)); break; }
    if (tok === '-h' || tok === '--help') throw new HelpRequest();
    if (!tok.startsWith('-') || tok === '-' || looksNegative(tok)) { positional.push(tok); continue; }
    if (!tok.startsWith('--')) throw new UsageError(`unrecognized arguments: ${tok}`);
    const [flag, inline] = tok.includes('=') ? [tok.slice(0, tok.indexOf('=')), tok.slice(tok.indexOf('=') + 1)] : [tok, undefined];
    const name = flag.slice(2);
    const hits = known.includes(name) ? [name] : known.filter((k) => k.startsWith(name));
    if (hits.length === 0 && name.length > 0 && 'help'.startsWith(name)) throw new HelpRequest();
    if (hits.length !== 1) throw new UsageError(`unrecognized arguments: ${tok}`);
    let value = inline;
    if (value === undefined) {
      const next = rest[i + 1];
      if (next === undefined || (next.startsWith('-') && next !== '-' && !looksNegative(next))) {
        throw new UsageError(`argument --${hits[0]}: expected one argument`);
      }
      value = next;
      i++;
    }
    opts[hits[0]] = value;
  }
  for (const name of spec.common ? ['rates', 'centroids'] : []) {
    if (opts[name] === undefined) throw new UsageError(`the following arguments are required: --${name}`);
  }
  if (positional.length < spec.positional.length) {
    throw new UsageError(`the following arguments are required: ${spec.positional.slice(positional.length).join(', ')}`);
  }
  if (positional.length > spec.positional.length) {
    throw new UsageError(`unrecognized arguments: ${positional.slice(spec.positional.length).join(' ')}`);
  }
  const args = { cmd, ...opts };
  spec.positional.forEach((name, i) => { args[name] = positional[i]; });
  return args;
}

const moneyText = (x) => `${x.sign() < 0 ? '-' : ''}$${x.abs().toFixed(2)}`;
const pad = (text, width) => text.padEnd(width);

function cmdAudit(args, rates, cents, io) {
  const shipments = core.readShipments(args.shipments, cents);
  const findings = core.audit(shipments, rates, cents);
  const summary = core.summarize(findings);
  for (const [rule, { count, impact }] of summary) {
    io.out(`${pad(rule, 9)}${pad(String(count), 4)}impact ${moneyText(impact)}`);
  }
  if (findings.length) {
    io.out('\nFirst 3 tracking numbers per rule');
    for (const rule of summary.keys()) {
      const ids = findings.filter((f) => f.rule === rule).slice(0, 3).map((f) => f.tracking);
      io.out(`${pad(rule, 9)}${ids.join(', ')}`);
    }
    io.out('');
  }
  io.out(`${findings.length} findings`);
  if (args.findings) {
    const rows = [['tracking', 'rule', 'message', 'impact_usd'],
      ...findings.map((f) => [f.tracking, f.rule, f.message, f.impact.toFixed(2)])];
    fs.writeFileSync(args.findings, toCsv(rows), 'utf8');
  }
  return findings.length ? 1 : 0;
}

function cmdReport(args, rates, cents, io) {
  const shipments = core.readShipments(args.shipments, cents);
  const rep = report.buildReport(shipments, rates, cents);
  io.out(report.render('Zones', rep.zones));
  io.out('');
  io.out(report.render('Service mix', rep.services));
  io.out('');
  io.out(report.render('Zone by service (shipments)', rep.matrix));
  io.out('');
  io.out(report.render('Surcharges', rep.surcharges));
  if (args['csv-dir']) {
    const dir = args['csv-dir'];
    fs.mkdirSync(dir, { recursive: true });
    const table = (t) => [t.header, ...t.rows];
    // services.csv holds a second table after one blank line.
    fs.writeFileSync(path.join(dir, 'zones.csv'), toCsv(table(rep.zones)), 'utf8');
    fs.writeFileSync(path.join(dir, 'services.csv'),
      toCsv([...table(rep.services), [], ...table(rep.matrix)]), 'utf8');
    fs.writeFileSync(path.join(dir, 'surcharges.csv'), toCsv(table(rep.surcharges)), 'utf8');
  }
  return 0;
}

function cmdZone(args, rates, cents, io) {
  for (const code of [args.origin, args.dest]) {
    if (!cents.has(code)) throw new core.ValueError(`unknown code ${code}`);
  }
  const { miles, zone } = core.zoneFor(args.origin, args.dest, rates, cents);
  io.out(`${args.origin} ${args.dest}  miles ${miles.toFixed(1)}  zone ${zone}`);
  return 0;
}

// Run the audit and the report on the sample files. The audit exits 1 by design.
function cmdDemo(_args, _rates, _cents, io) {
  const files = ['--rates', path.join(SAMPLES, 'rates.json'),
    '--centroids', path.join(SAMPLES, 'centroids.csv')];
  const shipments = path.join(SAMPLES, 'shipments.csv');
  const auditCode = main(['audit', shipments, ...files], io);
  if (auditCode !== 1) throw new Error(`audit exited ${auditCode}, expected 1`);
  io.out('');
  const reportCode = main(['report', shipments, ...files], io);
  if (reportCode !== 0) throw new Error(`report exited ${reportCode}, expected 0`);
  io.out('demo ok: audit exit 1 (expected), report exit 0');
  return 0;
}

const HANDLERS = { audit: cmdAudit, report: cmdReport, zone: cmdZone, demo: cmdDemo };

const defaultIo = {
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
};

// Run the tool. Returns the exit code. Output goes through io.out and io.err.
function main(argv, io = defaultIo) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    if (e instanceof HelpRequest) { io.out(USAGE); return 0; }
    if (e instanceof UsageError) { io.err(`${USAGE}\nerror: ${e.message}`); return 2; }
    throw e;
  }
  try {
    const needsFiles = COMMANDS[args.cmd].common;
    const rates = needsFiles ? core.loadRates(args.rates) : null;
    const cents = needsFiles ? core.loadCentroids(args.centroids) : null;
    return HANDLERS[args.cmd](args, rates, cents, io);
  } catch (e) {
    // Input errors and file system errors give exit 2. Other errors are bugs and propagate.
    if (e instanceof core.ValueError || (typeof e.code === 'string' && e.syscall)) {
      io.err(e.message);
      return 2;
    }
    throw e;
  }
}

module.exports = { main, parseArgs, UsageError };
