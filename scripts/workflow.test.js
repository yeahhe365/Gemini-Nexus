import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

describe('release workflow', () => {
    it('runs the full project check before packaging the extension', async () => {
        const source = await readFile('.github/workflows/package-extension.yml', 'utf8');
        const checkIndex = source.indexOf('run: npm run check');
        const packageIndex = source.indexOf('run: npm run package:extension');

        expect(checkIndex).toBeGreaterThan(-1);
        expect(packageIndex).toBeGreaterThan(-1);
        expect(checkIndex).toBeLessThan(packageIndex);
    });
});

describe('pull request workflow', () => {
    // The release workflow is tag-triggered only, so without this guard a
    // regression is not seen until a release is being cut.
    it('runs the verification gates on every pull request', async () => {
        const source = await readFile('.github/workflows/check.yml', 'utf8');

        expect(source).toMatch(/^on:/m);
        expect(source).toContain('pull_request:');

        for (const gate of [
            'npm run format:check',
            'npx tsc --noEmit',
            'npm run lint:unused',
            'npm test',
            'npm run build',
        ]) {
            expect(source, `missing gate: ${gate}`).toContain(gate);
        }
    });
});
