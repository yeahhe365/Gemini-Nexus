import { describe, expect, it, vi, afterEach } from 'vitest';
import { PromptBuilder } from './builder.js';

describe('PromptBuilder', () => {
    it('preserves caller-provided system instructions', async () => {
        const builder = new PromptBuilder(null, null);

        const result = await builder.build({
            text: 'Make this visual',
            systemInstruction: '[Live Artifacts Inline Protocol - zh]\nReturn HTML.',
        });

        expect(result).toEqual({
            userPrompt: 'Make this visual',
            systemInstruction: expect.stringContaining(
                '[Live Artifacts Inline Protocol - zh]\nReturn HTML.'
            ),
        });
    });
});

describe('browser prompt state', () => {
    afterEach(() => vi.unstubAllGlobals());
    it('keeps rules and tools on continuation without repeating the initial tab, page context or tree', async () => {
        vi.stubGlobal('chrome', {
            tabs: {
                get: vi.fn(async () => ({ id: 4, url: 'https://first.example/' })),
                sendMessage: vi.fn(async () => ({ content: 'initial body' })),
            },
        });
        const manager = { getTargetTabId: () => 4, getSnapshot: vi.fn(async () => 'initial tree') };
        const mcp = { buildToolsPreamble: vi.fn(async () => 'external tools') };
        const options = { controlEpoch: 1, isCancelled: () => false };
        const { systemInstruction, continuationSystemInstruction } = await new PromptBuilder(
            manager,
            mcp
        ).build(
            {
                systemInstruction: 'caller rules',
                enableBrowserControl: true,
                enableMcpTools: true,
                includePageContext: true,
            },
            options
        );
        expect(manager.getSnapshot).toHaveBeenCalledWith(options);
        for (const text of ['first.example', 'initial tree', 'initial body']) {
            expect(systemInstruction).toContain(text);
            expect(continuationSystemInstruction).not.toContain(text);
        }
        for (const text of ['caller rules', 'Browser Control Enabled', 'external tools'])
            expect(continuationSystemInstruction).toContain(text);
        expect(mcp.buildToolsPreamble).toHaveBeenCalledTimes(1);
    });
    it('reads a non-control prompt from the requesting panel even with another target locked', async () => {
        const get = vi.fn(async (id) => ({ id, url: 'https://example.test/' }));
        const sendMessage = vi.fn(async (id) => ({ content: `tab ${id}` }));
        vi.stubGlobal('chrome', { tabs: { get, sendMessage } });
        const manager = { getTargetTabId: () => 17 };
        const { systemInstruction } = await new PromptBuilder(manager, null).build({
            includePageContext: true,
            sidePanelTabId: 42,
        });
        expect(get).toHaveBeenCalledExactlyOnceWith(42);
        expect(systemInstruction).toContain('tab 42');
        expect(systemInstruction).not.toContain('tab 17');
    });

    it('never substitutes the active tab when the target disappears', async () => {
        const query = vi.fn();
        vi.stubGlobal('chrome', {
            tabs: { get: vi.fn().mockRejectedValue(new Error('closed')), query },
        });
        const manager = { getTargetTabId: () => 7, getSnapshot: vi.fn() };
        await new PromptBuilder(manager, null).build({
            enableBrowserControl: true,
            includePageContext: true,
        });
        expect(query).not.toHaveBeenCalled();
        expect(manager.getSnapshot).not.toHaveBeenCalled();
    });
});
