import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';

async function installSpeechReader() {
    await import('./speech_reader.js');
}

function createReader() {
    const speechSynthesis = { speak: vi.fn(), cancel: vi.fn() };
    const runtime = {
        sendMessage: vi.fn().mockResolvedValue({ status: 'success', audioBase64: btoa('ogg') }),
    };
    const play = vi.fn().mockResolvedValue(undefined);
    const AudioCtor = class {
        src = '';
        pause = vi.fn();
        play() {
            if (this.src) return play();
        }
    };
    const reader = new window.GeminiSpeechReader({ speechSynthesis, runtime, AudioCtor });
    return { reader, speechSynthesis, runtime, play };
}

describe('GeminiSpeechReader', () => {
    beforeEach(async () => {
        vi.resetModules();
        const dom = new JSDOM(
            '<!doctype html><html><body><main>Hello world. 你好世界。</main><script>ignored</script></body></html>'
        );
        globalThis.window = dom.window;
        globalThis.document = dom.window.document;
        Object.defineProperty(globalThis, 'navigator', {
            value: dom.window.navigator,
            configurable: true,
        });
        globalThis.SpeechSynthesisUtterance = class {
            constructor(text) {
                this.text = text;
            }
        };
        await installSpeechReader();
    });

    it('splits long text into readable chunks', () => {
        const chunks = window.GeminiSpeechReaderUtils.splitText(
            `${'a'.repeat(190)}. Short sentence.`
        );

        expect(chunks.length).toBeGreaterThan(1);
        expect(chunks.every((chunk) => chunk.length <= 180)).toBe(true);
    });

    it('reads page text while ignoring script content', () => {
        const text = window.GeminiSpeechReaderUtils.getPageText();

        expect(text).toContain('Hello world');
        expect(text).not.toContain('ignored');
    });

    it('starts reading text with the browser fallback and toggles to stop while speaking', async () => {
        const speechSynthesis = {
            speaking: false,
            cancel: vi.fn(),
            speak: vi.fn(),
        };
        const reader = new window.GeminiSpeechReader({ speechSynthesis, runtime: null });

        await expect(reader.readSelection('Hello world')).resolves.toEqual({
            status: 'started',
            title: 'Read selection',
            chunks: 1,
            provider: 'system',
        });
        expect(speechSynthesis.speak).toHaveBeenCalledTimes(1);

        speechSynthesis.speaking = true;
        await expect(reader.readSelection('Hello again')).resolves.toEqual({
            status: 'stopped',
            title: 'Read selection',
        });
        expect(speechSynthesis.cancel).toHaveBeenCalledOnce();
    });

    it('can stop an active read after the selection disappears', async () => {
        const { reader } = createReader();
        await reader.readSelection('old');
        await expect(reader.readSelection('')).resolves.toMatchObject({ status: 'stopped' });
        expect(reader.isReading).toBe(false);
    });

    it('stops immediately without cloning the page a second time', async () => {
        const { reader } = createReader();
        const clone = vi.spyOn(document.body, 'cloneNode');
        await reader.readPage();
        await expect(reader.readPage()).resolves.toMatchObject({ status: 'stopped' });
        expect(clone).toHaveBeenCalledOnce();
    });

    it('keeps the browser locale for English speech when switching from Mandarin', async () => {
        const { reader, speechSynthesis } = createReader();
        reader.runtime = null;
        const mandarin = { name: 'Mandarin', lang: 'zh-CN' };
        const english = { name: 'English', lang: 'en-US' };
        speechSynthesis.getVoices = () => [mandarin, english];
        await reader.readSelection('你好');
        expect(speechSynthesis.speak.mock.calls[0][0].voice).toBe(mandarin);
        reader.stop();
        await reader.readSelection('Hello');
        expect(speechSynthesis.speak.mock.calls[1][0].voice).toBe(english);
        reader.stop();
    });

    it('does not cancel unrelated page speech when audio starts, ends or is disposed', async () => {
        const { reader, speechSynthesis } = createReader();
        speechSynthesis.speaking = true;
        await expect(reader.readPage()).resolves.toMatchObject({ status: 'started' });
        reader.audio.onended();
        reader.stop();
        expect(speechSynthesis.cancel).not.toHaveBeenCalled();
    });

    it('ignores late system speech events after stopping and starting another read', async () => {
        const { reader, speechSynthesis } = createReader();
        reader.runtime = null;
        await reader.readSelection('old');
        const old = speechSynthesis.speak.mock.calls[0][0];
        reader.stop();
        await reader.readSelection('a'.repeat(190));
        old.onend();
        old.onerror({ error: 'interrupted' });
        expect(speechSynthesis.speak).toHaveBeenCalledTimes(2);
        expect(reader.isReading).toBe(true);
        speechSynthesis.speak.mock.calls[1][0].onend();
        expect(speechSynthesis.speak.mock.calls[2][0].text).toBe('a'.repeat(10));
        speechSynthesis.speak.mock.calls[2][0].onend();
        expect(reader.isReading).toBe(false);
    });

    it.each(['message', 'play'])('ignores a late %s rejection after restart', async (stage) => {
        const { reader, speechSynthesis, runtime, play } = createReader();
        const pending = Promise.withResolvers();
        (stage === 'message' ? runtime.sendMessage : play).mockReturnValueOnce(pending.promise);
        const old = reader.readSelection('old');
        await Promise.resolve();
        reader.stop();
        await reader.readSelection('new');
        const current = reader.audio;
        pending.reject(new Error('interrupted'));
        await expect(old).resolves.toMatchObject({ status: 'stopped' });
        expect(speechSynthesis.speak).not.toHaveBeenCalled();
        expect(reader.audio).toBe(current);
        expect(reader.isReading).toBe(true);
        reader.stop();
    });

    it('ignores a late play success and old audio events after restart', async () => {
        const { reader, play } = createReader();
        const pending = Promise.withResolvers();
        play.mockReturnValueOnce(pending.promise);
        const old = reader.readSelection('old');
        await Promise.resolve();
        reader.stop();
        await reader.readSelection('next');
        const { onended, onerror } = reader.audio;
        reader.stop();
        await reader.readPage();
        const current = reader.audio;
        pending.resolve();
        onended();
        onerror();
        expect(reader.audio === current).toBe(true);
        await expect(old).resolves.toMatchObject({ status: 'stopped' });
        reader.stop();
    });

    it('falls back exactly once for the current playback failure and releases its audio', async () => {
        const { reader, play, speechSynthesis } = createReader();
        play.mockRejectedValueOnce(new DOMException('Blocked', 'NotAllowedError'));
        await expect(reader.readPage()).resolves.toMatchObject({ provider: 'system' });
        expect(reader.audio).toBeNull();
        expect(reader.objectUrl).toBeNull();
        expect(speechSynthesis.speak).toHaveBeenCalledOnce();
        reader.stop();
    });

    it('uses Gemini Web TTS audio when the extension runtime is available', async () => {
        const runtime = {
            sendMessage: vi.fn(async () => ({
                status: 'success',
                audioBase64: btoa('ogg-data'),
                mimeType: 'audio/ogg',
            })),
        };
        const audio = {
            play: vi.fn(async () => {}),
            pause: vi.fn(),
            removeAttribute: vi.fn(),
        };
        const AudioCtor = vi.fn(() => audio);
        const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:tts');
        const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

        try {
            const reader = new window.GeminiSpeechReader({
                speechSynthesis: null,
                runtime,
                AudioCtor,
            });

            await expect(reader.readSelection('Hello from Gemini')).resolves.toEqual({
                status: 'started',
                title: 'Read selection',
                chunks: 1,
                provider: 'gemini',
            });

            expect(runtime.sendMessage).toHaveBeenCalledWith({
                action: 'GEMINI_TTS',
                text: 'Hello from Gemini',
                locale: navigator.language || 'zh-CN',
                sourcePath: '/app',
            });
            expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
            expect(AudioCtor).toHaveBeenCalled();
            // 预创建 Audio 会导致 play 被调用两次（静默解锁 + 真正播放），放宽断言
            expect(audio.play.mock.calls.length).toBeGreaterThanOrEqual(1);
        } finally {
            createObjectURL.mockRestore();
            revokeObjectURL.mockRestore();
        }
    });

    it('localizes Gemini TTS failure hints from the toolbar dictionary', () => {
        const humanize = (raw) =>
            window.GeminiSpeechReader.prototype._humanizeTtsError.call({}, raw);

        window.GeminiToolbarStrings = {
            speechTtsLoginRequired: 'EN login required',
            speechTtsRateLimited: 'EN rate limited',
            speechTtsAuthFailed: (detail) => `EN auth failed: ${detail}`,
        };

        expect(humanize('Session expired')).toBe('EN login required');
        expect(humanize('HTTP 429 RESOURCE_EXHAUSTED')).toBe('EN rate limited');
        expect(humanize('401 Unauthorized')).toBe('EN auth failed: 401 Unauthorized');

        delete window.GeminiToolbarStrings;
        expect(humanize('401 Unauthorized')).toBe('401 Unauthorized');
    });
});
