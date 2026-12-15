// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguagePreference } from '../core/i18n.js';
import { createCopyButton } from './copy_button.js';
import { copyToClipboard } from './clipboard.js';

vi.mock('./clipboard.js', () => ({
    copyToClipboard: vi.fn(),
}));

describe('copy button', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        setLanguagePreference('en');
    });

    it('reports a failed second copy and restores the original label', async () => {
        vi.useFakeTimers();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        copyToClipboard
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new Error('blocked'));
        setLanguagePreference('zh');
        const button = createCopyButton(() => 'hello');
        const icon = button.innerHTML;
        button.click();
        await Promise.resolve();
        button.click();
        await Promise.resolve();
        expect(button.title).toBe('复制失败');
        expect(button.getAttribute('aria-label')).toBe('复制失败');
        expect(button.textContent).not.toContain('已复制');
        vi.advanceTimersByTime(2000);
        expect(button.innerHTML).toBe(icon);
        expect(button.getAttribute('aria-label')).toBe('复制内容');
        expect(button.title).toBe('复制内容');
    });

    it('copies current text and briefly swaps to the check icon', async () => {
        vi.useFakeTimers();
        copyToClipboard.mockResolvedValue(undefined);
        setLanguagePreference('zh');

        const button = createCopyButton(() => 'copy me');
        const originalIcon = button.innerHTML;

        expect(button.title).toBe('复制内容');

        button.dispatchEvent(new Event('click'));
        await Promise.resolve();

        expect(copyToClipboard).toHaveBeenCalledWith('copy me');
        expect(button.innerHTML).not.toBe(originalIcon);
        expect(button.textContent).toContain('已复制');

        vi.advanceTimersByTime(2000);
        expect(button.innerHTML).toBe(originalIcon);
    });
});
