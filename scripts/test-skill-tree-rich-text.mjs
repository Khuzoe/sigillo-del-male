import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, readFile, readdir} from 'node:fs/promises';
import {dirname, join, relative, sep} from 'node:path';
import {createRequire} from 'node:module';

// Install Playwright or provide PLAYWRIGHT_MODULE and a browser channel for local QA.
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const source = await readFile(new URL('../assets/js/shared/character-skill-tree.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../assets/css/pages/character-skill-tree.css', import.meta.url), 'utf8');
const instrumented = source.replace(/\}\)\(\);\s*$/, `window.richTextTest = {
    normalizeSkillLevelStoredHtml, rememberSkillRichTextSelection, applySkillRichTextCommand,
    renderSkillRichTextToolbar
}; })();`);
const browser = await chromium.launch({headless:true, ...(process.env.PLAYWRIGHT_BROWSER_CHANNEL ? {channel:process.env.PLAYWRIGHT_BROWSER_CHANNEL} : {})});
try {
    const page = await browser.newPage();
    await page.setContent('<style>*{box-sizing:border-box}ul,ol{list-style:none;padding:0}body{margin:0;background:#17151c;color:#eee;--gold:#d4af37;--text-muted:#aaa;--font-ui:Arial}</style><main class="player-skill-tree-card is-simple-skill-editor"><div id="field" class="player-skill-simple-field player-skill-simple-description player-skill-level-row"><span>Descrizione</span><div class="player-skill-level-rich-editor" contenteditable="true" role="textbox" aria-label="Descrizione"></div></div><div class="player-skill-info-desc"></div><div class="player-skill-simple-preview-desc"></div></main>');
    await page.addStyleTag({content:css});
    await page.addScriptTag({content:instrumented});
    await page.evaluate(() => {
        const editor = document.querySelector('[contenteditable]');
        editor.insertAdjacentHTML('beforebegin', window.richTextTest.renderSkillRichTextToolbar());
        const field = document.querySelector('#field');
        field.addEventListener('mousedown', e => { if(e.target.closest('[data-skill-level-rich-command]')) e.preventDefault(); });
        field.addEventListener('click', e => {const button=e.target.closest('[data-skill-level-rich-command]');if(button)window.richTextTest.applySkillRichTextCommand(editor,button.dataset.skillLevelRichCommand);});
    });
    async function select(html, selector = null) {
        await page.evaluate(({html,selector}) => {
            const editor=document.querySelector('[contenteditable]');editor.innerHTML=html;
            const target=selector?editor.querySelector(selector):editor;
            const range=document.createRange();range.selectNodeContents(target);
            const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
            editor.focus();window.richTextTest.rememberSkillRichTextSelection(editor);
        },{html,selector});
    }
    const command=name=>page.getByRole('button',{name,exact:true}).click();
    const editor=page.getByRole('textbox',{name:'Descrizione'});
    const sanitized=await page.evaluate(() => window.richTextTest.normalizeSkillLevelStoredHtml('<h4 style="font-size:80px" onclick="alert(1)">Base</h4><!--StartFragment--><blockquote class="injected"><h4>Durante Abbraccio</h4><p><strong>Effetto.</strong> Testo</p><ul><li>Uno</li></ul></blockquote><script>alert(1)</script>'));
    assert.equal(sanitized,'<h4>Base</h4><blockquote><h4>Durante Abbraccio</h4><p><strong>Effetto.</strong> Testo</p><ul><li>Uno</li></ul></blockquote>');
    console.log('OK headings and callouts round-trip while scripts, attributes and clipboard comments are removed');

    await select('<p>Primo effetto</p><p>Secondo effetto</p>');await command('Elenco puntato');
    assert.equal(await editor.locator('ul > li').count(),2);
    assert.deepEqual(await editor.locator('li').allTextContents(),['Primo effetto','Secondo effetto']);
    assert.equal(await editor.locator('ul').evaluate(e=>getComputedStyle(e).listStyleType),'disc');
    assert.equal(await editor.locator('li').first().evaluate(e=>getComputedStyle(e).display),'list-item');
    await command('Elenco numerato');assert.equal(await editor.locator('ol > li').count(),2);
    assert.equal(await editor.locator('ol').evaluate(e=>getComputedStyle(e).listStyleType),'decimal');
    await command('Elenco numerato');assert.equal(await editor.locator('ol, ul').count(),0);assert.equal(await editor.locator('p').count(),2);
    console.log('OK multi-paragraph lists, visible markers, list-type switching and restoring paragraphs preserve text');

    await select('<p>Base invariata</p><p>Effetto potenziato</p>');await command('Riquadro');
    assert.equal(await editor.locator('blockquote > p').count(),2);
    await command('Riquadro');assert.equal(await editor.locator('blockquote').count(),0);
    assert.deepEqual(await editor.locator('p').allTextContents(),['Base invariata','Effetto potenziato']);
    await select('<p>Durante Abbraccio di Ginevra</p>');await command('Titolo');assert.equal(await editor.locator('h4').innerText(),'Durante Abbraccio di Ginevra');
    await command('Testo');assert.equal(await editor.locator('h4').count(),0);assert.equal(await editor.locator('p').innerText(),'Durante Abbraccio di Ginevra');
    console.log('OK callout and heading toggles preserve text');

    await select('<blockquote><h4>Durante Abbraccio</h4><p>Beneficio uno</p><p>Beneficio due</p></blockquote>');
    await page.evaluate(() => {
        const editor=document.querySelector('[contenteditable]'),p=editor.querySelectorAll('p'),range=document.createRange();
        range.setStartBefore(p[0]);range.setEndAfter(p[1]);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);window.richTextTest.rememberSkillRichTextSelection(editor);
    });
    await command('Elenco puntato');assert.equal(await editor.locator('blockquote > ul > li').count(),2);assert.equal(await editor.locator('blockquote > h4').count(),1);
    const stored=await editor.evaluate(e=>window.richTextTest.normalizeSkillLevelStoredHtml(e.innerHTML));
    assert.match(stored,/<blockquote><h4>Durante Abbraccio<\/h4><ul><li>Beneficio uno/);
    await page.evaluate(stored=>document.querySelectorAll('.player-skill-info-desc,.player-skill-simple-preview-desc').forEach(e=>{e.innerHTML=stored;}),stored);
    for(const selector of ['.player-skill-info-desc','.player-skill-simple-preview-desc']) {
        assert.equal(await page.locator(selector+' ul').evaluate(e=>getComputedStyle(e).listStyleType),'disc');
        assert.equal(await page.locator(selector+' blockquote').evaluate(e=>getComputedStyle(e).borderLeftWidth),'3px');
    }
    console.log('OK nested callout lists survive save/reopen and match reader/preview styles');

    await page.setViewportSize({width:390,height:844});
    assert(await editor.evaluate(e=>e.getBoundingClientRect().width>e.parentElement.getBoundingClientRect().width*.9),'Description must use the full field width rather than a column of the advanced editor');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Editor toolbar must fit a phone viewport');
    console.log('OK guided description uses the full field width and toolbar fits at 390 px');

    await page.route('https://wiki.test/tree', route => route.fulfill({contentType:'text/html', body:'<!doctype html><main></main>'}));
    await page.goto('https://wiki.test/tree');
    await page.addStyleTag({content:css});
    await page.addScriptTag({content:source});
    const rules = '<p>Tramite *dispel magic* subisci **10 danni**, anche se *dispel magic* fallisce.</p>'
        + '<h4>Progressi della trasformazione</h4><ul><li>Conservi <em>volo</em>.</li></ul>'
        + '<p>2 * 3 * 4, 2*3*4, \\*letterale\\*, *spaiato</p>'
        + '<p>*Bonus <strong>+3</strong> al tiro*. *&lt;img src=x&gt;*</p>';
    await page.evaluate(desc => {
        const trees = {lila:{name:'Albero di Lila',nodes:[{id:'dup',title:'Duplicità',x:50,y:50,
            desc, flavor:'Noi due siamo *legate*.'}]}};
        const card = window.CriptaCharacterSkillTree.buildCards({id:'lila'}, trees, {
            skillsMemoryCache:trees, skillTreeCurrentUserIsDm:true, getCurrentCampaignId:()=> 'test'
        });
        document.querySelector('main').append(card);
    }, rules);
    await page.locator('.player-skill-node[data-node-id="dup"]').dispatchEvent('mouseenter');
    const reader = page.locator('.player-skill-info-desc');
    const expectedEmphasis = ['dispel magic','dispel magic','volo','Bonus +3 al tiro','<img src=x>'];
    const hasColoredItalic = element => {
        const style = getComputedStyle(element);
        return style.fontStyle === 'italic' && style.color !== getComputedStyle(element.parentElement).color;
    };
    assert.deepEqual(await reader.locator('em').allTextContents(), expectedEmphasis);
    assert.ok(await reader.locator('em').first().evaluate(hasColoredItalic));
    assert.equal(await reader.locator('em strong').textContent(), '+3');
    assert.equal(await reader.locator('p').nth(1).textContent(), '2 * 3 * 4, 2*3*4, *letterale*, *spaiato');
    assert.equal(await reader.locator('img').count(), 0);
    assert.equal(await reader.locator('h4').evaluate(e=>getComputedStyle(e).borderBlockStartWidth), '1px');
    assert.equal(await page.locator('.player-skill-info-flavor em').textContent(), 'legate');
    const gradePicker = page.getByRole('combobox', {name:'Grado da visualizzare'});
    assert.equal(await gradePicker.count(), 0);
    await page.locator('[data-skill-edit-toggle]').click();
    const input = page.locator('[contenteditable][data-node-base-field="desc"]');
    assert.match(await input.textContent(), /\*dispel magic\*/);
    const preview = page.locator('[data-skill-simple-preview-desc]');
    assert.deepEqual(await preview.locator('em').allTextContents(), expectedEmphasis);
    assert.ok(await preview.locator('em').first().evaluate(hasColoredItalic));
    await input.fill('Lanci *scudo*.');
    assert.equal(await preview.locator('em').textContent(), 'scudo');
    assert.equal(await input.textContent(), 'Lanci *scudo*.');
    console.log('OK stored asterisks, rich text and live edits render safely in the node card and its preview');

    await page.goto('https://wiki.test/tree');
    await page.addStyleTag({content:css});
    await page.addScriptTag({content:source});
    await page.evaluate(() => {
        const desc = '<p>Bonus <b>+1|+3|+5</b>. Danni <i>1d6|2d6|3d6</i>.</p><p>Il colpo è <em>critico</em>.</p><p>Puoi spendere la reazione.</p>';
        let trees = {lila:{id:'lila', name:'Gradi di prova', nodes:[{
            id:'prova', title:'Colpo', x:30, y:30, desc, icon:'', pointCost:2, levels:[{desc}],
            externalRequirements:[{id:'ore',label:'Studio',target:8,level:1}]
        },{
            id:'antico', title:'Forma antica', x:80, y:70, desc:'<p>Sollevi lo scudo.</p>',
            requires:['prova'], externalRequirements:[
                {id:'studio',label:'Studio preliminare ORE',target:8,level:1},
                {id:'arcani',label:'Punti Arcani',target:5,level:1},
                {id:'punti',label:'Punti Arcani (Almeno un Molto Raro)',target:12,level:2}
            ], gradeTemplate:{mode:'individual'}, levels:[{}, {desc:'<p>Proteggi anche un alleato.</p>',
                changeNotes:[{type:'added',label:'Alleato',after:'Protezione estesa'}]}]
        }]}};
        window.gradeSnapshot = () => structuredClone(trees.lila.nodes[0]);
        window.mountGrades = () => document.querySelector('main').replaceChildren(
            window.CriptaCharacterSkillTree.buildCards({id:'lila'}, trees, {
                skillsMemoryCache:trees, skillTreeCurrentUserIsDm:true, getCurrentCampaignId:()=> 'test',
                skillTreeStatesMemoryCache:[{id:'test-lila-lila', treeKey:'lila', characterId:'lila', unlocked:['prova'], levels:{prova:2}}],
                saveSkillTreesData:async value => { trees = structuredClone(value); return {normalizedTrees:trees}; }
            }));
        window.mountGrades();
    });
    const gradeEditor = page.locator('[data-grade-text]');
    const gradeSave = page.getByRole('button', {name:'Salva albero', exact:true});
    const selectFragment = async selector => {
        await gradeEditor.locator(selector).evaluate(el => {
            const editor = el.closest('[contenteditable="true"]');
            editor.focus();
            const range = document.createRange();
            range.selectNodeContents(el);
            const selection = getSelection();
            selection.removeAllRanges(); selection.addRange(range);
            editor.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
        });
    };
    await page.locator('[data-skill-edit-toggle]').click();
    await selectFragment('b');
    await command('Potenziamento');
    assert.equal(await gradeEditor.locator('[data-grade-chip]').count(), 1);
    assert.equal(await page.locator('[data-skill-grade-context] option').count(), 3);
    await selectFragment('i');
    await command('Potenziamento');
    await selectFragment('p:nth-child(2)');
    await command('Dal grado…');
    const gated = page.getByRole('dialog', {name:'Dal grado…'});
    await gated.getByLabel('Dal grado', {exact:true}).fill('3');
    await gated.getByRole('button', {name:'Applica'}).click();
    assert.equal(await gradeEditor.locator('[data-grade-chip]').count(), 3);
    await gradeEditor.locator('[data-grade-chip="0"]').click();
    const valuesDialog = page.getByRole('dialog', {name:'Potenziamento'});
    await valuesDialog.getByLabel('Valori per grado').fill('+1|+4');
    await valuesDialog.getByRole('button', {name:'Applica'}).click();
    assert.match(await valuesDialog.getByRole('status').textContent(), /3 gradi/);
    await valuesDialog.getByLabel('Valori per grado').fill('+1|+4|+5');
    await valuesDialog.getByLabel('Nome del potenziamento').fill('Bonus al tiro');
    await valuesDialog.getByRole('button', {name:'Applica'}).click();
    await gradeSave.click();
    const upgraded = await page.evaluate(() => window.gradeSnapshot());
    assert.deepEqual(upgraded.gradeTemplate.fields.map(f => f.values), [
        ['+1','+4','+5'], ['1d6','2d6','3d6'], ['', '', '<p>Il colpo è <em>critico</em>.</p>']
    ]);
    assert.equal(upgraded.desc, upgraded.levels[0].desc);
    assert.equal(upgraded.gradeTemplate.fields[0].displayLabel, 'Bonus al tiro');
    for (const [i, level] of upgraded.levels.entries()) {
        assert.ok(level.desc.includes('<b>' + ['+1','+4','+5'][i] + '</b>'));
        assert.ok(level.desc.includes('<i>' + (i + 1) + 'd6</i>'));
        assert.equal(level.desc.includes('critico'), i === 2);
        assert.doesNotMatch(level.desc, /<p><\/p>/);
        assert.ok(level.desc.includes('spendere la reazione'));
        assert.doesNotMatch(level.desc, /[|⟦⟧]/);
    }
    assert.equal(upgraded.pointCost, 2);
    assert.equal(upgraded.externalRequirements[0].id, 'ore');
    await page.evaluate(() => window.mountGrades());
    await page.locator('[data-node-id="prova"]').dispatchEvent('mouseenter');
    assert.equal(await reader.locator('.skill-grade-step.is-current').first().textContent(), '+4');
    assert.equal(await reader.getByText('Puoi spendere la reazione.', {exact:true}).isVisible(), true);
    assert.equal(await reader.locator('details').count(), 0);
    assert.match(await reader.textContent(), /Dal grado III\s+Il colpo è critico/);
    assert.equal(await page.getByText('Confronta i gradi', {exact:true}).count(), 0);
    assert.equal(await gradePicker.count(), 0);
    await page.locator('[data-node-id="antico"]').click();
    assert.equal(await gradePicker.count(), 0);
    assert.deepEqual(await reader.locator('.skill-grade-description h5').allTextContents(), ['Grado I','Grado II']);
    assert.match(await reader.textContent(), /Proteggi anche un alleato/);
    assert.equal(await page.getByText('Confronta i gradi', {exact:true}).count(), 0);
    const panel = page.locator('[data-skill-info]');
    const requirements = panel.locator('[data-skill-requirements-disclosure]');
    const closedHeight = (await panel.boundingBox()).height;
    await requirements.locator('summary').click();
    await requirements.locator('.skill-requirement-stages').waitFor();
    assert.ok((await panel.boundingBox()).height > closedHeight);
    assert.deepEqual(await requirements.getByRole('heading', {level:5}).allTextContents(), ['Grado I','Grado II']);
    assert.equal(await requirements.getByRole('spinbutton', {name:'Progresso Studio preliminare ORE'}).isEnabled(), true);
    assert.equal(await requirements.locator('[data-skill-requirement-focus="prova"]').count(), 1);
    assert.match(await requirements.textContent(), /Almeno un Molto Raro/);
    assert.equal(await requirements.locator('[data-skill-external-id="punti"]').count(), 0);
    const counters = requirements.locator('.skill-requirement-counter');
    assert.equal(await counters.count(), 2);
    for (const width of [1100, 800, 390, 320]) {
        await page.setViewportSize({width,height:720});
        assert.ok(await panel.evaluate(el => getComputedStyle(el).overflowY === 'visible'
            && el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1));
        const [study, points] = await counters.evaluateAll(elements => elements.map(el => {
            const box = el.getBoundingClientRect();
            return {left:box.left, right:box.right, input:el.querySelector('input').getBoundingClientRect().right};
        }));
        for (const edge of ['left','right','input']) assert.ok(Math.abs(study[edge] - points[edge]) <= 1, 'Aligned counters at ' + width);
    }
    await requirements.locator('summary').click();
    await page.setViewportSize({width:800,height:720});
    await page.locator('[data-node-id="prova"]').click();
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Actions wrap in a narrow reading column');
    await page.setViewportSize({width:1280,height:720});
    await page.locator('[data-skill-edit-toggle]').click();
    assert.ok(await gradeSave.isDisabled());
    await gradeEditor.locator('[data-grade-chip="0"]').click();
    await valuesDialog.getByRole('button', {name:'Applica'}).click();
    assert.ok(await gradeSave.isDisabled());
    await gradeEditor.locator('[data-grade-chip="2"]').focus();
    await page.keyboard.press('Enter');
    await gated.getByLabel('Dal grado', {exact:true}).fill('4');
    await gated.getByRole('button', {name:'Annulla'}).click();
    assert.ok(await gradeSave.isDisabled());
    await gradeEditor.locator('[data-grade-chip="2"]').click();
    await gated.getByLabel('Dal grado', {exact:true}).fill('4');
    await gated.getByRole('button', {name:'Applica'}).click();
    await gradeSave.click();
    const extended = await page.evaluate(() => window.gradeSnapshot());
    assert.equal(extended.levels.length, 4);
    assert.doesNotMatch(extended.levels[2].desc, /critico/);
    assert.match(extended.levels[3].desc, /<b>\+5<\/b>.*<em>critico<\/em>/);
    assert.equal(await page.locator('[data-skill-level-editor-tab]').count(), 0);
    await page.locator('[data-skill-editor-detail="node-grades"] > summary').click();
    await page.getByRole('button', {name:'Elimina grado 4'}).click();
    await page.getByRole('dialog').getByRole('button', {name:'Elimina livello'}).click();
    assert.equal(await gradeEditor.locator('[data-grade-chip]').count(), 2);
    await gradeEditor.locator('[data-grade-chip="0"]').evaluate(el => {
        const editor = el.closest('[contenteditable="true"]');
        el.remove();
        editor.dispatchEvent(new InputEvent('input', {bubbles:true, inputType:'deleteContentBackward'}));
    });
    assert.match(await gradeEditor.locator('[data-grade-chip="0"]').textContent(), /1d6/);
    await gradeSave.click();
    await page.evaluate(() => window.mountGrades());
    await page.locator('[data-skill-edit-toggle]').click();
    assert.equal(await gradeEditor.locator('[data-grade-chip]').count(), 1);
    const pruned = await page.evaluate(() => window.gradeSnapshot());
    assert.equal(pruned.levels.length, 3);
    assert.equal(pruned.gradeTemplate.fields.length, 1);
    assert.match(pruned.levels[2].desc, /3d6/);
    assert.doesNotMatch(pruned.levels[2].desc, /critico|\+5|⟦/);
    console.log('OK pipe fields and conditional rich text create grades, validate counts and survive saving, preview and reopening');

    const nodeName = page.locator('[data-node-base-field="title"]');
    const selectedGrade = page.locator('[data-skill-grade-context]');
    const alternateName = page.locator('[data-node-level-field="title"]');
    const gradeNames = page.locator('[data-skill-editor-detail="grade-name"]');
    assert.deepEqual(pruned.levels.map(level => level.title), ['Colpo', '', '']);
    // Reproduce an older tree with the base name explicitly copied into grade II.
    await selectedGrade.selectOption('1');
    await gradeNames.locator('summary').click();
    await alternateName.fill('Colpo');
    await gradeSave.click();
    await page.evaluate(() => window.mountGrades());
    await page.locator('[data-skill-edit-toggle]').click();
    await selectedGrade.selectOption('1');
    await nodeName.fill('');
    await nodeName.pressSequentially('Colpo arcano');
    assert.equal(await alternateName.inputValue(), '');
    assert.equal(await alternateName.getAttribute('placeholder'), 'Colpo arcano');
    assert.equal(await page.locator('[data-skill-simple-preview-title]').textContent(), 'Colpo arcano');
    await gradeSave.click();
    const renamed = await page.evaluate(() => window.gradeSnapshot());
    assert.deepEqual(renamed.levels.map(level => level.title), ['Colpo arcano', 'Colpo arcano', '']);
    assert.deepEqual(renamed.gradeTemplate, pruned.gradeTemplate);
    await page.evaluate(() => window.mountGrades());
    await page.locator('[data-node-id="prova"]').dispatchEvent('mouseenter');
    assert.equal(await panel.locator('.player-skill-info-title').textContent(), 'Colpo arcano');
    assert.equal(await reader.locator('.skill-grade-description').count(), 0);
    assert.equal(await reader.locator('.skill-grade-scale').count(), 1);
    await page.locator('[data-skill-edit-toggle]').click();
    await page.locator('[data-skill-simple-toggle]').click();
    await selectedGrade.selectOption('2');
    if (!await gradeNames.evaluate(el => el.open)) await gradeNames.locator('summary').click();
    await alternateName.fill('Eco');
    await nodeName.fill('');
    await nodeName.pressSequentially('Eco lontana');
    await gradeSave.click();
    const withAlternate = await page.evaluate(() => window.gradeSnapshot());
    assert.deepEqual(withAlternate.levels.map(level => level.title), ['Eco lontana', 'Eco lontana', 'Eco']);
    await page.locator('[data-skill-simple-toggle]').click();
    console.log('OK renames follow copied and inherited titles, keep the compact reader, and preserve intentional alternate names');

    await page.route('**/character-skill-tree.css*', route => route.fulfill({contentType:'text/css', body:css}));
    const iconFile = require.resolve('../assets/img/skill_trees/skill_valdor_mano_tonante.webp');
    const previewFile = require.resolve('../assets/img/skill_trees/skill_valdor_risonanza_tonante.webp');
    let missingAssignedIcon = false;
    await page.route('**/assigned.webp', route => route.fulfill(missingAssignedIcon
        ? {contentType:'text/html', body:'<html>Immagine non disponibile</html>'} : {contentType:'image/webp', path:iconFile}));
    await page.goto('https://wiki.test/tree');
    await page.addScriptTag({content:source});
    await page.addScriptTag({path:require.resolve('../assets/js/shared/skill-tree-sheet.js')});
    await page.addScriptTag({path:require.resolve('../assets/js/shared/managed-player-extensions.js')});
    await page.evaluate(() => {
        const desc = '<p>Risveglio</p>';
        let revision = 1;
        let tree = {id:'lila', name:'Albero di Lila', nodes:[{id:'dup', title:'Duplicità', x:50, y:50, desc, baseDesc:desc, flavor:'Una voce, due ombre.', icon:'https://wiki.test/assigned.webp',
            levels:[{desc}, {desc:'<p>Risveglio</p><p>Potere</p><p>Un effetto aggiuntivo.</p>',
                changeNotes:[{id:'nota-dm',type:'added',label:'Regola del DM',before:'',after:'Potere aggiuntivo'}]}]}]};
        window.CriptaApp = {auth:{getToken:()=>'test'}, urls:{api:path => new URL(path, location.origin).href}, api:{
            get: async (path, options) => {
                if (path !== 'api/skill-trees/sheet' || options.query.id !== 'lila') throw new Error('Unexpected collection read: ' + path);
                return {trees:{ok:true,version:revision,data:[structuredClone(tree)],treeRevisions:{lila:revision}},
                    progress:{ok:true,version:0,data:[],stateRevisions:{}}};
            },
            post: async (path, body) => {
                if (path !== 'api/data/skill-trees') throw new Error('Unexpected save: ' + path);
                if (body.expectedTreeRevision !== revision || body.responseMode !== 'revision') throw new Error('Expected a versioned single-tree save');
                tree = structuredClone(body.tree);
                revision++;
                return {saved:true,version:revision,treeId:tree.id,treeRevision:revision};
            }
        }};
        window.savedNode = (index = 0) => tree.nodes[index];
        window.openTree = () => window.CriptaManagedPlayerExtensions.mount(
            {skillTrees:document.querySelector('main')}, {ownerCharacterId:'lila', permissions:{isEditor:true}}
        );
        return window.openTree();
    });
    const save = page.getByRole('button', {name:'Salva albero', exact:true});
    async function formatFirstWord(field, format) {
        await field.locator('p').first().dblclick({position:{x:5, y:8}});
        const selection = await page.evaluate(() => getSelection().toString().trim());
        assert.ok(selection && !/\s/.test(selection), 'Select a single word through the editor');
        await command(format);
        assert.ok(await save.isEnabled(), 'Formatting alone enables Save');
        await save.click();
        assert.ok(await save.isDisabled(), 'The saved format is the new clean state');
    }
    await page.locator('[data-skill-edit-toggle]').click();
    assert.ok(await save.isDisabled());
    await formatFirstWord(input, 'Titolo');
    const baseHeading = '<h4>Risveglio</h4>';
    const savedNode = await page.evaluate(() => window.savedNode());
    assert.equal(savedNode.desc, baseHeading);
    assert.equal(savedNode.baseDesc, baseHeading);
    assert.equal(savedNode.levels[0].desc, baseHeading);
    assert.equal(await input.locator('h4').textContent(), 'Risveglio');
    assert.equal(savedNode.levels[1].desc, baseHeading + '<p>Potere</p><p>Un effetto aggiuntivo.</p>');
    assert.deepEqual(savedNode.levels[1].changeNotes, [{id:'nota-dm',type:'added',label:'Regola del DM',before:'',after:'Potere aggiuntivo'}]);

    const gradeContext = page.locator('[data-skill-grade-context]');
    await page.locator('[data-skill-simple-toggle]').click();
    await gradeContext.selectOption('1');
    assert.equal(await page.locator('[data-grade-text]').count(), 1);
    const shared = page.locator('[data-grade-text]');
    await page.setViewportSize({width:1280, height:880});
    assert.ok(await shared.evaluate(field => {
        const toolbar = field.previousElementSibling;
        if (!toolbar?.matches('[role="toolbar"]')) return false;
        const controls = toolbar.getBoundingClientRect();
        const description = field.getBoundingClientRect();
        return description.top >= controls.bottom && Math.abs(description.width - controls.width) <= 1;
    }), 'The node description sits directly below the full-width toolbar in the advanced editor');
    await page.setViewportSize({width:390, height:844});
    await shared.locator('h4').dblclick({position:{x:5, y:8}});
    assert.equal(await page.evaluate(() => getSelection().toString().trim()), 'Risveglio');
    await command('Grassetto');
    await save.click();
    const formatted = await page.evaluate(() => window.savedNode());
    assert.match(formatted.desc, /<h4><(strong|b)>Risveglio/);
    assert.equal(formatted.levels[1].desc, formatted.desc + '<p>Potere</p><p>Un effetto aggiuntivo.</p>');
    await page.locator('[data-skill-editor-detail="manual-level-1"] > summary').click();
    await page.locator('[data-node-level-change-field="after"]').fill('Potere ampliato');
    await save.click();
    const noted = await page.evaluate(() => window.savedNode());
    assert.equal(noted.levels[1].changeNotes[0].after, 'Potere ampliato');
    assert.equal(noted.gradeTemplate.originalNotes[1][0].after, 'Potere ampliato');
    await page.evaluate(() => window.openTree());
    await page.locator('.player-skill-node[data-node-id="dup"]').dispatchEvent('mouseenter');
    assert.equal(await reader.locator('h4').textContent(), 'Risveglio');
    await page.locator('[data-skill-edit-toggle]').click();
    await gradeContext.selectOption('1');
    assert.equal(await shared.locator('h4').textContent(), 'Risveglio');
    assert.ok(await save.isDisabled());
    console.log('OK one shared editor in guided and advanced mode preserves legacy grade fragments across save/reopen');

    for (const file of ['skill-node-generator.mjs', 'catalog-item-review.mjs', 'skill-node-preview-key.mjs', 'skill-tree-review.mjs', 'skill-tree-icon-pack.mjs', 'icon-reference-picker.mjs']) {
        await page.route('**/' + file + '*', route => route.fulfill({
            path:require.resolve('../assets/js/shared/' + file), contentType:'text/javascript'
        }));
    }
    const proposal = {name:'Eco', flavor:'La seconda ombra risponde.', description:'Ottieni vantaggio alla prova.', questions:[]};
    const icons = new Map();
    const oldIcon = {id:'e3ae8249-32de-4567-b923-9e19fab091b8', name:'Risveglio', description:'Il bersaglio si risveglia.'};
    let imageRequests = 0, reviewRequests = 0;
    let generationRequest;
    await page.route('**/generate-node/*/preview?*', route => route.fulfill({contentType:'image/webp', path:previewFile}));
    await page.route('**/api/skill-trees/generate-node?*', route => {
        if (route.request().method() === 'GET') {
            const params = new URL(route.request().url()).searchParams;
            if (params.has('icons')) {
                const slots = params.get('icons').split(',').map(pair => pair.split('.')[0]);
                return route.fulfill({json:{previews:Object.fromEntries(slots.filter(slot => icons.has(slot)).map(slot => [slot, icons.get(slot)]))}});
            }
            const previous = icons.get(params.get('previewSlot')) || (params.get('legacy') === 'tree' ? oldIcon : null);
            return route.fulfill({json:{preview:previous}});
        }
        generationRequest = route.request().postDataJSON();
        if (generationRequest.mode === 'tree-review') {
            reviewRequests++;
            const proposals = generationRequest.targets.map(({key}) => ({key, description:'', visual:'Un simbolo.'}));
            return route.fulfill({json:{job:{id:generationRequest.requestId, status:'ready', draft:{proposals, visualStyle:'Pergamena'}}}});
        }
        if (generationRequest.mode === 'icon') {
            imageRequests++;
            icons.set(generationRequest.previewSlot, {id:generationRequest.requestId, name:generationRequest.name});
            return route.fulfill({json:{job:{id:generationRequest.requestId, status:'ready', iconId:generationRequest.requestId}}});
        }
        return route.fulfill({json:{job:{id:generationRequest.requestId, status:'ready', draft:proposal}}});
    });
    const generate = page.getByRole('button', {name:'Genera nodo', exact:true});
    await generate.click();
    const dialog = page.getByRole('dialog', {name:'Genera nodo'});
    await dialog.getByRole('img', {name:'Ultima icona generata'}).waitFor();
    assert.ok(await dialog.getByText('Ultima icona generata · Risveglio').isVisible());
    assert.equal(imageRequests, 0);
    await dialog.getByLabel('Appunti del DM').fill('La seconda ombra risponde. Ottieni vantaggio alla prova.');
    await dialog.getByRole('button', {name:'Riscrivi in stile D&D 5e'}).click();
    const subtitle = dialog.getByLabel('Sottotitolo (facoltativo)', {exact:true});
    await subtitle.waitFor();
    assert.equal(generationRequest.examples[0].flavor, 'Una voce, due ombre.');
    assert.equal(await subtitle.inputValue(), proposal.flavor);
    assert.equal(await dialog.getByLabel('Descrizione', {exact:true}).inputValue(), proposal.description);
    const editedFlavor = 'Dal buio risponde un sussurro.';
    await subtitle.fill(editedFlavor);
    await dialog.getByRole('button', {name:'Chiudi'}).click();
    await generate.click();
    assert.equal(await subtitle.inputValue(), editedFlavor);
    await dialog.getByRole('button', {name:"Aggiungi all'albero"}).click();
    await save.click();
    const added = await page.evaluate(() => window.savedNode(1));
    assert.equal(added.title, proposal.name);
    assert.equal(added.flavor, editedFlavor);
    assert.equal(added.desc, '<p>' + proposal.description + '</p>');
    assert.equal(added.icon, '', 'Viewing an earlier preview does not attach it to a new node');
    console.log('OK generated node subtitles can be edited, recovered and saved independently of the rules');

    const openIcon = page.locator('[data-skill-action="regenerate-node-icon"]');
    const nodeDialog = page.locator('dialog[data-skill-node-ai]');
    const referenceId = 'a'.repeat(64) + '.webp';
    let referenceUploads = 0;
    await page.route('**/generate-node/concepts?*', route => {
        referenceUploads++;
        return route.fulfill({json:{uploadId:referenceId}});
    });
    await page.route('**/generate-node/concepts/' + referenceId + '?*', route => route.fulfill({contentType:'image/webp', path:iconFile}));
    const selectNode = id => page.locator('.player-skill-node[data-node-id="' + id + '"]').dispatchEvent('click');
    await selectNode('dup');
    await gradeContext.selectOption('1');
    await openIcon.click();
    await nodeDialog.getByLabel('Immagine di riferimento').setInputFiles(iconFile);
    await nodeDialog.getByText('Immagine allegata.', {exact:true}).waitFor();
    await nodeDialog.getByLabel('Nome del riferimento').fill('Stemma del corvo');
    await nodeDialog.locator('[data-field="direction"]').fill('Due ombre ai lati.');
    await nodeDialog.getByRole('button', {name:'Chiudi'}).click();

    await selectNode(added.id);
    await openIcon.click();
    const iconDialog = page.getByRole('dialog', {name:'Genera icona'});
    await iconDialog.locator('[data-concept-preview][src^="blob:"]').waitFor();
    assert.equal(await iconDialog.getByLabel('Nome del riferimento').inputValue(), 'Stemma del corvo');
    assert.equal(await iconDialog.locator('[data-field="direction"]').inputValue(), '');
    await iconDialog.getByRole('button', {name:'Genera icona', exact:true}).click();
    await iconDialog.locator('[data-preview]').waitFor();
    assert.equal(generationRequest.concept, referenceId);
    assert.equal(generationRequest.conceptName, 'Stemma del corvo');
    assert.equal(referenceUploads, 1);
    await page.evaluate(() => { window.CriptaMedia = {uploadBlob:async () => ({path:'https://wiki.test/assigned.webp'})}; });
    await iconDialog.getByRole('button', {name:'Usa questa icona', exact:true}).click();
    await iconDialog.waitFor({state:'hidden'});
    assert.ok(await save.isEnabled());
    await page.getByRole('button', {name:'Annulla modifiche'}).click();
    await page.getByRole('button', {name:'Ripristina versione salvata'}).click();

    await selectNode('dup');
    await gradeContext.selectOption('0');
    await openIcon.click();
    await nodeDialog.locator('[data-concept-preview][src^="blob:"]').waitFor();
    assert.equal(await nodeDialog.getByLabel('Nome del riferimento').inputValue(), 'Stemma del corvo');
    assert.equal(await nodeDialog.locator('[data-field="direction"]').inputValue(), '');
    await nodeDialog.getByRole('button', {name:'Chiudi'}).click();
    await gradeContext.selectOption('1');
    await openIcon.click();
    assert.equal(await nodeDialog.locator('[data-field="direction"]').inputValue(), 'Due ombre ai lati.');
    await nodeDialog.getByRole('button', {name:'Rimuovi immagine'}).click();
    await nodeDialog.getByRole('button', {name:'Chiudi'}).click();
    await selectNode(added.id);
    await openIcon.click();
    await iconDialog.getByRole('button', {name:'Allega immagine'}).waitFor();
    assert.equal(await iconDialog.getByLabel('Nome del riferimento').inputValue(), '');
    await iconDialog.getByRole('button', {name:'Chiudi'}).click();
    console.log('OK node icons reuse a single named upload across nodes, keep individual directions and honor removal');

    await page.evaluate(() => sessionStorage.clear());
    await openIcon.click();
    await iconDialog.locator('[data-preview]').waitFor();
    assert.ok(await iconDialog.locator('[data-add]').isEnabled());
    assert.equal(imageRequests, 1, 'Reopening in a fresh session should only read the preview');
    await iconDialog.getByRole('button', {name:'Chiudi'}).click();
    await generate.click();
    await dialog.getByRole('button', {name:'Riprendi proposta'}).click();
    assert.equal(await dialog.getByLabel('Nome del nodo').inputValue(), oldIcon.name);
    assert.equal(await dialog.getByLabel('Descrizione', {exact:true}).inputValue(), oldIcon.description);
    assert.ok(await dialog.locator('[data-preview]').isVisible());
    assert.ok(await dialog.getByRole('button', {name:"Aggiungi all'albero"}).isEnabled());
    assert.equal(imageRequests, 1);
    console.log('OK unconfirmed icons reappear from server history without starting another generation');
    await dialog.getByRole('button', {name:'Chiudi'}).click();
    await page.locator('[data-editor-scope="settings"]').click();
    const openReview = page.getByRole('button', {name:'Rivedi tutto l’albero con AI'});
    await openReview.click();
    const review = page.getByRole('dialog', {name:'Revisione AI dell’albero'});
    const assigned = review.getByRole('img', {name:'Icona attuale · Duplicità · Grado 1', exact:true});
    await assigned.waitFor();
    assert.equal(await assigned.getAttribute('src'), 'https://wiki.test/assigned.webp');
    assert.equal(await review.getByRole('img', {name:'Icona del grado base · Duplicità · Grado 2'}).getAttribute('src'), await assigned.getAttribute('src'));
    const eco = review.locator('.skill-tree-review__row').filter({has:page.getByRole('heading', {name:'Eco', exact:true})});
    await eco.getByRole('img', {name:'Ultima icona generata · Eco'}).waitFor();
    assert.ok(await eco.getByText('Nessuna icona').isVisible());
    assert.equal(await eco.getByRole('checkbox', {name:'Applica icona'}).isChecked(), false);
    const downloadPack = review.getByRole('button', {name:'Scarica pacchetto icone'});
    async function checkIconArchive(button, filename, expected) {
        const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
        assert.equal(download.suggestedFilename(), filename);
        const path = await download.path();
        // Read the actual browser download with the platform's archive reader.
        const dir = await mkdtemp(join(dirname(path), 'icons-'));
        if (process.platform === 'win32') execFileSync('tar', ['-xf', path, '-C', dir]);
        else execFileSync('unzip', ['-q', path, '-d', dir]);
        const extracted = await readdir(dir, {recursive:true, withFileTypes:true});
        const names = extracted.filter(e => e.isFile()).map(e => relative(dir, join(e.parentPath, e.name)).split(sep).join('/'));
        assert.deepEqual(names.sort(), Object.keys(expected).sort());
        for (const [name, original] of Object.entries(expected)) {
            assert.deepEqual(await readFile(join(dir, name)), await readFile(original));
        }
    }
    const checkDownload = names => checkIconArchive(downloadPack, 'icone-albero-di-lila.zip',
        Object.fromEntries(names.map(name => [name, name.startsWith('attuali/') ? iconFile : previewFile])));
    const currentFile = 'attuali/n1g1-duplicità-grado-1.webp', proposedFile = 'proposte-ai/n2g1-eco.webp';
    await checkDownload([currentFile, proposedFile]);
    missingAssignedIcon = true;
    await checkDownload([proposedFile]);
    assert.match(await review.locator('[data-download-status]').textContent(), /Impossibile includere Duplicità · Grado 1/);
    missingAssignedIcon = false;
    await checkDownload([currentFile, proposedFile]);
    assert.ok(await save.isDisabled());
    assert.equal(await eco.getByRole('checkbox', {name:'Applica icona'}).isChecked(), false);
    assert.equal(imageRequests, 1);
    assert.equal(reviewRequests, 0);
    console.log('OK ZIP download, partial download and retry preserve assigned and unconfirmed images without generating or applying changes');

    await eco.getByRole('checkbox', {name:'Applica icona'}).check();
    await review.getByRole('button', {name:'Conferma nella bozza (1)'}).click();
    await review.waitFor({state:'hidden'});
    await save.click();
    assert.equal((await page.evaluate(() => window.savedNode(1))).icon, 'https://wiki.test/assigned.webp');
    assert.equal(reviewRequests, 0);

    const ecoSlot = [...icons.keys()][0];
    await openReview.click();
    await review.getByLabel('Testi delle abilità').uncheck();
    await review.getByLabel('Icone delle abilità').check();
    await review.getByRole('button', {name:'Prepara proposte'}).click();
    await review.getByRole('button', {name:'Conferma nella bozza (2)'}).waitFor();
    assert.equal(reviewRequests, 1);
    assert.equal(imageRequests, 3);
    assert.equal(icons.get(ecoSlot).id, generationRequest.requestId);
    assert.equal(await eco.getByRole('img', {name:'Icona proposta · Eco'}).count(), 1);
    await checkDownload([currentFile, 'proposte-ai/n1g1-duplicità-grado-1.webp', 'attuali/n2g1-eco.webp', proposedFile]);
    assert.equal(imageRequests, 3);
    assert.equal(reviewRequests, 1);
    console.log('OK whole-tree review shows assigned, inherited and archived icons before generation and shares new previews by node and grade');

    await page.goto('https://wiki.test/tree');
    await page.addStyleTag({content:css});
    await page.addScriptTag({content:source});
    await page.route('**/grado-tre.bin', route => route.fulfill({contentType:'application/octet-stream', path:previewFile}));
    await page.route('**/altra-icona.webp', route => route.fulfill({contentType:'image/webp', path:iconFile}));
    const exportRequests = [];
    page.on('request', request => {
        if (request.resourceType() === 'fetch') exportRequests.push([request.method(), new URL(request.url()).pathname]);
    });
    await page.evaluate(() => {
        const trees = {
            valdor:{name:'Scudo Guardiano', nodes:[
                {id:'amplifica', title:'Amplificazione Cerebrale', icon:'/assigned.webp',
                    upgrades:[{}, {}, {icon:'media/grado-tre.bin'}, {icon:'/assigned.webp'}]},
                {id:'eco', title:'Eco', icon:'https://wiki.test/assigned.webp'},
                {id:'scelta', title:'Scelta', type:'group', children:['eco'], icon:'/gruppo.webp'}
            ]},
            'campaign-vie':{name:'Vie Arcane', order:1, nodes:[{id:'via', title:'Via', icon:'/altra-icona.webp'}]},
            'campaign-vuoto':{name:'Iniziazione', order:2, nodes:[{id:'inizio', title:'Inizio'}]}
        };
        const progress = [{treeKey:'valdor', characterId:'valdor', unlocked:['amplifica'], levels:{amplifica:1}}];
        const snapshot = JSON.stringify([trees, progress]);
        window.iconDataUnchanged = () => JSON.stringify([trees, progress]) === snapshot;
        document.querySelector('main').append(window.CriptaCharacterSkillTree.buildCards({id:'valdor'}, trees, {
            skillsMemoryCache:trees, skillTreeStatesMemoryCache:progress, skillTreeAuthState:{user:{id:'lettore'}},
            resolveSkillAssetPath:path => path?.startsWith('media/') ? '/' + path.slice(6) : path
        }));
    });
    const treeDownload = page.getByRole('button', {name:'Scarica icone', exact:true});
    const exportStatus = page.locator('.player-skill-tree-card:visible .player-skill-icon-download-status');
    const nextTree = page.getByRole('button', {name:'Albero successivo'});
    assert.equal(await page.locator('[data-skill-edit-toggle]').count(), 0);
    await page.setViewportSize({width:390, height:844});
    assert.ok(await treeDownload.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
    const baseFile = '01-amplificazione-cerebrale-grado-1.webp';
    const thirdGrade = '01-amplificazione-cerebrale-grado-3.webp';
    await checkIconArchive(treeDownload, 'icone-scudo-guardiano.zip', {[baseFile]:iconFile, [thirdGrade]:previewFile});
    assert.deepEqual(exportRequests.splice(0), [['GET','/assigned.webp'], ['GET','/grado-tre.bin']]);
    missingAssignedIcon = true;
    await checkIconArchive(treeDownload, 'icone-scudo-guardiano.zip', {[thirdGrade]:previewFile});
    assert.match(await exportStatus.textContent(), /Impossibile includere Amplificazione Cerebrale · Grado 1/);
    missingAssignedIcon = false;
    exportRequests.length = 0;
    await nextTree.click();
    await checkIconArchive(treeDownload, 'icone-vie-arcane.zip', {'01-via.webp':iconFile});
    assert.deepEqual(exportRequests.splice(0), [['GET','/altra-icona.webp']]);
    await nextTree.click();
    let emptyDownloads = 0;
    page.on('download', () => emptyDownloads++);
    await treeDownload.click();
    await exportStatus.getByText('Nessuna icona assegnata a questo albero.').waitFor();
    assert.equal(emptyDownloads, 0);
    assert.deepEqual(exportRequests, []);
    assert.ok(await page.evaluate(() => window.iconDataUnchanged()));
    console.log('OK readers download only the active tree’s distinct icons, including locked grades, with original bytes and scoped error feedback');
} finally { await browser.close(); }
