'use strict';
// Small CSV reader and writer. The reader follows the rules of Python's csv module.

// Split text into records. A blank line gives an empty record.
function parseCsv(text) {
  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let atStart = true; // true at the start of a field
  let touched = false; // true when the current record has any content
  const endField = () => { row.push(field); field = ''; atStart = true; };
  const endRecord = () => {
    if (touched) endField();
    records.push(row);
    row = [];
    touched = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && atStart) {
      inQuotes = true;
      atStart = false;
      touched = true;
    } else if (ch === ',') {
      endField();
      touched = true;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRecord();
    } else {
      field += ch;
      atStart = false;
      touched = true;
    }
  }
  if (touched) endRecord();
  return records;
}

// Read records as objects keyed by the header. Blank lines are skipped.
// A short row gives undefined for each missing field.
function readDicts(text) {
  const records = parseCsv(text.replace(/^﻿/, ''));
  const fieldnames = records.length ? records[0] : null;
  const rows = [];
  for (const rec of records.slice(1)) {
    if (rec.length === 0) continue;
    const obj = {};
    fieldnames.forEach((name, i) => { obj[name] = rec[i]; });
    rows.push(obj);
  }
  return { fieldnames, rows };
}

function csvField(value) {
  return /[",\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value;
}

// Write rows with LF line ends. A row with one empty field is quoted, like Python does.
function toCsv(rows) {
  return rows.map((r) => {
    if (r.length === 1 && r[0] === '') return '""\n';
    return r.map(csvField).join(',') + '\n';
  }).join('');
}

module.exports = { parseCsv, readDicts, toCsv };
