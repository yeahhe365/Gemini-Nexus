import { describe, expect, it } from 'vitest';
import {
    buildSessionExportFilename,
    buildSessionTextExport,
    sanitizeExportFilename,
    serializeSessionForExport,
} from './session_export.js';

describe('session export helpers', () => {
    it('sanitizes chat titles for download filenames', () => {
        expect(sanitizeExportFilename(' Research/Notes: Q&A ')).toBe('Research-Notes- Q&A');
        expect(sanitizeExportFilename('')).toBe('chat');
        expect(
            buildSessionExportFilename({ title: 'A/B' }, 'txt', new Date('2026-05-23T00:00:00Z'))
        ).toBe('gemini-nexus-A-B-2026-05-23.txt');
    });

    it('serializes a session as portable JSON without live context', () => {
        const exported = serializeSessionForExport(
            {
                id: 'session-1',
                title: 'Hello',
                context: { sensitive: true },
                messages: [{ role: 'user', text: 'Hello' }],
            },
            '2026-05-23T00:00:00.000Z'
        );

        expect(exported).toEqual({
            type: 'GeminiNexus-Chat',
            version: 1,
            exportedAt: '2026-05-23T00:00:00.000Z',
            session: {
                id: 'session-1',
                title: 'Hello',
                context: null,
                messages: [{ role: 'user', text: 'Hello' }],
            },
        });
    });

    it('keeps code indentation and a legacy single image in shared transcripts', () => {
        const text = buildSessionTextExport({
            messages: [
                { role: 'user', image: 'data:image/jpeg;base64,AAAA' },
                { role: 'ai', text: '    run()\n\n    finish()' },
            ],
        });
        expect(text).toContain('- image-1 (image/jpeg)');
        expect(text).toContain('\n    run()\n\n    finish()\n');
    });

    it('excludes empty protocol rows and numbers only visible messages in text', () => {
        const session = {
            messages: [
                { role: 'user', text: 'Find docs' },
                { role: 'ai', text: '', thoughtSignature: 'opaque' },
                { role: 'user', text: '', officialContent: { parts: [{ functionResponse: {} }] } },
                { role: 'ai', text: 'Done' },
            ],
        };
        const text = buildSessionTextExport(session);
        expect(text).toContain('[2] Assistant\n-------------\nDone');
        expect(text).not.toContain('[3]');
        expect(serializeSessionForExport(session).session.messages).toEqual(session.messages);
    });

    it('prints source URLs once when a provider uses the URL as its title', () => {
        const url = 'https://example.org/docs';
        const text = buildSessionTextExport({
            messages: [{ role: 'ai', text: 'Answer', sources: [{ url, title: url }] }],
        });
        expect(text.split(url)).toHaveLength(2);
    });

    it('builds a readable text transcript with attachments, sources, images, and thoughts', () => {
        const text = buildSessionTextExport(
            {
                title: 'Research',
                messages: [
                    {
                        role: 'user',
                        text: 'Review this',
                        attachments: [{ name: 'brief.pdf', type: 'application/pdf' }],
                    },
                    {
                        role: 'ai',
                        text: 'Looks good',
                        generatedImages: [{ alt: 'Chart', url: 'https://example.com/chart.png' }],
                        sources: [{ title: 'Docs', url: 'https://example.com/docs' }],
                        thoughts: 'Check source.',
                    },
                ],
            },
            { exportedAt: '2026-05-23T00:00:00.000Z' }
        );

        expect(text).toContain('Title: Research');
        expect(text).toContain('[1] User');
        expect(text).toContain('- brief.pdf (application/pdf)');
        expect(text).toContain('[2] Assistant');
        expect(text).toContain('- Chart: https://example.com/chart.png');
        expect(text).toContain('- Docs: https://example.com/docs');
        expect(text).toContain('Thoughts:');
    });
});
