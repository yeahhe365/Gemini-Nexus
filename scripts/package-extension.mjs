// @ts-check
import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { CONTENT_SCRIPT_ORDER, YOUTUBE_SCRIPT_ORDER } from './content-script-order.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const artifactsDir = path.join(rootDir, 'artifacts');
const packageDir = path.join(artifactsDir, 'chrome-extension');

const htmlPages = ['sidepanel/index.html', 'sandbox/index.html', 'settings/index.html'];
const unchangedAssets = [
    'logo.png',
    'assets/icons',
    'assets/cursors',
    'content/cursor',
    'vendor/gemini-watermark-remover',
];
const staticAssets = [
    ...['assets', 'sidepanel/preload.js', ...htmlPages].map((target) => ({
        source: `dist/${target}`,
        target,
    })),
    {
        source: 'node_modules/katex/dist/katex.min.css',
        target: 'vendor/katex/katex.min.css',
    },
    {
        source: 'node_modules/katex/dist/fonts',
        target: 'vendor/katex/fonts',
    },
    {
        source: 'node_modules/highlight.js/styles/atom-one-dark.min.css',
        target: 'vendor/highlight.js/atom-one-dark.min.css',
    },
    {
        source: 'node_modules/highlight.js/styles/atom-one-light.min.css',
        target: 'vendor/highlight.js/atom-one-light.min.css',
    },
];

/**
 * @param {string} relativePath
 * @returns {boolean}
 */
export function shouldExcludeFromPackage(relativePath) {
    const basename = path.basename(relativePath);
    return (
        basename === '.DS_Store' || basename.endsWith('.test.js') || basename.endsWith('.test.ts')
    );
}

/**
 * The MV3 module worker loads relative ES modules directly. Vite and the
 * content bundles already include the shared modules used only by the UI.
 * @param {string} entry
 * @param {string} [root]
 */
export async function collectServiceWorkerModules(entry, root = rootDir) {
    const files = new Set([path.posix.normalize(entry)]);
    // The iterator visits newly added paths and skips shared or cyclic imports.
    for (const file of files) {
        if (
            path.isAbsolute(file) ||
            file.startsWith('../') ||
            file.includes('\\') ||
            shouldExcludeFromPackage(file)
        ) {
            throw new Error(`Invalid service worker module path: ${file}`);
        }
        const source = await readFile(path.join(root, file), 'utf8');
        for (const { fileName } of ts.preProcessFile(source).importedFiles) {
            if (!/^\.\.?\//.test(fileName)) {
                throw new Error(`Expected a relative import in ${file}: ${fileName}`);
            }
            files.add(path.posix.join(path.posix.dirname(file), fileName));
        }
    }
    return [...files];
}

/** @typedef {{ world?: string, all_frames?: boolean, js?: string[] }} ContentScript */

/** @param {ContentScript} entry */
function isUnbundledContentScript(entry) {
    return (
        entry.world === 'MAIN' ||
        entry.all_frames === true ||
        entry.js?.includes('content/gemini_watermark_bridge.js')
    );
}

/** @param {{ content_scripts?: ContentScript[] }} manifest */
export function createPackagedManifest(manifest) {
    let hasWrittenContentBundleEntry = false;
    const contentScripts = [];

    for (const entry of manifest.content_scripts ?? []) {
        if (isUnbundledContentScript(entry)) {
            contentScripts.push(entry);
            continue;
        }

        if (entry.js?.includes('content/youtube_summary.js')) {
            contentScripts.push({ ...entry, js: ['content/youtube_summary_bundle.js'] });
            continue;
        }

        if (hasWrittenContentBundleEntry) continue;
        hasWrittenContentBundleEntry = true;
        contentScripts.push({
            ...entry,
            js: ['content/index.js'],
        });
    }

    return {
        ...manifest,
        content_scripts: contentScripts,
    };
}

/**
 * @param {Array<{ relativePath: string, source: string }>} segments
 */
export function formatContentBundle(segments) {
    return (
        segments
            .map(({ relativePath, source }) =>
                [`// ----- ${relativePath} -----`, source.trimEnd()].join('\n')
            )
            .join('\n\n') + '\n'
    );
}

/**
 * @param {{ content_scripts?: ContentScript[] }} manifest
 * @returns {string[]}
 */
export function getUnbundledContentScriptFiles(manifest) {
    return [
        ...new Set(
            (manifest.content_scripts ?? [])
                .filter(isUnbundledContentScript)
                .flatMap((entry) => entry.js ?? [])
                .filter(
                    (relativePath) =>
                        !unchangedAssets.some((asset) => relativePath.startsWith(`${asset}/`))
                )
        ),
    ];
}

/**
 * Normalize an HTML asset reference to a package-root-relative path.
 * Accepts `/assets/x`, `./assets/x`, `../assets/x`, `assets/x`.
 * @param {string} reference
 * @returns {string | null}
 */
export function normalizePackagedAssetReference(reference) {
    if (!reference || typeof reference !== 'string') return null;
    if (/^(?:https?:|data:|chrome-extension:)/i.test(reference)) return null;
    let clean = reference.split(/[?#]/)[0];
    clean = clean.replace(/\\/g, '/');
    // Strip leading ./ and any number of ../ so package-root assets resolve.
    clean = clean
        .replace(/^(?:\.\.\/)+/, '')
        .replace(/^\.\//, '')
        .replace(/^\/+/, '');
    if (!clean.startsWith('assets/')) return null;
    return clean;
}

/**
 * @param {string} html
 * @returns {string[]}
 */
export function collectPackagedAssetReferences(html) {
    const references = new Set();
    const attributePattern = /\b(?:href|src)=["']([^"']+)["']/g;

    for (const match of html.matchAll(attributePattern)) {
        const assetReference = normalizePackagedAssetReference(match[1]);
        if (assetReference) references.add(assetReference);
    }

    return [...references].sort();
}

/**
 * Rewrite absolute `/assets/...` references in packaged HTML to relative paths
 * based on the HTML file's directory depth (sidepanel/ → ../assets/...).
 * @param {string} html
 * @param {string} htmlRelativePath e.g. 'sandbox/index.html'
 * @returns {string}
 */
export function rewriteHtmlAssetPathsToRelative(html, htmlRelativePath) {
    const depth = htmlRelativePath.split(/[/\\]/).length - 1;
    const prefix = depth > 0 ? `${'../'.repeat(depth)}assets/` : 'assets/';
    return html.replace(
        /\b(href|src)=["']\/assets\/([^"']+)["']/g,
        (_match, attr, rest) => `${attr}="${prefix}${rest}"`
    );
}

/**
 * @param {string} packageRoot
 * @param {string[]} htmlRelativePaths
 * @returns {Promise<string[]>}
 */
export async function findMissingPackagedAssetReferences(packageRoot, htmlRelativePaths) {
    const missingReferences = [];

    for (const htmlRelativePath of htmlRelativePaths) {
        const html = await readFile(path.join(packageRoot, htmlRelativePath), 'utf8');
        const assetReferences = collectPackagedAssetReferences(html);

        for (const assetReference of assetReferences) {
            try {
                await stat(path.join(packageRoot, assetReference));
            } catch {
                missingReferences.push(`${htmlRelativePath} -> ${assetReference}`);
            }
        }
    }

    return missingReferences;
}

async function rewritePackagedHtmlAssetPaths() {
    for (const htmlRelativePath of htmlPages) {
        const absolutePath = path.join(packageDir, htmlRelativePath);
        const original = await readFile(absolutePath, 'utf8');
        const rewritten = rewriteHtmlAssetPathsToRelative(original, htmlRelativePath);
        if (rewritten !== original) {
            await writeFile(absolutePath, rewritten, 'utf8');
        }
    }
}

async function ensurePackagedHtmlAssetReferences() {
    await rewritePackagedHtmlAssetPaths();

    const missingReferences = await findMissingPackagedAssetReferences(packageDir, htmlPages);

    if (missingReferences.length > 0) {
        throw new Error(
            [
                'Packaged HTML references missing asset files:',
                ...missingReferences.map((reference) => `- ${reference}`),
            ].join('\n')
        );
    }
}

/**
 * @param {string} relativePath
 */
async function ensureExists(relativePath) {
    const absolutePath = path.join(rootDir, relativePath);
    try {
        await stat(absolutePath);
    } catch {
        throw new Error(`Missing required build input: ${relativePath}`);
    }
}

/**
 * @param {string} sourceRelativePath
 * @param {string} [targetRelativePath]
 */
async function copyIntoPackage(sourceRelativePath, targetRelativePath = sourceRelativePath) {
    const source = path.join(rootDir, sourceRelativePath);
    const target = path.join(packageDir, targetRelativePath);
    await mkdir(path.dirname(target), { recursive: true });
    await cp(source, target, {
        recursive: true,
        filter: (sourcePath) => !shouldExcludeFromPackage(sourcePath),
    });
}

/**
 * Concatenate one manifest script order into a single bundled classic script.
 * @param {string[]} scriptOrder
 * @param {string} targetRelativePath
 */
async function writeContentBundle(scriptOrder, targetRelativePath) {
    const segments = await Promise.all(
        scriptOrder.map(async (relativePath) => ({
            relativePath,
            source: await readFile(path.join(rootDir, relativePath), 'utf8'),
        }))
    );

    const target = path.join(packageDir, targetRelativePath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, formatContentBundle(segments), 'utf8');
}

async function main() {
    const manifest = JSON.parse(await readFile(path.join(rootDir, 'manifest.json'), 'utf8'));
    const workerModules = await collectServiceWorkerModules(manifest.background.service_worker);
    const unbundled = [...unchangedAssets, ...getUnbundledContentScriptFiles(manifest)];
    const inputs = [
        ...staticAssets.map(({ source }) => source),
        ...unbundled,
        ...CONTENT_SCRIPT_ORDER,
        ...YOUTUBE_SCRIPT_ORDER,
        '_locales',
    ];
    await Promise.all(inputs.map(ensureExists));

    await rm(packageDir, { recursive: true, force: true });
    await mkdir(packageDir, { recursive: true });

    await Promise.all([
        writeFile(
            path.join(packageDir, 'manifest.json'),
            JSON.stringify(createPackagedManifest(manifest), null, 2) + '\n',
            'utf8'
        ),
        ...staticAssets.map(({ source, target }) => copyIntoPackage(source, target)),
        ...workerModules.map((file) => copyIntoPackage(file)),
        ...unbundled.map((file) => copyIntoPackage(file)),
        copyIntoPackage('_locales'),
        writeContentBundle(CONTENT_SCRIPT_ORDER, 'content/index.js'),
        writeContentBundle(YOUTUBE_SCRIPT_ORDER, 'content/youtube_summary_bundle.js'),
    ]);

    await ensurePackagedHtmlAssetReferences();

    const packageJson = JSON.parse(await readFile(path.join(rootDir, 'package.json'), 'utf8'));
    await writeFile(
        path.join(packageDir, 'build-info.json'),
        JSON.stringify(
            {
                name: packageJson.name,
                version: packageJson.version,
                builtAt: new Date().toISOString(),
            },
            null,
            2
        ) + '\n',
        'utf8'
    );

    console.log(`Extension package prepared at ${path.relative(rootDir, packageDir)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    main().catch((error) => {
        console.error(error instanceof Error ? error.message : error);
        process.exit(1);
    });
}
