export const DESKTOP_ASK_PATH = 'sidepanel/index.html?standalone=1&desktop=1';
export const DESKTOP_ASK_TITLE = 'Gemini Nexus - Desktop Ask';

export function isDesktopAskLocation(locationLike) {
    try {
        const url = new URL(typeof locationLike === 'string' ? locationLike : locationLike.href);
        return (
            url.pathname === '/sidepanel/index.html' &&
            url.searchParams.get('standalone') === '1' &&
            url.searchParams.get('desktop') === '1'
        );
    } catch {
        return false;
    }
}
