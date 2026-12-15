// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindAppEvents } from './events.js';
import { sendToBackground } from '../../shared/messaging/index.js';
import { LIVE_ARTIFACT_FOLLOWUP_EVENT } from '../core/live_artifacts.js';

vi.mock('../../shared/messaging/index.js', () => ({
    sendToBackground: vi.fn(),
}));

function installFooterDom() {
    document.body.innerHTML = `
        <button id="new-chat-header-btn"></button>
        <button id="tab-switcher-btn"></button>
        <button id="open-full-page-btn"></button>
        <div class="tools-container">
            <div class="tools-primary" id="tools-row">
                <button id="page-context-btn" class="tool-toggle" aria-pressed="false"></button>
                <button id="browser-control-btn" class="tool-toggle" aria-pressed="false"></button>
                <button id="live-artifacts-btn" class="tool-toggle" aria-pressed="false"></button>
            </div>
            <button id="quote-btn"></button>
            <div class="capture-dropdown" id="capture-dropdown">
                <button id="capture-menu-btn" aria-expanded="false"></button>
                <div id="capture-menu" hidden>
                    <button id="ocr-btn"></button>
                    <button id="screenshot-translate-btn"></button>
                    <button id="snip-btn"></button>
                    <button id="screen-capture-btn"></button>
                </div>
            </div>
        </div>
        <div class="model-select-wrapper">
            <select id="model-select" class="model-native-select">
                <option value="a">Gemini A Preview</option>
                <option value="b">Gemini B Preview</option>
            </select>
            <button id="model-picker-trigger" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="model-picker-listbox">
                <span class="model-picker-current"></span>
            </button>
            <div id="model-picker-menu" hidden>
                <div id="model-picker-listbox" role="listbox"></div>
            </div>
        </div>
        <textarea id="prompt"></textarea>
        <button id="send"></button>
    `;
}

describe('app events', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        installFooterDom();
        window.parent.postMessage = vi.fn();
        window.requestAnimationFrame = (callback) => {
            callback();
            return 1;
        };
    });

    afterEach(() => {
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
    });

    it('shares the theme setting and opens keyboard shortcuts without clearing the prompt', () => {
        document.body.insertAdjacentHTML(
            'beforeend',
            `<div class="theme-switch"><button data-appearance="dark"><span>Dark</span></button></div>
            <select id="theme-select"><option>system</option><option>dark</option></select>
            <button id="shortcuts-btn"></button><button id="settings-tab-shortcuts"></button>`
        );
        const inputFn = document.getElementById('prompt');
        inputFn.value = 'draft';
        const open = vi.fn();
        bindAppEvents({}, { inputFn, settings: { open } });
        const theme = document.getElementById('theme-select');
        const change = vi.fn();
        theme.addEventListener('change', change);
        document.querySelector('[data-appearance] span').click();
        expect(theme.value).toBe('dark');
        expect(change).toHaveBeenCalledOnce();
        document.getElementById('shortcuts-btn').click();
        expect(open).toHaveBeenCalledOnce();
        expect(document.activeElement.id).toBe('settings-tab-shortcuts');
        expect(inputFn.value).toBe('draft');
    });

    it('requests the independent screen-capture mode from the parent bridge', () => {
        const app = {
            handleNewChat: vi.fn(),
            handleTabSwitcher: vi.fn(),
            toggleBrowserControl: vi.fn(),
            setCaptureMode: vi.fn((mode) => 'request-' + mode),
            togglePageContext: vi.fn(),
            handleModelChange: vi.fn(),
            handleSendMessage: vi.fn(),
            isGenerating: false,
        };
        const ui = {
            inputFn: document.getElementById('prompt'),
            updateStatus: vi.fn(),
        };

        bindAppEvents(app, ui);
        document.getElementById('screen-capture-btn').click();

        expect(app.setCaptureMode).toHaveBeenCalledWith('screen_capture');
        expect(window.parent.postMessage).toHaveBeenCalledWith(
            { action: 'REQUEST_SCREEN_CAPTURE', payload: { requestId: 'request-screen_capture' } },
            '*'
        );
        expect(ui.updateStatus).toHaveBeenCalledWith('Choose a screen or window to capture...');
        document.getElementById('ocr-btn').click();
        expect(sendToBackground).toHaveBeenCalledWith({
            action: 'INITIATE_CAPTURE',
            mode: 'ocr',
            source: 'sidepanel',
            requestId: 'request-ocr',
        });
    });

    it('opens settings in a standalone extension page', () => {
        const app = {
            handleNewChat: vi.fn(),
            handleTabSwitcher: vi.fn(),
            toggleBrowserControl: vi.fn(),
            setCaptureMode: vi.fn(),
            togglePageContext: vi.fn(),
            handleModelChange: vi.fn(),
            handleSendMessage: vi.fn(),
            isGenerating: false,
        };
        const ui = {
            inputFn: document.getElementById('prompt'),
            updateStatus: vi.fn(),
        };

        document.body.insertAdjacentHTML('beforeend', '<button id="settings-btn"></button>');
        bindAppEvents(app, ui);
        document.getElementById('settings-btn').click();

        expect(window.parent.postMessage).toHaveBeenCalledWith(
            { action: 'OPEN_SETTINGS_PAGE' },
            '*'
        );
    });

    it('opens settings from the collapsed sidebar rail', () => {
        const app = {
            handleNewChat: vi.fn(),
            handleTabSwitcher: vi.fn(),
            toggleBrowserControl: vi.fn(),
            setCaptureMode: vi.fn(),
            togglePageContext: vi.fn(),
            handleModelChange: vi.fn(),
            handleSendMessage: vi.fn(),
            isGenerating: false,
        };
        const ui = {
            inputFn: document.getElementById('prompt'),
            updateStatus: vi.fn(),
        };

        document.body.insertAdjacentHTML(
            'beforeend',
            '<button id="collapsed-settings-btn"></button>'
        );
        bindAppEvents(app, ui);
        document.getElementById('collapsed-settings-btn').click();

        expect(window.parent.postMessage).toHaveBeenCalledWith(
            { action: 'OPEN_SETTINGS_PAGE' },
            '*'
        );
    });

    it('starts a new chat from the panel header', () => {
        const app = {
            handleNewChat: vi.fn(),
            handleTabSwitcher: vi.fn(),
            toggleBrowserControl: vi.fn(),
            setCaptureMode: vi.fn(),
            togglePageContext: vi.fn(),
            handleModelChange: vi.fn(),
            handleSendMessage: vi.fn(),
            isGenerating: false,
        };
        const ui = {
            inputFn: document.getElementById('prompt'),
            updateStatus: vi.fn(),
        };

        bindAppEvents(app, ui);
        document.getElementById('new-chat-header-btn').click();

        expect(app.handleNewChat).toHaveBeenCalledTimes(1);
    });

    it('starts a new chat from the sidebar action row', () => {
        const app = {
            handleNewChat: vi.fn(),
            handleTabSwitcher: vi.fn(),
            toggleBrowserControl: vi.fn(),
            setCaptureMode: vi.fn(),
            togglePageContext: vi.fn(),
            handleModelChange: vi.fn(),
            handleSendMessage: vi.fn(),
            isGenerating: false,
        };
        const ui = {
            inputFn: document.getElementById('prompt'),
            updateStatus: vi.fn(),
        };

        document.body.insertAdjacentHTML(
            'beforeend',
            '<button id="new-chat-sidebar-btn"></button>'
        );

        bindAppEvents(app, ui);
        document.getElementById('new-chat-sidebar-btn').click();

        expect(app.handleNewChat).toHaveBeenCalledTimes(1);
    });

    it('starts a new chat from the collapsed sidebar rail', () => {
        const app = {
            handleNewChat: vi.fn(),
            handleTabSwitcher: vi.fn(),
            toggleBrowserControl: vi.fn(),
            setCaptureMode: vi.fn(),
            togglePageContext: vi.fn(),
            handleModelChange: vi.fn(),
            handleSendMessage: vi.fn(),
            isGenerating: false,
        };
        const ui = {
            inputFn: document.getElementById('prompt'),
            updateStatus: vi.fn(),
        };

        document.body.insertAdjacentHTML(
            'beforeend',
            '<button id="collapsed-new-chat-btn"></button>'
        );

        bindAppEvents(app, ui);
        document.getElementById('collapsed-new-chat-btn').click();

        expect(app.handleNewChat).toHaveBeenCalledTimes(1);
    });

    it('opens the capture menu without requiring horizontal scroll chrome', () => {
        const app = {
            handleNewChat: vi.fn(),
            handleTabSwitcher: vi.fn(),
            toggleBrowserControl: vi.fn(),
            setCaptureMode: vi.fn(),
            togglePageContext: vi.fn(),
            handleModelChange: vi.fn(),
            handleSendMessage: vi.fn(),
            isGenerating: false,
        };
        const ui = {
            inputFn: document.getElementById('prompt'),
            updateStatus: vi.fn(),
        };

        bindAppEvents(app, ui);
        const captureMenu = document.getElementById('capture-menu');
        expect(captureMenu.hidden).toBe(true);
        document.getElementById('capture-menu-btn').click();
        expect(captureMenu.hidden).toBe(false);
        expect(document.getElementById('capture-menu-btn').getAttribute('aria-expanded')).toBe(
            'true'
        );
    });

    it('selects models through the custom AMC-style model picker', () => {
        const app = {
            handleNewChat: vi.fn(),
            handleTabSwitcher: vi.fn(),
            toggleBrowserControl: vi.fn(),
            setCaptureMode: vi.fn(),
            togglePageContext: vi.fn(),
            handleModelChange: vi.fn(),
            handleSendMessage: vi.fn(),
            isGenerating: false,
        };
        const ui = {
            inputFn: document.getElementById('prompt'),
            updateStatus: vi.fn(),
        };

        bindAppEvents(app, ui);
        document.getElementById('model-picker-trigger').click();
        document.querySelectorAll('.model-picker-option')[1].click();

        expect(document.getElementById('model-select').value).toBe('b');
        expect(app.handleModelChange).toHaveBeenCalledWith('b');
        expect(document.querySelector('.model-picker-current').textContent).toBe('B');
    });

    it('toggles Live Artifacts mode from the tools row', () => {
        const app = {
            handleNewChat: vi.fn(),
            handleTabSwitcher: vi.fn(),
            toggleBrowserControl: vi.fn(),
            toggleLiveArtifacts: vi.fn(),
            setCaptureMode: vi.fn(),
            togglePageContext: vi.fn(),
            handleModelChange: vi.fn(),
            handleSendMessage: vi.fn(),
            isGenerating: false,
        };
        const ui = {
            inputFn: document.getElementById('prompt'),
            updateStatus: vi.fn(),
        };

        bindAppEvents(app, ui);
        document.getElementById('live-artifacts-btn').click();

        expect(app.toggleLiveArtifacts).toHaveBeenCalledTimes(1);
        expect(ui.inputFn).toBe(document.activeElement);
    });

    it('routes Live Artifact follow-up events to the app controller', () => {
        const app = {
            handleNewChat: vi.fn(),
            handleTabSwitcher: vi.fn(),
            toggleBrowserControl: vi.fn(),
            toggleLiveArtifacts: vi.fn(),
            handleLiveArtifactFollowUp: vi.fn(),
            setCaptureMode: vi.fn(),
            togglePageContext: vi.fn(),
            handleModelChange: vi.fn(),
            handleSendMessage: vi.fn(),
            isGenerating: false,
        };
        const ui = {
            inputFn: document.getElementById('prompt'),
            updateStatus: vi.fn(),
        };
        const detail = { instruction: 'Continue' };

        bindAppEvents(app, ui);
        window.dispatchEvent(new CustomEvent(LIVE_ARTIFACT_FOLLOWUP_EVENT, { detail }));

        expect(app.handleLiveArtifactFollowUp).toHaveBeenCalledWith(detail);
    });
});
