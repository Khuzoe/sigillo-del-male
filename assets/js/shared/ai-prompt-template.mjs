// Literal text and values keep their original whitespace. Values are substituted once.
export function parsePrompt(template, allowed) {
    const parts = [], stack = [];
    let cursor = 0;
    function literal(text) {
        if (text.includes('{{')) throw new Error('Segnaposto incompleto.');
        if (text) parts.push({text});
    }
    for (const match of template.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
        literal(template.slice(cursor, match.index));
        cursor = match.index + match[0].length;
        const tag = /^([#^/]?)([a-zA-Z][a-zA-Z0-9]*)$/.exec(match[1]);
        if (!tag || (allowed && !allowed.has(tag[2]))) throw new Error('Segnaposto sconosciuto: ' + match[0]);
        const [, op, name] = tag;
        if (op === '/') {
            if (stack.pop() !== name) throw new Error('Chiusura inattesa: ' + match[0]);
        } else if (op) stack.push(name);
        parts.push({op, name, text:match[0]});
    }
    literal(template.slice(cursor));
    if (stack.length) throw new Error('Manca la chiusura {{/' + stack.at(-1) + '}}.');
    return parts;
}

export function renderPrompt(template, values = {}, allowed) {
    const stack = [];
    let visible = true, output = '';
    for (const {op, name, text} of parsePrompt(template, allowed)) {
        if (op === '/') visible = stack.pop();
        else if (op) {
            stack.push(visible);
            const present = Object.hasOwn(values, name) && Boolean(values[name]);
            visible = visible && (op === '#' ? present : !present);
        } else if (visible) {
            output += name ? (Object.hasOwn(values, name) ? values[name] : '') : text;
        }
    }
    return output;
}

// Keep free-form instructions literal, even when they contain template delimiters.
export function renderConfiguredPrompt(config, values, allowed) {
    if (typeof config === 'string') return renderPrompt(config, values, allowed);
    // The slot controls placement. Older templates may omit it or hide it in a branch.
    const anatomy = config.anatomy ? renderPrompt(config.anatomy, values).trim() : '';
    const base = renderPrompt(config.prompt, anatomy ? {...values, anatomy} : values, allowed);
    const prompt = anatomy && !base.includes(anatomy) ? anatomy + '\n\n' + base : base;
    return config.instructions?.trim() ? prompt + '\n\n' + config.instructions : prompt;
}
