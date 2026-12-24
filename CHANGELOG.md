# Changelog

## [0.4.0](https://github.com/ikelaiah/row-muster/releases/tag/v0.4.0) · First public release

Row Muster checks migration exports in the browser. Open the [live app](https://ikelaiah.github.io/row-muster/) and choose **Run school demo** to investigate a migration where equal row counts hide missing students.

### Included

- Reconcile CSV exports using exact or composite keys, inspect record evidence and export HTML, JSON and CSV findings.
- Catalogue source and destination tables, document scope decisions and save reusable projects.
- Map columns, preview transformations and validate identifier crosswalks before pairing records.
- Profile mapped or all columns for distinct values, frequencies, lengths, dates, precision and signs of data loss.
- Run ten declarative business checks with conditions, blocking failures, warnings and explicit coverage. Export every failed check separately from reconciliation exceptions.

### Using this release

Extract **row-muster-0.4.0-static.zip** and serve its contents on localhost or HTTPS. See the [user guide](https://github.com/ikelaiah/row-muster/blob/v0.4.0/docs/user-guide.md). The SHA-256 checksum is supplied alongside the ZIP.

Earlier development projects can be reopened. Rebind exports and any related files, then review the configuration and rerun the comparison. Save a separate copy before adding new rule settings if you still use an earlier build.

### Known limits

- CSV only for row data. The inventory also accepts JSON catalogues.
- Each comparison handles one table pair in memory. Split and consolidation plans require separate verification.
- Rules read original export values, including original identifiers. Profiling indicators require review.
- Closing the tab ends the session. Download any projects and evidence you want to retain.
