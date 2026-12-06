(function () {
    const SKILL_TREE_ICON_SIZE = 256;
    const SKILL_NODE_DRAG_THRESHOLD_PX = 5;
    let skillTreeRuntime = {};
    let PLAYER_SKILL_TREE_KEYS = {};
    let skillsMemoryCache = null;
    let skillTreeStatesMemoryCache = null;
    let skillTreeStatesVersion = null;
    let skillTreeStateRevisions = null;
    let skillTreeStateSaveQueue = Promise.resolve();
    let skillTreeAuthState = null;
    let skillTreeCurrentUserIsDm = false;
    const SKILL_TREE_SIMPLE_EDITOR_STORAGE_KEY = 'sigillo-skill-tree-simple-editor';
    let skillTreeSimpleEditorEnabled = (() => {
        try {
            return window.localStorage.getItem(SKILL_TREE_SIMPLE_EDITOR_STORAGE_KEY) !== 'false';
        } catch (_) {
            return true;
        }
    })();

    function setSkillTreeSimpleEditorEnabled(enabled) {
        skillTreeSimpleEditorEnabled = Boolean(enabled);
        try {
            window.localStorage.setItem(SKILL_TREE_SIMPLE_EDITOR_STORAGE_KEY, skillTreeSimpleEditorEnabled ? 'true' : 'false');
        } catch (_) {
            // La preferenza resta valida per la sessione corrente.
        }
        document.dispatchEvent(new CustomEvent('skill-tree-simple-editor-preference-change', {
            detail: { enabled: skillTreeSimpleEditorEnabled }
        }));
    }

    function applySkillTreeRuntime(context = {}) {
        skillTreeRuntime = context || {};
        PLAYER_SKILL_TREE_KEYS = skillTreeRuntime.PLAYER_SKILL_TREE_KEYS || {};
        skillsMemoryCache = skillTreeRuntime.skillsMemoryCache || null;
        skillTreeStatesMemoryCache = Array.isArray(skillTreeRuntime.skillTreeStatesMemoryCache)
            ? skillTreeRuntime.skillTreeStatesMemoryCache
            : [];
        skillTreeStatesVersion = skillTreeRuntime.skillTreeStatesVersion != null && Number.isFinite(Number(skillTreeRuntime.skillTreeStatesVersion))
            ? Number(skillTreeRuntime.skillTreeStatesVersion)
            : null;
        skillTreeAuthState = skillTreeRuntime.skillTreeAuthState || null;
        skillTreeStateRevisions = skillTreeRuntime.skillTreeStateRevisions && typeof skillTreeRuntime.skillTreeStateRevisions === 'object'
            ? { ...skillTreeRuntime.skillTreeStateRevisions } : null;
        skillTreeCurrentUserIsDm = Boolean(skillTreeRuntime.skillTreeCurrentUserIsDm);
    }

    function updateRuntimeSkillTreeStates(states, version) {
        if (typeof skillTreeRuntime.setSkillTreeStates === 'function') {
            skillTreeRuntime.setSkillTreeStates(states, version, skillTreeStateRevisions);
        }
    }

    function escapeHtml(value) {
        if (typeof skillTreeRuntime.escapeHtml === 'function') return skillTreeRuntime.escapeHtml(value);
        return window.CriptaApp?.utils?.escapeHtml?.(value) || String(value ?? '');
    }

    function normalizeText(value) {
        if (typeof skillTreeRuntime.normalizeText === 'function') return skillTreeRuntime.normalizeText(value);
        return window.CriptaApp?.utils?.normalizeKey?.(value) || String(value ?? '').trim().toLowerCase();
    }

    function slugify(value) {
        if (typeof skillTreeRuntime.slugify === 'function') return skillTreeRuntime.slugify(value);
        return window.CriptaApp?.utils?.slugify?.(value) || normalizeText(value).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    }

    function getCurrentCampaignId() {
        if (typeof skillTreeRuntime.getCurrentCampaignId === 'function') return skillTreeRuntime.getCurrentCampaignId();
        return window.CriptaApp?.campaigns?.currentId?.() || 'cripta-di-sangue';
    }

    function readSharedAuthToken() {
        if (typeof skillTreeRuntime.readSharedAuthToken === 'function') return skillTreeRuntime.readSharedAuthToken();
        return window.CriptaDiscordAuth?.getToken?.() || '';
    }

    function resolveSkillAssetPath(path) {
        if (typeof skillTreeRuntime.resolveSkillAssetPath === 'function') return skillTreeRuntime.resolveSkillAssetPath(path);
        return String(path || '');
    }

    function ensureSkillTreeImageModal() {
        let modal = document.getElementById('image-modal');
        let modalImg = document.getElementById('modal-image-content');
        let closeBtn = document.getElementById('image-modal-close');

        if (!modal) {
            modal = document.createElement('div');
            modal.className = 'image-modal';
            modal.id = 'image-modal';
            document.body.appendChild(modal);
        }

        if (!modalImg || !closeBtn) {
            modal.innerHTML = `
                <div class="image-modal-content">
                    <button class="image-modal-close" id="image-modal-close" type="button" title="Chiudi" aria-label="Chiudi">
                        <i class="fas fa-times" aria-hidden="true"></i>
                    </button>
                    <img alt="" id="modal-image-content">
                </div>
            `;
            modalImg = modal.querySelector('#modal-image-content');
            closeBtn = modal.querySelector('#image-modal-close');
        }

        if (modal.dataset.skillTreeImageModalInitialized !== 'true') {
            const closeModal = () => {
                modal.classList.remove('visible');
                modalImg?.removeAttribute('src');
            };
            modal.dataset.skillTreeImageModalInitialized = 'true';
            closeBtn?.addEventListener('click', closeModal);
            modal.addEventListener('click', (event) => {
                if (modalImg?.contains(event.target) || closeBtn?.contains(event.target)) return;
                closeModal();
            });
            document.addEventListener('keydown', (event) => {
                if (event.key === 'Escape' && modal.classList.contains('visible')) closeModal();
            });
        }

        return { modal, modalImg };
    }

    function openSkillTreeImagePreview(src, alt = '') {
        const source = String(src || '').trim();
        if (!source) return;
        const { modal, modalImg } = ensureSkillTreeImageModal();
        if (!modal || !modalImg) return;
        modalImg.src = source;
        modalImg.alt = alt || 'Immagine abilita';
        modal.classList.add('visible');
    }

    async function resizeImageFileToSquareWebpBlobShared(file, size = SKILL_TREE_ICON_SIZE, quality = 0.86) {
        if (typeof skillTreeRuntime.resizeImageFileToSquareWebpBlobShared === 'function') {
            return skillTreeRuntime.resizeImageFileToSquareWebpBlobShared(file, size, quality);
        }
        throw new Error('Conversione immagine albero non disponibile.');
    }

    async function resizeImageFileToWebpBlobShared(file, maxSize = 1600, quality = 0.86) {
        if (typeof skillTreeRuntime.resizeImageFileToWebpBlobShared === 'function') {
            return skillTreeRuntime.resizeImageFileToWebpBlobShared(file, maxSize, quality);
        }
        throw new Error('Conversione immagine albero non disponibile.');
    }

    async function saveSkillTreesData(trees) {
        if (typeof skillTreeRuntime.saveSkillTreesData !== 'function') throw new Error('Salvataggio albero non disponibile.');
        const result = await skillTreeRuntime.saveSkillTreesData(trees);
        skillsMemoryCache = result?.normalizedTrees || trees;
        if (typeof skillTreeRuntime.setSkillsCache === 'function') {
            skillTreeRuntime.setSkillsCache(skillsMemoryCache, result?.version, result?.treeRevisions);
        }
        return result;
    }

    async function saveSingleSkillTreeData(treeKey, tree, trees, revision) {
        const result = typeof skillTreeRuntime.saveSkillTreeData === 'function'
            ? await skillTreeRuntime.saveSkillTreeData(treeKey, tree, trees, revision)
            : await saveSkillTreesData(trees);
        skillsMemoryCache = result?.normalizedTrees || trees;
        if (typeof skillTreeRuntime.setSkillsCache === 'function') {
            skillTreeRuntime.setSkillsCache(skillsMemoryCache, result?.version, result?.treeRevisions);
        }
        return result;
    }

    async function loadSkillTreeStates() {
        if (typeof skillTreeRuntime.loadSkillTreeStates !== 'function') return skillTreeStatesMemoryCache || [];
        const states = await skillTreeRuntime.loadSkillTreeStates();
        skillTreeStatesMemoryCache = Array.isArray(states) ? states : [];
        return skillTreeStatesMemoryCache;
    }

function isCampaignSharedSkillTree(tree, key = '') {
    if (!tree || typeof tree !== 'object') return false;
    const scope = normalizeText(tree.scope || tree.treeScope || tree.visibility || '');
    if (tree.shared === true || tree.campaignShared === true || tree.global === true) return true;
    if (['campaign', 'campagna', 'shared', 'condiviso', 'global'].includes(scope)) return true;
    const keySlug = slugify(key);
    return keySlug === 'campaign'
        || keySlug === 'campagna'
        || keySlug.startsWith('campaign-')
        || keySlug.startsWith('campagna-')
        || keySlug.startsWith('shared-')
        || keySlug.startsWith('condiviso-');
}

function isArchivedSkillTree(tree) {
    if (!tree || typeof tree !== 'object') return false;
    if (Object.prototype.hasOwnProperty.call(tree, 'archived')) return tree.archived === true;
    const status = normalizeText(tree.status || tree.state || tree.visibility || '');
    return tree.isArchived === true
        || tree.disabled === true
        || ['archived', 'archiviato', 'archive', 'archivio'].includes(status);
}

function isCampaignSharedSkillTreeState(entry) {
    if (!entry || typeof entry !== 'object') return false;
    const scope = normalizeText(entry.scope || entry.stateScope || entry.visibility || '');
    const characterId = slugify(entry.characterId || entry.subjectId || '');
    return entry.shared === true
        || entry.campaignShared === true
        || entry.global === true
        || ['campaign', 'campagna', 'shared', 'condiviso', 'global'].includes(scope)
        || ['campaign', 'campagna', 'global', 'all', 'tutti'].includes(characterId);
}

function getSkillTreeStateSubject(character, treeKey, treeData = null) {
    const shared = isCampaignSharedSkillTree(treeData, treeKey);
    const subjectId = shared ? '__campaign__' : (character?.id || character?.accountId || character?.name || '');
    return {
        shared,
        id: slugify(`${getCurrentCampaignId()}-${treeKey || ''}-${shared ? 'shared' : subjectId}`),
        characterId: shared ? '__campaign__' : (character?.id || ''),
        characterName: shared ? 'Campagna' : (character?.name || character?.id || '')
    };
}

function resolvePlayerSkillTree(characterOrId, allSkillTrees) {
    return resolvePlayerSkillTreeEntry(characterOrId, allSkillTrees)?.tree || null;
}

function resolvePlayerSkillTreeEntry(characterOrId, allSkillTrees) {
    return resolvePlayerSkillTreeEntries(characterOrId, allSkillTrees)[0] || null;
}

function resolvePlayerSkillTreeEntries(characterOrId, allSkillTrees) {
    if (!allSkillTrees || typeof allSkillTrees !== 'object') return [];
    const character = typeof characterOrId === 'object' && characterOrId !== null ? characterOrId : { id: characterOrId };
    const characterId = normalizeText(character.id || character.characterId || '');
    const characterSlug = slugify(character.id || character.characterId || '');
    if (!characterId) return [];

    const results = [];
    const used = new Set();
    const addEntry = (key) => {
        if (!key || used.has(key) || !allSkillTrees[key]) return;
        used.add(key);
        results.push({ key, tree: allSkillTrees[key] });
    };

    Object.entries(allSkillTrees).forEach(([key, tree]) => {
        if (!tree || typeof tree !== 'object') return;
        if (isCampaignSharedSkillTree(tree, key)) {
            if (!character.isNpc) addEntry(key);
            return;
        }
        const normalizedKey = normalizeText(key);
        const owners = [
            tree.characterId,
            tree.ownerCharacterId,
            ...(Array.isArray(tree.characterIds) ? tree.characterIds : []),
            ...(Array.isArray(tree.ownerCharacterIds) ? tree.ownerCharacterIds : [])
        ].map(normalizeText).filter(Boolean);
        if (owners.length) {
            if (owners.includes(characterId)) addEntry(key);
            return;
        }

        const mappedLegacyKey = PLAYER_SKILL_TREE_KEYS[slugify(character.id || '')] || PLAYER_SKILL_TREE_KEYS[characterId] || character.id;
        const normalizedMappedLegacyKey = normalizeText(mappedLegacyKey);
        if (normalizedKey === characterId || (normalizedMappedLegacyKey && normalizedKey === normalizedMappedLegacyKey)) {
            addEntry(key);
            return;
        }
        const keySlug = slugify(key);
        if (characterSlug && (keySlug.startsWith(`${characterSlug}-`) || keySlug.startsWith(`${characterSlug}_`))) {
            addEntry(key);
        }
    });

    const visibleResults = results.filter(entry => !isArchivedSkillTree(entry.tree)
        || canManageSkillTreeDefinition(character, entry.tree, entry.key));

    if (visibleResults.length > 1) {
        visibleResults.sort((left, right) => {
            const leftArchived = isArchivedSkillTree(left.tree) ? 1 : 0;
            const rightArchived = isArchivedSkillTree(right.tree) ? 1 : 0;
            if (leftArchived !== rightArchived) return leftArchived - rightArchived;
            const leftShared = isCampaignSharedSkillTree(left.tree, left.key) ? 1 : 0;
            const rightShared = isCampaignSharedSkillTree(right.tree, right.key) ? 1 : 0;
            if (leftShared !== rightShared) return leftShared - rightShared;
            const leftOrder = Number(left.tree.order ?? 0);
            const rightOrder = Number(right.tree.order ?? 0);
            if (leftOrder !== rightOrder) return leftOrder - rightOrder;
            return String(left.tree.name || left.tree.title || left.key).localeCompare(String(right.tree.name || right.tree.title || right.key), 'it');
        });
    }
    return visibleResults;
}

function getSkillTreeStateKey(character, treeKey, treeData = null) {
    return getSkillTreeStateSubject(character, treeKey, treeData).id;
}

function getCurrentAccountId() {
    const user = skillTreeAuthState?.user || {};
    return slugify(user.accountId || user.id || user.sub || user.discordId || '');
}

function canEditSkillTreeUnlocks(character) {
    if (skillTreeCurrentUserIsDm) return true;
    const user = skillTreeAuthState?.user || {};
    const accountId = String(user.accountId || user.id || user.sub || '').trim();
    const discordId = String(user.discordId || '').trim();
    return Boolean(accountId && character?.accountId && slugify(accountId) === slugify(character.accountId))
        || Boolean(discordId && character?.discordId && String(discordId) === String(character.discordId));
}

function canManagePersonalSkillTrees(character) {
    return skillTreeCurrentUserIsDm || Boolean(character?.isNpc
        && skillTreeRuntime.skillTreeCanManagePersonalTrees && canEditSkillTreeUnlocks(character));
}

function canManageSkillTreeDefinition(character, tree, key = '') {
    if (skillTreeCurrentUserIsDm) return true;
    if (!canManagePersonalSkillTrees(character) || !tree || tree.tree || isCampaignSharedSkillTree(tree, key)) return false;
    const owners = [...new Set([tree.characterId, tree.ownerCharacterId,
        ...(Array.isArray(tree.characterIds) ? tree.characterIds : []),
        ...(Array.isArray(tree.ownerCharacterIds) ? tree.ownerCharacterIds : [])].filter(Boolean).map(String))];
    return owners.length === 1 && owners[0] === character.id;
}

function getCharacterSkillTreeState(character, treeKey, treeData = null) {
    const subject = getSkillTreeStateSubject(character, treeKey, treeData);
    const key = subject.id;
    const characterId = slugify(subject.characterId || character?.id || '');
    const normalizedTreeKey = slugify(treeKey || '');
    const matches = (skillTreeStatesMemoryCache || []).filter((entry) => {
        if (!entry || typeof entry !== 'object') return false;
        if (subject.shared) {
            return isCampaignSharedSkillTreeState(entry)
                && slugify(entry.treeKey || '') === normalizedTreeKey;
        }
        if (isCampaignSharedSkillTreeState(entry)) return false;
        if (entry.id === key || entry.key === key) return true;
        return slugify(entry.characterId || '') === characterId
            && slugify(entry.treeKey || '') === normalizedTreeKey;
    });
    if (!matches.length) return null;
    const sorted = matches.sort((left, right) => {
        const timeDifference = (Date.parse(right.updatedAt || '') || 0) - (Date.parse(left.updatedAt || '') || 0);
        if (subject.shared && timeDifference) return timeDifference;
        const leftExact = left.id === key || left.key === key ? 1 : 0;
        const rightExact = right.id === key || right.key === key ? 1 : 0;
        return rightExact - leftExact || timeDifference;
    });
    // Records are complete snapshots: merging them would restore revoked unlocks.
    return sorted[0] || null;
}

function isSkillTreeGroupNode(node) {
    if (!node || typeof node !== 'object') return false;
    const type = normalizeText(node.type || node.kind || node.nodeType || '');
    return node.group === true || type === 'group' || type === 'gruppo';
}

function getSkillTreeNodeById(treeData, nodeId) {
    const id = String(nodeId || '');
    return (treeData?.nodes || []).find((entry) => String(entry.id) === id) || null;
}

function getSkillTreeGroupChildren(node) {
    const raw = Array.isArray(node?.children)
        ? node.children
        : Array.isArray(node?.childNodes)
            ? node.childNodes
            : Array.isArray(node?.groupChildren)
                ? node.groupChildren
                : Array.isArray(node?.nodeIds)
                    ? node.nodeIds
                    : [];
    const ownId = String(node?.id || '');
    return Array.from(new Set(raw.map(String).map((entry) => entry.trim()).filter((entry) => entry && entry !== ownId)));
}

function setSkillTreeGroupChildren(node, ids) {
    if (!node) return;
    node.children = Array.from(new Set((ids || []).map(String).map((entry) => entry.trim()).filter((entry) => entry && entry !== String(node.id || ''))));
    delete node.childNodes;
    delete node.groupChildren;
    delete node.nodeIds;
}

function getSkillTreeNodeGroup(treeData, nodeId) {
    const id = String(nodeId || '');
    if (!id) return null;
    const node = getSkillTreeNodeById(treeData, id);
    const explicitGroupId = String(node?.groupId || node?.parentGroupId || node?.groupNodeId || '').trim();
    if (explicitGroupId) {
        const explicitGroup = getSkillTreeNodeById(treeData, explicitGroupId);
        if (isSkillTreeGroupNode(explicitGroup)) return explicitGroup;
    }
    return (treeData?.nodes || []).find((entry) => (
        isSkillTreeGroupNode(entry)
        && getSkillTreeGroupChildren(entry).includes(id)
    )) || null;
}

function readSkillTreeChoiceLimit(value, fallback = 1) {
    if (value === null || value === undefined || value === '') return fallback;
    if (String(value).trim().toLowerCase() === 'all') return Infinity;
    const parsed = Math.round(Number(value));
    return Number.isFinite(parsed) ? Math.max(0, parsed) : fallback;
}

function getSkillTreeGroupChoiceLimits(groupNode, totalChildren = 0) {
    const min = readSkillTreeChoiceLimit(groupNode?.minChoices ?? groupNode?.minimumChoices ?? groupNode?.requiredChoices, 1);
    const maxRaw = groupNode?.maxChoices ?? groupNode?.maximumChoices ?? groupNode?.allowedChoices;
    const max = readSkillTreeChoiceLimit(maxRaw, 1);
    const childCount = Math.max(0, Number(totalChildren) || 0);
    const safeMin = Math.max(0, Math.min(Number.isFinite(max) ? max : childCount || min, min));
    const safeMax = Number.isFinite(max) ? Math.max(safeMin, max) : Infinity;
    return { min: safeMin, max: safeMax };
}

function countUnlockedSkillTreeGroupChildren(groupNode, unlocked) {
    const unlockedSet = new Set(Array.from(unlocked || []).map(String));
    return getSkillTreeGroupChildren(groupNode).filter((id) => unlockedSet.has(String(id))).length;
}

function isSkillTreeGroupSatisfied(treeData, groupNode, unlocked) {
    if (!isSkillTreeGroupNode(groupNode)) return false;
    const children = getSkillTreeGroupChildren(groupNode);
    const { min } = getSkillTreeGroupChoiceLimits(groupNode, children.length);
    if (min <= 0) return true;
    return countUnlockedSkillTreeGroupChildren(groupNode, unlocked) >= min;
}

function canUnlockSkillTreeGroupChild(treeData, node, unlocked, externalProgress = {}) {
    const groupNode = getSkillTreeNodeGroup(treeData, node?.id);
    if (!groupNode) return true;
    const groupRequirements = getNodePrerequisites(groupNode, treeData);
    if (!canUnlockSkillNode(groupRequirements, getSkillTreeRequirementMode(groupNode), unlocked, treeData)) return false;
    if (!isSkillTreeExternalRequirementSatisfied(groupNode, externalProgress)) return false;
    const children = getSkillTreeGroupChildren(groupNode);
    const { max } = getSkillTreeGroupChoiceLimits(groupNode, children.length);
    if (!Number.isFinite(max)) return true;
    const selectedCount = countUnlockedSkillTreeGroupChildren(groupNode, unlocked);
    return selectedCount < max || unlocked.has(String(node?.id));
}
function getNodePrerequisites(node, treeData) {
    const explicit = Array.isArray(node.requires) ? node.requires : Array.isArray(node.requirements) ? node.requirements : null;
    if (explicit) return explicit.map(String).filter(Boolean);
    const parents = [];
    (treeData.nodes || []).forEach((candidate) => {
        if (getSkillTreeConnections(candidate).some((connection) => connection.target === String(node.id))) {
            parents.push(String(candidate.id));
        }
    });
    return parents;
}

function normalizeSkillTreeConnection(connection) {
    if (connection && typeof connection === 'object') {
        const target = String(connection.target || connection.to || connection.id || '').trim();
        if (!target) return null;
        return {
            target,
            mode: connection.mode === 'exclusive' || connection.exclusive === true ? 'exclusive' : 'normal'
        };
    }
    const target = String(connection || '').trim();
    return target ? { target, mode: 'normal' } : null;
}

function getSkillTreeConnections(node) {
    if (!Array.isArray(node?.connections)) return [];
    return node.connections
        .map((connection) => normalizeSkillTreeConnection(connection))
        .filter(Boolean);
}

function setSkillTreeConnections(node, connections) {
    node.connections = (connections || []).map((connection) => {
        const normalized = normalizeSkillTreeConnection(connection);
        if (!normalized) return null;
        return normalized.mode === 'exclusive'
            ? { target: normalized.target, mode: 'exclusive' }
            : normalized.target;
    }).filter(Boolean);
}

function extractSkillTreeNodeIdFromIcon(iconPath) {
    const value = String(iconPath || '').trim().split(/[?#]/)[0];
    if (!value) return '';
    const fileName = value.split('/').pop() || '';
    const id = fileName.replace(/\.[a-z0-9]+$/i, '');
    return /^node-[a-z0-9-]+$/i.test(id) ? id : '';
}

function makeUniqueSkillTreeNodeId(baseId, usedIds) {
    const base = slugify(baseId || 'node') || 'node';
    let id = base.startsWith('node-') ? base : `node-${base}`;
    let index = 2;
    while (usedIds.has(id)) {
        id = `${base}-${index}`;
        if (!id.startsWith('node-')) id = `node-${id}`;
        index += 1;
    }
    return id;
}

function chooseSkillTreeDuplicateTarget(sourceNode, candidates) {
    const options = (candidates || []).filter((candidate) => candidate && String(candidate.id) !== String(sourceNode?.id));
    if (!options.length) return candidates?.[0]?.id || '';
    const sourceX = Number(sourceNode?.x) || 0;
    const sourceY = Number(sourceNode?.y) || 0;
    return options
        .slice()
        .sort((left, right) => {
            const leftDistance = Math.hypot((Number(left.x) || 0) - sourceX, (Number(left.y) || 0) - sourceY);
            const rightDistance = Math.hypot((Number(right.x) || 0) - sourceX, (Number(right.y) || 0) - sourceY);
            return leftDistance - rightDistance;
        })[0]?.id || '';
}

function normalizeSkillTreeNodeIds(tree, treeKey = '') {
    if (!tree || !Array.isArray(tree.nodes)) return tree;
    const rawNodes = tree.nodes.map((node, index) => ({
        ...(node || {}),
        id: String(node?.id || `node-${index + 1}`).trim()
    }));
    const counts = rawNodes.reduce((acc, node) => {
        acc.set(node.id, (acc.get(node.id) || 0) + 1);
        return acc;
    }, new Map());
    const usedIds = new Set();
    const duplicateGroups = new Map();
    let changed = false;

    const nodes = rawNodes.map((node, index) => {
        const originalId = node.id;
        let id = originalId;
        if (!id || usedIds.has(id)) {
            const iconId = extractSkillTreeNodeIdFromIcon(node.icon);
            id = iconId && !usedIds.has(iconId)
                ? iconId
                : makeUniqueSkillTreeNodeId(node.title || originalId || `node-${index + 1}`, usedIds);
            changed = true;
        }
        usedIds.add(id);
        const nextNode = { ...node, id };
        if ((counts.get(originalId) || 0) > 1) {
            if (!duplicateGroups.has(originalId)) duplicateGroups.set(originalId, []);
            duplicateGroups.get(originalId).push(nextNode);
        }
        return nextNode;
    });

    if (!changed) return { ...tree, nodes };

    const remapTarget = (sourceNode, targetId) => {
        const target = String(targetId || '').trim();
        const duplicateCandidates = duplicateGroups.get(target);
        if (!duplicateCandidates?.length) return target;
        return chooseSkillTreeDuplicateTarget(sourceNode, duplicateCandidates) || target;
    };

    const remappedNodes = nodes.map((node) => {
        const nextNode = { ...node };
        if (Array.isArray(nextNode.connections)) {
            setSkillTreeConnections(nextNode, getSkillTreeConnections(nextNode).map((connection) => ({
                ...connection,
                target: remapTarget(nextNode, connection.target)
            })));
        }
        if (Array.isArray(nextNode.requires)) {
            nextNode.requires = nextNode.requires.map((id) => remapTarget(nextNode, id)).filter(Boolean);
        }
        if (Array.isArray(nextNode.requirements)) {
            nextNode.requirements = nextNode.requirements.map((id) => remapTarget(nextNode, id)).filter(Boolean);
        }
        ['children', 'childNodes', 'groupChildren', 'nodeIds'].forEach((field) => {
            if (Array.isArray(nextNode[field])) {
                nextNode[field] = nextNode[field].map((id) => remapTarget(nextNode, id)).filter(Boolean);
            }
        });
        return nextNode;
    });

    console.warn('Albero abilita con id nodo duplicati normalizzato:', treeKey || tree.id || tree.name || '', Array.from(duplicateGroups.keys()));
    return { ...tree, nodes: remappedNodes };
}

function getSkillTreeRequirementMode(node) {
    return ['any', 'one'].includes(String(node?.requiresMode || node?.requireMode || node?.requirementMode || '').toLowerCase())
        ? 'any'
        : 'all';
}

function getSkillTreeExternalRequirementPresets(treeData) {
    const source = Array.isArray(treeData?.externalRequirementPresets)
        ? treeData.externalRequirementPresets
        : Array.isArray(treeData?.requirementPresets)
            ? treeData.requirementPresets
            : [];
    const usedIds = new Set();
    return source.reduce((presets, raw, index) => {
        if (!raw || typeof raw !== 'object') return presets;
        const fallbackId = `preset-${index + 1}`;
        let id = String(raw.id || raw.key || fallbackId).trim() || fallbackId;
        if (usedIds.has(id)) id = `${id}-${index + 1}`;
        usedIds.add(id);
        const fallbackLabel = `Requisito predefinito ${index + 1}`;
        const label = String(raw.label || raw.title || raw.name || fallbackLabel).trim() || fallbackLabel;
        const target = Math.max(1, Math.min(999999, Math.round(Number(raw.target ?? raw.required ?? raw.max ?? 1) || 1)));
        presets.push({ id, label, target });
        return presets;
    }, []);
}

function getSkillTreeRequirementProfiles(treeData) {
    const source = Array.isArray(treeData?.requirementProfiles)
        ? treeData.requirementProfiles
        : Array.isArray(treeData?.externalRequirementProfiles)
            ? treeData.externalRequirementProfiles
            : [];
    const usedIds = new Set();
    return source.reduce((profiles, raw, index) => {
        if (!raw || typeof raw !== 'object') return profiles;
        const fallbackId = 'profile-' + (index + 1);
        let id = String(raw.id || raw.key || fallbackId).trim() || fallbackId;
        if (usedIds.has(id)) id = id + '-' + (index + 1);
        usedIds.add(id);
        const label = String(raw.label || raw.name || raw.title || ('Profilo ' + (index + 1))).trim() || ('Profilo ' + (index + 1));
        const requirements = (Array.isArray(raw.requirements) ? raw.requirements : [])
            .map((requirement, requirementIndex) => {
                if (!requirement || typeof requirement !== 'object') return null;
                const requirementLabel = String(requirement.label || requirement.name || ('Requisito ' + (requirementIndex + 1))).trim();
                if (!requirementLabel) return null;
                return {
                    id: String(requirement.id || ('profile-requirement-' + (requirementIndex + 1))).trim(),
                    label: requirementLabel,
                    target: Math.max(1, Math.min(999999, Math.round(Number(requirement.target ?? requirement.required ?? 1) || 1))),
                    level: Math.max(1, Math.round(Number(requirement.level ?? requirement.unlockLevel ?? 1) || 1)),
                    ...(requirement.presetId ? { presetId: String(requirement.presetId) } : {})
                };
            })
            .filter(Boolean);
        profiles.push({ id, label, requirements });
        return profiles;
    }, []);
}

function getSkillTreeNodeProgressionMode(node) {
    const explicit = String(node?.progressionMode || node?.levelMode || '').toLowerCase();
    if (['single', 'tiered'].includes(explicit)) return explicit;
    return getSkillNodeLevels(node).length > 1 ? 'tiered' : 'single';
}

function getSkillTreeRequirementGroupKey(requirement) {
    return String(requirement?.label || 'requisito')
        .toLocaleLowerCase('it')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '') || 'requisito';
}

function getSkillTreePlayerFacingDefinition(treeData) {
    if (!treeData || typeof treeData !== 'object' || !Array.isArray(treeData.nodes)) return treeData;
    const nodes = treeData.nodes;
    const visibleIds = new Set(nodes.map((node) => String(node.id)));
    return {
        ...treeData,
        nodes: nodes.map((node) => {
            const nextNode = {
                ...node,
                connections: getSkillTreeConnections(node).filter((connection) => visibleIds.has(String(connection.target)))
            };
            if (Array.isArray(node.requires)) nextNode.requires = node.requires.map(String).filter((id) => visibleIds.has(id));
            if (Array.isArray(node.requirements)) nextNode.requirements = node.requirements.map(String).filter((id) => visibleIds.has(id));
            if (isSkillTreeGroupNode(node)) {
                nextNode.children = getSkillTreeGroupChildren(node).filter((id) => visibleIds.has(String(id)));
            }
            return nextNode;
        })
    };
}

function validateSkillTreeDefinition(treeData) {
    const nodes = Array.isArray(treeData?.nodes) ? treeData.nodes : [];
    const nodeIds = new Set(nodes.map((node) => String(node.id)));
    const titleCounts = nodes.reduce((counts, node) => {
        const key = String(node?.title || '').trim().toLocaleLowerCase('it');
        if (key) counts.set(key, (counts.get(key) || 0) + 1);
        return counts;
    }, new Map());

    return nodes.map((node, nodeIndex) => {
        const issues = [];
        const title = String(node?.title || '').trim();
        const levels = getSkillNodeLevels(node);
        const requirements = getSkillTreeExternalRequirements(node);
        const incoming = getIncomingSkillTreeConnections(treeData, node.id);
        if (!title || /^nuova abilita$/i.test(title)) {
            issues.push({ code: 'placeholder-title', severity: 'warning', label: 'Titolo provvisorio' });
        }
        if (title && (titleCounts.get(title.toLocaleLowerCase('it')) || 0) > 1) {
            issues.push({ code: 'duplicate-title', severity: 'warning', label: 'Titolo duplicato' });
        }
        if (getSkillTreeNodeProgressionMode(node) === 'tiered') {
            for (let level = 2; level <= levels.length; level += 1) {
                if (!requirements.some((requirement) => requirement.level === level)) {
                    issues.push({ code: 'missing-level-requirement-' + level, severity: 'warning', label: 'Nessun requisito per il livello ' + level });
                }
            }
        }
        const requirementKeys = new Set();
        requirements.forEach((requirement) => {
            const key = getSkillTreeRequirementGroupKey(requirement) + ':' + requirement.level;
            if (requirementKeys.has(key)) {
                issues.push({ code: 'duplicate-external-' + key, severity: 'warning', label: 'Requisito duplicato al livello ' + requirement.level });
            }
            requirementKeys.add(key);
        });
        if (hasExplicitNodePrerequisites(node) && !getExplicitNodePrerequisites(node).length && incoming.length) {
            issues.push({ code: 'empty-explicit-prerequisites', severity: 'warning', label: 'Prerequisiti manuali vuoti nonostante link entranti' });
        }
        getSkillTreeConnections(node).forEach((connection) => {
            if (!nodeIds.has(String(connection.target))) {
                issues.push({ code: 'missing-target-' + connection.target, severity: 'error', label: 'Collegamento verso un nodo inesistente' });
            }
        });
        if (nodeIndex > 0 && !incoming.length) {
            issues.push({ code: 'possible-orphan', severity: 'info', label: 'Nessun collegamento entrante' });
        }
        return {
            nodeId: String(node.id),
            title: title || String(node.id),
            progressionMode: getSkillTreeNodeProgressionMode(node),
            issues
        };
    });
}

function getSkillTreeExternalRequirements(node) {
    const source = Array.isArray(node?.externalRequirements)
        ? node.externalRequirements
        : node?.externalRequirement
            ? [node.externalRequirement]
            : [];
    const maxLevel = isSkillTreeGroupNode(node)
        ? 1
        : Math.max(1, getSkillNodeLevels(node).length);
    const usedIds = new Set();
    return source.reduce((requirements, raw, index) => {
        if (!raw || (typeof raw === 'object' && raw.enabled === false)) return requirements;
        const value = typeof raw === 'string' ? { label: raw } : raw;
        if (!value || typeof value !== 'object') return requirements;
        const fallbackId = `external-${index + 1}`;
        let id = String(value.id || value.key || fallbackId).trim() || fallbackId;
        if (usedIds.has(id)) id = `${id}-${index + 1}`;
        usedIds.add(id);
        const fallbackLabel = source.length > 1 ? `Requisito esterno ${index + 1}` : 'Requisito esterno';
        const label = String(value.label || value.title || value.name || fallbackLabel).trim() || fallbackLabel;
        const target = Math.max(1, Math.min(999999, Math.round(Number(value.target ?? value.required ?? value.max ?? 1) || 1)));
        const level = Math.max(1, Math.min(
            maxLevel,
            Math.round(Number(value.level ?? value.unlockLevel ?? value.forLevel ?? value.targetLevel ?? 1) || 1)
        ));
        const presetId = String(value.presetId || value.templateId || '').trim();
        requirements.push({ id, label, target, level, ...(presetId ? { presetId } : {}) });
        return requirements;
    }, []);
}

function getSkillTreeExternalRequirementsForLevel(node, level = 1) {
    const targetLevel = Math.max(1, Math.round(Number(level) || 1));
    return getSkillTreeExternalRequirements(node)
        .filter((requirement) => requirement.level === targetLevel);
}

function getSkillTreeExternalRequirementStageLabel(requirement) {
    const level = Math.max(1, Math.round(Number(requirement?.level) || 1));
    return level > 1 ? `Livello ${level}` : 'Sblocco nodo';
}

function getSkillTreeExternalProgress(progressMap, nodeId, requirement, fallbackTarget = 1) {
    const normalizedRequirement = requirement && typeof requirement === 'object'
        ? requirement
        : { id: 'external-1', target: requirement || fallbackTarget };
    const nodeProgress = progressMap?.[String(nodeId)];
    const requirementId = String(normalizedRequirement.id || 'external-1');
    const rawValue = nodeProgress && typeof nodeProgress === 'object' && !Array.isArray(nodeProgress)
        ? nodeProgress[requirementId]
        : requirementId === 'external-1'
            ? nodeProgress
            : 0;
    const target = Math.max(1, Number(normalizedRequirement.target) || 1);
    const value = Math.round(Number(rawValue || 0) || 0);
    return Math.max(0, Math.min(target, value));
}

function getSkillTreeExternalProgressMap(node, progressMap, completedThroughLevel = 0) {
    const completedLevel = completedThroughLevel === true
        ? Number.POSITIVE_INFINITY
        : Math.max(0, Math.round(Number(completedThroughLevel) || 0));
    return Object.fromEntries(getSkillTreeExternalRequirements(node).map((requirement) => [
        requirement.id,
        requirement.level <= completedLevel
            ? requirement.target
            : getSkillTreeExternalProgress(progressMap, node?.id, requirement)
    ]));
}

function normalizeSkillTreeExternalProgressState(progressMap) {
    return Object.fromEntries(Object.entries(progressMap || {}).map(([nodeId, value]) => {
        const id = String(nodeId || '');
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            const requirements = Object.fromEntries(Object.entries(value)
                .map(([requirementId, progress]) => [
                    String(requirementId || ''),
                    Math.max(0, Math.round(Number(progress) || 0))
                ])
                .filter(([requirementId]) => requirementId));
            return [id, requirements];
        }
        return [id, Math.max(0, Math.round(Number(value) || 0))];
    }).filter(([nodeId, value]) => (
        nodeId
        && (typeof value === 'number' || Object.keys(value).length > 0)
    )));
}

function isSkillTreeExternalRequirementSatisfied(node, progressMap, level = 1) {
    const requirements = getSkillTreeExternalRequirementsForLevel(node, level);
    return requirements.every((requirement) => (
        getSkillTreeExternalProgress(progressMap, node?.id, requirement) >= requirement.target
    ));
}

function hasExplicitNodePrerequisites(node) {
    return Array.isArray(node?.requires) || Array.isArray(node?.requirements);
}

function getExplicitNodePrerequisites(node) {
    const explicit = Array.isArray(node?.requires)
        ? node.requires
        : Array.isArray(node?.requirements)
            ? node.requirements
            : [];
    return explicit.map(String).filter(Boolean);
}

function setExplicitNodePrerequisites(node, ids) {
    if (!node) return;
    node.requires = Array.from(new Set((ids || []).map(String).filter(Boolean)));
    if ('requirements' in node) delete node.requirements;
}

function addExplicitNodePrerequisite(node, id) {
    if (!node || !id) return;
    setExplicitNodePrerequisites(node, [...getExplicitNodePrerequisites(node), String(id)]);
}

function removeExplicitNodePrerequisite(node, id) {
    if (!node || !id) return;
    setExplicitNodePrerequisites(node, getExplicitNodePrerequisites(node).filter((entry) => String(entry) !== String(id)));
}

function getSkillTreeNodeLabel(treeData, nodeId) {
    const id = String(nodeId || '');
    const node = (treeData?.nodes || []).find((entry) => String(entry.id) === id);
    return node?.title || node?.id || id;
}

function getIncomingSkillTreeConnections(treeData, targetId) {
    const id = String(targetId || '');
    return (treeData?.nodes || []).flatMap((source) => (
        getSkillTreeConnections(source)
            .filter((connection) => connection.target === id)
            .map((connection) => ({
                source: String(source.id),
                target: id,
                mode: connection.mode || 'normal'
            }))
    ));
}

function getSkillNodeSharedFlavor(node) {
    if (!node || typeof node !== 'object') return '';
    if (Object.prototype.hasOwnProperty.call(node, 'flavor')) return String(node.flavor || '');
    if (Object.prototype.hasOwnProperty.call(node, 'baseFlavor')) return String(node.baseFlavor || '');
    const rawLevels = Array.isArray(node.levels)
        ? node.levels
        : Array.isArray(node.upgrades)
            ? node.upgrades
            : Array.isArray(node.variants)
                ? node.variants
                : [];
    return String(rawLevels.find((level) => String(level?.flavor || '').trim())?.flavor || '');
}

function getSkillNodeLevels(node) {
    const rawLevels = Array.isArray(node?.levels)
        ? node.levels
        : Array.isArray(node?.upgrades)
            ? node.upgrades
            : Array.isArray(node?.variants)
                ? node.variants
                : [];
    const sharedFlavor = getSkillNodeSharedFlavor(node);
    const base = {
        title: node?.baseTitle || node?.title || '',
        flavor: sharedFlavor,
        desc: normalizeSkillLevelStoredHtml(node?.baseDesc || node?.desc || ''),
        icon: node?.baseIcon || node?.icon || ''
    };
    const normalized = rawLevels
        .map((level, index) => ({
            label: level?.label || `Livello ${index + 1}`,
            title: level?.title || '',
            flavor: sharedFlavor,
            desc: normalizeSkillLevelStoredHtml(level?.desc || level?.description || ''),
            icon: level?.icon || '',
            changeNotes: normalizeSkillLevelChangeNotes(level)
        }))
        .filter((level) => level.title || level.flavor || level.desc || level.icon || level.label);
    if (!normalized.length) return [base];
    return [
        {
            label: normalized[0]?.label || 'Livello 1',
            ...base
        },
        ...normalized.slice(1)
    ];
}

function cleanSkillLevelHtmlTemplate(template) {
    if (!template?.content) return;
    const comments = document.createTreeWalker(template.content, NodeFilter.SHOW_COMMENT);
    const discardedComments = [];
    while (comments.nextNode()) discardedComments.push(comments.currentNode);
    discardedComments.forEach((entry) => entry.remove());
    template.content
        .querySelectorAll('script, style, iframe, object, embed, .player-skill-level-diff, [data-skill-level-diff], .player-skill-level-future-addition, [data-skill-level-future-addition]')
        .forEach((entry) => entry.remove());
    template.content
        .querySelectorAll('mark, .player-skill-level-change-highlight, .player-skill-level-scaling-token, [data-skill-level-values]')
        .forEach((entry) => entry.replaceWith(document.createTextNode(entry.textContent || '')));
}

function unwrapSkillLevelFormattingElement(entry) {
    if (!entry?.parentNode) return;
    while (entry.firstChild) entry.parentNode.insertBefore(entry.firstChild, entry);
    entry.remove();
}

function preserveSkillLevelTextLineBreaks(root) {
    if (!root || typeof document === 'undefined' || typeof NodeFilter === 'undefined') return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let node = walker.nextNode();
    while (node) {
        const value = String(node.nodeValue || '');
        if (/[\r\n]/.test(value) && value.trim()) textNodes.push(node);
        node = walker.nextNode();
    }

    textNodes.forEach((textNode) => {
        const value = String(textNode.nodeValue || '').replace(/\r\n?/g, '\n');
        const fragment = document.createDocumentFragment();
        value.split('\n').forEach((line, index) => {
            if (index > 0) fragment.appendChild(document.createElement('br'));
            if (line) fragment.appendChild(document.createTextNode(line));
        });
        textNode.replaceWith(fragment);
    });
}

function replaceSkillLevelBlockWithParagraph(entry) {
    if (!entry?.parentNode) return;
    const paragraph = document.createElement('p');
    while (entry.firstChild) paragraph.appendChild(entry.firstChild);
    if (!paragraph.textContent.trim() && !paragraph.querySelector('br')) {
        paragraph.appendChild(document.createElement('br'));
    }
    entry.replaceWith(paragraph);
}

function normalizeSkillLevelStoredHtml(value) {
    const raw = String(value || '').replace(/\u200b/g, '').trim();
    if (!raw) return '';
    if (typeof document === 'undefined') return skillLevelEditorTextToHtml(skillLevelHtmlToEditorText(raw));

    const template = document.createElement('template');
    template.innerHTML = /<[a-z][\s\S]*>/i.test(raw) ? raw : skillLevelEditorTextToHtml(raw);
    cleanSkillLevelHtmlTemplate(template);

    template.content.querySelectorAll('*').forEach((entry) => {
        const tag = entry.tagName.toLowerCase();
        if ((/^h[1-6]$/.test(tag) && tag !== 'h4') || tag === 'section' || tag === 'article') {
            replaceSkillLevelBlockWithParagraph(entry);
            return;
        }
        if (['font', 'small', 'big', 'span'].includes(tag)) {
            unwrapSkillLevelFormattingElement(entry);
            return;
        }
        if (tag === 'div') {
            replaceSkillLevelBlockWithParagraph(entry);
            return;
        }
        if (!['p', 'br', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'h4', 'blockquote'].includes(tag)) {
            entry.replaceWith(document.createTextNode(entry.textContent || ''));
            return;
        }
        Array.from(entry.attributes).forEach((attribute) => entry.removeAttribute(attribute.name));
    });

    preserveSkillLevelTextLineBreaks(template.content);
    return template.innerHTML.trim();
}

function readSkillLevelEditorHtml(editor) {
    const html = editor.isContentEditable
        ? editor.innerHTML.trim() || '<p></p>'
        : skillLevelEditorTextToHtml(editor.value);
    return normalizeSkillLevelStoredHtml(html);
}

const skillRichTextSelectionByEditor = new WeakMap();

function isSkillRichTextRangeInsideEditor(editor, range) {
    if (!(editor instanceof HTMLElement) || !range) return false;
    const container = range.commonAncestorContainer?.nodeType === Node.ELEMENT_NODE
        ? range.commonAncestorContainer
        : range.commonAncestorContainer?.parentElement;
    return Boolean(container && (container === editor || editor.contains(container)));
}

function rememberSkillRichTextSelection(editor) {
    if (!(editor instanceof HTMLElement)) return null;
    const selection = window.getSelection?.();
    if (!selection?.rangeCount) return skillRichTextSelectionByEditor.get(editor) || null;
    const range = selection.getRangeAt(0);
    if (!isSkillRichTextRangeInsideEditor(editor, range)) return skillRichTextSelectionByEditor.get(editor) || null;
    const clone = range.cloneRange();
    skillRichTextSelectionByEditor.set(editor, clone);
    return clone;
}

function restoreSkillRichTextSelection(editor) {
    if (!(editor instanceof HTMLElement)) return null;
    let range = skillRichTextSelectionByEditor.get(editor) || null;
    if (!isSkillRichTextRangeInsideEditor(editor, range)) {
        range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
    }
    const selection = window.getSelection?.();
    selection?.removeAllRanges();
    selection?.addRange(range);
    editor.focus({ preventScroll: true });
    return range;
}

function getSkillRichTextAncestor(node, selector, editor) {
    let element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    while (element && element !== editor) {
        if (element.matches?.(selector)) return element;
        element = element.parentElement;
    }
    return null;
}

function placeSkillRichTextCaretAtEnd(element) {
    if (!element) return;
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    const selection = window.getSelection?.();
    selection?.removeAllRanges();
    selection?.addRange(range);
}

function unwrapSkillRichTextElement(element) {
    if (!element?.parentNode) return;
    const parent = element.parentNode;
    const marker = document.createTextNode('');
    parent.insertBefore(marker, element);
    while (element.firstChild) parent.insertBefore(element.firstChild, element);
    element.remove();
    const range = document.createRange();
    range.setStartBefore(marker);
    range.collapse(true);
    const selection = window.getSelection?.();
    selection?.removeAllRanges();
    selection?.addRange(range);
    marker.remove();
}

function applySkillInlineRichTextCommand(editor, selector, tagName) {
    const range = restoreSkillRichTextSelection(editor);
    if (!range) return;
    const active = getSkillRichTextAncestor(range.commonAncestorContainer, selector, editor);
    if (active) {
        unwrapSkillRichTextElement(active);
        rememberSkillRichTextSelection(editor);
        return;
    }

    const wrapper = document.createElement(tagName);
    if (range.collapsed) {
        wrapper.appendChild(document.createTextNode('\u200b'));
        range.insertNode(wrapper);
        placeSkillRichTextCaretAtEnd(wrapper);
    } else {
        try {
            range.surroundContents(wrapper);
        } catch (_) {
            wrapper.appendChild(range.extractContents());
            range.insertNode(wrapper);
        }
        placeSkillRichTextCaretAtEnd(wrapper);
    }
    rememberSkillRichTextSelection(editor);
}

function applySkillListRichTextCommand(editor, listTagName) {
    const range = restoreSkillRichTextSelection(editor);
    if (!range) return;
    const existingList = getSkillRichTextAncestor(range.commonAncestorContainer, 'ul, ol', editor);
    if (existingList) {
        if (existingList.tagName.toLowerCase() !== listTagName) {
            const replacement = document.createElement(listTagName);
            while (existingList.firstChild) replacement.appendChild(existingList.firstChild);
            existingList.replaceWith(replacement);
            placeSkillRichTextCaretAtEnd(replacement.lastElementChild || replacement);
            rememberSkillRichTextSelection(editor);
            return;
        }
        const fragment = document.createDocumentFragment();
        Array.from(existingList.children).forEach((entry) => {
            const paragraph = document.createElement('p');
            while (entry.firstChild) paragraph.appendChild(entry.firstChild);
            if (!paragraph.textContent.trim()) paragraph.appendChild(document.createElement('br'));
            fragment.appendChild(paragraph);
        });
        const lastParagraph = fragment.lastElementChild;
        existingList.replaceWith(fragment);
        placeSkillRichTextCaretAtEnd(lastParagraph || editor);
        rememberSkillRichTextSelection(editor);
        return;
    }

    const blockParent = getSkillRichTextAncestor(range.commonAncestorContainer, 'blockquote', editor) || editor;
    const intersectingBlocks = Array.from(blockParent.children).filter((entry) => {
        try {
            return range.intersectsNode(entry);
        } catch (_) {
            return false;
        }
    });
    const list = document.createElement(listTagName);
    if (intersectingBlocks.length) {
        blockParent.insertBefore(list, intersectingBlocks[0]);
        intersectingBlocks.forEach((block) => {
            const item = document.createElement('li');
            while (block.firstChild) item.appendChild(block.firstChild);
            if (!item.textContent.trim()) item.appendChild(document.createElement('br'));
            list.appendChild(item);
            block.remove();
        });
    } else {
        const item = document.createElement('li');
        if (range.collapsed) item.appendChild(document.createElement('br'));
        else item.appendChild(range.extractContents());
        list.appendChild(item);
        range.insertNode(list);
    }
    placeSkillRichTextCaretAtEnd(list.lastElementChild || list);
    rememberSkillRichTextSelection(editor);
}

function applySkillBlockRichTextCommand(editor, tagName) {
    const range = restoreSkillRichTextSelection(editor);
    if (!range) return;
    if (tagName === 'blockquote') {
        const existing = getSkillRichTextAncestor(range.commonAncestorContainer, 'blockquote', editor);
        if (existing) {
            const last = existing.lastElementChild;
            existing.replaceWith(...existing.childNodes);
            placeSkillRichTextCaretAtEnd(last || editor);
        } else {
            const blocks = Array.from(editor.children).filter((entry) => range.intersectsNode(entry));
            const quote = document.createElement('blockquote');
            if (blocks.length) {
                editor.insertBefore(quote, blocks[0]);
                blocks.forEach((block) => quote.appendChild(block));
            } else {
                const paragraph = document.createElement('p');
                paragraph.appendChild(range.collapsed ? document.createElement('br') : range.extractContents());
                quote.appendChild(paragraph);
                range.insertNode(quote);
            }
            placeSkillRichTextCaretAtEnd(quote.lastElementChild || quote);
        }
    } else {
        const block = getSkillRichTextAncestor(range.commonAncestorContainer, 'p, h4', editor);
        const blocks = block && range.collapsed ? [block] : Array.from(editor.querySelectorAll('p, h4')).filter((entry) => range.intersectsNode(entry));
        if (blocks.length) {
            let last;
            blocks.forEach((entry) => {
                const replacement = document.createElement(tagName);
                while (entry.firstChild) replacement.appendChild(entry.firstChild);
                entry.replaceWith(replacement);
                last = replacement;
            });
            placeSkillRichTextCaretAtEnd(last);
        } else {
            const element = document.createElement(tagName);
            const item = getSkillRichTextAncestor(range.commonAncestorContainer, 'li', editor);
            if (item && range.collapsed) {
                while (item.firstChild) element.appendChild(item.firstChild);
                item.appendChild(element);
            } else {
                element.appendChild(range.collapsed ? document.createElement('br') : range.extractContents());
                range.insertNode(element);
            }
            placeSkillRichTextCaretAtEnd(element);
        }
    }
    rememberSkillRichTextSelection(editor);
}

function renderSkillRichTextToolbar(label = 'Formato descrizione', attribute = 'data-skill-level-rich-command') {
    const commands = [
        ['formatParagraph', 'paragraph', 'Testo'],
        ['formatHeading', 'heading', 'Titolo'],
        ['bold', 'bold', 'Grassetto'],
        ['italic', 'italic', 'Corsivo'],
        ['underline', 'underline', 'Sottolineato'],
        ['insertUnorderedList', 'list-ul', 'Elenco puntato'],
        ['insertOrderedList', 'list-ol', 'Elenco numerato'],
        ['formatCallout', 'quote-left', 'Riquadro']
    ];
    return `<div class="player-skill-rich-toolbar player-skill-level-rich-toolbar" role="toolbar" aria-label="${escapeHtml(label)}">${commands.map(([command, icon, text]) =>
        `<button type="button" ${attribute}="${command}" title="${text}" aria-label="${text}" aria-pressed="false"><i class="fas fa-${icon}" aria-hidden="true"></i><span>${text}</span></button>`
    ).join('')}</div><p class="player-skill-rich-help">Seleziona il testo da formattare. Usa Titolo per separare le regole e Riquadro per evidenziare un effetto speciale.</p>`;
}

function updateSkillRichTextToolbarState(editor) {
    if (!(editor instanceof HTMLElement)) return;
    const toolbar = editor.parentElement?.querySelector?.('.player-skill-rich-toolbar');
    if (!toolbar) return;
    const selection = window.getSelection?.();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : skillRichTextSelectionByEditor.get(editor);
    const container = isSkillRichTextRangeInsideEditor(editor, range) ? range.commonAncestorContainer : null;
    const commandSelectors = {
        bold: 'strong, b',
        italic: 'em, i',
        underline: 'u',
        insertUnorderedList: 'ul',
        insertOrderedList: 'ol',
        formatHeading: 'h4',
        formatParagraph: 'p',
        formatCallout: 'blockquote'
    };
    toolbar.querySelectorAll('[data-skill-rich-command], [data-skill-level-rich-command]').forEach((button) => {
        const command = button.dataset.skillRichCommand || button.dataset.skillLevelRichCommand || '';
        const active = Boolean(container && commandSelectors[command]
            && getSkillRichTextAncestor(container, commandSelectors[command], editor));
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
        button.classList.toggle('is-active', active);
    });
}

function applySkillRichTextCommand(editor, command) {
    if (!(editor instanceof HTMLElement)) return;
    if (command === 'bold') applySkillInlineRichTextCommand(editor, 'strong, b', 'strong');
    else if (command === 'italic') applySkillInlineRichTextCommand(editor, 'em, i', 'em');
    else if (command === 'underline') applySkillInlineRichTextCommand(editor, 'u', 'u');
    else if (command === 'insertUnorderedList') applySkillListRichTextCommand(editor, 'ul');
    else if (command === 'insertOrderedList') applySkillListRichTextCommand(editor, 'ol');
    else if (command === 'formatHeading') applySkillBlockRichTextCommand(editor, 'h4');
    else if (command === 'formatParagraph') applySkillBlockRichTextCommand(editor, 'p');
    else if (command === 'formatCallout') applySkillBlockRichTextCommand(editor, 'blockquote');
    updateSkillRichTextToolbarState(editor);
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'formatChange' }));
}

function insertSanitizedSkillRichTextFromClipboard(editor, event) {
    if (!(editor instanceof HTMLElement) || !event?.clipboardData) return false;
    const containsImage = Array.from(event.clipboardData.files || [])
        .some((entry) => /^image\//i.test(entry.type || ''));
    if (containsImage) return false;
    const clipboardHtml = event.clipboardData.getData('text/html');
    const clipboardText = event.clipboardData.getData('text/plain');
    if (!clipboardHtml && !clipboardText) return false;
    event.preventDefault();
    const safeHtml = normalizeSkillLevelStoredHtml(clipboardHtml || clipboardText) || '<p><br></p>';
    const template = document.createElement('template');
    template.innerHTML = safeHtml;
    const range = restoreSkillRichTextSelection(editor);
    if (!range) return true;
    range.deleteContents();
    const fragment = template.content.cloneNode(true);
    const insertedNodes = Array.from(fragment.childNodes);
    range.insertNode(fragment);
    const lastNode = insertedNodes[insertedNodes.length - 1];
    if (lastNode?.parentNode) {
        const nextRange = document.createRange();
        nextRange.setStartAfter(lastNode);
        nextRange.collapse(true);
        const selection = window.getSelection?.();
        selection?.removeAllRanges();
        selection?.addRange(nextRange);
    }
    rememberSkillRichTextSelection(editor);
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
    return true;
}

function isSkillTreeVersionConflict(error) {
    return Number(error?.response?.status || error?.status || 0) === 409
        || String(error?.payload?.code || error?.code || '').toUpperCase() === 'VERSION_CONFLICT';
}

function openSkillTreeChoiceDialog({ title, message, details = [], actions = [] }) {
    return new Promise((resolve) => {
        const dialog = document.createElement('dialog');
        dialog.className = 'player-skill-choice-dialog';
        const detailItems = details.filter(Boolean).map((entry) => '<li>' + escapeHtml(entry) + '</li>').join('');
        const actionButtons = actions.map((action) => (
            '<button type="button" class="player-skill-action-button '
            + (action.className || '') + '" data-skill-dialog-value="' + escapeHtml(action.value) + '">'
            + (action.icon ? '<i class="fas ' + escapeHtml(action.icon) + '" aria-hidden="true"></i>' : '')
            + escapeHtml(action.label) + '</button>'
        )).join('');
        dialog.innerHTML = '<div class="player-skill-choice-dialog-card">'
            + '<header><span>Editor albero</span><h3>' + escapeHtml(title) + '</h3></header>'
            + '<p>' + escapeHtml(message) + '</p>'
            + (detailItems ? '<ul>' + detailItems + '</ul>' : '')
            + '<div class="player-skill-choice-dialog-actions">' + actionButtons
            + '<button type="button" class="player-skill-action-button" data-skill-dialog-cancel>Annulla</button>'
            + '</div></div>';
        const finish = (value) => {
            if (dialog.open) dialog.close();
            dialog.remove();
            resolve(value);
        };
        dialog.addEventListener('cancel', (event) => {
            event.preventDefault();
            finish(null);
        }, { once: true });
        dialog.addEventListener('click', (event) => {
            if (event.target === dialog || event.target.closest('[data-skill-dialog-cancel]')) {
                finish(null);
                return;
            }
            const action = event.target.closest('[data-skill-dialog-value]');
            if (action) finish(action.dataset.skillDialogValue || null);
        });
        document.body.appendChild(dialog);
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else {
            const fallbackAction = actions[0]?.value || null;
            finish(window.confirm(message) ? fallbackAction : null);
        }
    });
}

function syncSkillNodeBaseLevel(node) {
    if (!node || isSkillTreeGroupNode(node)) return [];
    if (!Array.isArray(node.levels)) {
        const legacy = Array.isArray(node.upgrades) ? node.upgrades : node.variants;
        node.levels = Array.isArray(legacy) ? structuredClone(legacy) : [];
    }
    const previous = node.levels[0] && typeof node.levels[0] === 'object' ? node.levels[0] : {};
    node.levels[0] = {
        ...previous,
        label: previous.label || 'Livello 1',
        title: node.title || '',
        flavor: node.flavor || '',
        desc: normalizeSkillLevelStoredHtml(node.desc || ''),
        icon: node.icon || ''
    };
    return node.levels;
}

function skillLevelHtmlToEditorText(value) {
    const raw = String(value || '').replace(/\u200b/g, '').trim();
    if (!raw) return '';
    if (!/<[a-z][\s\S]*>/i.test(raw)) return raw;

    const withBreaks = raw
        .replace(/<br\s*\/?>(?!\n)/gi, '\n')
        .replace(/<\/li>\s*<li[^>]*>/gi, '</li>\n<li>')
        .replace(/<\/(p|div|blockquote|h[1-6])>\s*<(p|div|blockquote|h[1-6])[^>]*>/gi, '</$1>\n\n<$2>');

    if (typeof document !== 'undefined') {
        const template = document.createElement('template');
        template.innerHTML = withBreaks;
        cleanSkillLevelHtmlTemplate(template);
        return String(template.content?.textContent || withBreaks)
            .replace(/\u00a0/g, ' ')
            .replace(/[ \t]+\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
    }

    return withBreaks
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ')
        .trim();
}

function skillLevelEditorTextToHtml(value) {
    const text = String(value || '').replace(/\r\n/g, '\n').trim();
    if (!text) return '';
    return text.split(/\n{2,}/)
        .map((block) => block.trim())
        .filter(Boolean)
        .map((block) => {
            const lines = block.split(/\n/).map((line) => line.trim()).filter(Boolean);
            if (lines.length && lines.every((line) => /^[-*]\s+/.test(line))) {
                return '<ul>' + lines.map((line) => '<li>' + escapeHtml(line.replace(/^[-*]\s+/, '')) + '</li>').join('') + '</ul>';
            }
            return '<p>' + escapeHtml(block).replace(/\n/g, '<br>') + '</p>';
        })
        .join('');
}

function extractSkillLevelDiffText(value) {
    return skillLevelHtmlToEditorText(value).replace(/\s+/g, ' ').trim();
}

function getCommonSuffixLength(left, right, prefixLength) {
    let count = 0;
    const max = Math.min(left.length, right.length) - prefixLength;
    while (count < max && left[left.length - 1 - count] === right[right.length - 1 - count]) {
        count += 1;
    }
    return count;
}

function buildSkillLevelTextDiff(previousValue, currentValue) {
    const previous = extractSkillLevelDiffText(previousValue);
    const current = extractSkillLevelDiffText(currentValue);
    if (!previous && !current) return { state: 'empty' };
    if (previous === current) return { state: 'same' };

    let prefixLength = 0;
    while (
        prefixLength < previous.length
        && prefixLength < current.length
        && previous[prefixLength] === current[prefixLength]
    ) {
        prefixLength += 1;
    }

    const suffixLength = getCommonSuffixLength(previous, current, prefixLength);
    const previousEnd = suffixLength ? previous.length - suffixLength : previous.length;
    const currentEnd = suffixLength ? current.length - suffixLength : current.length;

    return {
        state: 'changed',
        before: previous.slice(prefixLength, previousEnd).trim(),
        after: current.slice(prefixLength, currentEnd).trim()
    };
}

function getEditableLevelDescription(level) {
    return normalizeSkillLevelStoredHtml(level?.desc || level?.description || '');
}

function normalizeSkillLevelChangeNotes(level) {
    const source = Array.isArray(level?.changeNotes) ? level.changeNotes : [];
    return source.map((entry, index) => {
        const value = entry && typeof entry === 'object' ? entry : { label: entry };
        const type = ['added', 'removed'].includes(String(value.type || '').toLowerCase())
            ? String(value.type).toLowerCase()
            : 'changed';
        const fallbackId = 'change-' + (index + 1);
        return {
            ...value,
            id: String(value.id || fallbackId).trim() || fallbackId,
            type,
            label: String(value.label || '').trim(),
            before: String(value.before || '').trim(),
            after: String(value.after || '').trim()
        };
    }).filter((entry) => entry.label || entry.before || entry.after);
}

function skillGradeText(value) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function skillGradeFragment(html) {
    const block = normalizeSkillLevelStoredHtml('<blockquote>' + String(html || '') + '</blockquote>');
    return block.replace(/^<blockquote>/, '').replace(/<\/blockquote>$/, '');
}

function skillGradeValue(field, grade) {
    return field.rich ? skillLevelHtmlToEditorText(field.values[grade]) : field.values[grade];
}

function hasInlineGradeScale(field) {
    return !field.rich && field.values.length > 1 && field.values.join('/').length <= 48
        && field.values.every(value => value.trim() && !/[\r\n]/.test(value))
        && new Set(field.values.map(value => value.trim())).size > 1;
}

function renderInlineGradeScale(field, preview, current) {
    const labels = [];
    const steps = field.values.map((raw, index) => {
        const value = raw.trim();
        const isCurrent = index === current;
        const isPreview = index === preview && !isCurrent;
        const status = isCurrent ? ', attuale' : isPreview ? ', in anteprima' : '';
        const label = `Grado ${skillGradeNumber(index + 1)}, ${value}${status}`;
        labels.push(label);
        const state = isCurrent ? ' is-current' : isPreview ? ' is-preview' : '';
        return `<span class="skill-grade-step${state}" title="${escapeHtml(label)}">${skillGradeText(value)}</span>`;
    });
    const selected = field.values[preview];
    const label = [field.displayLabel || field.label, ...labels].join('. ');
    const scale = `<span class="skill-grade-value skill-grade-scale" role="group" aria-label="${escapeHtml(label)}"><span aria-hidden="true">${steps.join('<span class="skill-grade-slash">/</span><wbr>')}</span></span>`;
    return selected.match(/^\s*/)[0] + scale + selected.match(/\s*$/)[0];
}

function skillGradeHtml(model, grade, mode = 'read', current = grade) {
    return model.html.replace(/⟦(\d+)⟧/g, (marker, index) => {
        const field = model.fields[index];
        if (!field) return marker;
        if (mode === 'edit') {
            const label = field.displayLabel || field.label;
            return `<span class="skill-grade-chip" role="button" tabindex="0" contenteditable="false" data-grade-chip="${index}" aria-label="Modifica i valori di ${escapeHtml(label)}">${skillGradeText(label)}</span>`;
        }
        if (field.rich) return skillGradeFragment(field.values[grade]);
        const value = skillGradeText(field.values[grade]);
        if (mode !== 'highlight') return value;
        return hasInlineGradeScale(field) ? renderInlineGradeScale(field, grade, current)
            : `<span class="skill-grade-value">${value}</span>`;
    });
}

function skillGradeChanges(model, index) {
    if (!index) return [];
    return model.fields.filter(field => field.values[index] !== field.values[index - 1])
        .map(field => ({type: 'changed', label: field.label, before: skillGradeValue(field, index - 1), after: skillGradeValue(field, index)}));
}

// The two Intelligence bonuses often have identical values. Identify their owners
// from the sentences and retain all prose outside the four captured values.
function getLegacyAmplificationModel(node, levels) {
    if (node.id !== 'node-mrkweb9w' || levels.length < 2) return null;
    const baseText = node.baseDesc || node.desc;
    const firstText = levels[0]?.desc || levels[0]?.description;
    if (baseText && firstText && normalizeSkillLevelStoredHtml(baseText) !== normalizeSkillLevelStoredHtml(firstText)) return null;
    const slots = [
        ['Punteggio Intelligenza Valdor', 'Intelligenza di Valdor', /(Ottieni un bonus di )(\+\d+)(?= a Intelligenza)/g],
        ['Punteggio Intelligenza Velkarya', 'Intelligenza di Velkarya', /(Velkarya ottiene un bonus di )(\+\d+)(?= a Intelligenza)/g],
        ['Livello Chierico Velkarya', 'Livello da chierico', /(è un chierico di )(\d+°)(?= livello)/g],
        ['Resistenza Velkarya', 'Difesa dal fulmine', /(a Intelligenza e )(resistenza|immunità)(?= ai danni da fulmine)/g]
    ];
    const fields = slots.map(([label, displayLabel]) => ({label, displayLabel, values: []}));
    let html;
    for (const [i, level] of levels.entries()) {
        const original = (i === 0 && baseText) || level.desc || level.description || '';
        if (typeof original !== 'string' || !original || /[⟦⟧]/.test(original)) return null;
        let text = original
            .replace(/<br><i>TRATTO DI VELKARYA(?:<br>)*<\/i>/g, '<h4>Tratto di Velkarya</h4>')
            .replace(/<br><i><br><\/i>(?=Dopo la tua modifica)/g, '</p><p>')
            .replace(/<i><\/i>(?=<\/p>)/g, '');
        for (const [column, [, , pattern]] of slots.entries()) {
            const matches = [...text.matchAll(pattern)];
            if (matches.length !== 1) return null;
            fields[column].values.push(matches[0][2]);
            text = text.replace(pattern, (_, prefix) => prefix + '⟦' + column + '⟧');
        }
        if (i && html !== text) return null;
        html = text;
    }
    const model = {html: normalizeSkillLevelStoredHtml(html), fields,
        originalNotes: levels.map(level => structuredClone(level.changeNotes || []))};
    // A later hand-written note may describe an additional effect of its own.
    // Keep that grade in the individual editor if the shared fields cannot explain it.
    for (const [i, level] of levels.entries()) {
        const changes = skillGradeChanges(model, i);
        const supported = normalizeSkillLevelChangeNotes(level).every(note =>
            (i === 2 && note.type === 'changed' && note.label === fields[3].label) ||
            changes.some(change => change.type === note.type && change.label === note.label &&
                change.before === note.before && change.after === note.after));
        if (!supported) return null;
    }
    const note = model.originalNotes[2]?.find(entry => entry.label === fields[3].label);
    const defense = fields[3].values[2];
    if (node.gradeTemplate?.review) model.review = {...node.gradeTemplate.review};
    else if (note?.after && !note.after.toLowerCase().includes(defense.toLowerCase())) {
        model.review = {grade: 3, label: 'Difesa contro il fulmine', text: defense, note: note.after, noteId: note.id};
    }
    return model;
}

function originalGradeReviewNote(model, index) {
    if (model.review?.grade !== index + 1 || !model.review.noteId) return null;
    return model.originalNotes?.[index]?.find(note => note.id === model.review.noteId);
}

// Only share legacy text when every complete description and every change note agree.
function getSkillGradeModel(node) {
    if (!node || isSkillTreeGroupNode(node)) return null;
    const levels = node.levels || node.upgrades || node.variants;
    if (!Array.isArray(levels) || !levels.length) return null;
    const texts = getSkillLevelScalingDescriptions({...node, levels});
    const notes = levels.map(normalizeSkillLevelChangeNotes);
    const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
    function matches(model) {
        return texts.every((text, index) => {
            if (skillGradeHtml(model, index) !== text) return false;
            if (!index) return true;
            const original = model.originalNotes?.[index];
            if (Array.isArray(original) && JSON.stringify(notes[index]) === JSON.stringify(normalizeSkillLevelChangeNotes({changeNotes:original}))) return true;
            const changes = skillGradeChanges(model, index);
            const reviewNote = originalGradeReviewNote(model, index);
            const comparable = reviewNote && !changes.some(c => same(c.label, reviewNote.label))
                ? notes[index].filter(n => n.id !== reviewNote.id || JSON.stringify(n) !== JSON.stringify(normalizeSkillLevelChangeNotes({changeNotes:[reviewNote]})[0]))
                : notes[index];
            return comparable.length === changes.length && changes.every(c => comparable.some(n =>
                n.type === c.type && same(n.label, c.label) && same(n.before, c.before) && same(n.after, c.after)));
        });
    }
    const saved = node.gradeTemplate;
    if (saved && typeof saved.html === 'string' && Array.isArray(saved.fields) && saved.fields.every(f =>
        typeof f?.label === 'string' && Array.isArray(f.values) && f.values.length === levels.length && f.values.every(v => typeof v === 'string'))) {
        const model = {...saved, html: normalizeSkillLevelStoredHtml(saved.html)};
        if (matches(model)) return model;
    }
    if (!saved || saved.mode === 'individual') {
        const amplification = getLegacyAmplificationModel(node, levels);
        if (amplification) return amplification;
    }
    if (levels.length < 2 || texts.some(text => /[⟦⟧]/.test(text))) return null;
    const columns = new Map();
    for (let i = 1; i < levels.length; i++) {
        for (const note of notes[i]) {
            if (note.type !== 'changed' || !note.label || !note.before || !note.after) return null;
            const key = note.label.toLowerCase();
            if (!columns.has(key)) columns.set(key, {label: note.label, values: Array(levels.length).fill(note.before)});
            const values = columns.get(key).values;
            if (!same(values[i - 1], note.before)) return null;
            values.fill(note.after, i);
        }
    }
    const fields = [...columns.values()];
    const templates = texts.map((html, grade) => {
        // Stored HTML has already been sanitized. Search text only, never tag names or attributes.
        const parts = html.split(/(<[^>]*>)/);
        for (const [index, field] of fields.entries()) {
            const value = field.values[grade];
            const needle = skillGradeText(value).toLowerCase();
            let hit;
            for (let part = 0; part < parts.length; part += 2) {
                const source = parts[part].toLowerCase();
                const start = source.indexOf(needle);
                if (start < 0) continue;
                if (hit || source.indexOf(needle, start + needle.length) >= 0) return null;
                hit = {part, start};
            }
            if (!hit) return null;
            const {part, start} = hit;
            const actual = parts[part].slice(start, start + needle.length);
            field.values[grade] = actual.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
            parts[part] = parts[part].slice(0, start) + '⟦' + index + '⟧' + parts[part].slice(start + needle.length);
        }
        return parts.join('');
    });
    if (templates[0] == null || !templates.every(html => html === templates[0])) return null;
    const model = {html: templates[0], fields};
    return matches(model) ? model : null;
}

function applySkillGradeModel(node, model) {
    node.gradeTemplate = model;
    const levels = syncSkillNodeBaseLevel(node);
    levels.forEach((level, index) => {
        level.desc = skillGradeHtml(model, index);
        if ('description' in level) level.description = level.desc;
        if (!index) return;
        const previous = normalizeSkillLevelChangeNotes(level);
        const changes = skillGradeChanges(model, index).map((change, i) => {
            const prior = previous.find(n => n.label.toLowerCase() === change.label.toLowerCase());
            return {...prior, ...change, id:prior?.id || 'grade-' + index + '-' + i};
        });
        const reviewNote = originalGradeReviewNote(model, index);
        if (reviewNote && !changes.some(change => change.label.toLowerCase() === reviewNote.label.toLowerCase())) {
            changes.push({...reviewNote});
        }
        if (changes.length) level.changeNotes = changes;
        else delete level.changeNotes;
    });
    node.desc = levels[0].desc;
    if ('baseDesc' in node) node.baseDesc = node.desc;
}

function skillGradeNumber(value) {
    return ['','I','II','III','IV','V','VI','VII','VIII','IX','X'][value] || String(value);
}

function gradeImportNotes(model) {
    const review = model?.review;
    if (review) return `<aside class="skill-grade-review"><strong>${escapeHtml(review.label)} · Grado ${escapeHtml(skillGradeNumber(review.grade))}</strong>
        <span>Il testo originale riporta «${escapeHtml(review.text)}». La nota del DM riporta «${escapeHtml(review.note)}».</span></aside>`;
    if (!Array.isArray(model?.originalNotes) || !model.originalNotes.some(notes => notes?.length)) return '';
    return '<details class="skill-grade-disclosure"><summary>Note originali del DM</summary>' + model.originalNotes.map((notes,i) =>
        Array.isArray(notes) && notes.length ? '<p><strong>Grado ' + skillGradeNumber(i+1) + '</strong><br>' + notes.map(n =>
            [n.label, [n.before,n.after].filter(Boolean).join(' → ')].filter(Boolean).map(escapeHtml).join(' · ')).join('<br>') + '</p>' : '').join('') + '</details>';
}

// Wide lists of parameters read better with the grades across the top. Long or rich
// progressions keep their existing layout so each value has room for its own text.
function useGradeMatrix(fields, gradeCount) {
    return fields.length >= 3 && gradeCount <= 4 && fields.every(field => !field.rich);
}

function renderGradeMatrix(fields, levels, heading, cell, lastRow = '') {
    const columns = levels.map((_, i) => '<th scope="col">' + heading(i) + '</th>').join('');
    const rows = fields.map((field, column) => `<tr><th scope="row">${escapeHtml(field.displayLabel || field.label)}</th>
        ${levels.map((_, i) => '<td data-grade-label="Grado ' + skillGradeNumber(i + 1) + '">' + cell(field, column, i) + '</td>').join('')}</tr>`).join('');
    return `<div class="skill-grade-table-scroll"><table class="skill-grade-table skill-grade-matrix" aria-label="Valori per grado">
        <thead><tr><th scope="col">Effetto</th>${columns}</tr></thead><tbody>${rows}${lastRow}</tbody></table></div>`;
}

function getEffectiveSkillLevelDescription(node, index) {
    if (!node) return '';
    const descriptions = getSkillLevelScalingDescriptions(node);
    const safeIndex = Math.max(0, Math.round(Number(index) || 0));
    return descriptions[safeIndex]
        || descriptions[safeIndex - 1]
        || normalizeSkillLevelStoredHtml(node.baseDesc || node.desc || '')
        || '<p>Descrizione potenziamento.</p>';
}

function skillTreeReviewSource(tree) {
    const entries = [];
    const nodes = tree.nodes.map((node, n) => {
        const item = {id: node.id, name: node.title || String(node.id), flavor: skillLevelHtmlToEditorText(getSkillNodeSharedFlavor(node)),
            connections: getSkillTreeConnections(node), prerequisites: getNodePrerequisites(node, tree), requiresMode: getSkillTreeRequirementMode(node),
            requirements: getSkillTreeExternalRequirements(node), levels: []};
        if (isSkillTreeGroupNode(node)) {
            const children = getSkillTreeGroupChildren(node), {min, max} = getSkillTreeGroupChoiceLimits(node, children.length);
            return {...item, description: skillLevelHtmlToEditorText(node.desc), group: {children, min, max: Number.isFinite(max) ? max : 'all'}};
        }
        const levels = node.levels?.length ? node.levels : [{}];
        const descriptions = getSkillLevelScalingDescriptions(node);
        const model = levels.length > 1 ? getSkillGradeModel(node) : null;
        if (model) item.template = {text: skillLevelHtmlToEditorText(model.html), variables: model.fields.map((f, i) =>
            ({marker: '⟦' + i + '⟧', label: f.displayLabel || f.label, values: f.values.map((_, grade) => skillGradeValue(f, grade))}))};
        item.levels = levels.map((level, i) => {
            const key = 'n' + (n + 1) + 'g' + (i + 1), name = level.title || item.name;
            const description = skillLevelHtmlToEditorText(descriptions[i]);
            const original = model ? (i === 0 ? item.template.text : '') : (i === 0 || getEditableLevelDescription(level) ? description : '');
            const icon = i === 0 ? node.baseIcon || node.icon || '' : level.icon || '';
            entries.push({key, nodeId: node.id, level: i, label: item.name + (levels.length > 1 ? ' · Grado ' + (i + 1) : ''),
                name, original, description, icon, inheritedIcon: i > 0 && !icon ? node.baseIcon || node.icon || '' : '',
                generateIcon: i === 0 || Boolean(icon), template: i === 0 ? item.template : undefined});
            return {key, name, label: level.label, flavor: skillLevelHtmlToEditorText(level.flavor), description,
                changes: normalizeSkillLevelChangeNotes(level), pointCost: getSkillTreePointCost(tree, node, i + 1)};
        });
        return item;
    });
    return {tree: {name: tree.name || tree.title || '', nodes, requirementProfiles: getSkillTreeRequirementProfiles(tree),
        requirementPresets: getSkillTreeExternalRequirementPresets(tree)}, entries};
}

function applySkillTreeReview(tree, entries, changes, formatText) {
    const nodes = structuredClone(tree.nodes), byId = new Map(nodes.map(node => [node.id, node]));
    const byKey = new Map(entries.map(entry => [entry.key, entry]));
    for (const change of changes) {
        const entry = byKey.get(change.key), node = byId.get(entry.nodeId), level = node.levels[entry.level];
        if (change.text && change.text !== entry.original) {
            const html = formatText(change.text);
            if (entry.template) {
                const model = {...getSkillGradeModel(node), html};
                node.gradeTemplate = model;
                node.levels.forEach((grade, i) => {
                    grade.desc = skillGradeHtml(model, i);
                    if ('description' in grade) grade.description = grade.desc;
                });
            } else {
                level.desc = html;
                if ('description' in level) level.description = html;
            }
            if (!entry.level) {
                node.desc = level.desc;
                if ('baseDesc' in node) node.baseDesc = node.desc;
            }
        }
        if (change.icon) {
            level.icon = change.icon;
            if (!entry.level) {
                node.icon = change.icon;
                if ('baseIcon' in node) node.baseIcon = change.icon;
            }
        }
    }
    tree.nodes = nodes;
}

function getNodeLevelComparisonDescription(node, index) {
    if (!node) return '';
    return getEffectiveSkillLevelDescription(node, Math.max(0, Math.round(Number(index) || 0) - 1));
}

function renderSkillLevelDiffHtml(previousValue, currentValue, index) {
    const previousText = extractSkillLevelDiffText(previousValue);
    const currentText = extractSkillLevelDiffText(currentValue);
    if (!previousText && !currentText) {
        return `<div class="player-skill-level-diff is-empty" data-skill-level-diff="${escapeHtml(index)}">Nessun testo da confrontare.</div>`;
    }
    if (previousText === currentText) {
        return `<div class="player-skill-level-diff is-same" data-skill-level-diff="${escapeHtml(index)}">Nessuna variazione rispetto al livello precedente.</div>`;
    }

    const changes = buildSkillLevelScalingChanges([previousValue, currentValue]);
    const insertions = buildSkillLevelFutureInsertions(previousValue, currentValue)
        .map((entry) => String(entry.text || '').trim())
        .filter(Boolean);
    if (!changes.length && !insertions.length) {
        return `<div class="player-skill-level-diff is-empty" data-skill-level-diff="${escapeHtml(index)}">Testo diverso, ma nessun valore scalabile rilevato.</div>`;
    }

    const changeRows = changes.length ? `
            <div class="player-skill-level-diff-row is-before">
                <span>Prima</span>
                <strong>${escapeHtml(changes.map((change) => change.values[0]).join(' / '))}</strong>
            </div>
            <div class="player-skill-level-diff-row is-after">
                <span>Dopo</span>
                <strong>${escapeHtml(changes.map((change) => change.values[1]).join(' / '))}</strong>
            </div>` : '';
    const insertionRows = insertions.length ? `
            <div class="player-skill-level-diff-row is-added">
                <span>Aggiunto</span>
                <strong>${escapeHtml(insertions.join(' / '))}</strong>
            </div>` : '';

    return `
        <div class="player-skill-level-diff" data-skill-level-diff="${escapeHtml(index)}">
            ${changeRows}
            ${insertionRows}
        </div>
    `;
}

function refreshSkillLevelDiffPreview(row, node, index) {
    const diffElement = row?.querySelector?.('[data-skill-level-diff]');
    if (!diffElement) return;
    const current = getEffectiveSkillLevelDescription(node, index);
    const previous = getNodeLevelComparisonDescription(node, index);
    diffElement.outerHTML = renderSkillLevelDiffHtml(previous, current, index);
}

function buildSkillLevelTextNodeMap(text) {
    const normalized = [];
    const map = [];
    let pendingWhitespaceStart = -1;
    let pendingWhitespaceEnd = -1;

    const flushWhitespace = () => {
        if (pendingWhitespaceStart < 0) return;
        if (normalized.length && normalized[normalized.length - 1] !== ' ') {
            normalized.push(' ');
            map.push({ start: pendingWhitespaceStart, end: pendingWhitespaceEnd });
        }
        pendingWhitespaceStart = -1;
        pendingWhitespaceEnd = -1;
    };

    for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        if (/\s/.test(char)) {
            if (pendingWhitespaceStart < 0) pendingWhitespaceStart = index;
            pendingWhitespaceEnd = index + 1;
            continue;
        }
        flushWhitespace();
        normalized.push(char);
        map.push({ start: index, end: index + 1 });
    }

    return { normalized: normalized.join('').trim(), map };
}

function getSkillLevelHtmlWithTextBreaks(value) {
    return String(value || '')
        .replace(/<br\s*\/?>(?!\n)/gi, '\n')
        .replace(/<\/li>\s*<li[^>]*>/gi, '</li>\n<li>')
        .replace(/<\/(p|div|blockquote|h[1-6])>\s*<(p|div|blockquote|h[1-6])[^>]*>/gi, '</$1>\n\n<$2>');
}

function tokenizeSkillLevelText(text) {
    const tokens = [];
    const source = String(text || '');
    const matcher = /\S+/g;
    let match;
    while ((match = matcher.exec(source))) {
        tokens.push({ value: match[0], start: match.index, end: match.index + match[0].length });
    }
    return tokens;
}

function getSkillLevelScalingDescriptions(node) {
    const rawLevels = Array.isArray(node?.levels) ? node.levels : [];
    const baseDescription = normalizeSkillLevelStoredHtml(node?.baseDesc || node?.desc || getEditableLevelDescription(rawLevels[0]) || '');
    if (!rawLevels.length) return [baseDescription];

    const descriptions = [baseDescription];
    for (let index = 1; index < rawLevels.length; index += 1) {
        descriptions.push(getEditableLevelDescription(rawLevels[index]) || descriptions[index - 1] || baseDescription);
    }
    return descriptions;
}

function normalizeSkillLevelCompareToken(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
        .trim();
}

function getSkillLevelDisplayTokenValue(value) {
    return String(value || '')
        .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
        .trim();
}

function buildSkillLevelTokenAnchors(baseTokens, targetTokens) {
    const base = baseTokens.map((token) => normalizeSkillLevelCompareToken(token.value));
    const target = targetTokens.map((token) => normalizeSkillLevelCompareToken(token.value));
    const rows = base.length + 1;
    const cols = target.length + 1;
    const table = Array.from({ length: rows }, () => Array(cols).fill(0));

    for (let row = base.length - 1; row >= 0; row -= 1) {
        for (let col = target.length - 1; col >= 0; col -= 1) {
            table[row][col] = base[row] && base[row] === target[col]
                ? table[row + 1][col + 1] + 1
                : Math.max(table[row + 1][col], table[row][col + 1]);
        }
    }

    const anchors = [];
    let row = 0;
    let col = 0;
    while (row < base.length && col < target.length) {
        if (base[row] && base[row] === target[col]) {
            anchors.push({ baseIndex: row, targetIndex: col });
            row += 1;
            col += 1;
        } else if (table[row + 1][col] >= table[row][col + 1]) {
            row += 1;
        } else {
            col += 1;
        }
    }
    return anchors;
}

function alignSkillLevelTokensToBase(baseTokens, targetTokens) {
    const aligned = Array(baseTokens.length).fill(undefined);
    const anchors = buildSkillLevelTokenAnchors(baseTokens, targetTokens);
    const allAnchors = [
        { baseIndex: -1, targetIndex: -1 },
        ...anchors,
        { baseIndex: baseTokens.length, targetIndex: targetTokens.length }
    ];

    anchors.forEach((anchor) => {
        aligned[anchor.baseIndex] = targetTokens[anchor.targetIndex]?.value;
    });

    for (let index = 0; index < allAnchors.length - 1; index += 1) {
        const current = allAnchors[index];
        const next = allAnchors[index + 1];
        const baseStart = current.baseIndex + 1;
        const baseEnd = next.baseIndex;
        const targetStart = current.targetIndex + 1;
        const targetEnd = next.targetIndex;
        const baseGap = baseEnd - baseStart;
        const targetGap = targetEnd - targetStart;

        if (baseGap <= 0 || targetGap <= 0 || baseGap !== targetGap) continue;
        for (let offset = 0; offset < baseGap; offset += 1) {
            aligned[baseStart + offset] = targetTokens[targetStart + offset]?.value;
        }
    }

    return aligned;
}


function trimInsertionDuplicateTrailingPunctuation(text, punctuation) {
    if (!punctuation) return text;
    let output = String(text || '');
    punctuation.split('').reverse().forEach((char) => {
        const trimmed = output.trimEnd();
        if (!trimmed.endsWith(char)) return;
        output = trimmed.slice(0, -char.length);
    });
    return output;
}

function buildSkillLevelFutureInsertions(currentHtml, futureHtml) {
    const currentText = skillLevelHtmlToEditorText(currentHtml);
    const futureText = skillLevelHtmlToEditorText(futureHtml);
    const currentTokens = tokenizeSkillLevelText(currentText);
    const futureTokens = tokenizeSkillLevelText(futureText);
    if (!currentTokens.length || !futureTokens.length) return [];

    const anchors = buildSkillLevelTokenAnchors(currentTokens, futureTokens);
    const allAnchors = [
        { baseIndex: -1, targetIndex: -1 },
        ...anchors,
        { baseIndex: currentTokens.length, targetIndex: futureTokens.length }
    ];
    const insertions = [];

    for (let index = 0; index < allAnchors.length - 1; index += 1) {
        const current = allAnchors[index];
        const next = allAnchors[index + 1];
        const currentStart = current.baseIndex + 1;
        const currentEnd = next.baseIndex;
        const futureStart = current.targetIndex + 1;
        const futureEnd = next.targetIndex;
        const currentGap = currentEnd - currentStart;
        const futureGap = futureEnd - futureStart;
        if (currentGap !== 0 || futureGap <= 0) continue;

        const previousCurrentToken = current.baseIndex >= 0 ? currentTokens[current.baseIndex] : null;
        const previousFutureToken = current.targetIndex >= 0 ? futureTokens[current.targetIndex] : null;
        const nextCurrentToken = next.baseIndex < currentTokens.length ? currentTokens[next.baseIndex] : null;
        const nextFutureToken = next.targetIndex < futureTokens.length ? futureTokens[next.targetIndex] : null;
        const textStart = previousFutureToken ? previousFutureToken.end : futureTokens[futureStart]?.start ?? 0;
        const textEnd = nextFutureToken ? nextFutureToken.start : futureTokens[futureEnd - 1]?.end ?? futureText.length;
        let text = futureText.slice(textStart, textEnd);
        let offset = previousCurrentToken ? previousCurrentToken.end : nextCurrentToken?.start ?? currentText.length;

        const punctuation = previousCurrentToken?.value?.match(/[.,;:!?]+$/)?.[0] || '';
        const samePreviousToken = previousCurrentToken && previousFutureToken
            && normalizeSkillLevelCompareToken(previousCurrentToken.value) === normalizeSkillLevelCompareToken(previousFutureToken.value);
        if (punctuation && samePreviousToken && !previousFutureToken.value.endsWith(punctuation)) {
            offset = Math.max(previousCurrentToken.start, previousCurrentToken.end - punctuation.length);
            text = trimInsertionDuplicateTrailingPunctuation(text, punctuation);
        }

        if (!String(text || '').trim()) continue;
        insertions.push({ offset, text });
    }

    return insertions;
}

function markSkillLevelFutureAdditions(levelHtml, futureHtml, levelIndex = 0) {
    if (!futureHtml || typeof document === 'undefined') return levelHtml;
    const insertions = buildSkillLevelFutureInsertions(levelHtml, futureHtml);
    if (!insertions.length) return levelHtml;

    const template = document.createElement('template');
    template.innerHTML = levelHtml;
    const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let fullText = '';
    while (walker.nextNode()) {
        const node = walker.currentNode;
        const start = fullText.length;
        const text = String(node.textContent || '');
        fullText += text;
        textNodes.push({ node, start, end: fullText.length, insertions: [] });
    }

    insertions.forEach((insertion) => {
        const offset = Math.max(0, Math.min(fullText.length, insertion.offset));
        const owner = textNodes.find((entry) => offset >= entry.start && offset <= entry.end) || textNodes[textNodes.length - 1];
        if (!owner) return;
        owner.insertions.push({
            offset: offset - owner.start,
            text: insertion.text
        });
    });

    textNodes.forEach((owner) => {
        if (!owner.insertions.length) return;
        const text = String(owner.node.textContent || '');
        const replacements = [];
        let cursor = 0;
        owner.insertions
            .sort((left, right) => left.offset - right.offset)
            .forEach((insertion) => {
                const offset = Math.max(cursor, Math.min(text.length, insertion.offset));
                if (offset > cursor) replacements.push(document.createTextNode(text.slice(cursor, offset)));
                const span = document.createElement('span');
                span.className = 'player-skill-level-future-addition';
                span.dataset.skillLevelFutureAddition = String(levelIndex + 2);
                span.title = 'Aggiunto dal livello ' + (levelIndex + 2);
                span.textContent = insertion.text;
                replacements.push(span);
                cursor = offset;
            });
        if (cursor < text.length) replacements.push(document.createTextNode(text.slice(cursor)));
        owner.node.replaceWith(...replacements);
    });

    return template.innerHTML;
}

function buildSkillLevelScalingChanges(descriptions) {
    const tokenLists = descriptions.map((description) => tokenizeSkillLevelText(skillLevelHtmlToEditorText(description)));
    const baseTokens = tokenLists[0] || [];
    if (!baseTokens.length || tokenLists.length < 2) return [];

    const alignedLists = tokenLists.map((tokens, index) => (
        index === 0 ? baseTokens.map((token) => token.value) : alignSkillLevelTokensToBase(baseTokens, tokens)
    ));

    const tokenChanges = baseTokens.map((token, tokenIndex) => {
        const rawValues = alignedLists.map((tokens) => tokens[tokenIndex]);
        if (rawValues.some((value) => value === undefined || value === '')) return null;
        const values = rawValues.map(getSkillLevelDisplayTokenValue);
        if (values.some((value) => !value)) return null;
        const uniqueValues = new Set(values.map((value) => normalizeSkillLevelCompareToken(value)));
        if (uniqueValues.size <= 1) return null;
        return {
            tokenIndex,
            values,
            rawValues: rawValues.map((value) => String(value || '').trim())
        };
    }).filter(Boolean);

    return tokenChanges.reduce((groups, change) => {
        const previousGroup = groups[groups.length - 1];
        if (!previousGroup || previousGroup.tokenEnd !== change.tokenIndex) {
            groups.push({
                ...change,
                tokenEnd: change.tokenIndex + 1
            });
            return groups;
        }

        previousGroup.tokenEnd = change.tokenIndex + 1;
        previousGroup.rawValues = previousGroup.rawValues.map((value, levelIndex) => (
            [value, change.rawValues[levelIndex]].filter(Boolean).join(' ')
        ));
        previousGroup.values = previousGroup.rawValues.map(getSkillLevelDisplayTokenValue);
        return groups;
    }, []);
}

function markSkillLevelScalingTokens(levelHtml, changes, levelIndex = 0) {
    if (!changes.length || typeof document === 'undefined') return levelHtml;

    const template = document.createElement('template');
    template.innerHTML = getSkillLevelHtmlWithTextBreaks(levelHtml);
    const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let fullText = '';
    while (walker.nextNode()) {
        const node = walker.currentNode;
        const start = fullText.length;
        const text = String(node.textContent || '');
        fullText += text;
        textNodes.push({ node, start, end: fullText.length, marks: [] });
    }

    const levelTokens = tokenizeSkillLevelText(fullText);
    let tokenCursor = 0;
    changes.forEach((change) => {
        const rawValue = change.rawValues?.[levelIndex] || change.values?.[levelIndex] || '';
        const expectedTokens = tokenizeSkillLevelText(rawValue)
            .map((token) => normalizeSkillLevelCompareToken(token.value))
            .filter(Boolean);
        if (!expectedTokens.length) return;

        let matchIndex = -1;
        for (let index = tokenCursor; index <= levelTokens.length - expectedTokens.length; index += 1) {
            const matches = expectedTokens.every((expected, offset) => (
                normalizeSkillLevelCompareToken(levelTokens[index + offset]?.value) === expected
            ));
            if (matches) {
                matchIndex = index;
                break;
            }
        }
        if (matchIndex < 0) return;
        tokenCursor = matchIndex + expectedTokens.length;

        const firstToken = levelTokens[matchIndex];
        const lastToken = levelTokens[matchIndex + expectedTokens.length - 1];
        const owner = textNodes.find((entry) => firstToken.start >= entry.start && lastToken.end <= entry.end);
        if (owner) {
            owner.marks.push({
                start: firstToken.start - owner.start,
                end: lastToken.end - owner.start,
                values: change.values
            });
            return;
        }

        levelTokens.slice(matchIndex, matchIndex + expectedTokens.length).forEach((token) => {
            const tokenOwner = textNodes.find((entry) => token.start >= entry.start && token.end <= entry.end);
            if (!tokenOwner) return;
            tokenOwner.marks.push({
                start: token.start - tokenOwner.start,
                end: token.end - tokenOwner.start,
                values: change.values
            });
        });
    });

    textNodes.forEach((owner) => {
        if (!owner.marks.length) return;
        const text = String(owner.node.textContent || '');
        const replacements = [];
        let cursor = 0;

        owner.marks
            .sort((left, right) => left.start - right.start)
            .forEach((markData) => {
                if (markData.start < cursor) return;
                if (markData.start > cursor) replacements.push(document.createTextNode(text.slice(cursor, markData.start)));

                const mark = document.createElement('mark');
                mark.className = 'player-skill-level-change-highlight player-skill-level-scaling-token';
                mark.title = markData.values.join(' / ');
                mark.dataset.skillLevelValues = markData.values.join(' / ');
                mark.textContent = text.slice(markData.start, markData.end);
                replacements.push(mark);
                cursor = markData.end;
            });

        if (cursor < text.length) replacements.push(document.createTextNode(text.slice(cursor)));
        owner.node.replaceWith(...replacements);
    });

    return template.innerHTML;
}

// Apply emphasis only to the rendered copy. Existing inline elements, including grade
// values, stay in the DOM and can sit between an opening and a closing delimiter.
function formatSkillReadingEmphasis(container) {
    if (!container.textContent.includes('*')) return;
    const pending = [];
    for (const child of [...container.childNodes]) {
        if (child.nodeType === Node.ELEMENT_NODE) {
            if (!child.matches('span, mark, strong, b, em, i, u, wbr')) pending.length = 0;
            formatSkillReadingEmphasis(child);
            continue;
        }
        if (child.nodeType !== Node.TEXT_NODE) continue;
        const source = child.data;
        const previousChar = child.previousSibling?.textContent.slice(-1) || '';
        const nextChar = child.nextSibling?.textContent.charAt(0) || '';
        let rest = child;
        let offset = 0;
        for (const match of source.matchAll(/\\\*|\*+/g)) {
            const token = match[0];
            const end = match.index + token.length;
            const before = source[match.index - 1] ?? previousChar;
            const after = source[end] ?? nextChar;
            const opening = pending.at(-1);
            const closes = opening?.data === token && /\S/.test(before) && !/[\p{L}\p{N}_]/u.test(after);
            const opens = /\S/.test(after) && !/[\p{L}\p{N}_]/u.test(before);
            const escaped = token.startsWith('\\');
            if (!escaped && (token.length > 3 || (!closes && !opens))) continue;
            const marker = rest.splitText(match.index - offset);
            rest = marker.splitText(token.length);
            offset = end;
            if (escaped) {
                marker.data = token[1];
            } else if (closes) {
                pending.pop();
                const wrapper = document.createElement(token.length === 1 ? 'em' : 'strong');
                const content = token.length === 3 ? wrapper.appendChild(document.createElement('em')) : wrapper;
                opening.replaceWith(wrapper);
                while (wrapper.nextSibling !== marker) content.appendChild(wrapper.nextSibling);
                marker.remove();
            } else {
                pending.push(marker);
            }
        }
    }
}

function formatSkillNodeReadingPanel(panel) {
    panel.querySelectorAll('.player-skill-info-desc:not(.is-editable), .player-skill-info-flavor:not([contenteditable]), [data-skill-simple-preview-desc], [data-skill-simple-preview-flavor]')
        .forEach(formatSkillReadingEmphasis);
}

function renderSkillNodeDescriptionForReading(node, requestedLevelIndex = null) {
    const descriptions = getSkillLevelScalingDescriptions(node);
    const fallbackLevelIndex = Math.round(Number(node?.level) || 1) - 1;
    const levelIndex = Math.max(0, Math.min(
        descriptions.length - 1,
        requestedLevelIndex === null ? fallbackLevelIndex : Math.round(Number(requestedLevelIndex) || 0)
    ));
    const currentDescription = descriptions[levelIndex] || descriptions[0] || '<p>Nessun dettaglio disponibile.</p>';
    if (descriptions.length <= 1) return currentDescription;

    const changes = buildSkillLevelScalingChanges(descriptions);
    return changes.length
        ? markSkillLevelScalingTokens(currentDescription, changes, levelIndex)
        : currentDescription;
}

function trimSkillLevelComparisonText(value, maxLength = 180) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    if (text.length <= maxLength) return text;
    return `${text.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

function renderManualSkillLevelComparison(changeNotes, levelIndex) {
    const rows = changeNotes.map((change) => {
        const label = change.label || 'Modifica';
        if (change.type === 'added' || change.type === 'removed') {
            const isAdded = change.type === 'added';
            const value = isAdded ? change.after : change.before;
            return '<div class="player-skill-level-change-row is-manual ' + (isAdded ? 'is-added' : 'is-removed') + '">'
                + '<span class="player-skill-level-change-kind"><i class="fas ' + (isAdded ? 'fa-plus' : 'fa-minus') + '" aria-hidden="true"></i> ' + (isAdded ? 'Nuovo' : 'Rimosso') + '</span>'
                + '<span><strong class="player-skill-level-change-manual-label">' + escapeHtml(label) + '</strong>'
                + (value ? '<span class="player-skill-level-change-manual-copy">' + escapeHtml(value) + '</span>' : '')
                + '</span></div>';
        }
        return '<div class="player-skill-level-change-row is-manual is-value">'
            + '<span class="player-skill-level-change-context">' + escapeHtml(label) + '</span>'
            + '<span class="player-skill-level-change-values">'
            + '<del>' + escapeHtml(change.before || '—') + '</del>'
            + '<i class="fas fa-arrow-right" aria-hidden="true"></i>'
            + '<strong>' + escapeHtml(change.after || '—') + '</strong>'
            + '</span></div>';
    }).join('');

    return '<section class="player-skill-level-comparison is-manual" aria-label="Confronto curato manualmente">'
        + '<header class="player-skill-level-comparison-head">'
        + '<span>Cosa cambia</span>'
        + '<strong>Livello ' + levelIndex + ' <i class="fas fa-arrow-right" aria-hidden="true"></i> Livello ' + (levelIndex + 1) + '</strong>'
        + '</header><div class="player-skill-level-change-list">' + rows + '</div></section>';
}
function renderSkillNodeLevelComparisonForReading(node, requestedLevelIndex) {
    const descriptions = getSkillLevelScalingDescriptions(node);
    const levelIndex = Math.max(0, Math.min(descriptions.length - 1, Math.round(Number(requestedLevelIndex) || 0)));
    if (levelIndex <= 0 || !descriptions[levelIndex - 1] || !descriptions[levelIndex]) return '';

    const previousDescription = descriptions[levelIndex - 1];
    const currentDescription = descriptions[levelIndex];
    const levelDefinitions = getSkillNodeLevels(node);
    const manualChanges = normalizeSkillLevelChangeNotes(levelDefinitions[levelIndex]);
    if (manualChanges.length) return renderManualSkillLevelComparison(manualChanges, levelIndex);
    const previousText = extractSkillLevelDiffText(previousDescription);
    const currentText = extractSkillLevelDiffText(currentDescription);
    const changes = buildSkillLevelScalingChanges([previousDescription, currentDescription]);
    const previousTokens = tokenizeSkillLevelText(skillLevelHtmlToEditorText(previousDescription));
    const changeRows = changes.slice(0, 8).map((change) => {
        const tokenEnd = Math.max(change.tokenIndex + 1, Number(change.tokenEnd) || 0);
        const start = Math.max(0, change.tokenIndex - 4);
        const end = Math.min(previousTokens.length, tokenEnd + 4);
        const before = previousTokens.slice(start, change.tokenIndex).map((token) => token.value).join(' ');
        const after = previousTokens.slice(tokenEnd, end).map((token) => token.value).join(' ');
        return `
            <div class="player-skill-level-change-row is-value">
                <span class="player-skill-level-change-context">${start > 0 ? '…' : ''}${escapeHtml(before)}</span>
                <span class="player-skill-level-change-values">
                    <del>${escapeHtml(change.rawValues?.[0] || change.values[0])}</del>
                    <i class="fas fa-arrow-right" aria-hidden="true"></i>
                    <strong>${escapeHtml(change.rawValues?.[1] || change.values[1])}</strong>
                </span>
                <span class="player-skill-level-change-context">${escapeHtml(after)}${end < previousTokens.length ? '…' : ''}</span>
            </div>
        `;
    }).join('');
    const hiddenChangeCount = Math.max(0, changes.length - 8);

    const additions = buildSkillLevelFutureInsertions(previousDescription, currentDescription)
        .map((entry) => trimSkillLevelComparisonText(entry.text))
        .filter(Boolean);
    const removals = buildSkillLevelFutureInsertions(currentDescription, previousDescription)
        .map((entry) => trimSkillLevelComparisonText(entry.text))
        .filter(Boolean);
    const additionRows = additions.slice(0, 4).map((text) => `
        <div class="player-skill-level-change-row is-added">
            <span class="player-skill-level-change-kind"><i class="fas fa-plus" aria-hidden="true"></i> Nuovo</span>
            <span>${escapeHtml(text)}</span>
        </div>
    `).join('');
    const removalRows = removals.slice(0, 4).map((text) => `
        <div class="player-skill-level-change-row is-removed">
            <span class="player-skill-level-change-kind"><i class="fas fa-minus" aria-hidden="true"></i> Rimosso</span>
            <span>${escapeHtml(text)}</span>
        </div>
    `).join('');
    const hiddenTextChangeCount = Math.max(0, additions.length - 4) + Math.max(0, removals.length - 4);
    const hasDetectedChanges = Boolean(changeRows || additionRows || removalRows);
    const fallbackRow = hasDetectedChanges
        ? ''
        : previousText === currentText
            ? '<div class="player-skill-level-change-empty"><i class="fas fa-equals" aria-hidden="true"></i> Nessuna variazione rispetto al livello precedente.</div>'
            : `<div class="player-skill-level-change-row is-updated"><span class="player-skill-level-change-kind"><i class="fas fa-pen" aria-hidden="true"></i> Testo aggiornato</span><span>${escapeHtml(trimSkillLevelComparisonText(currentText))}</span></div>`;
    const hiddenRows = hiddenChangeCount + hiddenTextChangeCount;

    return `
        <section class="player-skill-level-comparison" aria-label="Confronto con il livello precedente">
            <header class="player-skill-level-comparison-head">
                <span>Cosa cambia</span>
                <strong>Livello ${levelIndex} <i class="fas fa-arrow-right" aria-hidden="true"></i> Livello ${levelIndex + 1}</strong>
            </header>
            <div class="player-skill-level-change-list">
                ${changeRows}
                ${additionRows}
                ${removalRows}
                ${fallbackRow}
                ${hiddenRows ? `<div class="player-skill-level-change-more">+ ${hiddenRows} altre modifiche nella descrizione completa</div>` : ''}
            </div>
        </section>
    `;
}

function renderSkillLevelChangeNotesEditor(level, levelIndex) {
    const changes = normalizeSkillLevelChangeNotes(level);
    const rows = changes.map((change, changeIndex) => {
        const commonAttributes = ' data-node-level-index="' + escapeHtml(levelIndex) + '" data-node-level-change-index="' + escapeHtml(changeIndex) + '"';
        return '<div class="player-skill-level-change-edit-row" data-skill-level-change-edit-row="' + escapeHtml(changeIndex) + '">'
            + '<label>Tipo<select' + commonAttributes + ' data-node-level-change-field="type">'
            + '<option value="changed"' + (change.type === 'changed' ? ' selected' : '') + '>Modifica</option>'
            + '<option value="added"' + (change.type === 'added' ? ' selected' : '') + '>Nuovo</option>'
            + '<option value="removed"' + (change.type === 'removed' ? ' selected' : '') + '>Rimosso</option>'
            + '</select></label>'
            + '<label>Etichetta<input type="text"' + commonAttributes + ' data-node-level-change-field="label" value="' + escapeHtml(change.label) + '" placeholder="Es. Bonus Intelligenza"></label>'
            + '<label>Prima<input type="text"' + commonAttributes + ' data-node-level-change-field="before" value="' + escapeHtml(change.before) + '" placeholder="Es. +1"></label>'
            + '<label>Dopo<input type="text"' + commonAttributes + ' data-node-level-change-field="after" value="' + escapeHtml(change.after) + '" placeholder="Es. +3"></label>'
            + '<button type="button" class="player-skill-action-button is-danger is-compact" data-skill-action="delete-level-change" data-node-level-index="' + escapeHtml(levelIndex) + '" data-node-level-change-index="' + escapeHtml(changeIndex) + '" aria-label="Rimuovi modifica manuale"><i class="fas fa-trash" aria-hidden="true"></i></button>'
            + '</div>';
    }).join('');

    return '<details class="player-skill-level-change-editor" data-skill-editor-detail="manual-level-' + escapeHtml(levelIndex) + '">'
        + '<summary><span>Riepilogo manuale</span><small>Opzionale · sostituisce il confronto automatico nella scheda</small><strong>' + changes.length + '</strong></summary>'
        + '<div class="player-skill-level-change-edit-list">'
        + (rows || '<p class="player-skill-editor-help">Nessuna modifica manuale: il confronto resta automatico.</p>')
        + '</div>'
        + '<button type="button" class="player-skill-action-button is-compact" data-skill-action="add-level-change" data-node-level-index="' + escapeHtml(levelIndex) + '"><i class="fas fa-plus" aria-hidden="true"></i> Aggiungi modifica</button>'
        + '</details>';
}
function normalizeSkillTreeDefinitionForSave(treeData) {
    if (!treeData || typeof treeData !== 'object') return treeData;
    return {
        ...treeData,
        externalRequirementPresets: getSkillTreeExternalRequirementPresets(treeData),
        requirementProfiles: getSkillTreeRequirementProfiles(treeData),
        nodes: Array.isArray(treeData.nodes)
            ? treeData.nodes.map((node) => {
                const normalizedNode = {
                    ...node,
                    desc: normalizeSkillLevelStoredHtml(node?.desc || ''),
                    levels: Array.isArray(node?.levels)
                        ? node.levels.map((level) => {
                            const normalizedDesc = normalizeSkillLevelStoredHtml(level?.desc || level?.description || '');
                            const changeNotes = normalizeSkillLevelChangeNotes(level);
                            const normalizedLevel = {
                                ...level,
                                desc: normalizedDesc,
                                ...(level && Object.prototype.hasOwnProperty.call(level, 'description') ? { description: normalizedDesc } : {})
                            };
                            if (changeNotes.length) normalizedLevel.changeNotes = changeNotes;
                            else delete normalizedLevel.changeNotes;
                            return normalizedLevel;
                        })
                        : node?.levels
                };
                delete normalizedNode.editorStatus;
                delete normalizedNode.workflowStatus;
                if (!isSkillTreeGroupNode(normalizedNode)) syncSkillNodeBaseLevel(normalizedNode);
                const externalRequirements = getSkillTreeExternalRequirements(normalizedNode);
                if (externalRequirements.length) normalizedNode.externalRequirements = externalRequirements;
                else delete normalizedNode.externalRequirements;
                delete normalizedNode.externalRequirement;
                if (isSkillTreeGroupNode(normalizedNode)) {
                    const children = getSkillTreeGroupChildren(normalizedNode);
                    const limits = getSkillTreeGroupChoiceLimits(normalizedNode, children.length);
                    normalizedNode.type = 'group';
                    normalizedNode.children = children;
                    normalizedNode.minChoices = limits.min;
                    normalizedNode.maxChoices = Number.isFinite(limits.max) ? limits.max : 'all';
                    delete normalizedNode.childNodes;
                    delete normalizedNode.groupChildren;
                    delete normalizedNode.nodeIds;
                    delete normalizedNode.levels;
                }
                return normalizedNode;
            })
            : treeData.nodes
    };
}

function applySkillNodeLevel(node, levelValue) {
    const levels = getSkillNodeLevels(node);
    const sharedFlavor = getSkillNodeSharedFlavor(node);
    const maxLevel = levels.length;
    const level = Math.max(1, Math.min(maxLevel, Math.round(Number(levelValue) || 1)));
    const data = levels[level - 1] || levels[0] || {};
    return {
        ...node,
        baseTitle: node.baseTitle || node.title,
        baseFlavor: sharedFlavor,
        baseDesc: node.baseDesc || node.desc,
        baseIcon: node.baseIcon || node.icon,
        title: data.title || node.title,
        flavor: sharedFlavor,
        desc: data.desc || node.desc,
        icon: data.icon || node.icon,
        level,
        maxLevel,
        levelLabel: data.label || (maxLevel > 1 ? `Livello ${level}` : '')
    };
}

function isSkillTreeRequirementSatisfied(requirementId, unlocked, treeData = null) {
    const id = String(requirementId || '');
    if (!id) return false;
    if (unlocked.has(id)) return true;
    const requirementNode = getSkillTreeNodeById(treeData, id);
    return isSkillTreeGroupNode(requirementNode) && isSkillTreeGroupSatisfied(treeData, requirementNode, unlocked);
}

function canUnlockSkillNode(requirements, requirementMode, unlocked, treeData = null) {
    if (!requirements.length) return true;
    return requirementMode === 'any'
        ? requirements.some((id) => isSkillTreeRequirementSatisfied(id, unlocked, treeData))
        : requirements.every((id) => isSkillTreeRequirementSatisfied(id, unlocked, treeData));
}

function getExclusiveSkillTreeSiblingIds(treeData, nodeId) {
    const id = String(nodeId);
    const siblings = new Set();
    (treeData.nodes || []).forEach((source) => {
        const exclusiveTargets = getSkillTreeConnections(source)
            .filter((connection) => connection.mode === 'exclusive')
            .map((connection) => connection.target);
        if (!exclusiveTargets.includes(id)) return;
        exclusiveTargets.forEach((targetId) => {
            if (targetId !== id) siblings.add(targetId);
        });
    });
    return Array.from(siblings);
}

function isSkillNodeBlockedByExclusiveChoice(treeData, nodeId, unlocked) {
    return getExclusiveSkillTreeSiblingIds(treeData, nodeId).some((siblingId) => unlocked.has(String(siblingId)));
}

function deriveSkillTreeNodes(treeData, stateRecord) {
    const baseUnlocked = new Set(
        (treeData.nodes || [])
            .filter((node) => !isSkillTreeGroupNode(node) && (node.state === 'unlocked' || node.unlocked === true))
            .map((node) => String(node.id))
    );
    const stateUnlocked = Array.isArray(stateRecord?.unlocked) ? stateRecord.unlocked : Array.isArray(stateRecord?.unlockedNodeIds) ? stateRecord.unlockedNodeIds : null;
    const unlocked = new Set((stateUnlocked || Array.from(baseUnlocked)).map(String));
    const stateLevels = stateRecord?.levels && typeof stateRecord.levels === 'object' ? stateRecord.levels : {};
    const stateExternalProgress = stateRecord?.externalProgress && typeof stateRecord.externalProgress === 'object'
        ? stateRecord.externalProgress
        : {};

    return (treeData.nodes || []).map((node) => {
        const nodeId = String(node.id);
        const requirements = getNodePrerequisites(node, treeData);
        const requirementMode = getSkillTreeRequirementMode(node);
        const externalRequirements = getSkillTreeExternalRequirements(node);
        const recordedExternalProgress = getSkillTreeExternalProgressMap(node, stateExternalProgress);
        const externalSatisfied = isSkillTreeExternalRequirementSatisfied(node, stateExternalProgress, 1);
        let state = 'locked';
        const isGroup = isSkillTreeGroupNode(node);
        if (isGroup) {
            const groupSatisfied = isSkillTreeGroupSatisfied(treeData, node, unlocked);
            if (groupSatisfied) {
                state = 'unlocked';
            } else if (externalSatisfied && canUnlockSkillNode(requirements, requirementMode, unlocked, treeData)) {
                state = 'unlockable';
            }
            return {
                ...node,
                id: nodeId,
                requires: requirements,
                requiresMode: requirementMode,
                externalRequirements,
                externalProgress: groupSatisfied
                    ? getSkillTreeExternalProgressMap(node, stateExternalProgress, 1)
                    : recordedExternalProgress,
                externalSatisfied: groupSatisfied || externalSatisfied,
                state,
                level: 1,
                maxLevel: 1
            };
        }

        if (unlocked.has(nodeId)) {
            state = 'unlocked';
        } else if (
            !isSkillNodeBlockedByExclusiveChoice(treeData, nodeId, unlocked)
            && canUnlockSkillTreeGroupChild(treeData, node, unlocked, stateExternalProgress)
            && canUnlockSkillNode(requirements, requirementMode, unlocked, treeData)
            && externalSatisfied
        ) {
            state = 'unlockable';
        }
        const maxLevel = getSkillNodeLevels(node).length;
        const level = unlocked.has(nodeId)
            ? Math.max(1, Math.min(maxLevel, Math.round(Number(stateLevels[nodeId]) || 1)))
            : 1;
        return applySkillNodeLevel({
            ...node,
            id: nodeId,
            requires: requirements,
            requiresMode: requirementMode,
            externalRequirements,
            externalProgress: unlocked.has(nodeId)
                ? getSkillTreeExternalProgressMap(node, stateExternalProgress, level)
                : recordedExternalProgress,
            externalSatisfied: unlocked.has(nodeId) || externalSatisfied,
            state
        }, level);
    });
}

function deriveSkillTreeEditorNodes(treeData, stateRecord) {
    const runtimeById = new Map(deriveSkillTreeNodes(treeData, stateRecord).map((node) => [String(node.id), node]));
    return (treeData.nodes || []).map((node) => {
        const nodeId = String(node.id);
        const runtimeNode = runtimeById.get(nodeId) || {};
        return {
            ...node,
            id: nodeId,
            requires: getNodePrerequisites(node, treeData),
            requiresMode: getSkillTreeRequirementMode(node),
            state: runtimeNode.state || node.state || 'locked',
            level: runtimeNode.level || 1,
            maxLevel: getSkillNodeLevels(node).length,
            externalRequirements: runtimeNode.externalRequirements || getSkillTreeExternalRequirements(node),
            externalProgress: runtimeNode.externalProgress && typeof runtimeNode.externalProgress === 'object'
                ? runtimeNode.externalProgress
                : {},
            externalSatisfied: runtimeNode.externalSatisfied === true
        };
    });
}

function pruneUnlockedSkillNodes(treeData, unlockedIds) {
    const nextUnlocked = new Set(Array.from(unlockedIds || []).map(String));
    let changed = true;
    while (changed) {
        changed = false;
        (treeData.nodes || []).forEach((node) => {
            const nodeId = String(node.id);
            if (!nextUnlocked.has(nodeId)) return;
            if (isSkillTreeGroupNode(node)) {
                nextUnlocked.delete(nodeId);
                changed = true;
                return;
            }
            const requirements = getNodePrerequisites(node, treeData);
            const groupNode = getSkillTreeNodeGroup(treeData, nodeId);
            const groupAvailable = !groupNode || canUnlockSkillNode(getNodePrerequisites(groupNode, treeData), getSkillTreeRequirementMode(groupNode), nextUnlocked, treeData);
            const canStayUnlocked = groupAvailable && canUnlockSkillNode(requirements, getSkillTreeRequirementMode(node), nextUnlocked, treeData);
            if (!canStayUnlocked) {
                nextUnlocked.delete(nodeId);
                changed = true;
            }
        });
    }
    return nextUnlocked;
}

function canDisableUnlockedSkillNode(treeData, nodeId, unlockedIds) {
    const id = String(nodeId || '');
    const currentUnlocked = new Set(Array.from(unlockedIds || []).map(String));
    if (!id || !currentUnlocked.has(id)) return false;

    const withoutNode = new Set(currentUnlocked);
    withoutNode.delete(id);
    const pruned = pruneUnlockedSkillNodes(treeData, withoutNode);

    return Array.from(currentUnlocked).every((unlockedId) => unlockedId === id || pruned.has(unlockedId));
}

function saveCharacterSkillTreeState(character, treeKey, unlockedIds, levelMap = {}, treeData = null, externalProgressMap = {}, treeProgress, treePointWallet) {
    const save = skillTreeStateSaveQueue.then(() => writeCharacterSkillTreeState(character, treeKey, unlockedIds, levelMap, treeData, externalProgressMap, treeProgress, treePointWallet));
    skillTreeStateSaveQueue = save.catch(() => {});
    return save;
}

// Presentation only: use the same predicates as unlocks, without changing saved data.
function getSkillTreeRequirementView(tree, node, unlocked, progressMap, requestedLevel) {
    const group = isSkillTreeGroupNode(node);
    const maxLevel = group ? 1 : Math.max(1, getSkillNodeLevels(node).length);
    const completedLevel = node.state === 'unlocked' ? (group ? 1 : Math.max(1, Number(node.level) || 1)) : 0;
    const nextLevel = Math.min(maxLevel, completedLevel + 1);
    const level = Math.max(1, Math.min(maxLevel, Number(requestedLevel) || nextLevel));
    const completed = level <= completedLevel;
    const mode = getSkillTreeRequirementMode(node);
    const dependencies = level === 1 ? getNodePrerequisites(node, tree).map(id => ({
        id: String(id), label: getSkillTreeNodeLabel(tree, id),
        complete: isSkillTreeRequirementSatisfied(id, unlocked, tree)
    })) : [];
    const dependencyReady = !dependencies.length || (mode === 'any' ? dependencies.some(row => row.complete) : dependencies.every(row => row.complete));
    const external = getSkillTreeExternalRequirementsForLevel(node, level).map(requirement => {
        const progress = completed ? requirement.target : getSkillTreeExternalProgress(progressMap, node.id, requirement);
        return {...requirement, progress, complete: progress >= requirement.target, ratio: Math.min(1, progress / requirement.target)};
    });
    const blockers = [];
    if (!completed && level > completedLevel + 1) blockers.push(`Completa prima il livello ${level - 1}.`);
    if (!completed && level === 1 && !group) {
        const siblings = getExclusiveSkillTreeSiblingIds(tree, node.id).filter(id => unlocked.has(String(id)));
        if (siblings.length) blockers.push(`Scelta alternativa già attiva: ${siblings.map(id => getSkillTreeNodeLabel(tree, id)).join(', ')}.`);
        const parent = getSkillTreeNodeGroup(tree, node.id);
        if (parent && !canUnlockSkillTreeGroupChild(tree, node, unlocked, progressMap)) {
            blockers.push(`Completa i requisiti o verifica le scelte disponibili di ${getSkillTreeNodeLabel(tree, parent.id)}.`);
        }
    }
    if (group && !isSkillTreeGroupSatisfied(tree, node, unlocked)) {
        const selected = countUnlockedSkillTreeGroupChildren(node, unlocked);
        const {min} = getSkillTreeGroupChoiceLimits(node, getSkillTreeGroupChildren(node).length);
        blockers.push(`Scegli almeno ${min} abilità nel gruppo (${selected} selezionate).`);
    }
    const dependencyUnits = dependencies.length ? (mode === 'any' ? 1 : dependencies.length) : 0;
    const dependencyDone = mode === 'any' ? Number(dependencyReady && dependencies.length > 0) : dependencies.filter(row => row.complete).length;
    const total = dependencyUnits + external.length + blockers.length;
    const done = dependencyDone + external.filter(row => row.complete).length;
    const ready = completed || (dependencyReady && external.every(row => row.complete) && !blockers.length);
    const percent = total ? Math.round(100 * (dependencyDone + external.reduce((sum, row) => sum + row.ratio, 0)) / total) : (ready ? 100 : 0);
    const missing = [];
    if (!dependencyReady) missing.push(mode === 'any' ? 'una delle abilità indicate' : dependencies.filter(row => !row.complete).map(row => row.label).join(', '));
    external.filter(row => !row.complete).forEach(row => missing.push(row.target === 1 ? row.label : `${row.label}: ancora ${row.target - row.progress}`));
    const summary = completed ? 'Tappa completata' : blockers.length ? blockers[0] : ready ? (group ? 'Requisiti del gruppo completati' : level === 1 ? 'Pronto per lo sblocco' : `Pronto per il livello ${level}`) : `Manca: ${missing.join(' · ')}`;
    return {level, maxLevel, completedLevel, completed, nextLevel, dependencies, dependencyReady, external, mode, total, done, ready, percent, blockers, summary};
}

function renderSkillTreeRequirementChecklist(view, nodeId, canEditProgress, canUpdateProgress = canEditProgress) {
    const stages = Array.from({length: view.maxLevel}, (_, index) => index + 1).map(level => `<option value="${level}" ${level === view.level ? 'selected' : ''}>${level === 1 ? 'Sblocco' : `Livello ${level}`}${level <= view.completedLevel ? ' · completato' : ''}</option>`).join('');
    const dependencies = view.dependencies.map(row => `<button type="button" class="skill-requirement-row is-dependency ${row.complete ? 'is-complete' : ''}" data-skill-requirement-focus="${escapeHtml(row.id)}"><i class="fas ${row.complete ? 'fa-circle-check' : 'fa-circle'}" aria-hidden="true"></i><span><strong>${escapeHtml(row.label)}</strong><small>${row.complete ? 'Abilità sbloccata' : view.mode === 'any' && view.dependencyReady ? 'Alternativa facoltativa' : 'Abilità da sbloccare'}</small></span><i class="fas fa-arrow-up-right-from-square" aria-hidden="true"></i></button>`).join('');
    const external = view.external.map(row => {
        const editable = canEditProgress && !view.completed && view.level === view.completedLevel + 1;
        const attributes = `data-skill-external-progress data-skill-node-id="${escapeHtml(nodeId)}" data-skill-external-id="${escapeHtml(row.id)}"`;
        const control = row.target === 1
            ? `<label class="skill-requirement-check"><input type="checkbox" ${attributes} ${row.complete ? 'checked' : ''} ${editable ? '' : 'disabled'} aria-label="Completa ${escapeHtml(row.label)}"><span>${row.complete ? 'Completato' : 'Da completare'}</span></label>`
            : `<div class="player-skill-external-controls"><button type="button" data-skill-external-action="decrement" data-skill-node-id="${escapeHtml(nodeId)}" data-skill-external-id="${escapeHtml(row.id)}" ${editable && row.progress > 0 ? '' : 'disabled'} aria-label="Diminuisci ${escapeHtml(row.label)}"><i class="fas fa-minus" aria-hidden="true"></i></button><input type="number" min="0" max="${row.target}" step="1" value="${row.progress}" ${attributes} ${editable ? '' : 'disabled'} aria-label="Progresso ${escapeHtml(row.label)}"><button type="button" data-skill-external-action="increment" data-skill-node-id="${escapeHtml(nodeId)}" data-skill-external-id="${escapeHtml(row.id)}" ${editable && !row.complete ? '' : 'disabled'} aria-label="Aumenta ${escapeHtml(row.label)}"><i class="fas fa-plus" aria-hidden="true"></i></button></div>`;
        return `<div class="skill-requirement-row ${row.complete ? 'is-complete' : ''}"><i class="fas ${row.complete ? 'fa-circle-check' : row.progress ? 'fa-circle-half-stroke' : 'fa-circle'}" aria-hidden="true"></i><span><strong>${escapeHtml(row.label)}</strong><small>${row.target === 1 ? 'Obiettivo' : `${row.progress} / ${row.target} · quantità per questa tappa`}</small></span>${control}${row.target > 1 ? `<div class="skill-requirement-track" style="--requirement-progress:${Math.round(row.ratio * 100)}%"><i></i></div>` : ''}</div>`;
    }).join('');
    return `<section class="skill-requirement-checklist ${view.ready ? 'is-ready' : ''}"><header><div><span class="skill-requirement-eyebrow">${view.completed ? 'Requisiti completati' : 'Cosa manca per sbloccare'}</span><strong>${escapeHtml(view.summary)}</strong></div>${view.maxLevel > 1 ? `<label class="skill-requirement-stage"><span>Tappa</span><select data-skill-requirement-stage data-skill-node-id="${escapeHtml(nodeId)}">${stages}</select></label>` : ''}</header>${view.dependencies.length ? `<p class="skill-requirement-rule">${view.mode === 'any' ? 'Basta una delle seguenti abilità' : 'Servono tutte le seguenti abilità'}</p>` : ''}<div class="skill-requirement-list">${dependencies}${external || (!dependencies ? '<p class="skill-requirement-empty">Nessun requisito da completare per questa tappa.</p>' : '')}</div>${view.blockers.map(reason => `<p class="skill-requirement-blocker"><i class="fas fa-lock" aria-hidden="true"></i>${escapeHtml(reason)}</p>`).join('')}<footer>${view.total ? `${view.done} / ${view.total} requisiti completati` : 'Nessun requisito aggiuntivo'}${canUpdateProgress && !canEditProgress && !view.completed && view.external.length ? ' · Seleziona il nodo per aggiornare i progressi' : ''}</footer></section>`;
}

function renderSkillTreeNodeProgress(view, level, maxLevel) {
    const levelMarkup = maxLevel > 1 ? `<span class="skill-node-levels">Lv. ${level}/${maxLevel}</span>` : '';
    const progressMarkup = !view.completed && view.total ? `<span class="skill-node-requirements ${view.ready ? 'is-ready' : ''}"><i class="fas ${view.ready ? 'fa-check' : 'fa-list-check'}" aria-hidden="true"></i>${view.ready ? 'Pronto' : `${view.done}/${view.total}`}</span>` : '';
    return levelMarkup || progressMarkup ? `<span class="skill-node-progress" aria-hidden="true">${levelMarkup}${progressMarkup}</span>` : '';
}

function renderSkillTreeRequirementEditorCard(requirement, maxLevel) {
    const goal = requirement.target === 1;
    const attrs = `data-node-external-id="${escapeHtml(requirement.id)}"`;
    const levels = Array.from({length:maxLevel}, (_, index) => index + 1).map(level => `<option value="${level}" ${level === requirement.level ? 'selected' : ''}>${level === 1 ? 'Sblocco' : `Livello ${level}`}</option>`).join('');
    return `<article class="skill-requirement-edit-card"><header><span><i class="fas ${goal ? 'fa-square-check' : 'fa-hashtag'}" aria-hidden="true"></i>${goal ? 'Obiettivo da completare' : 'Quantità da raggiungere'}</span><button type="button" class="skill-requirement-remove" data-skill-action="delete-external-requirement" data-external-id="${escapeHtml(requirement.id)}" aria-label="Rimuovi ${escapeHtml(requirement.label)}"><i class="fas fa-trash" aria-hidden="true"></i></button></header><div class="skill-requirement-edit-fields"><label class="skill-requirement-name">Nome del requisito<input type="text" data-node-external-field="label" ${attrs} value="${escapeHtml(requirement.label)}" placeholder="Es. Approvazione del Consorzio"></label><label>Tipo<select data-node-external-field="kind" ${attrs}><option value="goal" ${goal ? 'selected' : ''}>Obiettivo ✓</option><option value="count" ${goal ? '' : 'selected'}>Quantità</option></select></label>${goal ? '<p class="skill-requirement-kind-help">Si completa con una spunta nel pannello del nodo.</p>' : `<label>Quantità richiesta<input type="number" min="2" max="999999" step="1" data-node-external-field="target" ${attrs} value="${requirement.target}"></label>`}</div>${maxLevel > 1 ? `<details class="skill-requirement-move"><summary>Sposta in un altro livello</summary><label>Livello<select data-node-external-field="level" ${attrs}>${levels}</select></label></details>` : ''}</article>`;
}

function requireSkillTreeStatesVersion() {
    if (skillTreeStatesVersion == null || !Number.isInteger(skillTreeStatesVersion) || skillTreeStatesVersion < 0) {
        throw new Error('Impossibile leggere i progressi online. Ricarica la pagina prima di modificarli.');
    }
    return skillTreeStatesVersion;
}

async function writeCharacterSkillTreeState(character, treeKey, unlockedIds, levelMap, treeData, externalProgressMap, treeProgress, treePointWallet) {
    const accountId = getCurrentAccountId();
    const subject = getSkillTreeStateSubject(character, treeKey, treeData);
    const stateId = subject.id;
    const characterId = slugify(subject.characterId || character?.id || '');
    const normalizedTreeKey = slugify(treeKey || '');
    const existingStates = await loadSkillTreeStates();
    const expectedVersion = requireSkillTreeStatesVersion();
    const previousRecord = getCharacterSkillTreeState(character, treeKey, treeData);
    const kept = existingStates.filter((entry) => {
        if (!entry || typeof entry !== 'object') return false;
        if (entry.id === stateId || entry.key === stateId) return false;
        if (subject.shared) {
            return !(isCampaignSharedSkillTreeState(entry) && slugify(entry.treeKey || '') === normalizedTreeKey);
        }
        return !(slugify(entry.characterId || '') === characterId && slugify(entry.treeKey || '') === normalizedTreeKey);
    });
    const nextRecord = {
        ...previousRecord,
        id: stateId,
        key: stateId,
        treeKey,
        characterId: subject.characterId,
        characterName: subject.characterName,
        ownerAccountId: subject.shared ? accountId
            : (slugify(character?.accountId || '') || previousRecord?.ownerAccountId || accountId),
        scope: subject.shared ? 'campaign' : 'character',
        shared: subject.shared,
        unlocked: Array.from(new Set((unlockedIds || []).map(String))).filter(Boolean),
        levels: Object.fromEntries(Object.entries(levelMap || {})
            .map(([key, value]) => [String(key), Math.max(1, Math.round(Number(value) || 1))])
            .filter(([key, value]) => key && value > 1)),
        externalProgress: normalizeSkillTreeExternalProgressState(externalProgressMap),
        updatedAt: new Date().toISOString()
    };
    if (treeProgress !== undefined) nextRecord.treeProgress = normalizeSkillTreeProgressValue(treeProgress);
    if (treePointWallet !== undefined) nextRecord.treePointWallet = normalizeSkillTreePointWallet(treePointWallet);
    const nextStates = [...kept, nextRecord];
    const body = skillTreeStateRevisions !== null
        ? { state: nextRecord, expectedStateRevision: skillTreeStateRevisions[stateId] ?? 0, responseMode:'revision' }
        : { data: nextStates, expectedVersion };
    const token = readSharedAuthToken();
    if (!token) throw new Error('Login richiesto per salvare lo stato albero abilita.');
    const result = await window.CriptaApp.api.post('api/data/skill-tree-states', body, { token });
    if (result?.stateRevision !== undefined) {
        if (!result.saved || result.state?.id !== stateId || result.stateRevision !== body.expectedStateRevision+1) throw new Error('Risposta al salvataggio dei progressi non valida. Ricarica la scheda.');
        skillTreeStateRevisions = {...skillTreeStateRevisions,[stateId]:result.stateRevision};
        skillTreeStatesMemoryCache = [...kept,result.state];
    } else {
        if (result?.stateRevisions) skillTreeStateRevisions = result.stateRevisions;
        skillTreeStatesMemoryCache = Array.isArray(result?.data) ? result.data : nextStates;
    }
    skillTreeStatesVersion = Number(result.version || skillTreeStatesVersion || 0);
    updateRuntimeSkillTreeStates(skillTreeStatesMemoryCache, skillTreeStatesVersion);
    window.CriptaApp?.embedded?.postMessage?.({
        type: 'cripta-skill-tree-state-updated',
        campaignId: getCurrentCampaignId(),
        characterId: subject.characterId,
        treeKey,
        shared: subject.shared,
        unlocked: nextRecord.unlocked,
        externalProgress: nextRecord.externalProgress
    });
    return result;
}

function normalizeSkillTreeProgressValue(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, Math.min(1e12, Math.round(number))) : 0;
}

function getSkillTreeProgressTrack(tree) {
    const track = tree?.progressTrack || {};
    return {
        enabled: track.enabled === true,
        label: String(track.label || 'Esperienza').trim().slice(0, 60) || 'Esperienza',
        target: Math.max(1, normalizeSkillTreeProgressValue(track.target ?? 100)),
        position: track.position === 'bottom' ? 'bottom' : 'right',
        pointsEnabled: track.pointsEnabled === true,
        pointsPerGoal: Math.max(1, normalizeSkillTreeProgressValue(track.pointsPerGoal ?? 1))
    };
}

function normalizeSkillTreePointWallet(wallet = {}) {
    return {...wallet, balance: normalizeSkillTreeProgressValue(wallet?.balance), spending: Object.fromEntries(
        Object.entries(wallet?.spending || {}).map(([nodeId, levels]) => [nodeId, Object.fromEntries(
            Object.entries(levels || {}).map(([level, cost]) => [level, normalizeSkillTreeProgressValue(cost)]).filter(([, cost]) => cost > 0)
        )]).filter(([, levels]) => Object.keys(levels).length)
    )};
}

function skillTreePointsEnabled(tree) {
    const track = getSkillTreeProgressTrack(tree);
    return track.enabled && track.pointsEnabled;
}

function getSkillTreePointCost(tree, node, level = 1) {
    if (!skillTreePointsEnabled(tree) || isSkillTreeGroupNode(node)) return 0;
    const levels = node?.levels || node?.upgrades || node?.variants || [];
    return normalizeSkillTreeProgressValue(levels[level - 1]?.pointCost ?? node?.pointCost ?? 1);
}

function skillTreePointsError(message) {
    return Object.assign(new Error(message), {code: 'SKILL_TREE_POINTS'});
}

function convertSkillTreeGoalPoints(tree, progress, wallet) {
    const track = getSkillTreeProgressTrack(tree);
    const next = normalizeSkillTreePointWallet(wallet);
    const value = normalizeSkillTreeProgressValue(progress);
    const goals = skillTreePointsEnabled(tree) ? Math.floor(value / track.target) : 0;
    const award = goals * track.pointsPerGoal;
    if (!Number.isSafeInteger(award) || next.balance + award > 1e12) throw skillTreePointsError('Il saldo supererebbe il limite consentito. Riduci il valore prima di riprovare.');
    next.balance += award;
    return {progress: goals ? value % track.target : value, wallet: next};
}

function chargeSkillTreePoints(tree, node, level, wallet) {
    const next = normalizeSkillTreePointWallet(wallet);
    const cost = getSkillTreePointCost(tree, node, level);
    if (!cost || next.spending[String(node.id)]?.[level]) return next;
    if (cost > next.balance) throw skillTreePointsError(`Punti insufficienti: servono ${cost} punti, ne hai ${next.balance}.`);
    next.balance -= cost;
    next.spending = {...next.spending, [String(node.id)]: {...next.spending[String(node.id)], [level]: cost}};
    return next;
}

function refundSkillTreePoints(wallet, unlocked, levels) {
    const next = normalizeSkillTreePointWallet(wallet);
    for (const [nodeId, paidLevels] of Object.entries(next.spending)) {
        for (const [level, cost] of Object.entries(paidLevels)) {
            if (unlocked.has(nodeId) && Number(level) <= Math.max(1, Number(levels[nodeId]) || 1)) continue;
            if (next.balance + cost > 1e12) throw skillTreePointsError('Riduci il saldo prima di annullare questo sblocco.');
            next.balance += cost;
            delete paidLevels[level];
        }
        if (!Object.keys(paidLevels).length) delete next.spending[nodeId];
    }
    return next;
}

function renderSkillTreeProgressSettings(tree) {
    const track = getSkillTreeProgressTrack(tree);
    return `<section class="player-skill-progress-settings player-skill-editor-section"><label class="player-skill-check-control"><input type="checkbox" data-skill-progress-field="enabled" ${track.enabled ? 'checked' : ''}><span><strong>Barra di progresso</strong><small>Un contatore facoltativo, indipendente dallo sblocco delle abilità.</small></span></label>${track.enabled ? `<div class="player-skill-editor-grid"><label>Nome del progresso<input type="text" maxlength="60" data-skill-progress-field="label" value="${escapeHtml(track.label)}" placeholder="Esperienza, addestramento, affinità…"></label><label>Obiettivo<input type="number" min="1" max="1000000000000" step="1" data-skill-progress-field="target" value="${track.target}"></label><label>Posizione<select data-skill-progress-field="position"><option value="right" ${track.position === 'right' ? 'selected' : ''}>Verticale a destra</option><option value="bottom" ${track.position === 'bottom' ? 'selected' : ''}>Orizzontale sotto</option></select></label></div><label class="player-skill-check-control"><input type="checkbox" data-skill-progress-field="pointsEnabled" ${track.pointsEnabled ? 'checked' : ''}><span><strong>Punti spendibili</strong><small>Completa la barra per guadagnare punti da usare nelle abilità.</small></span></label>${track.pointsEnabled ? `<label>Punti per barra completata<input type="number" min="1" max="1000000000000" step="1" data-skill-progress-field="pointsPerGoal" value="${track.pointsPerGoal}"></label><p class="player-skill-progress-help">La barra ricomincia a ogni completamento e conserva l’eccedenza. Il costo base è 1 punto per abilità e livello: puoi cambiarlo nella scheda dell’abilità. Il proprietario può anche impostare il saldo.</p>` : ''}<p class="player-skill-progress-help">Salva l’albero, poi usa Aggiorna sulla barra per cambiare il valore. Nessuno sblocco automatico${isCampaignSharedSkillTree(tree) ? '; negli alberi condivisi il progresso è unico per la campagna' : ''}.</p>` : ''}</section>`;
}

function createSkillTreeProgressTransaction({snapshot, restore, persist, render, setBusy}) {
    let pending = false;
    return async (change) => {
        if (pending) return false;
        const previous = snapshot();
        pending = true;
        setBusy(true);
        try {
            if (change() === false) return false;
            await persist();
            return true;
        } catch (error) {
            restore(previous);
            throw error;
        } finally {
            pending = false;
            setBusy(false);
            render();
        }
    };
}

function skillTreeProgressErrorMessage(error) {
    if (error?.code === 'SKILL_TREE_POINTS') return error.message;
    if (error?.code === 'VERSION_CONFLICT' || error?.payload?.code === 'VERSION_CONFLICT' || Number(error?.status || error?.response?.status) === 409) {
        return 'I progressi online sono cambiati. Ricarica la pagina prima di riprovare: questa modifica non è stata salvata.';
    }
    return 'Salvataggio non confermato. Ricarica la pagina per verificare i progressi prima di riprovare.';
}

async function deleteSkillTreeData(treeKey, treeData, allSkillTrees, revision) {
    const key = String(treeKey || '').trim();
    if (!key) throw new Error('Albero abilita non valido.');
    if (skillTreeRuntime.deleteSkillTreeData) return skillTreeRuntime.deleteSkillTreeData(key,revision);
    const nextTrees = { ...(skillsMemoryCache || allSkillTrees || {}) };
    if (!nextTrees[key]) throw new Error('Albero abilita non trovato.');
    delete nextTrees[key];
    await saveSkillTreesData(nextTrees);

    try {
        const token = readSharedAuthToken();
        if (!token || typeof window.CriptaApp?.api?.post !== 'function') return;
        const existingStates = await loadSkillTreeStates();
        const normalizedTreeKey = slugify(key);
        const nextStates = existingStates.filter((entry) => slugify(entry?.treeKey || '') !== normalizedTreeKey);
        if (nextStates.length === existingStates.length) return;
        const result = await window.CriptaApp.api.post('api/data/skill-tree-states', { data: nextStates, expectedVersion: requireSkillTreeStatesVersion() }, { token });
        skillTreeStatesVersion = Number(result?.version || skillTreeStatesVersion || 0);
        if (result?.stateRevisions && typeof result.stateRevisions === 'object') skillTreeStateRevisions = { ...result.stateRevisions };
        skillTreeStatesMemoryCache = Array.isArray(result?.data) ? result.data : nextStates;
        updateRuntimeSkillTreeStates(skillTreeStatesMemoryCache, skillTreeStatesVersion);
    } catch (error) {
        console.warn('Pulizia stati albero abilita fallita:', error);
    }
}

function getSkillTreeNodeVisualRadius(node) {
    if (isSkillTreeGroupNode(node)) return Math.max(8, Math.min(46, Number(node?.groupRadius) || 12));
    return node?.keyNode ? 5.85 : 4.35;
}

function calculateSkillTreeGroupLayout(groupNode, nodes) {
    const childIds = new Set(getSkillTreeGroupChildren(groupNode));
    const childNodes = (nodes || []).filter((node) => childIds.has(String(node.id)) && !isSkillTreeGroupNode(node));
    if (!childNodes.length) {
        return {
            x: Math.max(6, Math.min(94, Number(groupNode?.x) || 50)),
            y: Math.max(6, Math.min(94, Number(groupNode?.y) || 50)),
            radius: Math.max(10, Math.min(24, Number(groupNode?.groupRadius) || 12))
        };
    }

    const xs = childNodes.map((node) => Number(node.x) || 50);
    const ys = childNodes.map((node) => Number(node.y) || 50);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const requiredRadius = childNodes.reduce((max, node) => {
        const distance = Math.hypot((Number(node.x) || 50) - centerX, (Number(node.y) || 50) - centerY);
        return Math.max(max, distance + getSkillTreeNodeVisualRadius(node) + 4.5);
    }, 11);

    return {
        x: Math.max(6, Math.min(94, centerX)),
        y: Math.max(6, Math.min(94, centerY)),
        radius: Math.max(11, Math.min(46, requiredRadius))
    };
}

function applySkillTreeGroupLayouts(nodes, treeData) {
    const sourceNodes = (nodes || []).map((node) => ({ ...node }));
    return sourceNodes.map((node) => {
        if (!isSkillTreeGroupNode(node)) return node;
        const layout = calculateSkillTreeGroupLayout(node, sourceNodes, treeData);
        return {
            ...node,
            x: layout.x,
            y: layout.y,
            groupRadius: layout.radius
        };
    });
}

function getSkillTreeGroupStatusLabel(groupNode, unlocked) {
    const children = getSkillTreeGroupChildren(groupNode);
    const limits = getSkillTreeGroupChoiceLimits(groupNode, children.length);
    const selected = countUnlockedSkillTreeGroupChildren(groupNode, unlocked);
    const maxLabel = Number.isFinite(limits.max) ? String(limits.max) : String(children.length || 'tutti');
    return `Scelte ${selected} / ${maxLabel}${limits.min > 0 ? `, minimo ${limits.min}` : ''}`;
}
function buildPlayerSkillTreeCard(characterOrId, allSkillTrees, forcedTreeEntry = null) {
    const treeEntry = forcedTreeEntry || resolvePlayerSkillTreeEntry(characterOrId, allSkillTrees);
    const sourceTreeData = treeEntry?.tree || null;
    const character = typeof characterOrId === 'object' && characterOrId !== null ? characterOrId : { id: characterOrId };
    const canEditTree = canManageSkillTreeDefinition(character, sourceTreeData, treeEntry?.key);
    const treeData = canEditTree
        ? sourceTreeData
        : getSkillTreePlayerFacingDefinition(sourceTreeData);
    if (!treeData || !Array.isArray(treeData.nodes) || treeData.nodes.length === 0) {
        return null;
    }
    const treeKey = treeEntry.key;
    let displayedRevision = skillTreeRuntime.getTreeRevision?.(treeKey);
    const isSharedTree = isCampaignSharedSkillTree(treeData, treeKey);
    const isArchivedTree = isArchivedSkillTree(treeData);
    const canEditUnlocks = isSharedTree ? skillTreeCurrentUserIsDm : canEditSkillTreeUnlocks(character);
    const stateRecord = getCharacterSkillTreeState(character, treeKey, treeData);
    let workingTree = {
        ...treeData,
        nodes: (treeData.nodes || []).map((node) => ({ ...structuredClone(node), id: String(node.id) }))
    };
    workingTree.nodes.forEach((node) => {
        if (!isSkillTreeGroupNode(node)) syncSkillNodeBaseLevel(node);
    });
    const snapshotTreeDefinition = () => JSON.stringify(workingTree);
    let savedTreeSnapshot = snapshotTreeDefinition();
    const treeDraftStorageKey = [
        'skill-tree-draft-v1',
        window.location.pathname,
        window.location.search,
        treeKey
    ].join(':');
    let recoveredTreeDraft = false;
    try {
        const draft = JSON.parse(window.localStorage.getItem(treeDraftStorageKey) || 'null');
        if (
            draft?.baseSnapshot === savedTreeSnapshot
            && typeof draft?.treeSnapshot === 'string'
            && draft.treeSnapshot !== savedTreeSnapshot
        ) {
            const recoveredTree = JSON.parse(draft.treeSnapshot);
            if (recoveredTree && Array.isArray(recoveredTree.nodes)) {
                workingTree = recoveredTree;
                recoveredTreeDraft = true;
            }
        }
    } catch (error) {
        console.warn('Bozza locale albero non leggibile:', error);
        window.localStorage.removeItem(treeDraftStorageKey);
    }
    const hasUnsavedTreeChanges = () => snapshotTreeDefinition() !== savedTreeSnapshot;
    const clearTreeDraft = () => {
        try {
            window.localStorage.removeItem(treeDraftStorageKey);
        } catch (error) {
            console.warn('Impossibile rimuovere la bozza locale dell albero:', error);
        }
    };
    const persistTreeDraft = () => {
        try {
            if (!hasUnsavedTreeChanges()) {
                clearTreeDraft();
                return;
            }
            window.localStorage.setItem(treeDraftStorageKey, JSON.stringify({
                baseSnapshot: savedTreeSnapshot,
                treeSnapshot: snapshotTreeDefinition(),
                updatedAt: new Date().toISOString()
            }));
        } catch (error) {
            console.warn('Impossibile salvare la bozza locale dell albero:', error);
        }
    };
    const markTreeDefinitionSaved = () => {
        savedTreeSnapshot = snapshotTreeDefinition();
        recoveredTreeDraft = false;
        clearTreeDraft();
    };
    let currentNodes = applySkillTreeGroupLayouts(deriveSkillTreeNodes(workingTree, stateRecord), workingTree);
    let unlockedIds = new Set(currentNodes.filter((node) => !isSkillTreeGroupNode(node) && node.state === 'unlocked').map((node) => String(node.id)));
    let nodeLevels = { ...(stateRecord?.levels && typeof stateRecord.levels === 'object' ? stateRecord.levels : {}) };
    let nodeExternalProgress = { ...(stateRecord?.externalProgress && typeof stateRecord.externalProgress === 'object' ? stateRecord.externalProgress : {}) };
    let treeProgress = normalizeSkillTreeProgressValue(stateRecord?.treeProgress);
    let treePointWallet = normalizeSkillTreePointWallet(stateRecord?.treePointWallet);
    let selectedNodeId = currentNodes[0]?.id || '';
    let lockedInfoNodeId = '';
    const previewLevelByNodeId = new Map();
    const requirementStageByNodeId = new Map();
    const expandedRequirements = new Set();
    const gradeComparisonOpen = new Map();
    const individualGradeEditors = new Set();
    let editingGradeModel = null;
    const editorLevelByNodeId = new Map();
    const skillLevelDiffTimers = new Map();
    let editMode = false;
    let snapToGrid = false;
    let snapToNodes = true;
    let workbenchFilter = 'incomplete';
    let workbenchQuery = '';
    const workbenchSelection = new Set();
    let snapGridStep = 5;
    let editorTab = 'content';
    let editingTreeSettings = false;
    const externalPresetLevelByNodeId = new Map();
    let linkDrag = null;
    let selectedConnection = null;
    const snapThreshold = 1.4;

    const card = document.createElement('div');
    card.className = `content-card player-skill-tree-card${isSharedTree ? ' is-shared-skill-tree' : ''}${isArchivedTree ? ' is-archived-skill-tree' : ''}`;
    card.id = `player-skill-tree-card-${slugify(treeKey || 'default')}`;
    card.tabIndex = -1;
    const treeLabel = workingTree.name || workingTree.title || (treeKey ? treeKey.replace(/[-_]+/g, ' ') : 'Albero abilita');
    card.dataset.skillTreeLabel = treeLabel;
    card.dataset.skillTreeShared = isSharedTree ? 'true' : 'false';
    card.dataset.skillTreeArchived = isArchivedTree ? 'true' : 'false';
    card.innerHTML = `
                <div class="player-skill-tree-card-head">
                    <h3><i class="fas ${isSharedTree ? 'fa-users' : 'fa-crown'}"></i> Albero Abilita <small data-skill-tree-label>${escapeHtml(treeLabel)}</small>${isSharedTree ? '<span class="player-skill-tree-shared-badge">Condiviso</span>' : ''}${isArchivedTree ? '<span class="player-skill-tree-archived-badge">Archiviato</span>' : ''}</h3>
                    <div class="player-skill-tree-card-actions">
                        ${canEditTree ? `<button type="button" class="player-skill-action-button" data-skill-edit-toggle aria-label="Modifica albero"><i class="fas fa-pen" aria-hidden="true"></i> Modifica</button>
                            <button type="button" class="player-skill-action-button" data-skill-simple-toggle hidden></button>` : ''}
                    </div>
                </div>
                <div class="player-skill-editor-scope" data-skill-editor-scope role="group" aria-label="Area di modifica" hidden>
                    <button type="button" class="player-skill-action-button" data-editor-scope="elements" aria-pressed="true">Nodi e legami</button>
                    <button type="button" class="player-skill-action-button" data-editor-scope="settings" aria-pressed="false">Impostazioni albero</button>
                </div>
                <div class="player-skill-tree-layout">
                    <div class="player-skill-tree-column">
                        <div class="player-skill-edit-guide" data-skill-edit-guide hidden><strong>Seleziona un nodo o un legame</strong><span>Trascina i nodi per cambiare la disposizione.</span><button type="button" class="player-skill-action-button is-compact" data-skill-editor-canvas-toggle aria-expanded="false">Mostra il disegno dell’albero</button></div>
                        <div class="player-skill-tree-stage" data-skill-tree-stage>
                        <div class="player-skill-tree-wrapper" data-skill-tree>
                            <svg class="player-skill-tree-connections" data-skill-tree-lines></svg>
                            <div class="player-skill-snap-guide player-skill-snap-guide--x" data-skill-snap-x hidden></div>
                            <div class="player-skill-snap-guide player-skill-snap-guide--y" data-skill-snap-y hidden></div>
                        </div>
                        <aside class="player-skill-progress" data-skill-tree-progress hidden></aside>
                        </div>
                        <div class="skill-tree-progress-legend"><span>Seleziona un nodo per vedere livello e requisiti</span><span><i class="fas fa-circle-check" aria-hidden="true"></i> Pronto per sbloccare o salire di livello</span></div>
                    </div>
                    <aside class="player-skill-info" data-skill-info></aside>
                    <section class="player-skill-tree-editor" data-skill-editor hidden></section>
                </div>
            `;

    const treeContainer = card.querySelector('[data-skill-tree]');
    const linesLayer = card.querySelector('[data-skill-tree-lines]');
    const infoPanel = card.querySelector('[data-skill-info]');
    const editorPanel = card.querySelector('[data-skill-editor]');
    const editorScope = card.querySelector('[data-skill-editor-scope]');
    const simpleEditorToggle = card.querySelector('[data-skill-simple-toggle]');
    const editToggle = card.querySelector('[data-skill-edit-toggle]');
    let deletingTree = false;
    const treeTitleLabel = card.querySelector('[data-skill-tree-label]');
    const snapGuideX = card.querySelector('[data-skill-snap-x]');
    const snapGuideY = card.querySelector('[data-skill-snap-y]');
    const progressPanel = card.querySelector('[data-skill-tree-progress]');
    const treeStage = card.querySelector('[data-skill-tree-stage]');
    if (!treeContainer || !linesLayer || !infoPanel) return card;

    const leaveGuardId = [
        'skill-tree',
        window.CriptaApp?.campaigns?.currentId?.() || 'campaign',
        character?.id || character?.foundryActorId || 'character',
        treeKey || 'tree'
    ].join(':');
    window.CriptaApp?.navigation?.addLeaveGuard?.(leaveGuardId, () => {
        if (!card.isConnected || !hasUnsavedTreeChanges()) return false;
        return {
            active: true,
            message: 'Hai modifiche non salvate nell\'albero abilita. Se lasci questa pagina andranno perse. Continuare senza salvare?',
            discard: markTreeDefinitionSaved
        };
    });

    const setDefaultInfo = () => {
        infoPanel.innerHTML = `
                    <div class="player-skill-info-empty">
                        <i class="fas fa-hand-pointer" aria-hidden="true"></i>
                        <p>Seleziona un nodo per vedere i dettagli dell'abilita.</p>
                    </div>
                `;
    };

    const renderNodeProgressActions = (node) => {
        if (editMode || !canEditUnlocks || !node || isSkillTreeGroupNode(node)) return '';
        const nodeId = String(node.id || '');
        const state = String(node.state || 'locked');
        const level = Math.max(1, Number(node.level || 1));
        const maxLevel = Math.max(1, Number(node.maxLevel || 1));
        const buttons = [];
        const canAfford = targetLevel => getSkillTreePointCost(workingTree, node, targetLevel) <= treePointWallet.balance;
        const costLabel = targetLevel => {
            const cost = getSkillTreePointCost(workingTree, node, targetLevel);
            return skillTreePointsEnabled(workingTree) ? ` · ${cost ? `${cost} ${cost === 1 ? 'punto' : 'punti'}` : 'Gratis'}` : '';
        };

        if (state === 'unlockable') {
            buttons.push(`
                <button type="button" class="player-skill-info-action" data-skill-node-action="unlock" data-skill-node-id="${escapeHtml(nodeId)}" ${canAfford(1) ? '' : 'disabled title="Punti insufficienti"'}>
                    <i class="fas fa-unlock" aria-hidden="true"></i>
                    <span>Sblocca${costLabel(1)}</span>
                </button>
            `);
        }

        if (state === 'unlocked') {
            if (maxLevel > level) {
                const nextLevel = level + 1;
                const levelRequirements = getSkillTreeExternalRequirementsForLevel(node, nextLevel);
                const completedProgress = levelRequirements.filter(requirement => (
                    getSkillTreeExternalProgress(nodeExternalProgress, nodeId, requirement) >= requirement.target
                )).length;
                const levelAvailable = isSkillTreeExternalRequirementSatisfied(node, nodeExternalProgress, nextLevel);
                const progressLabel = levelRequirements.length
                    ? `${completedProgress}/${levelRequirements.length} requisiti`
                    : 'pronto';
                buttons.push(`
                    <button type="button" class="player-skill-info-action" data-skill-node-action="level-up" data-skill-node-id="${escapeHtml(nodeId)}" ${levelAvailable && canAfford(nextLevel) ? '' : 'disabled'} title="${!levelAvailable ? `Completa i requisiti del livello ${nextLevel}` : !canAfford(nextLevel) ? 'Punti insufficienti' : `Sblocca livello ${nextLevel}`}">
                        <i class="fas ${levelAvailable ? 'fa-plus' : 'fa-lock'}" aria-hidden="true"></i>
                        <span>Livello ${escapeHtml(nextLevel)}${costLabel(nextLevel)}${levelAvailable ? '' : ` · ${escapeHtml(progressLabel)}`}</span>
                    </button>
                `);
            }
            if (level > 1) {
                buttons.push(`
                    <button type="button" class="player-skill-info-action" data-skill-node-action="level-down" data-skill-node-id="${escapeHtml(nodeId)}">
                        <i class="fas fa-minus" aria-hidden="true"></i>
                        <span>Togli</span>
                    </button>
                `);
            }
            if (canDisableUnlockedSkillNode(workingTree, nodeId, unlockedIds)) {
                buttons.push(`
                    <button type="button" class="player-skill-info-action is-danger" data-skill-node-action="lock" data-skill-node-id="${escapeHtml(nodeId)}">
                        <i class="fas fa-lock" aria-hidden="true"></i>
                        <span>Disattiva</span>
                    </button>
                `);
            }
        }

        if (!buttons.length) return '';
        const insufficient = (state === 'unlockable' && !canAfford(1)) || (state === 'unlocked' && maxLevel > level && !canAfford(level + 1));
        return `<div class="player-skill-info-actions" aria-label="Azioni nodo">${buttons.join('')}${insufficient ? '<small class="skill-point-insufficient" role="status">Punti insufficienti</small>' : ''}</div>`;
    };
    const updateInfo = (node) => {
        if (!node) {
            setDefaultInfo();
            return;
        }

        const isGroupNode = isSkillTreeGroupNode(node);
        const editable = false;
        const isInfoLocked = !editable && lockedInfoNodeId && String(node.id) === String(lockedInfoNodeId);
        const nodeId = String(node.id || '');
        const definitionNode = workingTree.nodes.find((entry) => String(entry.id) === nodeId) || node;
        const levelDefinitions = isGroupNode ? [] : getSkillNodeLevels(definitionNode);
        const maxLevel = isGroupNode
            ? 1
            : Math.max(1, levelDefinitions.length, Math.round(Number(node.maxLevel || 1) || 1));
        const actualLevel = !isGroupNode && node.state === 'unlocked'
            ? Math.max(1, Math.min(maxLevel, Math.round(Number(node.level) || 1)))
            : 0;
        const defaultPreviewLevel = actualLevel || 1;
        const requestedPreviewLevel = Math.round(Number(previewLevelByNodeId.get(nodeId)) || defaultPreviewLevel);
        const previewLevel = Math.max(1, Math.min(maxLevel, editable ? defaultPreviewLevel : requestedPreviewLevel));
        const previewLevelData = levelDefinitions[previewLevel - 1] || levelDefinitions[0] || {};
        const previewTitle = previewLevelData.title || definitionNode.title || node.title || 'Abilita';
        const previewFlavor = getSkillNodeSharedFlavor(definitionNode) || getSkillNodeSharedFlavor(node);
        const icon = isGroupNode ? '' : resolveSkillAssetPath(previewLevelData.icon || definitionNode.icon || node.icon);
        const requirementView = getSkillTreeRequirementView(workingTree, node, unlockedIds, nodeExternalProgress, requirementStageByNodeId.get(nodeId));
        const requirementsLabel = `<details class="skill-requirement-disclosure" data-skill-requirements-disclosure="${escapeHtml(nodeId)}" ${expandedRequirements.has(nodeId) ? 'open' : ''}><summary aria-label="Requisiti per lo sblocco"><i class="fas fa-lock" aria-hidden="true"></i><span>Requisiti</span><i class="fas fa-chevron-down" aria-hidden="true"></i></summary>${renderSkillTreeRequirementChecklist(requirementView, nodeId, Boolean(isInfoLocked && canEditUnlocks), canEditUnlocks)}</details>`;
        const gradeModel = !editable && maxLevel > 1 ? getSkillGradeModel(definitionNode) : null;
        const individualGrades = !gradeModel && !editable && maxLevel > 1 && definitionNode.gradeTemplate?.mode === 'individual';
        const useGrades = gradeModel || individualGrades;
        const descriptionHtml = gradeModel ? skillGradeHtml(gradeModel, previewLevel - 1, 'highlight', actualLevel - 1) : editable
            ? (normalizeSkillLevelStoredHtml(node.desc || '') || '<p>Nessun dettaglio disponibile.</p>')
            : isGroupNode
                ? (normalizeSkillLevelStoredHtml(node.desc || '') || '<p>Gruppo di scelte dell albero.</p>')
                : renderSkillNodeDescriptionForReading(definitionNode, previewLevel - 1);
        const nextProgressLevel = actualLevel < maxLevel ? actualLevel + 1 : 0;
        const levelNavigationHtml = !editable && !isGroupNode && maxLevel > 1 ? `
            <div class="player-skill-level-browser" aria-label="Anteprima livelli">
                <div class="player-skill-level-browser-label">
                    <span>Progressione del nodo</span>
                    <small>Scegli un livello per confrontarlo</small>
                </div>
                <div class="player-skill-level-browser-steps">
                    ${Array.from({ length: maxLevel }, (_, index) => {
                        const level = index + 1;
                        const isCurrent = actualLevel > 0 && level === actualLevel;
                        const isObtained = actualLevel > 0 && level < actualLevel;
                        const isNext = nextProgressLevel > 0 && level === nextProgressLevel;
                        const stageLabel = isCurrent
                            ? 'Attuale'
                            : isObtained
                                ? 'Ottenuto'
                                : isNext
                                    ? (actualLevel > 0 ? 'Prossimo' : 'Da sbloccare')
                                    : 'Futuro';
                        const classes = [
                            isCurrent ? 'is-current' : '',
                            isObtained ? 'is-obtained' : '',
                            isNext ? 'is-next' : '',
                            level === previewLevel ? 'is-previewing' : '',
                            !isCurrent && !isObtained && !isNext ? 'is-future' : ''
                        ].filter(Boolean).join(' ');
                        return `
                            <button type="button" class="player-skill-level-step ${classes}" data-skill-level-preview="${level}" data-skill-node-id="${escapeHtml(nodeId)}" aria-pressed="${level === previewLevel ? 'true' : 'false'}" aria-label="Mostra livello ${level}: ${stageLabel}">
                                <strong>${level}</strong>
                                <span>${stageLabel}</span>
                            </button>
                        `;
                    }).join('')}
                </div>
            </div>
        ` : '';
        const previewContextLabel = previewLevel === actualLevel && actualLevel > 0
            ? 'Descrizione attuale'
            : previewLevel === nextProgressLevel
                ? (actualLevel > 0 ? 'Anteprima prossimo livello' : 'Livello da sbloccare')
                : previewLevel < actualLevel
                    ? 'Livello ottenuto'
                    : 'Anteprima livello futuro';
        const previewLevelLabel = previewLevelData.label || `Livello ${previewLevel}`;
        const levelReadingHeaderHtml = !editable && !isGroupNode && maxLevel > 1 ? `
            <div class="player-skill-level-reading-head">
                <span>${escapeHtml(previewContextLabel)}</span>
                <strong>${escapeHtml(previewLevelLabel)}</strong>
            </div>
        ` : '';
        const levelComparisonHtml = !gradeModel && !editable && !isGroupNode && maxLevel > 1
            ? renderSkillNodeLevelComparisonForReading(definitionNode, previewLevel - 1)
            : '';

        let gradeReading = '';
        if (useGrades) {
            const fields = gradeModel?.fields || [];
            const requirements = getSkillTreeExternalRequirements(definitionNode);
            const formatRequirement = r => /studio.*ore/i.test(r.label) ? r.target + ' ore di studio'
                : r.label + (r.target > 1 ? ' × ' + r.target : '');
            const needs = level => {
                const items = requirements.filter(r => r.level === level).map(formatRequirement);
                const cost = getSkillTreePointCost(workingTree, definitionNode, level);
                if (skillTreePointsEnabled(workingTree) && cost) items.push(cost + (cost === 1 ? ' punto' : ' punti'));
                return items.join(' · ');
            };
            const next = nextProgressLevel;
            const changes = next > 1 ? (gradeModel
                ? skillGradeChanges({fields: fields.filter(field => !hasInlineGradeScale(field))}, next - 1)
                : normalizeSkillLevelChangeNotes(levelDefinitions[next - 1]).filter(note => note.id !== definitionNode.gradeTemplate?.review?.noteId)) : [];
            const nextNeeds = next ? needs(next) : '';
            const gradeButton = i => `<button type="button" class="player-skill-action-button is-compact" aria-pressed="${previewLevel === i + 1}" aria-label="Mostra grado ${skillGradeNumber(i + 1)}" data-skill-level-preview="${i + 1}" data-skill-node-id="${escapeHtml(nodeId)}">${skillGradeNumber(i + 1)}</button>`;
            const comparison = useGradeMatrix(fields, levelDefinitions.length)
                ? renderGradeMatrix(fields, levelDefinitions, gradeButton, (field, _, i) => escapeHtml(skillGradeValue(field, i) || '–'),
                    '<tr><th scope="row">Requisiti</th>' + levelDefinitions.map((_, i) => '<td>' + escapeHtml(needs(i + 1) || '–') + '</td>').join('') + '</tr>')
                : `<div class="skill-grade-table-scroll"><table class="skill-grade-table"><thead><tr><th>Grado</th>${fields.map(f => '<th>' + escapeHtml(f.displayLabel || f.label) + '</th>').join('')}<th>Requisiti del grado</th></tr></thead>
                    <tbody>${levelDefinitions.map((_, i) => `<tr><th>${gradeButton(i)}</th>${fields.map(f => '<td>' + escapeHtml(skillGradeValue(f, i) || '-') + '</td>').join('')}<td>${escapeHtml(needs(i + 1) || '-')}</td></tr>`).join('')}</tbody></table></div>`;
            // Keep every paragraph containing a grade value visible, even after a short introduction.
            const content = document.createElement('template');
            content.innerHTML = descriptionHtml;
            const blocks = [...content.content.children];
            const lastVisible = Math.max(0, blocks.findLastIndex(block => block.querySelector('.skill-grade-value')));
            if (gradeModel && blocks.length > lastVisible + 1) {
                const details = document.createElement('details');
                details.className = 'skill-grade-disclosure';
                details.innerHTML = '<summary>Leggi l’abilità completa</summary>';
                blocks[lastVisible].after(details);
                while (details.nextSibling) details.append(details.nextSibling);
            }
            gradeReading = `<div class="player-skill-info-desc">${content.innerHTML}</div>
                ${next && (changes.length || nextNeeds) ? `<div class="skill-grade-next"><strong>${actualLevel ? 'Prossimo grado' : 'Grado da sbloccare'} · ${skillGradeNumber(next)}</strong>
                    ${changes.map(c => `<span>${escapeHtml(fields.find(f => f.label === c.label)?.displayLabel || c.label)} · ${escapeHtml(c.after || '-')}</span>`).join('')}
                    ${nextNeeds ? `<small>Richiede ${escapeHtml(nextNeeds)}</small>` : ''}</div>` : ''}
                <details class="skill-grade-disclosure" data-compare-grades="${escapeHtml(nodeId)}" ${(gradeComparisonOpen.get(nodeId) ?? (fields.length > 0 && !fields.some(hasInlineGradeScale))) ? 'open' : ''}><summary>Confronta i gradi</summary>
                    ${comparison}${individualGrades && previewLevel > 1 ? levelComparisonHtml : ''}</details>${gradeImportNotes(gradeModel || definitionNode.gradeTemplate)}`;
        }
        const groupDetails = isGroupNode ? (() => {
            const childIds = getSkillTreeGroupChildren(node);
            const limits = getSkillTreeGroupChoiceLimits(node, childIds.length);
            const selected = countUnlockedSkillTreeGroupChildren(node, unlockedIds);
            const maxLabel = Number.isFinite(limits.max) ? String(limits.max) : 'tutte';
            const childPills = childIds
                .map((id) => {
                    const child = getSkillTreeNodeById(workingTree, id);
                    const selectedClass = unlockedIds.has(String(id)) ? ' is-selected' : '';
                    return `<span class="player-skill-requirement-pill${selectedClass}">${escapeHtml(child?.title || id)}</span>`;
                })
                .join('');
            return `
                <div class="player-skill-info-group-summary">
                    <span>Gruppo scelte</span>
                    <strong>${escapeHtml(String(selected))} / ${escapeHtml(maxLabel)}</strong>
                    <small>Minimo ${escapeHtml(String(limits.min))}</small>
                    <div class="player-skill-info-requirement-list">${childPills || '<span class="player-skill-requirement-pill">Nessun nodo interno</span>'}</div>
                </div>
            `;
        })() : '';
        const stateText = isGroupNode
            ? (node.state === 'unlocked' ? 'Completato' : node.state === 'unlockable' ? 'Disponibile' : 'Bloccato')
            : (node.state === 'unlocked' ? 'Sbloccata' : node.state === 'unlockable' ? 'Disponibile' : 'Bloccata');
        const actionButtons = isInfoLocked ? renderNodeProgressActions(node) : '';
        const richTextToolbar = editable ? `
                    <div class="player-skill-rich-toolbar" role="toolbar" aria-label="Formato descrizione abilita">
                        <button type="button" data-skill-rich-command="bold" title="Grassetto"><i class="fas fa-bold" aria-hidden="true"></i></button>
                        <button type="button" data-skill-rich-command="italic" title="Corsivo"><i class="fas fa-italic" aria-hidden="true"></i></button>
                        <button type="button" data-skill-rich-command="underline" title="Sottolineato"><i class="fas fa-underline" aria-hidden="true"></i></button>
                        <button type="button" data-skill-rich-command="insertUnorderedList" title="Elenco puntato"><i class="fas fa-list-ul" aria-hidden="true"></i></button>
                        <button type="button" data-skill-rich-command="insertOrderedList" title="Elenco numerato"><i class="fas fa-list-ol" aria-hidden="true"></i></button>
                    </div>
        ` : '';
        infoPanel.innerHTML = `
                    <header class="player-skill-info-header">
                        ${icon ? `<button type="button" class="player-skill-info-icon-button" data-skill-node-icon-preview data-image-src="${escapeHtml(icon)}" aria-label="Ingrandisci icona: ${escapeHtml(previewTitle)}" title="Ingrandisci immagine"><img src="${icon}" alt="${escapeHtml(previewTitle)}" class="player-skill-info-icon doc-image-popup" data-image-src="${escapeHtml(icon)}"></button>` : ''}
                        <h4 class="player-skill-info-title" ${editable ? 'contenteditable="true" data-skill-preview-field="title" spellcheck="false"' : ''}>${escapeHtml(previewTitle)}</h4>
                    </header>
                    <div class="player-skill-info-state-row">
                        <div class="player-skill-info-state is-${escapeHtml(node.state || 'locked')}">${escapeHtml(stateText)}</div>
                        ${!isGroupNode && maxLevel > 1 ? `<div class="player-skill-info-level">${useGrades ? (actualLevel ? 'Grado ' + skillGradeNumber(actualLevel) + ' di ' + skillGradeNumber(maxLevel) : 'Da sbloccare') : 'Livello ' + actualLevel + ' / ' + maxLevel}</div>` : ''}
                        ${actionButtons}
                    </div>
                    ${editable || previewFlavor ? `<p class="player-skill-info-flavor" ${editable ? 'contenteditable="true" data-skill-preview-field="flavor" spellcheck="true"' : ''}>${escapeHtml(previewFlavor)}</p>` : ''}
                    ${richTextToolbar}
                    ${groupDetails}
                    ${requirementsLabel}
                    ${useGrades ? `${previewLevel !== defaultPreviewLevel ? '<strong class="skill-grade-preview-label">Anteprima · Grado ' + skillGradeNumber(previewLevel) + '</strong>' : ''}${gradeReading}` : `${levelNavigationHtml}
                    ${levelReadingHeaderHtml}
                    ${levelComparisonHtml}
                    <div class="player-skill-info-desc ${editable ? 'is-editable' : ''}" ${editable ? 'contenteditable="true" data-skill-preview-field="desc" spellcheck="true"' : ''}>${descriptionHtml}</div>`}
                `;
        formatSkillNodeReadingPanel(infoPanel);
    };

    const applyTreeBackground = () => {
        const bgImage = resolveSkillAssetPath(workingTree.bgImage);
        const bgOpacity = Number.isFinite(Number(workingTree.bgOpacity))
            ? Math.max(0, Math.min(1, Number(workingTree.bgOpacity)))
            : 1;
        treeContainer.style.setProperty('--skill-tree-bg-image', bgImage ? `url('${bgImage}')` : 'none');
        treeContainer.style.setProperty('--skill-tree-bg-opacity', String(bgOpacity));
        treeContainer.style.setProperty(
            '--skill-tree-bg-overlay',
            workingTree.bgOverlay || 'radial-gradient(circle at 50% 50%, rgba(56, 22, 22, 0.45), rgba(0, 0, 0, 0.92))'
        );
    };

    const recalculateNodes = () => {
        const stateSnapshot = { unlocked: Array.from(unlockedIds), levels: nodeLevels, externalProgress: nodeExternalProgress };
        currentNodes = editMode && canEditTree
            ? deriveSkillTreeEditorNodes(workingTree, stateSnapshot)
            : deriveSkillTreeNodes(workingTree, stateSnapshot);
        currentNodes = applySkillTreeGroupLayouts(currentNodes, workingTree);
    };

    const persistUnlocks = async () => {
        const activeLevels = Object.fromEntries(Object.entries(nodeLevels).filter(([nodeId]) => unlockedIds.has(String(nodeId))));
        nodeLevels = activeLevels;
        const activeExternalProgress = Object.fromEntries(Object.keys(nodeExternalProgress).flatMap((nodeId) => {
            const node = getSkillTreeNodeById(workingTree, nodeId);
            const requirements = getSkillTreeExternalRequirements(node);
            if (!node || !requirements.length) return [];
            return [[String(nodeId), Object.fromEntries(requirements.map((requirement) => [
                requirement.id,
                getSkillTreeExternalProgress(nodeExternalProgress, nodeId, requirement)
            ]))]];
        }));
        nodeExternalProgress = activeExternalProgress;
        await saveCharacterSkillTreeState(
            character,
            treeKey,
            Array.from(unlockedIds).filter((nodeId) => !isSkillTreeGroupNode(getSkillTreeNodeById(workingTree, nodeId))),
            activeLevels,
            workingTree,
            activeExternalProgress,
            treeProgress,
            treePointWallet
        );
    };

    const saveProgressChange = createSkillTreeProgressTransaction({
        snapshot: () => ({unlocked: new Set(unlockedIds), levels: structuredClone(nodeLevels), external: structuredClone(nodeExternalProgress), treeProgress, wallet: structuredClone(treePointWallet)}),
        restore: previous => { unlockedIds = previous.unlocked; nodeLevels = previous.levels; nodeExternalProgress = previous.external; treeProgress = previous.treeProgress; treePointWallet = previous.wallet; },
        persist: persistUnlocks,
        render: () => renderTree(),
        setBusy: busy => {
            infoPanel.setAttribute('aria-busy', String(busy));
            if (busy) infoPanel.querySelectorAll('[data-skill-node-action], [data-skill-external-action], [data-skill-external-progress]').forEach(control => { control.disabled = true; });
            progressPanel?.setAttribute('aria-busy', String(busy));
            progressPanel?.querySelectorAll('button, input').forEach(control => { control.disabled = busy; });
        }
    });

    const updateNodeExternalProgress = async (nodeId, requirementId, value) => {
        const id = String(nodeId || '');
        const externalId = String(requirementId || '');
        if (!id || !externalId || !canEditUnlocks) return;
        const node = currentNodes.find((entry) => String(entry.id) === id);
        const requirements = getSkillTreeExternalRequirements(node);
        const requirement = requirements.find((entry) => entry.id === externalId);
        const completedThroughLevel = node?.state === 'unlocked'
            ? Math.max(1, Math.round(Number(node.level) || 1))
            : 0;
        if (!node || !requirement || requirement.level <= completedThroughLevel) return;
        const nextValue = Math.max(0, Math.min(requirement.target, Math.round(Number(value) || 0)));
        const currentValue = getSkillTreeExternalProgress(nodeExternalProgress, id, requirement);
        if (nextValue === currentValue) return;
        const storedProgress = nodeExternalProgress[id];
        const nextProgress = storedProgress && typeof storedProgress === 'object' && !Array.isArray(storedProgress)
            ? { ...storedProgress }
            : Object.fromEntries(requirements.map((entry) => [
                entry.id,
                getSkillTreeExternalProgress(nodeExternalProgress, id, entry)
            ]));
        nextProgress[requirement.id] = nextValue;
        await saveProgressChange(() => {
            nodeExternalProgress[id] = nextProgress;
            selectedNodeId = id;
            lockedInfoNodeId = id;
        });
    };

    const applyNodeProgressAction = async (action, nodeId) => {
        const id = String(nodeId || '');
        if (!id || !canEditUnlocks) return;
        const node = currentNodes.find((entry) => String(entry.id) === id);
        if (!node || isSkillTreeGroupNode(node)) return;
        await saveProgressChange(() => {
            let changed = false;

            if (action === 'unlock') {
                if (node.state === 'unlockable') {
                    getExclusiveSkillTreeSiblingIds(workingTree, id).forEach((siblingId) => unlockedIds.delete(String(siblingId)));
                    unlockedIds = pruneUnlockedSkillNodes(workingTree, unlockedIds);
                    treePointWallet = refundSkillTreePoints(treePointWallet, unlockedIds, nodeLevels);
                    treePointWallet = chargeSkillTreePoints(workingTree, node, 1, treePointWallet);
                    unlockedIds.add(id);
                    nodeLevels[id] = 1;
                    changed = true;
                }
            } else if (action === 'level-up') {
                const nextLevel = Number(node.level || 1) + 1;
                if (
                    node.state === 'unlocked'
                    && Number(node.maxLevel || 1) >= nextLevel
                    && isSkillTreeExternalRequirementSatisfied(node, nodeExternalProgress, nextLevel)
                ) {
                    treePointWallet = chargeSkillTreePoints(workingTree, node, nextLevel, treePointWallet);
                    nodeLevels[id] = nextLevel;
                    changed = true;
                }
            } else if (action === 'level-down') {
                if (node.state === 'unlocked') {
                    const currentLevel = Math.max(1, Number(nodeLevels[id] || node.level || 1));
                    if (currentLevel > 1) {
                        nodeLevels[id] = currentLevel - 1;
                        changed = true;
                    }
                }
            } else if (action === 'lock') {
                if (!canDisableUnlockedSkillNode(workingTree, id, unlockedIds)) return false;
                delete nodeLevels[id];
                unlockedIds.delete(id);
                changed = true;
            }

            if (!changed) return false;
            unlockedIds = pruneUnlockedSkillNodes(workingTree, unlockedIds);
            treePointWallet = refundSkillTreePoints(treePointWallet, unlockedIds, nodeLevels);
            selectedNodeId = id;
            lockedInfoNodeId = id;
        });
    };
    const deleteSelectedConnection = () => {
        if (!selectedConnection) return false;
        const source = workingTree.nodes.find((entry) => String(entry.id) === String(selectedConnection.source));
        if (!source) {
            selectedConnection = null;
            return false;
        }
        setSkillTreeConnections(
            source,
            getSkillTreeConnections(source).filter((connection) => connection.target !== String(selectedConnection.target))
        );
        selectedConnection = null;
        unlockedIds = pruneUnlockedSkillNodes(workingTree, unlockedIds);
        renderTree();
        renderEditor();
        return true;
    };

    const connectionMarkerPrefix = `skill-link-arrow-${slugify(treeKey || character?.id || 'tree')}`;

    const getConnectionMarkerId = (state, selected = false) => {
        if (selected) return `${connectionMarkerPrefix}-selected`;
        if (state === 'unlocked') return `${connectionMarkerPrefix}-unlocked`;
        if (state === 'unlockable') return `${connectionMarkerPrefix}-unlockable`;
        return `${connectionMarkerPrefix}-locked`;
    };

    const appendConnectionMarkers = () => {
        const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
        [
            ['locked', 'rgba(238, 238, 238, 0.82)'],
            ['unlockable', 'rgba(222, 186, 104, 0.9)'],
            ['unlocked', 'rgba(230, 190, 70, 0.95)'],
            ['selected', 'rgba(255, 230, 140, 0.98)']
        ].forEach(([state, fill]) => {
            const marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
            marker.setAttribute('id', getConnectionMarkerId(state, state === 'selected'));
            marker.setAttribute('viewBox', '0 0 8 8');
            marker.setAttribute('refX', '7');
            marker.setAttribute('refY', '4');
            marker.setAttribute('markerWidth', '8');
            marker.setAttribute('markerHeight', '8');
            marker.setAttribute('orient', 'auto');
            marker.setAttribute('markerUnits', 'userSpaceOnUse');
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', 'M 0 1 L 8 4 L 0 7 z');
            path.setAttribute('fill', fill);
            marker.appendChild(path);
            defs.appendChild(marker);
        });
        linesLayer.appendChild(defs);
    };

    const getConnectionLinePoints = (startNode, targetNode) => {
        const sx = Number(startNode.x) || 50;
        const sy = Number(startNode.y) || 50;
        const tx = Number(targetNode.x) || 50;
        const ty = Number(targetNode.y) || 50;
        const dx = tx - sx;
        const dy = ty - sy;
        const distance = Math.hypot(dx, dy);
        if (!distance) return { x1: sx, y1: sy, x2: tx, y2: ty };
        const ux = dx / distance;
        const uy = dy / distance;
        const sourceRadius = getSkillTreeNodeVisualRadius(startNode);
        const targetRadius = getSkillTreeNodeVisualRadius(targetNode);
        const edgeGap = 0.55;
        const sourceOffset = Math.min(sourceRadius, Math.max(0, distance - targetRadius - edgeGap));
        const targetOffset = Math.min(targetRadius, Math.max(0, distance - sourceOffset - edgeGap));
        return {
            x1: sx + ux * sourceOffset,
            y1: sy + uy * sourceOffset,
            x2: tx - ux * targetOffset,
            y2: ty - uy * targetOffset
        };
    };

    const renderConnections = () => {
        linesLayer.replaceChildren();
        appendConnectionMarkers();

        const nodeById = new Map(currentNodes.map((node) => [String(node.id), node]));
        currentNodes.forEach((startNode) => {
            getSkillTreeConnections(startNode).forEach((connection) => {
                const targetNode = nodeById.get(String(connection.target));
                if (!targetNode) return;

                const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                const points = getConnectionLinePoints(startNode, targetNode);
                line.setAttribute('x1', `${points.x1}%`);
                line.setAttribute('y1', `${points.y1}%`);
                line.setAttribute('x2', `${points.x2}%`);
                line.setAttribute('y2', `${points.y2}%`);
                const sourceId = String(startNode.id);
                const targetId = String(connection.target);
                const isSelected = selectedConnection
                    && selectedConnection.source === sourceId
                    && selectedConnection.target === targetId;
                line.setAttribute('class', `player-skill-connection is-${targetNode.state || 'locked'} is-${connection.mode || 'normal'}${isSelected ? ' is-selected' : ''}${editMode && canEditTree ? ' is-editable' : ''}`);
                line.setAttribute('marker-end', `url(#${getConnectionMarkerId(targetNode.state || 'locked', isSelected)})`);
                line.dataset.source = String(startNode.id);
                line.dataset.target = String(connection.target);
                line.dataset.mode = connection.mode || 'normal';
                if (editMode && canEditTree) {
                    line.addEventListener('click', (event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        selectedConnection = {
                            source: String(startNode.id),
                            target: String(connection.target)
                        };
                        editorTab = 'unlock';
                        selectedNodeId = String(connection.target);
                        card.focus({ preventScroll: true });
                        updateInfo(targetNode);
                        renderConnections();
                        renderEditor();
                    });
                }
                linesLayer.appendChild(line);
            });
        });
    };

    const syncCurrentNodeSnapshot = () => {
        const byId = new Map(workingTree.nodes.map((node) => [String(node.id), node]));
        currentNodes = currentNodes.map((node) => {
            const source = byId.get(String(node.id));
            return source ? { ...node, x: source.x, y: source.y } : node;
        });
        currentNodes = applySkillTreeGroupLayouts(currentNodes, workingTree);
    };

    const hideSnapGuides = () => {
        if (snapGuideX) snapGuideX.hidden = true;
        if (snapGuideY) snapGuideY.hidden = true;
    };

    const getTreePointerPosition = (event) => {
        const rect = treeContainer.getBoundingClientRect();
        return {
            x: Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100)),
            y: Math.max(0, Math.min(100, ((event.clientY - rect.top) / rect.height) * 100))
        };
    };

    const updateLinkPreview = (event) => {
        if (!linkDrag?.line) return;
        const point = getTreePointerPosition(event);
        const sourceNode = linkDrag.sourceNode || { x: linkDrag.startX, y: linkDrag.startY };
        const sx = Number(sourceNode.x) || 50;
        const sy = Number(sourceNode.y) || 50;
        const dx = point.x - sx;
        const dy = point.y - sy;
        const distance = Math.hypot(dx, dy);
        if (distance > 0) {
            const ux = dx / distance;
            const uy = dy / distance;
            const offset = Math.min(getSkillTreeNodeVisualRadius(sourceNode), Math.max(0, distance - 0.55));
            linkDrag.line.setAttribute('x1', `${sx + ux * offset}%`);
            linkDrag.line.setAttribute('y1', `${sy + uy * offset}%`);
        }
        linkDrag.line.setAttribute('x2', `${point.x}%`);
        linkDrag.line.setAttribute('y2', `${point.y}%`);
        const targetNodeElement = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.player-skill-node, .player-skill-group-node');
        const targetId = targetNodeElement?.dataset?.nodeId || '';
        treeContainer.querySelectorAll('.player-skill-node.is-link-target, .player-skill-group-node.is-link-target').forEach((entry) => {
            entry.classList.remove('is-link-target');
        });
        if (targetId && targetId !== linkDrag.sourceId) {
            targetNodeElement.classList.add('is-link-target');
        }
    };

    const clearLinkPreview = () => {
        linkDrag?.line?.remove();
        linkDrag = null;
        window.removeEventListener('pointermove', updateLinkPreview);
        window.removeEventListener('pointerup', finishLinkDrag);
        window.removeEventListener('pointercancel', cancelLinkDrag);
        treeContainer.classList.remove('is-linking-skill-tree');
        treeContainer.querySelectorAll('.player-skill-node.is-link-target, .player-skill-group-node.is-link-target').forEach((entry) => {
            entry.classList.remove('is-link-target');
        });
    };

    const finishLinkDrag = (event) => {
        if (!linkDrag || event.pointerId !== linkDrag.pointerId) return;
        event.preventDefault();
        const targetNodeElement = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.player-skill-node, .player-skill-group-node');
        const targetId = targetNodeElement?.dataset?.nodeId || '';
        const source = workingTree.nodes.find((entry) => String(entry.id) === linkDrag.sourceId);
        const target = workingTree.nodes.find((entry) => String(entry.id) === String(targetId));
        if (source && targetId && targetId !== linkDrag.sourceId) {
            const nextConnections = getSkillTreeConnections(source);
            if (!nextConnections.some((connection) => connection.target === String(targetId))) {
                setSkillTreeConnections(source, [...nextConnections, { target: String(targetId), mode: 'normal' }]);
                if (hasExplicitNodePrerequisites(target)) addExplicitNodePrerequisite(target, linkDrag.sourceId);
                editorTab = 'unlock';
                selectedNodeId = String(targetId);
                selectedConnection = { source: linkDrag.sourceId, target: String(targetId) };
            }
        }
        clearLinkPreview();
        renderTree();
        renderEditor();
    };

    const cancelLinkDrag = (event) => {
        if (!linkDrag || (event?.pointerId !== undefined && event.pointerId !== linkDrag.pointerId)) return;
        clearLinkPreview();
        renderTree();
    };

    const startLinkDrag = (node, event) => {
        if (!editMode || !canEditTree) return;
        event.preventDefault();
        event.stopPropagation();
        const sourceId = String(node.id);
        selectedNodeId = sourceId;
        const startX = Number(node.x) || 50;
        const startY = Number(node.y) || 50;
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', `${startX}%`);
        line.setAttribute('y1', `${startY}%`);
        line.setAttribute('x2', `${startX}%`);
        line.setAttribute('y2', `${startY}%`);
        line.setAttribute('class', 'player-skill-connection is-link-preview');
        linesLayer.appendChild(line);
        linkDrag = {
            sourceId,
            pointerId: event.pointerId,
            startX,
            startY,
            sourceNode: node,
            line
        };
        treeContainer.classList.add('is-linking-skill-tree');
        event.currentTarget.setPointerCapture?.(event.pointerId);
        window.addEventListener('pointermove', updateLinkPreview);
        window.addEventListener('pointerup', finishLinkDrag);
        window.addEventListener('pointercancel', cancelLinkDrag);
        updateInfo(node);
        updateLinkPreview(event);
    };

    const applySnapToPosition = (rawX, rawY, nodeId) => {
        let x = rawX;
        let y = rawY;
        let guideX = null;
        let guideY = null;

        if (snapToGrid && snapGridStep > 0) {
            x = Math.round(x / snapGridStep) * snapGridStep;
            y = Math.round(y / snapGridStep) * snapGridStep;
        }

        if (snapToNodes) {
            const otherNodes = (workingTree.nodes || []).filter((entry) => String(entry.id) !== String(nodeId));
            for (const other of otherNodes) {
                const otherX = Number(other.x);
                const otherY = Number(other.y);
                if (Number.isFinite(otherX) && Math.abs(otherX - x) <= snapThreshold) {
                    x = otherX;
                    guideX = otherX;
                }
                if (Number.isFinite(otherY) && Math.abs(otherY - y) <= snapThreshold) {
                    y = otherY;
                    guideY = otherY;
                }
            }
        }

        x = Math.round(Math.max(2, Math.min(98, x)));
        y = Math.round(Math.max(2, Math.min(98, y)));
        if (snapGuideX) {
            snapGuideX.style.left = `${guideX ?? x}%`;
            snapGuideX.hidden = guideX === null;
        }
        if (snapGuideY) {
            snapGuideY.style.top = `${guideY ?? y}%`;
            snapGuideY.hidden = guideY === null;
        }
        return { x, y };
    };

    const renderGroupNodes = () => {
        currentNodes.filter(isSkillTreeGroupNode).forEach((groupNode) => {
            const groupElement = document.createElement('button');
            groupElement.type = 'button';
            const stateClass = groupNode.state === 'unlocked' || groupNode.state === 'unlockable' ? groupNode.state : 'locked';
            const isSelectedNode = editMode ? String(groupNode.id) === String(selectedNodeId) : String(groupNode.id) === String(lockedInfoNodeId);
            const diameter = Math.max(18, Math.min(92, getSkillTreeNodeVisualRadius(groupNode) * 2));
            groupElement.className = `player-skill-group-node is-${stateClass}${isSelectedNode ? ' is-selected' : ''}`;
            groupElement.style.left = `${Number(groupNode.x) || 50}%`;
            groupElement.style.top = `${Number(groupNode.y) || 50}%`;
            groupElement.style.width = `${diameter}%`;
            groupElement.style.setProperty('--skill-group-diameter', `${diameter}%`);
            groupElement.setAttribute('aria-label', groupNode.title || 'Gruppo abilita');
            groupElement.dataset.nodeId = String(groupNode.id);
            groupElement.innerHTML = `
                <span class="player-skill-group-node-label">${escapeHtml(groupNode.title || 'Gruppo')}</span>
                <small>${escapeHtml(getSkillTreeGroupStatusLabel(groupNode, unlockedIds))}</small>
            `;

            if (canEditTree) {
                const linkAnchor = document.createElement('span');
                linkAnchor.className = 'player-skill-node-link-anchor player-skill-group-link-anchor';
                linkAnchor.setAttribute('title', 'Trascina per collegare');
                linkAnchor.setAttribute('aria-hidden', 'true');
                linkAnchor.innerHTML = '<i class="fas fa-link"></i>';
                linkAnchor.addEventListener('pointerdown', (event) => startLinkDrag(groupNode, event));
                linkAnchor.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                });
                groupElement.appendChild(linkAnchor);
            }

            groupElement.addEventListener('mouseenter', () => {
                if (!editMode && !lockedInfoNodeId) updateInfo(groupNode);
            });
            groupElement.addEventListener('focus', () => {
                if (!editMode && !lockedInfoNodeId) updateInfo(groupNode);
            });
            groupElement.addEventListener('click', () => {
                selectedNodeId = String(groupNode.id);
                selectedConnection = null;
                if (editMode && canEditTree) {
                    lockedInfoNodeId = '';
                    updateInfo(groupNode);
                    renderTree();
                    renderEditor();
                    return;
                }
                lockedInfoNodeId = lockedInfoNodeId === String(groupNode.id) ? '' : String(groupNode.id);
                updateInfo(groupNode);
                renderTree();
            });
            groupElement.addEventListener('contextmenu', (event) => {
                event.preventDefault();
            });
            treeContainer.appendChild(groupElement);
        });
    };
    const renderProgressTrack = () => {
        const track = getSkillTreeProgressTrack(workingTree);
        progressPanel.hidden = !track.enabled;
        treeStage.classList.toggle('has-progress-track', track.enabled);
        treeStage.classList.toggle('is-progress-bottom', track.position === 'bottom');
        if (!track.enabled) return;
        const percent = Math.min(100, treeProgress / track.target * 100);
        const format = value => new Intl.NumberFormat('it-IT').format(value);
        const points = skillTreePointsEnabled(workingTree);
        const editable = canEditUnlocks && !editMode;
        const wallet = points ? '<div class="skill-point-wallet" role="status" aria-label="Punti spendibili"><small>Punti</small><strong>'+format(treePointWallet.balance)+'</strong>'+(editable ? '<button type="button" data-skill-wallet-edit aria-label="Modifica punti disponibili"><i class="fas fa-pen" aria-hidden="true"></i></button>' : '')+'</div>' : '';
        const actions = editable ? '<button type="button" class="player-skill-progress-edit" data-skill-progress-edit aria-label="Aggiorna '+escapeHtml(track.label)+'"><i class="fas fa-pen" aria-hidden="true"></i><span>Aggiorna</span></button>' : '';
        progressPanel.innerHTML = '<strong class="player-skill-progress-label">'+escapeHtml(track.label)+'</strong><span class="player-skill-progress-value">'+format(treeProgress)+'<small>/ '+format(track.target)+'</small></span><div class="player-skill-progress-meter" role="progressbar" aria-label="'+escapeHtml(track.label)+'" aria-valuemin="0" aria-valuemax="'+track.target+'" aria-valuenow="'+Math.min(track.target,treeProgress)+'" aria-valuetext="'+escapeHtml(format(treeProgress)+' su '+format(track.target))+'" style="--tree-progress:'+percent+'%"><i></i></div>'+wallet+actions;
        if (!editable) return;
        progressPanel.insertAdjacentHTML('beforeend', '<form class="player-skill-progress-form" data-skill-progress-form hidden><label>'+escapeHtml(track.label)+'<input type="number" min="0" max="1000000000000" step="1" required value="'+treeProgress+'" data-skill-progress-value></label><small>Obiettivo: '+format(track.target)+(points ? ' · Ogni barra completa assegna '+format(track.pointsPerGoal)+' punti e ricomincia; l’eccedenza resta.' : ' · Il valore può superarlo.')+'</small><div><button type="button" data-skill-progress-cancel>Annulla</button><button type="submit">Salva</button></div></form>'+(points ? '<form class="player-skill-progress-form" data-skill-wallet-form hidden><label>Punti disponibili<input type="number" min="0" max="1000000000000" step="1" required value="'+treePointWallet.balance+'" data-skill-wallet-value></label><div><button type="button" data-skill-progress-cancel>Annulla</button><button type="submit">Salva saldo</button></div></form>' : ''));
    };

    progressPanel.addEventListener('click', event => {
        if (event.target.closest('[data-skill-progress-cancel]')) { renderProgressTrack(); return; }
        const walletEdit = event.target.closest('[data-skill-wallet-edit]');
        if (!walletEdit && !event.target.closest('[data-skill-progress-edit]')) return;
        if (!canEditUnlocks || editMode) return;
        if (hasUnsavedTreeChanges()) { alert('Salva o annulla le modifiche all’albero prima di aggiornare il progresso.'); return; }
        progressPanel.querySelectorAll('form').forEach(form => {form.hidden = true;});
        const form = progressPanel.querySelector(walletEdit ? '[data-skill-wallet-form]' : '[data-skill-progress-form]');
        if (!form) return;
        form.hidden = false;
        form.querySelector('input').focus();
        form.querySelector('input').select();
    });
    progressPanel.addEventListener('submit', async event => {
        const form = event.target;
        if (!form.matches('[data-skill-progress-form], [data-skill-wallet-form]')) return;
        event.preventDefault();
        if (!canEditUnlocks || editMode || hasUnsavedTreeChanges()) return;
        const input = form.querySelector('input');
        const number = Number(input.value);
        if (!input.value.trim() || !Number.isSafeInteger(number) || number < 0 || number > 1e12) return;
        try {
            await saveProgressChange(() => {
                if (form.matches('[data-skill-wallet-form]')) treePointWallet = {...treePointWallet, balance: number};
                else {
                    const converted = convertSkillTreeGoalPoints(workingTree, number, treePointWallet);
                    treeProgress = converted.progress;
                    treePointWallet = converted.wallet;
                }
            });
        } catch (error) { alert(skillTreeProgressErrorMessage(error)); }
    });

    const renderTree = () => {
        renderProgressTrack();
        applyTreeBackground();
        recalculateNodes();
        renderConnections();
        treeContainer.querySelectorAll('.player-skill-node, .player-skill-group-node').forEach((node) => node.remove());
        const validationByNodeId = editMode ? new Map(validateSkillTreeDefinition(workingTree).map((entry) => [entry.nodeId, entry])) : new Map();
        renderGroupNodes();

        currentNodes.filter((node) => !isSkillTreeGroupNode(node)).forEach((node) => {
            const nodeElement = document.createElement('button');
            nodeElement.type = 'button';
            const stateClass = node.state === 'unlocked' || node.state === 'unlockable' ? node.state : 'locked';
            const isSelectedNode = editMode ? String(node.id) === String(selectedNodeId) : String(node.id) === String(lockedInfoNodeId);
            const validation = validationByNodeId.get(String(node.id));
            const hasValidationIssue = validation?.issues?.some((issue) => issue.severity !== 'info');
            nodeElement.className = `player-skill-node is-${stateClass}${node.keyNode ? ' is-key' : ''}${isSelectedNode ? ' is-selected' : ''}${hasValidationIssue ? ' has-editor-warning' : ''}`;
            const nodeX = Number(node.x) || 50;
            const nodeY = Number(node.y) || 50;
            nodeElement.style.left = `${nodeX}%`;
            nodeElement.style.top = `${nodeY}%`;
            const icon = resolveSkillAssetPath(node.icon);
            if (icon) {
                const artwork = document.createElement('span');
                artwork.className = 'skill-node-artwork';
                artwork.style.backgroundImage = `url('${icon}')`;
                artwork.setAttribute('aria-hidden', 'true');
                nodeElement.appendChild(artwork);
            }
            const maxLevel = Math.max(1, Math.round(Number(node.maxLevel || 1) || 1));
            const currentLevel = node.state === 'unlocked'
                ? Math.max(1, Math.min(maxLevel, Math.round(Number(node.level || 1) || 1)))
                : 0;
            const nodeAriaLabel = [node.title || 'Abilita'];
            if (maxLevel > 1) nodeAriaLabel.push(`livello ${currentLevel} di ${maxLevel}`);
            nodeElement.setAttribute('aria-label', nodeAriaLabel.join(', '));
            nodeElement.dataset.nodeId = String(node.id);
            const requirementView = getSkillTreeRequirementView(workingTree, node, unlockedIds, nodeExternalProgress);
            nodeElement.setAttribute('aria-label', [...nodeAriaLabel, requirementView.summary].join(', '));
            if (requirementView.ready && !requirementView.completed) {
                const readyBadge = document.createElement('span');
                readyBadge.className = 'skill-node-ready';
                readyBadge.setAttribute('aria-hidden', 'true');
                readyBadge.innerHTML = '<i class="fas fa-check"></i>';
                nodeElement.appendChild(readyBadge);
            }
            const progressMarkup = renderSkillTreeNodeProgress(requirementView, currentLevel, maxLevel);
            if (progressMarkup) {
                const progress = document.createElement('span');
                progress.innerHTML = progressMarkup;
                progress.firstElementChild.classList.toggle('is-above', nodeY > 85);
                progress.firstElementChild.classList.toggle('is-start', nodeX < 10);
                progress.firstElementChild.classList.toggle('is-end', nodeX > 90);
                nodeElement.appendChild(progress.firstElementChild);
            }
            if (canEditTree) {
                const linkAnchor = document.createElement('span');
                linkAnchor.className = 'player-skill-node-link-anchor';
                linkAnchor.setAttribute('title', 'Trascina per collegare');
                linkAnchor.setAttribute('aria-hidden', 'true');
                linkAnchor.innerHTML = '<i class="fas fa-link"></i>';
                linkAnchor.addEventListener('pointerdown', (event) => startLinkDrag(node, event));
                linkAnchor.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                });
                nodeElement.appendChild(linkAnchor);
            }

            const selectNode = () => {
                selectedNodeId = String(node.id);
                if (selectedConnection) editorTab = 'content';
                selectedConnection = null;
                updateInfo(node);
                if (editMode) renderEditor();
                renderTree();
            };

            nodeElement.addEventListener('mouseenter', () => {
                if (!editMode && !lockedInfoNodeId) updateInfo(node);
            });
            nodeElement.addEventListener('focus', () => {
                if (!editMode && !lockedInfoNodeId) updateInfo(node);
            });
            nodeElement.addEventListener('click', () => {
                selectedNodeId = String(node.id);
                if (selectedConnection) editorTab = 'content';
                selectedConnection = null;
                if (editMode && canEditTree) {
                    lockedInfoNodeId = '';
                    updateInfo(node);
                    renderTree();
                    renderEditor();
                    return;
                }

                lockedInfoNodeId = lockedInfoNodeId === String(node.id) ? '' : String(node.id);
                updateInfo(node);
                renderTree();
            });
            nodeElement.addEventListener('contextmenu', (event) => {
                event.preventDefault();
            });

            if (canEditTree) {
                let dragging = false;
                let dragStarted = false;
                let dragPointerId = null;
                let dragStartClientX = 0;
                let dragStartClientY = 0;
                const moveNode = (event) => {
                    if (!dragging || !editMode || event.pointerId !== dragPointerId) return;
                    const deltaX = event.clientX - dragStartClientX;
                    const deltaY = event.clientY - dragStartClientY;
                    if (!dragStarted && Math.hypot(deltaX, deltaY) < SKILL_NODE_DRAG_THRESHOLD_PX) return;
                    if (!dragStarted) {
                        dragStarted = true;
                        nodeElement.classList.add('is-dragging');
                    }
                    event.preventDefault();
                    const rect = treeContainer.getBoundingClientRect();
                    const target = workingTree.nodes.find((entry) => String(entry.id) === String(node.id));
                    if (!target) return;
                    const rawX = Math.max(2, Math.min(98, ((event.clientX - rect.left) / rect.width) * 100));
                    const rawY = Math.max(2, Math.min(98, ((event.clientY - rect.top) / rect.height) * 100));
                    const snapped = applySnapToPosition(rawX, rawY, node.id);
                    target.x = snapped.x;
                    target.y = snapped.y;
                    nodeElement.style.left = `${target.x}%`;
                    nodeElement.style.top = `${target.y}%`;
                    syncCurrentNodeSnapshot();
                    renderConnections();
                };
                const finishDrag = (event) => {
                    if (!dragging || event.pointerId !== dragPointerId) return;
                    const shouldRenderAfterDrag = dragStarted;
                    dragging = false;
                    dragStarted = false;
                    dragPointerId = null;
                    nodeElement.classList.remove('is-dragging');
                    hideSnapGuides();
                    if (nodeElement.hasPointerCapture?.(event.pointerId)) {
                        nodeElement.releasePointerCapture(event.pointerId);
                    }
                    if (shouldRenderAfterDrag) {
                        renderTree();
                        renderEditor();
                    }
                };
                nodeElement.addEventListener('pointerdown', (event) => {
                    if (!editMode || event.target.closest?.('.player-skill-node-link-anchor')) return;
                    event.preventDefault();
                    dragging = true;
                    dragStarted = false;
                    dragPointerId = event.pointerId;
                    dragStartClientX = event.clientX;
                    dragStartClientY = event.clientY;
                    selectedNodeId = String(node.id);
                    nodeElement.setPointerCapture(event.pointerId);
                });
                nodeElement.addEventListener('pointermove', moveNode);
                nodeElement.addEventListener('pointerup', finishDrag);
                nodeElement.addEventListener('pointercancel', finishDrag);
                nodeElement.addEventListener('lostpointercapture', () => {
                    if (!dragging) return;
                    const shouldRenderAfterDrag = dragStarted;
                    dragging = false;
                    dragStarted = false;
                    dragPointerId = null;
                    nodeElement.classList.remove('is-dragging');
                    hideSnapGuides();
                    if (shouldRenderAfterDrag) {
                        renderTree();
                        renderEditor();
                    }
                });
                nodeElement.addEventListener('dblclick', selectNode);
            }

            treeContainer.appendChild(nodeElement);
        });

        const infoNodeId = editMode ? selectedNodeId : (lockedInfoNodeId || selectedNodeId);
        const selected = currentNodes.find((node) => String(node.id) === String(infoNodeId)) || currentNodes[0];
        if (selected) updateInfo(selected);
    };

    const readEditorNode = () => workingTree.nodes.find((node) => String(node.id) === String(selectedNodeId)) || workingTree.nodes[0] || null;
    const levelIcon = (node, index) => (index > 0 && node?.levels?.[index]?.icon) || node?.baseIcon || node?.icon || '';
    function renderNodeAiActions(node, index) {
        if (!skillTreeCurrentUserIsDm || !node || isSkillTreeGroupNode(node)) return '';
        return `<fieldset class="skill-node-ai-actions"><legend>Strumenti AI · Livello ${index + 1}</legend>
            <div class="skill-node-actions">
                <button type="button" class="player-skill-action-button is-compact" data-skill-action="refine-node-text">Migliora testo</button>
                <button type="button" class="player-skill-action-button is-compact" data-skill-action="regenerate-node-icon">${levelIcon(node, index) ? 'Rigenera' : 'Genera'} icona</button>
            </div></fieldset>`;
    }
    function readAiTarget(node, level, mode) {
        const name = (level > 0 && node.levels[level].title) || node.title || String(node.id);
        const html = getSkillLevelScalingDescriptions(node)[level] || '';
        const icon = mode === 'icon' ? levelIcon(node, level) : '';
        return {id: node.id, level, mode, name, description: skillLevelHtmlToEditorText(html),
            icon: icon && resolveSkillAssetPath(icon), source: JSON.stringify([name, html, icon])};
    }
    const generateNodeButton = skillTreeCurrentUserIsDm ? '<button type="button" class="player-skill-action-button is-compact" data-skill-action="generate-node"><i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i> Genera nodo</button>' : '';
    function addDraftNode({title = 'Nuova abilita', desc = '<p>Descrizione.</p>', icon = '', flavor = ''} = {}) {
        const id = `node-${Date.now().toString(36)}`;
        workingTree.nodes.push({id, ...findAvailableNodePosition(), title, flavor, desc,
            progressionMode: 'single', icon, connections: []});
        selectedNodeId = id;
        selectedConnection = null;
        editorTab = 'content';
        renderTree();
        renderEditor();
        const nameInput = editorPanel.querySelector('[data-node-base-field="title"]');
        nameInput?.focus();
        nameInput?.select();
    }
    const uploadSkillTreeMedia = async (file, fileName, blobFactory) => {
        if (!file || !/^image\//i.test(file.type || '')) return null;
        const token = readSharedAuthToken();
        if (!token) {
            alert('Login richiesto per caricare immagini albero.');
            return null;
        }

        const folder = `skill-trees/${slugify(treeKey || character?.id || 'albero')}`;
        const safeFileName = `${slugify(fileName || 'immagine')}.webp`;
        const blob = await blobFactory(file);
        const payload = await window.CriptaMedia.uploadBlob(blob, {
            folder,
            fileName: safeFileName,
            token,
            campaignId: getCurrentCampaignId(),
            authError: 'Login richiesto per caricare immagini albero.'
        });
        return payload.path;
    };

    const uploadSelectedNodeIcon = async (file) => {
        const node = readEditorNode();
        if (!node || !file || !/^image\//i.test(file.type || '')) return;
        const path = await uploadSkillTreeMedia(
            file,
            `${slugify(node.id || node.title || 'nodo')}`,
            (entry) => resizeImageFileToSquareWebpBlobShared(entry, SKILL_TREE_ICON_SIZE, 0.86)
        );
        if (!path) return;
        node.icon = path;
        renderTree();
        renderEditor();
    };

    const uploadTreeBackground = async (file) => {
        if (!file || !/^image\//i.test(file.type || '')) return;
        const path = await uploadSkillTreeMedia(
            file,
            'sfondo',
            (entry) => resizeImageFileToWebpBlobShared(entry, 1600, 0.86)
        );
        if (!path) return;
        workingTree.bgImage = path;
        renderTree();
        renderEditor();
    };

    const ensureEditableNodeLevels = (node) => {
        if (!node || isSkillTreeGroupNode(node)) return [];
        return syncSkillNodeBaseLevel(node);
    };
    const findAvailableNodePosition = () => {
        const selected = workingTree.nodes.find((entry) => String(entry.id) === String(selectedNodeId));
        const origin = {
            x: Math.max(8, Math.min(92, Number(selected?.x) || 50)),
            y: Math.max(8, Math.min(92, Number(selected?.y) || 50))
        };
        const offsets = [
            [10, 0], [-10, 0], [0, 10], [0, -10],
            [9, 9], [-9, 9], [9, -9], [-9, -9],
            [18, 0], [-18, 0], [0, 18], [0, -18]
        ];
        const occupied = (x, y) => workingTree.nodes.some((entry) => (
            Math.hypot((Number(entry.x) || 50) - x, (Number(entry.y) || 50) - y) < 8
        ));
        for (const [dx, dy] of offsets) {
            const x = Math.max(7, Math.min(93, origin.x + dx));
            const y = Math.max(7, Math.min(93, origin.y + dy));
            if (!occupied(x, y)) return { x: Math.round(x), y: Math.round(y) };
        }
        return { x: 50, y: 50 };
    };

    const scheduleSkillLevelDiffPreview = (row, node, index) => {
        const key = String(node?.id || '') + ':' + String(index);
        window.clearTimeout(skillLevelDiffTimers.get(key));
        skillLevelDiffTimers.set(key, window.setTimeout(() => {
            skillLevelDiffTimers.delete(key);
            if (!row?.isConnected) return;
            refreshSkillLevelDiffPreview(row, node, index);
        }, 200));
    };

    const captureEditorViewState = () => {
        if (!editorPanel) return null;
        const scroller = editorPanel.querySelector('.player-skill-workspace-scroll');
        if (!scroller) return null;
        const activeElement = document.activeElement instanceof HTMLElement && editorPanel.contains(document.activeElement)
            ? document.activeElement
            : null;
        const scrollerRect = scroller.getBoundingClientRect();
        const activeRect = activeElement?.getBoundingClientRect?.();
        return {
            contextKey: String(editorPanel.dataset.skillEditorContext || ''),
            scrollTop: scroller.scrollTop,
            scrollLeft: scroller.scrollLeft,
            openDetails: Array.from(editorPanel.querySelectorAll('details[data-skill-editor-detail][open]'))
                .map((detail) => detail.dataset.skillEditorDetail)
                .filter(Boolean),
            anchor: activeElement?.dataset?.skillAction && activeRect
                ? {
                    dataset: { ...activeElement.dataset },
                    offsetTop: activeRect.top - scrollerRect.top
                }
                : null
        };
    };

    const restoreEditorViewState = (state, contextKey) => {
        if (!editorPanel) return;
        editorPanel.dataset.skillEditorContext = contextKey;
        if (!state || state.contextKey !== contextKey) return;
        const scroller = editorPanel.querySelector('.player-skill-workspace-scroll');
        if (!scroller) return;
        const openDetails = new Set(state.openDetails || []);
        editorPanel.querySelectorAll('details[data-skill-editor-detail]').forEach((detail) => {
            detail.open = openDetails.has(detail.dataset.skillEditorDetail);
        });
        scroller.scrollTop = state.scrollTop;
        scroller.scrollLeft = state.scrollLeft;
        if (!state.anchor?.dataset) return;
        const anchor = Array.from(editorPanel.querySelectorAll('[data-skill-action]')).find((candidate) => (
            Object.entries(state.anchor.dataset).every(([key, value]) => candidate.dataset[key] === value)
        ));
        if (!anchor) return;
        const scrollerRect = scroller.getBoundingClientRect();
        const anchorRect = anchor.getBoundingClientRect();
        scroller.scrollTop += (anchorRect.top - scrollerRect.top) - state.anchor.offsetTop;
        anchor.focus({ preventScroll: true });
    };

    const updateEditorDirtyState = () => {
        if (!editorPanel) return;
        const dirty = hasUnsavedTreeChanges();
        persistTreeDraft();
        editorPanel.classList.toggle('has-unsaved-changes', dirty);
        const status = editorPanel.querySelector('[data-skill-dirty-status]');
        if (status) {
            status.classList.toggle('is-dirty', dirty);
            status.innerHTML = dirty
                ? recoveredTreeDraft
                    ? '<i class="fas fa-rotate" aria-hidden="true"></i><span>Bozza recuperata</span>'
                    : '<i class="fas fa-circle" aria-hidden="true"></i><span>Modifiche non salvate</span>'
                : '<i class="fas fa-check" aria-hidden="true"></i><span>Tutto salvato</span>';
        }
        const saveButton = editorPanel.querySelector('[data-skill-action="save-tree"]');
        const discardButton = editorPanel.querySelector('[data-skill-action="discard-tree"]');
        if (saveButton) saveButton.disabled = !dirty;
        if (discardButton) discardButton.disabled = !dirty;
    };

    const restoreSavedTreeDefinition = () => {
        workingTree = JSON.parse(savedTreeSnapshot);
        recoveredTreeDraft = false;
        clearTreeDraft();
        selectedNodeId = workingTree.nodes.some((node) => String(node.id) === String(selectedNodeId))
            ? selectedNodeId
            : (workingTree.nodes[0]?.id || '');
        selectedConnection = null;
        recalculateNodes();
        renderTree();
        renderEditor();
    };

    const saveTreeDefinition = async () => {
        const archiveStateChanged = isArchivedSkillTree(treeData) !== isArchivedSkillTree(workingTree);
        const nextTrees = { ...(skillsMemoryCache || allSkillTrees || {}) };
        const normalizedTree = normalizeSkillTreeDefinitionForSave(workingTree);
        nextTrees[treeKey] = normalizedTree;
        const saved = await saveSingleSkillTreeData(treeKey, normalizedTree, nextTrees, displayedRevision);
        displayedRevision = saved?.treeRevisions?.[treeKey];
        workingTree = structuredClone(normalizedTree);
        markTreeDefinitionSaved();
        if (archiveStateChanged) {
            window.location.reload();
            return;
        }
        renderTree();
        renderEditor();
    };

    const buildConnectionSelectButton = (connection, direction = 'out') => {
        const sourceId = String(connection.source || '');
        const targetId = String(connection.target || '');
        const otherId = direction === 'in' ? sourceId : targetId;
        const icon = direction === 'in' ? 'fa-arrow-right-to-bracket' : 'fa-arrow-up-right-from-square';
        const modeLabel = connection.mode === 'exclusive' ? 'esclusivo' : 'normale';
        return `
            <button type="button" class="player-skill-relation-chip" data-skill-action="select-link" data-link-source="${escapeHtml(sourceId)}" data-link-target="${escapeHtml(targetId)}">
                <i class="fas ${icon}"></i>
                <span>${escapeHtml(getSkillTreeNodeLabel(workingTree, otherId))}</span>
                <small>${escapeHtml(modeLabel)}</small>
            </button>
        `;
    };

    const makeExternalRequirementId = (requirements, seed = 'external') => {
        let id = String(seed || 'external').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '') || 'external';
        if (!requirements.some((requirement) => requirement.id === id)) return id;
        let suffix = 2;
        while (requirements.some((requirement) => requirement.id === id + '-' + suffix)) suffix += 1;
        return id + '-' + suffix;
    };

    const applyRequirementProfileToNode = (node, profile) => {
        if (!node || !profile) return 0;
        const requirements = getSkillTreeExternalRequirements(node);
        const maxLevel = isSkillTreeGroupNode(node) ? 1 : Math.max(1, getSkillNodeLevels(node).length);
        let added = 0;
        (profile.requirements || []).forEach((template) => {
            const level = Math.max(1, Math.min(maxLevel, Number(template.level) || 1));
            const groupKey = getSkillTreeRequirementGroupKey(template);
            if (requirements.some((requirement) => (
                getSkillTreeRequirementGroupKey(requirement) === groupKey && requirement.level === level
            ))) return;
            requirements.push({
                id: makeExternalRequirementId(requirements, template.id || profile.id + '-l' + level),
                label: template.label,
                target: template.target,
                level,
                ...(template.presetId ? { presetId: template.presetId } : {})
            });
            added += 1;
        });
        if (added) {
            node.externalRequirements = requirements;
            delete node.externalRequirement;
        }
        return added;
    };


    const buildNodeRelationshipPanel = (node) => {
        if (!node) return '';
        const nodeId = String(node.id || '');
        const incoming = getIncomingSkillTreeConnections(workingTree, nodeId);
        const outgoing = getSkillTreeConnections(node).map((connection) => ({
            source: nodeId,
            target: String(connection.target),
            mode: connection.mode || 'normal'
        }));
        const requirementIds = new Set(getNodePrerequisites(node, workingTree).map(String));
        const explicitRequirements = hasExplicitNodePrerequisites(node);
        const externalRequirements = getSkillTreeExternalRequirements(node);
        const requirementPresets = getSkillTreeExternalRequirementPresets(workingTree);
        const maxExternalLevel = isSkillTreeGroupNode(node) ? 1 : Math.max(1, getSkillNodeLevels(node).length);
        const rememberedPresetLevel = Number(externalPresetLevelByNodeId.get(nodeId));
        const currentEditorLevel = Math.max(1, Math.min(maxExternalLevel, Number(editorLevelByNodeId.get(nodeId) || 0) + 1));
        const presetLevel = Math.max(1, Math.min(maxExternalLevel, rememberedPresetLevel || currentEditorLevel));
        externalPresetLevelByNodeId.set(nodeId, presetLevel);
        const buildExternalLevelOptions = (selectedLevel) => Array.from(
            { length: maxExternalLevel },
            (_, index) => index + 1
        ).map((level) => `
            <option value="${level}" ${level === selectedLevel ? 'selected' : ''}>
                ${level === 1 ? 'Sblocco nodo' : `Livello ${level}`}
            </option>
        `).join('');
        const stageRequirements = externalRequirements.filter(requirement => requirement.level === presetLevel);
        const externalEditorRows = stageRequirements.map(requirement => renderSkillTreeRequirementEditorCard(requirement, maxExternalLevel)).join('');
        const stageOverview = Array.from({length:maxExternalLevel}, (_, index) => {
            const level = index + 1;
            const rows = externalRequirements.filter(requirement => requirement.level === level);
            return `<li><strong>${level === 1 ? 'Sblocco' : `Livello ${level}`}</strong><span>${rows.length ? rows.map(requirement => escapeHtml(requirement.label) + (requirement.target > 1 ? ` · ${requirement.target}` : ' · obiettivo')).join('<br>') : 'Nessun obiettivo aggiuntivo'}</span></li>`;
        }).join('');
        const requirementProfileButtons = getSkillTreeRequirementProfiles(workingTree).map((profile) => `
            <button type="button" class="player-skill-profile-chip" data-skill-action="apply-requirement-profile" data-profile-id="${escapeHtml(profile.id)}">
                <i class="fas fa-layer-group" aria-hidden="true"></i><span>${escapeHtml(profile.label)}</span><small>${profile.requirements.length}</small>
            </button>
        `).join('');
        const otherNodes = (workingTree.nodes || []).filter((entry) => String(entry.id) !== nodeId);
        const availableRequirementNodes = otherNodes.filter((entry) => !requirementIds.has(String(entry.id)));
        const selectedRequirementChips = Array.from(requirementIds).map((id) => {
            const linked = incoming.some((connection) => connection.source === id);
            return `
                <button type="button" class="player-skill-requirement-chip ${linked ? 'is-linked' : ''}" data-skill-action="remove-node-requirement" data-requirement-id="${escapeHtml(id)}">
                    <span>${escapeHtml(getSkillTreeNodeLabel(workingTree, id))}</span>
                    ${linked ? '<small>link</small>' : ''}
                    <i class="fas fa-xmark" aria-hidden="true"></i>
                </button>
            `;
        }).join('');
        const requirementPickerOptions = availableRequirementNodes.map((entry) => `
            <option value="${escapeHtml(entry.id)}">${escapeHtml(entry.title || entry.id)}</option>
        `).join('');
        const presetButtons = requirementPresets.map((preset) => {
            const alreadyUsed = externalRequirements.some((requirement) => (
                requirement.presetId === preset.id && requirement.level === presetLevel
            ));
            return `
                <button type="button" class="player-skill-preset-chip ${alreadyUsed ? 'is-added' : ''}"
                    data-skill-action="add-external-preset" data-preset-id="${escapeHtml(preset.id)}" ${alreadyUsed ? 'disabled' : ''}>
                    <i class="fas ${alreadyUsed ? 'fa-check' : 'fa-plus'}" aria-hidden="true"></i>
                    <span>${escapeHtml(preset.label)}</span>
                    <small>${escapeHtml(preset.target)}</small>
                </button>
            `;
        }).join('');
        return `
            <section class="player-skill-editor-section player-skill-relations-editor skill-requirement-editor">
                <div class="player-skill-section-heading"><span><i class="fas fa-list-check" aria-hidden="true"></i></span><div><strong>Requisiti</strong><small>${maxExternalLevel > 1 ? 'Scegli il livello e indica cosa serve per sbloccarlo.' : 'Indica cosa serve per sbloccare questa abilità.'}</small></div></div>
                <div class="skill-requirement-editor-stage">${maxExternalLevel > 1 ? `<label>Livello da modificare<select data-external-preset-level aria-label="Livello da modificare">${buildExternalLevelOptions(presetLevel)}</select></label>` : ''}<span>${stageRequirements.length} ${stageRequirements.length === 1 ? 'obiettivo' : 'obiettivi'}${presetLevel === 1 ? ` · ${requirementIds.size} abilità richieste` : ''}</span></div>
                ${presetLevel === 1 ? `<section class="skill-requirement-dependencies"><header><strong>Abilità richieste</strong><label>Per sbloccare servono<select data-node-field="requiresMode" aria-label="Regola prerequisiti"><option value="all" ${getSkillTreeRequirementMode(node) !== 'any' ? 'selected' : ''}>Tutte le abilità</option><option value="any" ${getSkillTreeRequirementMode(node) === 'any' ? 'selected' : ''}>Una qualsiasi</option></select></label></header><div class="player-skill-requirement-chip-list">${selectedRequirementChips || '<p class="player-skill-editor-help">Nessuna abilità precedente richiesta.</p>'}</div><div class="player-skill-requirement-picker"><select data-node-requirement-picker aria-label="Aggiungi un’abilità richiesta" ${availableRequirementNodes.length ? '' : 'disabled'}><option value="">+ Scegli un’abilità</option>${requirementPickerOptions}</select></div><small>${explicitRequirements ? 'Le abilità selezionate determinano lo sblocco.' : 'Queste abilità corrispondono ai collegamenti entranti.'}</small></section>` : '<p class="skill-requirement-stage-note">I requisiti tra abilità valgono per lo sblocco iniziale. Qui configuri gli obiettivi di questo livello.</p>'}
                <section class="skill-requirement-objectives"><header><div><strong>Obiettivi di questo livello</strong><small>Una spunta per gli obiettivi; un contatore per le quantità.</small></div></header><div class="skill-requirement-add"><label>Nuovo requisito<select data-new-requirement-kind><option value="goal">Obiettivo da completare</option><option value="count">Quantità da raggiungere</option>${presetLevel === 1 ? '<option value="ability">Altra abilità</option>' : ''}</select></label><button type="button" class="player-skill-action-button is-compact" data-skill-action="add-external-requirement"><i class="fas fa-plus" aria-hidden="true"></i> Aggiungi</button></div><div class="skill-requirement-edit-list">${externalEditorRows || '<p class="skill-requirement-empty">Nessun obiettivo aggiuntivo per questo livello. Puoi aggiungerne uno qui sopra.</p>'}</div><p class="skill-requirement-stage-note">Ogni livello conserva i propri progressi.</p></section>
                <details class="skill-requirement-advanced"><summary>Collegamenti e modelli</summary><div class="player-skill-relation-columns"><div><span>Collegamenti entranti</span><div class="player-skill-relation-chip-list">${incoming.length ? incoming.map(connection => buildConnectionSelectButton(connection, 'in')).join('') : '<small>Nessuno</small>'}</div></div><div><span>Collegamenti uscenti</span><div class="player-skill-relation-chip-list">${outgoing.length ? outgoing.map(connection => buildConnectionSelectButton(connection, 'out')).join('') : '<small>Nessuno</small>'}</div></div></div>${explicitRequirements ? '<button type="button" class="player-skill-action-button is-compact" data-skill-action="reset-requirements-auto"><i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i> Usa i collegamenti come prerequisiti</button>' : ''}${requirementPresets.length ? `<div class="player-skill-preset-activator"><strong>Aggiungi un modello a questo livello</strong><div class="player-skill-preset-chip-list">${presetButtons}</div></div>` : ''}${requirementProfileButtons ? `<div class="player-skill-profile-activator"><strong>Applica un profilo a più livelli</strong><div>${requirementProfileButtons}</div></div>` : ''}</details>
                ${maxExternalLevel > 1 ? `<details class="skill-requirement-advanced"><summary>Riepilogo di tutti i livelli</summary><ul class="skill-requirement-stage-overview">${stageOverview}</ul></details>` : ''}
            </section>
        `;
    };

    const buildGroupNodeEditorPanel = (node) => {
        if (!isSkillTreeGroupNode(node)) return '';
        const nodeId = String(node?.id || '');
        const children = new Set(getSkillTreeGroupChildren(node));
        const availableNodes = (workingTree.nodes || []).filter((entry) => String(entry.id) !== nodeId && !isSkillTreeGroupNode(entry));
        const limits = getSkillTreeGroupChoiceLimits(node, children.size);
        const childRows = availableNodes.length
            ? availableNodes.map((entry) => {
                const id = String(entry.id);
                return `
                    <label class="player-skill-requirement-row">
                        <input type="checkbox" data-node-group-child-id="${escapeHtml(id)}" ${children.has(id) ? 'checked' : ''}>
                        <span>${escapeHtml(entry.title || entry.id)}</span>
                    </label>
                `;
            }).join('')
            : '<p class="player-skill-editor-help">Crea almeno un nodo abilita da inserire nel gruppo.</p>';

        return `
            <details class="player-skill-editor-section player-skill-group-editor" open>
                <summary>Gruppo di scelte</summary>
                <div class="player-skill-group-editor-grid">
                    <label>Scelte minime
                        <input type="number" min="0" max="20" step="1" data-node-group-field="minChoices" value="${escapeHtml(limits.min)}">
                    </label>
                    <label>Scelte massime
                        <input type="text" data-node-group-field="maxChoices" value="${escapeHtml(Number.isFinite(limits.max) ? limits.max : 'all')}" placeholder="1, 2, all">
                    </label>
                    <div class="player-skill-group-child-list">
                        <h5>Nodi contenuti</h5>
                        <div class="player-skill-requirement-list">
                            ${childRows}
                        </div>
                    </div>
                </div>
            </details>
        `;
    };
    const applyWorkbenchVisibility = () => {
        if (!editorPanel) return;
        const query = String(workbenchQuery || '').trim().toLocaleLowerCase('it');
        editorPanel.querySelectorAll('[data-workbench-node]').forEach((row) => {
            const matchesQuery = !query || String(row.dataset.workbenchSearch || '').includes(query);
            const filters = String(row.dataset.workbenchFilters || '').split(/\s+/);
            const matchesFilter = workbenchFilter === 'all' || filters.includes(workbenchFilter);
            row.hidden = !(matchesQuery && matchesFilter);
        });
    };


    const buildSkillTreeWorkbench = () => {
        const report = validateSkillTreeDefinition(workingTree);
        const actionable = report.filter((entry) => entry.issues.some((issue) => issue.severity !== 'info'));
        const profiles = getSkillTreeRequirementProfiles(workingTree);
        const rows = report.map((entry, index) => {
            const node = workingTree.nodes.find((candidate) => String(candidate.id) === entry.nodeId);
            const levels = getSkillNodeLevels(node);
            const requirements = getSkillTreeExternalRequirements(node);
            const mode = getSkillTreeNodeProgressionMode(node);
            const search = [entry.title, mode, ...entry.issues.map((issue) => issue.label)].join(' ').toLocaleLowerCase('it');
            const filters = [
                entry.issues.some((issue) => issue.severity !== 'info') ? 'incomplete' : 'complete',
                mode,
                requirements.length ? 'requirements' : 'missing-requirements'
            ].join(' ');
            return `
                <article class="player-skill-workbench-row" data-workbench-node="${escapeHtml(entry.nodeId)}"
                    data-workbench-search="${escapeHtml(search)}" data-workbench-filters="${escapeHtml(filters)}">
                    <label class="player-skill-workbench-select">
                        <input type="checkbox" data-workbench-select-node="${escapeHtml(entry.nodeId)}" ${workbenchSelection.has(entry.nodeId) ? 'checked' : ''}>
                        <span>${index + 1}</span>
                    </label>
                    <div class="player-skill-workbench-name">
                        <strong>${escapeHtml(entry.title)}</strong>
                        <small>${levels.length} ${levels.length === 1 ? 'livello' : 'livelli'} &middot; ${requirements.length} requisiti</small>
                    </div>
                    <select data-workbench-node-field="progressionMode" data-workbench-node-id="${escapeHtml(entry.nodeId)}" aria-label="Progressione">
                        <option value="single" ${mode === 'single' ? 'selected' : ''}>Singolo</option>
                        <option value="tiered" ${mode === 'tiered' ? 'selected' : ''}>A livelli</option>
                    </select>
                    <div class="player-skill-workbench-levels" aria-label="Livelli">
                        ${levels.map((level, levelIndex) => {
                            const count = requirements.filter((requirement) => requirement.level === levelIndex + 1).length;
                            return `<span class="${count || levelIndex === 0 ? 'is-configured' : ''}" title="${count} requisiti">L${levelIndex + 1}<small>${count || '0'}</small></span>`;
                        }).join('')}
                    </div>
                    <div class="player-skill-workbench-issues">
                        ${entry.issues.length
                            ? entry.issues.map((issue) => `<span class="is-${issue.severity}" title="${escapeHtml(issue.label)}">${escapeHtml(issue.label)}</span>`).join('')
                            : '<span class="is-ok"><i class="fas fa-check"></i> Completo</span>'}
                    </div>
                    <button type="button" class="player-skill-workbench-open" data-skill-action="open-workbench-node"
                        data-node-id="${escapeHtml(entry.nodeId)}" aria-label="Apri nodo"><i class="fas fa-arrow-right"></i></button>
                </article>
            `;
        }).join('');
        return `
            <section class="player-skill-workbench">
                <header>
                    <div>
                        <small>Vista di progetto</small>
                        <strong>${workingTree.nodes.length} nodi &middot; ${actionable.length} da controllare</strong>
                    </div>
                    <button type="button" class="player-skill-action-button is-compact" data-skill-action="next-incomplete" ${actionable.length ? '' : 'disabled'}>
                        <i class="fas fa-forward-step"></i> Prossimo incompleto
                    </button>
                </header>
                <div class="player-skill-workbench-toolbar">
                    <label class="player-skill-workbench-search"><i class="fas fa-search"></i>
                        <input type="search" data-workbench-query value="${escapeHtml(workbenchQuery)}" placeholder="Cerca nodo o problema">
                    </label>
                    <select data-workbench-filter>
                        <option value="all" ${workbenchFilter === 'all' ? 'selected' : ''}>Tutti</option>
                        <option value="incomplete" ${workbenchFilter === 'incomplete' ? 'selected' : ''}>Da completare</option>
                        <option value="tiered" ${workbenchFilter === 'tiered' ? 'selected' : ''}>A livelli</option>
                        <option value="missing-requirements" ${workbenchFilter === 'missing-requirements' ? 'selected' : ''}>Senza requisiti</option>
                    </select>
                    <button type="button" class="player-skill-action-button is-compact" data-skill-action="toggle-workbench-selection">Seleziona visibili</button>
                </div>
                <div class="player-skill-workbench-batch">
                    <strong>Azioni di gruppo</strong>
                    <select data-workbench-batch-profile ${profiles.length ? '' : 'disabled'}>
                        <option value="">Profilo requisiti...</option>
                        ${profiles.map((profile) => `<option value="${escapeHtml(profile.id)}">${escapeHtml(profile.label)}</option>`).join('')}
                    </select>
                    <button type="button" data-skill-action="apply-batch-profile" ${profiles.length ? '' : 'disabled'}>Applica</button>
                    <button type="button" data-skill-action="copy-active-structure"><i class="fas fa-copy"></i> Copia struttura dal nodo attivo</button>
                </div>
                <div class="player-skill-workbench-list">
                    <div class="player-skill-workbench-columns"><span></span><span>Nodo</span><span>Progressione</span><span>Livelli</span><span>Controlli</span><span></span></div>
                    ${rows}
                </div>
            </section>
        `;
    };


    const buildSelectedConnectionPanel = () => {
        const selectedSourceNode = selectedConnection
            ? workingTree.nodes.find((entry) => String(entry.id) === String(selectedConnection.source))
            : null;
        const selectedTargetNode = selectedConnection
            ? workingTree.nodes.find((entry) => String(entry.id) === String(selectedConnection.target))
            : null;
        const selectedLink = selectedSourceNode
            ? getSkillTreeConnections(selectedSourceNode).find((connection) => connection.target === String(selectedConnection.target))
            : null;
        const selectedLinkIsRequirement = selectedSourceNode && selectedTargetNode
            ? getNodePrerequisites(selectedTargetNode, workingTree).map(String).includes(String(selectedSourceNode.id))
            : false;
        const selectedTargetUsesExplicitRequirements = hasExplicitNodePrerequisites(selectedTargetNode);
        return selectedSourceNode && selectedTargetNode && selectedLink ? `
            <details class="player-skill-editor-section player-skill-link-editor" open>
                <summary>Collegamento selezionato</summary>
                <div class="player-skill-link-editor-grid">
                    <div>
                        <span>Origine</span>
                        <strong>${escapeHtml(selectedSourceNode.title || selectedSourceNode.id)}</strong>
                    </div>
                    <div>
                        <span>Destinazione</span>
                        <strong>${escapeHtml(selectedTargetNode.title || selectedTargetNode.id)}</strong>
                    </div>
                    <label>Tipo ramo
                        <select data-skill-link-field="mode">
                            <option value="normal" ${selectedLink.mode !== 'exclusive' ? 'selected' : ''}>Normale</option>
                            <option value="exclusive" ${selectedLink.mode === 'exclusive' ? 'selected' : ''}>Esclusivo</option>
                        </select>
                    </label>
                    <label>Prerequisiti destinazione
                        <select data-skill-link-field="targetRequiresMode">
                            <option value="all" ${getSkillTreeRequirementMode(selectedTargetNode) !== 'any' ? 'selected' : ''}>Tutti richiesti</option>
                            <option value="any" ${getSkillTreeRequirementMode(selectedTargetNode) === 'any' ? 'selected' : ''}>Uno qualsiasi</option>
                        </select>
                    </label>
                    <div class="player-skill-link-requirement-state ${selectedLinkIsRequirement ? 'is-active' : ''}">
                        <span>Effetto sullo sblocco</span>
                        <strong>${selectedLinkIsRequirement ? 'L’abilità di origine è richiesta per lo sblocco' : 'Il collegamento è soltanto visivo'}</strong>
                        <small>${selectedTargetUsesExplicitRequirements ? 'Le abilità richieste sono scelte nel pannello Requisiti.' : 'I collegamenti entranti determinano le abilità richieste.'}</small>
                    </div>
                    <button type="button" class="player-skill-action-button is-compact" data-skill-action="toggle-link-requirement" data-link-source="${escapeHtml(selectedSourceNode.id)}" data-link-target="${escapeHtml(selectedTargetNode.id)}">
                        <i class="fas ${selectedLinkIsRequirement ? 'fa-link-slash' : 'fa-link'}"></i>
                        ${selectedLinkIsRequirement ? 'Togli dai requisiti' : 'Usa come requisito'}
                    </button>
                    <button type="button" class="player-skill-action-button is-danger" data-skill-action="delete-link"><i class="fas fa-unlink"></i> Rimuovi collegamento</button>
                </div>
            </details>
        ` : '';
    };

    const buildNodePointCostControl = (node, index = 0) => {
        if (!node || isSkillTreeGroupNode(node) || !skillTreePointsEnabled(workingTree)) return '';
        return '<label class="skill-point-cost-control">Costo in punti · Livello '+(index + 1)+'<input type="number" min="0" max="1000000000000" step="1" data-skill-node-point-cost data-skill-node-point-level="'+index+'" value="'+getSkillTreePointCost(workingTree, node, index + 1)+'"><small>0 rende questo livello gratuito. I livelli senza un costo proprio usano quello base.</small></label>';
    };
    const buildSimpleEditorToolbar = () => renderSkillRichTextToolbar();

    const updateSimpleEditorPreview = (node) => {
        if (!editorPanel || !node) return;
        const index = Math.max(0, Number(editorLevelByNodeId.get(String(node.id))) || 0);
        const level = getSkillNodeLevels(node)[index];
        const title = String((index > 0 && level?.title) || node.title || 'Abilità');
        const flavor = getSkillNodeSharedFlavor(node);
        const description = normalizeSkillLevelStoredHtml(getEffectiveSkillLevelDescription(node, index));
        const titleElement = editorPanel.querySelector('[data-skill-simple-preview-title]');
        const flavorElement = editorPanel.querySelector('[data-skill-simple-preview-flavor]');
        const descriptionElement = editorPanel.querySelector('[data-skill-simple-preview-desc]');
        if (titleElement) titleElement.textContent = title;
        if (flavorElement) {
            flavorElement.textContent = flavor;
            flavorElement.hidden = !flavor;
        }
        if (descriptionElement) {
            descriptionElement.innerHTML = description || '<p>Nessun dettaglio disponibile.</p>';
        }
        formatSkillNodeReadingPanel(editorPanel);
        const nodePicker = editorPanel.querySelector('[data-skill-editor-node-picker]');
        const selectedOption = nodePicker?.selectedOptions?.[0];
        if (selectedOption) selectedOption.textContent = (isSkillTreeGroupNode(node) ? 'Gruppo · ' : '') + String(node.title || node.id);
    };

    const buildEditorFooter = (nodeActions = '') => `
            <footer class="player-skill-editor-actions">
                <div class="player-skill-editor-dirty-status" data-skill-dirty-status role="status" aria-live="polite">
                    <i class="fas fa-check" aria-hidden="true"></i><span>Tutto salvato</span>
                </div>
                <div class="player-skill-editor-action-group">
                    ${nodeActions}
                    <button type="button" class="player-skill-action-button" data-skill-action="discard-tree"><i class="fas fa-rotate-left" aria-hidden="true"></i> Annulla modifiche</button>
                    <button type="button" class="player-skill-action-button is-primary" data-skill-action="save-tree"><i class="fas fa-save" aria-hidden="true"></i> Salva albero</button>
                </div>
            </footer>
    `;

    const buildTreeAdvancedSettings = () => {
        const requirementPresets = getSkillTreeExternalRequirementPresets(workingTree);
        const presetRowsHtml = requirementPresets.map((preset, index) => `
            <div class="player-skill-tree-preset-row">
                <span class="player-skill-external-editor-index">${index + 1}</span>
                <label>Nome
                    <input type="text" data-tree-preset-field="label" data-tree-preset-id="${escapeHtml(preset.id)}" value="${escapeHtml(preset.label)}" placeholder="Es. Studio preliminare (ore)">
                </label>
                <label>Valore iniziale
                    <input type="number" min="1" max="999999" step="1" data-tree-preset-field="target" data-tree-preset-id="${escapeHtml(preset.id)}" value="${escapeHtml(preset.target)}">
                </label>
                <button type="button" class="player-skill-external-editor-remove" data-skill-action="delete-tree-preset" data-preset-id="${escapeHtml(preset.id)}" aria-label="Rimuovi ${escapeHtml(preset.label)}">
                    <i class="fas fa-trash" aria-hidden="true"></i>
                </button>
            </div>
        `).join('');
        const requirementProfiles = getSkillTreeRequirementProfiles(workingTree);
        const profileRowsHtml = requirementProfiles.map((profile) => `
            <div class="player-skill-tree-profile-row">
                <div><strong>${escapeHtml(profile.label)}</strong><small>${profile.requirements.length} tappe</small></div>
                <button type="button" class="player-skill-external-editor-remove" data-skill-action="delete-requirement-profile"
                    data-profile-id="${escapeHtml(profile.id)}" aria-label="Rimuovi ${escapeHtml(profile.label)}"><i class="fas fa-trash"></i></button>
            </div>
        `).join('');

        return `
            <details class="player-skill-guided-options" data-skill-editor-detail="tree-templates">
                <summary>Modelli di requisiti</summary>
                    <section class="player-skill-editor-section player-skill-tree-presets">
                        <div class="player-skill-section-heading">
                            <span><i class="fas fa-list-check" aria-hidden="true"></i></span>
                            <div><strong>Requisiti predefiniti</strong><small>Scorciatoie riutilizzabili sui nodi</small></div>
                            <button type="button" class="player-skill-action-button is-compact" data-skill-action="add-tree-preset"><i class="fas fa-plus"></i> Nuovo</button>
                        </div>
                        <div class="player-skill-tree-preset-list">
                            ${presetRowsHtml || '<p class="player-skill-external-editor-empty">Nessun requisito predefinito.</p>'}
                        </div>
                    </section>
                    <section class="player-skill-editor-section player-skill-tree-profiles">
                        <div class="player-skill-section-heading">
                            <span><i class="fas fa-layer-group" aria-hidden="true"></i></span>
                            <div><strong>Profili requisiti</strong><small>Sequenze complete riutilizzabili sui nodi</small></div>
                            <button type="button" class="player-skill-action-button is-compact" data-skill-action="create-requirement-profile">
                                <i class="fas fa-plus"></i> Dal nodo attivo
                            </button>
                        </div>
                        <div class="player-skill-tree-profile-list">
                            ${profileRowsHtml || '<p class="player-skill-external-editor-empty">Nessun profilo. Configura un nodo e salvalo come profilo.</p>'}
                        </div>
                    </section>
            </details>
            <details class="player-skill-guided-options" data-skill-editor-detail="tree-workbench">
                <summary>Lavorazione dei nodi</summary>
                ${buildSkillTreeWorkbench()}
            </details>`;
    };

    const isValdorGuardian = () => skillTreeCurrentUserIsDm && getCurrentCampaignId() === 'cripta-di-sangue' && treeKey === 'valdor-scudo-guardiano-mrkwapaj';
    const gradeBackupPrefix = 'skill-grade-backup/cripta-di-sangue/' + treeKey + '/';
    const renderTreeSettings = (previousView) => {
        const opacity = Number.isFinite(Number(workingTree.bgOpacity)) ? Math.max(0, Math.min(1, Number(workingTree.bgOpacity))) : 1;
        editorPanel.innerHTML = `
            <div class="player-skill-workspace-scroll player-skill-guided-tree-settings" role="region" aria-label="Impostazioni albero">
                <div class="player-skill-editor-grid player-skill-tree-settings-grid">
                    <label>Nome albero<input type="text" data-skill-field="name" value="${escapeHtml(workingTree.name || workingTree.title || '')}" placeholder="Nome dell’albero"></label>
                    <label class="player-skill-check-control"><input type="checkbox" data-skill-field="archived" ${isArchivedSkillTree(workingTree) ? 'checked' : ''}>
                        <span><strong>Archivia albero</strong><small>${character.isNpc ? 'Resta visibile al DM e al proprietario.' : 'Resta visibile soltanto al DM.'}</small></span>
                    </label>
                    <div class="player-skill-tree-bg-upload" data-skill-bg-drop tabindex="0">
                        ${workingTree.bgImage ? `<img class="player-skill-guided-bg" src="${escapeHtml(resolveSkillAssetPath(workingTree.bgImage))}" alt="Sfondo attuale">` : ''}
                        <div><strong>Sfondo</strong><span>Trascina un’immagine oppure scegli un file.</span></div>
                        <button type="button" class="player-skill-action-button" data-skill-action="pick-bg-image">${workingTree.bgImage ? 'Cambia' : 'Scegli'}</button>
                        <input type="file" accept="image/*" data-skill-bg-file hidden>
                    </div>
                    <label class="player-skill-opacity-control">Visibilità dello sfondo
                        <input type="range" min="0" max="1" step="0.05" data-skill-field="bgOpacity" value="${opacity}">
                        <output data-skill-bg-opacity>${Math.round(opacity * 100)}%</output>
                    </label>
                </div>
                ${skillTreeCurrentUserIsDm && workingTree.nodes.some(node => !isSkillTreeGroupNode(node)) ? '<button type="button" class="player-skill-action-button" data-skill-action="review-tree-ai"><i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i> Rivedi tutto l’albero con AI</button>' : ''}
                ${renderSkillTreeProgressSettings(workingTree)}
                  ${isValdorGuardian() ? `<div class="skill-grade-actions">
                      ${workingTree.nodes.some(n => n.levels?.length > 1 && !Object.hasOwn(n,'gradeTemplate')) ? '<button type="button" class="player-skill-action-button" data-skill-action="migrate-valdor-grades">Adatta i gradi di Valdor</button>' : ''}
                      ${window.localStorage.getItem(gradeBackupPrefix + 'latest') ? '<button type="button" class="player-skill-action-button" data-skill-action="download-grade-backup">Scarica copia originale</button>' : ''}
                  </div>` : ''}
                ${skillTreeSimpleEditorEnabled ? '' : buildTreeAdvancedSettings()}
                <div class="player-skill-tree-delete-row">
                    <button type="button" class="player-skill-action-button is-danger" data-skill-action="delete-tree"${deletingTree ? ' disabled' : ''}><i class="fas fa-trash" aria-hidden="true"></i> Elimina albero</button>
                </div>
            </div>
            ${buildEditorFooter()}`;
        updateEditorDirtyState();
        restoreEditorViewState(previousView, 'settings');
        if (!skillTreeSimpleEditorEnabled) applyWorkbenchVisibility();
    };

    const renderSimpleEditor = (node, previousEditorViewState) => {
        const isGroup = isSkillTreeGroupNode(node);
        const levels = ensureEditableNodeLevels(node);
        const levelIndex = Math.max(0, Math.min(Math.max(0, levels.length - 1), Number(editorLevelByNodeId.get(String(node?.id))) || 0));
        editorLevelByNodeId.set(String(node?.id), levelIndex);
        const selectedLevel = levels[levelIndex] || {};
        const selectedDescription = normalizeSkillLevelStoredHtml(getEffectiveSkillLevelDescription(node, levelIndex)) || '<p><br></p>';
        const selectedFlavor = getSkillNodeSharedFlavor(node);
        const icon = !isGroup && levelIcon(node, levelIndex);
        const selectedIcon = icon ? resolveSkillAssetPath(icon) : '';
        const simpleTab = editorTab === 'unlock' ? 'unlock' : 'content';
        const model = !isGroup && simpleTab === 'content' ? getSkillGradeModel(node) : null;
        const sharedEditor = model && !individualGradeEditors.has(String(node.id));
        editingGradeModel = sharedEditor ? {node, model} : null;
        const editorContextKey = ['simple', String(node?.id || ''), simpleTab, levelIndex].join('|');
        const addLevelButton = '<button type="button" class="player-skill-action-button is-compact" data-skill-action="add-node-level"><i class="fas fa-plus" aria-hidden="true"></i> Aggiungi grado</button>';
        const gradeModeButton = model ? `<button type="button" class="player-skill-action-button is-compact" data-skill-action="toggle-grade-editor">${sharedEditor ? 'Dettagli per grado' : 'Modifica testo condiviso'}</button>` : '';
        const renderGradeEditor = () => {
            const requirements = getSkillTreeExternalRequirements(node);
            const inputAttrs = (field, column, index) => `aria-label="${escapeHtml(field.displayLabel || field.label)} · Grado ${skillGradeNumber(index + 1)}" data-grade-column="${column}" data-grade-index="${index}"`;
            const valueInput = (field, column, index) => `<input ${inputAttrs(field, column, index)} value="${escapeHtml(field.values[index])}">`;
            const fields = useGradeMatrix(model.fields, levels.length)
                ? renderGradeMatrix(model.fields, levels, i => 'Grado ' + skillGradeNumber(i + 1), valueInput)
                : model.fields.map((field, column) => {
                const values = field.values.map((value, index) => {
                    const grade = 'Grado ' + skillGradeNumber(index + 1);
                    if (field.rich) return `<details class="skill-grade-rich-value"><summary>${grade}</summary>
                        <div class="player-skill-level-rich-editor" contenteditable="true" role="textbox" aria-multiline="true" ${inputAttrs(field, column, index)}>${skillGradeFragment(value)}</div></details>`;
                    return `<label><span>${grade}</span>${valueInput(field, column, index)}</label>`;
                }).join('');
                return `<fieldset class="skill-grade-variable"><legend>${escapeHtml(field.displayLabel || field.label)}</legend><div class="skill-grade-values">${values}</div></fieldset>`;
            }).join('');
            const unlocks = levels.map((level, index) => {
                const grade = 'Grado ' + skillGradeNumber(index + 1);
                const controls = requirements.filter(r => r.level === index + 1).map(r => `<label><span>${escapeHtml(r.label)}</span>
                    <input type="number" min="1" max="999999" data-node-external-id="${escapeHtml(r.id)}" data-node-external-field="target" aria-label="${escapeHtml(r.label)} · ${grade}" value="${r.target}"></label>`).join('');
                return `<div><strong>${grade}</strong>${controls || `<button type="button" class="player-skill-action-button is-compact" data-skill-action="grade-requirements" data-grade-index="${index}">Configura</button>`}</div>`;
            }).join('');
            return `<section class="skill-grade-panel skill-grade-variables"><header class="skill-grade-heading"><h4>Variabili per grado</h4>
                    <button type="button" class="player-skill-action-button is-compact" data-skill-action="start-grade-field"><i class="fas fa-plus" aria-hidden="true"></i> Nuova variabile</button></header>
                ${fields || '<p class="skill-grade-hint">Crea la prima variabile per assegnare un valore diverso a ciascun grado.</p>'}
                ${model.review ? gradeImportNotes(model) : ''}
                <div class="skill-grade-actions">${addLevelButton}${gradeModeButton}</div></section>
                <section class="skill-grade-panel skill-grade-text-editor" data-skill-level-row="0"><h4>Testo condiviso</h4>
                    <details class="skill-grade-disclosure" data-skill-editor-detail="grade-format"><summary>Formatta testo</summary>${buildSimpleEditorToolbar()}</details>
                    <div class="player-skill-level-rich-editor" contenteditable="true" data-grade-text role="textbox" aria-label="Testo base condiviso" aria-multiline="true">${skillGradeHtml(model, 0, 'edit')}</div>
                    <div class="skill-grade-create"><label><span>Nome della nuova variabile</span><input type="text" maxlength="60" data-grade-new-label placeholder="Es. Distanza"></label>
                        <button type="button" class="player-skill-action-button is-compact" data-skill-action="add-grade-field">Inserisci variabile</button></div>
                    <p class="skill-grade-hint" data-grade-placement>Seleziona un valore nel testo per sostituirlo, oppure inserisci la variabile in fondo.</p>
                    <p class="skill-grade-error" role="status" data-grade-error></p></section>
                <details class="player-skill-guided-options" data-skill-editor-detail="grade-unlocks"><summary>Requisiti per grado</summary>
                    <div class="skill-grade-values skill-grade-unlocks">${unlocks}</div></details>`;
        };
        const levelTabs = isGroup ? '' : levels.length < 2 ? addLevelButton : `<div class="player-skill-guided-levels"><div><strong>Livello da modificare</strong><small>Ogni livello ha un testo e requisiti propri.</small></div><div class="player-skill-guided-level-buttons" role="tablist" aria-label="Livelli dell’abilità">${levels.map((level, index) => `<button type="button" role="tab" aria-selected="${index === levelIndex}" class="${index === levelIndex ? 'is-active' : ''}" data-skill-level-editor-tab="${index}">${index + 1}${index === 0 ? ' · Base' : ''}</button>`).join('')}${addLevelButton}</div></div>`;
        const advancedOptions = `<details class="player-skill-guided-options" data-skill-editor-detail="node-options"><summary>Altre opzioni dell’abilità</summary><div class="player-skill-editor-grid">${levelIndex > 0 ? `<label>Nome di questo livello<input type="text" maxlength="80" data-node-level-index="${levelIndex}" data-node-level-field="label" value="${escapeHtml(selectedLevel.label || '')}"></label><label>Titolo alternativo<input type="text" maxlength="120" data-node-level-index="${levelIndex}" data-node-level-field="title" value="${escapeHtml(selectedLevel.title || '')}" placeholder="Vuoto = nome dell’abilità"></label>` : ''}</div><button type="button" class="player-skill-action-button is-danger is-compact" data-skill-action="delete-node"><i class="fas fa-trash" aria-hidden="true"></i> Elimina ${isGroup ? 'gruppo' : 'abilità'}</button>${levelIndex > 0 ? `<button type="button" class="player-skill-action-button is-danger is-compact" data-skill-action="delete-node-level" data-node-level-index="${levelIndex}">Elimina livello ${levelIndex + 1}</button>` : ''}</details>`;
        infoPanel.hidden = true;
        card.classList.add('has-editor-workspace', 'is-simple-skill-editor');
        editorPanel.innerHTML = `
            <header class="player-skill-workspace-head player-skill-simple-head">
                <label class="player-skill-guided-picker"><span>Abilità da modificare <small>${workingTree.nodes.length} nodi</small></span><select data-skill-editor-node-picker aria-label="Abilità da modificare">${workingTree.nodes.map(entry => `<option value="${escapeHtml(entry.id)}" ${String(entry.id) === String(node?.id) ? 'selected' : ''}>${isSkillTreeGroupNode(entry) ? 'Gruppo · ' : ''}${escapeHtml(entry.title || entry.id)}</option>`).join('')}</select></label>
                <div class="skill-node-actions"><button type="button" class="player-skill-action-button is-compact" data-skill-action="add-node"><i class="fas fa-plus" aria-hidden="true"></i> Nuova abilità</button>
                <button type="button" class="player-skill-action-button is-compact" data-skill-action="add-group-node"><i class="fas fa-circle-nodes" aria-hidden="true"></i> Gruppo</button>
                ${generateNodeButton}</div>
            </header>
            <nav class="player-skill-workspace-tabs" role="tablist" aria-label="Modifica del nodo">
                ${[{ id: 'content', label: 'Abilità', hint: 'Testo e livelli' }, { id: 'unlock', label: 'Requisiti e legami', hint: 'Sblocco e collegamenti' }].map(tab => `<button type="button" class="${simpleTab === tab.id ? 'is-active' : ''}" data-skill-editor-tab="${tab.id}" role="tab" aria-selected="${simpleTab === tab.id}"><span>${tab.label}</span><small>${tab.hint}</small></button>`).join('')}
            </nav>
            <div class="player-skill-workspace-scroll player-skill-simple-scroll">
                ${simpleTab === 'unlock' ? `${buildSelectedConnectionPanel()}${buildNodeRelationshipPanel(node)}${buildGroupNodeEditorPanel(node)}` : node ? `<div class="player-skill-simple-shell">
                    <section class="player-skill-simple-form" aria-label="Contenuto del nodo">
                        ${sharedEditor ? '<details class="player-skill-guided-options" data-skill-editor-detail="grade-identity"><summary>Nome e icona' + (skillTreePointsEnabled(workingTree) ? ' · Costo in punti' : '') + '</summary>' : `<div class="player-skill-guided-intro"><strong>${isGroup ? 'Gruppo di scelte' : 'Contenuto dell’abilità'}</strong><p>${isGroup ? 'Scegli le abilità incluse e quante se ne possono sbloccare.' : 'Modifica il testo qui; in Requisiti scegli cosa serve per sbloccarla.'}</p></div>`}
                        <label class="player-skill-simple-field">
                            <span>Nome ${isGroup ? 'del gruppo' : 'dell’abilità'}</span>
                            <input type="text" maxlength="120" data-node-base-field="title" value="${escapeHtml(node?.title || '')}" placeholder="Titolo del nodo">
                        </label>
                        ${buildNodePointCostControl(node, levelIndex)}
                        ${!isGroup ? `<div class="player-skill-simple-field">
                            <span>${levels.length > 1 ? 'Icona base del nodo' : 'Icona nodo'}</span>
                            <div class="player-skill-node-icon-upload player-skill-simple-icon-upload ${node?.icon ? 'has-icon' : ''}" data-skill-node-icon-drop tabindex="0">
                                <div class="player-skill-node-icon-preview">
                                    ${node?.icon ? `<img src="${escapeHtml(resolveSkillAssetPath(node.icon))}" alt="">` : '<i class="fas fa-image" aria-hidden="true"></i>'}
                                </div>
                                <div class="player-skill-simple-icon-copy"><strong>${node?.icon ? 'Icona attuale' : 'Nessuna icona'}</strong><span>Trascina qui oppure scegli un file.</span></div>
                                <button type="button" class="player-skill-action-button is-compact" data-skill-action="pick-node-icon"><i class="fas fa-upload"></i> ${node?.icon ? 'Cambia' : 'Scegli'}</button>
                                <input type="file" accept="image/*" data-skill-node-icon-file hidden>
                            </div>
                        </div>` : ''}

                        ${sharedEditor ? '</details>' + renderGradeEditor() : `${isGroup ? buildGroupNodeEditorPanel(node) : levelTabs + gradeModeButton}
                        ${renderNodeAiActions(node, levelIndex)}
                        <div class="player-skill-simple-field player-skill-simple-description player-skill-level-row" data-skill-level-row="${levelIndex}">
                            <span>${levels.length > 1 ? `Descrizione · Livello ${levelIndex + 1}` : 'Descrizione'}</span>
                            ${buildSimpleEditorToolbar()}
                            <div class="player-skill-level-rich-editor" contenteditable="true" ${levelIndex === 0 ? 'data-node-base-field="desc"' : `data-node-level-index="${levelIndex}" data-node-level-field="desc"`}
                                role="textbox" aria-multiline="true" aria-label="Descrizione del nodo" spellcheck="true">${selectedDescription}</div>
                        </div>
                        `}
                        <details class="player-skill-guided-options" data-skill-editor-detail="flavor"><summary>Sottotitolo facoltativo</summary><label class="player-skill-simple-field"><span>Unico per tutti i livelli</span><textarea maxlength="1000" rows="2" data-node-base-field="flavor" placeholder="Motto o spiegazione breve">${escapeHtml(selectedFlavor)}</textarea></label></details>
                        ${sharedEditor && model.review ? '' : gradeImportNotes(model || node?.gradeTemplate)}
                        ${advancedOptions}
                    </section>
                    <details class="player-skill-simple-preview player-skill-guided-options" data-skill-editor-detail="preview"><summary><i class="fas fa-eye" aria-hidden="true"></i> Anteprima della scheda · Livello ${levelIndex + 1}</summary>
                        <article class="player-skill-simple-preview-card">
                            ${selectedIcon ? `<img src="${escapeHtml(selectedIcon)}" alt="" class="player-skill-simple-preview-icon">` : ''}
                            <h4 data-skill-simple-preview-title>${escapeHtml((levelIndex > 0 && selectedLevel.title) || node?.title || 'Abilità')}</h4>
                            <p data-skill-simple-preview-flavor ${selectedFlavor ? '' : 'hidden'}>${escapeHtml(selectedFlavor)}</p>
                            <div class="player-skill-simple-preview-desc" data-skill-simple-preview-desc>
                                ${selectedDescription}
                            </div>
                        </article>
                    </details>
                </div>` : '<div class="player-skill-guided-intro"><strong>Aggiungi la prima abilità</strong><p>Usa Nuova abilità per iniziare a costruire l’albero.</p></div>'}
            </div>
            ${buildEditorFooter()}
        `;
        formatSkillNodeReadingPanel(editorPanel);
        updateEditorDirtyState();
        restoreEditorViewState(previousEditorViewState, editorContextKey);
    };
    const renderEditor = () => {
        if (!editorPanel || !canEditTree) return;
        editingGradeModel = null;
        const previousEditorViewState = captureEditorViewState();
        const node = readEditorNode();
        const isGroupNode = isSkillTreeGroupNode(node);
        editorPanel.hidden = !editMode;
        infoPanel.hidden = editMode;
        card.classList.toggle('has-editor-workspace', editMode);
        card.classList.toggle('is-simple-skill-editor', editMode && skillTreeSimpleEditorEnabled);
        editorScope.hidden = !editMode;
        card.classList.toggle('is-editing-tree-settings', editMode && editingTreeSettings);
        if (!editMode) return;
        editorScope.querySelectorAll('[data-editor-scope]').forEach(button => {
            const active = (button.dataset.editorScope === 'settings') === editingTreeSettings;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-pressed', String(active));
        });
        if (editingTreeSettings) {
            renderTreeSettings(previousEditorViewState);
            return;
        }
        if (skillTreeSimpleEditorEnabled) {
            renderSimpleEditor(node, previousEditorViewState);
            return;
        }
        const selectedLinkHtml = buildSelectedConnectionPanel();
        const allNodeLevels = ensureEditableNodeLevels(node);
        const maxEditorLevelIndex = Math.max(0, allNodeLevels.length - 1);
        const requestedEditorLevelIndex = Number(editorLevelByNodeId.get(String(node?.id || '')) || 0);
        const selectedEditorLevelIndex = Math.max(0, Math.min(maxEditorLevelIndex, requestedEditorLevelIndex));
        editorLevelByNodeId.set(String(node?.id || ''), selectedEditorLevelIndex);
        const selectedEditorLevel = allNodeLevels[selectedEditorLevelIndex] || allNodeLevels[0] || {};
        const editorContextKey = [String(node?.id || ''), editorTab, selectedEditorLevelIndex].join('|');
        const richToolbarHtml = (label) => renderSkillRichTextToolbar(label);
        const levelTabsHtml = allNodeLevels.map((level, index) => `
            <button type="button" class="player-skill-level-editor-tab ${index === selectedEditorLevelIndex ? 'is-active' : ''}"
                data-skill-level-editor-tab="${index}" aria-selected="${index === selectedEditorLevelIndex ? 'true' : 'false'}" role="tab">
                <strong>L${index + 1}</strong>
                <span>${index === 0 ? 'Base' : escapeHtml(level.label || `Livello ${index + 1}`)}</span>
            </button>
        `).join('');
        const selectedLevelDescription = selectedEditorLevelIndex === 0
            ? normalizeSkillLevelStoredHtml(node?.desc || '') || '<p><br></p>'
            : normalizeSkillLevelStoredHtml(getEffectiveSkillLevelDescription(node, selectedEditorLevelIndex)) || '<p><br></p>';
        const selectedLevelContentHtml = selectedEditorLevelIndex === 0 ? `
            <div class="player-skill-level-row is-base" data-skill-level-row="0" role="tabpanel">
                <div class="player-skill-level-text">
                    <span>Descrizione base</span>
                    ${richToolbarHtml('Formato descrizione base')}
                    <div class="player-skill-level-rich-editor" contenteditable="true" data-node-base-field="desc"
                        role="textbox" aria-multiline="true" aria-label="Descrizione base del nodo" spellcheck="true">${selectedLevelDescription}</div>
                </div>
                <label class="player-skill-level-meta">Titolo
                    <input type="text" maxlength="120" data-node-base-field="title" value="${escapeHtml(node?.title || '')}">
                </label>
            </div>
        ` : (() => {
            const previousDescription = getNodeLevelComparisonDescription(node, selectedEditorLevelIndex);
            return `
                <div class="player-skill-level-row" data-skill-level-row="${selectedEditorLevelIndex}" role="tabpanel">
                    <div class="player-skill-level-heading">
                        <span>Potenziamento</span>
                        <strong>Livello ${selectedEditorLevelIndex + 1}</strong>
                    <button type="button" class="player-skill-action-button is-danger is-compact player-skill-level-delete"
                        data-skill-action="delete-node-level" data-node-level-index="${selectedEditorLevelIndex}">
                        <i class="fas fa-trash" aria-hidden="true"></i> Elimina livello
                    </button>
                    </div>
                    <div class="player-skill-level-text">
                        <span>Testo livello</span>
                        ${richToolbarHtml(`Formato testo livello ${selectedEditorLevelIndex + 1}`)}
                        <div class="player-skill-level-rich-editor" contenteditable="true"
                            data-node-level-index="${selectedEditorLevelIndex}" data-node-level-field="desc"
                            role="textbox" aria-multiline="true" aria-label="Descrizione livello ${selectedEditorLevelIndex + 1}"
                            spellcheck="true">${selectedLevelDescription}</div>
                    </div>
                    <label class="player-skill-level-meta">Etichetta
                        <input type="text" maxlength="80" data-node-level-index="${selectedEditorLevelIndex}" data-node-level-field="label"
                            value="${escapeHtml(selectedEditorLevel.label || `Livello ${selectedEditorLevelIndex + 1}`)}">
                    </label>
                    <label class="player-skill-level-meta">Titolo
                        <input type="text" maxlength="120" data-node-level-index="${selectedEditorLevelIndex}" data-node-level-field="title"
                            value="${escapeHtml(selectedEditorLevel.title || '')}" placeholder="Vuoto = titolo base">
                    </label>

                    <details class="player-skill-level-diff-editor">
                        <summary><span>Confronto automatico</span><small>Rispetto al livello precedente</small></summary>
                        ${renderSkillLevelDiffHtml(previousDescription, selectedLevelDescription, selectedEditorLevelIndex)}
                    </details>
                    ${renderSkillLevelChangeNotesEditor(selectedEditorLevel, selectedEditorLevelIndex)}
                </div>
            `;
        })();
        const upgradeLevelsHtml = isGroupNode ? '' : `
            <section class="player-skill-editor-section player-skill-level-editor">
                <div class="player-skill-level-editor-head">
                    ${allNodeLevels.length > 1 ? `<div class="player-skill-level-editor-tabs" role="tablist" aria-label="Livelli del nodo">
                        ${levelTabsHtml}
                    </div>` : ''}
                    <button type="button" class="player-skill-action-button is-compact" data-skill-action="add-node-level">
                        <i class="fas fa-plus" aria-hidden="true"></i> Livello
                    </button>
                </div>
                <div class="player-skill-level-list">
                    ${renderNodeAiActions(node, selectedEditorLevelIndex)}
                    ${selectedLevelContentHtml}
                </div>
                <label class="player-skill-shared-subtitle">
                    <span>Sottotitolo del nodo <small>Unico per tutti i livelli</small></span>
                    <textarea maxlength="1000" rows="3" data-node-base-field="flavor" placeholder="Sottotitolo, motto o spiegazione breve del nodo">${escapeHtml(getSkillNodeSharedFlavor(node))}</textarea>
                </label>
            </section>
        `;
        const selectedNodeLabel = node?.title || node?.id || 'Nodo';
        const editorTabs = [
            { id: 'content', label: 'Contenuto', icon: 'fa-pen-ruler' },
            { id: 'unlock', label: 'Requisiti e legami', icon: 'fa-list-check' },
            { id: 'appearance', label: 'Aspetto', icon: 'fa-palette' }
        ];

        infoPanel.hidden = true;
        card.classList.add('has-editor-workspace');
        editorPanel.innerHTML = `
            <header class="player-skill-workspace-head">
                <div class="player-skill-workspace-title">
                    <small>Modifica nodo</small>
                    <strong>${escapeHtml(selectedNodeLabel)}</strong>
                </div>
                <div class="player-skill-workflow-controls">
                    <label>Progressione
                        <select data-node-field="progressionMode">
                            <option value="single" ${getSkillTreeNodeProgressionMode(node) === 'single' ? 'selected' : ''}>Singolo</option>
                            <option value="tiered" ${getSkillTreeNodeProgressionMode(node) === 'tiered' ? 'selected' : ''}>A livelli</option>
                        </select>
                    </label>
                </div>
            </header>
            <nav class="player-skill-workspace-tabs" role="tablist" aria-label="Modifica del nodo">
                ${editorTabs.map((tab) => `
                    <button type="button" class="${editorTab === tab.id ? 'is-active' : ''}" data-skill-editor-tab="${tab.id}" role="tab" aria-selected="${editorTab === tab.id ? 'true' : 'false'}">
                        <i class="fas ${tab.icon}" aria-hidden="true"></i><span>${tab.label}</span>
                    </button>
                `).join('')}
            </nav>
            <div class="player-skill-workspace-scroll">
                <section class="player-skill-workspace-panel ${editorTab === 'content' ? 'is-active' : ''}" data-skill-editor-panel="content">
                    ${upgradeLevelsHtml}
                    <div class="player-skill-node-identity">
                        <label>Tipo
                            <select data-node-field="type">
                                <option value="skill" ${!isGroupNode ? 'selected' : ''}>Abilita</option>
                                <option value="group" ${isGroupNode ? 'selected' : ''}>Gruppo</option>
                            </select>
                        </label>
                        ${!isGroupNode ? `<div class="player-skill-node-icon-upload ${node?.icon ? 'has-icon' : ''}" data-skill-node-icon-drop tabindex="0">
                            <div class="player-skill-node-icon-preview">
                                ${node?.icon ? `<img src="${escapeHtml(resolveSkillAssetPath(node.icon))}" alt="">` : '<i class="fas fa-image" aria-hidden="true"></i>'}
                            </div>
                            <div>
                                <strong>${allNodeLevels.length > 1 ? 'Icona base del nodo' : 'Icona nodo'}</strong>
                                <button type="button" class="player-skill-action-button is-compact" data-skill-action="pick-node-icon"><i class="fas fa-upload"></i> Cambia</button>
                            </div>
                            <input type="file" accept="image/*" data-skill-node-icon-file hidden>
                        </div>` : ''}
                    </div>
                    ${buildGroupNodeEditorPanel(node)}
                </section>
                <section class="player-skill-workspace-panel ${editorTab === 'unlock' ? 'is-active' : ''}" data-skill-editor-panel="unlock">
                    ${selectedLinkHtml}
                    ${buildNodeRelationshipPanel(node)}${buildNodePointCostControl(node, selectedEditorLevelIndex)}
                </section>
                <section class="player-skill-workspace-panel ${editorTab === 'appearance' ? 'is-active' : ''}" data-skill-editor-panel="appearance">
                    <section class="player-skill-editor-section">
                        <div class="player-skill-section-heading">
                            <span><i class="fas fa-arrows-up-down-left-right" aria-hidden="true"></i></span>
                            <div><strong>Posizione e allineamento</strong><small>Puoi anche trascinare il nodo direttamente sull'albero</small></div>
                        </div>
                        <div class="player-skill-appearance-grid">
                            <label>X %
                                <input type="number" min="0" max="100" step="1" data-node-field="x" value="${escapeHtml(Math.round(Number(node?.x ?? 50)))}">
                            </label>
                            <label>Y %
                                <input type="number" min="0" max="100" step="1" data-node-field="y" value="${escapeHtml(Math.round(Number(node?.y ?? 50)))}">
                            </label>
                            <label class="player-skill-check-control">
                                <input type="checkbox" data-skill-tool="snapGrid" ${snapToGrid ? 'checked' : ''}>
                                <span><strong>Griglia</strong><small>Allinea a intervalli regolari</small></span>
                            </label>
                            <label class="player-skill-check-control">
                                <input type="checkbox" data-skill-tool="snapNodes" ${snapToNodes ? 'checked' : ''}>
                                <span><strong>Altri nodi</strong><small>Mostra guide di allineamento</small></span>
                            </label>
                            <label>Passo griglia %
                                <input type="number" min="1" max="25" step="1" data-skill-tool="gridStep" value="${escapeHtml(snapGridStep)}">
                            </label>
                        </div>
                    </section>
                    <details class="player-skill-editor-section player-skill-advanced-editor">
                        <summary>Impostazioni avanzate</summary>
                        <div class="player-skill-editor-grid">
                            <label>ID nodo
                                <input type="text" data-node-field="id" value="${escapeHtml(node?.id || '')}">
                            </label>
                            <label class="player-skill-editor-wide">Collegamenti per ID
                                <input type="text" data-node-field="connections" value="${escapeHtml(getSkillTreeConnections(node || {}).map((connection) => connection.target).join(', '))}" placeholder="id-nodo-1, id-nodo-2">
                            </label>
                        </div>
                    </details>
                </section>
            </div>
            ${buildEditorFooter(`<button type="button" class="player-skill-action-button" data-skill-action="add-node"><i class="fas fa-plus"></i> Nodo</button>
                    ${generateNodeButton}
                    <button type="button" class="player-skill-action-button" data-skill-action="add-group-node"><i class="fas fa-circle-nodes"></i> Gruppo</button>
                    <button type="button" class="player-skill-action-button is-danger player-skill-delete-node-action" data-skill-action="delete-node" aria-label="Elimina nodo"><i class="fas fa-trash" aria-hidden="true"></i></button>`)}
        `;
        updateEditorDirtyState();
        restoreEditorViewState(previousEditorViewState, editorContextKey);
    };

    editorPanel?.addEventListener('change', (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        const progressField = target.dataset.skillProgressField;
        if (progressField) {
            const track = getSkillTreeProgressTrack(workingTree);
            workingTree.progressTrack = {
                ...(workingTree.progressTrack || {}), ...track,
                [progressField]: ['enabled', 'pointsEnabled'].includes(progressField) ? target.checked
                    : ['target', 'pointsPerGoal'].includes(progressField) ? Math.max(1, normalizeSkillTreeProgressValue(target.value))
                    : target.value
            };
            renderTree();
            if (['enabled', 'pointsEnabled'].includes(progressField)) renderEditor();
            else updateEditorDirtyState();
            return;
        }
        if (target.matches('[data-skill-editor-node-picker]')) {
            const nextNode = workingTree.nodes.find(entry => String(entry.id) === String(target.value));
            if (!nextNode) return;
            selectedNodeId = String(nextNode.id);
            if (selectedConnection) editorTab = 'content';
            selectedConnection = null;
            renderTree();
            renderEditor();
            return;
        }
        if (target.matches('[data-workbench-filter]')) {
            workbenchFilter = target.value || 'all';
            applyWorkbenchVisibility();
            return;
        }
        if (target.matches('[data-workbench-select-node]')) {
            const id = String(target.dataset.workbenchSelectNode || '');
            if (target.checked) workbenchSelection.add(id);
            else workbenchSelection.delete(id);
            return;
        }
        const workbenchNodeField = target.dataset.workbenchNodeField;
        const workbenchNodeId = String(target.dataset.workbenchNodeId || '');
        if (workbenchNodeField && workbenchNodeId) {
            const workbenchNode = workingTree.nodes.find((entry) => String(entry.id) === workbenchNodeId);
            if (!workbenchNode) return;
            if (workbenchNodeField === 'progressionMode') workbenchNode.progressionMode = target.value === 'tiered' ? 'tiered' : 'single';
            renderTree();
            renderEditor();
            return;
        }
        queueMicrotask(updateEditorDirtyState);
        if (target.matches('[data-external-preset-level]')) {
            const node = readEditorNode();
            if (!node) return;
            externalPresetLevelByNodeId.set(
                String(node.id || ''),
                Math.max(1, Math.min(getSkillNodeLevels(node).length, Math.round(Number(target.value) || 1)))
            );
            if (skillTreeSimpleEditorEnabled) editorLevelByNodeId.set(String(node.id), externalPresetLevelByNodeId.get(String(node.id)) - 1);
            renderEditor();
            return;
        }
        if (target.matches('[data-node-requirement-picker]')) {
            const node = readEditorNode();
            const requirementId = String(target.value || '');
            if (!node || !requirementId) return;
            const currentRequirements = getNodePrerequisites(node, workingTree).map(String);
            setExplicitNodePrerequisites(node, [...currentRequirements, requirementId]);
            unlockedIds = pruneUnlockedSkillNodes(workingTree, unlockedIds);
            renderTree();
            renderEditor();
            return;
        }
        if (target.dataset.nodeExternalField === 'level') {
            target.dispatchEvent(new Event('input', { bubbles: true }));
            renderEditor();
            return;
        }
        if (target.dataset.nodeExternalField === 'target') {
            renderEditor();
            return;
        }
        const groupChildId = target.dataset.nodeGroupChildId;
        if (groupChildId) {
            const node = readEditorNode();
            if (!isSkillTreeGroupNode(node)) return;
            const children = new Set(getSkillTreeGroupChildren(node));
            if (target.checked) children.add(String(groupChildId));
            else children.delete(String(groupChildId));
            setSkillTreeGroupChildren(node, Array.from(children));
            unlockedIds = pruneUnlockedSkillNodes(workingTree, unlockedIds);
            renderTree();
            renderEditor();
            return;
        }
        const linkField = target.dataset.skillLinkField;
        if (linkField && selectedConnection) {
            const source = workingTree.nodes.find((entry) => String(entry.id) === String(selectedConnection.source));
            const targetNode = workingTree.nodes.find((entry) => String(entry.id) === String(selectedConnection.target));
            if (linkField === 'mode' && source) {
                const connections = getSkillTreeConnections(source).map((connection) => (
                    connection.target === String(selectedConnection.target)
                        ? { ...connection, mode: target.value === 'exclusive' ? 'exclusive' : 'normal' }
                        : connection
                ));
                setSkillTreeConnections(source, connections);
            }
            if (linkField === 'targetRequiresMode' && targetNode) {
                targetNode.requiresMode = target.value === 'any' ? 'any' : 'all';
            }
            unlockedIds = pruneUnlockedSkillNodes(workingTree, unlockedIds);
            renderTree();
            renderEditor();
            return;
        }
        const nodeField = target.dataset.nodeField;
        if (nodeField === 'requiresMode') {
            const node = readEditorNode();
            if (!node) return;
            node.requiresMode = target.value === 'any' ? 'any' : 'all';
            unlockedIds = pruneUnlockedSkillNodes(workingTree, unlockedIds);
            renderTree();
            renderEditor();
        }
        const requirementId = target.dataset.nodeRequirementId;
        if (requirementId) {
            const node = readEditorNode();
            if (!node) return;
            if (target.checked) {
                addExplicitNodePrerequisite(node, requirementId);
            } else {
                removeExplicitNodePrerequisite(node, requirementId);
            }
            unlockedIds = pruneUnlockedSkillNodes(workingTree, unlockedIds);
            renderTree();
            renderEditor();
        }
    });

    function storeGradeEditorText(editor, model) {
        const copy = editor.cloneNode(true);
        copy.querySelectorAll('[data-grade-chip]').forEach(chip => chip.replaceWith('⟦' + chip.dataset.gradeChip + '⟧'));
        model.html = normalizeSkillLevelStoredHtml(copy.innerHTML);
    }

    function focusGradeValues(column) {
        const first = editorPanel.querySelector(`[data-grade-column="${column}"][data-grade-index="0"]`);
        if (!first) return;
        const disclosure = first.closest('details');
        if (disclosure) disclosure.open = true;
        first.focus();
        if (first instanceof HTMLInputElement) first.select();
    }

    function rememberGradePlacement(editor) {
        const range = rememberSkillRichTextSelection(editor);
        if (!editor.hasAttribute('data-grade-text') || !range) return;
        const hint = editorPanel.querySelector('[data-grade-placement]');
        const selected = range.toString();
        hint.textContent = range.collapsed ? 'La variabile verrà inserita al cursore.'
            : 'Testo da sostituire: «' + (selected.length > 72 ? selected.slice(0, 72) + '…' : selected) + '»';
        editorPanel.querySelector('[data-grade-error]').textContent = '';
    }

    editorPanel?.addEventListener('input', (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        if (editingGradeModel && (target.matches('[data-grade-text]') || target.hasAttribute('data-grade-column'))) {
            const {node, model} = editingGradeModel;
            let removedField = false;
            if (target.hasAttribute('data-grade-column')) {
                const field = model.fields[Number(target.dataset.gradeColumn)];
                field.values[Number(target.dataset.gradeIndex)] = field.rich ? skillGradeFragment(target.innerHTML) : target.value;
            } else {
                storeGradeEditorText(target, model);
                const used = model.fields.map((field, i) => model.html.includes('⟦' + i + '⟧'));
                if (used.includes(false)) {
                    const indices = new Map();
                    model.fields.forEach((_, i) => { if (used[i]) indices.set(i, indices.size); });
                    model.fields = model.fields.filter((_, i) => used[i]);
                    model.html = model.html.replace(/⟦(\d+)⟧/g, (_, i) => '⟦' + indices.get(Number(i)) + '⟧');
                    removedField = true;
                }
            }
            applySkillGradeModel(node, model);
            updateSimpleEditorPreview(node);
            updateEditorDirtyState();
            if (removedField) renderEditor();
            return;
        }
        if (target.matches('[data-skill-node-point-cost]')) {
            const node = readEditorNode();
            if (!node) return;
            const index = Math.max(0, Number(target.dataset.skillNodePointLevel) || 0);
            const cost = normalizeSkillTreeProgressValue(target.value);
            const levels = ensureEditableNodeLevels(node);
            if (index === 0) {node.pointCost = cost; if (levels[0]) delete levels[0].pointCost;}
            else if (levels[index]) levels[index].pointCost = cost;
            updateEditorDirtyState();
            renderTree();
            return;
        }
        const progressField = target.dataset.skillProgressField;
        if (progressField && ['label', 'target', 'pointsPerGoal'].includes(progressField)) {
            workingTree.progressTrack = {
                ...(workingTree.progressTrack || {}), ...getSkillTreeProgressTrack(workingTree),
                [progressField]: ['target', 'pointsPerGoal'].includes(progressField) ? Math.max(1, normalizeSkillTreeProgressValue(target.value)) : target.value
            };
            renderTree();
            updateEditorDirtyState();
            return;
        }
        if (target.matches('[data-workbench-query]')) {
            workbenchQuery = target.value;
            applyWorkbenchVisibility();
            return;
        }
        const externalGroupField = target.dataset.nodeExternalGroupField;
        const externalGroupKey = String(target.dataset.externalGroupKey || '');
        if (externalGroupField === 'label' && externalGroupKey) {
            const node = readEditorNode();
            if (!node) return;
            node.externalRequirements = getSkillTreeExternalRequirements(node).map((requirement) => (
                getSkillTreeRequirementGroupKey(requirement) === externalGroupKey
                    ? { ...requirement, label: target.value }
                    : requirement
            ));
            delete node.externalRequirement;
            queueMicrotask(updateEditorDirtyState);
            renderTree();
            return;
        }
        queueMicrotask(updateEditorDirtyState);
        const isFormControl = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
        const treePresetField = target.dataset.treePresetField;
        const treePresetId = String(target.dataset.treePresetId || '');
        if (treePresetField && treePresetId && isFormControl) {
            workingTree.externalRequirementPresets = getSkillTreeExternalRequirementPresets(workingTree)
                .map((preset) => {
                    if (preset.id !== treePresetId) return preset;
                    if (treePresetField === 'target') {
                        return {
                            ...preset,
                            target: Math.max(1, Math.min(999999, Math.round(Number(target.value) || 1)))
                        };
                    }
                    return { ...preset, label: String(target.value || '').trimStart() };
                });
            return;
        }
        const externalField = target.dataset.nodeExternalField;
        const externalId = String(target.dataset.nodeExternalId || '');
        if (externalField && externalId) {
            const node = readEditorNode();
            if (!node) return;
            const requirements = getSkillTreeExternalRequirements(node);
            const index = requirements.findIndex((requirement) => requirement.id === externalId);
            if (index < 0) return;
            const nextRequirements = requirements.map((requirement, requirementIndex) => {
                if (requirementIndex !== index) return requirement;
                if (externalField === 'label') return { ...requirement, label: target.value };
                if (externalField === 'kind') return {...requirement, target: target.value === 'goal' ? 1 : Math.max(2, requirement.target)};
                if (externalField === 'target') {
                    return {
                        ...requirement,
                        target: Math.max(1, Math.min(999999, Math.round(Number(target.value) || 1)))
                    };
                }
                if (externalField === 'level') {
                    return {
                        ...requirement,
                        level: Math.max(1, Math.min(
                            getSkillNodeLevels(node).length,
                            Math.round(Number(target.value) || 1)
                        ))
                    };
                }
                return requirement;
            });
            node.externalRequirements = nextRequirements;
            delete node.externalRequirement;
            renderTree();
            if (externalField === 'kind') renderEditor();
            return;
        }
        const changeLevelIndex = target.dataset.nodeLevelIndex;
        const changeIndexValue = target.dataset.nodeLevelChangeIndex;
        const changeField = target.dataset.nodeLevelChangeField;
        if (changeLevelIndex !== undefined && changeIndexValue !== undefined && changeField && isFormControl) {
            const node = readEditorNode();
            const levels = ensureEditableNodeLevels(node);
            const levelIndex = Math.max(1, Math.round(Number(changeLevelIndex) || 1));
            const changeIndex = Math.max(0, Math.round(Number(changeIndexValue) || 0));
            if (!levels[levelIndex]) {
                levels[levelIndex] = {
                    label: 'Livello ' + (levelIndex + 1),
                    title: '',
                    flavor: '',
                    desc: '',
                    icon: ''
                };
            }
            if (!Array.isArray(levels[levelIndex].changeNotes)) levels[levelIndex].changeNotes = [];
            while (levels[levelIndex].changeNotes.length <= changeIndex) {
                levels[levelIndex].changeNotes.push({
                    id: 'change-' + Date.now().toString(36) + '-' + levels[levelIndex].changeNotes.length,
                    type: 'changed',
                    label: '',
                    before: '',
                    after: ''
                });
            }
            const change = levels[levelIndex].changeNotes[changeIndex];
            change[changeField] = changeField === 'type' && !['added', 'removed'].includes(target.value)
                ? 'changed'
                : target.value;
            return;
        }

        const baseField = target.dataset.nodeBaseField;
        if (baseField) {
            const node = readEditorNode();
            if (!node) return;
            if (baseField === 'desc') {
                node.desc = readSkillLevelEditorHtml(target);
                if ('baseDesc' in node) node.baseDesc = node.desc;
                scheduleSkillLevelDiffPreview(target.closest('.player-skill-level-row'), node, 0);
            } else if (isFormControl && baseField === 'title') {
                node.title = String(target.value || '').replace(/[\r\n]+/g, ' ').trimStart();
            } else if (isFormControl && baseField === 'flavor') {
                node.flavor = String(target.value || '')
                    .replace(/\r\n/g, '\n')
                    .replace(/\n{3,}/g, '\n\n')
                    .trimStart();
            }
            if (!isSkillTreeGroupNode(node)) syncSkillNodeBaseLevel(node);
            if (baseField === 'title' || baseField === 'flavor') renderTree();
            if (skillTreeSimpleEditorEnabled) updateSimpleEditorPreview(node);
            return;
        }

        const levelIndex = target.dataset.nodeLevelIndex;
        const levelField = target.dataset.nodeLevelField;
        if (levelIndex !== undefined && levelField) {
            const node = readEditorNode();
            const levels = ensureEditableNodeLevels(node);
            const index = Math.max(1, Math.round(Number(levelIndex) || 1));
            if (!levels[index]) levels[index] = { label: `Livello ${index + 1}`, title: '', flavor: '', desc: '', icon: '' };
            if (levelField === 'desc' || levelField === 'description') {
                levels[index][levelField] = readSkillLevelEditorHtml(target);
                scheduleSkillLevelDiffPreview(target.closest('.player-skill-level-row'), node, index);
            } else if (isFormControl) {
                levels[index][levelField] = target.value;
            }
            if (skillTreeSimpleEditorEnabled) updateSimpleEditorPreview(node);
            return;
        }
        const groupField = target.dataset.nodeGroupField;
        if (groupField) {
            const node = readEditorNode();
            if (!isSkillTreeGroupNode(node)) return;
            if (groupField === 'minChoices') {
                node.minChoices = Math.max(0, Math.round(Number(target.value) || 0));
            } else if (groupField === 'maxChoices') {
                const value = String(target.value || '').trim();
                node.maxChoices = value.toLowerCase() === 'all' ? 'all' : Math.max(0, Math.round(Number(value) || 0));
            }
            renderTree();
            return;
        }
        if (!isFormControl) return;
        const tool = target.dataset.skillTool;
        if (tool === 'snapGrid') {
            snapToGrid = target.checked;
            return;
        }
        if (tool === 'snapNodes') {
            snapToNodes = target.checked;
            hideSnapGuides();
            return;
        }
        if (tool === 'gridStep') {
            snapGridStep = Math.max(1, Math.min(25, Number(target.value) || 5));
            return;
        }
        const treeField = target.dataset.skillField;
        const nodeField = target.dataset.nodeField;
        if (treeField) {
            if (treeField === 'bgOpacity') {
                workingTree[treeField] = Number(target.value);
            } else if (treeField === 'archived') {
                workingTree.archived = target.checked;
                card.dataset.skillTreeArchived = workingTree.archived ? 'true' : 'false';
                card.classList.toggle('is-archived-skill-tree', workingTree.archived === true);
            } else {
                workingTree[treeField] = target.value;
            }
            if (treeField === 'name') {
                const nextTreeLabel = target.value || treeKey;
                card.dataset.skillTreeLabel = nextTreeLabel;
                if (treeTitleLabel) treeTitleLabel.textContent = nextTreeLabel;
            }
            if (treeField === 'name' || treeField === 'archived') {
                card.dispatchEvent(new CustomEvent('skill-tree-metadata-change', { bubbles: true }));
            }
            if (treeField === 'bgOpacity') {
                const output = editorPanel?.querySelector('[data-skill-bg-opacity]');
                if (output) output.textContent = `${Math.round((Number(target.value) || 0) * 100)}%`;
            }
            renderTree();
            return;
        }
        if (nodeField) {
            const node = readEditorNode();
            if (!node) return;
            if (nodeField === 'id') {
                const oldId = String(node.id);
                const nextId = String(target.value || oldId).trim();
                const duplicateId = workingTree.nodes.some((entry) => entry !== node && String(entry.id) === nextId);
                if (!nextId || duplicateId) {
                    target.setCustomValidity(duplicateId ? 'Esiste gia un nodo con questo ID.' : 'L ID del nodo e obbligatorio.');
                    target.classList.add('is-invalid');
                    return;
                }
                target.setCustomValidity('');
                target.classList.remove('is-invalid');
                node.id = nextId;
                selectedNodeId = nextId;
                if (editorLevelByNodeId.has(oldId)) {
                    editorLevelByNodeId.set(nextId, editorLevelByNodeId.get(oldId));
                    editorLevelByNodeId.delete(oldId);
                }
                if (Object.prototype.hasOwnProperty.call(nodeLevels, oldId)) {
                    nodeLevels[nextId] = nodeLevels[oldId];
                    delete nodeLevels[oldId];
                }
                if (Object.prototype.hasOwnProperty.call(nodeExternalProgress, oldId)) {
                    nodeExternalProgress[nextId] = nodeExternalProgress[oldId];
                    delete nodeExternalProgress[oldId];
                }
                workingTree.nodes.forEach((entry) => {
                    if (Array.isArray(entry.connections)) {
                        setSkillTreeConnections(entry, getSkillTreeConnections(entry).map((connection) => ({
                            ...connection,
                            target: connection.target === oldId ? nextId : connection.target
                        })));
                    }
                    if (Array.isArray(entry.requires)) entry.requires = entry.requires.map((id) => String(id) === oldId ? nextId : id);
                    if (Array.isArray(entry.requirements)) entry.requirements = entry.requirements.map((id) => String(id) === oldId ? nextId : id);
                    if (isSkillTreeGroupNode(entry)) setSkillTreeGroupChildren(entry, getSkillTreeGroupChildren(entry).map((id) => String(id) === oldId ? nextId : id));
                });
            } else if (nodeField === 'type') {
                if (target.value === 'group') {
                    node.type = 'group';
                    if (!Array.isArray(node.children)) node.children = [];
                    node.minChoices = Math.max(0, Math.round(Number(node.minChoices ?? 1) || 1));
                    node.maxChoices = node.maxChoices ?? 1;
                } else {
                    if (node.type === 'group') node.type = 'skill';
                }
                unlockedIds = pruneUnlockedSkillNodes(workingTree, unlockedIds);
                renderEditor();
            } else if (nodeField === 'connections' || nodeField === 'requires') {
                const values = target.value.split(',').map((entry) => entry.trim()).filter(Boolean);
                if (nodeField === 'connections') {
                    setSkillTreeConnections(node, values.map((entry) => ({ target: entry, mode: 'normal' })));
                    values.forEach((targetId) => {
                        const targetNode = workingTree.nodes.find((entry) => String(entry.id) === String(targetId));
                        if (hasExplicitNodePrerequisites(targetNode)) addExplicitNodePrerequisite(targetNode, node.id);
                    });
                } else {
                    node[nodeField] = values;
                }
            } else if (nodeField === 'x' || nodeField === 'y') {
                node[nodeField] = Math.round(Math.max(0, Math.min(100, Number(target.value) || 0)));
            } else {
                node[nodeField] = target.value;
            }
            renderTree();
        }
    });


    infoPanel.addEventListener('toggle', event => {
        const details = event.target;
        if (details.isConnected && details.matches?.('[data-compare-grades]')) {
            const id = details.dataset.compareGrades;
            gradeComparisonOpen.set(id, details.open);
            return;
        }
        if (!details.isConnected || !details.matches?.('[data-skill-requirements-disclosure]')) return;
        const id = details.dataset.skillRequirementsDisclosure;
        if (details.open) expandedRequirements.add(id);
        else expandedRequirements.delete(id);
    }, true);

    infoPanel.addEventListener('change', async (event) => {
        const stage = event.target.closest?.('[data-skill-requirement-stage]');
        if (stage) {
            const node = currentNodes.find(entry => String(entry.id) === stage.dataset.skillNodeId);
            if (node) { requirementStageByNodeId.set(String(node.id), Number(stage.value)); updateInfo(node); }
            return;
        }
        const input = event.target.closest?.('[data-skill-external-progress]');
        if (!input) return;
        try {
            await updateNodeExternalProgress(
                input.dataset.skillNodeId,
                input.dataset.skillExternalId,
                input.type === 'checkbox' ? Number(input.checked) : input.value
            );
        } catch (error) {
            console.error('Salvataggio requisito esterno fallito:', error);
            alert(skillTreeProgressErrorMessage(error));
        }
    });

    infoPanel.addEventListener('click', async (event) => {
        const prerequisite = event.target.closest('[data-skill-requirement-focus]');
        if (prerequisite) {
            const node = currentNodes.find(entry => String(entry.id) === prerequisite.dataset.skillRequirementFocus);
            if (node) {
                selectedNodeId = lockedInfoNodeId = String(node.id);
                updateInfo(node);
                renderTree();
                Array.from(treeContainer.querySelectorAll('[data-node-id]')).find(element => element.dataset.nodeId === String(node.id))?.focus({preventScroll: true});
                if (editMode) renderEditor();
            }
            return;
        }
        const levelPreviewButton = event.target.closest('[data-skill-level-preview]');
        if (levelPreviewButton) {
            event.preventDefault();
            const id = String(levelPreviewButton.dataset.skillNodeId || '');
            const previewNode = currentNodes.find((entry) => String(entry.id) === id);
            const level = Math.max(1, Math.round(Number(levelPreviewButton.dataset.skillLevelPreview) || 1));
            if (!previewNode) return;
            previewLevelByNodeId.set(id, level);
            updateInfo(previewNode);
            return;
        }

        const externalAction = event.target.closest('[data-skill-external-action]');
        if (externalAction) {
            event.preventDefault();
            const id = externalAction.dataset.skillNodeId;
            const externalId = String(externalAction.dataset.skillExternalId || '');
            const node = currentNodes.find((entry) => String(entry.id) === String(id));
            const requirement = getSkillTreeExternalRequirements(node)
                .find((entry) => entry.id === externalId);
            if (!node || !requirement) return;
            const currentValue = getSkillTreeExternalProgress(nodeExternalProgress, id, requirement);
            const delta = externalAction.dataset.skillExternalAction === 'increment' ? 1 : -1;
            try {
                await updateNodeExternalProgress(id, requirement.id, currentValue + delta);
            } catch (error) {
                console.error('Salvataggio requisito esterno fallito:', error);
                alert(skillTreeProgressErrorMessage(error));
            }
            return;
        }
        const iconPreview = event.target.closest('[data-skill-node-icon-preview]');
        if (iconPreview) {
            event.preventDefault();
            event.stopPropagation();
            openSkillTreeImagePreview(iconPreview.dataset.imageSrc, iconPreview.querySelector('img')?.alt || '');
            return;
        }

        const actionButton = event.target.closest('[data-skill-node-action]');
        if (actionButton) {
            event.preventDefault();
            try {
                await applyNodeProgressAction(actionButton.dataset.skillNodeAction, actionButton.dataset.skillNodeId);
            } catch (error) {
                console.error('Salvataggio albero abilita fallito:', error);
                alert(skillTreeProgressErrorMessage(error));
            }
            return;
        }

    });

    infoPanel.addEventListener('keydown', (event) => {
        const iconPreview = event.target.closest?.('[data-skill-node-icon-preview]');
        if (!iconPreview || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        event.stopPropagation();
        openSkillTreeImagePreview(iconPreview.dataset.imageSrc, iconPreview.querySelector('img')?.alt || '');
    });


    editorPanel?.addEventListener('mousedown', (event) => {
        if (event.target.closest('[data-skill-level-rich-command]')) {
            event.preventDefault();
        }
    });

    editorPanel?.addEventListener('click', async (event) => {
        const chip = event.target.closest('[data-grade-chip]');
        if (chip) {
            focusGradeValues(Number(chip.dataset.gradeChip));
            return;
        }
        const workspaceTab = event.target.closest('[data-skill-editor-tab]');
        if (workspaceTab) {
            editorTab = String(workspaceTab.dataset.skillEditorTab || 'content');
            renderEditor();
            return;
        }

        const levelTab = event.target.closest('[data-skill-level-editor-tab]');
        if (levelTab) {
            const node = readEditorNode();
            if (!node) return;
            editorLevelByNodeId.set(
                String(node.id || ''),
                Math.max(0, Math.round(Number(levelTab.dataset.skillLevelEditorTab) || 0))
            );
            if (skillTreeSimpleEditorEnabled) externalPresetLevelByNodeId.set(String(node.id), editorLevelByNodeId.get(String(node.id)) + 1);
            renderEditor();
            return;
        }

        const richButton = event.target.closest('[data-skill-level-rich-command]');
        if (richButton) {
            event.preventDefault();
            const row = richButton.closest('[data-skill-level-row]');
            const descEditor = row?.querySelector('[data-node-base-field="desc"], [data-node-level-field="desc"], [data-grade-text]');
            if (!(descEditor instanceof HTMLElement)) return;
            applySkillRichTextCommand(descEditor, richButton.dataset.skillLevelRichCommand);
            queueMicrotask(updateEditorDirtyState);
            return;
        }
        const button = event.target.closest('[data-skill-action]');
        if (!button) return;
        const action = button.dataset.skillAction;
        if (action === 'download-grade-backup' && isValdorGuardian()) {
            const key = window.localStorage.getItem(gradeBackupPrefix + 'latest');
            const bytes = key?.startsWith(gradeBackupPrefix) && window.localStorage.getItem(key);
            if (!bytes) return;
            const url = URL.createObjectURL(new Blob([bytes], {type:'application/json'}));
            const link = document.createElement('a');
            link.href = url;
            link.download = 'valdor-scudo-guardiano-originale.json';
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 30000);
            return;
        }
        if (action === 'migrate-valdor-grades' && isValdorGuardian() && editMode && !card.inert) {
            if (hasUnsavedTreeChanges()) { alert('Salva o ripristina prima le modifiche aperte.'); return; }
            card.inert = true;
            try {
                const {migrateOnline, campaign} = await import('./valdor-grades.mjs?v=20261118-guardian1');
                const token = readSharedAuthToken();
                if (!token) throw Error('Accedi come DM per aggiornare lo Scudo Guardiano.');
                await migrateOnline({
                    read: collection => window.CriptaApp.api.get('api/data/' + collection, {token, campaignId:campaign, cache:false, query:{_:Date.now()}}),
                    save: body => window.CriptaApp.api.post('api/data/skill-trees', body, {token, campaignId:campaign}),
                    backup: data => {
                        const key = gradeBackupPrefix + data.revision + '/' + crypto.randomUUID();
                        const bytes = JSON.stringify(data);
                        window.localStorage.setItem(key, bytes);
                        if (window.localStorage.getItem(key) !== bytes) throw Error('Copia di sicurezza non verificata.');
                        window.localStorage.setItem(gradeBackupPrefix + 'latest', key);
                    }
                });
                if ([...document.querySelectorAll('[data-skill-editor].has-unsaved-changes')].some(panel => panel !== editorPanel)) {
                    alert('Conversione salvata. Ricarica la pagina dopo aver salvato le modifiche agli altri alberi.');
                } else window.location.reload();
            } catch (error) {
                renderEditor();
                alert(error.message || 'Conversione non verificata.');
            } finally { card.inert = false; }
            return;
        }
        if (action === 'toggle-grade-editor' || action === 'grade-requirements') {
            const id = String(readEditorNode().id);
            if (action === 'grade-requirements') {
                const index = Number(button.dataset.gradeIndex);
                editorLevelByNodeId.set(id, index);
                externalPresetLevelByNodeId.set(id, index + 1);
                editorTab = 'unlock';
            } else if (individualGradeEditors.has(id)) individualGradeEditors.delete(id);
            else individualGradeEditors.add(id);
            renderEditor();
            return;
        }
        if (action === 'start-grade-field') {
            editorPanel.querySelector('[data-grade-new-label]')?.focus();
            return;
        }
        if (action === 'add-grade-field' && editingGradeModel) {
            const editor = editorPanel.querySelector('[data-grade-text]');
            const status = editorPanel.querySelector('[data-grade-error]');
            const {node, model} = editingGradeModel;
            const nameInput = editorPanel.querySelector('[data-grade-new-label]');
            const label = nameInput.value.trim();
            if (!label || model.fields.some(f => [f.label, f.displayLabel].some(name => name?.toLowerCase() === label.toLowerCase()))) {
                status.textContent = 'Scegli un nome univoco per il campo.';
                nameInput.focus();
                return;
            }
            let range = skillRichTextSelectionByEditor.get(editor);
            if (!isSkillRichTextRangeInsideEditor(editor, range)) {
                const paragraph = document.createElement('p');
                editor.append(paragraph);
                range = document.createRange();
                range.selectNodeContents(paragraph);
                range.collapse(false);
            }
            const start = range.startContainer;
            const element = start.nodeType === Node.TEXT_NODE ? start.parentElement : start;
            if (element.closest('[data-grade-chip]') || (!range.collapsed &&
                (start !== range.endContainer || start.nodeType !== Node.TEXT_NODE || !range.toString().trim()))) {
                status.textContent = 'Seleziona un valore continuo con la stessa formattazione, oppure posiziona il cursore nel testo.';
                return;
            }
            // Browsers include the space after a word in keyboard and double-click selections.
            // Leave surrounding whitespace in the sentence when grade values are edited.
            const selectionText = range.toString();
            if (selectionText) {
                const leading = selectionText.length - selectionText.trimStart().length;
                const trailing = selectionText.length - selectionText.trimEnd().length;
                range.setStart(start, range.startOffset + leading);
                range.setEnd(start, range.endOffset - trailing);
            }
            const value = range.toString();
            const chip = document.createElement('span');
            chip.dataset.gradeChip = String(model.fields.length);
            chip.textContent = label;
            range.deleteContents();
            range.insertNode(chip);
            model.fields.push({label, values: node.levels.map(() => value)});
            storeGradeEditorText(editor, model);
            applySkillGradeModel(node, model);
            renderEditor();
            focusGradeValues(model.fields.length - 1);
            return;
        }
        if (action === 'delete-tree') {
            await confirmTreeDeletion(button);
            return;
        }
        if (action === 'open-workbench-node') {
            editingTreeSettings = false;
            selectedNodeId = String(button.dataset.nodeId || selectedNodeId);
            selectedConnection = null;
            editorTab = 'content';
            renderEditor();
            renderTree();
            return;
        }
        if (action === 'next-incomplete') {
            const report = validateSkillTreeDefinition(workingTree)
                .filter((entry) => entry.issues.some((issue) => issue.severity !== 'info'));
            if (!report.length) return;
            const currentIndex = report.findIndex((entry) => entry.nodeId === String(selectedNodeId));
            const next = report[(currentIndex + 1 + report.length) % report.length];
            editingTreeSettings = false;
            selectedNodeId = next.nodeId;
            selectedConnection = null;
            editorTab = 'content';
            renderEditor();
            renderTree();
            return;
        }
        if (action === 'toggle-workbench-selection') {
            const visibleRows = Array.from(editorPanel.querySelectorAll('[data-workbench-node]')).filter((row) => !row.hidden);
            const selectAll = visibleRows.some((row) => !workbenchSelection.has(String(row.dataset.workbenchNode || '')));
            visibleRows.forEach((row) => {
                const id = String(row.dataset.workbenchNode || '');
                if (selectAll) workbenchSelection.add(id);
                else workbenchSelection.delete(id);
            });
            renderEditor();
            return;
        }
        if (action === 'apply-batch-profile') {
            const profileId = editorPanel.querySelector('[data-workbench-batch-profile]')?.value;
            const profile = getSkillTreeRequirementProfiles(workingTree).find((entry) => entry.id === profileId);
            if (!profile || !workbenchSelection.size) return;
            workingTree.nodes.forEach((entry) => {
                if (workbenchSelection.has(String(entry.id))) applyRequirementProfileToNode(entry, profile);
            });
            renderTree();
            renderEditor();
            return;
        }
        if (action === 'copy-active-structure') {
            const source = readEditorNode();
            const targets = workingTree.nodes.filter((entry) => workbenchSelection.has(String(entry.id)) && entry !== source && !isSkillTreeGroupNode(entry));
            if (!source || !targets.length || isSkillTreeGroupNode(source)) return;
            const decision = await openSkillTreeChoiceDialog({
                title: 'Copiare la struttura del nodo?',
                message: 'Aggiungeremo soltanto livelli e requisiti mancanti. Testi e configurazioni gi? presenti non verranno sovrascritti.',
                details: [source.title || source.id, targets.length + ' nodi selezionati'],
                actions: [{ value: 'copy', label: 'Copia struttura', icon: 'fa-copy' }]
            });
            if (decision !== 'copy') return;
            const sourceLevels = getSkillNodeLevels(source);
            const sourceTemplate = {
                id: 'copy-' + String(source.id),
                label: source.title || 'Struttura copiata',
                requirements: getSkillTreeExternalRequirements(source)
            };
            targets.forEach((target) => {
                const levels = ensureEditableNodeLevels(target);
                while (levels.length < sourceLevels.length) {
                    const sourceLevel = sourceLevels[levels.length] || {};
                    levels.push({
                        label: sourceLevel.label || ('Livello ' + (levels.length + 1)),
                        title: '',
                        flavor: '',
                        desc: '',
                        icon: ''
                    });
                }
                if (sourceLevels.length > 1) target.progressionMode = 'tiered';
                applyRequirementProfileToNode(target, sourceTemplate);
            });
            renderTree();
            renderEditor();
            return;
        }
        if (action === 'add-external-matrix-cell') {
            const node = readEditorNode();
            if (!node) return;
            const requirements = getSkillTreeExternalRequirements(node);
            const level = Math.max(1, Math.min(getSkillNodeLevels(node).length, Number(button.dataset.externalLevel) || 1));
            const label = String(button.dataset.externalGroupLabel || 'Requisito esterno');
            node.externalRequirements = [...requirements, {
                id: makeExternalRequirementId(requirements, getSkillTreeRequirementGroupKey({ label }) + '-l' + level),
                label,
                target: 1,
                level
            }];
            delete node.externalRequirement;
            renderTree();
            renderEditor();
            return;
        }
        if (action === 'apply-requirement-profile') {
            const node = readEditorNode();
            const profile = getSkillTreeRequirementProfiles(workingTree)
                .find((entry) => entry.id === String(button.dataset.profileId || ''));
            if (!node || !profile) return;
            applyRequirementProfileToNode(node, profile);
            renderTree();
            renderEditor();
            return;
        }
        if (action === 'create-requirement-profile') {
            const node = readEditorNode();
            const requirements = getSkillTreeExternalRequirements(node);
            if (!node || !requirements.length) return;
            const requestedName = window.prompt('Nome del profilo requisiti', node.title || 'Nuovo profilo');
            if (requestedName === null) return;
            const profiles = getSkillTreeRequirementProfiles(workingTree);
            let id = 'profile-' + slugify(requestedName || node.title || 'requisiti');
            id = makeExternalRequirementId(profiles, id);
            workingTree.requirementProfiles = [...profiles, {
                id,
                label: requestedName.trim() || node.title || 'Nuovo profilo',
                requirements: requirements.map((requirement) => ({ ...requirement }))
            }];
            renderEditor();
            return;
        }
        if (action === 'delete-requirement-profile') {
            const profileId = String(button.dataset.profileId || '');
            workingTree.requirementProfiles = getSkillTreeRequirementProfiles(workingTree).filter((profile) => profile.id !== profileId);
            renderEditor();
            return;
        }
        if (action === 'remove-node-requirement') {
            const node = readEditorNode();
            const requirementId = String(button.dataset.requirementId || '');
            if (!node || !requirementId) return;
            const currentRequirements = hasExplicitNodePrerequisites(node)
                ? getExplicitNodePrerequisites(node)
                : getNodePrerequisites(node, workingTree).map(String);
            setExplicitNodePrerequisites(node, currentRequirements.filter((id) => id !== requirementId));
            unlockedIds = pruneUnlockedSkillNodes(workingTree, unlockedIds);
            renderTree();
            renderEditor();
            return;
        }
        if (action === 'add-tree-preset') {
            const presets = getSkillTreeExternalRequirementPresets(workingTree);
            let id = `preset-${Date.now().toString(36)}`;
            while (presets.some((preset) => preset.id === id)) id += '-1';
            workingTree.externalRequirementPresets = [
                ...presets,
                { id, label: `Requisito predefinito ${presets.length + 1}`, target: 1 }
            ];
            renderEditor();
            return;
        }
        if (action === 'delete-tree-preset') {
            const presetId = String(button.dataset.presetId || '');
            if (!presetId) return;
            workingTree.externalRequirementPresets = getSkillTreeExternalRequirementPresets(workingTree)
                .filter((preset) => preset.id !== presetId);
            renderEditor();
            return;
        }
        if (action === 'add-external-preset') {
            const node = readEditorNode();
            const presetId = String(button.dataset.presetId || '');
            const preset = getSkillTreeExternalRequirementPresets(workingTree)
                .find((entry) => entry.id === presetId);
            if (!node || !preset) return;
            const requirements = getSkillTreeExternalRequirements(node);
            const maxLevel = Math.max(1, getSkillNodeLevels(node).length);
            const level = Math.max(1, Math.min(
                maxLevel,
                Number(externalPresetLevelByNodeId.get(String(node.id || ''))) || 1
            ));
            if (requirements.some((requirement) => requirement.presetId === preset.id && requirement.level === level)) return;
            let id = `${preset.id}-l${level}`;
            let suffix = 1;
            while (requirements.some((requirement) => requirement.id === id)) {
                suffix += 1;
                id = `${preset.id}-l${level}-${suffix}`;
            }
            node.externalRequirements = [
                ...requirements,
                { id, presetId: preset.id, label: preset.label, target: preset.target, level }
            ];
            delete node.externalRequirement;
            renderTree();
            renderEditor();
            return;
        }
        if (action === 'delete-link') {
            deleteSelectedConnection();
            return;
        }
        if (action === 'select-link') {
            const source = String(button.dataset.linkSource || '');
            const target = String(button.dataset.linkTarget || '');
            if (source && target) {
                selectedConnection = { source, target };
                editorTab = 'unlock';
                selectedNodeId = target;
                const targetNode = workingTree.nodes.find((entry) => String(entry.id) === target);
                if (targetNode) updateInfo(targetNode);
                renderTree();
                renderEditor();
            }
            return;
        }
        if (action === 'toggle-link-requirement') {
            const source = String(button.dataset.linkSource || selectedConnection?.source || '');
            const target = String(button.dataset.linkTarget || selectedConnection?.target || '');
            const targetNode = workingTree.nodes.find((entry) => String(entry.id) === target);
            if (!source || !targetNode) return;
            const currentRequirements = getNodePrerequisites(targetNode, workingTree).map(String);
            if (currentRequirements.includes(source)) {
                const explicit = hasExplicitNodePrerequisites(targetNode)
                    ? getExplicitNodePrerequisites(targetNode)
                    : currentRequirements;
                setExplicitNodePrerequisites(targetNode, explicit.filter((entry) => String(entry) !== source));
            } else {
                addExplicitNodePrerequisite(targetNode, source);
            }
            unlockedIds = pruneUnlockedSkillNodes(workingTree, unlockedIds);
            renderTree();
            renderEditor();
            return;
        }
        if (action === 'reset-requirements-auto') {
            const node = readEditorNode();
            if (!node) return;
            delete node.requires;
            delete node.requirements;
            unlockedIds = pruneUnlockedSkillNodes(workingTree, unlockedIds);
            renderTree();
            renderEditor();
            return;
        }
        if (action === 'add-external-requirement') {
            const node = readEditorNode();
            if (!node) return;
            const kind = editorPanel.querySelector('[data-new-requirement-kind]')?.value || 'goal';
            if (kind === 'ability') { editorPanel.querySelector('[data-node-requirement-picker]')?.focus(); return; }
            const requirements = getSkillTreeExternalRequirements(node);
            let id = `external-${Date.now().toString(36)}`;
            let suffix = 1;
            while (requirements.some((requirement) => requirement.id === id)) {
                suffix += 1;
                id = `external-${Date.now().toString(36)}-${suffix}`;
            }
            const maxLevel = Math.max(1, getSkillNodeLevels(node).length);
            const defaultLevel = Math.max(1, Math.min(maxLevel, Number(externalPresetLevelByNodeId.get(String(node.id))) || 1));
            node.externalRequirements = [
                ...requirements,
                {
                    id,
                    label: kind === 'count' ? 'Nuova quantità' : 'Nuovo obiettivo',
                    target: kind === 'count' ? 2 : 1,
                    level: defaultLevel
                }
            ];
            delete node.externalRequirement;
            renderTree();
            renderEditor();
            const nameInput = Array.from(editorPanel.querySelectorAll('[data-node-external-field="label"]'))
                .find(input => input.dataset.nodeExternalId === id);
            nameInput?.focus();
            nameInput?.select();
            return;
        }
        if (action === 'delete-external-requirement') {
            const node = readEditorNode();
            const externalId = String(button.dataset.externalId || '');
            if (!node || !externalId) return;
            node.externalRequirements = getSkillTreeExternalRequirements(node)
                .filter((requirement) => requirement.id !== externalId);
            delete node.externalRequirement;
            renderTree();
            renderEditor();
            return;
        }
        if (action === 'add-node') {
            addDraftNode();
            return;
        }
        if (action === 'review-tree-ai' && editMode && canEditTree && skillTreeCurrentUserIsDm) {
            try {
                const campaignId = getCurrentCampaignId(), accountId = getCurrentAccountId(), snapshot = snapshotTreeDefinition();
                const check = () => {
                    if (!editorPanel.isConnected || !editMode || !skillTreeCurrentUserIsDm || campaignId !== getCurrentCampaignId() ||
                        accountId !== getCurrentAccountId() || snapshotTreeDefinition() !== snapshot) throw new Error('L’albero o la sessione sono cambiati. Riapri la revisione sulla bozza aggiornata.');
                };
                const {openSkillTreeReview} = await import('./skill-tree-review.mjs?v=20261125-icon-pack');
                const {formatSkillNodeDescription, skillNodeAvatarReference} = await import('./skill-node-generator.mjs?v=20261206-node-reference');
                check();
                const source = skillTreeReviewSource(workingTree);
                await openSkillTreeReview({...source, treeKey, campaignId, accountId, token: readSharedAuthToken(), snapshot,
                    avatar: skillNodeAvatarReference(character), sharedCharacter:isSharedTree ? character : null, resolveIcon: resolveSkillAssetPath,
                    async apply(changes) {
                        check();
                        const prepared = [];
                        for (const change of changes) {
                            const icon = change.image ? await uploadSkillTreeMedia(change.image, 'nodo-' + change.imageId,
                                file => resizeImageFileToSquareWebpBlobShared(file, SKILL_TREE_ICON_SIZE, 0.86)) : '';
                            if (change.image && !icon) throw new Error('Caricamento dell’icona non riuscito. La proposta è conservata.');
                            prepared.push({key: change.key, text: change.text, icon});
                        }
                        check();
                        applySkillTreeReview(workingTree, source.entries, prepared, text => formatSkillNodeDescription(text, skillLevelEditorTextToHtml));
                        renderTree(); renderEditor();
                    }});
            } catch (error) { alert(error.message || 'Impossibile aprire la revisione.'); }
            return;
        }
        if (['generate-node', 'refine-node-text', 'regenerate-node-icon'].includes(action) && editMode && canEditTree && skillTreeCurrentUserIsDm) {
            try {
                const selected = readEditorNode();
                const editing = action !== 'generate-node';
                if (editing && (!selected || isSkillTreeGroupNode(selected))) return;
                const levelIndex = editorLevelByNodeId.get(String(selected?.id)) || 0;
                const level = selected?.levels?.[levelIndex];
                const target = editing ? readAiTarget(selected, levelIndex, action === 'refine-node-text' ? 'refine' : 'icon') : null;
                const candidates = workingTree.nodes.filter(node => node !== selected);
                if (!editing && selected) candidates.unshift(selected);
                const examples = candidates.filter(node => node && !isSkillTreeGroupNode(node))
                    .map(node => ({name: String(node.title || '').slice(0, 120),
                        ...(!editing ? {flavor: getSkillNodeSharedFlavor(node).slice(0, 1000)} : {}),
                        description: skillLevelHtmlToEditorText(node.desc || node.levels?.[0]?.desc).slice(0, 1000)}))
                    .filter(example => example.description && example.description !== 'Descrizione.')
                    .sort((a, b) => Number(Boolean(b.flavor)) - Number(Boolean(a.flavor)))
                    .slice(0, 5);
                const campaignId = getCurrentCampaignId();
                const accountId = getCurrentAccountId();
                function checkTarget() {
                    if (!editorPanel.isConnected || !editMode || !skillTreeCurrentUserIsDm ||
                        campaignId !== getCurrentCampaignId() || accountId !== getCurrentAccountId()) throw new Error('Riapri l’editor di questo albero.');
                    if (editing && (!workingTree.nodes.includes(selected) || !selected.levels[levelIndex] ||
                        (levelIndex > 0 && selected.levels[levelIndex] !== level) ||
                        readAiTarget(selected, levelIndex, target.mode).source !== target.source)) {
                        throw new Error('Il livello è cambiato. Chiudi e riapri lo strumento per usare il contenuto aggiornato.');
                    }
                }
                const {openSkillNodeGenerator, formatSkillNodeDescription} = await import('./skill-node-generator.mjs?v=20261206-node-reference');
                checkTarget();
                openSkillNodeGenerator({treeKey, treeName: workingTree.name || workingTree.title || treeKey, accountId,
                    campaignId, token: readSharedAuthToken(), examples, target, character, isSharedTree, async onApply({title, flavor, description, image, imageId}) {
                        checkTarget();
                        const icon = image ? await uploadSkillTreeMedia(image, 'nodo-' + imageId,
                            entry => resizeImageFileToSquareWebpBlobShared(entry, SKILL_TREE_ICON_SIZE, 0.86)) : '';
                        if (image && !icon) throw new Error('Caricamento dell’icona non riuscito.');
                        checkTarget();
                        const text = description && formatSkillNodeDescription(description, skillLevelEditorTextToHtml);
                        if (!editing) return addDraftNode({title, flavor, desc: text, icon});
                        const field = target.mode === 'refine' ? 'desc' : 'icon';
                        const value = field === 'desc' ? text : icon;
                        const recipient = levelIndex === 0 ? selected : level;
                        recipient[field] = value;
                        if (field === 'desc' && 'description' in selected.levels[levelIndex]) selected.levels[levelIndex].description = value;
                        if (levelIndex === 0) {
                            const alias = field === 'desc' ? 'baseDesc' : 'baseIcon';
                            if (alias in selected) selected[alias] = value;
                            syncSkillNodeBaseLevel(selected);
                        }
                        renderTree();
                        renderEditor();
                    }});
            } catch (error) { alert(error.message || 'Impossibile aprire il generatore.'); }
            return;
        }
        if (action === 'add-group-node') {
            const id = `group-${Date.now().toString(36)}`;
            const position = findAvailableNodePosition();
            workingTree.nodes.push({
                id,
                type: 'group',
                x: position.x,
                y: position.y,
                title: 'Nuovo gruppo',
                flavor: '',
                progressionMode: 'single',
                desc: '<p>Gruppo di scelte.</p>',
                children: [],
                minChoices: 1,
                maxChoices: 1,
                connections: []
            });
            selectedNodeId = id;
            selectedConnection = null;
            editorTab = 'content';
            renderTree();
            renderEditor();
        }
        if (action === 'add-level-change') {
            const node = readEditorNode();
            const levels = ensureEditableNodeLevels(node);
            const levelIndex = Math.max(1, Math.round(Number(button.dataset.nodeLevelIndex) || 1));
            if (!node || !levels[levelIndex]) return;
            if (!Array.isArray(levels[levelIndex].changeNotes)) levels[levelIndex].changeNotes = [];
            levels[levelIndex].changeNotes.push({
                id: 'change-' + Date.now().toString(36),
                type: 'changed',
                label: 'Modifica ' + (levels[levelIndex].changeNotes.length + 1),
                before: '',
                after: ''
            });
            renderEditor();
            return;
        }
        if (action === 'delete-level-change') {
            const node = readEditorNode();
            const levels = ensureEditableNodeLevels(node);
            const levelIndex = Math.max(1, Math.round(Number(button.dataset.nodeLevelIndex) || 1));
            const changeIndex = Math.max(0, Math.round(Number(button.dataset.nodeLevelChangeIndex) || 0));
            if (!node || !levels[levelIndex] || !Array.isArray(levels[levelIndex].changeNotes)) return;
            levels[levelIndex].changeNotes.splice(changeIndex, 1);
            if (!levels[levelIndex].changeNotes.length) delete levels[levelIndex].changeNotes;
            renderEditor();
            return;
        }
        if (action === 'add-node-level') {
            const node = readEditorNode();
            if (!node) return;
            const levels = ensureEditableNodeLevels(node);
            const previousIndex = Math.max(0, levels.length - 1);
            const previousLevel = levels[previousIndex] || null;
            const previousDescription = getEffectiveSkillLevelDescription(node, previousIndex);
            const gradeModel = getSkillGradeModel(node) || (levels.length === 1 && !/[⟦⟧]/.test(previousDescription) ? {html: previousDescription, fields: []} : null);
            levels.push({
                label: 'Livello ' + (levels.length + 1),
                title: previousLevel?.title || node.title || '',
                desc: normalizeSkillLevelStoredHtml(previousDescription || node.desc || '<p>Descrizione potenziamento.</p>'),
                icon: ''
            });
            if (gradeModel) {
                gradeModel.fields.forEach(field => field.values.push(field.values[previousIndex]));
                if (Array.isArray(gradeModel.originalNotes)) gradeModel.originalNotes.push(null);
                applySkillGradeModel(node, gradeModel);
            }
            editorLevelByNodeId.set(String(node.id || ''), levels.length - 1);
            if (skillTreeSimpleEditorEnabled) externalPresetLevelByNodeId.set(String(node.id), levels.length);
            renderTree();
            renderEditor();
            return;
        }
        if (action === 'delete-node-level') {
            const node = readEditorNode();
            const index = Math.max(1, Math.round(Number(button.dataset.nodeLevelIndex) || 1));
            if (!node || !Array.isArray(node.levels) || !node.levels[index]) return;
            const removedLevel = index + 1;
            const removedDefinition = node.levels[index];
            const externalRequirements = getSkillTreeExternalRequirements(node);
            const affectedRequirements = externalRequirements.filter((requirement) => requirement.level === removedLevel);
            const manualChanges = normalizeSkillLevelChangeNotes(removedDefinition).length;
            const details = [
                affectedRequirements.length
                    ? affectedRequirements.length + ' requisiti esterni collegati a questo livello.'
                    : '',
                manualChanges ? manualChanges + ' voci nel riepilogo manuale verranno eliminate.' : '',
                'Il testo e le impostazioni di questo livello verranno rimossi.'
            ];
            const actions = affectedRequirements.length
                ? [
                    { value: 'move', label: 'Sposta requisiti e elimina', icon: 'fa-arrow-right' },
                    { value: 'remove', label: 'Rimuovi requisiti e elimina', icon: 'fa-trash', className: 'is-danger' }
                ]
                : [
                    { value: 'delete', label: 'Elimina livello', icon: 'fa-trash', className: 'is-danger' }
                ];
            const decision = await openSkillTreeChoiceDialog({
                title: 'Eliminare ' + (removedDefinition.label || ('Livello ' + removedLevel)) + '?',
                message: affectedRequirements.length
                    ? 'Scegli come gestire i requisiti collegati prima di continuare.'
                    : 'Questa modifica resta annullabile con Ripristina finche non salvi l albero.',
                details,
                actions
            });
            if (!decision) return;

            const gradeModel = getSkillGradeModel(node);
            node.levels.splice(index, 1);
            if (gradeModel) {
                gradeModel.fields.forEach(field => field.values.splice(index, 1));
                if (Array.isArray(gradeModel.originalNotes)) gradeModel.originalNotes.splice(index, 1);
                if (node.levels.length > 1) applySkillGradeModel(node, gradeModel);
                else delete node.gradeTemplate;
            }
            const nextMaxLevel = Math.max(1, getSkillNodeLevels(node).length);
            node.externalRequirements = decision === 'remove'
                ? externalRequirements
                    .filter((requirement) => requirement.level !== removedLevel)
                    .map((requirement) => ({
                        ...requirement,
                        level: requirement.level > removedLevel ? requirement.level - 1 : requirement.level
                    }))
                : externalRequirements.map((requirement) => ({
                    ...requirement,
                    level: requirement.level > removedLevel
                        ? requirement.level - 1
                        : requirement.level === removedLevel
                            ? Math.min(removedLevel, nextMaxLevel)
                            : requirement.level
                }));
            delete node.externalRequirement;
            Object.keys(nodeLevels).forEach((nodeId) => {
                if (nodeId === String(node.id)) nodeLevels[nodeId] = Math.min(Number(nodeLevels[nodeId]) || 1, nextMaxLevel);
            });
            editorLevelByNodeId.set(String(node.id || ''), Math.max(0, Math.min(index - 1, nextMaxLevel - 1)));
            renderTree();
            renderEditor();
            return;
        }        if (action === 'delete-node') {
            const node = readEditorNode();
            if (!node || !confirm(`Eliminare il nodo "${node.title || node.id}"?`)) return;
            const id = String(node.id);
            workingTree.nodes = workingTree.nodes
                .filter((entry) => String(entry.id) !== id)
                .map((entry) => ({
                    ...entry,
                    connections: getSkillTreeConnections(entry).filter((connection) => connection.target !== id).map((connection) => (
                        connection.mode === 'exclusive' ? { target: connection.target, mode: 'exclusive' } : connection.target
                    )),
                    requires: (entry.requires || []).filter((targetId) => String(targetId) !== id)
            }));
            workingTree.nodes.forEach((entry) => {
                if (Array.isArray(entry.requirements)) entry.requirements = entry.requirements.filter((targetId) => String(targetId) !== id);
                if (isSkillTreeGroupNode(entry)) setSkillTreeGroupChildren(entry, getSkillTreeGroupChildren(entry).filter((targetId) => String(targetId) !== id));
            });
            unlockedIds.delete(id);
            delete nodeLevels[id];
            delete nodeExternalProgress[id];
            unlockedIds = pruneUnlockedSkillNodes(workingTree, unlockedIds);
            if (selectedConnection?.source === id || selectedConnection?.target === id) selectedConnection = null;
            selectedNodeId = workingTree.nodes[0]?.id || '';
            renderTree();
            renderEditor();
        }
        if (action === 'discard-tree') {
            if (!hasUnsavedTreeChanges()) return;
            const decision = await openSkillTreeChoiceDialog({
                title: 'Ripristinare l albero?',
                message: 'Le modifiche non ancora salvate verranno eliminate.',
                details: ['I dati gia salvati online non verranno modificati.'],
                actions: [{ value: 'discard', label: 'Ripristina versione salvata', icon: 'fa-rotate-left', className: 'is-danger' }]
            });
            if (decision === 'discard') restoreSavedTreeDefinition();
            return;
        }
        if (action === 'save-tree') {
            button.disabled = true;
            try {
                await saveTreeDefinition();
            } catch (error) {
                console.error('Salvataggio definizione albero fallito:', error);
                if (isSkillTreeVersionConflict(error)) {
                    const decision = await openSkillTreeChoiceDialog({
                        title: 'Albero aggiornato altrove',
                        message: 'La versione online e cambiata dopo l apertura di questo editor.',
                        details: [
                            'Continua a modificare per conservare il lavoro locale senza sovrascrivere nulla.',
                            'Ricarica la versione online solo se vuoi abbandonare queste modifiche.'
                        ],
                        actions: [{ value: 'reload', label: 'Ricarica versione online', icon: 'fa-cloud-arrow-down', className: 'is-danger' }]
                    });
                    if (decision === 'reload') {
                        markTreeDefinitionSaved();
                        window.location.reload();
                    }
                } else {
                    alert('Impossibile salvare l albero: ' + (error?.message || 'errore sconosciuto') + '.');
                }
            } finally {
                button.disabled = false;
                updateEditorDirtyState();
            }
            return;
        }
        if (action === 'pick-node-icon') {
            editorPanel.querySelector('[data-skill-node-icon-file]')?.click();
        }
        if (action === 'pick-bg-image') {
            editorPanel.querySelector('[data-skill-bg-file]')?.click();
        }
    });

    editorPanel?.addEventListener('change', async (event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement)) return;
        if (!input.matches('[data-skill-node-icon-file], [data-skill-bg-file]')) return;
        const file = input.files?.[0];
        if (!file) return;
        input.disabled = true;
        try {
            if (input.matches('[data-skill-bg-file]')) {
                await uploadTreeBackground(file);
            } else {
                await uploadSelectedNodeIcon(file);
            }
        } catch (error) {
            console.error('Upload immagine albero fallito:', error);
            alert(`Upload immagine albero fallito: ${error?.message || error}`);
        } finally {
            input.value = '';
            input.disabled = false;
        }
    });

    editorPanel?.addEventListener('dragover', (event) => {
        const dropZone = event.target.closest('[data-skill-node-icon-drop], [data-skill-bg-drop]');
        if (!dropZone) return;
        event.preventDefault();
        dropZone.classList.add('is-drag-over');
    });

    editorPanel?.addEventListener('dragleave', (event) => {
        const dropZone = event.target.closest('[data-skill-node-icon-drop], [data-skill-bg-drop]');
        if (!dropZone) return;
        dropZone.classList.remove('is-drag-over');
    });

    editorPanel?.addEventListener('drop', async (event) => {
        const dropZone = event.target.closest('[data-skill-node-icon-drop], [data-skill-bg-drop]');
        if (!dropZone) return;
        event.preventDefault();
        dropZone.classList.remove('is-drag-over');
        const file = Array.from(event.dataTransfer?.files || []).find((entry) => /^image\//i.test(entry.type || ''));
        if (!file) return;
        dropZone.setAttribute('aria-busy', 'true');
        try {
            if (dropZone.matches('[data-skill-bg-drop]')) {
                await uploadTreeBackground(file);
            } else {
                await uploadSelectedNodeIcon(file);
            }
        } catch (error) {
            console.error('Upload immagine albero fallito:', error);
            alert(`Upload immagine albero fallito: ${error?.message || error}`);
        } finally {
            dropZone.removeAttribute('aria-busy');
        }
    });

    editorPanel?.addEventListener('focusin', (event) => {
        const editor = event.target.closest?.('[data-node-base-field="desc"], [data-node-level-field="desc"], [data-grade-text]');
        if (!(editor instanceof HTMLElement)) return;
        rememberSkillRichTextSelection(editor);
        updateSkillRichTextToolbarState(editor);
    });

    editorPanel?.addEventListener('mouseup', (event) => {
        const editor = event.target.closest?.('[data-node-base-field="desc"], [data-node-level-field="desc"], [data-grade-text]');
        if (!(editor instanceof HTMLElement)) return;
        rememberGradePlacement(editor);
        updateSkillRichTextToolbarState(editor);
    });

    editorPanel?.addEventListener('keyup', (event) => {
        const editor = event.target.closest?.('[data-node-base-field="desc"], [data-node-level-field="desc"], [data-grade-text]');
        if (!(editor instanceof HTMLElement)) return;
        rememberGradePlacement(editor);
        updateSkillRichTextToolbarState(editor);
    });

    editorPanel?.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.isComposing && event.target.matches('[data-grade-new-label]')) {
            event.preventDefault();
            editorPanel.querySelector('[data-skill-action="add-grade-field"]').click();
            return;
        }
        if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-grade-chip]')) {
            event.preventDefault();
            focusGradeValues(Number(event.target.dataset.gradeChip));
            return;
        }
        const editor = event.target.closest?.('[data-node-base-field="desc"], [data-node-level-field="desc"], [data-grade-text]');
        if (!(editor instanceof HTMLElement) || !(event.ctrlKey || event.metaKey) || event.altKey) return;
        const command = event.key.toLowerCase() === 'b'
            ? 'bold'
            : event.key.toLowerCase() === 'i'
                ? 'italic'
                : event.key.toLowerCase() === 'u'
                    ? 'underline'
                    : '';
        if (!command) return;
        event.preventDefault();
        rememberSkillRichTextSelection(editor);
        applySkillRichTextCommand(editor, command);
    });

    editorPanel?.addEventListener('paste', (event) => {
        const editor = event.target.closest?.('[data-node-base-field="desc"], [data-node-level-field="desc"], [data-grade-text]');
        if (!(editor instanceof HTMLElement)) return;
        rememberSkillRichTextSelection(editor);
        if (insertSanitizedSkillRichTextFromClipboard(editor, event)) {
            event.stopImmediatePropagation();
        }
    });

    editorPanel?.addEventListener('paste', async (event) => {
        if (!editMode) return;
        const file = Array.from(event.clipboardData?.files || []).find((entry) => /^image\//i.test(entry.type || ''));
        if (!file) return;
        const bgDrop = event.target.closest?.('[data-skill-bg-drop]');
        if (editingTreeSettings && !bgDrop) return;
        event.preventDefault();
        try {
            if (bgDrop) {
                await uploadTreeBackground(file);
            } else {
                await uploadSelectedNodeIcon(file);
            }
        } catch (error) {
            console.error('Upload immagine albero fallito:', error);
            alert(`Upload immagine albero fallito: ${error?.message || error}`);
        }
    });

    treeContainer.addEventListener('pointermove', updateLinkPreview);
    treeContainer.addEventListener('pointerup', finishLinkDrag);
    treeContainer.addEventListener('pointercancel', cancelLinkDrag);
    treeContainer.addEventListener('mouseleave', cancelLinkDrag);

    card.addEventListener('keydown', async (event) => {
        if (!editMode || !canEditTree) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            if (!hasUnsavedTreeChanges()) return;
            try {
                await saveTreeDefinition();
            } catch (error) {
                console.error('Salvataggio definizione albero fallito:', error);
                alert('Impossibile salvare l albero: ' + (error?.message || 'errore sconosciuto') + '.');
            }
            return;
        }
        if (editingTreeSettings || !selectedConnection || (event.key !== 'Delete' && event.key !== 'Backspace')) return;
        const target = event.target;
        if (target instanceof HTMLElement && (
            target.matches('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]')
            || target.closest('[contenteditable="true"], [contenteditable="plaintext-only"]')
        )) return;
        event.preventDefault();
        deleteSelectedConnection();
    });

    const confirmTreeDeletion = async (deleteButton) => {
        if (!canEditTree || deletingTree) return;
        const label = workingTree.name || workingTree.title || treeKey || 'questo albero';
        const confirmed = window.confirm(`Eliminare definitivamente l'albero abilita "${label}"?`);
        if (!confirmed) return;
        deletingTree = true;
        deleteButton.disabled = true;
        editToggle?.setAttribute('disabled', 'disabled');
        try {
            await deleteSkillTreeData(treeKey, workingTree, allSkillTrees, displayedRevision);
            markTreeDefinitionSaved();
            window.location.reload();
        } catch (error) {
            console.error('Eliminazione albero abilita fallita:', error);
            alert(`Eliminazione albero fallita: ${error?.message || error}`);
            deletingTree = false;
            deleteButton.disabled = false;
            editToggle?.removeAttribute('disabled');
        }
    };

    const syncSimpleEditorToggle = () => {
        if (!simpleEditorToggle) return;
        simpleEditorToggle.classList.toggle('is-active', !skillTreeSimpleEditorEnabled);
        simpleEditorToggle.setAttribute('aria-pressed', skillTreeSimpleEditorEnabled ? 'false' : 'true');
        simpleEditorToggle.title = skillTreeSimpleEditorEnabled ? 'Apri gli strumenti avanzati' : 'Torna all’editor guidato';
        simpleEditorToggle.innerHTML = `<i class="fas ${skillTreeSimpleEditorEnabled ? 'fa-sliders' : 'fa-feather-pointed'}" aria-hidden="true"></i> ${skillTreeSimpleEditorEnabled ? 'Strumenti avanzati' : 'Editor guidato'}`;
    };
    editorScope.addEventListener('click', event => {
        const button = event.target.closest('[data-editor-scope]');
        if (!button || button.getAttribute('aria-pressed') === 'true') return;
        editingTreeSettings = button.dataset.editorScope === 'settings';
        renderEditor();
        if (!editingTreeSettings) renderTree();
    });
    simpleEditorToggle?.addEventListener('click', () => {
        setSkillTreeSimpleEditorEnabled(!skillTreeSimpleEditorEnabled);
    });
    document.addEventListener('skill-tree-simple-editor-preference-change', () => {
        syncSimpleEditorToggle();
        if (editMode) renderEditor();
    });
    syncSimpleEditorToggle();

    card.querySelector('[data-skill-editor-canvas-toggle]')?.addEventListener('click', (event) => {
        const expanded = card.classList.toggle('is-editor-canvas-open');
        event.currentTarget.setAttribute('aria-expanded', String(expanded));
        event.currentTarget.textContent = expanded ? 'Nascondi il disegno dell’albero' : 'Mostra il disegno dell’albero';
        renderTree();
    });

    editToggle?.addEventListener('click', () => {
        editMode = !editMode;
        editingTreeSettings = false;
        if (!editMode) clearLinkPreview();
        card.classList.toggle('is-editing-skill-tree', editMode);
        if (simpleEditorToggle) simpleEditorToggle.hidden = !editMode;
        const editGuide = card.querySelector('[data-skill-edit-guide]');
        if (editGuide) editGuide.hidden = !editMode;
        editToggle.classList.toggle('is-active', editMode);
        editToggle.innerHTML = editMode
            ? '<i class="fas fa-eye" aria-hidden="true"></i> Anteprima'
            : '<i class="fas fa-pen" aria-hidden="true"></i> Modifica';
        editToggle.title = editMode ? 'Mostra albero senza salvare le modifiche' : 'Modifica albero';
        editToggle.setAttribute('aria-label', editToggle.title);
        renderEditor();
        renderTree();
    });

    setDefaultInfo();
    renderTree();

    return card;
}

function buildPlayerSkillTreeCards(characterOrId, allSkillTrees) {
    const character = typeof characterOrId === 'object' && characterOrId !== null ? characterOrId : { id: characterOrId };
    if (!character.isNpc && !skillTreeCurrentUserIsDm && !skillTreeAuthState?.user) return null;
    const entries = resolvePlayerSkillTreeEntries(character, allSkillTrees);
    const canManageTrees = canManagePersonalSkillTrees(character);
    if (!entries.length && !canManageTrees) return null;

    const stack = document.createElement('div');
    stack.className = 'player-skill-tree-stack';
    let activeTreeIndex = 0;

    const toolbar = document.createElement('div');
    toolbar.className = 'player-skill-tree-stack-toolbar';
    toolbar.innerHTML = `
        <div class="player-skill-tree-nav-title">
            <span>Albero abilità</span>
            <div class="player-skill-tree-nav-title-row">
                <strong data-skill-tree-nav-label></strong>
                <span class="player-skill-tree-nav-badges" data-skill-tree-nav-badges></span>
            </div>
        </div>
        <div class="player-skill-tree-nav-controls">
            <div class="player-skill-tree-pager" data-skill-tree-pager>
                <button type="button" class="player-skill-action-button is-icon" data-skill-tree-prev aria-label="Albero precedente"><i class="fas fa-chevron-left" aria-hidden="true"></i></button>
                <span data-skill-tree-nav-count>${entries.length ? `1 / ${entries.length}` : '0 / 0'}</span>
                <button type="button" class="player-skill-action-button is-icon" data-skill-tree-next aria-label="Albero successivo"><i class="fas fa-chevron-right" aria-hidden="true"></i></button>
            </div>
            <div class="player-skill-tree-active-actions" data-skill-tree-active-actions></div>
            ${canManageTrees ? `
                <button type="button" class="player-skill-action-button is-primary" data-skill-create-tree aria-haspopup="dialog">
                    <i class="fas fa-plus" aria-hidden="true"></i> Nuovo albero
                </button>
            ` : ''}
        </div>
    `;
    stack.appendChild(toolbar);

    const viewport = document.createElement('div');
    viewport.className = 'player-skill-tree-stack-viewport';
    stack.appendChild(viewport);

    const cards = entries.map((entry) => {
        const card = buildPlayerSkillTreeCard(character, allSkillTrees, entry);
        if (!card) return null;
        card.dataset.skillTreeSlide = 'true';
        const actions = card.querySelector('.player-skill-tree-card-actions');
        actions?.remove();
        card.querySelector('.player-skill-tree-card-head')?.remove();
        viewport.appendChild(card);
        return { entry, card, actions: actions?.childElementCount ? actions : null };
    }).filter(Boolean);

    const navLabel = toolbar.querySelector('[data-skill-tree-nav-label]');
    const navBadges = toolbar.querySelector('[data-skill-tree-nav-badges]');
    const navCount = toolbar.querySelector('[data-skill-tree-nav-count]');
    const pager = toolbar.querySelector('[data-skill-tree-pager]');
    const prevButton = toolbar.querySelector('[data-skill-tree-prev]');
    const nextButton = toolbar.querySelector('[data-skill-tree-next]');
    const activeActions = toolbar.querySelector('[data-skill-tree-active-actions]');
    const createSkillTree = async (name, shared, creationId) => {
        const cleanName = name.trim() || (shared ? 'Albero condiviso' : 'Nuovo albero');
        const baseKey = shared ? 'campaign' : slugify(character.id || character.accountId || character.name || 'personaggio');
        const key = `${baseKey}-${slugify(cleanName || 'albero')}-${creationId}`;
        const nextTrees = { ...(skillsMemoryCache || allSkillTrees || {}) };
        nextTrees[key] = {
            id: key,
            key,
            name: cleanName,
            scope: shared ? 'campaign' : 'character',
            shared,
            ownerCharacterId: shared ? '' : (character.id || ''),
            characterId: shared ? '' : (character.id || ''),
            bgImage: '',
            bgOpacity: 1,
            archived: false,
            nodes: [{
                id: 'inizio',
                x: 50,
                y: 50,
                title: 'Inizio',
                flavor: '',
                desc: '<p>Prima abilita dell albero.</p>',
                icon: '',
                connections: [],
                progressionMode: 'single',
                state: 'unlocked'
            }]
        };
        await saveSingleSkillTreeData(key, nextTrees[key], nextTrees);
    };

    const renderActiveTree = () => {
        const total = cards.length;
        if (!total) {
            activeTreeIndex = 0;
            viewport.innerHTML = '<div class="player-skill-tree-empty"><span>Nessun albero abilita configurato.</span></div>';
        } else {
            activeTreeIndex = Math.max(0, Math.min(total - 1, activeTreeIndex));
            cards.forEach((item, index) => {
                item.card.hidden = index !== activeTreeIndex;
            });
        }
        const active = cards[activeTreeIndex];
        if (navLabel) navLabel.textContent = active
            ? (active.card.dataset.skillTreeLabel || active.entry.tree?.name || active.entry.tree?.title || active.entry.key || 'Albero abilita')
            : 'Nessun albero';
        if (navBadges) {
            navBadges.replaceChildren();
            if (active?.card.dataset.skillTreeShared === 'true') {
                const badge = document.createElement('span');
                badge.className = 'player-skill-tree-shared-badge';
                badge.textContent = 'Condiviso';
                navBadges.appendChild(badge);
            }
            if (active?.card.dataset.skillTreeArchived === 'true') {
                const badge = document.createElement('span');
                badge.className = 'player-skill-tree-archived-badge';
                badge.textContent = 'Archiviato';
                navBadges.appendChild(badge);
            }
        }
        if (activeActions) {
            activeActions.replaceChildren(...(active?.actions ? [active.actions] : []));
            activeActions.hidden = !active?.actions;
        }
        if (navCount) navCount.textContent = total ? `${activeTreeIndex + 1} / ${total}` : '0 / 0';
        if (pager) pager.hidden = total <= 1;
        if (prevButton) prevButton.disabled = total <= 1;
        if (nextButton) nextButton.disabled = total <= 1;
        toolbar.hidden = false;
    };

    cards.forEach(({ card }) => {
        card.addEventListener('skill-tree-metadata-change', () => {
            if (!card.hidden) renderActiveTree();
        });
    });

    prevButton?.addEventListener('click', () => {
        if (cards.length <= 1) return;
        activeTreeIndex = (activeTreeIndex - 1 + cards.length) % cards.length;
        renderActiveTree();
    });

    nextButton?.addEventListener('click', () => {
        if (cards.length <= 1) return;
        activeTreeIndex = (activeTreeIndex + 1) % cards.length;
        renderActiveTree();
    });

    toolbar.querySelector('[data-skill-create-tree]')?.addEventListener('click', () => {
        const canShare = skillTreeCurrentUserIsDm && !character.isNpc;
        const creationId = Date.now().toString(36);
        const dialog = document.createElement('dialog');
        dialog.className = 'player-skill-choice-dialog';
        dialog.setAttribute('aria-label', 'Nuovo albero');
        dialog.innerHTML = `<form class="player-skill-choice-dialog-card player-skill-create-form">
            <header><h3>Nuovo albero</h3></header>
            <label>Nome dell’albero<input name="treeName" type="text" placeholder="Nuovo albero" autofocus></label>
            ${canShare ? `<label>Tipo di albero<select name="scope">
                <option value="character">Personale del personaggio</option>
                <option value="campaign">Condiviso con la campagna</option>
            </select></label>` : ''}
            <p role="alert" hidden></p>
            <div class="player-skill-choice-dialog-actions">
                <button type="button" class="player-skill-action-button" data-cancel>Annulla</button>
                <button type="submit" class="player-skill-action-button is-primary">Crea albero</button>
            </div></form>`;
        const form = dialog.querySelector('form');
        const submit = form.querySelector('[type="submit"]');
        const cancel = form.querySelector('[data-cancel]');
        cancel.addEventListener('click', () => dialog.close());
        dialog.addEventListener('cancel', event => { if (submit.disabled) event.preventDefault(); });
        dialog.addEventListener('close', () => dialog.remove(), { once: true });
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (submit.disabled) return;
            const shared = canShare && form.elements.scope.value === 'campaign';
            const errorText = form.querySelector('[role="alert"]');
            errorText.hidden = true;
            submit.disabled = cancel.disabled = true;
            try {
                await createSkillTree(form.elements.treeName.value, shared, creationId);
                dialog.close();
                window.location.reload();
            } catch (error) {
                errorText.textContent = 'Creazione albero fallita. ' + (error?.message || 'Riprova.');
                errorText.hidden = false;
                submit.disabled = cancel.disabled = false;
            }
        });
        document.body.append(dialog);
        dialog.showModal();
    });

    renderActiveTree();

    return cards.length || canManageTrees ? stack : null;
}

    function buildCards(characterOrId, allSkillTrees, context = {}) {
        applySkillTreeRuntime(context);
        return buildPlayerSkillTreeCards(characterOrId, allSkillTrees);
    }

    function resolveEntries(characterOrId, allSkillTrees, context = {}) {
        applySkillTreeRuntime(context);
        return resolvePlayerSkillTreeEntries(characterOrId, allSkillTrees);
    }

    window.CriptaCharacterSkillTree = Object.freeze({
        buildCards,
        resolveEntries,
        resolveTree(characterOrId, allSkillTrees, context = {}) {
            applySkillTreeRuntime(context);
            return resolvePlayerSkillTree(characterOrId, allSkillTrees);
        }
    });
})();
