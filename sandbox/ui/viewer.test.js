// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ViewerController } from './viewer.js';

function renderViewer() {
    document.body.innerHTML = `
        <div id="image-viewer" class="image-viewer">
            <div id="viewer-container"></div>
            <img id="full-image" />
            <button id="viewer-zoom-in"></button>
            <button id="viewer-zoom-out"></button>
            <button id="viewer-reset"></button>
            <button id="viewer-download"></button>
            <button id="viewer-close"><svg><path d="M0 0"></path></svg></button>
            <span id="viewer-zoom-level"></span>
        </div>
    `;
}

describe('ViewerController', () => {
    const controllers = [];
    const createController = () => {
        const controller = new ViewerController();
        controllers.push(controller);
        return controller;
    };

    beforeEach(() => {
        vi.useRealTimers();
        renderViewer();
    });

    afterEach(() => {
        while (controllers.length) controllers.pop().destroy();
    });

    it('keeps a newly opened image and its zoom when the old fade-out ends', () => {
        vi.useFakeTimers();
        const controller = createController();
        controller.open('data:image/png;base64,AAAA');
        controller.container.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
        controller.close();
        vi.advanceTimersByTime(50);
        controller.open('data:image/png;base64,BBBB');
        controller.zoomIn();
        vi.advanceTimersByTime(200);
        expect(controller.fullImage.src).toBe('data:image/png;base64,BBBB');
        expect(controller.state.scale).toBe(1.25);
        expect(controller.state.panning).toBe(false);
        expect(controller.container.style.cursor).toBe('grab');
        controller.close();
        vi.advanceTimersByTime(200);
        expect(controller.fullImage.getAttribute('src')).toBeFalsy();
        vi.useRealTimers();
    });

    it('leaves IME Escape alone and consumes the Escape used to close the viewer', () => {
        const controller = createController();
        controller.open('data:image/png;base64,BBBB');
        const escape = (isComposing) =>
            document.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, isComposing })
            );
        expect(escape(true)).toBe(true);
        expect(controller.viewer.classList.contains('visible')).toBe(true);
        expect(escape(false)).toBe(false);
        expect(controller.viewer.classList.contains('visible')).toBe(false);
    });

    it('zooms and pans the active image viewer', () => {
        const controller = createController();

        document.dispatchEvent(
            new CustomEvent('gemini-view-image', {
                detail: 'data:image/png;base64,AAAA',
            })
        );

        const viewer = document.getElementById('image-viewer');
        const container = document.getElementById('viewer-container');
        const fullImage = document.getElementById('full-image');
        const zoomLabel = document.getElementById('viewer-zoom-level');

        expect(viewer.classList.contains('visible')).toBe(true);
        expect(fullImage.src).toBe('data:image/png;base64,AAAA');
        expect(zoomLabel.textContent).toBe('100%');

        container.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }));

        expect(fullImage.style.transform).toContain('scale(1.1)');
        expect(zoomLabel.textContent).toBe('110%');

        container.dispatchEvent(
            new MouseEvent('mousedown', {
                button: 0,
                clientX: 30,
                clientY: 40,
                bubbles: true,
            })
        );
        document.dispatchEvent(
            new MouseEvent('mousemove', {
                clientX: 50,
                clientY: 65,
                bubbles: true,
            })
        );

        expect(fullImage.style.transform).toContain('translate(20px, 25px)');
        controller.endPan();
        expect(container.style.cursor).toBe('grab');
    });

    it('posts a download request to the parent window', () => {
        const postMessage = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
        const controller = createController();

        controller.open('data:image/png;base64,BBBB');
        document.getElementById('viewer-download').click();

        expect(postMessage).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'DOWNLOAD_IMAGE',
                payload: expect.objectContaining({
                    url: 'data:image/png;base64,BBBB',
                    filename: expect.stringMatching(/^gemini-image-\d+\.png$/),
                }),
            }),
            '*'
        );
    });

    it('closes from the nested close icon without starting image panning', () => {
        const controller = createController();
        controller.open('data:image/png;base64,CCCC');

        const viewer = document.getElementById('image-viewer');
        const closeIconPath = document.querySelector('#viewer-close path');

        closeIconPath.dispatchEvent(
            new MouseEvent('mousedown', {
                button: 0,
                bubbles: true,
                cancelable: true,
            })
        );

        expect(controller.state.panning).toBe(false);

        closeIconPath.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

        expect(viewer.classList.contains('visible')).toBe(false);
    });
});
