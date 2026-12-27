<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/refraction-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/brand/refraction.svg">
    <img src="logo.png" width="84" height="84" alt="">
  </picture>

# Gemini Nexus

  <p>Ask questions about a page, translate a screenshot, or read a PDF alongside your work in Chrome.</p>
  <p>
    <strong>English</strong> · <a href="./README.zh-CN.md" lang="zh-CN">中文</a> ·
    <a href="#quick-start">Quick start</a> · <a href="#provider-comparison">Providers</a> ·
    <a href="https://github.com/yeahhe365/Gemini-Nexus/releases">Releases</a>
  </p>
</div>

> **v5.8.30** Full UI localization: context menus, YouTube summaries, Gemini Web request language, error messages and extension metadata now follow your Gemini Nexus language setting.

![Gemini Nexus in Chrome, with the model picker, message composer and three quick actions](docs/images/nexus-en.webp)

### Project Overview

Open Gemini Nexus in Chrome’s side panel or in a separate tab. Choose a model, then select text on a page, capture part of the screen, or attach a file. For PDFs and text documents, use the Gemini API.

With a page linked, choose **Read this page** or **Quote** the selected text. In a separate tab, the first shortcut offers **Analyze an image** or **Ask about a file** depending on the provider. **Capture** groups text extraction, translation, image capture and screen or window capture. Use the arrow keys to navigate and **Esc** to close the menu without losing your draft.

On a wide screen, use the keyboard icon for shortcuts and the adjacent buttons for system, light or dark mode. In the side panel, start a chat in the upper right and find settings and GitHub at the bottom of the history sidebar. Under **Settings → API**, select the model count to see only selected models. Paste one ID per line or separate IDs with commas.

### Data flow and risks

**Gemini Web** chat requires no API key. Each time you send a message, the extension opens [Gemini](https://gemini.google.com/app) in its own minimized Chrome window, so the request never adds a tab to your tab strip. It uses the visible controls to select a model, sends your message and the local context of the current conversation to Google, and reads the displayed answer. It closes the request window when finished and leaves a window open if you’ve restored it. Closing a window does not delete chats from your Google account.

After about 12 seconds without new text, the extension may open the saved chat once in a second minimized window. It only reads the chat and accepts a complete reply if the account, chat address and original prompt all match. It skips this check for temporary chats, messages with attachments and windows you’ve restored. If an error occurs after submission, the extension disables **Retry** for that message. Check Gemini before sending it again.

Features such as **Gemini Web read-aloud** may still send selected text to Google through undocumented interfaces and store and use Google session credentials locally. Using these interfaces may violate Google’s terms of service. Regular Web chat no longer uses the old reverse-engineered requests.

When you use an **API provider**, the configured service receives your messages, attachments and any page content you include. The extension stores API keys locally in Chrome and sends each key only to the configured endpoint. If you enable external MCP tools, their servers may also receive data needed for tool calls.

**Watermark removal** can strip attribution from Gemini-generated images. Check Google’s policies and your rights to the images before using this feature. The authors provide Web integration and watermark removal for research and experimentation. You assume responsibility for their use and any resulting risks.

### Capability Overview

Gemini Nexus currently focuses on these browser AI workflows:

- Switch among **Gemini Web**, **Gemini API**, **OpenAI Compatible API**, **OpenAI Official API**, **DeepSeek API**, **OpenRouter API**, **Qwen / DashScope API**, **Anthropic API**, and **Zhipu API**, with provider-specific `Base URL`, `API Key`, and `Model IDs`.
- Enable **Temporary chat** to send a message only after Gemini confirms temporary mode. The extension still keeps local chat history.
- Use Gemini API Google Search grounding and show web sources in responses.
- Use OpenAI-compatible web search through Responses API `web_search` or Chat Completions `web_search_options`, depending on the current endpoint.
- Limit side-panel scope by tab to reduce distraction on pages where the assistant is not needed.
- Re-edit historical user messages and continue from that point; this feature is enabled for API providers only.
- Manage context with summary compression and recent-turn trimming to reduce the risk of exceeding model context limits.
- Mark browser-control tasks with Chrome native tab groups and keep `list_pages` / `select_page` focused on the controlled scope.
- Open external links in new browser tabs to avoid failed third-party loading inside the side panel.
- Preserve settings as much as possible across extension identity and local upgrade paths.

### Provider Comparison

The project includes provider drivers under `services/providers` and adapts behavior dynamically in code:

| Provider              | Entry                  | Models                                             | Strength                                                                             | Requirement                  |
| :-------------------- | :--------------------- | :------------------------------------------------- | :----------------------------------------------------------------------------------- | :--------------------------- |
| **Web Client**        | `web_tab.js`           | Auto / 4 Hydrogen / 4 Neon / 4 Carbon              | No API key, optional temporary chats                                                 | Access on the Gemini website |
| **Official API**      | `official.js`          | Gemini 4 Hydrogen / Neon / Carbon / 3.5 Flash-Lite | Fast responses with **Thinking** and Google Search grounding                         | Google AI Studio key         |
| **OpenAI Compatible** | `openai_compatible.js` | GPT, Claude, and compatible models                 | Highly extensible; supports Chat Completions / Responses API and optional web search | Third-party service key      |
| **OpenAI Official**   | `openai_compatible.js` | GPT-6.1 Terra / 6.2 Sol / 6.3 Astra / 6 Luna       | Dedicated Responses API path with reasoning summary and optional web search          | OpenAI API key               |
| **DeepSeek API**      | `openai_compatible.js` | DeepSeek V4.1 Flash / V4 Pro                       | Dedicated defaults for DeepSeek Chat Completions and `reasoning_content` display     | DeepSeek API key             |
| **OpenRouter API**    | `openai_compatible.js` | OpenRouter model IDs                               | Fetches `/models`, supports provider routing JSON, and sends native `reasoning`      | OpenRouter API key           |
| **Qwen / DashScope**  | `openai_compatible.js` | Qwen4 Max / 35B A3B / Qwen3.8 Flash                | Dedicated DashScope compatible endpoint with `enable_thinking` and VL image input    | DashScope API key            |
| **Anthropic API**     | `anthropic.js`         | Claude Sonnet / Opus / Haiku 5.5 / Fable 5.2       | Native Messages API adapter with image input and extended-thinking stream display    | Anthropic API key            |
| **Zhipu API**         | `openai_compatible.js` | GLM-5.4 / 5.3 Flash / 5.3 FlashX                   | Adjusts reasoning effort on GLM-5.4 and 5.3, which require thinking                  | Zhipu API key                |

Open the model menu in the chat header and search by name, provider or ID. Search for `Neon` to compare Gemini Web, Gemini API and OpenRouter. Choosing another provider opens its settings. Review the endpoint, access and pricing before selecting **Save Changes**. Close the dialog to cancel the switch. Gemini Web and Gemini API remember separate choices.

#### Gemini Web models

[Google’s guide to Gemini models](https://support.google.com/gemini/answer/18648722?hl=en) lists the following chat options for personal accounts. Check the menu on the Gemini website for your account’s current access and remaining usage.

| Menu option        | Plan                      | Best for                                    |
| ------------------ | ------------------------- | ------------------------------------------- |
| **Auto** (default) | All plans, including free | Gemini chooses the model and thinking level |
| **4 Hydrogen**     | Google AI Plus or higher  | Everyday questions                          |
| **4 Neon**         | Google AI Pro or higher   | In-depth analysis                           |
| **4 Carbon**       | Google AI Ultra           | Complex coding tasks                        |

When you use Gemini Web, the extension checks the website’s model menu. The side panel and selection toolbar mark and disable models that Gemini explicitly locks for the current account. The extension uses the locally cached result for up to 10 minutes. If your selected model is locked, the extension keeps your selection and asks you to choose an available model. It won’t switch accounts or models for you.

After selecting a model manually, click the button next to it or press **Alt+T** to cycle through Fast (low), Mid (medium) and Deep (high). Auto hides the button and preserves your last manual level. If the extension cannot confirm the model, access or a manual thinking level, it stops before sending and explains why.

On upgrade, Gemini Web keeps Hydrogen, moves Argon to Neon and switches 3.5 Flash-Lite and 3.1 Pro to Auto. If the selected model is unavailable, choose Auto or another model your account can use.

#### API models

**Update the list** with **Change provider**. Gemini API, OpenAI Official, OpenAI Compatible, DeepSeek, Anthropic and OpenRouter support **Refresh**. Refresh only requests the configured provider’s model list. Check the models you want and save. Use **Add presets** or enter IDs manually for Qwen and Zhipu. Some compatible endpoints return non-chat models. Access depends on the provider and account.

Google has [deprecated Argon in the Gemini API](https://ai.google.dev/gemini-api/docs/deprecations#gemini-4-models). When you use the official Gemini API endpoint with an unchanged preset list, the extension moves a saved Argon selection to Carbon. Check pricing before sending. Custom lists and custom endpoints keep their existing configuration.

### Browser Control

Built on `background/control/` and Chrome DevTools Protocol, Gemini Nexus lets AI perform agentic browser tasks through a local tool loop:

| Category         | Core commands                                                          | Implementation                                                                                 |
| :--------------- | :--------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------- |
| Navigation       | `navigate_page`, `new_page`, `close_page`, `list_pages`, `select_page` | Manages page lifecycle through `chrome.tabs`                                                   |
| Interaction      | `click`, `hover`, `fill`, `fill_form`, `press_key`, `type_text`        | Uses Accessibility Tree UIDs for precise actions, hover, batch form fill, shortcuts, and input |
| Observation      | `take_snapshot`, `wait_for`, `handle_dialog`                           | Extracts reusable accessibility-tree UIDs, waits for target text, and handles blocking dialogs |
| Script execution | `evaluate_script`                                                      | Runs custom JavaScript in the page context                                                     |

After browser control is enabled, Gemini Nexus locks onto a target tab and uses a Chrome native tab group to show the current task title. `select_page` switches inside the controlled tab group by default; regular `new_page` tabs join the group, while `background: true` opens a separate popup window to reduce focus interruption.

### External MCP Tools

Gemini Nexus can connect to one or more external MCP servers through **SSE**, **streamable HTTP**, or **WebSocket**, then expose their tools to the existing tool loop.

#### Recommended Setup: Local Proxy for stdio Servers

Chrome extensions cannot directly run stdio-based MCP servers, so the recommended setup is to run a local proxy, such as [MCP SuperAssistant](https://github.com/srbhptl39/MCP-SuperAssistant) Proxy. Configure your MCP servers, including stdio servers, in the proxy, then connect Gemini Nexus to the proxy endpoint.

Common proxy endpoints:

- **SSE**: `http://127.0.0.1:3006/sse`
- **Streamable HTTP**: `http://127.0.0.1:3006/mcp`
- **WebSocket**: `ws://127.0.0.1:3006/mcp`

#### Setup Steps

1. Start your MCP proxy and configure MCP servers inside it.
2. In **Settings -> Connection -> External MCP Tools**:
    - Enable **External MCP Tools**.
    - Add or select a server entry. **Active Server** means the entry currently being edited; conversations use all enabled servers.
    - Choose the transport and set the server URL: SSE, streamable HTTP, or WebSocket.
    - Use SSE or streamable HTTP if you need custom request headers; browser-extension WebSocket transport does not support custom headers.
    - Click **Test Connection** and **Refresh Tools**.
3. Optional, and recommended when many tools exist: set **Expose Tools** to **Selected tools only**, then enable only the tools you want the model to see or use.
4. Start a normal conversation. When the model needs tools, it outputs a JSON tool block like the one below. In multi-server mode, the model may use unique tool names in the `serverId__toolName` format to route calls to a specific server:

    ```json
    { "tool": "tool_name", "args": { "key": "value" } }
    ```

### Key Features

- **Smart side panel**: Built on the `sidePanel` API for fast conversation access and full-text history search.
- **Selection toolbar**: Injected content scripts let selected text be translated, summarized, explained, grammar-fixed, or inserted back into forms.
- **Image and screenshot input**:
    - **OCR and screenshot translation**: Canvas cropping extracts and translates selected image regions.
    - **Screen or window capture**: The side panel can use `display-capture` to select another screen or app window as image input.
    - **Floating image detection**: Detects page images and shows a floating AI analysis button.
    - **Generated image display**: Shows fetched Gemini images without local pixel rewriting.
    - Web attachments depend on the Gemini website and your account. Use Gemini API for PDFs, text files and other documents.
- **Safe rendering**: Markdown, LaTeX, and code blocks render inside the isolated `sandbox` environment.

### Gemini Web Maintenance

Changes to the Gemini website can affect model selection and how the extension reads replies. Check the options available to your account on [Gemini](https://gemini.google.com/app), then review `shared/models/web_model_catalog.js` and `services/providers/web_tab.js`. Historical notes on the previous protocol remain in [`docs/gemini-web-reverse.md`](docs/gemini-web-reverse.md).

### Quick Start

#### Install from a ZIP file

1. Extract `gemini-nexus-v5.8.30.zip` to a folder you plan to keep. If you already have the unpacked folder, skip this step. Published builds are listed under **Assets** on [GitHub Releases](https://github.com/yeahhe365/Gemini-Nexus/releases).
2. Open `chrome://extensions/` and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder that contains `manifest.json`.
4. Open Gemini Nexus and choose a provider in **Settings → API**. Check what data the provider receives before sending your first message.

#### Update an unpacked installation

Choose the folder once. Save drafts and close the side panel before updating. Replace the extension files in that folder, keeping `manifest.json` at the same path. Open `chrome://extensions/`, click **Reload** on the Gemini Nexus card and check the version. If the selection toolbar does not appear on an open page, refresh that page. Keep the extension installed to preserve your local conversations and settings.

#### Build and Package from Source

Run these commands from the repository root. The project’s CI uses Node.js 22.

```bash
npm ci
npm run package:extension
```

Follow steps 2–4 above, choosing `artifacts/chrome-extension` in step 3. The package command bundles the content scripts and prepares the manifest. Running `npm run build` alone produces only the interface files in `dist/`.

#### Repository Structure

The repository root is the runnable Chrome extension project root. `package.json`, `manifest.json`, Vite config, source code, tests, and packaging scripts all live at the root. Cross-runtime shared utilities live in `shared/` and are grouped by capability under `shared/attachments/`, `shared/config/`, `shared/dom/`, `shared/logging/`, `shared/mcp/`, `shared/media/`, `shared/messaging/`, `shared/models/`, `shared/settings/`, `shared/text/`, `shared/ui/`, and `shared/utils/`; the project no longer keeps top-level `shared/*.js` compatibility entry points. Directory aggregation entry points consistently use an `index.js` inside the directory to avoid sibling `foo.js` and `foo/` modules. Runtime entry points remain at each runtime root, such as `background/index.js`, `content/index.js`, `sandbox/index.js`, `sidepanel/index.js`, and the standalone settings page `settings/index.js`. Runtime code uses `snake_case` filenames, while repository tooling scripts and workflow files may use `kebab-case`.

#### Publish to Chrome Web Store

Chrome Web Store credentials should stay on your local machine and must not be committed:

```bash
cp .env.chrome-webstore.example .env.chrome-webstore
```

Edit `.env.chrome-webstore` and fill in `CHROME_WEBSTORE_PUBLISHER_ID`, `CHROME_WEBSTORE_ITEM_ID`, and `CHROME_WEBSTORE_ACCESS_TOKEN` with the `https://www.googleapis.com/auth/chromewebstore` scope. After preparing the ZIP, run:

```bash
npm run publish:chrome-webstore
```

The script uploads the ZIP pointed to by `CHROME_WEBSTORE_ZIP_PATH` through Chrome Web Store API v2, then submits it for review.

### Tech Stack

- **Build tools**: Vite + TypeScript
- **Architecture protocols**: Chrome MV3 + Chrome DevTools Protocol + local/external MCP tool calls
- **Core libraries**: Marked.js, KaTeX, Highlight.js, Fuse.js

### License

This project is open sourced under the **MIT License**.

### Acknowledgements

This project has been shared in the [LINUX DO community](https://linux.do). Thanks to the community for support and feedback.
