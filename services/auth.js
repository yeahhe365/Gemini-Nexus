import { extractFromHTML } from '../shared/utils/index.js';

const GOOGLE_ACCOUNTS_URL = 'https://accounts.google.com/ListAccounts?json=standard&laf=b64bin';
const GOOGLE_ACCOUNTS_OGB_URL =
    'https://accounts.google.com/ListAccounts?gpsia=1&source=ogb&json=standard';
const GOOGLE_ACCOUNT_TAB_PATTERNS = [
    'https://gemini.google.com/*',
    'https://accounts.google.com/*',
    'https://www.google.com/*',
    'https://mail.google.com/*',
    'https://drive.google.com/*',
];
const MAX_PROBED_ACCOUNTS = 10;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function stripXssiPrefix(value) {
    return String(value || '')
        .replace(/^\s*\)\]\}'(?:\r?\n)?/, '')
        .trim();
}

function decodeBase64(value) {
    const normalized = String(value || '')
        .replace(/\s/g, '')
        .replace(/-/g, '+')
        .replace(/_/g, '/');
    if (!normalized || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) return null;

    try {
        return Uint8Array.from(atob(normalized), (character) => character.charCodeAt(0));
    } catch {
        return null;
    }
}

function readVarint(bytes, offset) {
    let value = 0;
    let shift = 0;
    let cursor = offset;
    while (cursor < bytes.length && shift < 35) {
        const byte = bytes[cursor++];
        value += (byte & 0x7f) * 2 ** shift;
        if ((byte & 0x80) === 0) return { value, offset: cursor };
        shift += 7;
    }
    return null;
}

function readProtoFields(bytes) {
    const fields = [];
    let offset = 0;
    while (offset < bytes.length) {
        const key = readVarint(bytes, offset);
        if (!key || key.value === 0) return null;
        offset = key.offset;
        const fieldNumber = Math.floor(key.value / 8);
        const wireType = key.value % 8;

        if (wireType === 0) {
            const value = readVarint(bytes, offset);
            if (!value) return null;
            fields.push({ number: fieldNumber, wireType, value: value.value });
            offset = value.offset;
            continue;
        }
        if (wireType === 2) {
            const length = readVarint(bytes, offset);
            if (!length || length.value < 0 || length.offset + length.value > bytes.length)
                return null;
            const value = bytes.slice(length.offset, length.offset + length.value);
            fields.push({ number: fieldNumber, wireType, value });
            offset = length.offset + length.value;
            continue;
        }
        if (wireType === 1) {
            offset += 8;
        } else if (wireType === 5) {
            offset += 4;
        } else {
            return null;
        }
        if (offset > bytes.length) return null;
    }
    return fields;
}

function decodeText(value) {
    try {
        return new TextDecoder().decode(value).trim();
    } catch {
        return '';
    }
}

function normalizeAccountRecord(record, index) {
    const email = String(record?.email || '').trim();
    const gaiaId = String(record?.gaiaId || '').trim();
    if (!EMAIL_PATTERN.test(email) || !gaiaId) return null;

    return {
        index: String(index),
        gaiaId,
        email,
        displayName: String(record.displayName || '').trim() || null,
        avatarUrl: String(record.avatarUrl || '').trim() || null,
        validSession: record.validSession !== false,
        signedOut: record.signedOut === true,
        verified: record.verified !== false,
    };
}

function parseBinaryGoogleAccounts(value) {
    const bytes = decodeBase64(value);
    const fields = bytes && readProtoFields(bytes);
    if (!fields) return [];

    return fields
        .filter((field) => field.number === 1 && field.wireType === 2)
        .map((field, index) => {
            const accountFields = readProtoFields(field.value);
            if (!accountFields) return null;
            const getText = (number) =>
                decodeText(
                    accountFields.find((accountField) => accountField.number === number)?.value
                );
            const getBoolean = (number, fallback) => {
                const accountField = accountFields.find((item) => item.number === number);
                return accountField?.wireType === 0 ? accountField.value !== 0 : fallback;
            };

            return normalizeAccountRecord(
                {
                    displayName: getText(2),
                    email: getText(3),
                    avatarUrl: getText(4),
                    validSession: getBoolean(9, true),
                    gaiaId: getText(10),
                    signedOut: getBoolean(14, false),
                    verified: getBoolean(15, true),
                },
                index
            );
        })
        .filter(Boolean);
}

function parseJsonGoogleAccounts(value) {
    let payload;
    try {
        payload = JSON.parse(stripXssiPrefix(value));
    } catch {
        return [];
    }

    const records = Array.isArray(payload?.[1])
        ? payload[1]
        : Array.isArray(payload?.accounts)
          ? payload.accounts
          : Array.isArray(payload?.data?.accounts)
            ? payload.data.accounts
            : [];

    return records
        .map((record, index) => {
            if (Array.isArray(record)) {
                return normalizeAccountRecord(
                    {
                        displayName: record[2],
                        email: record[3],
                        avatarUrl: record[4],
                        gaiaId: record[10],
                        validSession: record[9] == null ? true : record[9] !== 0,
                        signedOut: record[14] == null ? false : record[14] !== 0,
                        verified: record[15] == null ? true : record[15] !== 0,
                    },
                    index
                );
            }
            return normalizeAccountRecord(
                {
                    email: record?.email || record?.displayEmail || record?.display_email,
                    gaiaId: record?.gaiaId || record?.obfuscatedId || record?.obfuscated_id,
                    displayName: record?.displayName || record?.display_name || record?.name,
                    avatarUrl: record?.photoUrl || record?.photo_url || record?.avatarUrl,
                    validSession: record?.validSession ?? record?.valid_session,
                    signedOut: record?.signedOut ?? record?.signed_out,
                    verified: record?.verified ?? record?.is_verified,
                },
                index
            );
        })
        .filter(Boolean);
}

export function parseGoogleAccountsResponse(value) {
    const binaryAccounts = parseBinaryGoogleAccounts(value);
    return binaryAccounts.length > 0 ? binaryAccounts : parseJsonGoogleAccounts(value);
}

function getTabPriority(url) {
    if (typeof url !== 'string') return 99;
    if (url.startsWith('https://gemini.google.com/')) return 0;
    if (url.startsWith('https://accounts.google.com/')) return 1;
    return 2;
}

async function fetchGoogleAccountsViaTab() {
    if (
        typeof chrome === 'undefined' ||
        typeof chrome.tabs?.query !== 'function' ||
        typeof chrome.scripting?.executeScript !== 'function'
    ) {
        return null;
    }

    let tabs;
    try {
        tabs = await chrome.tabs.query({ url: GOOGLE_ACCOUNT_TAB_PATTERNS });
    } catch {
        return null;
    }

    if (!Array.isArray(tabs) || tabs.length === 0) return null;

    const candidates = tabs
        .filter((tab) => Number.isInteger(tab?.id) && tab.id > 0 && !tab.discarded)
        .sort((a, b) => getTabPriority(a.url) - getTabPriority(b.url));

    for (const tab of candidates) {
        try {
            const results = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                world: 'MAIN',
                func: async (url) => {
                    const response = await fetch(url, {
                        method: 'POST',
                        credentials: 'include',
                    });
                    if (!response.ok) return null;
                    return response.text();
                },
                args: [GOOGLE_ACCOUNTS_OGB_URL],
            });
            const body = results?.[0]?.result;
            if (typeof body !== 'string' || !body) continue;

            const accounts = parseGoogleAccountsResponse(body);
            if (accounts.length > 0) return accounts;
        } catch {
            // Try the next open Google tab if this one cannot be scripted.
        }
    }

    return null;
}

export async function fetchGoogleAccounts() {
    const tabAccounts = await fetchGoogleAccountsViaTab();
    if (tabAccounts && tabAccounts.length > 0) {
        return tabAccounts;
    }

    const response = await fetch(GOOGLE_ACCOUNTS_URL, {
        method: 'POST',
        credentials: 'include',
    });
    if (response.ok === false) {
        throw new Error(`Google account list request failed (${response.status})`);
    }

    const accounts = parseGoogleAccountsResponse(await response.text());
    if (accounts.length === 0) {
        throw new Error('No signed-in Google accounts were returned by the browser session.');
    }
    return accounts;
}

function resolveAuthUserIndex(userIndex, html, responseUrl) {
    if (typeof responseUrl === 'string' && responseUrl) {
        const urlMatch = responseUrl.match(/\/u\/(\d+)(?:\/|$)/);
        if (urlMatch) {
            return urlMatch[1];
        }
        if (
            userIndex &&
            userIndex !== '0' &&
            /^https:\/\/gemini\.google\.com\/app(?:[/?#]|$)/.test(responseUrl)
        ) {
            return '0';
        }
    }

    const authMatch = html.match(/data-index="(\d+)"/);
    if (authMatch) {
        return authMatch[1];
    }

    return userIndex;
}

// Get 'at' (SNlM0e), 'bl' (cfb2h), and user index values
// Supports fetching from specific user index URL to get correct tokens for that account.
export async function fetchRequestParams(userIndex = '0') {
    let url = 'https://gemini.google.com/app';
    if (userIndex && userIndex !== '0') {
        url = `https://gemini.google.com/u/${userIndex}/app`;
    }
    const response = await fetch(url, {
        method: 'GET',
        credentials: 'include',
    });
    const html = await response.text();

    const atValue = extractFromHTML('SNlM0e', html);
    const blValue = extractFromHTML('cfb2h', html);
    const fSid = extractFromHTML('FdrFJe', html);
    const uploadPushId = extractFromHTML('qKIAYe', html);
    const uploadClientPctx = extractFromHTML('Ylro7b', html);
    const rawEmail = extractFromHTML('oPEP7c', html);
    const email = rawEmail && EMAIL_PATTERN.test(rawEmail.trim()) ? rawEmail.trim() : null;
    const gaiaId = extractFromHTML('S06Grb', html) || null;
    const locale = html.match(/<html[^>]*\slang="([^"]+)"/)?.[1] || 'en-US';
    const authUserIndex = resolveAuthUserIndex(userIndex, html, response.url);

    const missingRequestTokens = [
        ['atValue', atValue],
        ['blValue', blValue],
        ['fSid', fSid],
    ]
        .filter(([, value]) => !value)
        .map(([name]) => name);

    if (missingRequestTokens.length > 0) {
        throw new Error(
            `Gemini Web request tokens unavailable for account ${userIndex}: ${missingRequestTokens.join(', ')}. Please log in to gemini.google.com or refresh Gemini.`
        );
    }

    return {
        atValue,
        blValue,
        fSid,
        locale,
        authUserIndex,
        email,
        gaiaId,
        uploadPushId: uploadPushId || null,
        uploadClientPctx: uploadClientPctx || null,
    };
}

export async function probeGeminiAccounts(maxAccounts = MAX_PROBED_ACCOUNTS) {
    const discovered = [];
    const seenEmails = new Set();
    const seenGaiaIds = new Set();

    for (let index = 0; index < maxAccounts; index += 1) {
        const accountIndex = String(index);
        let params;
        try {
            params = await fetchRequestParams(accountIndex);
        } catch {
            break;
        }

        if (String(params.authUserIndex) !== accountIndex) {
            break;
        }

        const normalizedEmail = params.email ? params.email.toLowerCase() : null;
        if (normalizedEmail && seenEmails.has(normalizedEmail)) {
            break;
        }
        if (params.gaiaId && seenGaiaIds.has(params.gaiaId)) {
            break;
        }

        if (normalizedEmail) seenEmails.add(normalizedEmail);
        if (params.gaiaId) seenGaiaIds.add(params.gaiaId);

        discovered.push({
            index: accountIndex,
            gaiaId: params.gaiaId || null,
            email: params.email || null,
            displayName: null,
            avatarUrl: null,
            validSession: true,
            signedOut: false,
            verified: true,
            geminiAvailable: true,
        });
    }

    return discovered;
}
