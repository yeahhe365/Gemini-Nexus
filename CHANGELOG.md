# Changelog

## v5.8.31 - 2026-12-27

- 补全剩余本地化文案：工具栏后台连接、截屏与图片裁剪失败提示，浏览器控制标签页的锁定提示，以及 MCP 服务器名称占位符。
- 全量 221 个测试文件、2616 项测试通过。

## v5.8.30 - 2026-12-27

- 国际化统一：主界面、工具栏、YouTube 视频总结、后台右键菜单与提示、Gemini Web 请求页语言都跟随扩展的 `geminiLanguage` 设置（支持 `zh-CN`、`zh-Hant` 等区域写法归一化），切换语言后无需刷新页面。
- YouTube 视频总结按钮与面板随语言设置实时更新；后台右键菜单在语言切换后自动重建。
- 常见 Provider / MCP / 浏览器控制错误提供中文文案，中文界面不再混入英文错误；取消、编辑失败等后台提示也跟随语言设置。
- 新增 `_locales`（en / zh_CN）本地化扩展名称、描述、工具栏按钮与快捷键命令描述，并确保打包产物包含本地化资源。
- 设置页、侧边栏页面标题与更新提示完成本地化，修复工具栏图片预览关闭按钮的无障碍标签。
- 新增语言解析、错误本地化、YouTube 总结切换语言的单元测试；全量 221 个测试文件、2616 项测试通过。

## v5.8.29 - 2026-12-27

- 修复 macOS Chrome 会忽略 `windows.create({ state: 'minimized' })` 初始状态的问题：创建后若仍为普通窗口，立即调用 `windows.update` 最小化，再注册页面，避免请求窗口变成可见窗口并被误判为用户已查看。
- 增加对应的单元测试，并用真实 GUI Chrome 验证主窗口标签数不变、页面可正常执行脚本、请求结束后窗口关闭。

## v5.8.28 - 2026-12-27

- Gemini 网页版请求改用独立的最小化 Chrome 窗口，不再在你的标签栏中新建可见标签页；请求完成后自动关闭，你手动恢复过的窗口会保留。
- 修复最小化窗口内的标签处于激活状态时会被误判为用户已查看的问题：只有窗口恢复或重新获得焦点才视为已查看，避免后台请求窗口残留。

## v5.8.27 - 2026-12-27

- Service Worker 在浏览器控制期间重启后，恢复控制状态时会主动隐藏上一个 Worker 留在页面上的光标指针；此前直接调用调试器 detach 不会触发 onDetach 事件，光标会一直可见。

## v5.8.26 - 2026-12-27

- 修复浏览器控制停止后光标指针仍停留在网页上的问题（#55）：停止控制、切换控制目标、请求断开调试器或 Service Worker 挂起时都会显式隐藏光标。
- 后台标签页中 `requestAnimationFrame` 暂停会让隐藏光标的淡出动画停在完全可见状态；现在后台标签收到隐藏指令会立即隐藏。

## v5.8.25 - 2026-12-27

- 图片查看器新增 `destroy()`，可移除文档级鼠标、滚轮与键盘监听器，重复创建查看器时不再遗留监听器。
- 修复测试在随机执行顺序下的状态泄漏（快捷键管理器、图片查看器、截图遮罩、工具栏图片预览），测试套件在多种随机种子下稳定通过。

## v5.8.24 - 2026-12-26

- 修复 Gemini 网页版长回复在正文持续输出时仍会被 4 分钟固定等待窗口打断的问题：只要回答还在更新，等待窗口就顺延，最长 15 分钟；真正无进展时仍在原窗口超时。
- 修复 API Base URL 末尾带多个斜杠时拼出重复斜杠路径导致 404 的问题，现在会去掉所有末尾斜杠。
- Gemini 网页版直连解析在流结束时冲刷 UTF-8 解码器，避免末尾多字节字符被截断。

## v5.8.23 - 2026-12-26

- 将 Mermaid 从 10.9.6 升级到 10.9.8，修复配置 API 原型污染、CSS 注入以及 XY 图表无限循环拒绝服务等已知公告。
- 将 Mermaid 依赖的 DOMPurify 从 3.4.5 升级到 3.5.2，修复多个 `IN_PLACE` / `SAFE_FOR_TEMPLATES` 清洗绕过与属性污染问题；`npm audit --omit=dev` 的高危与中危公告清零。

## v5.8.22 - 2026-12-26

- 修复 Service Worker 在流式请求中意外终止后，流保活闹钟 `gemini_stream_heartbeat` 可能永久保留、每 30 秒持续唤醒扩展的问题；新的 Service Worker 启动时会清理遗留的流心跳闹钟。

## v5.8.21 - 2026-12-26

- 修复原生工具调用前的流式旁白（不包含内联工具 JSON）在工具状态消息到达时被清空的问题，现会保留已输出的说明文字并正确结束该段消息。
- MCP SSE 传输的 POST 请求返回非 2xx 时立即以 HTTP 状态和响应文本失败，不再让调用方等待 30 秒请求超时。
- MCP SSE 长连接与 Streamable HTTP 响应流在流结束时冲刷 UTF-8 解码器并解析末尾缺少换行的 `data:` 事件，避免丢失最后的 endpoint 或 JSON-RPC 响应。

## v5.8.20 - 2026-12-26

- 划词工具栏的 Enter 与 Escape 处理改用完整输入法判定（`isComposing`、`Process`、`keyCode/which === 229`），输入法选词期间不再误发送提问或关闭窗口。
- MCP Streamable HTTP 的 SSE 响应在最后一行缺少换行符时不再丢失事件；流结束时会冲刷 UTF-8 解码器并解析末尾的 `data:` 行。

## v5.8.19 - 2026-12-26

- 修复 Gemini 网页回复中的引用来源可以把 `javascript:` 等非网页地址渲染为可点击链接的问题，现在只把 http/https 地址渲染为链接。
- MCP SSE 连接握手失败或超时会主动中止已打开的响应流；被替换的旧连接延迟结束时不会再清空新连接的初始化状态，也不会误拒新连接的请求。
- MCP 连接握手失败时会立即断开已建立的 WebSocket、SSE 或 Streamable HTTP 会话，不再留下没有空闲关闭计时的连接。
- 原生日志通道写入失败后会丢弃失效端口并在下次发送时重连；日志管理器在历史日志读取完成前新增或清空的日志不再被旧数据覆盖。
- 划词工具栏的图片操作出错时会提示图片加载失败，不再产生未处理的 Promise 拒绝。

## v5.8.18 - 2026-12-26

- 修复多个请求同时进行时，最先结束的请求会提前关闭 Service Worker 的流式保活心跳，导致其余长时间思考的请求可能被终止的问题。现在改为引用计数，直到最后一个请求结束才关闭心跳。
- 官方 API 的多 Key 轮询改为在串行队列内读取并推进指针，并发请求不会再拿到同一个 Key 或跳过下一个 Key。
- MCP Streamable HTTP 在收到 JSON-RPC 结果后主动关闭响应流；WebSocket 发送失败时立即拒绝请求并清理挂起项，不再留下 30 秒后才超时的请求。
- Quick Ask 处理流程在异常时不再产生未处理的 Promise 拒绝。

## v5.8.17 - 2026-12-26

- 更新 Anthropic 与 OpenRouter 的预置模型：Claude Sonnet 5.6、Claude Opus 5.6、DeepSeek V4.1 Flash 1214。Anthropic 默认模型改为 Claude Sonnet 5.6。
- 旧版本保存的默认模型列表会自动迁移到新列表；手动选择过的 5.5 等旧模型保持不变。

## v5.8.16 - 2026-12-15

- 减少聊天界面向侧栏传递的数据。重命名、置顶和移动聊天只发送改动的字段，发送和编辑消息只传当前会话。保留其他窗口的最新回复和分组。
- 连续搜索时复用模型索引，列表刷新后按服务商和模型 ID 保留高亮结果。修复长按回车、输入法选词和没有初始选择时的模型切换问题。
- 合并侧栏启动、设置变更与主动读取的恢复规则。修复首次启动可能重置全局侧栏、遗漏会话恢复的问题。避免旧主题或语言覆盖其他窗口的新设置，过滤损坏的自定义划词工具列表。
- 整理 Gemini 官方 API、Chat Completions 和 Responses 的请求与回复处理。跳过缺失的 Gemini 历史记录，在 Responses 确认完成后用分段结果补齐遗漏的正文并保留引用。
- 简化后台与聊天界面的消息分发，补充跨窗口保存、消息重试、键盘操作、流式回复和中断处理测试。扩展权限和存储格式保持不变。
- 修复 Gemini 网页版改版后的网页调用：兼容 Helium 模型名与锁定模型，在后台标签页正确关闭模型菜单，多行历史提示改为粘贴写入，并按新的 data-test-id 结构读取提问与回答。

## v5.8.15 - 2026-12-15

- 修复 YouTube 总结解析 C++、C# 和带标题的代码块时可能卡住的问题，保留代码后的段落。
- 拆分后台请求、工具输出、流式响应和聊天历史写入逻辑。补充立即追问、中途停止和工具结果保存的回归测试。
- 将设置页模型列表的展示与数据处理分开，整理侧栏启动、交互预览和划词工具栏的双语文案。扩展权限、存储结构与模型选择规则保持不变。

## v5.8.14 - 2026-12-15

- 将历史会话恢复、消息布局和工具输出渲染拆分为独立模块，合并图表预览、侧栏菜单和划词工具栏中的重复逻辑。
- 分开处理设置草稿、保存差异和写入确认，整理跨窗口设置合并与历史导入规则。
- 统一聊天和历史摘要的模型配置，区分首次压缩与增量压缩失败时保留的上下文。为压缩、流式消息和工具输出补充回归测试。
- 分离网页控制的标签组管理与状态恢复，复用光标动画的路径采样和到达判断。扩展权限、消息格式与存储结构保持不变。

## v5.8.13 - 2026-12-15

- 支持直接导回单条对话的 JSON。重复记录优先保留本地内容，补齐空白会话和分组名。导入前检查消息和设置结构，避免写入损坏的数据。
- 多个窗口可以分别修改不同的快捷键、MCP 服务器和自定义划词工具。主题、语言和开关自动保存失败时显示提示，点击保存可以重试。
- 历史菜单打开和关闭时复用现有列表。搜索时回到顶部，清空后恢复原来的阅读位置。切换会话时取消旧的滚动任务，展开思考过程时再渲染内容。
- 修复键盘操作自定义划词工具和 MCP 工具后丢失焦点的问题，改善窄窗口下长名称与描述的显示。

## v5.8.12 - 2026-12-15

- 保存设置时只写入改过的字段，等待 Chrome 确认后再显示“已保存”。写入失败保留表单，支持重试。其他窗口更新连接时保留正在编辑的模型列表。
- 历史记录与分组读写失败时显示提示。折叠分组跳过隐藏行的渲染，搜索时临时展开匹配的分组，清空搜索后恢复折叠状态。修复列表刷新时正在编辑的标题和光标丢失的问题。
- 修复中文输入法选词、编辑消息、搜索和关闭预览时误触发快捷键的问题。网页和内嵌页均支持空格及加号组合键。快速重开图片时保留新预览。
- 修复聊天和划词结果中公式、代码和链接混排导致的显示错误，保留代码中的美元符号、正则表达式和缩进。
- 导入设置时识别带地区的中英文语言代码，无法识别的语言跟随系统。启动时优先使用浏览器保存的主题和语言。

## v5.8.11 - 2026-12-15

- 修复 Gemini 网页版图文回复偶尔混入图片处理提示的问题，保留回答正文中相同的文字。
- 从划词工具栏或 YouTube 总结继续对话时，只切换发起操作的网页侧栏。打开失败时不再切换其他窗口的对话，多个网页同时操作也能各自打开对应的聊天。
- 快速开关网页控制时，只处理最后一次操作的结果。后台未确认时会提示失败，避免开关卡在等待状态。
- 修复 YouTube 切换视频后显示旧总结、收起面板后自动弹出的问题。生成中可重新打开查看进度，不会重复发送。
- 切换连接、修改地址或关闭设置后，旧的模型列表、MCP 测试和工具列表结果不再覆盖当前设置。启用 MCP 后，请求头格式有误时会定位到对应字段并阻止保存。
- 停止朗读后，旧音频和系统语音回调不再中断新任务。连续复制时正确恢复按钮，复制失败时显示提示。文本导出保留代码缩进和旧版单图附件信息。

## v5.8.10 - 2026-12-15

- 修复 Gemini 网页版发送后首次读取就卡住时无法恢复回答的问题。浏览器已显示保存地址时，扩展会复核账号、地址和原文，只读恢复一次，不重复发送。
- 引用和截图按请求返回发起面板。框选时直接裁剪预览画面，避免动态网页内容变化。取消框选会清除提示，延迟返回的截图不会在其他对话里自动发送。
- 修复多窗口修改分组、导入记录和关闭标签页时互相覆盖的问题。备份中的重复记录按 ID 去重，保留本地已有内容。
- 修复划词语法修正写入其他输入框、取消后重试沿用旧翻译语言的问题。
- API 报错优先按 HTTP 状态码处理，避免把输入长度误判为限流。兼容多行 JSON 响应，明确取消、暂停或工具调用失败时提示未完成。

## v5.8.9 - 2026-12-15

- Gemini 网页版读取回答时，单个标签页失去响应不会阻塞另一页的读取、取消和超时。恢复时如问题正文尚未显示，会等待原文核对完成。思考档位重复或标签冲突时暂停选择。
- API 连接超时或原生流意外中断时显示错误。已收到部分回复后不会自动重发，避免重复生成。
- 修复多窗口保存历史时标题、置顶、分组和新回复被旧数据覆盖的问题。编辑前会检查对话是否已被其他窗口更新。
- 侧栏按选择顺序显示读取中的附件，支持提前移除，读取完成前提示稍后发送。截图翻译和文字识别保留原草稿。
- 修复划词工具栏重复打开清空草稿、输入法选字时按 Esc 误关窗口，以及切换语言和拖动中断后的状态异常。
- 修复网页控制快速重启时旧回调干扰新任务，以及浏览器后台重启后仍占用已关闭标签页的问题。

## v5.8.8 - 2026-12-15

- 侧栏和划词工具栏按请求编号匹配回复、进度和停止操作。修复连续回车重复发送，以及停止后旧消息干扰新请求的问题。关闭其他窗口的侧栏不会再中断当前回答。
- 在侧栏打开期间按对话保留草稿和附件。延迟加载的图片回到原草稿，关闭侧栏后不保留未发送内容。
- 后台、侧栏和导入操作按顺序更新历史记录。避免迟到的回复重新创建已删除的对话，或清理空白记录时覆盖新消息。
- Gemini 网页版遇到重复或含糊的模型选项会等待确认。图文回复从同一条回答读取，生成图片期间跳过纯文本恢复。
- 修复多窗口切换时侧栏选错网页、网页控制任务归属混淆和停止后残留标签组的问题。
- 修正 API 流式回复跨数据块换行、结束标记及取消处理。空回复、服务端错误和明确报告的截断会显示提示。

## v5.8.7 - 2026-12-15

- Gemini 网页版发送纯文本后，若约 12 秒没有新文字，扩展可在后台额外打开一次已保存的对话。只读该页，核对账号、对话地址和原文后才回传完整回答。临时对话、带附件的消息和用户已接管的标签页跳过此步骤。
- 侧栏和划词工具栏显示加载、准备、发送、生成、读取和恢复进度。发送后出错时禁用该条消息的重试，避免重复发送。
- 根据官网模型菜单标记并禁用当前账号明确锁定的模型。检查结果在本地缓存 10 分钟，保留用户选择，不自动更换账号或模型。

## v5.8.6 - 2026-12-14

- 修复重载扩展后旧网页上的划词工具栏失效，以及较早的流式回复覆盖新结果、错误提示或停止状态的问题。
- 切换模型时等待旧菜单退出，并识别仅标在无障碍标签上的思考档位。发送前仍会核对模型、档位和草稿。
- 划词翻译发送后可切到 Gemini 查看进度。扩展只回传当前账号、当前页面和本次原文相符的译文，保留用户打开过的标签页。
- 修复部分回答结束后仍在等待的问题，区分停止生成和停止收听，并在出错时显示扩展版本号。

## v5.8.5 - 2026-12-14

- 修复 Gemini 网页版把纯空白、空段落和 Quill 空编辑器里的零宽空格误判为草稿的问题。网页初始化期间先等待内容自行消失，写入和发送前分别复核。
- 当官网恢复文字或附件时，保留原内容并提供对应账号的新对话链接。发送前核对本次上传的图片，避免夹带其他附件。
- 划词请求失败时隐藏插入、替换和复制，避免误用上一条回复。重试成功后恢复相关操作。

## v5.8.4 - 2026-12-14

- 修复 Gemini 网页版重建输入框或模型按钮后，划词翻译误报草稿不符的问题。发送前重新核对段落、文字、模型和临时对话状态。
- 等待模型菜单关闭、输入框恢复和发送按钮启用。网页加载、模型菜单、已有草稿和发送按钮分别显示错误原因。发送后不会自动重试。
- 停止划词翻译时只取消当前标签页的工具栏请求，忽略已取消请求的迟到回复，保留其他标签页、侧栏和 YouTube 摘要任务。

## v5.8.3 - 2026-12-14

- 移除网页快照中重复的节点索引，复用已解析的工具指令，减少等待网页加载时重复注册的监听器。
- 侧栏和独立设置页共用保存规则。模型选择器和网页工具栏共用模型列表解析逻辑，工具栏和 YouTube 摘要只读取选择模型所需的配置。
- 合并粘贴和拖放图片的处理逻辑，清理未使用的图标和样式。安装包按后台入口的实际依赖收集源码，省去旧版聊天模块和已打包的前端模块副本。

## v5.8.2 - 2026-12-14

- 停止网页控制、关闭目标标签页或刷新所属侧栏后，取消待执行的网页操作。停止生成也会中断多步指令。手动换页后，旧任务无法转到新页继续操作。
- 切换控制页后保留新目标，更新发给模型的网址和快照。滚动后等待页面稳定，长页面快照优先保留当前视口和交互控件。
- 填写前检查字段及选项，填写后核对实际值。页面重绘、输入不匹配、按钮被遮挡或禁用时报告失败，停止后续批量步骤。
- 保留多步指令中的截图并按顺序发送。识别完整的多步 JSON 指令，丢弃截断指令。中文回复只描述操作计划时，提醒模型继续一次。
- 修正已加载页面和隐藏文字的等待逻辑、控制条切换语言后的状态，以及用键盘选择后台锁定时的焦点行为。

## v5.8.1 - 2026-12-14

- Gemini 网页版默认使用 Auto，另可选择 4 Hydrogen（Plus 起）、4 Neon（Pro 起）或 4 Carbon（Ultra）。实际权限和额度以官网为准。搜索 `Neon` 可以区分网页版、Gemini API 和 OpenRouter 三个来源。
- 手动选择模型后可在快速、均衡和深度三档间循环切换。Auto 由 Gemini 决定思考深度，保留上次的手动档位。
- 常规网页聊天改用 Gemini 官网的可见控件。扩展在新建的后台标签页中发送消息及当前对话的本地上下文，读取回答后自动关闭该页。无法确认模型、权限或手动思考档位时停止发送。开启临时对话时还需确认官网已进入临时模式。
- 升级时，网页版保留已选的 Hydrogen，将 Argon 迁移到 Neon，将 3.5 Flash-Lite 和 3.1 Pro 迁移到 Auto。Gemini API 的模型设置独立保存。

## v5.8.0 - 2026-12-14

- 扩展图标、侧栏、设置、助手头像、网页工具栏和 YouTube 摘要入口统一使用「折光 N」B4 融合版。蓝紫缎带右端的弧线托起琥珀色小星，16 至 32 像素的图标简化了折面，保留星与缎带之间的空隙。
- 欢迎页换用原创天文台插画，快捷入口随网页和附件类型调整。宽屏顶部可切换主题、查看快捷键。窄侧栏可在右上角新建对话。
- 合并四种截图操作，将网页引用移到输入框工具栏。消息操作改为横排，长代码和宽表格可独立滚动。
- 模型菜单区分当前来源与全部模型。设置支持仅看已选、批量粘贴多行 ID，修复窄屏编辑后按钮跳动的问题。
- 更新七个 API 渠道的对话模型预设，加入 Gemini 4 Neon、GPT-6.3 Astra、Claude 5.5、DeepSeek V4.1 Flash、Qwen4 和 GLM-5.4。OpenRouter 使用独立的模型 ID。
- 顶部模型菜单可跨来源搜索服务商、名称或 API ID。切换到其他来源时预填设置，保存前仍使用原渠道。Gemini 网页版和官方 API 分别记住选择。
- Gemini API、OpenAI 官方、OpenAI 兼容、DeepSeek、Anthropic 和 OpenRouter 支持手动刷新模型。可筛选、勾选和撤销，刷新只显示候选项。通义和智谱支持内置预设和手动输入。
- 模型图标使用本地 [Lobe Icons](https://github.com/lobehub/lobe-icons) 资源，随扩展提供 MIT 许可。
- 识别官方地址下未修改的旧预设。继续使用仍可用的已选项，旧预设中的 Gemini 4 Argon 转为 Carbon，DeepSeek 旧 Flash、Chat 和 Reasoner 转为 Flash，QwQ Plus 和 Qwen3.8 Flash Next 转为 Qwen3.8 Flash。自定义地址及自编列表保持原样。
- 修正不同模型的思考参数。聊天与长对话摘要按实际选用的模型发送请求。
- 更新欢迎页、输入框、历史侧栏、设置、深浅主题及键盘操作。修复模型菜单被输入框遮挡和截图菜单误关闭的问题。

## v5.7.0 - 2026-11-13

### Models

- **Gemini Web 渠道模型目录对齐实时选择器**：以 `otAQ7b` 模式清单与线上模型选择器双向校验后重排四个模型 —— `56fdd199312815e2`（**4 Hydrogen**，默认，`mode: 1`）、`8c46e95b1a07cecc`（**3.5 Flash-Lite**，`mode: 6`）、`e6fa609c3fa255c0`（**3.1 Pro**，`mode: 3`）、`argon`（**4 Argon**，`mode: 8`）。`4 Hydrogen` 取代 `3.8 Flash` 成为默认模型，`3.1 Pro` 重新回到可选列表。
- **Web 模型标识跟进线上契约**：Flash-Lite 采用选择器实际下发的 `8c46e95b1a07cecc`，Argon 采用符号化模式 ID `argon`；`cf41b0e0dd7d53e5`、`95a4c0abcba24364`、`gemini-3.8-flash`、`gemini-3.1-pro` 等历史标识保留为别名。侧边栏与快速提问工具栏在恢复设置时都会先归一化旧标识，已保存的模型选择不会被静默重置为默认值。
- **原生思考等级补入 `MEDIUM (4)`**：线上脚本的 thinking 枚举新增 `THINKING_LEVEL_MEDIUM = 4`，选择器「中」档实际下发 `4`；此前 `medium` 被错误映射为 `EXTENDED (2)`，现按模型最低档位分别映射（`minimal`/`low` → `1`、`medium` → `4`、`high` → `2`）。
- **官方 API 默认模型升级至 Gemini 4**：默认模型改为 `gemini-4-hydrogen`，默认列表更新为 `gemini-4-hydrogen, gemini-4-argon, gemini-4-carbon, gemini-3.5-flash-lite`；`gemini-3.1-pro` 作为别名解析到当前仍在服务的 `gemini-3.1-pro-preview`。

### Chore

- 逆向协议文档、README 与设置页模型占位文案同步至新模型；drift 检查新增 `THINKING_LEVEL_MEDIUM` 标记。
- 版本号升级至 `5.7.0`。

## v5.6.0 - 2026-10-15

### Features

- **快捷键体系全面扩充与原生命令注册**：
    - `manifest.json` 注册系统级浏览器控制命令 `browser-control`（默认 `Alt+Shift+B`），支持在浏览器快捷键管理中自定义。
    - 新增高效工作流全局快捷键：`Alt+N`（新对话，兼容 `Ctrl+Shift+O`）、`Alt+T`（切换思考深度）、`Alt+H`（展开/收起历史记录侧边栏）、`Alt+S`（区域截图输入/截屏提问）。
    - 在主要操作按钮 Tooltip 与侧边栏中明确标示快捷键引导，并在设置面板快捷键列表中集中展示。

### Fixed & UI Polish

- **可访问性与输入框焦点导航**：移除提示框对 `Tab` 键的拦截，解决 WCAG 2.1.2 键盘焦点陷阱，模型切换改由 `Ctrl+M`（或 `Cmd+M`）接管，同时确保在表单输入框中不发生快捷键误触。
- **国际键盘输入防劫持**：在可编辑元素中输入字符时防止 Plain Alt 组合键拦截 macOS 或欧洲键盘的特殊符号字符（如 `œ`, `ø`, `ß` 等）。
- **暗色主题语义色彩全面对齐 (WCAG AAA)**：在 `[data-theme='dark']` 补齐 Material 3 语义色彩（`--danger: #f2b8b5`, `--success: #81c995`, `--warning: #fdd663`），将错误信息与状态胶囊对比度提升至 10.7:1 以上，彻底解决暗色底下的低辨识度问题。
- **划词大图预览关闭按钮视觉修复**：修复工具栏全屏大图预览在暗色模式下关闭按钮“白底加白字”近乎隐形的缺陷，接入自适应设计 Token 并加入平滑微交互动效。
- **快捷键迁移泛化**：升级 content script 中的快捷键迁移算法，全键位自动动态扫描校验，避免手动硬编码键名维护。
- **扩展重载上下文失效防护**：扩展重载或更新后，防止未刷新的历史标签页在用户交互时抛出 `Extension context invalidated` 异常；自动检测并清理孤立监听器，安全隔离静态资源与运行时通信。
- **Keep-Alive 瞬态网络错误降级**：Cookie 轮换遭遇网络瞬断时日志降级为 `console.warn`，配合退避重试，避免 Chrome MV3 误报红色错误卡片。
- **Native 消息日志断开异常捕获**：在未安装本地日志主机时，显式消费 `port.onDisconnect` 中的 `runtime.lastError`，消除 `Unchecked runtime.lastError` 报错。

### Chore

- 版本号升级至 `5.6.0`。

## v5.5.0 - 2026-10-14

### Models

- **Gemini 4 Argon 适配**：全面上线 Google 官方最新首选模型 **Gemini 4 Argon**（`95a4c0abcba24364`，RPC 模式 `mode: 8`），用于处理复杂任务与深度推理，支持快速（低点）与深度（高点）思考等级切换。
- **Web 逆向渠道别名补齐**：新增 `gemini-4-argon`、`gemini-4`、`4-argon` 等别名映射；将最新 Flash-Lite 探测 hash `8c46e95b1a07cecc` 纳入别名解析保证平滑兼容。

### Fixed

- **图片工具黑名单与水印开关不再丢失**：`view.getFormData()` 漏传这两个字段，导致黑名单输入重载即失效，且每次点击保存都会把「移除生成图水印」静默重置为开启。
- **独立设置页恢复加载 GitHub 元数据**：原先调用重命名后已不存在的 `fetchGithubData`，被可选链静默吞掉，star 数与更新状态从不刷新。
- **TTS 失败提示本地化**：错误文案原为硬编码中文，英文界面用户会收到中文报错；现统一走工具栏词典（中/英双语）。
- **页面快照能力标记重复**：快照格式化器对 `editable/modal/required/readonly/multiselectable` 会输出两遍同一能力 token。
- **Provider 错误信息统一抽取**：官方 API 渠道此前直接抛出原始响应体，现与 Anthropic、OpenAI 兼容渠道一致解析 `{error:{message}}`。

### Security

- `downloadText` 对来自 sandbox 消息的文件名执行与 `downloadFile` 同级的净化（此前仅后者处理该不可信输入）。

### Removed

- 清理可读性审计遗留死代码：未使用的工具栏图标、孤儿 i18n key、仅供本模块使用的导出、签名相同的纯转发包装（含 `shared/media/youtube.js` 空壳，其测试改为直接覆盖全局实现，覆盖率保留）。
- 删除与代码不符的注释：payload 索引写错、把 CDP 控制管理器标注为 MCP、承诺但未绑定的 `pointerup` 监听、声称「为测试保留」却无任何测试读取的门面。
- 移除恒真分支、被包含的正则分支、无调用方传入的参数，以及不可达的兜底抛出。
- 移除样式表与 CSS-in-JS 中的装饰性分节横幅；原有 hygiene 规则只覆盖 `//` 形式，现已扩展到 `/* */` 并补上测试。

### Chore

- 版本号升级至 `5.5.0`。

## v5.4.0 - 2026-09-04

### Models

- **多渠道默认模型与思考适配全面更新**：
    - OpenAI 官方渠道：默认模型升级为 `gpt-5.6-terra`，默认列表更新为 `gpt-5.6-terra, gpt-5.6-sol, gpt-5.6-luna, gpt-6-astra`。
    - Anthropic 渠道：默认模型升级为 `claude-sonnet-5`，全系更新至 Generation 5（`claude-opus-5`, `claude-fable-5-1`），并适配 Claude 5 Adaptive Thinking 自适应思考协议。
    - OpenRouter 渠道：默认模型升级为 `openai/gpt-5.6-terra`，模型列表更新为 `openai/gpt-5.6-terra, anthropic/claude-sonnet-5, google/gemini-3.1-pro, deepseek/deepseek-v4-flash`。
    - 智谱 AI 渠道：全面升级至 GLM-5 系列（`glm-5.3, glm-5.2, glm-5.1, glm-5`），默认模型 `glm-5.3`。
    - 通义千问渠道：纳入 Qwen 3.8 系列（`qwen3.8-max, qwen3.8-flash-next`），默认模型 `qwen3.8-max`。
    - 官方 API 渠道：Pro 模型去除 `-preview` 预览后缀，统一映射规范 ID `gemini-3.1-pro`。

### Reliability

- 请求超时收口：上传（60s）、TTS（30s）加整体超时；SSE 流加 120s 空闲超时，stall 不再永久挂起。
- 四家 provider 统一 finish/stop reason：截断与内容拦截转显式错误，不再把空回复当成功写入历史。
- 附件上限：单次最多 10 个、单文件 20MB，超限发送前即失败并提示。
- 启动队列：flush 失败重试一次后留痕；移除重复 Markdown 初始化。

### Performance

- 流式渲染加守卫跳过：无公式/无代码块的消息每 token 省掉 KaTeX 扫描与 artifact 全树扫描（同步语义不变）。
- Graphviz 预览缓存 LRU（30 项）；消息删除/清空时释放 Live Artifact 监听器与 iframe。
- Web 流读取器全路径释放；取消窗口按会话隔离。

### Security

- `sidePanelTabId` 交叉校验：带 tab 的发送方只能作用于自身 tab，声称其他 tab 的请求被纠正。

### Chore

- 版本号升级至 `5.4.0`。

## v5.3.0 - 2026-09-03

### Models

- **Gemini 3.8 Flash 适配**：全面上线 Google 官方最新首选模型 **Gemini 3.8 Flash**。
    - Web 逆向免 Key 渠道：默认 Flash 模型标签升级为 `3.8 Flash`（哈希 `56fdd199312815e2`），新增 `gemini-3.8-flash` 别名映射，向后兼容 `gemini-3.7-flash`。
    - 官方 API 渠道：默认模型更新为 `gemini-3.8-flash`，默认模型列表更新为 `gemini-3.8-flash, gemini-3.5-flash-lite, gemini-3.1-pro-preview`。

### UI & Style

- **复刻 AMC-WebUI 发送按钮**：
    - 采用紧凑尺寸 `36px × 36px`、全圆角 `border-radius: 9999px` 与 `translateY(-2px)` 微调居中。
    - 浅色模式背景 `#3964fe`（悬停 `#3358e0`），深色模式背景 `#679efe`（悬停 `#5a8de0`）。
    - 空输入状态保持底色并启用 `40%` 透明度（`opacity: 0.4`）。
    - 生成/停止状态采用实心危险红（浅色 `#dc2626` / 深色 `#7f1d1d`），移除多余外圈旋转动画。
    - 图标全面替换为 AMC 16×16 向上箭头（发送）与实心圆角方块（停止）。
- **界面设计语言统一与重构**：
    - 顶栏模型选择器改为药丸型（Pill）设计，优化下拉选择器宽度计算与响应式适配。
    - 历史会话恢复时抑制重复淡入动效，解决批量还原时的界面闪烁。
    - 修复动作卡片、Markdown 表格样式与 Token 变量层。

### Chore

- 版本号升级至 `5.3.0`。

## v5.2.4 - 2026-08-24

### Style

- **内容脚本暗色自适应**：新增 `--gnx-*` token 层（`styles/core.js`），`.toolbar` / `.ask-window` / `.image-btn` 全部接通 `prefers-color-scheme: dark` —— 悬浮面板、AI 菜单、markdown 正文/代码块/hljs 高亮在暗色系统下不再是刺眼纯白；浅色下工具条由永久黑改为白底描边，与页面融合。
- **统一三代蓝**：侧栏拖拽高亮 `var(--accent-color,#1a73e8)` → `var(--primary)`，面板芯片 `#e8f0fe/#d2e3fc` 与各处 `#0b57d0/#0842a0` 收敛为 `--gnx-primary/-hover/-chip` 单一来源。
- **一致性清理**：合并 `widget.js` 重复 `.btn` 块、删除 `footer.js` 重复 border 行、`transition: all` 改具体属性并补 easing、菜单项补 `:focus-visible` 焦点环、拖拽把手灰阶入 token、`.ai-tool-menu` 字体栈对齐 toolbar、hljs 增加暗色配色。
- **token 化**：`--radius-bubble`（用户气泡 16px 入册）、`--accent-gold`（星标金）、空态标题 `font-weight 650→600`（CJK 稳定）、提示字号 `12.5→13px`、消息容器 transition 对齐 `--ease-standard`。

### Chore

- 版本号 `5.2.3` → `5.2.4`。

## v5.2.3 - 2026-08-24

### Fixed

- **朗读用粤语**：`speech_reader` 之前 `utterance.lang = navigator.language` 且 Gemini `locale` 透传，导致 `zh-HK/yue/zh-MO` 系统直接读粤语。现含中文一律 `zh-CN`（普通话）、`hasHan` 文本检测、`pickMandarinVoice` 显式选 `zh-CN` 非粤语 voice（排除 粤语/Cantonese/Sin-ji/HK），Gemini 端同样 `resolveTtsLocale(text)`。

### Chore

- 版本号 `5.2.2` → `5.2.3`。

## v5.2.2 - 2026-08-24

### Fixed

- **朗读（TTS）总是报错**：`speech_reader` 此前 Gemini TTS 失败直接抛错（未登录/限流/自动播放被拦均显示“错误”）。现改为：失败自动回退到系统 `speechSynthesis`、预创建 `Audio` 保留用户手势、`NotAllowedError` 中文提示、`supported` 兼容 `globalThis/window`、 voices 就绪与 `onerror` 日志；`gemini_tts` 兼容 `)]}'` 前缀、`tts_handler` 追加 429/Session expired 可重试判断。

### Chore

- 版本号 `5.2.1` → `5.2.2`。

## v5.2.1 - 2026-08-24

### Fixed

- **并发/取消**：`session_manager` 改为按 `Map<key,AbortController>` 管理请求（`prompt` / `quickAsk:${tabId}`），`prompt_handler` / `quick_ask_handler` 透传 `abortKey` + `cancellableDelay`，避免切标签页/并发 QuickAsk 误取消及 `payload already prepared` 后的泄漏。
- **SSE 解析**：`services/providers/sse.js` 支持 `\r\n|\n|\r` 分割、`data:` 多行拼接、`event/id/retry/:comment`、`[DONE]`、`MAX_BUFFER 5MB`、尾部 flush、`AbortSignal` 透传并 `releaseLock`，Web/Official 流不再丢事件/泄漏 reader。
- **XSS/渲染**：`pipeline.js` 移除 `data:image/svg+xml` 放行、大小写不敏感属性校验、`data-*` 严格正则、SVG `viewBox` 白名单；`crop_global.js` 校验 `NaN/负数/0`、`scale∈[0.5,3]`、`MAX_PIXELS 16M`、base64 20MB 限长、10s 加载超时。
- **设置持久化**：`settings_store` 指针轮转加 `pointerRotationQueue` 串行化；`auth.js` 加 8s 超时、`ok` 校验、`Map` 去重并发、`data-index` 单引号兼容。
- **MCP 连接**：`sse_connection` / `websocket_connection` 加超时/正确清理 `endpointPromise` 与 `fetch` 定时器；`handshake` 指数退避 `150*2^i+jitter`、首错保留、4xx 快速失败。
- **工具链**：`tool_loop` 修复 `batchId` 碰撞（`counter+random`）、多工具 `appendRawMessages` 全量落盘、`browserControl` 快照失败显式提示；`tool_executor` `statusKey` 加随机避免 SW 重启重复；`content` 侧 `page_guard`/`selection`/`blacklist`/`shortcuts`/`messages` 修复静态/缓存/最小化负载等问题。
- **UI**：对齐 Cherry Studio/AMC 图标与聊天气泡样式，修复工具栏 tooltip 与侧栏生成态卡死清理。

### Chore

- 版本号 `5.2.0` → `5.2.1`（`package.json` / `manifest.json` / `package-lock.json`）。

## v5.2.0 - 2026-08-22

### Models

- Removed **Gemini 3.6 Flash** (`fbb127bbb056c959`) from Web model catalog; default now **3.7 Flash** (`56fdd199312815e2`) with `legacyMode: 2` and extended capabilities, `DEFAULT_STORED_GEMINI_MODEL` updated and `DEFAULT_OFFICIAL_MODELS` now `gemini-3.7-flash, gemini-3.5-flash-lite, gemini-3.1-pro-preview`; removed `gemini-3-flash-thinking` alias and its thinking check.

### UI

- Aligned toolbar **Generate Image** icon to Cherry Studio `lucide Image` (`m21 15-3.086-3.086...`).
- Aligned **Live Artifacts** icon to AMC-WebUI `Wand2/WandSparkles` (`m21.64 3.64...`).
- Aligned **Explain** icon to AMC `FileQuestion` (`M12 17h.01 / M15 2H6... / M9.1 9a3...`).
- Aligned **New Chat** icon to AMC/Cherry Studio `IconNewChat` (bubble + plus `M13 4H6a2...` with `scale(1.1)`).
- Added **quick hover tooltip** for toolbar buttons: custom `data-tooltip` appears in 0.12s centered above button, suppressing native delayed `title` via `WidgetView.initTooltips`.

## v5.1.0 - 2026-07-22

### Models

- Updated reverse Gemini Web model catalog for the 2026-07-21 GA lineup: default **3.6 Flash** (`fbb127bbb056c959`), **3.5 Flash-Lite** (`cf41b0e0dd7d53e5`), and **3.1 Pro** (`e6fa609c3fa255c0`). Removed **3.5 Flash** and legacy **3.1 Flash-Lite**.
- Updated Official API defaults to `gemini-3.6-flash`, `gemini-3.5-flash-lite`, and `gemini-3.1-pro-preview`. Dropped `gemini-3-flash` / `gemini-3-flash-preview` aliases.

### Removed

- Removed the experimental **Browser MCP server** surface (`mcp-server/`, `npm run mcp:http`, extension `browser_mcp` RPC bridge). Side-panel browser control remains internal (`ControlManager`); external MCP **client** settings for third-party tools are unchanged.

## v5.0.24 - 2026-07-17

### 侧栏可用性

- 修复 sandbox 启动失败 `Cannot read properties of undefined (reading 'local')`：`updateImageTools` 不再调用 `chrome.storage`（sandbox 无 chrome API）；补齐 `RESTORE_IMAGE_TOOLS_BLACKLIST`；恢复消息 dispatch 失败不中断启动。
- 修复侧栏大量按钮无响应：Vite `base: './'` + 打包把 HTML `/assets/` 改为相对路径，避免 sandbox 动态模块加载失败导致事件未绑定；骨架层默认 `pointer-events: none`。
- 修复发送卡住：`forceClearGenerating` / 卡住后带正文再发；普通对话 watchdog 90s；SW 启动广播 `SERVICE_WORKER_STARTED` 清除僵尸生成态。
- 生成态与 watchdog 改为 idle-only 清理（超时取消）；中间 agent 消息可展示；工具披露图标与控制按钮对齐。

### 浏览器控制与 Web

- **新标签页跟随**：`target=_blank` / 下载页等 opener 关联标签自动切换控制权；attach 失败回滚；`run_steps` 切换后刷新快照，避免 SERP 点击后仍停在搜索页空转。
- **下载观测**：新增 `list_downloads` / `wait_for_download`（lookback 感知 `ignoreExisting`），manifest 声明 `downloads` 权限。
- 中文「将/会/就」等叙述意图收紧；模型只口述不发工具 JSON 时 nudge 一次。
- a11y 快照隐藏扩展自有 UI（光标、overlay、工具栏、YouTube 摘要等）。
- 缩短浏览器控制 system preamble：硬规则前置（必须发工具 JSON、禁止纯计划回复），压缩策略与工具目录。
- UID 过期：导航 `reset` 递增版本号；`getObjectIdFromUid` 自动 re-snapshot 并重试；`run_steps` / tool loop 失败附带恢复快照。
- Web 空响应：分类提示 + buffer 样本；stream 错误优先暴露；终端错误写入历史，避免只剩用户消息。
- Keep-Alive：连续网络失败降噪日志；429 加大退避。

### 本地调试桥

- 可读完整使用记录：`GET /sessions`、`/sessions/:id`、`/records`、`/groups`、`/storage/keys` 与对应 RPC；附件 data URL 默认脱敏。说明见 `docs/local-debug-bridge.md`。

## v5.0.19 - 2026-07-15

- 修复侧边栏「点发送没反应」：生成态卡住时不再静默吞掉点击；`BACKGROUND_REQUEST_ERROR` 会清 loading；空内容发送给出状态提示；发送按钮空态改为可点反馈（`is-empty`）而不是 `disabled` 完全无事件。
- 增加 3 分钟生成 watchdog、sandbox 启动失败可见错误，以及 SEND_PROMPT 全链路 console 日志（可经本地 debug bridge 实时观察）。

## v5.0.18 - 2026-07-15

- 新增**本地调试桥**（Local Debug Bridge）：Native Messaging Host 在扩展连接时于 `http://127.0.0.1:17321` 暴露 HTTP/SSE，本地工具可实时拉取日志与状态（Chrome MV3 扩展本身无法监听 TCP）。
- Host API：`GET /health`、`GET /logs`、`GET /logs/stream`（SSE）、`GET /status`、`POST /rpc`；可选 `GEMINI_NEXUS_BRIDGE_TOKEN`；非 loopback 绑定强制要求 token。
- `NativeLoggerSink` 支持双向 RPC（`ping` / `get_logs` / `get_status`），启用时立即 `connectNative` 以保持 bridge 存活；说明见 `docs/local-debug-bridge.md`。

## v5.0.17 - 2026-07-15

- 修复侧边栏 sandbox 回传目标源错误：manifest sandbox 页为 opaque origin。此前安全加固误用 `chrome.runtime.getURL('')` 作为 `postMessage` targetOrigin，消息被静默丢弃，侧边栏一直转圈/无 AI 正文（浏览器控制任务仍可在后台执行）；`postMessage(..., 'null')` 在 Chrome 会抛 `Invalid target origin 'null'`。现改回对 sandbox `contentWindow` 使用 `'*'`（只投递到该 iframe，不是广播），并补充 frame 回归测试。

## v5.0.16 - 2026-07-13

- 修复悬浮弹窗（划词 / 快速提问）Markdown 不渲染：语言偏好异步恢复后会重建工具栏 UI，却未重建 sandbox 渲染 bridge，导致结果以原始 Markdown 文本显示；现在每次重建都会重新创建 bridge。
- 悬浮窗 renderer 模式改为等待 `marked` 真正加载完成（不再吃 sidepanel 的 5 秒软超时），bridge 不可用时安全转义为纯文本，并补充 bridge / loader 回归测试。
- 修复侧边栏发送路径上的鉴权与上下文误重置：避免每次发送都 `RESET_CONTEXT` 与多账号轮换，keep-alive 过期时清理内存中的 auth，并收紧晚到回复的 stream 清理、MCP 工具匹配与 debugger 挂起时的 detach。
- 恢复页面上下文按钮相关 CSS；修正 native logger 安装脚本的扩展 ID 推导（32 位 a-p）与绝对 Node shebang，unpacked 开发环境默认开启 native 日志。

## v5.0.15 - 2026-07-11

- 新增浏览器控制复合工具 `run_steps`：把确定的、无分支的多步操作序列（如 导航→等待→点击、填表→提交）压成一次工具调用，减少 agent 循环往返与 2–4 秒/轮的限流延迟。顺序复用已有 22 个原子动作（遮挡检测、JS 回退、导航等待全继承），≤8 步，任一步失败即停并报出失败步骤，末尾默认返回一次快照。
- 安全约束：标签页切换工具（`new_page`/`close_page`/`select_page`）仅允许作为 `run_steps` 的最后一步（中间切标签页会让后续步骤静默打在旧标签页上）；`run_steps` 不可嵌套自身。
- 抽取 `ToolDispatcher.TOOL_METHOD_MAP` 共享常量，`dispatch` 与 `run_steps` 复用同一张 tool→method 映射，避免两处路由漂移。
- 修复 `chrome.runtime.onSuspend` 注册错误：原写法 `onSuspend?.(cb)` 把 Event 对象当函数调用，抛 `TypeError`，导致 SW 挂起前的 debugger 清理从未生效（受控标签页会卡在"正在调试"infobar 上，重启后无恢复路径）。改为 `onSuspend?.addListener?.(cb)`。

## v5.0.14 - 2026-06-23

- 修复高刷新率（120Hz/144Hz）屏幕上 AI 光标动画偏快的问题：将帧步进对齐到 Browser Control Bridge 的真实 `elapsed` 逻辑（仅首帧补一个名义帧，其余按真实 delta 推进），使光标运动与墙钟时间同步，不再随刷新率成倍加快。
- 经逐参数核对，光标的视觉外观与运动参数（尺寸、旋转、辉光、弹簧 response/damping、贝塞尔弧线、思考摆动等）已与 Browser Control Bridge 完全等价，本次仅修复移植时丢失的这一处帧步进分支。

## v5.0.13 - 2026-06-17

- 为浏览器控制的点击、悬停、填表、上传等交互操作新增 AI 光标可视化，移植自 Browser Control Bridge 的弹簧物理与贝塞尔弧线运动引擎，含蓝色辉光指针与到达后的“思考”摆动。
- 光标覆盖层按需经 `chrome.scripting` 注入受控标签页，动画到达后回传并 fail-open 等待，detach、切换标签或页面导航时自动隐藏与清理，绝不阻塞实际操作。
- 同步扩展打包流程与 manifest `web_accessible_resources` 以纳入光标脚本与图片资源，并为按需注入脚本补充 manifest 回归测试例外。

## v5.0.12 - 2026-06-07

- 替换 Gemini 去水印实现，接入 `gemini-watermark-remover-extension` 的 GWR 主世界脚本与处理 runtime。
- 移除旧的 Nexus 采样遮盖去水印链路，改用 GWR bridge 代理状态读取和跨域图片请求。
- 同步 Gemini 与 business Gemini 页面注入、扩展打包和生成图片去水印处理，并补充对应回归测试。

## v5.0.11 - 2026-06-02

- 新增页面级快捷键桥接与后台转发，支持顶部页面和 iframe 内触发快速提问、区域 OCR 等页面快捷命令。
- 将快速提问（悬浮）默认快捷键调整为 `Alt+Q` / macOS `Option+Q`，并迁移旧默认 `Ctrl+Q` 配置。
- 修复 macOS Option 组合键录入时显示特殊字符的问题，设置页现在按物理键位显示 `Alt+Q`。
- 改进侧边栏作用域、保活、菜单和内容脚本注入相关流程，并补充页面快捷键、设置恢复和扩展打包回归测试。

## v5.0.10 - 2026-05-28

- 新增划词朗读 Gemini Web TTS，逆向接入 Gemini 网页“听回复”的 `XqA3Ic` GetTts RPC，返回 Ogg 音频并在内容脚本中播放。
- 为 TTS 请求增加 Gemini Web auth 上下文复用、未登录识别和一次刷新重试，保留浏览器原生 speech synthesis 兜底。
- 重新打包扩展，并将本次浏览器控制、专门 API 渠道和 TTS 集成整理为补丁版发布。

## v5.0.9 - 2026-05-27

- 优化浏览器控制链路，增强快照 UID 稳定性、导航后的缓存清理、弹窗检测提示和动作后的等待逻辑。
- 改进表单自动化，`fill` / `fill_form` 现在能更可靠处理 checkbox、radio 和 switch 类型控件。
- 优化工具调用过程显示，工具状态使用唯一调用键并记录耗时，避免连续同名工具调用互相覆盖。
- 为工具调用过程卡片增加动作图标并修正卡片对齐位置，覆盖浏览器控制动作、常见 MCP 工具关键词和未知工具兜底显示。
- 新增 OpenAI 官方、DeepSeek、Anthropic、智谱专门 API 渠道，保留 OpenAI Compatible 通用渠道，同时为 Claude Messages、DeepSeek reasoning、GLM thinking 和 OpenAI Responses 提供专门适配。
- 新增 OpenRouter 与通义 / DashScope 专门 API 渠道，OpenRouter 可从 `/models` 刷新模型列表，并支持 provider routing JSON、OpenRouter `reasoning` 参数和 DashScope `enable_thinking` / VL 模型请求。
- 补充浏览器控制、工具调用状态和工具卡片渲染相关回归测试。

## v5.0.8 - 2026-05-26

- 新增页面与选中文本朗读能力，扩展内容工具栏的语音阅读入口与回归测试覆盖。
- 增强 Gemini Web 工作流，支持临时对话开关、更新 Web 模型目录，并加入 Gemini Web 逆向契约文档与漂移检查脚本。
- 优化侧边栏、设置页和数据管理体验，保存设置时会给出明确反馈，并补充 YouTube 总结、页面上下文、截图/浏览器控制等工作流支撑。
- 拆分后台 UI、会话和控制相关模块，补强工具栏图标、图片识别、侧边栏状态和扩展打包的结构化测试。

## v5.0.7 - 2026-05-24

- 修复 Gemini Web 上传图片后直接要求修改图片时，生成/编辑结果被误判为上传图回显并被隐藏的问题。
- 优化 Web 图片结果过滤逻辑，保留 `/gg-dl/`、图片生成占位符和明确修图意图返回的生成图片，同时继续过滤普通图片分析里的上传图回显。
- 让侧边栏左上角品牌区域点击时等同于收起侧边栏，并补充对应模板与交互回归测试。

## v5.0.6 - 2026-05-24

- 优化侧边栏交互，补齐 AMC 风格键盘焦点、按时间分组的历史记录、折叠态最近聊天弹层和侧边栏图标一致性。
- 改进聊天输入与模型选择体验，新增 Web Thinking 控制并完善相关状态恢复。
- 新增会话导出、数据管理和 artifact 预览/渲染链路，扩展生成内容与附件的导出覆盖。
- 强化 Web 渠道、设置桥接、窗口动作和侧边栏状态同步的回归测试。

## v5.0.5 - 2026-05-23

- 优化设置页和工具栏结构，补充独立设置入口、帮助按钮和图标相关测试。
- 改进 MCP 连接与工具配置管理，增强连接状态、工具列表和设置保存的回归覆盖。
- 完善项目发布、代码卫生和结构检查脚本，补充 GitHub 模板、Dependabot 与发布工作流维护配置。

## v5.0.4 - 2026-05-16

- 修复 Ask 窗口尺寸保存依赖 `chrome.storage.local` 时缺少存储 API 会中断窗口显示的问题。
- Ask 窗口显示时会安全恢复已保存尺寸，并在当前视口范围内限制最大宽高。
- 补充 Ask 窗口尺寸保存、恢复和存储不可用场景的回归测试。

## v5.0.3 - 2026-05-11

- 修复工具调用协议 JSON 在流式输出中被短暂渲染成普通代码块的问题，已确认的工具调用内容会交给工具信息框展示。
- 修复相邻或异常 fenced JSON 工具调用残片残留在最终正文中的问题，避免出现多余代码块和复制按钮。
- 修复空 fenced code block 仍渲染代码块外壳和复制按钮的问题。
- 修复 OpenAI 兼容渠道模型切换不会独立记住的问题，现在 OpenAI 当前模型选择会与 Gemini/Web 模型选择分开保存。
- 同步侧边栏和内容工具栏的 OpenAI 模型恢复逻辑，切换渠道或重新打开后会优先恢复 OpenAI 专属选择。
- 补充工具调用文本解析、流式显示、空代码块、OpenAI 模型持久化和侧边栏 iframe URL 相关回归测试。

## v5.0.2 - 2026-05-09

- 修复多标签页侧边栏归属问题，标签页级侧边栏会保持自己的 owner tab，不再跟随浏览器当前激活标签页变化。
- 修复非当前标签页侧边栏发送消息和接收回复时的 tab 过滤问题，避免多个侧边栏之间串会话或收不到最终回复。
- 优化侧边栏打开和关闭性能，减少开合过程中的同步焦点、重绘和 resize 抖动。
- 优化生成过程中的滚动体验，正文流式输出会在用户停留底部时持续跟随最新内容，用户主动上滑后不再强制拉回底部。
- 修复生成完成后存储刷新重建当前会话导致滚动位置跳回回复开头的问题。
- 补充侧边栏归属、存储刷新滚动恢复、流式 sticky-to-bottom 和侧边栏渲染性能相关回归测试。

## v5.0.1 - 2026-05-08

- 修复 MCP 和 Gemini 原生工具调用的展示与恢复问题，工具调用现在会以折叠卡片展示，并保留工具名、状态、调用参数、输出和多工具调用顺序。
- 修复上下文压缩和最近历史裁剪会把工具输出当作用户轮次计数的问题，现在只统计真实用户请求，并统一默认最近轮次保留配置。
- 修复侧边栏空白会话被持久化的问题，未发送第一条消息前保持为草稿状态，发送后再创建真实历史会话。
- 补充核心聊天链路回归测试，覆盖侧边栏会话状态、Gemini 解析、工具调用、官方接口响应和上下文管理。
- 修复工具调用卡片和思考状态行相邻显示时上下间距不一致的问题，统一普通消息、工具调用和思考状态之间的垂直节奏。

## v5.0.0 - 2026-05-07

- OpenAI 兼容 API 新增 Responses API 开关，默认继续使用 Chat Completions，也可以按需切换到 Responses API。
- OpenAI 兼容 API 新增联网搜索开关，会根据当前接口自动使用对应的联网能力：Chat Completions 使用 `web_search_options`，Responses API 使用 `web_search`。
- OpenAI 官方推理模型现在支持显示 reasoning summary，并优化了思考过程的实时耗时、最终耗时和历史恢复显示。
- 生成中的会话可以在后台继续运行；切换到其他历史会话不会中断生成，切回后可继续看到实时输出。
- 历史会话列表会标记正在生成的会话，方便在多个会话之间切换时识别后台任务。
- 优化联网搜索来源展示，减少正文里的重复裸链接，让来源以更轻量的形式显示。
- 设置页操作按钮移动到顶部栏，保存和恢复默认不再需要滚动到底部。

## v4.2.20 - 2026-05-02

- 修复思考完成耗时包含完整回复生成时间的问题，现在只统计思考阶段。
- 修复正式回复开始后思考区域未立即自动折叠的问题。
- 修复回复继续生成时手动展开思考区域会被后续流式更新反复折叠的问题。

## v4.2.19 - 2026-04-29

- 优化思考过程展示效果，生成过程中自动展开并实时更新，生成完成后自动折叠。
- 思考完成态新增耗时显示，并补充中英文状态文案与展开/收起可访问性标签。
- 将思考内容改为轻量折叠区域样式，弱化边框卡片感并保留手动展开查看。

## v4.2.18 - 2026-04-28

- 为 OpenAI 兼容 API 渠道新增独立 Thinking Level 设置，可选择 minimal、low、medium、high。
- OpenAI 兼容 API 请求会将所选思考强度作为 `reasoning_effort` 发送，并与 Gemini API 的 Thinking Level 设置分开保存。
- 上下文摘要压缩请求同步使用 OpenAI 渠道的 Thinking Level 设置，保持普通聊天和压缩链路一致。

## v4.2.17 - 2026-04-28

- 修复 API 渠道上下文自动压缩后仍携带完整历史导致下一轮重复触发压缩的问题。
- 将压缩后的上下文作为隐藏的 API 历史消息持续复用，并在达到阈值后重新压缩为新的隐藏上下文。
- 修复重新打开会话后上下文压缩提示未恢复的问题。
- 避免当前用户消息同时作为历史消息和当前提示重复发送给 API。

## v4.2.16 - 2026-04-27

- 新增上下文管理功能，API 渠道默认使用摘要压缩长会话，并可切换为最近 N 轮裁剪。
- 新增上下文压缩状态提示，压缩完成或失败时在聊天记录中给出明确反馈。
- 优化设置页布局，将通用、外观、快捷键和上下文管理区域统一为一致的设置面板样式。
- 更新 README 中当前版本的功能说明，并移除赞助相关内容。

## v4.2.15 - 2026-04-27

- 新增历史用户消息编辑功能，支持从编辑位置截断后续消息并重新继续对话。
- 历史消息编辑仅在 Gemini API 和 OpenAI 兼容 API 渠道启用，Gemini Web 渠道保持禁用以避免不可靠的分支回放。
- 优化侧边栏编辑交互，编辑按钮与复制按钮纵向排列，编辑框样式对齐底部输入区域。
- 修复扩展运行或更新后右键菜单重复注册导致的 duplicate id 报错。
- 内联早期主题和语言初始化逻辑，移除 Vite 关于非 module 脚本的构建提示。
