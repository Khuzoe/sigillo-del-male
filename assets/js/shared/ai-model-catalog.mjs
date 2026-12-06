// Flare is an alternative to the default Sunburst for edits, transparency and xhigh/max.
// Local options are candidates; only a successful provider lookup confirms catalog access.
export function localModelIds(entries) {
    const ids = new Set(['gpt-image-2.6-flare']);
    for (const entry of entries) {
        ids.add(entry.model);
        if (entry.defaults?.model) ids.add(entry.defaults.model);
    }
    return [...ids].sort();
}

const standardQuality = Object.freeze(['auto', 'low', 'medium', 'high']);
const extendedQuality = Object.freeze([...standardQuality, 'xhigh', 'max']);

export function imageQualityLevels(model) {
    return /^gpt-image-2\.[56]-(?:sunburst|flare)(?:$|-)/.test(model) ? extendedQuality : standardQuality;
}

export function resolveImageQuality(config, workflowQuality = config.baseQuality) {
    if (config.quality) return config.quality;
    // Older GPT Image models can inherit a workflow whose original default exceeds high.
    if (/^gpt-image-(?:1(?:\.\d+)?|2)(?:$|-)/.test(config.model) && ['xhigh', 'max'].includes(workflowQuality)) return 'high';
    return workflowQuality;
}
