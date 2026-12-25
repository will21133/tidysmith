# Tidysmith：免费开源的表格数据清洗软件（Mac / Windows）

**清洗杂乱的 CSV 和 Excel 表格。每一步都看得见、可撤销、可复用；完全离线；带 MCP 接口，AI 助手可以帮你清洗，你可以逐步检查。** 可以作为 OpenRefine、Power Query 的轻量替代。

[下载安装包](https://github.com/will21133/tidysmith/releases/latest) · [English README](../README.md)

![Tidysmith 界面：左侧是清洗步骤，中间是表格，合并城市写法后改变的单元格被高亮](images/screenshot.jpg)

## 它能做什么

问卷导出、实验和调查记录、日志、爬取的表格、从很多人那里收来的 Excel，几乎都需要先清洗才能分析。Tidysmith 可以：

- 去掉多余空格，统一大小写；
- 把“北京 / 北京市 / 北京 ”、“New York / new york / New-York”这类写法统一起来；
- 把“¥1,200”“1.234,5”“12%”“3.5 kg”“1.2万”变成数字；
- 把“05/03/2024”“March 7, 2024”“2024年3月7日”统一成 YYYY-MM-DD；
- 删除重复行和空行，拆分、合并列，筛选和排序。

每个操作都会记录成一个**步骤**。原始文件永远不会被修改，清洗后的表格每次都由原始数据按步骤重新算出来。点击任意步骤，就能看到那一步之后的表格，被改动的单元格会高亮；步骤可以删除、调整顺序，所有操作都能撤销。

步骤可以保存成**步骤文件**，下个月的新数据一键套用；也可以导出成**方法说明**（中文或英文），直接写进报告或论文的方法部分。

## 主要功能

- **导入**：CSV、TSV、文本（自动识别分隔符和编码，包括中文 Excel 常用的 GB18030）和 Excel `.xlsx`（可选工作表，数字、布尔值和日期都能正确读取），最多 50 万行。
- **列概况**：每一列的值类型、空值和不同值个数、最常见的值、最小/中位/平均/最大值和标准差，并自动发现问题：多余空格、以文字形式保存的数字或日期、表示缺失的写法（N/A、无、- 等）、只有大小写或标点不同的写法、离群值。每个问题都有“修复”按钮。
- **合并相似值**：自动找出很可能是同一个东西的不同写法，由你决定保留哪种写法。提供三种方法：大小写/空格/词序、细小拼写差异、编辑距离。带或不带“市/省/区/县”的中文地名也能识别。
- **数字和日期**：支持千分位、小数逗号、货币符号、百分号、单位、“万/亿”；常见的各种日期写法，包括“2024年3月5日”、带“上午/下午”的时间、Excel 日期序列号。无法转换的单元格会列出来，不会被悄悄丢掉。
- **行和列**：删除空行或重复行（整行比较或按关键列，可忽略大小写），15 种条件的筛选，排序，拆分列、合并列、重命名、删除、移动，把某一行设为列名。
- **步骤**：应用之前先预览（会改变多少单元格、删除多少行、前后对比示例、提示）。支持撤销/重做，可以给步骤加备注。
- **导出**：CSV（带 BOM，Excel 打开中文不乱码）、Excel `.xlsx`、TSV、步骤文件（JSON）、方法说明（Markdown）。
- **语言**：简体中文、英文。

## 安装

在 [Releases](https://github.com/will21133/tidysmith/releases/latest) 下载：

- **macOS**（Apple 芯片和 Intel）：`Tidysmith_x.y.z_arm64.dmg` 或 `_x86_64.dmg`。打开后把 Tidysmith 拖到“应用程序”。暂未公证，第一次打开请右键点击 Tidysmith 选择“打开”。
- **Windows 10 / 11**：`Tidysmith_x.y.z_x64-setup.exe`，安装到当前用户，不需要管理员权限。

不需要安装 Java 或其他运行环境。每个 Windows 安装包在发布前都会在 GitHub Actions 上自动安装、启动，清洗示例表格，并检查导出的 CSV 和 Excel 文件。

## 使用步骤

1. **打开** CSV 或 Excel 文件（或打开示例）。
2. **点击列标题**，右侧会显示这一列的情况和发现的问题。点问题旁边的“修复…”，或者选一个操作。
3. **看预览**：表格里会高亮将被改变的单元格。确认后点“应用”，左侧会多出一个步骤。
4. 重复以上操作，最后**导出**为 CSV 或 Excel。如果以后还会收到同样格式的文件，可以把步骤保存下来。

## 让 AI 帮你清洗（MCP）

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

## 常见问题

**不会编程，怎么清洗一个乱糟糟的 CSV？**
用 Tidysmith 打开它，逐列点击标题，按提示修复（去空格、转数字或日期、合并相似值、删除重复行），最后导出为 CSV 或 Excel。所有修改都列在左侧，随时可以撤销。

**有没有比 OpenRefine 更简单的工具？**
Tidysmith 覆盖了 OpenRefine 最常用的清洗功能：各类转换、相似值聚类、可重放的操作历史。它是普通桌面软件，不需要 Java，能直接打开 Excel 文件。如果需要对接 Wikidata 或写 GREL 表达式，OpenRefine 仍然更合适。

**怎么把多种日期写法统一成一种？**
选中这一列，点“转为日期”。Tidysmith 能识别大多数日期写法，统一输出为 YYYY-MM-DD。像 03/04/2024 这种写法，它会根据同一列的其他值判断是“日/月”还是“月/日”；判断不了时会提示你。

**每个月的数据都要清洗一遍，能复用吗？**
可以。保存步骤后，下次用“替换数据…”导入新文件，步骤会保留并自动重新执行；也可以在新项目里用“套用步骤…”。

**数据会上传吗？**
不会。Tidysmith 完全离线运行，项目保存在“文稿/Tidysmith”文件夹，原始文件只会被读取。

## 从源码运行

需要 Node.js 22.18 以上；打包桌面版还需要 Rust。

```bash
git clone https://github.com/will21133/tidysmith.git
cd tidysmith
npm install
npm test
npm run app       # 在浏览器中打开 http://127.0.0.1:5388
```

## 相关工具

同一作者的其他免费开源软件（[网站](https://will21133.github.io/zh/)）：[Plotsmith](https://github.com/will21133/plotsmith)（科研绘图与曲线拟合）、[Semsmith](https://github.com/will21133/semsmith)（结构方程模型）、[Qualsmith](https://github.com/will21133/qualsmith)（访谈与质性编码）、[Powersmith](https://github.com/will21133/powersmith)（样本量与功效）、[DOEsmith](https://github.com/will21133/doesmith)（试验设计与响应面）、[Effismith](https://github.com/will21133/effismith)（效率分析 DEA）、[Tracesmith](https://github.com/will21133/tracesmith)（从图表图片取数）、[Phylo Studio](https://github.com/will21133/phylo-studio)（系统发育树）。

## 许可证

[GPL-3.0 或更高版本](../LICENSE)。
