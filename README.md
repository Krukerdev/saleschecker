# saleschecker
A thing to put .csv files to check sales and what can be done to increase profits. 

https://krukerdev.github.io/saleschecker/

## Open the dashboard

Open `index.html` directly in a modern browser, or visit the repository's GitHub Pages site. There is no installation, build step, account, or server component. Choose one or more CSV files, or select **Try with example data** to explore an entirely fictional dataset. The dashboard starts empty on every new page load.

Files are read and analyzed in the browser. They are never uploaded, saved to browser storage, or sent to a service. There are no analytics, API keys, or AI calls. Closing the tab forgets the imported data and settings. GitHub Pages may receive ordinary requests for the site's static files; it does not receive the selected CSV files. The included Papa Parse and Chart.js files allow the dashboard to work offline.

All CSV files are ignored by Git except the small, fictional `sample/example.csv`. Never replace that exception with real data, and check `git status` before committing. Table exports are also CSV files and are ignored. Spreadsheet software may automatically convert UPCs to numbers; import the UPC column as text to preserve leading zeros.

## Expected CSV layout

The standard export has 40 header columns; the last 26 headers are blank. Columns are interpreted by position, not by the incorrect headings from position 12 onward. Positions below start at zero.

| Position | File heading | Meaning |
| --- | --- | --- |
| 0 | Department | Department |
| 1 | UPC | UPC, kept as text |
| 2 | Description | Product description |
| 3 | qtySold | Units or pounds sold |
| 4 | Retail | Current retail price |
| 5 | Cost | Cost per case |
| 6 | Pack | Units per case |
| 7 | Extended Retail | Actual revenue |
| 8 | Extended Cost | Total cost |
| 9 | Profit | Reported profit |
| 10 | Margin | Reported margin percentage |
| 11 | Reorder | Unused |
| 12 | Vendor Name | Assumed last-sold date, `YYYY/MM/DD` |
| 13 | Varies | Vendor |

The last-sold date may be blank or have the blank slash placeholder. A margin in the source is a percentage: a value of `45` or `45%` means 45 percent. Blank numeric cells are reported as data problems and are not included in totals; a wholly blank numeric column is shown as unavailable rather than zero. Text is decoded as strict UTF-8 first and then Windows-1252 if needed. If the header, numeric columns, or date column do not match the expected layout, the dashboard asks you to map the columns explicitly. It does not guess the mapping.

## Reading the report

- Revenue, total cost, and profit use the amounts in the file, not current prices. Overall and group margin is total reported profit divided by total revenue. In single view, product-level reported margin is taken from the file. Average selling price is reported revenue divided by units, when units are not zero.
- Unit cost is case cost divided by pack size. Current margin uses the current retail price and calculated unit cost only when both are positive. Suggested prices round up to the next price whose final cents digit is 9; **verify cost and pack size first**.
- Open **Rule settings** at the top to change the thresholds for suspicious values, heroes, delist review, hidden gems, low-margin sellers, and suggested-price target margin. Changes apply throughout the report and last only for the current tab. **Reset defaults** restores the original thresholds.
- Date-based rules use the newest valid last-sold date in the entire file as their reference point. A last-sold date is not proof of the file's reporting period.
- Action cards are ranked by the absolute reported revenue represented by each group, not by predicted savings. A product can appear in more than one group.
- Filters affect the summary, action cards, charts, tables, and what-if product selection. Date filters use last-sold dates; product margin filters use reported margin. Tables can be sorted, paged, and exported with all matching rows. Formula-like text in exports is escaped to reduce spreadsheet formula injection risk.
- The what-if tool compares two **modeled** profits using the current price, unit cost, and the unit change you enter. It is not the historical profit in the CSV and makes no demand prediction.
- Single view retains every source row, including duplicates. Compare view combines duplicate rows by UPC, or by an unambiguous name when a UPC is blank. It uses the row with the newest last-sold date for price, case cost, pack, department, and vendor; ties use the later source row. Comparison product and group margins are reported profit divided by reported revenue. When a comparison filter matches either side of a product, both periods are kept for that product. New and missing products are identified after matching.
- Comparisons are only fair when both files cover the same length of time. This export cannot establish that period and cannot show seasonality, day-of-week patterns, waste, stock on hand, or products bought together.

## Publish with GitHub Pages

Place the files at the root of the `main` branch. In the repository on GitHub, open **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**, select **main** and **/(root)**, then select **Save**. GitHub displays the site URL on the Pages settings page after deployment. All site assets use relative paths, so a project site under a repository sub-path works as well.

## Tests

With Node.js 18 or later installed, run:

```sh
node --test tests/*.test.js
```

The tests use only invented data and the locally bundled parser. They cover parsing, encoding, layout validation, rule boundaries, duplicate handling, comparisons, and the what-if calculation.

Third-party licenses are in `THIRD_PARTY_NOTICES.txt`.
