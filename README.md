<p align="center">
  <img src="src-tauri/icons/128x128.png" width="96" height="96" alt="Tidysmith icon">
</p>

<h1 align="center">Tidysmith</h1>

<p align="center">
  <b>Free, open-source data cleaning for Mac and Windows: fix messy CSV and Excel tables with steps you can see, undo and reuse, offline, with an MCP server so AI assistants can clean data you can check.</b><br>
  A lightweight desktop alternative to OpenRefine and Power Query for students, researchers and anyone who gets spreadsheets from other people.
</p>

<p align="center">
  <a href="https://github.com/will21133/tidysmith/releases/latest">Download</a> ·
  <a href="#features">Features</a> ·
  <a href="#use-with-ai-assistants-mcp">AI / MCP</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="docs/README.zh-CN.md">中文说明</a>
</p>

<p align="center">
  <a href="https://github.com/will21133/tidysmith/actions/workflows/build.yml"><img src="https://github.com/will21133/tidysmith/actions/workflows/build.yml/badge.svg" alt="Build"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue" alt="GPL-3.0"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey" alt="macOS | Windows">
  <img src="https://img.shields.io/badge/MCP-server-6f42c1" alt="MCP server">
</p>

![Tidysmith showing a survey table, the list of cleaning steps, and the cells changed by merging city spellings](docs/images/screenshot.jpg)

## What is Tidysmith?

Tidysmith is a desktop app for **cleaning tabular data**: survey exports, lab and field records, logs, scraped tables, spreadsheets collected from many people. Open a CSV or Excel file and fix it with a few clicks: trim stray spaces, unify spellings ("New York", "new york ", "New-York"), turn "$1,200", "1.234,5" or "12 %" into numbers, turn "05/03/2024", "March 7, 2024" or "2024年3月7日" into proper dates, remove duplicates and empty rows, split and merge columns, filter and sort.

Every change is a **recorded step**. The original file is never modified: the cleaned table is always recomputed from it by replaying the steps. You can click any step to see the table at that point (with the changed cells highlighted), remove or reorder steps, and undo anything. Save the steps as a **recipe** and apply them to next month's file in one go, or export them as plain-language **methods text** for a report or paper.

Tidysmith also includes a **Model Context Protocol (MCP) server**. Claude and other AI assistants can profile your table, preview a step, apply it and export the result. Every step the assistant takes appears in the open window, where you can check, undo or change it.

## Features

| | |
|---|---|
| **Import** | CSV, TSV and text files (delimiter and encoding detected: UTF-8, UTF-16, GB18030 from Chinese Excel, Windows-1252) and Excel `.xlsx` (choose the sheet; numbers, booleans and dates are read correctly). Up to 500,000 rows. |
| **Column profiles** | For each column: kind of values, empty and distinct counts, most common values, min/median/mean/max/SD, and **issues** found automatically (extra spaces, numbers or dates stored as text, "missing" words like N/A, spellings that differ only in case or punctuation, far-out values), each with a one-click fix. |
| **Text** | Trim and collapse spaces, change case, find and replace (plain or regular expression), mark values such as `NA`, `-`, `?` as missing, fill empty cells (a value, or the value above or below). |
| **Merge similar values** | Find groups of values that are probably the same thing and pick the spelling to keep. Three methods as in OpenRefine's clustering: fingerprint (case, spaces, punctuation, word order), n-gram (small spelling differences) and edit distance. Chinese place names with and without 市/省/区/县 are matched too. |
| **Numbers** | "1,234.5", "1.234,5" (decimal comma, detected per column), "$3.20", "¥1,200", "(45)", "−7", "12 %" (as 12 or 0.12), "3.5 kg" (units ignored), "1.1k", "1.2万". Cells that are not numbers are listed, not silently dropped. |
| **Dates** | ISO, "05/03/2024" (day-first or month-first, detected or chosen), "5 Mar 2024", "March 5, 2024", "20240305", "2024年3月5日", times with AM/PM or 上午/下午, and Excel serial numbers → `YYYY-MM-DD`. |
| **Rows and columns** | Remove empty or duplicate rows (whole row or by key columns, optionally ignoring case), filter rows (15 conditions), sort, split a column, merge columns, rename, delete, move, use a row as the header. |
| **Steps** | Live preview of every step before you apply it (cells changed, rows removed, before → after examples, warnings). Click a step to see the table after it. Undo and redo. Notes on steps. |
| **Export** | CSV (UTF-8 with BOM so Excel shows accents and Chinese correctly), Excel `.xlsx`, TSV, the recipe (JSON) and a methods description (Markdown, English or Chinese). |
| **Projects** | Autosave; one `.tidysmith` file per project (plain JSON) holding the original data and the steps. |
| **Languages** | English and Simplified Chinese. |
| **AI** | Built-in MCP server with 15 tools. See below. |

## Download

Get the installer from the [latest release](https://github.com/will21133/tidysmith/releases/latest):

- **macOS** (Apple silicon and Intel): `Tidysmith_x.y.z_arm64.dmg` or `_x86_64.dmg`. Open the disk image and drag Tidysmith to Applications. The app is not notarised yet, so the first time, right-click Tidysmith and choose **Open**.
- **Windows 10 and 11**: `Tidysmith_x.y.z_x64-setup.exe`. Installs for the current user, no administrator rights needed.

No Java or other runtime to install. Every Windows build is installed and started automatically on GitHub Actions, which cleans the example table and checks the exported CSV and Excel files before the installer is published.

## How to clean a table

1. **Open** a CSV or Excel file (or the example).
2. **Click a column** heading. The panel shows what is in it and what looks wrong; click **Fix…** next to an issue, or pick an action.
3. **Check the preview** (changed cells are highlighted in the table) and click **Apply**. The step is added to the list on the left.
4. Repeat, then **Export** to CSV or Excel. Save the recipe if you will get the same kind of file again.

## Use with AI assistants (MCP)

In Tidysmith, click **Connect AI**. It shows the exact configuration for your computer. For **Claude Desktop**, add it under *Settings → Developer → Edit Config*:

```json
{
  "mcpServers": {
    "tidysmith": {
      "command": "/Applications/Tidysmith.app/Contents/Resources/resources/node",
      "args": ["/Applications/Tidysmith.app/Contents/Resources/resources/server/mcp.mjs"]
    }
  }
}
```

For **Claude Code**:

```bash
claude mcp add tidysmith -- /Applications/Tidysmith.app/Contents/Resources/resources/node /Applications/Tidysmith.app/Contents/Resources/resources/server/mcp.mjs
```

Then ask, for example:

> Open ~/Desktop/survey.xlsx in Tidysmith, find the problems, clean the city names and dates, remove duplicates and save it as survey-clean.xlsx.

| Tool | What it does |
|---|---|
| `list_projects`, `create_project`, `get_project`, `delete_project` | Projects, from a file path, inline columns or the example |
| `import_data`, `list_sheets` | Load a CSV/TSV/Excel file (replacing the data but keeping the steps) |
| `profile` | Column types, statistics and issues, each with a suggested step |
| `get_rows` | Rows as text, optionally filtered or as they were after an earlier step |
| `preview_step`, `add_step`, `remove_step` | See what a step would change, apply it, or take it back |
| `find_clusters` | Groups of similar spellings with ready-made mappings |
| `export`, `apply_recipe`, `methods_text` | Save CSV/Excel/recipe/methods; reuse a recipe on another file |

The assistant never edits the original data, and it does not have to write code: each change is a named, checked step. The MCP server and the app share the same project folder (`Documents/Tidysmith`), so you see the assistant's steps as they happen.

## How Tidysmith compares

| | Tidysmith | OpenRefine | Excel Power Query | Trifacta / Alteryx Designer Cloud | pandas / R |
|---|---|---|---|---|---|
| Price | Free | Free | Included with Microsoft 365 | Paid | Free |
| Licence | GPL-3.0 | BSD | Proprietary | Proprietary | Open source |
| Install | Desktop installer, no runtime | Needs Java (or the bundled package); runs in a browser tab | Part of Excel; fewer features on Mac | Cloud service | Programming environment |
| Recorded, replayable steps | Yes | Yes (operation history, JSON) | Yes (M query) | Yes | As code |
| Similar-value clustering | Yes | Yes | Fuzzy merge (Windows) | Yes | With extra packages |
| Methods text for a report | Yes | No | No | No | No |
| AI assistants can operate it (MCP) | Yes | No | No | No | No |

OpenRefine does much more (reconciliation with Wikidata and other services, GREL expressions, faceting, large community). Tidysmith focuses on the cleaning most people do every week, in an app that installs like any other.

## FAQ

**How do I clean a messy CSV file without coding?**
Open it in Tidysmith, click each column heading and use the fixes it suggests (trim spaces, convert to numbers or dates, merge similar values, remove duplicates), then export to CSV or Excel. Every change is listed and can be undone.

**Is there a simpler alternative to OpenRefine?**
Tidysmith covers OpenRefine's most-used cleaning features (transformations, clustering similar values, a replayable history) in a desktop app that needs no Java and opens Excel files directly. For reconciliation or GREL scripting, OpenRefine is still the better tool.

**How do I fix inconsistent spellings like "New York", "new york" and "NY"?**
Select the column and choose **Merge similar values**. Case, spacing, punctuation and word-order differences are grouped automatically; for abbreviations such as "NY", use **Find and replace** or edit the group's target value.

**How do I convert dates in different formats to one format?**
Select the column and choose **To dates**. Tidysmith reads most written forms and outputs `YYYY-MM-DD`. If a column has dates like 03/04/2024, it detects whether they are day-first or month-first from the other values and tells you when it cannot.

**Can I reuse the same cleaning steps on a new file every month?**
Yes. Save the recipe (steps menu → Save recipe), and next time use **Replace data** with the new file (the steps are kept and replayed) or **Use recipe** in a new project.

**Is my data uploaded anywhere?**
No. Tidysmith works completely offline. Projects are stored in `Documents/Tidysmith`; your original file is only read.

**Can an AI clean my data for me?**
Yes. Connect Claude Desktop, Claude Code or another MCP client as shown above. The assistant works through the same steps you would use, so you can review and undo each one.

## Build from source

Requirements: Node.js 22.18 or newer; for the desktop app also Rust (stable).

```bash
git clone https://github.com/will21133/tidysmith.git
cd tidysmith
npm install
npm test          # cleaning steps, parsing, Excel files, HTTP service and a full MCP session
npm run app       # opens Tidysmith in your browser at http://127.0.0.1:5388
npm run desktop   # macOS app and disk image
npm run desktop:win   # Windows installer (run on Windows)
```

Project layout: `core/` table model, steps, parsing, profiles and clustering (pure TypeScript); `app/` local service, file import and Excel reading/writing; `mcp/` MCP server; `web/` React interface; `src-tauri/` desktop shell.

## Related tools

From the same author, all free and open source ([website](https://will21133.github.io)): [Plotsmith](https://github.com/will21133/plotsmith) (scientific figures and curve fitting) · [Semsmith](https://github.com/will21133/semsmith) (structural equation models) · [Qualsmith](https://github.com/will21133/qualsmith) (interviews and qualitative coding) · [Powersmith](https://github.com/will21133/powersmith) (sample size and power) · [DOEsmith](https://github.com/will21133/doesmith) (design of experiments, response surfaces) · [Effismith](https://github.com/will21133/effismith) (efficiency analysis, DEA) · [Tracesmith](https://github.com/will21133/tracesmith) (numbers from chart images) · [Phylo Studio](https://github.com/will21133/phylo-studio) (phylogenetic trees).

## Contributing

Bug reports and feature requests are welcome in [Issues](https://github.com/will21133/tidysmith/issues). A small example file (with made-up values) that shows the problem helps most. Pull requests should keep `npm test` and `npm run typecheck` passing.

## Citing Tidysmith

If Tidysmith helped your work, you can cite it using the metadata in [CITATION.cff](CITATION.cff) (GitHub shows a "Cite this repository" button).

## License

[GNU General Public License v3.0 or later](LICENSE). Third-party components are listed in the desktop app under `resources/licenses`.
