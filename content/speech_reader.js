(function () {
    const MAX_UTTERANCE_LENGTH = 180;
    const PAGE_TEXT_LIMIT = 20000;
    const GEMINI_TTS_TEXT_LIMIT = 5000;

    function getStrings() {
        return window.GeminiToolbarStrings || {};
    }

    function normalizeText(text) {
        return String(text || '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function splitText(text) {
        const normalized = normalizeText(text);
        if (!normalized) return [];

        const chunks = [];
        const sentences = normalized.match(/[^。！？.!?]+[。！？.!?]?/g) || [normalized];
        let current = '';

        for (const sentence of sentences) {
            const next = current ? `${current} ${sentence.trim()}` : sentence.trim();
            if (next.length <= MAX_UTTERANCE_LENGTH) {
                current = next;
                continue;
            }

            if (current) chunks.push(current);
            if (sentence.length <= MAX_UTTERANCE_LENGTH) {
                current = sentence.trim();
                continue;
            }

            for (let index = 0; index < sentence.length; index += MAX_UTTERANCE_LENGTH) {
                chunks.push(sentence.slice(index, index + MAX_UTTERANCE_LENGTH).trim());
            }
            current = '';
        }

        if (current) chunks.push(current);
        return chunks.filter(Boolean);
    }

    function getPageText() {
        const clone = document.body?.cloneNode(true);
        if (!clone) return '';

        clone
            .querySelectorAll('script, style, noscript, svg, canvas, iframe')
            .forEach((node) => node.remove());

        return normalizeText(clone.innerText || clone.textContent || '').slice(0, PAGE_TEXT_LIMIT);
    }

    function hasHan(text) {
        return /[\u4e00-\u9fff]/.test(String(text || ''));
    }

    function resolveTtsLocale(text) {
        const raw = String(navigator.language || 'zh-CN').toLowerCase();
        // 文本含中文一律用普通话 zh-CN，避免 zh-HK / yue 被误判为粤语
        if (hasHan(text)) return 'zh-CN';
        if (raw.startsWith('zh') || raw.startsWith('yue')) return 'zh-CN';
        // 非中文环境按浏览器语言透传，兜底 zh-CN
        return navigator.language || 'zh-CN';
    }

    function pickVoice(speechSynthesis, preferredLang) {
        try {
            const voices = speechSynthesis?.getVoices?.() || [];
            if (!voices.length) return null;
            if (preferredLang !== 'zh-CN') {
                return voices.find((voice) => voice.lang === preferredLang) || null;
            }
            const isCantoneseVoice = (voiceOption) =>
                /粤语|cantonese|yue|sin-ji|hong kong|hk|mo/i.test(
                    `${voiceOption.name} ${voiceOption.lang}`
                );
            const isMandarinVoice = (voiceOption) =>
                /普通话|mandarin|cmn-hans|zh-cn|ting-ting|google.*普通话/i.test(
                    `${voiceOption.name} ${voiceOption.lang}`
                );
            // 1. 精确 zh-CN 且非粤语
            let voice = voices.find(
                (voiceOption) => voiceOption.lang === 'zh-CN' && !isCantoneseVoice(voiceOption)
            );
            if (voice) return voice;
            // 2. 任何普通话特征的 voice
            voice = voices.find(
                (voiceOption) => isMandarinVoice(voiceOption) && !isCantoneseVoice(voiceOption)
            );
            if (voice) return voice;
            // 3. 任意 zh 但排除粤语
            voice = voices.find(
                (voiceOption) =>
                    String(voiceOption.lang || '')
                        .toLowerCase()
                        .startsWith('zh') && !isCantoneseVoice(voiceOption)
            );
            return voice || null;
        } catch {
            return null;
        }
    }

    class SpeechReader {
        constructor({
            speechSynthesis = window.speechSynthesis,
            runtime = window.chrome?.runtime,
            AudioCtor = window.Audio,
        } = {}) {
            this.speechSynthesis = speechSynthesis;
            this.runtime = runtime;
            this.AudioCtor = AudioCtor;
            this.queue = [];
            this.isReading = false;
            this.utterance = null;
            this.audio = null;
            this.objectUrl = null;
            this.readToken = 0;
        }

        get supported() {
            const hasUtterance =
                typeof SpeechSynthesisUtterance === 'function' ||
                typeof window.SpeechSynthesisUtterance === 'function';
            return (
                Boolean(this.runtime?.sendMessage && this.AudioCtor) ||
                Boolean(this.speechSynthesis && hasUtterance)
            );
        }

        stop() {
            this.readToken += 1;
            this.queue = [];
            this.isReading = false;
            if (this.audio) {
                this.audio.onended = null;
                this.audio.onerror = null;
                this.audio.pause();
                this.audio.removeAttribute?.('src');
                this.audio = null;
            }
            if (this.objectUrl) {
                URL.revokeObjectURL(this.objectUrl);
                this.objectUrl = null;
            }
            if (this.utterance) {
                this.utterance = null;
                this.speechSynthesis.cancel?.();
            }
        }

        readSelection(text) {
            return this.readText(text, getStrings().readSelection || 'Read selection');
        }

        readPage() {
            return this.readText(
                this.isReading ? '' : getPageText(),
                getStrings().readPage || 'Read page'
            );
        }

        async readText(text, title = '') {
            if (this.isReading) {
                this.stop();
                return { status: 'stopped', title };
            }
            if (!this.supported) {
                throw new Error(
                    getStrings().speechUnsupported ||
                        'Text-to-speech is not supported in this browser.'
                );
            }

            const normalizedText = normalizeText(text).slice(0, GEMINI_TTS_TEXT_LIMIT);
            if (!normalizedText) {
                throw new Error(getStrings().speechNoText || 'No readable text found.');
            }

            if (this.runtime?.sendMessage && this.AudioCtor) {
                const token = ++this.readToken;
                try {
                    return await this._readWithGeminiTts(normalizedText, title, token);
                } catch (error) {
                    if (token !== this.readToken) return { status: 'stopped', title };
                    this.stop();
                    // 关键修复：Gemini TTS 失败时自动回退到系统语音，而不是直接报错
                    // 常见失败：未登录 gemini.google.com / 第三方 Cookie 被拦 / 自动播放被拦 / 网络错误
                    console.warn(
                        '[GeminiSpeechReader] Gemini TTS failed, falling back to system TTS:',
                        error?.message || error
                    );
                    const hasUtterance =
                        typeof SpeechSynthesisUtterance === 'function' ||
                        typeof window.SpeechSynthesisUtterance === 'function';
                    if (!this.speechSynthesis || !hasUtterance) {
                        throw error;
                    }
                    // 避免对“无文本”等业务错误做无意义回退
                    const errorMessage = String(error?.message || '');
                    if (errorMessage.includes('No readable text')) throw error;
                    return this._readWithSystemTts(normalizedText, title);
                }
            }

            return this._readWithSystemTts(normalizedText, title);
        }

        _readWithSystemTts(normalizedText, title) {
            const chunks = splitText(normalizedText);
            this.queue = chunks;
            const chunkCount = chunks.length;
            this.isReading = true;
            this._speakNext();
            return { status: 'started', title, chunks: chunkCount, provider: 'system' };
        }

        _speakNext() {
            const text = this.queue.shift();
            if (!text) {
                this.isReading = false;
                return;
            }

            const UtteranceCtor =
                window.SpeechSynthesisUtterance || globalThis.SpeechSynthesisUtterance;
            const utterance = new UtteranceCtor(text);
            const targetLang = resolveTtsLocale(text);
            utterance.lang = targetLang;
            utterance.rate = 1;
            const voice = pickVoice(this.speechSynthesis, targetLang);
            if (voice) utterance.voice = voice;
            this.utterance = utterance;
            utterance.onend = () => {
                if (this.utterance !== utterance) return;
                this.utterance = null;
                this._speakNext();
            };
            utterance.onerror = (event) => {
                if (this.utterance !== utterance) return;
                this.utterance = null;
                console.warn('[GeminiSpeechReader] system TTS error:', event?.error || event);
                this.queue = [];
                this.isReading = false;
            };
            try {
                this.speechSynthesis.speak(utterance);
            } catch (error) {
                utterance.onerror(error);
            }
        }

        async _readWithGeminiTts(text, title, token) {
            this.isReading = true;
            // 预创建 Audio 元素以尽量保留用户手势（Chrome 自动播放策略：异步 fetch 后 play 会丢失手势）
            let precreatedAudio = null;
            try {
                precreatedAudio = new this.AudioCtor();
                precreatedAudio.preload = 'auto';
                // 静默解锁：部分浏览器需要先 resume
                precreatedAudio.muted = true;
                const playAttempt = precreatedAudio.play?.();
                if (playAttempt?.catch) playAttempt.catch(() => {});
                precreatedAudio.pause?.();
                precreatedAudio.muted = false;
            } catch {}
            const response = await this.runtime.sendMessage({
                action: 'GEMINI_TTS',
                text,
                locale: resolveTtsLocale(text),
                sourcePath: '/app',
            });

            if (token !== this.readToken) return { status: 'stopped', title };
            if (!response || response.status !== 'success' || !response.audioBase64) {
                const raw =
                    response?.error || getStrings().speechUnsupported || 'Gemini TTS failed.';
                // 给出可操作的中文提示
                const hint = this._humanizeTtsError(raw);
                throw new Error(hint);
            }

            const audioBytes = this._base64ToBytes(response.audioBase64);
            const blob = new Blob([audioBytes], {
                type: response.mimeType || 'audio/ogg',
            });
            this.objectUrl = URL.createObjectURL(blob);
            this.audio = precreatedAudio || new this.AudioCtor();
            // 兼容两种构造：new Audio(url) 与 new Audio() 后设 src
            try {
                if (this.audio.src !== undefined) this.audio.src = this.objectUrl;
                else {
                    // 回退：重建
                    this.audio = new this.AudioCtor(this.objectUrl);
                }
            } catch {
                this.audio = new this.AudioCtor(this.objectUrl);
            }
            try {
                await this.audio.play();
            } catch (error) {
                const errorMessage = String(error?.message || error);
                // 自动播放被拦是最高频的“总是错误”根因
                if (errorMessage.includes('NotAllowedError') || error?.name === 'NotAllowedError') {
                    const autoplayError = new Error(
                        getStrings().speechAutoplayBlocked || 'The browser blocked autoplay.'
                    );
                    autoplayError.cause = error;
                    throw autoplayError;
                }
                throw error;
            }
            if (token !== this.readToken) return { status: 'stopped', title };
            this.audio.onended = () => {
                if (token === this.readToken) this.stop();
            };
            this.audio.onerror = () => {
                if (token !== this.readToken) return;
                console.warn('[GeminiSpeechReader] audio element error');
                this.stop();
            };
            return { status: 'started', title, chunks: 1, provider: 'gemini' };
        }

        // Detection below matches provider error text; the returned copy is the
        // user-facing hint and must come from the toolbar dictionary.
        _humanizeTtsError(raw) {
            const s = String(raw || '');
            const strings = getStrings();
            if (
                s.includes('未登录') ||
                s.includes('Session expired') ||
                s.includes('Missing Gemini Web auth token')
            ) {
                return strings.speechTtsLoginRequired || s;
            }
            if (s.includes('429') || s.includes('RESOURCE_EXHAUSTED')) {
                return strings.speechTtsRateLimited || s;
            }
            if (s.includes('400') || s.includes('401') || s.includes('403')) {
                return strings.speechTtsAuthFailed?.(s) || s;
            }
            return s;
        }

        _base64ToBytes(base64) {
            const binary = atob(base64);
            const bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index += 1) {
                bytes[index] = binary.charCodeAt(index);
            }
            return bytes;
        }
    }

    window.GeminiSpeechReader = SpeechReader;
    window.GeminiSpeechReaderUtils = {
        normalizeText,
        splitText,
        getPageText,
    };
})();
