// Local assets from Lobe Icons. See assets/icons/models/LICENSE.txt.
const marks = {
    gemini: new URL('../../assets/icons/models/gemini-color.svg', import.meta.url).href,
    openai: new URL('../../assets/icons/models/openai.svg', import.meta.url).href,
    claude: new URL('../../assets/icons/models/claude-color.svg', import.meta.url).href,
    deepseek: new URL('../../assets/icons/models/deepseek-color.svg', import.meta.url).href,
    qwen: new URL('../../assets/icons/models/qwen-color.svg', import.meta.url).href,
    zhipu: new URL('../../assets/icons/models/zhipu-color.svg', import.meta.url).href,
    openrouter: new URL('../../assets/icons/models/openrouter.svg', import.meta.url).href,
};
const brands = new Map(
    Object.entries({
        official: 'gemini',
        web: 'gemini',
        google: 'gemini',
        openai_official: 'openai',
        openai: 'openai',
        anthropic: 'claude',
        deepseek: 'deepseek',
        zhipu: 'zhipu',
        'z-ai': 'zhipu',
        qwen: 'qwen',
        dashscope: 'qwen',
    })
);
export function modelIcon(provider, model = '') {
    const brand =
        provider === 'openrouter'
            ? brands.get(model.split('/')[0]) || 'openrouter'
            : brands.get(provider);
    const icon = document.createElement('span');
    icon.className = 'model-mark';
    icon.setAttribute('aria-hidden', 'true');
    if (brand) {
        const image = document.createElement('img');
        image.src = marks[brand];
        image.alt = '';
        image.draggable = false;
        if (['openai', 'openrouter'].includes(brand)) image.className = 'mono-mark';
        icon.append(image);
    } else {
        icon.textContent = model.slice(0, 1).toUpperCase();
    }
    return icon;
}
