import { describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    formatLogLine,
    appendLogEntry,
    rotateIfNeeded,
    readFramedMessages,
    encodeFramedMessage,
    BridgeState,
    classifyExtensionMessage,
    processExtensionMessage,
    checkAuth,
    isLoopbackHost,
    handleBridgeRequest,
    parseAllowedOrigins,
    createTokenReader,
    resolveBridgeToken,
    resolveCorsOrigin,
    rotateBridgeToken,
    shouldRefuseNonLoopbackBind,
} from './host.js';

describe('formatLogLine', () => {
    it('formats a standard entry with ISO time, level, context, message', () => {
        const line = formatLogLine({
            timestamp: 1_718_000_000_000,
            level: 'info',
            context: 'browser_control.click',
            message: '点击元素',
        });
        expect(line).toMatch(
            /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\] \[INFO\] \[browser_control\.click\] 点击元素$/
        );
    });

    it('appends compact data json when data present', () => {
        const line = formatLogLine({
            level: 'warn',
            context: 'X',
            message: 'm',
            data: { ok: true, n: 3 },
        });
        expect(line).toMatch(/ \{"ok":true,"n":3\}$/);
    });

    it('omits data segment when absent', () => {
        expect(formatLogLine({ level: 'error', context: 'X', message: 'm' })).not.toContain('{');
    });

    it('uppercases level and defaults context/message', () => {
        expect(formatLogLine({ level: 'debug' })).toMatch(/\[DEBUG\] \[System\] $/);
    });
});

describe('rotateIfNeeded', () => {
    it('renames to .1 when file at or over maxBytes', () => {
        const dir = mkdtempSync(join(tmpdir(), 'gn-host-'));
        const f = join(dir, 'a.log');
        writeFileSync(f, 'x'.repeat(100));
        rotateIfNeeded(f, 100);
        expect(readFileSync(join(dir, 'a.log.1'), 'utf8').length).toBe(100);
        rmSync(dir, { recursive: true, force: true });
    });

    it('leaves file untouched when under maxBytes', () => {
        const dir = mkdtempSync(join(tmpdir(), 'gn-host-'));
        const f = join(dir, 'a.log');
        writeFileSync(f, 'small');
        rotateIfNeeded(f, 100);
        expect(readFileSync(f, 'utf8')).toBe('small');
        rmSync(dir, { recursive: true, force: true });
    });

    it('no-op when file does not exist', () => {
        const dir = mkdtempSync(join(tmpdir(), 'gn-host-'));
        expect(() => rotateIfNeeded(join(dir, 'nope.log'), 1)).not.toThrow();
        rmSync(dir, { recursive: true, force: true });
    });
});

describe('appendLogEntry', () => {
    it('appends one line per entry with trailing newline', () => {
        const dir = mkdtempSync(join(tmpdir(), 'gn-host-'));
        const f = join(dir, 'sub', 'out.log');
        appendLogEntry({ level: 'info', context: 'C', message: 'first' }, f);
        appendLogEntry({ level: 'info', context: 'C', message: 'second' }, f);
        const text = readFileSync(f, 'utf8');
        expect(text.split('\n').filter(Boolean)).toHaveLength(2);
        expect(text).toContain('first');
        expect(text).toContain('second');
        rmSync(dir, { recursive: true, force: true });
    });

    it('rotates before append when over limit', () => {
        const dir = mkdtempSync(join(tmpdir(), 'gn-host-'));
        const f = join(dir, 'out.log');
        writeFileSync(f, 'x'.repeat(50));
        appendLogEntry({ level: 'info', message: 'new' }, f, 10);
        expect(readFileSync(join(dir, 'out.log.1'), 'utf8').length).toBe(50);
        expect(readFileSync(f, 'utf8')).toContain('new');
        rmSync(dir, { recursive: true, force: true });
    });
});

describe('readFramedMessages', () => {
    it('parses complete 4-byte-LE-length-prefixed JSON frames', () => {
        const a = Buffer.from(JSON.stringify({ message: 'a' }), 'utf8');
        const b = Buffer.from(JSON.stringify({ message: 'b' }), 'utf8');
        const buf = Buffer.concat([
            Buffer.from([a.length, 0, 0, 0]),
            a,
            Buffer.from([b.length, 0, 0, 0]),
            b,
        ]);
        const { messages, rest } = readFramedMessages(buf);
        expect(messages).toEqual([{ message: 'a' }, { message: 'b' }]);
        expect(rest.length).toBe(0);
    });

    it('keeps incomplete tail as rest', () => {
        const a = Buffer.from(JSON.stringify({ message: 'a' }), 'utf8');
        const partial = Buffer.from([5, 0, 0, 0]);
        const buf = Buffer.concat([Buffer.from([a.length, 0, 0, 0]), a, partial]);
        const { messages, rest } = readFramedMessages(buf);
        expect(messages).toEqual([{ message: 'a' }]);
        expect(rest.equals(partial)).toBe(true);
    });

    it('skips unparseable JSON frames', () => {
        const bad = Buffer.from('not-json', 'utf8');
        const buf = Buffer.concat([Buffer.from([bad.length, 0, 0, 0]), bad]);
        expect(readFramedMessages(buf).messages).toEqual([]);
    });
});

describe('encodeFramedMessage + round-trip', () => {
    it('round-trips through readFramedMessages', () => {
        const frame = encodeFramedMessage({ type: 'request', id: '1', method: 'ping' });
        const { messages } = readFramedMessages(frame);
        expect(messages).toEqual([{ type: 'request', id: '1', method: 'ping' }]);
    });
});

describe('isLoopbackHost / checkAuth', () => {
    it('recognizes loopback hosts', () => {
        expect(isLoopbackHost('127.0.0.1')).toBe(true);
        expect(isLoopbackHost('localhost')).toBe(true);
        expect(isLoopbackHost('0.0.0.0')).toBe(false);
    });

    // Regression guard: treating an empty token as "no auth required" made a
    // loopback bridge readable by any page the user visited.
    it('denies every request when no token is configured', () => {
        expect(checkAuth({ headers: {}, url: '/' }, '')).toBe(false);
        expect(checkAuth({ headers: { authorization: 'Bearer ' }, url: '/' }, '')).toBe(false);
    });

    it('accepts bearer, query, or x-bridge-token', () => {
        expect(checkAuth({ headers: { authorization: 'Bearer secret' }, url: '/' }, 'secret')).toBe(
            true
        );
        expect(checkAuth({ headers: {}, url: '/?token=secret' }, 'secret')).toBe(true);
        expect(checkAuth({ headers: { 'x-bridge-token': 'secret' }, url: '/' }, 'secret')).toBe(
            true
        );
        expect(checkAuth({ headers: {}, url: '/' }, 'secret')).toBe(false);
    });

    it('rejects a token that is a prefix or superset of the real one', () => {
        expect(checkAuth({ headers: { authorization: 'Bearer secre' }, url: '/' }, 'secret')).toBe(
            false
        );
        expect(
            checkAuth({ headers: { authorization: 'Bearer secrets' }, url: '/' }, 'secret')
        ).toBe(false);
    });
});

describe('resolveCorsOrigin / parseAllowedOrigins', () => {
    it('sends no CORS header for non-browser clients', () => {
        expect(resolveCorsOrigin({ headers: {} }, ['http://localhost:3000'])).toBe(null);
    });

    it('reflects an allowlisted origin', () => {
        expect(
            resolveCorsOrigin({ headers: { origin: 'http://localhost:3000' } }, [
                'http://localhost:3000',
            ])
        ).toBe('http://localhost:3000');
    });

    // The whole point of the change: an arbitrary page must not receive the
    // Access-Control-Allow-Origin header that would let it read the response.
    it('refuses an origin that is not allowlisted', () => {
        expect(resolveCorsOrigin({ headers: { origin: 'https://evil.test' } }, [])).toBe(null);
        expect(
            resolveCorsOrigin({ headers: { origin: 'https://evil.test' } }, [
                'http://localhost:3000',
            ])
        ).toBe(null);
    });

    it('treats the opaque null origin as not allowlisted', () => {
        expect(resolveCorsOrigin({ headers: { origin: 'null' } }, ['null'])).toBe(null);
    });

    it('parses a comma-separated allowlist and trims entries', () => {
        expect(parseAllowedOrigins('')).toEqual([]);
        expect(parseAllowedOrigins(undefined)).toEqual([]);
        expect(parseAllowedOrigins('http://a , http://b')).toEqual(['http://a', 'http://b']);
    });
});

describe('resolveBridgeToken', () => {
    function tempTokenPath() {
        const dir = mkdtempSync(join(tmpdir(), 'gn-token-'));
        return { dir, tokenPath: join(dir, 'nested', 'bridge-token') };
    }

    it('prefers an explicitly provided token and does not write a file', () => {
        const { dir, tokenPath } = tempTokenPath();
        const result = resolveBridgeToken({ token: 'from-env', tokenPath });
        expect(result).toEqual({ token: 'from-env', source: 'env' });
        expect(existsSync(tokenPath)).toBe(false);
        rmSync(dir, { recursive: true, force: true });
    });

    it('generates a token and persists it with 0600 permissions', () => {
        const { dir, tokenPath } = tempTokenPath();
        const result = resolveBridgeToken({ token: '', tokenPath });
        expect(result.source).toBe('generated');
        expect(result.token).toMatch(/^[0-9a-f]{64}$/);
        expect(readFileSync(tokenPath, 'utf8').trim()).toBe(result.token);
        expect(statSync(tokenPath).mode & 0o777).toBe(0o600);
        rmSync(dir, { recursive: true, force: true });
    });

    it('reuses a persisted token across restarts', () => {
        const { dir, tokenPath } = tempTokenPath();
        const first = resolveBridgeToken({ token: '', tokenPath });
        const second = resolveBridgeToken({ token: '', tokenPath });
        expect(second.source).toBe('file');
        expect(second.token).toBe(first.token);
        rmSync(dir, { recursive: true, force: true });
    });
});

describe('token rotation', () => {
    function tempTokenPath() {
        const dir = mkdtempSync(join(tmpdir(), 'gn-rotate-'));
        return { dir, tokenPath: join(dir, 'bridge-token') };
    }

    it('replaces the persisted token with a new one at 0600', () => {
        const { dir, tokenPath } = tempTokenPath();
        const original = resolveBridgeToken({ token: '', tokenPath }).token;

        const rotated = rotateBridgeToken({ tokenPath });

        expect(rotated.token).toMatch(/^[0-9a-f]{64}$/);
        expect(rotated.token).not.toBe(original);
        expect(readFileSync(tokenPath, 'utf8').trim()).toBe(rotated.token);
        expect(statSync(tokenPath).mode & 0o777).toBe(0o600);
        rmSync(dir, { recursive: true, force: true });
    });

    // A rotation that cannot write must fail loudly: swallowing it would leave
    // the possibly-leaked token valid while the operator believes it is revoked.
    it('throws when the token cannot be written', () => {
        const { dir } = tempTokenPath();
        const blocker = join(dir, 'file');
        writeFileSync(blocker, 'x');
        expect(() => rotateBridgeToken({ tokenPath: join(blocker, 'nested', 'token') })).toThrow();
        rmSync(dir, { recursive: true, force: true });
    });

    it('createTokenReader picks up a rotated token without a restart', () => {
        const { dir, tokenPath } = tempTokenPath();
        const initial = resolveBridgeToken({ token: '', tokenPath }).token;
        const read = createTokenReader({ tokenPath, initial });
        expect(read()).toBe(initial);

        const { token: next } = rotateBridgeToken({ tokenPath });
        expect(read()).toBe(next);
        rmSync(dir, { recursive: true, force: true });
    });

    it('createTokenReader keeps the last known token if the file disappears or is emptied', () => {
        const { dir, tokenPath } = tempTokenPath();
        const initial = resolveBridgeToken({ token: '', tokenPath }).token;
        const read = createTokenReader({ tokenPath, initial });

        rmSync(tokenPath);
        expect(read()).toBe(initial);

        writeFileSync(tokenPath, '\n');
        expect(read()).toBe(initial);
        rmSync(dir, { recursive: true, force: true });
    });

    // The point of rotating: a handler that is already running must reject the
    // old token immediately, not only after the next host restart.
    it('a running handler rejects the old token and accepts the new one right after rotation', async () => {
        const { dir, tokenPath } = tempTokenPath();
        const oldToken = resolveBridgeToken({ token: '', tokenPath }).token;
        const getToken = createTokenReader({ tokenPath, initial: oldToken });
        const state = new BridgeState();
        const call = async (token) => {
            const res = {
                statusCode: 0,
                writeHead: vi.fn((code) => (res.statusCode = code)),
                end: vi.fn(),
                write: vi.fn(),
            };
            await handleBridgeRequest(
                { method: 'GET', url: '/logs', headers: { authorization: `Bearer ${token}` } },
                res,
                state,
                { getToken }
            );
            return res.statusCode;
        };

        expect(await call(oldToken)).toBe(200);

        const { token: newToken } = rotateBridgeToken({ tokenPath });

        expect(await call(oldToken)).toBe(401);
        expect(await call(newToken)).toBe(200);
        rmSync(dir, { recursive: true, force: true });
    });
});

describe('shouldRefuseNonLoopbackBind', () => {
    it('allows loopback with any token source', () => {
        expect(shouldRefuseNonLoopbackBind('127.0.0.1', 'generated')).toBe(false);
        expect(shouldRefuseNonLoopbackBind('localhost', 'file')).toBe(false);
    });

    // An auto-generated token lives in a user-readable file, so it must not be
    // what silently protects a network-reachable port.
    it('refuses a non-loopback bind with a generated or file token', () => {
        expect(shouldRefuseNonLoopbackBind('0.0.0.0', 'generated')).toBe(true);
        expect(shouldRefuseNonLoopbackBind('0.0.0.0', 'file')).toBe(true);
    });

    it('allows a non-loopback bind when the token came from the environment', () => {
        expect(shouldRefuseNonLoopbackBind('0.0.0.0', 'env')).toBe(false);
    });
});

describe('BridgeState', () => {
    it('buffers logs and filters by level/limit', () => {
        const state = new BridgeState({ ringSize: 10 });
        state.pushLog({ level: 'info', message: 'a' });
        state.pushLog({ level: 'error', message: 'b' });
        state.pushLog({ level: 'error', message: 'c' });
        expect(state.getLogs({ limit: 2 }).map((e) => e.message)).toEqual(['b', 'c']);
        expect(state.getLogs({ level: 'error' }).map((e) => e.message)).toEqual(['b', 'c']);
    });

    it('resolves RPC when response arrives', async () => {
        const state = new BridgeState();
        state.markExtensionHello({ version: '1' });
        const sent = [];
        state.setWriter((obj) => sent.push(obj));
        const p = state.request('ping', {});
        expect(sent[0].type).toBe('request');
        expect(sent[0].method).toBe('ping');
        state.resolveRpc({ type: 'response', id: sent[0].id, ok: true, result: { pong: true } });
        await expect(p).resolves.toEqual({ pong: true });
    });

    it('rejects RPC when extension not connected', async () => {
        const state = new BridgeState();
        state.setWriter(() => {});
        await expect(state.request('ping')).rejects.toThrow(/not connected/);
    });
});

describe('classifyExtensionMessage / processExtensionMessage', () => {
    it('classifies hello, response, and plain logs', () => {
        expect(classifyExtensionMessage({ type: 'hello', version: '1' })).toBe('hello');
        expect(classifyExtensionMessage({ type: 'response', id: 'x' })).toBe('response');
        expect(classifyExtensionMessage({ level: 'info', message: 'hi' })).toBe('log');
    });

    it('writes logs to file and ring buffer', () => {
        const dir = mkdtempSync(join(tmpdir(), 'gn-host-'));
        const f = join(dir, 'out.log');
        const state = new BridgeState();
        processExtensionMessage({ level: 'error', context: 'X', message: 'boom' }, state, f);
        expect(state.logs).toHaveLength(1);
        expect(readFileSync(f, 'utf8')).toContain('boom');
        rmSync(dir, { recursive: true, force: true });
    });

    it('marks connected on hello', () => {
        const state = new BridgeState();
        processExtensionMessage({ type: 'hello', version: '5.0.18' }, state);
        expect(state.extension.connected).toBe(true);
        expect(state.extension.version).toBe('5.0.18');
    });
});

describe('handleBridgeRequest', () => {
    function mockRes() {
        const res = {
            statusCode: 0,
            headers: null,
            body: '',
            writeHead: vi.fn((code, headers) => {
                res.statusCode = code;
                res.headers = headers;
            }),
            end: vi.fn((data) => {
                res.body = data || '';
            }),
            write: vi.fn(),
        };
        return res;
    }

    // Every route except /health now needs a token, so the request helper
    // carries one by default and individual tests override headers to assert
    // the rejection paths.
    const TOKEN = 'test-token';
    function authedRequest(overrides = {}) {
        return {
            method: 'GET',
            url: '/',
            headers: { authorization: `Bearer ${TOKEN}` },
            ...overrides,
        };
    }
    function authed(req, res, state, extra = {}) {
        return handleBridgeRequest(req, res, state, { token: TOKEN, ...extra });
    }

    it('GET /health reports liveness without disclosing extension state', async () => {
        const state = new BridgeState();
        state.markExtensionHello({ version: '5.0.18' });
        const res = mockRes();
        // Deliberately unauthenticated: a page can reach loopback, so /health
        // must not confirm the extension is connected.
        await authed({ method: 'GET', url: '/health', headers: {} }, res, state);
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.ok).toBe(true);
        expect(body.service).toBe('gemini-nexus-bridge');
        expect(body).not.toHaveProperty('extensionConnected');
        expect(body).not.toHaveProperty('extensionVersion');
    });

    it('GET /status returns extension connection state when authenticated', async () => {
        const state = new BridgeState();
        state.markExtensionHello({ version: '5.0.18' });
        state.request = vi.fn(async (method) => {
            expect(method).toBe('get_status');
            return { version: '5.0.18', unpacked: true };
        });
        const res = mockRes();
        await authed(authedRequest({ url: '/status' }), res, state);
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.ok).toBe(true);
        expect(body.extensionConnected).toBe(true);
        expect(body.extensionVersion).toBe('5.0.18');
        expect(body.status.unpacked).toBe(true);
    });

    it('GET /logs returns buffered entries', async () => {
        const state = new BridgeState();
        state.pushLog({ level: 'info', message: 'one' });
        const res = mockRes();
        await authed(authedRequest({ url: '/logs?limit=5' }), res, state);
        const body = JSON.parse(res.body);
        expect(body.logs[0].message).toBe('one');
    });

    it('rejects unauthorized requests to non-health routes', async () => {
        const state = new BridgeState();
        const res = mockRes();
        await authed({ method: 'GET', url: '/logs', headers: {} }, res, state);
        expect(res.statusCode).toBe(401);
    });

    // The bridge must be refused even when the host is misconfigured with no
    // token at all — a missing token is not permission to serve anonymously.
    it('rejects every non-health route when the configured token is empty', async () => {
        const state = new BridgeState();
        const res = mockRes();
        await handleBridgeRequest({ method: 'GET', url: '/records', headers: {} }, res, state, {
            token: '',
        });
        expect(res.statusCode).toBe(401);
    });

    it('GET /sessions proxies get_sessions RPC', async () => {
        const state = new BridgeState();
        state.request = vi.fn(async (method, params) => {
            expect(method).toBe('get_sessions');
            expect(params.includeMessages).toBe(true);
            return { total: 1, offset: 0, limit: 10, sessions: [{ id: 's1' }] };
        });
        const res = mockRes();
        await authed(authedRequest({ url: '/sessions?messages=1&limit=10' }), res, state);
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.ok).toBe(true);
        expect(body.sessions[0].id).toBe('s1');
    });

    it('GET /sessions/:id proxies get_session RPC', async () => {
        const state = new BridgeState();
        state.request = vi.fn(async (method, params) => {
            expect(method).toBe('get_session');
            expect(params.id).toBe('abc-1');
            return { found: true, session: { id: 'abc-1', messages: [] } };
        });
        const res = mockRes();
        await authed(authedRequest({ url: '/sessions/abc-1' }), res, state);
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.session.id).toBe('abc-1');
    });

    it('GET /records proxies get_records RPC', async () => {
        const state = new BridgeState();
        state.request = vi.fn(async (method) => {
            expect(method).toBe('get_records');
            return { sessions: { total: 0, sessions: [] }, groups: [], logs: [] };
        });
        const res = mockRes();
        await authed(authedRequest({ url: '/records' }), res, state);
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.ok).toBe(true);
        expect(body.groups).toEqual([]);
    });

    it('GET /records defaults to a summary so a bare call cannot dump conversations', async () => {
        const state = new BridgeState();
        state.request = vi.fn(async (_method, params) => {
            expect(params.includeMessages).toBe(false);
            return { sessions: { total: 0, sessions: [] }, groups: [], logs: [] };
        });
        const res = mockRes();
        await authed(authedRequest({ url: '/records' }), res, state);
        expect(res.statusCode).toBe(200);
    });
});

describe('CORS headers on the wire', () => {
    function mockRes() {
        const res = {
            statusCode: 0,
            headers: null,
            body: '',
            writeHead: vi.fn((code, headers) => {
                res.statusCode = code;
                res.headers = headers;
            }),
            end: vi.fn((data) => {
                res.body = data || '';
            }),
            write: vi.fn(),
        };
        return res;
    }

    it('omits Access-Control-Allow-Origin for an unlisted browser origin', async () => {
        const state = new BridgeState();
        const res = mockRes();
        await handleBridgeRequest(
            { method: 'GET', url: '/health', headers: { origin: 'https://evil.test' } },
            res,
            state,
            { token: 'secret', allowedOrigins: ['http://localhost:3000'] }
        );
        expect(res.headers['Access-Control-Allow-Origin']).toBeUndefined();
        expect(res.headers.Vary).toBe('Origin');
    });

    it('reflects an allowlisted browser origin', async () => {
        const state = new BridgeState();
        const res = mockRes();
        await handleBridgeRequest(
            { method: 'GET', url: '/health', headers: { origin: 'http://localhost:3000' } },
            res,
            state,
            { token: 'secret', allowedOrigins: ['http://localhost:3000'] }
        );
        expect(res.headers['Access-Control-Allow-Origin']).toBe('http://localhost:3000');
    });

    it('answers preflight with no CORS grant for an unlisted origin', async () => {
        const state = new BridgeState();
        const res = mockRes();
        await handleBridgeRequest(
            { method: 'OPTIONS', url: '/records', headers: { origin: 'https://evil.test' } },
            res,
            state,
            { token: 'secret', allowedOrigins: [] }
        );
        expect(res.statusCode).toBe(204);
        expect(res.headers['Access-Control-Allow-Origin']).toBeUndefined();
    });
});
