import { describe, expect, it } from 'vitest';
import { formatErrorText, localizeErrorMessage } from './errors.js';

describe('provider error localization', () => {
    it.each([
        ['API Key is missing.', '未填写 API Key。'],
        ['API Key is missing. Please check settings.', '未填写 API Key，请检查设置。'],
        ['Base URL is missing.', '未填写 Base URL。'],
        ['Model ID is missing.', '未填写模型 ID。'],
        ['Network Error: 502 Bad Gateway', '网络错误：502 Bad Gateway'],
        ['fetch failed', '网络请求失败。'],
        ['Empty response: the provider returned no text.', '空响应：服务商没有返回任何文本。'],
        ['SSE stream stalled: no data for 12000ms', 'SSE 流停滞：12000 毫秒内没有收到数据。'],
        ['SSE buffer overflow', 'SSE 缓冲区溢出。'],
        ['API Error (401): invalid key', 'API 错误 (401)：invalid key'],
        ['Missing Gemini Web auth token: atValue', '缺少 Gemini Web 登录令牌：atValue'],
        ['Browser control is already active in another panel.', '浏览器控制已在另一个面板中启用。'],
        [
            "Tool 'read_page' not found in any enabled MCP server.",
            '在任何已启用的 MCP 服务器中都找不到工具 “read_page”。',
        ],
        ['Server URL is empty', '服务器地址为空。'],
    ])('translates %j', (message, expected) => {
        expect(localizeErrorMessage(message, 'zh')).toBe(expected);
    });

    it('leaves English text untouched for the English UI', () => {
        expect(localizeErrorMessage('API Key is missing.', 'en')).toBe('API Key is missing.');
    });

    it('keeps unknown messages and non-strings intact', () => {
        expect(localizeErrorMessage('Something unexpected happened.', 'zh')).toBe(
            'Something unexpected happened.'
        );
        expect(localizeErrorMessage(undefined, 'zh')).toBeUndefined();
    });

    it('formats the error prefix per language', () => {
        expect(formatErrorText('API Key is missing.', 'zh')).toBe('错误：未填写 API Key。');
        expect(formatErrorText('API Key is missing.', 'en')).toBe('Error: API Key is missing.');
    });
});
