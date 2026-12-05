# shipping-zone-analyzer-js

[![ci](https://github.com/andrew-myers-collab/shipping-zone-analyzer-js/actions/workflows/ci.yml/badge.svg)](https://github.com/andrew-myers-collab/shipping-zone-analyzer-js/actions/workflows/ci.yml)

Carrier invoices show zone, weight, and surcharges for each parcel, and errors or waste hide in thousands of lines. This tool recomputes zone, billed weight, and surcharges from a rules file. It flags the lines that disagree and reports spend by zone, service mix, and surcharge type. It compares data with your rules. It does not tell you what a carrier owes. This is a JavaScript port of `shipping-zone-analyzer` (Python), with the same rules and the same results on the same data.

## Quick start

Node 22 or later. No packages to install.

```
node bin/cli.js demo
node bin/cli.js audit samples/shipments.csv --rates samples/rates.json --centroids samples/centroids.csv
node bin/cli.js report samples/shipments.csv --rates samples/rates.json --centroids samples/centroids.csv
node bin/cli.js zone H00 D04 --rates samples/rates.json --centroids samples/centroids.csv
```

Tests: `node --test` (or `npm test`). Demo: `npm run demo`.

Commands:

- `audit SHIPMENTS.csv [--findings OUT.csv]`: counts and dollar impact per rule, the first 3 tracking numbers per rule, then `N findings`. Exit 0 if none, 1 if any, 2 on a usage, file, or schema error.
- `report SHIPMENTS.csv [--csv-dir DIR]`: zone, service, and surcharge tables. `--csv-dir` writes `zones.csv`, `services.csv`, `surcharges.csv`. `services.csv` also holds the zone-by-service matrix after a blank line. Exit 0.
- `zone ORIGIN DEST`: miles and zone for one hub pair. Exit 2 for an unknown code.
- `demo`: runs `audit` and `report` on the files in `samples/`, checks the exit codes (1 and 0), and exits 0.

`--rates` and `--centroids` are required for `audit`, `report`, and `zone`.

## File formats

`shipments.csv` has these columns, in any order:

`tracking,ship_date,service,origin,dest,weight_lb,length_in,width_in,height_in,residential,billed_weight_lb,billed_zone,base_usd,fuel_usd,residential_usd,das_usd,addl_handling_usd,other_usd,total_usd,transit_days`

`service` is `GROUND`, `EXPRESS2`, or `OVERNIGHT`. `residential` is `Y` or `N`. `ship_date` is `YYYY-MM-DD`. A missing column stops the run with `SCHEMA001 column NAME`. A field that does not parse stops it with `SCHEMA002 row N field NAME`. Row 1 is the first data row. An `origin` or `dest` code that is not in the centroids file is also `SCHEMA002`.

`centroids.csv` has `code,lat,lon` in decimal degrees. The codes are synthetic hub codes, not postal codes.

`rates.json` holds every assumption: `bands_miles`, `first_zone`, `dim_divisor`, `fuel_pct`, `residential_usd`, `das_usd`, `addl_handling_usd`, `addl_weight_lb`, `addl_longest_in`, `das_dest`, `ground_days`, `service_days`. They are synthetic assumptions. They are not any carrier's terms.

## Rules

| ID | Fires when | Impact |
|---|---|---|
| ZONE001 | Billed zone differs from the computed zone. | 0 |
| WT001 | Billed weight is below the expected weight. | 0 |
| WT002 | Billed weight is above the expected weight. | 0 |
| SUR001 | A surcharge was billed with no trigger. | Amount billed |
| SUR002 | A trigger is present and the charge is 0. | Expected fee, negative |
| SUR003 | Billed fuel differs from fuel on the billed charges by more than 0.02. | Billed minus computed |
| SUR004 | Total differs from the sum of its parts by more than 0.01. | Total minus sum |
| DUP001 | The tracking number appeared earlier in the file. | Total of the later row |
| SVC001 | A faster service was used where ground is as fast. | 0 |
| SVC002 | Transit days exceed the days promised. | 0 |

Expected billed weight is the larger of actual weight rounded up and dimensional weight rounded up. One row can hit several rules. Duplicate rows are left out of `report`.

## Sample output

`audit` on the sample (exit code 1):

```
ZONE001  4   impact $0.00
WT001    3   impact $0.00
WT002    3   impact $0.00
SUR001   5   impact $22.50
SUR002   5   impact -$22.50
SUR003   3   impact $4.50
SUR004   2   impact $1.50
DUP001   2   impact $102.03
SVC001   6   impact $0.00
SVC002   4   impact $0.00

First 3 tracking numbers per rule
ZONE001  T0000158, T0000362, T0000453
...
37 findings
```

`report`, zone table:

```
zone  shipments  share_pct  avg_billed_lb  avg_total_usd  usd_per_billed_lb  zone_mismatches
2            59        9.9          45.97          47.48               1.03                0
3            69       11.5          50.61          65.46               1.29                1
4            68       11.4          46.26          62.52               1.35                1
5            75       12.5          48.73          74.40               1.53                0
6            85       14.2          47.00          69.85               1.49                2
7            72       12.0          54.32          69.28               1.28                0
8            89       14.9          41.19          71.08               1.73                0
9            81       13.6          47.80          71.61               1.50                0
```

## Design notes

- Money uses a small exact decimal type in `src/decimal.js` (a BigInt coefficient and an exponent). It rounds half up to 2 places. No float touches a dollar amount. The type keeps the exponent of the input text, so `4.50` prints as `4.50`, as in the original.
- `rates.json` is read with the `source` text of each JSON number, so `0.12` is an exact decimal and not a binary float. This needs Node 22.
- Zones come from great-circle (haversine) miles between hub centroids, with Earth radius 3958.8 miles. Float is used only for distance.
- Whole-pound weights use integer math, so 12.0 lb stays 12 and 12.1 lb becomes 13.
- SUR003 compares billed fuel with fuel computed from the billed charges. A missing surcharge raises SUR002 only.
- Percent shares are rounded to 0.1 and adjusted so each column adds to exactly 100.0. Ties go to the earlier row.
- `src/cli.js` takes the output functions as an argument, so the tests run the whole tool in process and capture its output.
- Node standard library only. `package.json` has no dependencies and there is no lock file.
- Tests compare the output with the files in `golden/`. I made those files by running the original. See `golden/README.md`.

## Differences from the original

- Not ported: `tools/gen_samples.py` (the sample generator). It uses the random number generator of Python (seed 2026), which Node cannot reproduce. The sample files in `samples/` are copies of the files that the generator wrote. `demo` does not generate them again.
- Not ported: the Python unit tests. New tests in `tests/` cover each rule, the input errors, and the command line, and compare with golden files from the original.
- `demo` is a command of this tool (`node bin/cli.js demo`). The original has the script `tools/run_demo.py` for the same job.
- `--help` prints one usage line, not the full help text of Python `argparse`. Errors in the command line give exit 2 and a different message text.
- Where the original stops with a Python traceback on a rates file with a wrong type, or with no `ground_days` or `service_days` entry that a row needs, this port exits 2 with a message.
- A date is checked for `YYYY-MM-DD` and `YYYYMMDD`. Python also accepts ISO week dates; this port rejects them with `SCHEMA002`.
- Error messages for missing or unreadable files come from Node and differ in text from those of Python. The exit code is the same (2).
- Distances and zones use `Math.sin`, `Math.cos` and `Math.asin` of Node. In theory the last bit can differ from Python on a distance that is exactly on a band edge. The golden cases and a test with random rows show no difference.
- `Decimal` division in Python rounds to 28 digits before it rounds to 2 places. This port divides exactly. The results differ only for a quotient that lies within 1e-28 of a rounding tie.

## Limits

- No real rate card, zone chart, or carrier terms. The bands and fees are assumptions.
- No address data. Hubs are synthetic codes with a latitude and longitude.
- No rate shopping, address validation, API, PDF invoice reading, or charts.
- One rules file per run. Rates do not change by date or service.
- Needs Node 22 or later.

All data is synthetic.

## License

MIT. See [LICENSE](LICENSE).
