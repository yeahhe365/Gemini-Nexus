import { renderMessageMath } from './math_placeholders.js';
import { transformMarkdown } from './pipeline.js';
import { cleanupLiveArtifacts, enhanceLiveArtifacts } from './artifacts.js';
import { escapeHtml } from '../../shared/utils/escape.js';
import { formatT, t } from '../core/i18n.js';
import { TemplateIcons } from '../ui/templates/icons.js';
import { createPrefixedId } from '../../shared/utils/index.js';
import { parseToolOutput } from './tool_output.js';

const TOOL_DISCLOSURE_PREFIX = 'tool-disclosure';
// Browser-control actions share the input "Control" button glyph (cursor-chat mask).
const BROWSER_CONTROL_TOOL_ICON = {
    id: 'browser-control',
    html: TemplateIcons.BROWSER_CONTROL,
};
const BROWSER_CONTROL_TOOL_NAMES = [
    'navigate_page',
    'new_page',
    'close_page',
    'list_pages',
    'select_page',
    'click',
    'hover',
    'fill',
    'fill_form',
    'press_key',
    'type_text',
    'attach_file',
    'take_snapshot',
    'take_screenshot',
    'wait_for',
    'wait_for_url',
    'wait_for_load_state',
    'wait_for_timeout',
    'list_downloads',
    'wait_for_download',
    'handle_dialog',
    'evaluate_script',
    'drag',
    'scroll',
    'run_steps',
];
const TOOL_ICON_BY_NAME = new Map(
    BROWSER_CONTROL_TOOL_NAMES.map((name) => [name, BROWSER_CONTROL_TOOL_ICON])
);
const TOOL_ICON_KEYWORDS = [
    { pattern: /(?:search|find|lookup|query|grep|rg)/i, id: 'search', html: TemplateIcons.SEARCH },
    {
        pattern: /(?:browser|page|tab|navigate|open|url|web)/i,
        id: 'page',
        html: TemplateIcons.BROWSER_TAB,
    },
    {
        pattern: /(?:screenshot|capture|image|vision|ocr)/i,
        id: 'capture',
        html: TemplateIcons.SCREEN_CAPTURE,
    },
    { pattern: /(?:keyboard|press|type|input)/i, id: 'keyboard', html: TemplateIcons.KEYBOARD },
    { pattern: /(?:file|attach|upload)/i, id: 'attach', html: TemplateIcons.PAPERCLIP },
    { pattern: /(?:download|export|save)/i, id: 'download', html: TemplateIcons.DOWNLOAD },
    { pattern: /(?:edit|write|patch|update|replace)/i, id: 'edit', html: TemplateIcons.EDIT },
    { pattern: /(?:read|document|context|summary)/i, id: 'document', html: TemplateIcons.SUMMARY },
    { pattern: /(?:database|sql|db|store)/i, id: 'database', html: TemplateIcons.DATABASE },
    { pattern: /(?:key|secret|auth|token)/i, id: 'key', html: TemplateIcons.KEY },
    {
        pattern: /(?:terminal|shell|exec|command|bash|run)/i,
        id: 'terminal',
        html: TemplateIcons.TERMINAL,
    },
    { pattern: /(?:code|script|evaluate|eval)/i, id: 'code', html: TemplateIcons.CODE },
];
const FALLBACK_TOOL_ICON = { id: 'tool', html: TemplateIcons.PLUG };

function escapeFenceContent(text) {
    return (text || '').replace(/```/g, '``\\`');
}

function sanitizeToolName(toolName) {
    const raw = typeof toolName === 'string' ? toolName.trim() : '';
    if (!raw) return t('toolFallbackName');

    const withoutRouting = raw.includes('__') ? raw.split('__').pop() : raw;
    const withoutPrefix = withoutRouting.replace(/^mcp[_-]+/i, '');
    const words = withoutPrefix
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/[_./:-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    return words || t('toolFallbackName');
}

function normalizeToolNameForIcon(toolName) {
    const raw = typeof toolName === 'string' ? toolName.trim() : '';
    const routedName = raw.includes('__') ? raw.split('__').pop() : raw;
    return routedName.replace(/^mcp[_-]+/i, '').toLowerCase();
}

function getToolIcon(toolName) {
    const normalized = normalizeToolNameForIcon(toolName);
    if (!normalized) return FALLBACK_TOOL_ICON;

    const exactIcon = TOOL_ICON_BY_NAME.get(normalized);
    if (exactIcon) return exactIcon;

    for (const keywordIcon of TOOL_ICON_KEYWORDS) {
        if (keywordIcon.pattern.test(normalized)) return keywordIcon;
    }

    return FALLBACK_TOOL_ICON;
}

function createToolIcon(toolName) {
    const icon = getToolIcon(toolName);
    const element = document.createElement('span');
    element.className = 'tool-disclosure-icon';
    element.dataset.toolIcon = icon.id;
    element.setAttribute('aria-hidden', 'true');
    element.innerHTML = icon.html;
    return element;
}

function normalizeToolStatus(status) {
    const normalized = typeof status === 'string' ? status.toLowerCase() : '';
    if (['running', 'completed', 'failed', 'cancelled'].includes(normalized)) {
        return normalized;
    }
    return 'completed';
}

function getToolStatusCopy(status, displayName) {
    if (status === 'running') return formatT('toolStatusRunning', { name: displayName });
    if (status === 'failed') return formatT('toolStatusFailed', { name: displayName });
    if (status === 'cancelled') return formatT('toolStatusCancelled', { name: displayName });
    return formatT('toolStatusUsed', { name: displayName });
}

function getToolBadgeText(status) {
    if (status === 'running') return t('toolBadgeRunning');
    if (status === 'failed') return t('toolBadgeFailed');
    if (status === 'cancelled') return t('toolBadgeCancelled');
    return t('toolBadgeDone');
}

function formatDurationMs(durationMs) {
    const value = Number(durationMs);
    if (!Number.isFinite(value) || value < 0) return '';

    if (value < 1000) return `${Math.round(value)}ms`;
    if (value < 10000) return `${(value / 1000).toFixed(1)}s`;
    return `${Math.round(value / 1000)}s`;
}

function createToolMetadata(toolName, step, options) {
    const callIndex = Number(options.callIndex);
    const callCount = Number(options.callCount);
    const duration = formatDurationMs(options.toolDurationMs);
    const parts = [`${t('rawTool')}: ${toolName}`];
    if (step) parts.push(formatT('stepLabel', { step }));
    if (Number.isFinite(callIndex) && Number.isFinite(callCount) && callCount > 1) {
        parts.push(formatT('callLabel', { index: callIndex, count: callCount }));
    }
    if (duration) parts.push(formatT('durationLabel', { duration }));
    const meta = document.createElement('div');
    meta.className = 'tool-disclosure-meta';
    meta.textContent = parts.join(' · ');
    return meta;
}

function appendToolJson(body, className, text) {
    if (!text) return;
    const block = document.createElement('div');
    block.className = className;
    block.innerHTML = transformMarkdown('```json\n' + escapeFenceContent(text) + '\n```');
    body.appendChild(block);
}

function createToolDisclosure(contentDiv, text, options) {
    const { toolName, step, call, output, preview } = parseToolOutput(text, options);
    const status = normalizeToolStatus(options.toolStatus);
    const displayName = sanitizeToolName(toolName);
    const regionId = createPrefixedId(TOOL_DISCLOSURE_PREFIX);
    contentDiv.innerHTML = '';

    const wrapper = document.createElement('div');
    wrapper.className = `tool-disclosure tool-disclosure-${status}`;
    wrapper.dataset.toolStatus = status;

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'tool-disclosure-toggle';
    toggle.setAttribute('aria-controls', regionId);

    const arrow = document.createElement('span');
    arrow.className = 'tool-disclosure-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '›';

    const main = document.createElement('span');
    main.className = 'tool-disclosure-main';

    const title = document.createElement('span');
    title.className = 'tool-disclosure-title';
    title.textContent = getToolStatusCopy(status, displayName);

    const badge = document.createElement('span');
    badge.className = 'tool-disclosure-badge';
    badge.textContent = getToolBadgeText(status);

    main.append(title, badge);

    if (preview) {
        const previewSpan = document.createElement('span');
        previewSpan.className = 'tool-disclosure-preview';
        previewSpan.textContent = preview;
        main.appendChild(previewSpan);
    }

    toggle.append(arrow, createToolIcon(toolName), main);

    const body = document.createElement('div');
    body.id = regionId;
    body.className = 'tool-disclosure-body';

    if (toolName) body.appendChild(createToolMetadata(toolName, step, options));
    appendToolJson(body, 'tool-call-body', call);
    appendToolJson(body, 'tool-output-body', output);

    const setExpanded = (nextExpanded) => {
        wrapper.classList.toggle('tool-disclosure-expanded', nextExpanded);
        toggle.setAttribute('aria-expanded', nextExpanded ? 'true' : 'false');
        toggle.setAttribute(
            'aria-label',
            nextExpanded
                ? formatT('collapseTool', { name: displayName })
                : formatT('expandTool', { name: displayName })
        );
        body.hidden = !nextExpanded;
    };

    toggle.addEventListener('click', () => {
        setExpanded(toggle.getAttribute('aria-expanded') !== 'true');
    });

    wrapper.append(toggle, body);
    contentDiv.appendChild(wrapper);
    setExpanded(options.isCollapsed === false);
}

function renderAnswer(contentDiv, text, options) {
    let html;
    try {
        html = transformMarkdown(text);
    } catch (error) {
        console.error('[Gemini Nexus] Markdown render failed, falling back to text', error);
        html = escapeHtml(typeof text === 'string' ? text : '');
    }
    contentDiv.innerHTML = html;
    renderMessageMath(contentDiv);

    // A stream re-renders on every token. Skip the full artifact scan for prose.
    const hasCodeBlocks =
        contentDiv.matches?.('.code-block-wrapper') === true ||
        contentDiv.querySelector?.('.code-block-wrapper') !== null;
    if (!hasCodeBlocks) return;
    const deferErrors = options.isStreaming === true && options.isFinal !== true;
    try {
        enhanceLiveArtifacts(contentDiv, {
            deferMermaidErrors: deferErrors,
            deferGraphvizErrors: deferErrors,
        });
    } catch (error) {
        // Keep the message readable even if its preview fails.
        console.error('[Gemini Nexus] Artifact enhancement failed', error);
    }
}

export function renderContent(contentDiv, text, role, options = {}) {
    // Release prior preview listeners before replacing a streamed message.
    cleanupLiveArtifacts(contentDiv);
    if (role === 'tool-output' || role === 'tool-status') {
        createToolDisclosure(contentDiv, text, { ...options, kind: role });
    } else if (role === 'ai') {
        renderAnswer(contentDiv, text, options);
    } else {
        contentDiv.innerText = text;
    }
}
