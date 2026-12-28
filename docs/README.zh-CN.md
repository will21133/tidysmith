# Tidysmith：CSV 和 Excel 数据清洗

同一列里既有“北京”又有“北京市”，日期五花八门，数字里夹着“万”，就该用它了。Tidysmith 找出这些问题，先让你看修了会变成什么样，再把每一步都记下来。免费，Mac 和 Windows 都能用。

[**下载**](https://github.com/will21133/tidysmith/releases/latest) · [English](../README.md)

![一张问卷表，城市一列发现的问题，建议合并的写法，以及合并后的表格](images/demo-zh.gif)

在 Excel 里手动改也行，麻烦在后面：没人记得改过什么，下个月同样乱的表又来了。

在这里，原始文件从头到尾不会动。每次修复都是左边列表里的一个步骤，可以查看这一步前后的表格，可以删除、调整顺序，也可以整套保存下来，下个月直接套用。步骤还能导出成文字，写进方法部分。

它能处理多余的空格、同一个东西的不同写法、各种格式的日期、“¥1,200”“1.2万”“3.5 kg”这样的数字、写成“无”或“-”的缺失值，以及重复的行。

## 要你来决定的

- 两种写法是不是同一个东西。它只提建议，由你确认。
- 离群值是不是错误。少见不等于错。
- “05/03/2024”是三月还是五月。它会参考同一列的其他日期来推测，判断不了时提醒你。

转换不了的单元格会列出来，不会悄悄清空。

## 适合你吗

[OpenRefine](https://openrefine.org) 免费，功能更强，适合大量文本，学起来也更久。Power Query 是 Excel 自带的，同样记录步骤，还能合并表格。Tidysmith 不能合并表格，也没有公式，最多处理 50 万行。它适合今天下午就想把一张乱表整理好，并且说得清自己做了什么的人。

## 安装

在[下载页](https://github.com/will21133/tidysmith/releases/latest)选文件：M 系列芯片的 Mac 用 `arm64.dmg`，Intel 的 Mac 用 `x86_64.dmg`，Windows 10 / 11 用 `x64-setup.exe`。Linux 有 `.deb`（Ubuntu 22.04 或更新）和 `.AppImage`。

第一次打开时系统会警告，因为我没有买开发者证书。Mac 请到“系统设置 → 隐私与安全性”点“仍要打开”；Windows 点“更多信息 → 仍要运行”。安装包由 [GitHub Actions](https://github.com/will21133/tidysmith/actions) 用这里的代码公开构建。不用联网，不用注册。

## 配合 AI 助手

如果你在用 Claude 这类支持 MCP 的助手，可以让它来清洗，你在旁边看。它用的是同样的步骤，每一步都能检查和撤销。[怎么连接](ai-assistants.zh-CN.md)。不用 AI 也不影响任何功能。

## 常见问题

**怎么把多种日期写法统一成一种？**
选中这一列，点“转为日期”。Tidysmith 能识别大多数日期写法，统一输出为 YYYY-MM-DD。像 03/04/2024 这种写法，它会根据同一列的其他值判断是“日/月”还是“月/日”；判断不了时会提示你。

**每个月的数据都要清洗一遍，能复用吗？**
可以。保存步骤后，下次用“替换数据…”导入新文件，步骤会保留并自动重新执行；也可以在新项目里用“套用步骤…”。

**数据会上传吗？**
不会。Tidysmith 完全离线运行，项目保存在“文稿/Tidysmith”文件夹，原始文件只会被读取。

<details>
<summary><b>完整功能清单</b></summary>

- **导入**：CSV、TSV、文本（自动识别分隔符和编码，包括中文 Excel 常用的 GB18030）和 Excel `.xlsx`（可选工作表，数字、布尔值和日期都能正确读取），最多 50 万行。
- **列概况**：每一列的值类型、空值和不同值个数、最常见的值、最小/中位/平均/最大值和标准差，并自动发现问题：多余空格、以文字形式保存的数字或日期、表示缺失的写法（N/A、无、- 等）、只有大小写或标点不同的写法、离群值。每个问题都有“修复”按钮。
- **合并相似值**：自动找出很可能是同一个东西的不同写法，由你决定保留哪种写法。提供三种方法：大小写/空格/词序、细小拼写差异、编辑距离。带或不带“市/省/区/县”的中文地名也能识别。
- **数字和日期**：支持千分位、小数逗号、货币符号、百分号、单位、“万/亿”；常见的各种日期写法，包括“2024年3月5日”、带“上午/下午”的时间、Excel 日期序列号。无法转换的单元格会列出来，不会被悄悄丢掉。
- **行和列**：删除空行或重复行（整行比较或按关键列，可忽略大小写），15 种条件的筛选，排序，拆分列、合并列、重命名、删除、移动，把某一行设为列名。
- **步骤**：应用之前先预览（会改变多少单元格、删除多少行、前后对比示例、提示）。支持撤销/重做，可以给步骤加备注。
- **导出**：CSV（带 BOM，Excel 打开中文不乱码）、Excel `.xlsx`、TSV、步骤文件（JSON）、方法说明（Markdown）。
- **语言**：简体中文、英文。

</details>

## 从源码运行

需要 Node.js 22.18 或更新版本。

```bash
git clone https://github.com/will21133/tidysmith.git
cd tidysmith && npm install
npm run app     # 在浏览器里打开
npm test
```

## 怎么做出来的

我是学生，开发时大量借助了 AI 编程工具，提交记录里都看得到。

## 相关工具

同一作者的其他免费开源软件（[网站](https://will21133.github.io/zh/)）：[Plotsmith](https://github.com/will21133/plotsmith)（科研绘图与曲线拟合）、[Semsmith](https://github.com/will21133/semsmith)（结构方程模型）、[Qualsmith](https://github.com/will21133/qualsmith)（访谈与质性编码）、[Powersmith](https://github.com/will21133/powersmith)（样本量与功效）、[DOEsmith](https://github.com/will21133/doesmith)（试验设计与响应面）、[Effismith](https://github.com/will21133/effismith)（效率分析 DEA）、[Tracesmith](https://github.com/will21133/tracesmith)（从图表图片取数）、[Phylo Studio](https://github.com/will21133/phylo-studio)（系统发育树）。

## 许可证

[GPL-3.0](../LICENSE)。引用请用[这个文件](../CITATION.cff)。
