(function () {
    const youtube = globalThis.GeminiNexusYouTube;
    const SECONDS_PER_MINUTE = 60;
    const SECONDS_PER_HOUR = 60 * SECONDS_PER_MINUTE;
    const TIME_QUERY_PARAMS = Object.freeze(['t', 'start', 'time_continue']);
    const TIME_UNIT_SECONDS = Object.freeze({
        h: SECONDS_PER_HOUR,
        m: SECONDS_PER_MINUTE,
        s: 1,
    });
    const SEEK_SECONDS_DATA_KEY = 'seekSeconds';
    const VIDEO_SELECTOR = 'video';
    const PLAIN_SECONDS_PATTERN = /^\d+$/;
    const TIME_UNIT_TOKEN_PATTERN = /(\d+)\s*([hms])/g;
    const TRAILING_URL_PUNCTUATION_PATTERN = /^(.+?)([.,!?;:]+)?$/;
    const INLINE_MARKDOWN_PATTERN = new RegExp(
        [
            /`(?<code>[^`\n]+)`/,
            /\*\*(?<boldStars>[^*\n]+)\*\*/,
            /__(?<boldUnderscores>[^_\n]+)__/,
            /\*(?<italicStars>[^*\n]+)\*/,
            /_(?<italicUnderscores>[^_\n]+)_/,
            /\[(?<label>[^\]\n]{1,160})\]\((?<href>https?:\/\/[^\s)]+)\)/,
            /(?<url>https?:\/\/[^\s<>)]+)/,
            /(?<time>\b(?:\d{1,2}:)?[0-5]?\d:[0-5]\d\b)/,
        ]
            .map((pattern) => pattern.source)
            .join('|'),
        'g'
    );
    const HEADING_PATTERN = /^(#{1,4})\s+(.+?)\s*#*\s*$/;
    const UNORDERED_LIST_ITEM_PATTERN = /^\s*[-*+]\s+(.+)$/;
    const ORDERED_LIST_ITEM_PATTERN = /^\s*\d+[.)]\s+(.+)$/;
    const BLOCKQUOTE_MARKER_PATTERN = /^\s*>\s?/;
    const HORIZONTAL_RULE_PATTERN = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
    const LEADING_TABLE_PIPE_PATTERN = /^\|/;
    const TRAILING_TABLE_PIPE_PATTERN = /\|$/;
    const TABLE_SEPARATOR_CELL_PATTERN = /^:?-{3,}:?$/;
    const CODE_FENCE_PATTERN = /^```([^`]*)$/;

    function parseTimestampToSeconds(timestamp) {
        const parts = String(timestamp || '')
            .split(':')
            .map((part) => Number(part));
        if (parts.some((part) => !Number.isInteger(part) || part < 0)) return null;
        if (parts.length === 2) return parts[0] * SECONDS_PER_MINUTE + parts[1];
        if (parts.length === 3) {
            return parts[0] * SECONDS_PER_HOUR + parts[1] * SECONDS_PER_MINUTE + parts[2];
        }
        return null;
    }

    function parseTimeParamToSeconds(value) {
        const raw = String(value || '')
            .trim()
            .toLowerCase();
        if (!raw) return null;
        if (PLAIN_SECONDS_PATTERN.test(raw)) return Number(raw);

        const timestampSeconds = parseTimestampToSeconds(raw);
        if (timestampSeconds !== null) return timestampSeconds;

        let total = 0;
        let matched = false;
        for (const match of raw.matchAll(TIME_UNIT_TOKEN_PATTERN)) {
            matched = true;
            const amount = Number(match[1]);
            total += amount * TIME_UNIT_SECONDS[match[2]];
        }
        return matched ? total : null;
    }

    function getYouTubeTimeSeconds(urlLike) {
        const url = youtube.parseUrl(urlLike);
        if (!url) return null;

        const value = TIME_QUERY_PARAMS.map((key) => url.searchParams.get(key)).find(Boolean);
        return parseTimeParamToSeconds(value);
    }

    function formatTimeParam(seconds) {
        return `${Math.max(0, Math.floor(seconds))}s`;
    }

    function createTimeUrl(videoUrl, seconds) {
        const url = youtube.parseUrl(videoUrl);
        if (!url || !Number.isFinite(seconds)) return videoUrl;
        url.searchParams.set('t', formatTimeParam(seconds));
        return url.toString();
    }

    function splitTrailingUrlPunctuation(url) {
        const match = String(url || '').match(TRAILING_URL_PUNCTUATION_PATTERN);
        return {
            url: match ? match[1] : url,
            trailing: match ? match[2] || '' : '',
        };
    }

    function seekCurrentVideo(seconds) {
        if (!Number.isFinite(seconds) || seconds < 0) return false;
        const video = document.querySelector(VIDEO_SELECTOR);
        if (!video) return false;

        video.currentTime = seconds;
        try {
            video.play?.()?.catch?.(() => {});
        } catch {
            // 静默降级:自动播放被浏览器阻止时不影响跳转
        }

        try {
            const url = new URL(window.location.href);
            url.searchParams.set('t', formatTimeParam(seconds));
            window.history.replaceState(window.history.state, '', url);
        } catch {
            // 静默降级:URL 构造或 history 替换失败时不影响跳转
        }
        return true;
    }

    function createLink(label, href, currentVideoUrl, explicitSeconds = null) {
        const link = document.createElement('a');
        link.href = href;
        link.textContent = label;
        link.rel = 'noopener noreferrer';

        const targetVideoId = youtube.getYouTubeVideoId(href);
        const currentVideoId = youtube.getYouTubeVideoId(currentVideoUrl);
        const labelSeconds = parseTimestampToSeconds(label);
        const linkSeconds = explicitSeconds ?? getYouTubeTimeSeconds(href) ?? labelSeconds;

        if (targetVideoId && targetVideoId === currentVideoId && Number.isFinite(linkSeconds)) {
            link.dataset[SEEK_SECONDS_DATA_KEY] = String(Math.max(0, Math.floor(linkSeconds)));
            link.target = '_self';
        } else {
            link.target = targetVideoId ? '_self' : '_blank';
        }

        return link;
    }

    function appendInlineMarkdown(container, text, videoUrl) {
        let cursor = 0;
        for (const match of text.matchAll(INLINE_MARKDOWN_PATTERN)) {
            if (match.index > cursor) {
                container.appendChild(document.createTextNode(text.slice(cursor, match.index)));
            }

            const { code: inlineCode, label, href, url, time } = match.groups;
            const bold = match.groups.boldStars || match.groups.boldUnderscores;
            const italic = match.groups.italicStars || match.groups.italicUnderscores;
            if (inlineCode) {
                const code = document.createElement('code');
                code.textContent = inlineCode;
                container.appendChild(code);
            } else if (bold || italic) {
                const element = document.createElement(bold ? 'strong' : 'em');
                appendInlineMarkdown(element, bold || italic, videoUrl);
                container.appendChild(element);
            } else if (label && href) {
                container.appendChild(createLink(label, href, videoUrl));
            } else if (url) {
                const { url: target, trailing } = splitTrailingUrlPunctuation(url);
                container.appendChild(createLink(target, target, videoUrl));
                if (trailing) container.appendChild(document.createTextNode(trailing));
            } else if (time) {
                const seconds = parseTimestampToSeconds(time);
                const timeUrl = createTimeUrl(videoUrl, seconds);
                container.appendChild(createLink(time, timeUrl, videoUrl, seconds));
            }

            cursor = match.index + match[0].length;
        }

        if (cursor < text.length) {
            container.appendChild(document.createTextNode(text.slice(cursor)));
        }
    }

    function appendInlineLines(container, lines, videoUrl) {
        lines.forEach((line, index) => {
            if (index > 0) container.appendChild(document.createElement('br'));
            appendInlineMarkdown(container, line, videoUrl);
        });
    }

    function isBlankLine(line) {
        return String(line || '').trim() === '';
    }

    function getHeading(line) {
        const match = String(line || '').match(HEADING_PATTERN);
        if (!match) return null;
        return {
            level: match[1].length,
            text: match[2],
        };
    }

    function getListItem(line) {
        const unordered = String(line || '').match(UNORDERED_LIST_ITEM_PATTERN);
        if (unordered) return { type: 'ul', text: unordered[1] };

        const ordered = String(line || '').match(ORDERED_LIST_ITEM_PATTERN);
        if (ordered) return { type: 'ol', text: ordered[1] };

        return null;
    }

    function isBlockquoteLine(line) {
        return BLOCKQUOTE_MARKER_PATTERN.test(String(line || ''));
    }

    function isHorizontalRule(line) {
        return HORIZONTAL_RULE_PATTERN.test(String(line || ''));
    }

    // A bare fence opens or closes a block. A language (possibly followed by metadata) only opens it.
    function getCodeFenceLanguage(line) {
        const match = line.trim().match(CODE_FENCE_PATTERN);
        return match ? match[1].trim().split(/\s+/, 1)[0] : null;
    }

    function splitTableRow(line) {
        const trimmed = String(line || '').trim();
        if (!trimmed.includes('|')) return null;
        const cells = trimmed
            .replace(LEADING_TABLE_PIPE_PATTERN, '')
            .replace(TRAILING_TABLE_PIPE_PATTERN, '')
            .split('|')
            .map((cell) => cell.trim());
        return cells.length > 1 ? cells : null;
    }

    function isTableSeparator(line) {
        const cells = splitTableRow(line);
        return Boolean(cells?.every((cell) => TABLE_SEPARATOR_CELL_PATTERN.test(cell)));
    }

    function getTableHeaderCells(lines, index) {
        if (index + 1 >= lines.length) return null;
        const headerCells = splitTableRow(lines[index]);
        return headerCells && isTableSeparator(lines[index + 1]) ? headerCells : null;
    }

    function createCodeBlock(codeLines, language = '') {
        const wrapper = document.createElement('pre');
        const code = document.createElement('code');
        if (language) code.dataset.language = language;
        code.textContent = codeLines.join('\n');
        wrapper.appendChild(code);
        return wrapper;
    }

    function createTableRow(cells, cellTag, videoUrl) {
        const row = document.createElement('tr');
        for (const text of cells) {
            const cell = document.createElement(cellTag);
            appendInlineMarkdown(cell, text, videoUrl);
            row.appendChild(cell);
        }
        return row;
    }

    function createTable(headerCells, bodyRows, videoUrl) {
        const table = document.createElement('table');
        const thead = document.createElement('thead');
        const tbody = document.createElement('tbody');
        thead.appendChild(createTableRow(headerCells, 'th', videoUrl));
        for (const cells of bodyRows) {
            tbody.appendChild(createTableRow(cells, 'td', videoUrl));
        }
        table.append(thead, tbody);
        return table;
    }

    function collectParagraph(lines, startIndex) {
        // The caller already classified the first line as text. Always consume at least that line.
        let index = startIndex + 1;

        while (index < lines.length) {
            const line = lines[index];
            if (
                isBlankLine(line) ||
                getHeading(line) ||
                getListItem(line) ||
                isBlockquoteLine(line) ||
                isHorizontalRule(line) ||
                getCodeFenceLanguage(line) !== null ||
                getTableHeaderCells(lines, index)
            ) {
                break;
            }
            index += 1;
        }

        return { lines: lines.slice(startIndex, index), nextIndex: index };
    }

    function renderSummaryText(text, videoUrl) {
        const fragment = document.createDocumentFragment();
        const lines = String(text || '').split(/\r?\n/);
        let index = 0;

        while (index < lines.length) {
            const line = lines[index];
            if (isBlankLine(line)) {
                index += 1;
                continue;
            }

            const codeFenceLanguage = getCodeFenceLanguage(line);
            if (codeFenceLanguage !== null) {
                const codeLines = [];
                index += 1;
                while (index < lines.length && getCodeFenceLanguage(lines[index]) !== '') {
                    codeLines.push(lines[index]);
                    index += 1;
                }
                if (index < lines.length) index += 1;
                fragment.appendChild(createCodeBlock(codeLines, codeFenceLanguage));
                continue;
            }

            const heading = getHeading(line);
            if (heading) {
                const element = document.createElement(`h${heading.level}`);
                appendInlineMarkdown(element, heading.text, videoUrl);
                fragment.appendChild(element);
                index += 1;
                continue;
            }

            if (isHorizontalRule(line)) {
                fragment.appendChild(document.createElement('hr'));
                index += 1;
                continue;
            }

            if (isBlockquoteLine(line)) {
                const quote = document.createElement('blockquote');
                const quoteLines = [];
                while (index < lines.length && isBlockquoteLine(lines[index])) {
                    quoteLines.push(lines[index].replace(BLOCKQUOTE_MARKER_PATTERN, ''));
                    index += 1;
                }
                quote.appendChild(renderSummaryText(quoteLines.join('\n'), videoUrl));
                fragment.appendChild(quote);
                continue;
            }

            const listItem = getListItem(line);
            if (listItem) {
                const list = document.createElement(listItem.type);
                while (index < lines.length) {
                    const item = getListItem(lines[index]);
                    if (!item || item.type !== listItem.type) break;
                    const li = document.createElement('li');
                    appendInlineMarkdown(li, item.text, videoUrl);
                    list.appendChild(li);
                    index += 1;
                }
                fragment.appendChild(list);
                continue;
            }

            const headerCells = getTableHeaderCells(lines, index);
            if (headerCells) {
                const bodyRows = [];
                index += 2;
                while (index < lines.length) {
                    const rowCells = splitTableRow(lines[index]);
                    if (!rowCells || isTableSeparator(lines[index])) break;
                    bodyRows.push(rowCells);
                    index += 1;
                }
                fragment.appendChild(createTable(headerCells, bodyRows, videoUrl));
                continue;
            }

            const paragraph = collectParagraph(lines, index);
            const element = document.createElement('p');
            appendInlineLines(element, paragraph.lines, videoUrl);
            fragment.appendChild(element);
            index = paragraph.nextIndex;
        }

        return fragment;
    }

    window.GeminiYouTubeSummaryRender = {
        SEEK_SECONDS_DATA_KEY,
        parseTimestampToSeconds,
        renderSummaryText,
        seekCurrentVideo,
    };
})();
