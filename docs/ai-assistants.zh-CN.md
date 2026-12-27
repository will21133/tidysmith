# 让 AI 助手使用 Tidysmith

在 Tidysmith 中点击 **连接 AI**，会显示适合你电脑的配置。**Claude Desktop**：在“设置 → 开发者 → 编辑配置”中加入：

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

**Claude Code**：

```bash
claude mcp add tidysmith -- /Applications/Tidysmith.app/Contents/Resources/resources/node /Applications/Tidysmith.app/Contents/Resources/resources/server/mcp.mjs
```

然后可以这样说：

> 用 Tidysmith 打开桌面上的 survey.xlsx，找出问题，统一城市名称和日期格式，删除重复行，保存为 survey-clean.xlsx。

AI 不会直接修改原始数据，也不需要写代码。它的每一个操作都是一个有名字、经过检查的步骤，会实时出现在你打开的窗口里，你可以逐条检查、撤销或修改。
