[English](../README.md) | 简体中文

# Note Modules

**由 Agent 编写、原生融入笔记的 Obsidian 小应用。** 用自然语言描述一个小工作流，让 Agent 生成声明式模块文件，即可直接在笔记中使用——不必为每个工具单独装插件，无需代码审查，也没有导入步骤。

Note Modules 是一个 Obsidian 插件，负责校验、渲染并运行保存在 vault 中 `.note-modules/` 目录下的模块。模块可以读写当前笔记的 frontmatter 属性、展示带样式的 HTML/CSS 界面、运行计时器，并在用户授权后调用显式声明的 HTTPS API。

## 功能特性

- **对 Agent 友好的创作方式** — 模块是以普通 JSON 文件形式存在，由 Agent 按照内置的 [Note Modules skill](../skills/note-modules/SKILL.md) 生成。
- **自动加载** — 把 `.note-modules/<id>.json` 文件放进 vault，插件会自动校验并加载，无需导入弹窗。该点开头目录不会显示在 Obsidian 文件列表中，插件会定时检查它的变化。
- **内置示例模块** — 首次加载时插件会写入 `.note-modules/sample-location-weather.json`：一个可编辑的天气卡片，读写笔记属性，并调用无需 API 密钥的 Open-Meteo。可像普通模块一样删除，删除后不会再次创建。
- **自由发挥的 HTML + CSS 视图** — 可以自由编写允许范围内的 HTML 结构和带作用域的 CSS，而不必从固定控件类型中挑选。
- **笔记属性绑定** — 通过输入框、清单、下拉选择、进度条和按钮读写顶层 YAML 属性；写入后同一实例内所有绑定元素同步刷新。
- **固定行为协议** — 使用 `data-*` 属性实现属性绑定、递增/重置/切换、条件显示、计时器和网络结果展示；不执行任意 JavaScript。
- **声明式网络请求** — 显式声明 HTTPS 来源、固定 endpoint、请求方法、参数、响应字段、可选的请求头密钥、授权同意、超时、大小限制和刷新限流。
- **属性驱动的自动刷新** — 在请求参数中引用笔记属性；这些属性变化时，受影响的已授权请求会自动刷新。
- **网络请求设置编辑器** — 在 **Settings → Note Modules** 中调整已有请求声明（endpoint、method、参数、响应字段、鉴权请求头、刷新行为）。
- **侧栏模块库** — 启用或停用模块、编辑名称与描述、复制、删除，在侧栏中拖拽卡片调整顺序，并把启用的模块卡片拖入笔记编辑器中。
- **实例拖拽移动** — 拖动笔记中已渲染实例标题栏的把手，可放到同一笔记内另一个实例的上方或下方，也可放到正文任意位置（源码/实时预览，并有插入位置指示线），从而移动对应的 `note-module` 代码块。
- **安全内建** — HTML 经过白名单清洗，CSS 自动限定到每个实例，拒绝不安全的 CSS，外部请求在首次调用前需要按模块授权同意。
- **双语界面** — 侧栏、设置、对话框和提示支持英文与简体中文，可自动跟随 Obsidian 或在设置中切换。

## 工作原理

1. 你的 Agent 将模块定义写入 `.note-modules/<id>.json`。
2. Note Modules 校验文件，并将其显示在侧栏中。
3. 把模块卡片拖入笔记，插入一个引用其 ID 的小型 `note-module` 代码块。
4. 插件在笔记中渲染该模块，并绑定到该笔记的 frontmatter 属性。

模块定义只包含声明式数据：

- `view.html` / `view.css` — 界面
- `data-bind`、`data-action`、`data-if`、`data-timer` — 允许的交互
- `externalData` — 可选声明的网络来源

## 环境要求

- Obsidian 桌面端（移动端和 Bases 渲染目前尚未验证）。
- 一个能编辑 vault 中文件、并能加载 `note-modules` skill 的 Agent（例如 Claude Code 或 Codex）。也可以手动编写 JSON，但借助 skill 才能可靠地通过自然语言创作。
- 使用网络功能的模块需要：一个返回 JSON 的 HTTPS API。

## 安装

从 Obsidian 社区插件目录安装：

1. 打开 **Settings → Community plugins**，搜索 **Note Modules**，安装并启用。
2. 点击左侧功能区的骰子图标，打开模块侧栏。

也可以手动安装：将 `main.js`、`manifest.json` 和 `styles.css` 复制到 `<你的vault>/.obsidian/plugins/note-modules/`，重启 Obsidian 后在 **Settings → Community plugins** 中启用 **Note Modules**。

### Agent skill（自动安装）

插件加载时，会自动把内置的 Agent skill 写入 vault 的标准项目 skill 目录：

```text
<你的vault>/.agents/skills/note-modules/SKILL.md   （Codex）
<你的vault>/.claude/skills/note-modules/SKILL.md   （Claude Code）
```

插件每次加载时会自动保持这些文件为最新版本。可在 **Settings → Note Modules → Agent skill** 中重新安装；也可以在 **Settings → Note Modules → Quick start guide** 中重新打开内置引导教程。

插件本身不调用 AI 服务；由你的 Agent 创建和编辑模块文件，插件提供运行时与安全检查。

## 快速上手

首次启用插件时会自动启动交互式 **Quick start** 引导。五步引导会先介绍插件本身与本次引导的内容，然后压暗屏幕，用聚焦框和箭头指向要操作的位置，并在你完成真实操作后自动进入下一步：第 2 步把示例卡片拖入准备好的示例笔记，随后实例会自动发起请求并弹出授权弹窗，第 3 步点击 **允许此来源** 即可；第 4 步会聚焦整个示例模块，并在文字中说明之后可以移除实例或模块；第 5 步介绍如何让 Agent 创建你自己的模块，并给出可直接使用的示例提示词。以后可在 **设置 → Note Modules → Quick start guide** 中重新打开。

要创建自己的模块：

1. 在你的 vault 文件夹中打开 Claude Code 或 Codex（插件已经把 skill 安装到 `.agents/skills` 和 `.claude/skills`）。
2. 让 Agent 创建一个模块，例如：

   > 为这篇笔记创建一个阅读专注模块。用进度显示跟踪 `pages_read`（从 0 到 30），加一个"加 1 页"按钮和一个重置按钮，一个 25 分钟计时器，以及一个以列表形式保存在 `reading_preflight` 中的清单。

3. Agent 保存 `.note-modules/reading-focus.json`。模块卡片会自动出现在 Note Modules 侧栏中，无需导入。
4. 将 **Reading focus** 卡片拖进笔记。
5. 点击 **Add 1 page**：笔记的 `pages_read` frontmatter 属性会更新，所有绑定的显示都会同步刷新。

插件还会创建一篇可直接试用的笔记 **Note Modules Example.md**，里面已预填北京的 `weather_place`、`weather_latitude`（`39.9042`）和 `weather_longitude`（`116.4074`）。侧栏内置了 **Example: Location weather** 示例模块：把它拖进这篇示例笔记，实例会立即请求天气并弹出授权弹窗，允许 Open-Meteo 一次即可。输入框会写入笔记的 frontmatter，之后修改坐标会自动刷新天气。

一个联网示例：

> 创建一个位置天气模块，从当前笔记读取 `weather_place`、`weather_latitude` 和 `weather_longitude`，并调用 Open-Meteo 显示当前气温、湿度和风速。坐标变化时自动刷新。

保存模块、在笔记里加上这些属性、插入模块，然后在授权弹窗中点击一次 **Allow this source** 即可。

## 使用模块

### 侧栏

- **Toggle（启用/停用）** — 启用或停用模块。停用的模块不会在笔记实例中显示。
- **Edit（编辑）** — 修改模块名称和描述。视图标记与绑定仍保存在模块 JSON 文件中。
- **Copy（复制）** — 创建一个带新 ID 的独立副本。
- **Delete（删除）** — 统计 Markdown 笔记中匹配的实例块数量，并选择是否同时移除这些块（保留笔记属性）。
- **Drag（拖拽）** — 把卡片拖到侧栏中另一张卡片的上方或下方即可调整列表顺序（顺序保存在插件数据中）。把启用的模块卡片拖进 Markdown 编辑器则插入一个模块实例。

### 笔记中的实例

- **Move（移动）** — 拖动实例标题栏中的把手（⠿）。可以放到另一个实例的上方或下方，也可以在源码/实时预览模式下放到笔记正文的任意位置，横向指示线会标出代码块即将插入的位置。插件会在笔记源码中移动对应的 `note-module` 代码块，并保留周围文字和空行间距。阅读视图下仅支持实例之间的移动。
- **Delete instance（删除实例）** — 从笔记中移除实例代码块，并可选择同时清除该模块绑定的笔记属性。

### 笔记属性

绑定的属性是顶层 YAML frontmatter 键（暂不支持嵌套路径）。支持的控件包括文本和数字输入框、滑块、复选框、单选按钮、单选和多选下拉框、进度条以及 meter。写入失败时会弹出 Notice 提示，并把显示值恢复为原值。

## 设置

打开 **Settings → Note Modules** 可配置：

- **界面语言** — 侧栏、设置、对话框和提示支持英文与简体中文，也可选择“自动”跟随 Obsidian 的语言设置。
- **API secrets（API 密钥）** — 为请求头鉴权的 `secretRef` 提供具体值。密钥保存在本 vault 的插件数据文件中，永远不会写入模块 JSON。
- **Network requests（网络请求）** — 列出所有模块声明的每一个请求，按模块分组。模块默认折叠，点击 **Configure** 每次展开一个。可以编辑：
  - 授权弹窗中展示的用途（purpose）
  - 打开笔记时自动刷新，以及手动刷新的最小间隔
  - endpoint、HTTP 方法、请求参数、响应字段
  - 可选的请求头鉴权（Header 名称、Secret 引用名、前缀）
- **Approved network sources（已授权网络来源）** — 撤销已授予的授权。

网络请求的修改会被校验并写回模块文件。修改 endpoint 或 method 会重置该来源的授权，下次请求时需重新授权。新增、移除或重命名来源需要让 Agent 编辑模块 JSON 完成。

## 网络请求与隐私

网络访问默认采用"仅声明"模式：

- 每个来源都声明固定的 HTTPS `endpoint`、`GET` 或 `POST` 方法、`params`、要发送的笔记属性（`sends`）、要保留的响应路径（`receives`），以及可选的、通过 `secretRef` 指定的请求头鉴权。
- 参数可以使用 `{note.属性名}` 占位符。只有列在 `sends` 中的属性才会被读入请求。
- 每个模块来源在首次请求前会弹出对话框，展示用途、真实 URL/请求体和发送字段。授权按"模块 + 来源"记住，直到 endpoint 或 method 变化，或你手动撤销。
- 请求使用 Obsidian 的 `requestUrl` API，超时时间为 15 秒；超过 100 KB 的响应会被拒绝。只有声明的 `receives` 字段会暴露给视图。
- 响应体必须是 JSON。
- 模块定义位于 `.note-modules/*.json`；笔记数据保留在笔记 frontmatter 中；插件数据（`.obsidian/plugins/note-modules/data.json`）保存 API 密钥和授权记录。API 密钥以本地明文形式存放在该插件数据文件中，未单独加密，请避免把它同步到不受信任的位置。
- 本插件不含任何遥测，也不会扫描 vault 中的笔记内容。

## 模块格式

每个模块是一个 JSON 对象：

```json
{
  "schemaVersion": 1,
  "id": "reading-focus",
  "name": "Reading focus",
  "description": "Track daily reading progress.",
  "view": {
    "html": "<div class=\"card\"><button type=\"button\" data-action=\"increment\" data-target=\"pages_read\">Add 1</button><span data-bind=\"pages_read\">0</span></div>",
    "css": ".card { display: flex; gap: 8px; color: var(--text-normal); }"
  },
  "externalData": null,
  "active": true
}
```

- `id` 只能包含小写字母、数字和连字符，最长 64 个字符。
- `view.html` 会经过白名单清洗；脚本、事件处理属性、表单、链接和外部资源都会被拒绝。
- `view.css` 会经过校验，并自动限定到每个渲染实例的作用域。
- 所有允许的视图行为都使用固定的 `data-*` 属性，详见 [skill](../skills/note-modules/SKILL.md)。
- 包含 `components`、`habits` 或 `propertyPath` 的旧格式会被拒绝，并在侧栏中报告为无效文件。

完整的标记、绑定与 `externalData` 参考请见 [Note Modules skill](../skills/note-modules/SKILL.md)。

## 已知限制

- 模块创作依赖带有该 skill 的 Agent；插件目前还没有内置 AI 对话界面或 AI 服务实现。
- 仅支持顶层 frontmatter 属性。
- 网络 API 必须使用 HTTPS、返回 JSON，且响应体不超过 100 KB。
- 单个请求来源无法把地理编码接口和天气接口串联起来。请改用坐标属性，或使用一个能直接接收所需查询的 API。
- 设置里的网络编辑器用于调整已有请求；新增或删除来源需由 Agent 在模块 JSON 中完成。
- 移动端、Callout 和 Bases 的渲染尚未验证。

## 开发

需要 Node.js 18+ 和 npm。

```bash
npm install
npm run typecheck
npm test
npm run build
```

| 脚本 | 用途 |
| --- | --- |
| `npm run typecheck` | 用 TypeScript 对 `src/` 做类型检查 |
| `npm test` | 为 Node 打包 schema/plugin 并运行单元测试 |
| `npm run build` | 构建生产版 `main.js` 打包文件 |

在 vault 中测试时，将 `main.js`、`manifest.json` 和 `styles.css` 复制到 `<vault>/.obsidian/plugins/note-modules/`，然后重载 Obsidian。

单元测试使用 Node 的 test runner、`linkedom` 以及 stub 化的 Obsidian API，覆盖了 schema 校验、HTML/CSS 清洗与作用域化、属性绑定与动作、网络声明与授权流程、属性驱动的自动刷新，以及模块设置更新。另含一项真实网络校验脚本：

```bash
node work/live-location-weather-test.cjs
```

## 文档

- [Agent skill](../skills/note-modules/SKILL.md)
