const extensionPrefix = 'uiapduino_';

function readInput(blocks, inputName, input) {
    if (!input) return undefined;
    // Primitive shadows can be stored inline by the live VM as [type, value]
    // rather than as a block ID. Keep the array so literal() can inspect type.
    if (Array.isArray(input) && (input[0] === 4 || input[0] === 10)) return input;
    const reference = Array.isArray(input) ? input[1] : input.block;
    if (typeof reference === 'string' && blocks[reference]) return blocks[reference];
    const shadow = Array.isArray(input) ? input[2] : input.shadow;
    if (typeof shadow === 'string' && blocks[shadow]) return blocks[shadow];
    if (Array.isArray(input) && input.length > 1 && typeof input[1] !== 'string') return input[1];
    return undefined;
}

function fieldValue(block, name) {
    const field = block.fields?.[name];
    return Array.isArray(field) ? field[0] : field?.value;
}

function literal(block) {
    if (!block) return undefined;
    if (Array.isArray(block)) {
        if (block[0] === 4 || block[0] === 10) return Number(block[1]);
        return undefined;
    }
    if (block.opcode === 'math_number' || block.opcode === 'math_positive_number') return Number(fieldValue(block, 'NUM'));
    if (block.opcode === 'text') return String(fieldValue(block, 'TEXT') ?? '');
    if (block.opcode?.startsWith(`${extensionPrefix}menu_`)) {
        const fields = Object.values(block.fields || {}).map(field => Array.isArray(field) ? field[0] : field?.value);
        if (fields.length === 1) return Number(fields[0]);
    }
    return undefined;
}

function describeWaitInput(raw, resolved) {
    const describe = value => {
        if (value === undefined) return 'undefined';
        if (value === null) return 'null';
        if (Array.isArray(value)) return JSON.stringify(value);
        if (typeof value !== 'object') return `${typeof value}:${String(value)}`;
        return JSON.stringify({
            opcode: value.opcode,
            fields: value.fields,
            block: value.block,
            shadow: value.shadow,
            keys: Object.keys(value)
        });
    };
    return `入力=${describe(raw)}; 解決=${describe(resolved)}`;
}

function issue(block, target, reason) {
    const opcode = block?.opcode ?? '(unknown)';
    return {
        blockId: block?.id ?? '(unknown)',
        blockName: block?.name || blockLabels[opcode] || opcode,
        opcode,
        target: target.name ?? '(unnamed)',
        reason
    };
}

const blockLabels = {
    event_whenflagclicked: 'when green flag clicked',
    control_forever: 'forever',
    control_repeat: 'repeat',
    control_wait: 'wait',
    control_if: 'if',
    control_if_else: 'if / else',
    uiapduino_pinMode: 'set pin [PIN] to [MODE]',
    uiapduino_digitalWrite: 'set digital pin [PIN] to [VALUE]',
    uiapduino_digitalRead: 'digital pin [PIN] is on'
};

export function projectTargetsFromRuntime(runtime) {
    return (runtime.targets || []).map(target => {
        const blockContainer = target.blocks;
        const name = target.getName?.() || target.sprite?.name || target.name || 'Stage';

        // Prefer the Blocks accessors used by Scratch VM. This walks only blocks
        // reachable from scripts, and avoids depending on its private _blocks map.
        if (typeof blockContainer?.getScripts === 'function' && typeof blockContainer?.getBlock === 'function') {
            const blocks = {};
            const pending = [...blockContainer.getScripts()];
            const visited = new Set();
            while (pending.length) {
                const id = pending.pop();
                if (typeof id !== 'string' || visited.has(id)) continue;
                visited.add(id);
                const block = blockContainer.getBlock(id);
                if (!block) continue;
                blocks[id] = block;
                if (typeof block.next === 'string') pending.push(block.next);
                for (const input of Object.values(block.inputs || {})) {
                    if (Array.isArray(input)) {
                        if (typeof input[1] === 'string') pending.push(input[1]);
                        if (typeof input[2] === 'string') pending.push(input[2]);
                    } else {
                        if (typeof input?.block === 'string') pending.push(input.block);
                        if (typeof input?.shadow === 'string') pending.push(input.shadow);
                    }
                }
            }
            return {name, blocks};
        }

        // JSON fixtures and older VM versions may provide a plain block map.
        // Keep the fallback confined to this frontend adapter.
        return {name, blocks: blockContainer?._blocks || blockContainer || {}};
    });
}

export function scratchToIR(targets) {
    const errors = [];
    const scripts = [];
    for (const target of targets || []) {
        const blocks = target.blocks || {};
        const topBlocks = Object.values(blocks).filter(block => block?.topLevel && !block.parent);
        for (const top of topBlocks) {
            // Scratch's getScripts() also returns loose top-level command and
            // reporter blocks. They are not executable scripts and can include
            // extension controls such as connect/flash or management commands.
            // Only event hats define script entry points for standalone builds.
            if (!isEventHat(top.opcode)) continue;
            if (top.opcode !== 'event_whenflagclicked') {
                errors.push(issue(top, target, '初期版は緑の旗から始まるスクリプトのみ対応します。'));
                continue;
            }
            const body = [];
            let currentId = top.next;
            const visited = new Set([top.id]);
            while (currentId) {
                if (visited.has(currentId)) {
                    errors.push(issue(blocks[currentId], target, 'ブロック接続に循環があります。'));
                    break;
                }
                visited.add(currentId);
                const block = blocks[currentId];
                if (!block) {
                    errors.push(issue({id: currentId}, target, '接続先ブロックが見つかりません。'));
                    break;
                }
                const input = name => readInput(blocks, name, block.inputs?.[name]);
                if (block.opcode === 'control_forever' || block.opcode === 'control_repeat') {
                    const substack = input('SUBSTACK');
                    const nested = parseSubstack(substack, blocks, target, errors);
                    if (block.opcode === 'control_forever') body.push({type: 'forever', body: nested, sourceBlockId: block.id});
                    else {
                        const countBlock = input('TIMES');
                        const count = literal(countBlock);
                        if (!Number.isInteger(count) || count < 0) errors.push(issue(block, target, '繰り返し回数は0以上の整数リテラルにしてください。'));
                        else body.push({type: 'repeat', count, body: nested, sourceBlockId: block.id});
                    }
                } else {
                    const statement = parseStatement(block, input, target, errors);
                    if (statement) body.push(statement);
                }
                currentId = block.next;
            }
            scripts.push({event: 'greenFlag', target: target.name || 'Stage', sourceBlockId: top.id, body});
        }
    }
    if (scripts.length === 0 && errors.length === 0) errors.push({blockId: '(project)', opcode: '(none)', target: '(project)', reason: '緑の旗スクリプトがありません。'});
    if (scripts.length > 1) errors.push({blockId: '(project)', opcode: '(multiple-scripts)', target: '(project)', reason: '初期版は緑の旗スクリプト1本に対応します。'});
    return {ir: {version: 1, scripts}, errors};
}

function isEventHat(opcode) {
    return typeof opcode === 'string' && (opcode.startsWith('event_') || opcode === 'control_start_as_clone');
}

function parseSubstack(first, blocks, target, errors) {
    const body = [];
    const visited = new Set();
    let block = first;
    while (block) {
        if (visited.has(block.id)) {
            errors.push(issue(block, target, '制御ブロック内に循環があります。'));
            break;
        }
        visited.add(block.id);
        const input = name => readInput(blocks, name, block.inputs?.[name]);
        if (block.opcode === 'control_forever' || block.opcode === 'control_repeat') {
            const nested = parseSubstack(input('SUBSTACK'), blocks, target, errors);
            if (block.opcode === 'control_forever') body.push({type: 'forever', body: nested, sourceBlockId: block.id});
            else {
                const count = literal(input('TIMES'));
                if (!Number.isInteger(count) || count < 0) errors.push(issue(block, target, '繰り返し回数は0以上の整数リテラルにしてください。'));
                else body.push({type: 'repeat', count, body: nested, sourceBlockId: block.id});
            }
        } else {
            const statement = parseStatement(block, input, target, errors);
            if (statement) body.push(statement);
        }
        block = block.next ? blocks[block.next] : undefined;
    }
    return body;
}

function parseStatement(block, input, target, errors) {
    const opcode = block.opcode?.startsWith(extensionPrefix) ? block.opcode.slice(extensionPrefix.length) : block.opcode;
    if (opcode === 'pinMode' || opcode === 'digitalWrite') {
        const pin = literal(input('PIN')) ?? Number(fieldValue(block, 'PIN'));
        if (pin !== 2) {
            errors.push(issue(block, target, '初期ランタイムはUIAPduinoのD2/PC0だけを出力に使えます。'));
            return null;
        }
        if (opcode === 'pinMode') {
            const mode = literal(input('MODE')) ?? Number(fieldValue(block, 'MODE'));
            if (mode !== 1) errors.push(issue(block, target, 'D2は出力モード（1）のみ対応します。'));
            return {type: 'pinMode', pin: 2, mode, sourceBlockId: block.id};
        }
        const value = literal(input('VALUE')) ?? Number(fieldValue(block, 'VALUE'));
        if (value !== 0 && value !== 1) errors.push(issue(block, target, '出力値はHIGH (1)またはLOW (0)にしてください。'));
        return {type: 'digitalWrite', pin: 2, value, sourceBlockId: block.id};
    }
    if (opcode === 'control_wait') {
        const rawDuration = block.inputs?.DURATION;
        const durationBlock = input('DURATION');
        const seconds = literal(durationBlock);
        if (!Number.isFinite(seconds) || seconds < 0 || !Number.isSafeInteger(Math.round(seconds * 1000))) {
            errors.push(issue(block, target, `待ち時間は0以上で、ミリ秒に変換できる数値リテラルにしてください。（診断: ${describeWaitInput(rawDuration, durationBlock)}）`));
        }
        return {type: 'wait', seconds, sourceBlockId: block.id};
    }
    errors.push(issue(block, target, `未対応ブロック ${block.opcode} はネイティブコードへ変換できません。`));
    return null;
}
