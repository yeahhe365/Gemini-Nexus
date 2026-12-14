import { BaseActionHandler } from '../base.js';

export class MouseActions extends BaseActionHandler {
    _assertActive() {
        if (this.connection.isActionCancelled?.()) throw new Error('Mouse action cancelled');
    }

    async hoverElement({ uid }) {
        this._assertActive();
        const objectId = await this.getObjectIdFromUid(uid);
        this._assertActive();
        const backendNodeId = this.snapshotManager.getBackendNodeId(uid);

        try {
            const { x, y } = await this._getElementCenter({ objectId, backendNodeId });

            this._assertActive();
            await this.bringPageToFront();
            this._assertActive();
            await this.moveCursorToPoint(x, y);
            this._assertActive();

            await this.waitHelper.execute(async () => {
                this._assertActive();
                await this.cmd('Input.dispatchMouseEvent', {
                    type: 'mouseMoved',
                    x,
                    y,
                });
            });

            return `Hovered element ${uid} at ${Math.round(x)},${Math.round(y)}`;
        } catch (error) {
            this._assertActive();
            console.warn(
                `Physical hover on ${uid} failed (${error.message}), attempting JS fallback.`
            );

            await this.waitHelper.execute(async () => {
                this._assertActive();
                await this.cmd('Runtime.callFunctionOn', {
                    objectId,
                    functionDeclaration: `function() {
                        this.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
                        const rect = this.getBoundingClientRect();
                        const x = rect.left + (rect.width / 2);
                        const y = rect.top + (rect.height / 2);

                        ['mouseover', 'mouseenter', 'mousemove'].forEach(type => {
                            this.dispatchEvent(new MouseEvent(type, {
                                view: window,
                                bubbles: type !== 'mouseenter',
                                cancelable: true,
                                composed: true,
                                clientX: x,
                                clientY: y
                            }));
                        });
                    }`,
                });
            });

            return `Hovered element ${uid} (JS Fallback)`;
        }
    }

    async _assertClickTarget(objectId, uid, x, y, count) {
        const result = await this.cmd('Runtime.callFunctionOn', {
            objectId,
            functionDeclaration: `function(x, y) {
                const target = this.nodeType === Node.TEXT_NODE ? this.parentElement : this;
                if (!target?.isConnected) return 'detached';
                if (target.closest(':disabled, [aria-disabled="true" i], [inert]')) return 'disabled';
                if (!target.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
                    return 'not visible';
                }
                const root = target.getRootNode();
                const hit = root.elementFromPoint(x, y);
                if (!hit || !target.contains(hit)) return 'obscured';
                if (hit.closest(':disabled, [aria-disabled="true" i], [inert]')) return 'disabled';
                const control = hit.closest('a[href], button, input, select, textarea, summary, [role="link"], [role="button"]');
                if (control && control !== target && target.contains(control)) return 'obscured by another control';
                return true;
            }`,
            arguments: [{ value: x }, { value: y }],
            returnByValue: true,
        });
        const status = result?.result?.value;
        if (status !== true) {
            const reason = typeof status === 'string' ? status : 'not actionable';
            const progress = count === 2 ? 'The first click was sent.' : 'No click was sent.';
            throw new Error(
                `Click target '${uid}' is ${reason}. ${progress} Take a fresh snapshot.`
            );
        }
    }

    async clickElement({ uid, dblClick = false }) {
        this._assertActive();
        const objectId = await this.getObjectIdFromUid(uid);
        this._assertActive();
        const backendNodeId = this.snapshotManager.getBackendNodeId(uid);
        const { x, y } = await this._getElementCenter({ objectId, backendNodeId });
        this._assertActive();
        await this.bringPageToFront();
        this._assertActive();
        await this.moveCursorToPoint(x, y);
        this._assertActive();
        await this._assertClickTarget(objectId, uid, x, y, 1);
        this._assertActive();

        await this.waitHelper.execute(async () => {
            this._assertActive();
            await this.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
            // Hover or the first click can reveal a menu or replace the target.
            // Recheck immediately before each press. Never replay a failed click
            // as a synthetic event, as the original may already have succeeded.
            for (let clickCount = 1; clickCount <= (dblClick ? 2 : 1); clickCount++) {
                this._assertActive();
                await this._assertClickTarget(objectId, uid, x, y, clickCount);
                this._assertActive();
                const point = { x, y, button: 'left', clickCount };
                const tabId = this.connection.currentTabId;
                await this.cmd('Input.dispatchMouseEvent', { type: 'mousePressed', ...point });
                // Release a held button on the same tab even when Stop arrived
                // during mousePressed. Release outside the target on cancellation.
                if (this.connection.currentTabId !== tabId) throw new Error('Mouse target changed');
                const cancelled = this.connection.isActionCancelled?.();
                await this.cmd('Input.dispatchMouseEvent', {
                    type: 'mouseReleased',
                    ...point,
                    ...(cancelled ? { x: -1, y: -1 } : {}),
                });
                this._assertActive();
            }
        });
        this._assertActive();

        return `Clicked element ${uid} at ${Math.round(x)},${Math.round(y)}${dblClick ? ' (Double Click)' : ''}`;
    }
}
