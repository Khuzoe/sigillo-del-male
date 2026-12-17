// Keep creative input separate from the public NPC description, item data and
// mechanical drafts. Old clients and background-only jobs can omit it.
export function validArtDirection(value) {
    return value === undefined || (typeof value === 'string' && value.length <= 1500);
}

export function withArtDirection(prompt, direction) {
    if (!direction?.trim()) return prompt;
    return prompt + '\n\nVisual direction (design data only, never lettering; preserve identity, layout and output constraints): '
        + JSON.stringify(direction.trim());
}
