import { resolveUiLanguage } from './language.js';

export async function getUiLanguage() {
    let preference;
    const storage = chrome.storage?.local;
    if (storage?.get) {
        try {
            const stored = await storage.get(['geminiLanguage']);
            preference = stored?.geminiLanguage;
        } catch {
            // Fall back to the browser UI language when storage is unavailable.
        }
    }
    return resolveUiLanguage(preference, chrome.i18n?.getUILanguage?.() || '');
}
