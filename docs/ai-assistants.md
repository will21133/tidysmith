# Using Tidysmith with an AI assistant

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
