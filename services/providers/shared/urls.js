/**
 * Shared provider utilities for URL handling
 */

/**
 * Normalize base URL by removing trailing slash
 */
export function normalizeBaseUrl(baseUrl) {
    return String(baseUrl || '').replace(/\/+$/, '');
}
