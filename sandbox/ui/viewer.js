import { isImeEvent } from '../core/input_helpers.js';

export class ViewerController {
    constructor() {
        this.state = this.createInitialState();
        this.handlers = null;

        this.queryElements();
        this.initListeners();
    }

    createInitialState() {
        return {
            scale: 1,
            panning: false,
            pointX: 0,
            pointY: 0,
            startX: 0,
            startY: 0,
        };
    }

    queryElements() {
        this.viewer = document.getElementById('image-viewer');
        if (!this.viewer) return;

        this.container = document.getElementById('viewer-container');
        this.fullImage = document.getElementById('full-image');

        this.zoomInButton = document.getElementById('viewer-zoom-in');
        this.zoomOutButton = document.getElementById('viewer-zoom-out');
        this.resetButton = document.getElementById('viewer-reset');
        this.downloadButton = document.getElementById('viewer-download');
        this.closeButton = document.getElementById('viewer-close');
        this.zoomLabel = document.getElementById('viewer-zoom-level');
    }

    initListeners() {
        if (!this.viewer) return;

        const handlers = (this.handlers = {
            mousedown: (event) => this.startPan(event),
            mousemove: (event) => this.pan(event),
            mouseup: () => this.endPan(),
            wheel: (event) => this.handleWheel(event),
            dblclick: (event) => {
                if (event.target === this.fullImage || event.target === this.container) {
                    this.resetTransform();
                }
            },
            zoomIn: () => this.zoomIn(),
            zoomOut: () => this.zoomOut(),
            reset: () => this.resetTransform(),
            closeMousedown: (event) => event.stopPropagation(),
            closeClick: (event) => {
                event.preventDefault();
                event.stopPropagation();
                this.close();
            },
            download: () => this.downloadImage(),
            viewerClick: (event) => {
                if (event.target === this.viewer) this.close();
            },
            viewImage: (event) => this.open(event.detail),
            keydown: (event) => {
                if (
                    event.key === 'Escape' &&
                    this.viewer.classList.contains('visible') &&
                    !isImeEvent(event) &&
                    !event.defaultPrevented
                ) {
                    event.preventDefault();
                    this.close();
                }
            },
        });

        this.container.addEventListener('mousedown', handlers.mousedown);
        document.addEventListener('mousemove', handlers.mousemove);
        document.addEventListener('mouseup', handlers.mouseup);
        this.container.addEventListener('wheel', handlers.wheel, { passive: false });
        this.container.addEventListener('dblclick', handlers.dblclick);
        this.zoomInButton.addEventListener('click', handlers.zoomIn);
        this.zoomOutButton.addEventListener('click', handlers.zoomOut);
        this.resetButton.addEventListener('click', handlers.reset);
        this.closeButton.addEventListener('mousedown', handlers.closeMousedown);
        this.closeButton.addEventListener('click', handlers.closeClick);
        this.downloadButton.addEventListener('click', handlers.download);
        this.viewer.addEventListener('click', handlers.viewerClick);
        document.addEventListener('gemini-view-image', handlers.viewImage);
        document.addEventListener('keydown', handlers.keydown);
    }

    destroy() {
        const handlers = this.handlers;
        this.handlers = null;
        clearTimeout(this.closeTimer);
        if (!handlers) return;

        this.container?.removeEventListener('mousedown', handlers.mousedown);
        document.removeEventListener('mousemove', handlers.mousemove);
        document.removeEventListener('mouseup', handlers.mouseup);
        this.container?.removeEventListener('wheel', handlers.wheel);
        this.container?.removeEventListener('dblclick', handlers.dblclick);
        this.zoomInButton?.removeEventListener('click', handlers.zoomIn);
        this.zoomOutButton?.removeEventListener('click', handlers.zoomOut);
        this.resetButton?.removeEventListener('click', handlers.reset);
        this.closeButton?.removeEventListener('mousedown', handlers.closeMousedown);
        this.closeButton?.removeEventListener('click', handlers.closeClick);
        this.downloadButton?.removeEventListener('click', handlers.download);
        this.viewer?.removeEventListener('click', handlers.viewerClick);
        document.removeEventListener('gemini-view-image', handlers.viewImage);
        document.removeEventListener('keydown', handlers.keydown);
    }

    open(src) {
        if (this.fullImage) {
            clearTimeout(this.closeTimer);
            this.fullImage.src = src;
            this.viewer.classList.add('visible');
            this.resetTransform();
        }
    }

    close() {
        if (this.viewer) {
            this.viewer.classList.remove('visible');
            this.endPan();
            clearTimeout(this.closeTimer);
            this.closeTimer = setTimeout(() => {
                this.fullImage?.removeAttribute('src');
                this.resetState();
            }, 200);
        }
    }

    resetState() {
        this.state = this.createInitialState();
    }

    resetTransform() {
        this.state.scale = 1;
        this.state.pointX = 0;
        this.state.pointY = 0;
        this.updateTransform();
    }

    updateTransform() {
        if (!this.fullImage) return;
        this.fullImage.style.transform = `translate(${this.state.pointX}px, ${this.state.pointY}px) scale(${this.state.scale})`;
        this.zoomLabel.textContent = `${Math.round(this.state.scale * 100)}%`;
    }

    handleWheel(event) {
        event.preventDefault();
        const delta = -Math.sign(event.deltaY);
        const step = 0.1;
        const newScale = this.state.scale + delta * step;
        this.setScale(newScale);
    }

    zoomIn() {
        this.setScale(this.state.scale + 0.25);
    }

    zoomOut() {
        this.setScale(this.state.scale - 0.25);
    }

    setScale(scale) {
        const min = 0.1;
        const max = 5;
        this.state.scale = Math.min(Math.max(scale, min), max);
        this.updateTransform();
    }

    startPan(event) {
        if (event.button !== 0 || event.target?.closest?.('#viewer-close')) return;
        event.preventDefault();
        this.state.panning = true;
        this.state.startX = event.clientX - this.state.pointX;
        this.state.startY = event.clientY - this.state.pointY;
        this.container.style.cursor = 'grabbing';
    }

    pan(event) {
        if (!this.state.panning) return;
        event.preventDefault();
        this.state.pointX = event.clientX - this.state.startX;
        this.state.pointY = event.clientY - this.state.startY;
        this.updateTransform();
    }

    endPan() {
        this.state.panning = false;
        this.container.style.cursor = 'grab';
    }

    downloadImage() {
        const src = this.fullImage.src;
        if (!src) return;

        window.parent.postMessage(
            {
                action: 'DOWNLOAD_IMAGE',
                payload: {
                    url: src,
                    filename: `gemini-image-${Date.now()}.png`,
                },
            },
            '*'
        );
    }
}
