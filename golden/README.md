# Golden cases

Each folder holds one command and the output of the original `shipping-zone-analyzer` (Python) for it.
I ran the original on the synthetic files and saved the results here. I did not write any expected value by hand.

Files in a case folder:

- `cmd.json`: the arguments and the exit code. `@samples` is the `samples/` folder, `@case` is the case folder, `@out` is a temporary output folder.
- `expected_stdout.txt`: the text on standard output (LF line ends).
- `expected_stderr.txt`: the error text, for the error cases.
- `expected/`: the files that the command writes (`--findings`, `--csv-dir`).
- `shipments.csv` (and `rates.json` or `centroids.csv` where a case needs its own): the inputs.

| Group | Cases |
|---|---|
| Sample (600 rows, planted defects) | `sample_audit`, `sample_report`, `sample_zone`, `zone_far`, `zone_same` |
| Clean | `clean_audit`, `clean_report` |
| Planted defects (every rule) | `defects_audit`, `defects_report` |
| Edge | `edge_empty_*`, `edge_boundary_*`, `edge_ties_report`, `edge_format_audit` (BOM, CRLF, blank line, quoted tracking numbers) |
| Errors (exit 2) | `err_*` |

All data is synthetic.
