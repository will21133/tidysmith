# Tidysmith: clean messy CSV and Excel tables

For the spreadsheet with “New York”, “new york” and “New-York” in one column. Tidysmith finds such things, shows what a repair would change, and writes down every step. Free, in the browser or on Mac, Windows and Linux.

[**Use it in the browser**](https://will21133.github.io/tidysmith/online/) · [**Download**](https://github.com/will21133/tidysmith/releases/latest) · [中文](docs/README.zh-CN.md)

![A survey table, the problems found in the City column, the spellings it suggests to merge, and the table afterwards](docs/images/demo.gif)

You can clean a table in Excel by hand. The trouble starts afterwards: nobody remembers what was changed, and next month the same mess arrives again.

Here the original file is never touched. Every repair becomes a step in a list on the left. You can look at the table before and after a step, remove it, change the order, or save the whole list and run it on next month's file. The list can also be exported as text for your methods section.

It repairs stray spaces, spellings that mean the same thing, dates in five formats, numbers such as `¥1,200`, `1.234,5` or `3.5 kg`, missing values written as `N/A` or `-`, and duplicate rows. It can also bring in columns from a second table, for example the marks for a list of students, and tells you which rows found no match.

## What it leaves to you

- Whether two spellings really are the same thing. It suggests; you decide.
- Whether an outlier is a mistake. An unusual value is not a wrong one.
- Whether `05/03/2024` is in March or in May. It guesses from the other dates in the column and warns you when it cannot tell.

Cells it cannot convert are listed, not silently emptied.

## Is it the right tool?

[OpenRefine](https://openrefine.org) is free and more powerful, especially for large amounts of text, and takes longer to learn. Power Query comes with Excel, records steps as well and connects to databases. Tidysmith has no formulas and stops at 500,000 rows. It is for people who want to clean one messy table this afternoon and be able to say what they did.

## Install

[Download](https://github.com/will21133/tidysmith/releases/latest) `arm64.dmg` for a Mac with an M-series chip, `x86_64.dmg` for a Mac with Intel, or `x64-setup.exe` for Windows 10 or 11. For Linux there is a `.deb` (Ubuntu 22.04 or newer) and an `.AppImage`.

The first start brings a warning, because I have not bought a developer certificate. Mac: **System Settings → Privacy & Security → Open Anyway**. Windows: **More info → Run anyway**. The installers are built in public by [GitHub Actions](https://github.com/will21133/tidysmith/actions) from the code here. It works offline and has no account. It goes online only when you ask it to check for a new version, and then it asks GitHub for the version number and nothing more.

## With an AI assistant

If you use Claude or another assistant that supports MCP, it can do the cleaning while you watch. It works with the same steps, so you can check and undo each one. [How to connect it](docs/ai-assistants.md). Everything works without one.

## FAQ

**How do I convert dates in different formats to one format?**
Select the column and choose **To dates**. Tidysmith reads most written forms and outputs `YYYY-MM-DD`. If a column has dates like 03/04/2024, it detects whether they are day-first or month-first from the other values and tells you when it cannot.

**Can I reuse the same cleaning steps on a new file every month?**
Yes. Save the recipe (steps menu → Save recipe), and next time use **Replace data** with the new file (the steps are kept and replayed) or **Use recipe** in a new project.

**Is my data uploaded anywhere?**
No. Tidysmith does its work offline. Projects are stored in `Documents/Tidysmith`; your original file is only read.

<details>
<summary><b>Everything it can do, in detail</b></summary>

| | |
|---|---|
| **Import** | CSV, TSV and text files (delimiter and encoding detected: UTF-8, UTF-16, GB18030 from Chinese Excel, Windows-1252) and Excel `.xlsx` (choose the sheet; numbers, booleans and dates are read correctly). Up to 500,000 rows. |
| **Column profiles** | For each column: kind of values, empty and distinct counts, most common values, min/median/mean/max/SD, and **issues** found automatically (extra spaces, numbers or dates stored as text, "missing" words like N/A, spellings that differ only in case or punctuation, far-out values), each with a one-click fix. |
| **Text** | Trim and collapse spaces, change case, find and replace (plain or regular expression), mark values such as `NA`, `-`, `?` as missing, fill empty cells (a value, or the value above or below). |
| **Merge similar values** | Find groups of values that are probably the same thing and pick the spelling to keep. Three methods as in OpenRefine's clustering: fingerprint (case, spaces, punctuation, word order), n-gram (small spelling differences) and edit distance. Chinese place names with and without 市/省/区/县 are matched too. |
| **Numbers** | "1,234.5", "1.234,5" (decimal comma, detected per column), "$3.20", "¥1,200", "(45)", "−7", "12 %" (as 12 or 0.12), "3.5 kg" (units ignored), "1.1k", "1.2万". Cells that are not numbers are listed, not silently dropped. |
| **Dates** | ISO, "05/03/2024" (day-first or month-first, detected or chosen), "5 Mar 2024", "March 5, 2024", "20240305", "2024年3月5日", times with AM/PM or 上午/下午, and Excel serial numbers → `YYYY-MM-DD`. |
| **Rows and columns** | Remove empty or duplicate rows (whole row or by key columns, optionally ignoring case), filter rows (15 conditions), sort, split a column, merge columns, rename, delete, move, use a row as the header. |
| **Two tables** | Look up columns in a second file by one or more keys (keep all rows, only those found in both, or all of both), or add a second file underneath with columns matched by name. Rows without a match and keys that occur twice are reported. The second table is stored in the step, so the recipe stays complete. |
| **Steps** | Live preview of every step before you apply it (cells changed, rows removed, before → after examples, warnings). Click a step to see the table after it. Undo and redo. Notes on steps. |
| **Export** | CSV (UTF-8 with BOM so Excel shows accents and Chinese correctly), Excel `.xlsx`, TSV, the recipe (JSON) and a methods description (Markdown, English or Chinese). |
| **Projects** | Autosave; one `.tidysmith` file per project (plain JSON) holding the original data and the steps. |
| **Languages** | English and Simplified Chinese. |
| **AI** | Built-in MCP server with 15 tools. |

</details>

## Running from source

Node.js 22.18 or newer.

```bash
git clone https://github.com/will21133/tidysmith.git
cd tidysmith && npm install
npm run app     # opens in your browser
npm test
```

## How it was made

I am a student and wrote this with a lot of help from AI coding tools; the commit history shows it.

## Related tools

From the same author, all free and open source ([website](https://will21133.github.io)): [Plotsmith](https://github.com/will21133/plotsmith) (scientific figures and curve fitting) · [Semsmith](https://github.com/will21133/semsmith) (structural equation models) · [Qualsmith](https://github.com/will21133/qualsmith) (interviews and qualitative coding) · [Powersmith](https://github.com/will21133/powersmith) (sample size and power) · [DOEsmith](https://github.com/will21133/doesmith) (design of experiments, response surfaces) · [Effismith](https://github.com/will21133/effismith) (efficiency analysis, DEA) · [Tracesmith](https://github.com/will21133/tracesmith) (numbers from chart images) · [Phylo Studio](https://github.com/will21133/phylo-studio) (phylogenetic trees).

## License

[GNU General Public License v3.0 or later](LICENSE). Third-party components are listed in the desktop app under `resources/licenses`. To cite Tidysmith, use the [citation file](CITATION.cff).
