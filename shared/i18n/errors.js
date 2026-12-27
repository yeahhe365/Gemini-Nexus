// Translate well-known English provider/background error messages into the
// current UI language. Unknown messages are returned untouched so provider
// details are never lost.

const ZH_ERROR_RULES = Object.freeze([
    [/^Base URL is missing\.?$/, () => '未填写 Base URL。'],
    [/^API Key is missing\. Please check settings\.?$/, () => '未填写 API Key，请检查设置。'],
    [/^API Key is missing\.?$/, () => '未填写 API Key。'],
    [/^Model ID is missing\.?$/, () => '未填写模型 ID。'],
    [/^Response cancelled by the provider\.?$/, () => '服务商取消了本次响应。'],
    [
        /^Response incomplete(?::\s*(.*))?$/,
        (match, reason) => (reason ? `响应不完整：${reason}` : '响应不完整。'),
    ],
    [
        /^Response blocked: the request or response was flagged by content filters\. Please rephrase and retry\.$/,
        () => '响应被拦截：请求或回复被内容过滤规则标记，请调整措辞后重试。',
    ],
    [/^Prompt blocked:\s*(.*)$/, (match, reason) => `提示词被拦截：${reason}`],
    [
        /^Empty response: the provider returned no text\.?$/,
        () => '空响应：服务商没有返回任何文本。',
    ],
    [/^Empty response body: cannot read SSE stream$/, () => '响应体为空，无法读取 SSE 流。'],
    [
        /^SSE stream stalled: no data for (\d+)ms$/,
        (match, ms) => `SSE 流停滞：${ms} 毫秒内没有收到数据。`,
    ],
    [/^SSE buffer overflow$/, () => 'SSE 缓冲区溢出。'],
    [/^Incomplete API stream event\.?$/, () => 'API 流事件不完整。'],
    [
        /^Incomplete API stream: the connection closed before the reply finished\.?$/,
        () => 'API 流不完整：回复完成前连接已关闭。',
    ],
    [/^API stream failed\.?$/, () => 'API 流失败。'],
    [/^API Error \((\d+)\):\s*(.*)$/, (match, status, body) => `API 错误 (${status})：${body}`],
    [/^Network Error:\s*(.*)$/, (match, rest) => `网络错误：${rest}`],
    [/^(?:fetch failed|Failed to fetch)\.?$/, () => '网络请求失败。'],
    [
        /^No valid response found\. Check network\.?\s*(.*)$/,
        (match, rest) => `未找到有效响应，请检查网络。${rest ? ` ${rest}` : ''}`,
    ],
    [
        /^Missing Gemini Web auth token:\s*(.+)$/,
        (match, field) => `缺少 Gemini Web 登录令牌：${field}`,
    ],
    [
        /^Gemini Web request tokens unavailable for account (\d+):\s*(.*?)\. Please log in to gemini\.google\.com or refresh Gemini\.$/,
        (match, account, tokens) =>
            `账号 ${account} 的 Gemini Web 请求令牌不可用（${tokens}）。请登录 gemini.google.com 或刷新 Gemini。`,
    ],
    [
        /^Missing Gemini Web upload tokens\. Refresh Gemini Web authentication\.$/,
        () => '缺少 Gemini Web 上传令牌，请刷新 Gemini Web 登录状态。',
    ],
    [/^Gemini window did not open$/, () => 'Gemini 窗口未能打开。'],
    [/^Gemini document changed$/, () => 'Gemini 页面已发生变化。'],
    [
        /^History editing is not supported for Gemini Web Client\.?$/,
        () => 'Gemini Web 客户端不支持编辑历史消息。',
    ],
    [
        /^Browser control is already active in another panel\.?$/,
        () => '浏览器控制已在另一个面板中启用。',
    ],
    [/^Browser control is unavailable\.?$/, () => '浏览器控制不可用。'],
    [/^Browser control could not be enabled\.?$/, () => '无法启用浏览器控制。'],
    [
        /^Browser-control tool loop reached the maximum number of steps \((\d+)\) without a final answer\.$/,
        (match, steps) => `浏览器控制工具循环已达到最大步数（${steps}），未能得到最终回答。`,
    ],
    [
        /^Gemini Web Client currently supports image attachments only\. Remove non-image files \(([^)]*)\) or switch to Gemini Official API\.$/,
        (match, names) =>
            `Gemini Web 客户端目前只支持图片附件。请移除非图片文件（${names}），或改用 Gemini 官方 API。`,
    ],
    [
        /^(.+) supports image attachments only\. Remove non-image files or switch to Gemini Official\/Web\.$/,
        (match, provider) =>
            `${provider} 仅支持图片附件。请移除非图片文件，或改用 Gemini 官方 API / Gemini Web。`,
    ],
    [
        /^Unsupported Gemini Web model:\s*(.*?)\. Supported models:\s*(.*)$/,
        (match, model, models) => `不支持的 Gemini Web 模型：${model}。可用模型：${models}`,
    ],
    [
        /^Gemini TTS response did not contain a batch payload\.?$/,
        () => 'Gemini TTS 响应中没有批量数据。',
    ],
    [
        /^Gemini TTS batch payload is not valid JSON:\s*(.*)$/,
        (match, rest) => `Gemini TTS 批量数据不是有效的 JSON：${rest}`,
    ],
    [/^Gemini TTS batch payload is not an array\.?$/, () => 'Gemini TTS 批量数据格式不正确。'],
    [
        /^Gemini TTS response did not contain audio data\.?$/,
        () => 'Gemini TTS 响应中没有音频数据。',
    ],
    [
        /^Gemini TTS audio payload is not valid JSON:\s*(.*)$/,
        (match, rest) => `Gemini TTS 音频数据不是有效的 JSON：${rest}`,
    ],
    [/^Gemini TTS returned empty audio data\.?$/, () => 'Gemini TTS 返回了空音频数据。'],
    [/^No readable text found\.?$/, () => '没有找到可朗读的文本。'],
    [/^Gemini TTS network error:\s*(.*)$/, (match, rest) => `Gemini TTS 网络错误：${rest}`],
    [/^Failed to load image:\s*(.*)$/, (match, rest) => `图片加载失败：${rest}`],
    [/^Fetch failed:\s*(.*)$/, (match, rest) => `请求失败：${rest}`],
    [/^Compression returned an empty response\.?$/, () => '上下文压缩返回了空响应。'],
    [/^Server URL is empty$/, () => '服务器地址为空。'],
    [/^Server URL is invalid$/, () => '服务器地址无效。'],
    [/^Server URL must use http\(s\)$/, () => '服务器地址必须使用 http(s)。'],
    [/^MCP is not enabled or server URL is missing\.?$/, () => 'MCP 未启用或缺少服务器地址。'],
    [/^Server not found:\s*(.*)$/, (match, rest) => `未找到服务器：${rest}`],
    [/^Unsupported MCP transport:\s*(.*)$/, (match, rest) => `不支持的 MCP 传输方式：${rest}`],
    [
        /^MCP SSE connect failed \((\d+)\):\s*(.*)$/,
        (match, status, rest) => `MCP SSE 连接失败 (${status})：${rest}`,
    ],
    [/^Invalid MCP SSE URL$/, () => 'MCP SSE 地址无效。'],
    [/^Invalid MCP server URL$/, () => 'MCP 服务器地址无效。'],
    [/^Invalid Streamable HTTP URL$/, () => 'Streamable HTTP 地址无效。'],
    [/^MCP WebSocket not connected$/, () => 'MCP WebSocket 未连接。'],
    [/^MCP SSE not connected$/, () => 'MCP SSE 未连接。'],
    [/^MCP transport not connected$/, () => 'MCP 传输通道未连接。'],
    [/^MCP Streamable HTTP not connected$/, () => 'MCP Streamable HTTP 未连接。'],
    [
        /^MCP Streamable HTTP session expired during retry$/,
        () => 'MCP Streamable HTTP 会话在重试时已过期。',
    ],
    [
        /^Unsupported MCP protocol version:\s*(.*)$/,
        (match, rest) => `不支持的 MCP 协议版本：${rest}`,
    ],
    [/^Invalid tool ID format:\s*(.*)$/, (match, rest) => `工具 ID 格式无效：${rest}`],
    [
        /^Tool '(.+)' not found in any enabled MCP server\.?$/,
        (match, name) => `在任何已启用的 MCP 服务器中都找不到工具 “${name}”。`,
    ],
]);

/**
 * @param {string} message
 * @param {string} [language]
 * @returns {string}
 */
export function localizeErrorMessage(message, language = 'en') {
    if (typeof message !== 'string' || language !== 'zh') return message;
    const text = message.trim();
    if (!text) return message;
    for (const [pattern, replace] of ZH_ERROR_RULES) {
        if (pattern.test(text)) return text.replace(pattern, replace);
    }
    return message;
}

/**
 * Prefix an error with the localized "Error:" label.
 * @param {string} message
 * @param {string} [language]
 * @returns {string}
 */
export function formatErrorText(message, language = 'en') {
    const prefix = language === 'zh' ? '错误：' : 'Error: ';
    return prefix + localizeErrorMessage(message, language);
}
