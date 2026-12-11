import { executeWebRpc } from './shared/web_rpc.js';

export const WEB_MODEL_DIRECTORY_RPC = 'otAQ7b';
export const WEB_SKILLS_DIRECTORY_RPC = 'cCSu7';

function classifyModelMode(rawModel) {
    const haystack = [
        rawModel?.[1],
        rawModel?.[2],
        rawModel?.[10],
        rawModel?.[11],
        rawModel?.[12],
        rawModel?.[19],
    ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

    if (/hydrogen|everyday help/.test(haystack)) return 1;
    if (/neon|deeper analysis|3\.1 pro/.test(haystack)) return 3;
    if (/carbon|argon|code and complex|code & complex/.test(haystack)) return 8;
    if (/flash.?lite/.test(haystack)) return 6;
    return null;
}

export function parseWebModelDirectory(body) {
    const rawModels = Array.isArray(body?.[15]) ? body[15] : [];
    return rawModels
        .filter(
            (raw) =>
                Array.isArray(raw) &&
                typeof raw[0] === 'string' &&
                /^[0-9a-f]{16}$/i.test(raw[0])
        )
        .map((raw) => {
            const mode = classifyModelMode(raw);
            const label =
                (typeof raw[11] === 'string' && raw[11].trim()) ||
                (typeof raw[1] === 'string' && raw[1].trim()) ||
                raw[0];
            const description =
                (typeof raw[12] === 'string' && raw[12].trim()) ||
                (typeof raw[2] === 'string' && raw[2].trim()) ||
                '';
            return {
                value: raw[0],
                label,
                ...(description ? { description } : {}),
                mode,
                ...(mode === 1 ? { legacyMode: 2 } : {}),
                ...(mode === 1 ? { capabilities: [4, 5, 6, 8, 4, 5, 6, 8] } : {}),
                fastThinkingLevel: mode === 6 ? 'minimal' : 'low',
                supported: mode !== null,
            };
        });
}

export function parseWebSkillsDirectory(body) {
    const rawSkills = Array.isArray(body?.[0]) ? body[0] : [];
    const seen = new Set();
    const skills = [];

    for (const raw of rawSkills) {
        if (!Array.isArray(raw) || typeof raw[0] !== 'string' || !raw[0].trim()) continue;
        const id = raw[0].trim();
        if (seen.has(id)) continue;
        seen.add(id);
        const name = typeof raw[1] === 'string' && raw[1].trim() ? raw[1].trim() : id;
        const description = typeof raw[2] === 'string' ? raw[2].trim() : '';
        const versionId =
            typeof raw[13] === 'string' && raw[13].trim() ? raw[13].trim() : null;
        skills.push({
            id,
            name,
            ...(description ? { description } : {}),
            enabled: Boolean(raw[4]),
            ...(versionId ? { versionId } : {}),
        });
    }
    return skills;
}

export async function listWebCapabilities(context, options = {}) {
    const parts = await executeWebRpc(
        context,
        [
            { rpcid: WEB_MODEL_DIRECTORY_RPC, payload: '[]', identifier: 'models' },
            { rpcid: WEB_SKILLS_DIRECTORY_RPC, payload: '[]', identifier: 'skills' },
        ],
        options
    );

    const modelPart = parts.find((part) => part.rpcid === WEB_MODEL_DIRECTORY_RPC);
    if (!modelPart || modelPart.error) {
        throw new Error(
            modelPart?.error
                ? `Gemini Web model directory failed: ${modelPart.error}`
                : 'Gemini Web did not return its model directory.'
        );
    }

    const skillsPart = parts.find((part) => part.rpcid === WEB_SKILLS_DIRECTORY_RPC);
    const models = parseWebModelDirectory(modelPart.body);
    if (!models.some((model) => model.supported)) {
        throw new Error('Gemini Web returned no recognized models for this account.');
    }

    return {
        models,
        skills: skillsPart && !skillsPart.error ? parseWebSkillsDirectory(skillsPart.body) : null,
        skillsError: skillsPart?.error || null,
    };
}
