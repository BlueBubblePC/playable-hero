# Playable Hero 中文使用说明

**[下载 Skill 安装包](https://github.com/BlueBubblePC/playable-hero/releases/download/v0.4.0/playable-hero-0.4.0-skill.zip)** · [下载两个演示并查看版本说明](https://github.com/BlueBubblePC/playable-hero/releases/tag/v0.4.0) · [English](README.md)

[![许可证 MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE) · [许可说明](#许可说明)

从本地 React 项目中取出一个能独立试用的功能，保留原组件和业务计算逻辑，再用相同输入对照原应用和演示页。适合官网试用、文档示例、产品评审和缺陷复现。

例如，客户想试试你的 CSV 导入工具。你可以让他带自己的多行数据来验证，试出重复列名会怎样报错，再切换成反向转换，整个过程无需注册。

## 先试一次

准备 Node.js 22.12 以上版本。在源码目录运行

```sh
npm ci
npm exec -- playwright install chromium
npm run try
```

已有 Chromium 时可设置 `CHROMIUM_PATH` 为可执行文件路径，跳过浏览器安装。命令会在本地启动一个示例项目，从中提取主题编辑器，执行两边的 20 步操作，再打印试用网址。按 Ctrl+C 停止。

把 **Brand color** 改为 `#7c3aed`，对比度应变成 **5.70:1**。点击 **Export** 可以拿到 CSS。还可以在保存期间按 **Restart demo**，检查初始值能否恢复。演示内的保存只写入内存。`artifacts/theme-editor.html` 是单文件版本，`artifacts/workspace.json` 保留对比结果和验证方式。

## 安装到自己的项目环境

将安装包解压到编程助手的技能目录，保留其中的许可证。使用 Codex 时，确认 `~/.agents/skills/playable-hero/SKILL.md` 存在。已有同名版本时先保留自己的改动。也可以直接复制源码中的 [完整 Skill 目录](skills/playable-hero/)。

在有源码的目标项目里，给编程助手一条包含验收条件的需求。

> 用 playable-hero 把我们的 CSV 导入工具提取成给客户试用的页面。保留现有解析器，用公开示例数据。检查前导零、带逗号的字段、重复表头错误和修复后的结果。能导成单个 HTML 就给我文件，否则给静态目录。告诉我哪些部分换成了演示数据。

助手负责查找入口和调用点，阅读现有测试，按需要补适配文件，运行构建和浏览器验证。也可以手动使用 [CLI](skills/playable-hero/references/commands.md)。

| 命令 | 用途 |
| --- | --- |
| `doctor` | 检查目标项目的依赖与浏览器 |
| `discover` | 用按钮文字、组件名或文件名反查原组件、参数和调用位置 |
| `inspect` | 找出样式、接口、路由、上下文、存储和服务端依赖 |
| `bind` | 从 JSX 调用点推断真实回调和 Hook，先预览，明确加 `--write` 才生成 |
| `run` | 创建独立目录，检查类型、构建，按需与原项目对照 |
| `status` | 检查已记录的源码、配置、静态产物与验证报告是否变化 |
| `serve` | 本机预览仍然有效的构建 |
| `export` | 将符合条件且已验证的构建合成单个 HTML，重新执行原场景 |

在示例工程中，可以用 [这份配置](evals/workspace/playable.json) 和 [这份验证流程](evals/workspace/scenario.json) 了解如何复用。每次运行创建新目录，避免覆盖上一次的证据。

## 结果怎么看

- `verified` 表示指定场景通过。`built-unverified` 表示只完成了构建。`failed` 时先看 `run.json` 的失败阶段和 `comparison.json` 的首个差异。`stale` 表示已记录的文件发生变化，需要重跑。
- 单文件导出要求一个 JavaScript 入口、可选 CSS，且没有其他静态文件。带额外图片、字体或分包的构建可直接使用 `dist/`。用独立页面或 iframe 承载，避免影响宿主网络请求。存储隔离需要不同来源。
- [真实项目和验证记录](docs/verification.md) 包括 SwiftCalc、DevCrate，以及为测试路由、上下文和保存而编写的主题编辑器。项目里附带的图片压缩、搜索和排版示例可通过 `npm run dev` 单独运行。

## 使用边界

当前自动化面向 React 客户端组件和 Vite。静态分析依赖目标工程中的 TypeScript。浏览器对比需要 Playwright 1.48 以上版本和 Chromium。若目标功能依赖登录、复杂全局状态或远程计算，需要结合项目写适配，明确标出被替换的服务。随意写死返回值会让对比失去意义。

原应用会真实执行验证步骤，包括保存操作。请使用本地测试数据，并只运行信任的项目和脚本。分享前检查隐私、授权和第三方许可。浏览器检查覆盖指定流程，无法证明所有路径、所有环境都可用。

## 许可说明

从 **v0.4.0** 起，Playable Hero 的自有代码、Skill、模板和文档采用 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE)。这里的 NC 指 No Claude。项目公开提供源码。由于第 2 条排除了特定主体，这份许可不符合 [OSI 开源定义第 5 条](https://opensource.org/osd#persons-or-groups)。

- 独立开发者和企业可以按许可使用、修改、再分发和商用。第 2(c) 条允许独立用户为了与 Anthropic 无关的自身目的选择工具。
- 第 2 条不向 Anthropic、其关联方及条款界定的其他排除对象授予权利，涉及抓取、文本与数据挖掘、模型训练和评测等用途。不得明知对方属于排除对象仍向其提供作品或衍生物。
- 复制全部或实质性部分时，须保留版权声明、授权声明和第 2 条。再分发、再许可及衍生作品仍须遵守第 2 条。新生成的演示页面内嵌了 Playable Hero 运行代码的许可，请另行保留业务组件和依赖所需的声明。

[v0.3.0 的 MIT 许可](https://github.com/BlueBubblePC/playable-hero/blob/v0.3.0/LICENSE)保持不变。[SwiftCalc](evals/upstream/swift-calc/LICENSE)、[DevCrate 转换器](evals/second/README.md)等第三方代码继续遵循原许可。以上为中文摘要，具体条款以[英文许可全文](LICENSE)为准。正文采用[上游模板](https://github.com/the-shop/mitnc/blob/c60939f0d38bcd3368c16680de33d2cf96adb87a/LICENSE)，仅替换了版权声明。
