<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/refraction-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/brand/refraction.svg">
    <img src="logo.png" width="84" height="84" alt="">
  </picture>

# Gemini Nexus

  <p>在 Chrome 里边读边问，随手翻译截图、提炼网页要点或查阅 PDF。</p>
  <p>
    <a href="./README.md" lang="en">English</a> · <strong>中文</strong> ·
    <a href="#快速开始">快速开始</a> · <a href="#多驱动核心对比">模型服务对比</a> ·
    <a href="https://github.com/yeahhe365/Gemini-Nexus/releases">下载发布版</a>
  </p>
</div>

> **v5.8.30** 全面国际化：右键菜单、YouTube 视频总结、Gemini Web 请求语言、错误提示与扩展元数据现在都跟随 Gemini Nexus 语言设置。

![Chrome 中的 Gemini Nexus，包含模型选择器、对话输入框和三个快捷入口](docs/images/nexus-zh.webp)

### 项目简介

在 Chrome 侧边栏或独立标签页打开 Gemini Nexus，选好模型，就可以选中网页文字、框选屏幕区域或上传文件来提问。分析 PDF 和文本文档时，请使用 Gemini API。

关联网页后，点「阅读网页」可以提炼要点，也可以选中文字后点「引用」。在独立标签页中，首个入口会根据模型来源显示「分析图片」或「分析文件」。点「截图」可提取文字、翻译截图、截取区域或整个窗口。用方向键选择，按 **Esc** 关闭菜单并保留草稿。

宽屏右上角可以查看快捷键、切换浅色和深色模式，或跟随系统。窄侧栏的「新对话」在右上角，设置和 GitHub 入口在历史记录底部。在「设置 → API」中，点「已选」可只看勾选的模型。批量粘贴模型 ID 时可以每行一个，也可以用逗号分隔。

### 数据流向与使用风险

使用 **Gemini 网页版** 聊天无需 API 密钥。每次发送时，扩展都会在独立的 Chrome 最小化窗口中打开 [Gemini 官网](https://gemini.google.com/app)，请求不会在你的标签栏中新增标签页。扩展通过页面上的控件选择模型，向 Google 发送本次消息和扩展中当前对话的本地上下文，并读取网页显示的回答。完成后会自动关闭请求窗口，保留你主动恢复查看过的窗口。关闭窗口不会删除 Google 账号中的对话。

如果约 12 秒没有新文字，扩展可在后台额外打开一次已保存的对话，同样使用独立的最小化窗口。扩展只读取该页，核对账号、对话地址和本次原文后才会回传完整回答。如果是临时对话、消息带有附件，或你已主动恢复查看过原窗口，扩展会跳过这一步。如果发送后出错，扩展会禁用该条消息的「重试」。请先到 Gemini 查看对话，再决定是否重新发送。

**Gemini 网页朗读**等功能仍可能通过未公开的接口向 Google 发送所选文字，并在本地保存和使用 Google 账号的会话凭证。使用这些接口可能违反 Google 服务条款。常规网页聊天已停用旧版逆向请求。

使用 **API 渠道** 时，所选服务会收到消息、附件及随消息发送的网页内容。扩展将 API 密钥保存在 Chrome 本地存储中，只向配置的服务地址发送对应的密钥。启用外部 MCP 工具后，相应的服务器也可能收到工具调用所需的数据。

**移除水印**会去掉 Gemini 生成图片中的来源标记。使用前请查阅 Google 的相关政策并确认你有权处理该图片。网页接入和水印移除功能仅供研究与实验，使用者须自行承担相关风险和责任。

### 能力概览

Gemini Nexus 当前围绕浏览器内 AI 工作流提供以下能力：

- **Gemini Web**、**Gemini API**、**OpenAI Compatible API**、**OpenAI 官方 API**、**DeepSeek API**、**OpenRouter API**、**通义 / DashScope API**、**Anthropic API** 与 **智谱 API** 多提供方切换，支持按渠道配置 `Base URL`、`API Key` 与 `Model IDs`。
- 启用 **Gemini 网页版临时对话** 后，扩展只在官网确认已进入临时模式时才会发送消息。扩展仍会保留本地对话记录。
- **Gemini API Google Search grounding** 支持，并在回复中展示联网来源。
- **OpenAI Compatible API 联网搜索** 支持，可按当前接口使用 Responses API `web_search` 或 Chat Completions `web_search_options`。
- **侧边栏按标签页显示范围控制**，支持减少在不需要标签页中的干扰。
- **历史用户消息编辑**，支持从历史位置重新编辑并继续对话；该能力仅在 API 渠道启用。
- **上下文管理**，支持摘要压缩和最近 N 轮裁剪，降低长会话超过模型上下文的风险。
- **浏览器控制受控标签组**，会用 Chrome 原生标签组标识当前任务，并让 `list_pages` / `select_page` 等工具聚焦在受控范围内。
- 外部链接统一在浏览器新标签页打开，避免在侧边栏中加载外站失败。
- 扩展身份与本地升级链路会尽量保留设置，提升覆盖安装时的稳定性。

### 多驱动核心对比

项目内置了多种驱动方案，位于 `services/providers`，并通过代码逻辑动态适配不同的使用场景：

| 驱动方案              | 逻辑入口               | 支持模型                                           | 核心优势                                                           | 使用前提                |
| :-------------------- | :--------------------- | :------------------------------------------------- | :----------------------------------------------------------------- | :---------------------- |
| **Web Client**        | `web_tab.js`           | Auto / 4 Hydrogen / 4 Neon / 4 Carbon              | 无需 API 密钥，可启用临时对话                                      | 取决于官网账号权限      |
| **Official API**      | `official.js`          | Gemini 4 Hydrogen / Neon / Carbon / 3.5 Flash-Lite | **极速响应**，支持 **Thinking** 与 Google Search grounding         | 需 Google AI Studio Key |
| **OpenAI Compatible** | `openai_compatible.js` | GPT/Claude/兼容模型                                | **高扩展性**，支持 Chat Completions / Responses API 与可选联网搜索 | 需第三方服务密钥        |
| **OpenAI 官方 API**   | `openai_compatible.js` | GPT-6.1 Terra / 6.2 Sol / 6.3 Astra / 6 Luna       | 专门走 Responses API，支持 reasoning summary 与可选联网搜索        | 需 OpenAI API Key       |
| **DeepSeek API**      | `openai_compatible.js` | DeepSeek V4.1 Flash / V4 Pro                       | DeepSeek Chat Completions 默认端点，并显示 `reasoning_content`     | 需 DeepSeek API Key     |
| **OpenRouter API**    | `openai_compatible.js` | OpenRouter 模型 ID                                 | 可拉取 `/models`，支持 provider routing JSON 与原生 `reasoning`    | 需 OpenRouter API Key   |
| **通义 / DashScope**  | `openai_compatible.js` | Qwen4 Max / 35B A3B / Qwen3.8 Flash                | 专门 DashScope 兼容端点，发送 `enable_thinking` 并支持 VL 图片输入 | 需 DashScope API Key    |
| **Anthropic API**     | `anthropic.js`         | Claude Sonnet / Opus / Haiku 5.5 / Fable 5.2       | 原生 Messages API，支持图片输入与 extended thinking 流式显示       | 需 Anthropic API Key    |
| **智谱 API**          | `openai_compatible.js` | GLM-5.4 / 5.3 Flash / 5.3 FlashX                   | GLM-5.4 与 5.3 系列保持思考开启，按档位调整强度                    | 需智谱 API Key          |

在聊天顶部打开模型菜单，搜索模型名、来源或 ID。搜 `Neon` 可以看到 Gemini 网页版、Gemini API 和 OpenRouter 三个来源。选择其他来源会打开对应设置，核对服务地址、权限和费用后点 **保存更改**。直接关闭设置即可取消切换。网页版和官方 API 会分别记住你的选择。

#### Gemini 网页版模型

根据 [Google 的个人账号聊天说明](https://support.google.com/gemini/answer/18648722?hl=en)，各套餐可用的模型如下。实际选项取决于当前账号的权限和剩余额度，请以官网菜单为准。

| 菜单选项         | 所需套餐              | 适用场景                      |
| ---------------- | --------------------- | ----------------------------- |
| **Auto**（默认） | 免费及以上            | Gemini 自动选择模型和思考深度 |
| **4 Hydrogen**   | Google AI Plus 及以上 | 日常问答                      |
| **4 Neon**       | Google AI Pro 及以上  | 深入分析                      |
| **4 Carbon**     | Google AI Ultra       | 复杂编程任务                  |

使用网页版时，扩展会检查 Gemini 官网的模型菜单。对于带锁图标的模型，侧栏和划词工具栏会标出锁定状态并禁用该选项。检查结果在本地缓存，仅对当前账号生效，有效期为 10 分钟。已选模型被锁定时，扩展会保留原选择，不会自动更换账号或模型。

手动选择模型后，点击模型旁的按钮或按 **Alt+T**，可在快速（低）、均衡（中）和深度（高）之间切换。Auto 会隐藏此按钮并保留上次的手动档位。如果扩展无法确认所选模型、使用权限或手动思考档位，就会停止发送并提示原因。

从旧版升级时，网页版保留 Hydrogen，将 Argon 迁移到 Neon，将 3.5 Flash-Lite 和 3.1 Pro 迁移到 Auto。若官网未开放已选模型，请手动选择 Auto 或账号可用的其他模型。

#### API 模型

**更新模型清单**　点 **切换模型来源**。Gemini API、OpenAI 官方、OpenAI 兼容、DeepSeek、Anthropic 和 OpenRouter 支持 **刷新**。刷新只请求所配置的模型清单，选中需要的项目后再保存。通义和智谱可用 **补充预设** 或手动填写 ID。自定义接口的清单可能包含无法对话的模型，实际权限由服务商决定。

Google 已[公告弃用 Gemini API 的 Argon](https://ai.google.dev/gemini-api/docs/deprecations#gemini-4-models)。对于使用官方地址且未修改预设列表的 Gemini API 配置，扩展会将原先选中的 Argon 迁移到 Carbon。各模型费用可能不同，请在发送前核对。自定义地址及手动编辑的列表保持原样。

### 浏览器控制能力集

基于 `background/control/` 模块和 Chrome DevTools Protocol 实现，AI 可以通过本地工具循环执行复杂的 Agent 任务：

| 分类         | 核心指令                                                               | 代码实现逻辑                                                                            |
| :----------- | :--------------------------------------------------------------------- | :-------------------------------------------------------------------------------------- |
| **导航控制** | `navigate_page`, `new_page`, `close_page`, `list_pages`, `select_page` | 调用 `chrome.tabs` 进行页面生命周期管理                                                 |
| **页面交互** | `click`, `hover`, `fill`, `fill_form`, `press_key`, `type_text`        | 基于 **Accessibility Tree** 生成 UID 进行精准操控，支持悬停、批量填表、组合键与聚焦输入 |
| **数据观测** | `take_snapshot`, `wait_for`, `handle_dialog`                           | 提取页面无障碍树并生成可复用 UID，也可等待目标文本出现或处理阻塞弹窗                    |
| **脚本执行** | `evaluate_script`                                                      | 在网页 Context 中运行自定义 JavaScript                                                  |

浏览器控制启用后会锁定一个目标标签页，并用 Chrome 原生标签组展示当前任务标题。`select_page` 默认只在受控标签组内切换；`new_page` 的普通标签页会加入该组，`background: true` 则会打开独立 popup 窗口以减少焦点干扰。

### 外部 MCP 工具

Gemini Nexus 可以选择连接到一个或多个外部 MCP 服务器（通过 **SSE**、**可流式传输的 HTTP** 或 **WebSocket**），并在现有的工具循环（Tool Loop）中执行其工具。

#### 推荐方案：使用本地代理（支持 stdio 服务器）

由于 Chrome 扩展程序无法直接运行基于 stdio 的 MCP 服务器，推荐的设置方案是运行一个本地代理（例如 [MCP SuperAssistant](https://github.com/srbhptl39/MCP-SuperAssistant) Proxy）。在代理中配置您的 MCP 服务器（包括 stdio 服务器），然后将 Gemini Nexus 连接到该代理端点。

常见的代理端点如下：

- **SSE**: `http://127.0.0.1:3006/sse`
- **可流式传输的 HTTP**: `http://127.0.0.1:3006/mcp`
- **WebSocket**: `ws://127.0.0.1:3006/mcp`

#### 设置步骤

1. 启动您的 MCP 代理并在其中配置好 MCP 服务器。
2. 在 **设置 (Settings) -> 连接 (Connection) -> 外部 MCP 工具 (External MCP Tools)** 中：
    - 启用“外部 MCP 工具” (Enable External MCP Tools)。
    - 新增或选择服务器条目；**活动服务器** (Active Server) 表示当前正在编辑的条目，对话时会使用所有已启用的服务器。
    - 选择传输协议并设置服务器 URL（SSE / 可流式传输的 HTTP / WebSocket）。
    - 如需自定义请求头，请使用 SSE 或可流式传输的 HTTP；浏览器扩展环境下 WebSocket 传输不支持自定义 headers。
    - 点击**测试连接** (Test Connection) 和**刷新工具** (Refresh Tools)。
3. 可选（当工具较多时推荐）：将**公开工具** (Expose Tools) 设置为**仅限选定工具** (Selected tools only)，然后仅启用您希望模型查看/使用的工具。
4. 开始正常对话；当模型需要使用工具时，它会输出一个如下所示的 JSON 工具块。多服务器模式下，模型可能会使用 `serverId__toolName` 形式的唯一工具名来路由到具体服务器：

    ```json
    { "tool": "工具名称", "args": { "键": "值" } }
    ```

### 核心功能亮点

- **智能侧边栏**：基于 `sidePanel` API，提供毫秒级唤起的对话空间，支持全文搜索历史记录。
- **划词工具栏**：注入 Content Script，选中文字即刻进行**翻译、总结、解释、语法修正**，支持一键回填表单。
- **图像与截图输入**：
    - **OCR & 截图翻译**：集成 Canvas 裁剪技术，框选图片区域即刻提取文字并翻译。
    - **屏幕/窗口截图**：侧边栏可通过浏览器的 `display-capture` 能力选择其他屏幕或应用窗口作为图像输入。
    - **浮窗探测**：自动识别网页图片并生成悬浮 AI 分析按钮。
    - **生成图像展示**：展示拉取到的 Gemini 原图，不在本地重写图片像素。
    - 网页版的附件功能取决于官网和账号权限。阅读 PDF、文本和其他文档时请使用 Gemini API。
- **安全渲染**：所有 Markdown、LaTeX 公式及代码块均在 `sandbox` 隔离环境中渲染，确保主页面安全。

### Gemini Web 维护说明

官网界面更新可能会影响模型切换和回答读取。遇到问题时，请在[官网](https://gemini.google.com/app)核对当前账号的可用选项，再查看 `shared/models/web_model_catalog.js` 和 `services/providers/web_tab.js`。旧版协议的维护记录保存在 [`docs/gemini-web-reverse.md`](docs/gemini-web-reverse.md)。

### 快速开始

#### 从压缩包安装

1. 将 `gemini-nexus-v5.8.30.zip` 解压到准备长期保留的目录。如果已有解压好的文件夹，可跳过此步。公开发布的安装包可在 [GitHub Releases](https://github.com/yeahhe365/Gemini-Nexus/releases) 的 **Assets** 中查看。
2. 在 Chrome 地址栏打开 `chrome://extensions/`，开启右上角的**开发者模式**。
3. 点击**加载已解压的扩展程序**，选择解压后包含 `manifest.json` 的文件夹。
4. 打开 Gemini Nexus，在**设置 → API** 中选择模型服务。首次发送消息前，请了解所选服务会接收哪些数据。

#### 更新已加载的扩展

首次安装时才需要选择文件夹。更新前请保存草稿、关闭侧边栏，用新版文件替换原文件夹中的扩展文件，保持 `manifest.json` 的路径不变。在 `chrome://extensions/` 找到 Gemini Nexus，点击卡片上的**重新加载**，核对版本号。如果已打开的网页没有显示划词工具栏，请刷新该页。请保留已安装的扩展，卸载可能会清除本地对话和设置。

#### 从源码构建与打包

请在源码根目录下运行以下命令。项目的持续集成环境使用 Node.js 22。

```bash
npm ci
npm run package:extension
```

按上面的第 2 至 4 步安装，第 3 步选择 `artifacts/chrome-extension`。打包命令会合并内容脚本并准备扩展清单。单独运行 `npm run build` 只会在 `dist/` 中生成界面文件。

#### 仓库结构

本仓库根目录就是可运行的 Chrome 扩展项目根目录。`package.json`、`manifest.json`、Vite 配置、源码、测试和打包脚本都位于根目录。跨运行域共享的工具代码位于 `shared/`，并按能力分组到 `shared/attachments/`、`shared/config/`、`shared/dom/`、`shared/logging/`、`shared/mcp/`、`shared/media/`、`shared/messaging/`、`shared/models/`、`shared/settings/`、`shared/text/`、`shared/ui/` 和 `shared/utils/`；不再保留顶层 `shared/*.js` 兼容入口。模块目录的聚合入口统一使用目录内 `index.js`，避免出现同级 `foo.js` 与 `foo/` 并存；运行域入口保留为各运行域根部的 `index.js`，例如 `background/index.js`、`content/index.js`、`sandbox/index.js`、`sidepanel/index.js`，以及独立设置页 `settings/index.js`。运行时代码文件使用 `snake_case`，仓库工具脚本和工作流文件可使用 `kebab-case`。

#### 发布到 Chrome Web Store

Chrome Web Store 发布凭据只保存在本机，不要提交到仓库：

```bash
cp .env.chrome-webstore.example .env.chrome-webstore
```

编辑 `.env.chrome-webstore`，填入 `CHROME_WEBSTORE_PUBLISHER_ID`、`CHROME_WEBSTORE_ITEM_ID` 和具备 `https://www.googleapis.com/auth/chromewebstore` scope 的 `CHROME_WEBSTORE_ACCESS_TOKEN`。准备好 ZIP 后运行：

```bash
npm run publish:chrome-webstore
```

脚本会调用 Chrome Web Store API v2 上传 `CHROME_WEBSTORE_ZIP_PATH` 指向的 ZIP，并提交发布审核。

### 技术栈

- **构建工具**：Vite + TypeScript
- **架构协议**：Chrome MV3 + Chrome DevTools Protocol + 本地/外部 MCP 工具调用
- **核心库**：Marked.js, KaTeX, Highlight.js, Fuse.js

### 许可证

本项目基于 **MIT License** 开源。

### 致谢

本项目已在 [LINUX DO 社区](https://linux.do) 发布，感谢社区的支持与反馈。
