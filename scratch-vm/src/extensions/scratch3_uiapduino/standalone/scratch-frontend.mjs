const extensionPrefix = 'uiapduino_';
const MAX_REPEAT_COUNT = 1000000;
const MAX_WAIT_MILLISECONDS = 0xFFFFFFFF;
import {analogReadExpression, binaryExpression, booleanExpression, colorExpression, digitalReadExpression, distanceReadExpression, numberExpression, servoPulseTimerCounts, unaryExpression, validateExpression, validateProgramIR, variableExpression, visitIrTree} from './expression.mjs';
import {standaloneExtensionOpcodes} from './block-support.mjs';
import {getDigitalPin, getPwmPin, getAnalogChannel, getServoPin} from './board-pins.mjs';

function readInput(blocks, inputName, input) {
    if (!input) return undefined;
    // Primitive shadows can be stored inline by the live VM as [type, value]
    // rather than as a block ID. Keep the array so literal() can inspect type.
    if (Array.isArray(input) && [4, 10, 12].includes(input[0])) return input;
    const reference = Array.isArray(input) ? input[1] : input.block;
    // An occupied primary connection always wins. If its ID is broken, return
    // undefined so the caller's missing-reference diagnostic stops compilation;
    // never mask the defect with the shadow's default value.
    if (typeof reference === 'string') return blocks[reference];
    if (reference !== undefined && reference !== null) return reference;
    const shadow = Array.isArray(input) ? input[2] : input.shadow;
    if (typeof shadow === 'string' && blocks[shadow]) return blocks[shadow];
    if (Array.isArray(shadow) && [4, 10, 12].includes(shadow[0])) return shadow;
    return undefined;
}

function fieldValue(block, name) {
    const field = block.fields?.[name];
    return Array.isArray(field) ? field[0] : field?.value;
}

function variableFieldId(block) {
    const field = block.fields?.VARIABLE;
    if (Array.isArray(field)) return field[1];
    if (field && typeof field === 'object') {
        if (field.id !== undefined || field.variableId !== undefined) return field.id ?? field.variableId;
        if (field.value && typeof field.value === 'object') return field.value.id ?? field.value.variableId;
    }
    return fieldValue(block, 'VARIABLE_ID');
}

function numericLiteral(value) {
    const text = String(value ?? '').trim();
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return undefined;
    const number = Number(text);
    return Number.isFinite(number) && number >= -2147483648 && number <= 2147483647 ? number : undefined;
}

function literal(block) {
    if (!block) return undefined;
    if (Array.isArray(block)) {
        if (block[0] === 4 || block[0] === 10) return numericLiteral(block[1]);
        return undefined;
    }
    if (block.opcode === 'math_number' || block.opcode === 'math_positive_number' || block.opcode === 'math_whole_number') return numericLiteral(fieldValue(block, 'NUM'));
    if (block.opcode === 'colour_picker') return String(fieldValue(block, 'COLOUR') ?? fieldValue(block, 'COLOR') ?? '');
    if (block.opcode === 'text') return numericLiteral(fieldValue(block, 'TEXT'));
    if (block.opcode?.startsWith(`${extensionPrefix}menu_`)) {
        const fields = Object.values(block.fields || {}).map(field => Array.isArray(field) ? field[0] : field?.value);
        if (fields.length === 1) return numericLiteral(fields[0]);
    }
    return undefined;
}

function colorLiteral(block) {
    if (Array.isArray(block) && block[0] === 10) return String(block[1] ?? '');
    if (!block || Array.isArray(block)) return undefined;
    if (block.opcode === 'colour_picker') return String(fieldValue(block, 'COLOUR') ?? fieldValue(block, 'COLOR') ?? '');
    if (block.opcode === 'text') return String(fieldValue(block, 'TEXT') ?? '');
    return undefined;
}

function expression(blocks, block, variables = new Map(), depth = 0) {
    if (depth > 64) return undefined;
    if (block === true || block === false) return booleanExpression(block, '(inline)');
    if (Array.isArray(block) && block[0] === 10) {
        const value = numericLiteral(block[1]);
        return value === undefined ? undefined : numberExpression(value, '(inline-text-number)');
    }
    if (!Array.isArray(block) && block?.opcode === 'text') {
        const numeric = numericLiteral(fieldValue(block, 'TEXT'));
        return numeric === undefined ? undefined : numberExpression(numeric, block.id || '(text-number)');
    }
    // Scratch project input arrays can carry a variable reporter directly as
    // [12, displayName, variableId], without a separately addressable block.
    if (Array.isArray(block) && block[0] === 12) {
        const id = block[2];
        return variables.has(id) ? variableExpression(id, 'number', '(inline-variable)') : undefined;
    }
    const value = literal(block);
    if (value !== undefined) {
        return typeof value === 'number' && Number.isFinite(value) ? numberExpression(value, block?.id || '(literal)') : undefined;
    }
    if (!block || Array.isArray(block)) return undefined;
    const input = name => readInput(blocks, name, block.inputs?.[name]);
    const opcode = block.opcode;
    if (opcode === 'uiapduino_neoGetColor') {
        const index = expression(blocks, input('INDEX'), variables, depth + 1);
        return index?.valueType === 'number' ? colorExpression(index, block.id) : undefined;
    }
    if (opcode === 'uiapduino_digitalRead') {
        const pin = literal(input('PIN')) ?? Number(fieldValue(block, 'PIN'));
        return getDigitalPin(pin) ? digitalReadExpression(pin, block.id) : undefined;
    }
    if (opcode === 'uiapduino_analogRead') {
        const channel = literal(input('PIN')) ?? Number(fieldValue(block, 'PIN'));
        return Number.isInteger(channel) && channel >= 0 && channel <= 3 ? analogReadExpression(channel, block.id) : undefined;
    }
    if (/^uiapduino_analogA[0-3]$/.test(opcode)) return analogReadExpression(Number(opcode.slice(-1)), block.id);
    if (opcode === 'uiapduino_distance') return distanceReadExpression(block.id);
    if (opcode === 'data_variable') {
        const id = variableFieldId(block);
        const variable = variables.get(id);
        return variable ? variableExpression(id, 'number', block.id) : undefined;
    }
    const binary = {
        operator_add: '+', operator_subtract: '-', operator_multiply: '*', operator_divide: '/',
        operator_mod: '%', operator_equals: '==', operator_lt: '<', operator_gt: '>',
        operator_and: '&&', operator_or: '||'
    }[opcode];
    if (binary) {
        const left = expression(blocks, input('NUM1') ?? input('OPERAND1'), variables, depth + 1);
        const right = expression(blocks, input('NUM2') ?? input('OPERAND2'), variables, depth + 1);
        if (!left || !right) return undefined;
        const op = {operator_add: 'add', operator_subtract: 'subtract', operator_multiply: 'multiply', operator_divide: 'divide', operator_mod: 'mod', operator_equals: 'equals', operator_lt: 'lt', operator_gt: 'gt', operator_and: 'and', operator_or: 'or'}[opcode];
        const logical = op === 'and' || op === 'or';
        if (left.valueType !== (logical ? 'boolean' : 'number') || right.valueType !== (logical ? 'boolean' : 'number')) return undefined;
        return binaryExpression(op, left, right, ['equals', 'lt', 'gt', 'and', 'or'].includes(op) ? 'boolean' : 'number', block.id);
    }
    if (opcode === 'operator_not') {
        const operand = expression(blocks, input('OPERAND'), variables, depth + 1);
        return operand ? unaryExpression('not', operand, 'boolean', block.id) : undefined;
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
    uiapduino_digitalRead: 'digital pin [PIN] is on', uiapduino_distance: 'HC-SR04 distance in cm',
    uiapduino_analogRead: 'analog channel [PIN]',
    uiapduino_analogA0: 'analog A0', uiapduino_analogA1: 'analog A1', uiapduino_analogA2: 'analog A2', uiapduino_analogA3: 'analog A3',
    uiapduino_analogWrite: 'set PWM pin [PIN] to [VALUE]',
    uiapduino_neoBegin: 'start NeoPixel with [COUNT] LEDs at [BRIGHTNESS] % brightness',
    uiapduino_neoBrightness: 'set NeoPixel brightness to [BRIGHTNESS] %',
    uiapduino_neoSetColor: 'set NeoPixel [INDEX] to [COLOR]',
    uiapduino_neoGetColor: 'color of NeoPixel [INDEX]',
    uiapduino_neoFill: 'set all NeoPixels to [COLOR]',
    uiapduino_neoShow: 'show NeoPixels',
    uiapduino_neoClear: 'turn off all NeoPixels',
    uiapduino_neoRainbow: 'show a rainbow on NeoPixels offset [OFFSET]',
    uiapduino_neoShift: 'shift NeoPixels by [STEP]'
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
            return {name, isStage: Boolean(target.isStage), variables: target.variables || {}, blocks};
        }

        // JSON fixtures and older VM versions may provide a plain block map.
        // Keep the fallback confined to this frontend adapter.
        return {name, isStage: Boolean(target.isStage), variables: target.variables || {}, blocks: blockContainer?._blocks || blockContainer || {}};
    });
}

export function scratchToIR(targets) {
    const errors = [];
    const scripts = [];
    const variableMap = new Map();
    for (const target of targets || []) {
        for (const [id, variable] of Object.entries(target.variables || {})) {
            if (variable.type && variable.type !== '') continue;
            const value = typeof variable.value === 'number' ? variable.value : Number(variable.value ?? 0);
            const cName = `v_${[...String(id)].map(ch => ch.codePointAt(0).toString(16)).join('_')}`;
            variableMap.set(id, {id, name: variable.name || id, scope: target.isStage ? 'stage' : target.name, value, valueType: 'number', cName});
        }
    }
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
                const node = parseExecutableBlock(block, blocks, target, errors, variableMap);
                if (node) body.push(node);
                currentId = block.next;
            }
            scripts.push({event: 'greenFlag', target: target.name || 'Stage', sourceBlockId: top.id, body});
        }
    }
    const resources = scripts.map(script => {
        const target = (targets || []).find(candidate => candidate.name === script.target) || {name: script.target, blocks: {}};
        const uses = [];
        let neoPixel = false;
        visitIrTree(script.body, node => {
            if (node.type === 'neoBegin') neoPixel = true;
            if (['pinMode', 'digitalWrite', 'analogWrite'].includes(node.type)) uses.push({kind: node.type === 'analogWrite' ? 'pwm' : 'gpio', pin: node.pin, blockId: node.sourceBlockId, channel: null});
            if (node.type === 'digitalRead') uses.push({kind: 'gpio', pin: node.pin, blockId: node.sourceBlockId, channel: null});
            if (node.type === 'analogRead') uses.push({kind: 'adc', pin: getAnalogChannel(node.channel)?.pin, blockId: node.sourceBlockId, channel: node.channel});
        });
        return {target, uses, neoPixel};
    });
    for (const {target, uses, neoPixel} of resources) {
        for (const use of uses) {
            const sourceBlock = target.blocks?.[use.blockId] || {id: use.blockId, opcode: use.kind === 'adc' ? (use.channel === null ? '(adc)' : `uiapduino_analogA${use.channel}`) : use.kind === 'pwm' ? 'uiapduino_analogWrite' : 'uiapduino_digitalRead'};
            if (neoPixel && use.pin === 8 && use.kind !== 'adc') errors.push(issue(sourceBlock, target, 'D8/PC6 is reserved for NeoPixel while neoBegin is used.'));
            if (use.kind === 'adc') {
                const conflict = uses.find(candidate => candidate.pin === use.pin && candidate.kind !== 'adc');
                if (conflict) errors.push(issue(sourceBlock, target, `A${use.channel} shares physical D${use.pin} with ${conflict.kind}; do not use the same pad for ADC and GPIO/PWM in one program.`));
            }
        }
    }
    if (scripts.length === 0 && errors.length === 0) errors.push({blockId: '(project)', opcode: '(none)', target: '(project)', reason: '緑の旗スクリプトがありません。'});
    if (scripts.length > 1) errors.push({blockId: '(project)', opcode: '(multiple-scripts)', target: '(project)', reason: '初期版は緑の旗スクリプト1本に対応します。'});
    const ir = {version: 2, variables: [...variableMap.values()], scripts};
    const hasP4Node = ir.scripts.some(script => { let found = false; visitIrTree(script.body, node => { if (['servo', 'servoConfig', 'distanceConfig', 'distanceRead'].includes(node.type)) found = true; }); return found; });
    const validation = hasP4Node ? validateProgramIR(ir) : {valid: true};
    if (!validation.valid && errors.length === 0) {
        const target = (targets || []).find(candidate => candidate.name === scripts[0]?.target) || {name: scripts[0]?.target || 'Stage', blocks: {}};
        const source = Object.values(target.blocks || {}).find(candidate => candidate.id === validation.sourceBlockId) || {id: validation.sourceBlockId || '(ir)', opcode: '(resource-validation)'};
        errors.push(issue(source, target, `${validation.path}: ${validation.message}`));
    }
    return {ir, errors};
}

function isEventHat(opcode) {
    return typeof opcode === 'string' && (opcode.startsWith('event_') || opcode === 'control_start_as_clone' || opcode === 'uiapduino_whenSerialReceived');
}

function parseSubstack(first, blocks, target, errors, variableMap = new Map()) {
    const body = [];
    const visited = new Set();
    let block = first;
    while (block) {
        if (visited.has(block.id)) {
            errors.push(issue(block, target, '制御ブロック内に循環があります。'));
            break;
        }
        visited.add(block.id);
        if (block.next && !blocks[block.next]) {
            errors.push(issue({id: block.next}, target, `Substack next reference from ${block.id} is missing.`));
            break;
        }
        const node = parseExecutableBlock(block, blocks, target, errors, variableMap);
        if (node) body.push(node);
        block = block.next ? blocks[block.next] : undefined;
    }
    return body;
}

function parseExecutableBlock(block, blocks, target, errors, variableMap) {
    for (const [inputName, inputValue] of Object.entries(block.inputs || {})) {
        if (Array.isArray(inputValue) && [4, 10, 12].includes(inputValue[0])) continue;
        const refs = Array.isArray(inputValue) ? inputValue.slice(1, 3) : [inputValue?.block, inputValue?.shadow];
        for (const id of refs) if (typeof id === 'string' && !blocks[id]) errors.push(issue(block, target, `Input ${inputName} references missing block ${id}.`));
    }
    const input = name => readInput(blocks, name, block.inputs?.[name]);
    const sourceBlockId = block.id;
    if (block.opcode === 'control_forever') return {type: 'forever', body: parseSubstack(input('SUBSTACK'), blocks, target, errors, variableMap), sourceBlockId};
    if (block.opcode === 'uiapduino_neoBatch') {
        const body = parseSubstack(input('SUBSTACK'), blocks, target, errors, variableMap);
        const containsBegin = nodes => nodes.some(node => node.type === 'neoBegin' || (node.body && containsBegin(node.body)) || (node.elseBody && containsBegin(node.elseBody)));
        if (containsBegin(body)) { errors.push(issue(block, target, 'neoBegin inside neoBatch is unsupported because begin resets the active batch and sends a reset frame.')); return null; }
        return {type: 'neoBatch', body, sourceBlockId: block.id};
    }
    if (block.opcode === 'control_repeat') {
        const rawCount = block.inputs?.TIMES;
        const resolvedCount = input('TIMES');
        const count = expression(blocks, resolvedCount, variableMap);
        if (!count || count.valueType !== 'number' || (count.type === 'number' && (!Number.isInteger(count.value) || count.value < 0 || count.value > MAX_REPEAT_COUNT))) {
            const reporter = firstUnsupportedReporter(blocks, resolvedCount);
            const detail = reporter ? `Unsupported nested reporter ${reporter.opcode} (${reporter.id}).` : describeWaitInput(rawCount, resolvedCount);
            errors.push(issue(block, target, `repeat count must be an integer from 0 to 1000000. ${detail}`));
            return null;
        }
        return {type: 'repeat', count, body: parseSubstack(input('SUBSTACK'), blocks, target, errors, variableMap), sourceBlockId};
    }
    if (block.opcode === 'control_repeat_until') {
        const condition = expression(blocks, input('CONDITION'), variableMap);
        if (!condition) { errors.push(issue(block, target, 'repeat until requires a supported condition.')); return null; }
        return {type: 'repeatUntil', condition, body: parseSubstack(input('SUBSTACK'), blocks, target, errors, variableMap), sourceBlockId};
    }
    if (block.opcode === 'control_if' || block.opcode === 'control_if_else') {
        const condition = expression(blocks, input('CONDITION'), variableMap);
        if (!condition) { errors.push(issue(block, target, 'if requires a supported condition.')); return null; }
        return {type: 'if', condition, body: parseSubstack(input('SUBSTACK'), blocks, target, errors, variableMap), elseBody: block.opcode === 'control_if_else' ? parseSubstack(input('SUBSTACK2'), blocks, target, errors, variableMap) : undefined, sourceBlockId};
    }
    return parseStatement(block, input, target, errors, variableMap, blocks);
}

function firstUnsupportedReporter(blocks, block, visited = new Set()) {
    if (!block || typeof block !== 'object' || Array.isArray(block) || visited.has(block.id)) return undefined;
    visited.add(block.id);
    const supported = new Set(['math_number', 'math_positive_number', 'math_whole_number', 'data_variable', 'operator_add', 'operator_subtract', 'operator_multiply', 'operator_divide', 'operator_mod', 'operator_equals', 'operator_lt', 'operator_gt', 'operator_and', 'operator_or', 'operator_not', 'uiapduino_neoGetColor', 'uiapduino_digitalRead', 'uiapduino_analogRead', 'uiapduino_analogA0', 'uiapduino_analogA1', 'uiapduino_analogA2', 'uiapduino_analogA3', 'uiapduino_distance']);
    if (!supported.has(block.opcode) && !block.opcode?.startsWith(`${extensionPrefix}menu_`)) return block;
    for (const input of Object.values(block.inputs || {})) {
        const child = readInput(blocks, '', input);
        const unsupported = firstUnsupportedReporter(blocks, child, visited);
        if (unsupported) return unsupported;
    }
    return undefined;
}

function parseStatement(block, input, target, errors, variableMap = new Map(), blocks = {}) {
    if (block.opcode === 'data_setvariableto' || block.opcode === 'data_changevariableby') {
        const id = variableFieldId(block);
        const variable = variableMap.get(String(id));
        const value = expression(blocks, input('VALUE'), variableMap);
        if (!variable) {
            errors.push(issue(block, target, `Variable ID ${String(id)} is missing from target/Stage variable metadata (${[...variableMap.keys()].join(', ')}).`));
            return null;
        }
        if (!value || value.valueType !== 'number') {
            const rawValue = block.inputs?.VALUE;
            const reporter = firstUnsupportedReporter(blocks, input('VALUE'));
            const detail = reporter ? `Unsupported nested reporter ${reporter.opcode} (${reporter.id}).` : describeWaitInput(rawValue, input('VALUE'));
            errors.push(issue(block, target, `Variable ${String(id)} assignment requires a supported numeric value expression. ${detail}`));
            return null;
        }
        return {type: block.opcode === 'data_setvariableto' ? 'setVariable' : 'changeVariable', variableId: id, value, sourceBlockId: block.id};
    }
    const opcode = block.opcode?.startsWith(extensionPrefix) ? block.opcode.slice(extensionPrefix.length) : block.opcode;
    const numeric = name => {
        const raw = input(name);
        const parsed = literal(raw);
        if (typeof parsed === 'number') return parsed;
        return expression(blocks, raw, variableMap);
    };
    if (standaloneExtensionOpcodes.has(opcode) && !['pinMode', 'digitalWrite', 'analogWrite', 'servo'].includes(opcode)) {
        const fail = reason => { errors.push(issue(block, target, reason)); return null; };
        if (opcode === 'neoBegin') {
            const count = numeric('COUNT');
            const brightness = numeric('BRIGHTNESS');
            if (!Number.isInteger(count) || count < 1 || count > 64) return fail('NeoPixel数は1〜64の整数リテラルにしてください。');
            if (!Number.isInteger(brightness) || brightness < 0 || brightness > 100) return fail('NeoPixel明るさは0〜100の整数リテラルにしてください。');
            return {type: 'neoBegin', count, brightness, sourceBlockId: block.id};
        }
        if (opcode === 'servoConfig') {
            const freqHz = literal(input('FREQ')); const minUs = literal(input('MIN')); const maxUs = literal(input('MAX'));
            if (![freqHz, minUs, maxUs].every(Number.isInteger) || !servoPulseTimerCounts(freqHz, minUs) || !servoPulseTimerCounts(freqHz, maxUs)) return fail('Servo settings must convert to timer compare values 1 <= CCR <= ARR at the selected frequency.');
            return {type: 'servoConfig', freqHz, minUs, maxUs, sourceBlockId: block.id};
        }
        if (opcode === 'distanceConfig') {
            const echo = literal(input('ECHO')); const trig = literal(input('TRIG'));
            if (!Number.isInteger(echo) || !Number.isInteger(trig)) return fail('HC-SR04 Echo and Trig must be fixed integer D pin numbers.');
            if (!getDigitalPin(echo) || !getDigitalPin(trig) || echo === trig || echo === 8 || trig === 8) return fail(`Invalid HC-SR04 pin selection Echo D${String(echo)} / Trig D${String(trig)}; pins must be distinct, available D0..D12 and not D8.`);
            return {type: 'distanceConfig', echo, trig, sourceBlockId: block.id};
        }
        if (opcode === 'neoBrightness') {
            const brightness = numeric('BRIGHTNESS');
            if (!(typeof brightness === 'number' || brightness?.valueType === 'number')) return fail('NeoPixel brightness requires a numeric expression.');
            return {type: 'neoBrightness', brightness: typeof brightness === 'number' ? Math.min(100, Math.max(0, Math.round(brightness))) : brightness, sourceBlockId: block.id};
        }
        if (opcode === 'neoSetColor') {
            const parsedIndex = numeric('INDEX');
            const index = typeof parsedIndex === 'number' ? Math.round(parsedIndex) : parsedIndex;
            const rawColor = input('COLOR'); const color = colorLiteral(rawColor);
            const match = typeof color === 'string' && /^#?([0-9a-f]{6})$/i.exec(color.trim());
            const colorValue = match ? undefined : expression(blocks, rawColor, variableMap);
            if (!(typeof index === 'number' || index?.valueType === 'number')) return fail('NeoPixel index requires a numeric expression.');
            if (!match && colorValue?.valueType !== 'color') return fail('NeoPixel color must be a literal color or neoGetColor reporter.');
            if (!match) {
                const validation = validateExpression(colorValue, variableMap);
                if (!validation.valid) return fail(`NeoPixel color reporter expression is invalid at ${validation.path}: ${validation.message}`);
            }
            if (typeof index === 'number' && (!Number.isInteger(index) || index < 1 || index > 64)) return {type: 'neoSetColor', index: -1, rgb: [0, 0, 0], sourceBlockId: block.id};
            if (!match) return {type: 'neoSetColor', index: typeof index === 'number' ? index - 1 : index, color: colorValue, sourceBlockId: block.id};
            const hex = match[1];
            return {type: 'neoSetColor', index: typeof index === 'number' ? index - 1 : index, rgb: [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)], sourceBlockId: block.id};
        }
        if (opcode === 'neoSetRgb') {
            const index = numeric('INDEX');
            const rgb = ['R', 'G', 'B'].map(numeric);
            if (!(typeof index === 'number' || index?.valueType === 'number')) return fail('NeoPixel INDEX requires a numeric expression.');
            if (rgb.some(value => !(typeof value === 'number' || value?.valueType === 'number'))) return fail('NeoPixel RGB components require numeric expressions.');
            return {type: 'neoSetRgb', index: typeof index === 'number' ? Math.round(index) : index, rgb: rgb.map(value => typeof value === 'number' ? Math.min(255, Math.max(0, Math.round(value))) : value), sourceBlockId: block.id};
        }
        if (opcode === 'neoSeen') {
            const readMenu = key => { const value = input(key); if (!value || Array.isArray(value) || !value.opcode?.startsWith('uiapduino_menu_')) return undefined; const field = Object.values(value.fields || {})[0]; return String(Array.isArray(field) ? field[0] : field?.value ?? '').toUpperCase(); };
            const seenR = readMenu('SEEN_R'); const seenG = readMenu('SEEN_G');
            const orders = {'R,G': 0, 'B,G': 1, 'G,R': 2, 'R,B': 3, 'G,B': 4, 'B,R': 5};
            const order = orders[[seenR, seenG].join(',')];
            if (order === undefined) return fail('NeoPixel color order requires two distinct fixed R/G/B menu values.');
            return {type: 'neoSeen', order, sourceBlockId: block.id};
        }
        if (opcode === 'neoSetHsv') {
            const index = numeric('INDEX');
            const hsv = ['H', 'S', 'V'].map(numeric);
            if (!(typeof index === 'number' || index?.valueType === 'number') || hsv.some(value => !(typeof value === 'number' || value?.valueType === 'number'))) return fail('NeoPixel INDEX/H/S/V require numeric expressions.');
            return {type: 'neoSetHsv', index: typeof index === 'number' ? Math.round(index) : index, hsv: hsv.map((value, i) => typeof value === 'number' ? (i === 0 ? ((Math.round(value) % 100) + 100) % 100 : Math.min(100, Math.max(0, Math.round(value)))) : value), sourceBlockId: block.id};
        }
        if (opcode === 'neoSetRange') {
            const index = numeric('INDEX'); const count = numeric('COUNT');
            const rawColor = input('COLOR'); const color = colorLiteral(rawColor);
            const match = typeof color === 'string' && /^#?([0-9a-f]{6})$/i.exec(color.trim());
            const colorValue = match ? undefined : expression(blocks, rawColor, variableMap);
            if (!(typeof index === 'number' || index?.valueType === 'number') || !(typeof count === 'number' || count?.valueType === 'number')) return fail('NeoPixel INDEX and COUNT require numeric expressions.');
            if (!match && colorValue?.valueType !== 'color') return fail('NeoPixel range color must be a literal color or neoGetColor reporter.');
            const values = {index: typeof index === 'number' ? Math.round(index) : index, count: typeof count === 'number' ? Math.max(0, Math.round(count)) : count, sourceBlockId: block.id};
            if (!match) return {type: 'neoSetRange', ...values, color: colorValue};
            const hex = match[1]; return {type: 'neoSetRange', ...values, rgb: [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)]};
        }
        if (opcode === 'neoDim') {
            const percent = numeric('PERCENT');
            if (!(typeof percent === 'number' || percent?.valueType === 'number')) return fail('NeoPixel PERCENT requires a numeric expression.');
            return {type: 'neoDim', percent: typeof percent === 'number' ? Math.min(100, Math.max(0, Math.round(percent))) : percent, sourceBlockId: block.id};
        }
        if (opcode === 'neoFill') {
            const rawColor = input('COLOR'); const color = colorLiteral(rawColor);
            const match = typeof color === 'string' && /^#?([0-9a-f]{6})$/i.exec(color.trim());
            const colorValue = match ? undefined : expression(blocks, rawColor, variableMap);
            if (!match && colorValue?.valueType !== 'color') return fail('NeoPixel fill color must be a literal color or neoGetColor reporter.');
            if (!match) return {type: 'neoFill', color: colorValue, sourceBlockId: block.id};
            const hex = match[1]; return {type: 'neoFill', rgb: [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)], sourceBlockId: block.id};
        }
        if (opcode === 'neoShow' || opcode === 'neoClear') return {type: opcode, sourceBlockId: block.id};
        const key = opcode === 'neoRainbow' ? 'OFFSET' : 'STEP';
        const raw = input(key);
        const value = numeric(key);
        if (!(typeof value === 'number' || value?.valueType === 'number')) return fail(`NeoPixel ${key} requires a numeric expression.`);
        const normalized = opcode === 'neoRainbow' && typeof value === 'number' ? ((Math.round(value * 1536 / 100) % 1536) + 1536) % 1536 : (opcode === 'neoShift' && typeof value === 'number' ? Math.round(value) : value);
        return {type: opcode, [opcode === 'neoRainbow' ? 'offset' : 'step']: normalized, sourceBlockId: block.id};
    }
    if (opcode === 'pinMode' || opcode === 'digitalWrite' || opcode === 'analogWrite' || opcode === 'servo') {
        const pin = literal(input('PIN')) ?? Number(fieldValue(block, 'PIN'));
        if (!Number.isInteger(pin) || !getDigitalPin(pin)) {
            errors.push(issue(block, target, `PIN must be a supported fixed GPIO number D0..D12; got D${String(pin)}. Reserved or dynamic pins are rejected.`));
            return null;
        }
        if (opcode === 'servo') {
            if (!getServoPin(pin)) {
                errors.push(issue(block, target, `Servo is available on D2, D5, A1/D0, A2/D6, and A3/D12 only; got D${pin}.`));
                return null;
            }
            const angle = expression(blocks, input('ANGLE'), variableMap);
            if (!angle || angle.valueType !== 'number') {
                const reporter = firstUnsupportedReporter(blocks, input('ANGLE'));
                errors.push(issue(reporter || block, target, reporter ? `Servo ANGLE has unsupported nested reporter ${reporter.opcode}.` : 'Servo ANGLE requires a supported numeric expression.'));
                return null;
            }
            return {type: 'servo', pin, angle, sourceBlockId: block.id};
        }
        if (opcode === 'pinMode') {
            const mode = literal(input('MODE')) ?? Number(fieldValue(block, 'MODE'));
            if (![0, 1, 2].includes(mode)) { errors.push(issue(block, target, `pinMode MODE must be 0, 1, or 2; got ${String(mode)}.`)); return null; }
            return {type: 'pinMode', pin, mode, sourceBlockId: block.id};
        }
        const rawValue = input('VALUE');
        const value = literal(rawValue) ?? expression(blocks, rawValue, variableMap) ?? Number(fieldValue(block, 'VALUE'));
        if (!(typeof value === 'number' && Number.isFinite(value)) && value?.valueType !== 'number') {
            const reporter = firstUnsupportedReporter(blocks, rawValue);
            errors.push(issue(reporter || block, target, reporter ? `Unsupported nested reporter ${reporter.opcode}.` : 'digitalWrite VALUE requires a supported numeric expression.'));
            return null;
        }
        if (typeof value === 'number' && (!Number.isInteger(value) || value < -2147483648 || value > 2147483647)) {
            errors.push(issue(block, target, 'digitalWrite VALUE must be a signed 32-bit integer or numeric expression.'));
            return null;
        }
        if (opcode === 'analogWrite' && !getPwmPin(pin)) { errors.push(issue(block, target, `PWM is available on D0, D2, D5, D6, D12 only; got D${pin}.`)); return null; }
        return {type: opcode === 'analogWrite' ? 'analogWrite' : 'digitalWrite', pin, value, sourceBlockId: block.id};
    }
    if (opcode === 'control_wait') {
        const rawDuration = block.inputs?.DURATION;
        const durationBlock = input('DURATION');
        const seconds = expression(blocks, durationBlock, variableMap);
        const durationLiteral = literal(durationBlock);
        if (durationLiteral !== undefined && (!Number.isFinite(durationLiteral) || durationLiteral < 0 || !Number.isSafeInteger(Math.round(durationLiteral * 1000)) || Math.round(durationLiteral * 1000) > MAX_WAIT_MILLISECONDS)) {
            errors.push(issue(block, target, `待ち時間は0以上で、ミリ秒に変換できる数値リテラルにしてください。（診断: ${describeWaitInput(rawDuration, durationBlock)}）`));
        }
        if (!seconds || seconds.valueType !== 'number') errors.push(issue(block, target, 'wait duration must be a supported numeric expression.'));
        return {type: 'wait', seconds: durationLiteral !== undefined ? durationLiteral : seconds, sourceBlockId: block.id};
    }
    if (opcode === 'control_wait_until') {
        const condition = expression(blocks, input('CONDITION'), variableMap);
        if (!condition) errors.push(issue(block, target, 'wait until requires a supported condition.'));
        return condition ? {type: 'waitUntil', condition, sourceBlockId: block.id} : null;
    }
    errors.push(issue(block, target, `未対応ブロック ${block.opcode} はネイティブコードへ変換できません。`));
    return null;
}
