import assert from 'node:assert/strict';
import test from 'node:test';
import {projectTargetsFromRuntime, scratchToIR} from './scratch-frontend.mjs';
import {generateC} from './c-generator.mjs';

function block(id, opcode, next = null, inputs = {}, fields = {}, topLevel = false) {
    return {id, opcode, next, inputs, fields, topLevel, parent: topLevel ? null : 'parent'};
}

function fixture() {
    return {
        name: 'Stage',
        blocks: {
            flag: block('flag', 'event_whenflagclicked', 'mode', {}, {}, true),
            mode: block('mode', 'uiapduino_pinMode', 'forever', {PIN: [1, 'pin'], MODE: [1, 'mode-value']}),
            pin: block('pin', 'math_number', null, {}, {NUM: ['2', null]}),
            'mode-value': block('mode-value', 'uiapduino_menu_MODE', null, {}, {MODE: ['1', null]}),
            forever: block('forever', 'control_forever', null, {SUBSTACK: [2, 'high']}),
            high: block('high', 'uiapduino_digitalWrite', 'wait-one', {PIN: [1, 'pin2'], VALUE: [1, 'high-value']}),
            pin2: block('pin2', 'math_number', null, {}, {NUM: ['2', null]}),
            'high-value': block('high-value', 'uiapduino_menu_LEVEL', null, {}, {LEVEL: ['1', null]}),
            'wait-one': block('wait-one', 'control_wait', 'low', {DURATION: [1, 'seconds-one']}),
            'seconds-one': block('seconds-one', 'math_number', null, {}, {NUM: ['1', null]}),
            low: block('low', 'uiapduino_digitalWrite', 'wait-two', {PIN: [1, 'pin3'], VALUE: [1, 'low-value']}),
            pin3: block('pin3', 'math_number', null, {}, {NUM: ['2', null]}),
            'low-value': block('low-value', 'uiapduino_menu_LEVEL', null, {}, {LEVEL: ['0', null]}),
            'wait-two': block('wait-two', 'control_wait', null, {DURATION: [1, 'seconds-two']}),
            'seconds-two': block('seconds-two', 'math_number', null, {}, {NUM: ['1', null]})
        }
    };
}

test('converts Scratch GPIO blink blocks to D2/PC0 C program', () => {
    const {ir, errors} = scratchToIR([fixture()]);
    assert.deepEqual(errors, []);
    const code = generateC(ir);
    assert.match(code, /RCC_APB2PCEN \|= \(1u << 4\)/);
    assert.match(code, /for \(;;\)/);
    assert.match(code, /uiap_d2_write\(1u\);[\s\S]*uiap_wait_seconds\(1u\);[\s\S]*uiap_d2_write\(0u\);[\s\S]*uiap_wait_seconds\(1u\);/);
    assert.match(code, /STK_CMPR = 1000u/);
    assert.match(code, /STK_CTLR = 0x9u/);
    assert.doesNotMatch(code, /8000000u|8000u/);
});

test('rejects unsupported extension blocks with block and sprite metadata', () => {
    const target = fixture();
    target.blocks['wait-two'].next = 'extra';
    target.blocks.extra = block('extra', 'uiapduino_neoSetRgb', null, {}, {}, false);
    const {errors} = scratchToIR([target]);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].blockId, 'extra');
    assert.equal(errors[0].opcode, 'uiapduino_neoSetRgb');
    assert.equal(errors[0].blockName, 'uiapduino_neoSetRgb');
    assert.equal(errors[0].target, 'Stage');
});

test('rejects non-D2 pin output', () => {
    const target = fixture();
    target.blocks['pin2'].fields.NUM[0] = '6';
    const {errors} = scratchToIR([target]);
    assert.ok(errors.some(error => error.blockId === 'high' && error.reason.includes('D2/PC0')));
});

test('reads menu literals embedded directly in extension block fields', () => {
    const target = fixture();
    target.blocks.mode.inputs.MODE = undefined;
    target.blocks.mode.fields.MODE = ['1', null];
    target.blocks.high.inputs.VALUE = undefined;
    target.blocks.high.fields.VALUE = ['1', null];
    target.blocks.low.inputs.VALUE = undefined;
    target.blocks.low.fields.VALUE = ['0', null];
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.match(generateC(ir), /uiap_d2_write\(1u\);/);
});

test('rejects projects without green-flag scripts', () => {
    const {errors} = scratchToIR([{name: 'Stage', blocks: {}}]);
    assert.ok(errors.some(error => error.blockId === '(project)'));
});

test('repeat nodes retain nesting in generated C', () => {
    const ir = {version: 1, scripts: [{event: 'greenFlag', body: [{type: 'repeat', count: 3, sourceBlockId: 'r-1', body: [{type: 'digitalWrite', pin: 2, value: 1}]}]}]};
    assert.match(generateC(ir), /for \(u32 repeat_r_1 = 0; repeat_r_1 < 3u;/);
});

test('generator rejects invalid pin mode in a hand-built IR', () => {
    const ir = {version: 1, scripts: [{event: 'greenFlag', body: [{type: 'pinMode', pin: 6, mode: 1}]}]};
    assert.throws(() => generateC(ir), /D2/);
});

test('reads active project scripts through Scratch Blocks accessors without _blocks', () => {
    const data = fixture().blocks;
    const target = {
        getName: () => 'Stage',
        blocks: {
            getScripts: () => ['flag'],
            getBlock: id => data[id]
        }
    };
    const [projectTarget] = projectTargetsFromRuntime({targets: [target]});
    assert.equal(projectTarget.name, 'Stage');
    assert.ok(projectTarget.blocks.flag);
    assert.ok(projectTarget.blocks['high-value']);
    const {errors} = scratchToIR([projectTarget]);
    assert.deepEqual(errors, []);
});

test('ignores loose extension controls while compiling green-flag scripts', () => {
    const target = fixture();
    target.blocks.openBuild = block('open-build', 'uiapduino_openStandaloneBuild', null, {}, {}, true);
    target.blocks.flash = block('flash', 'uiapduino_flashSketch', null, {}, {}, true);
    target.blocks.connect = block('connect', 'uiapduino_connect', null, {}, {}, true);
    target.blocks.status = block('status', 'uiapduino_flashStatus', null, {}, {}, true);
    const {errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
});

test('rejects executable event hats other than the green flag', () => {
    const target = fixture();
    target.blocks.key = block('key', 'event_whenkeypressed', 'key-output', {}, {}, true);
    target.blocks['key-output'] = block('key-output', 'uiapduino_digitalWrite', null, {}, {}, false);
    const {errors} = scratchToIR([target]);
    assert.ok(errors.some(error => error.blockId === 'key' && error.reason.includes('緑の旗')));
});

test('reads inline Scratch numeric literal shadows from live VM input arrays', () => {
    const target = fixture();
    target.blocks['wait-one'].inputs.DURATION = [4, '1'];
    target.blocks['wait-two'].inputs.DURATION = [4, '1'];
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.match(generateC(ir), /uiap_wait_seconds\(1u\);/);
});

test('reads math_positive_number shadows used by Scratch wait blocks', () => {
    const target = fixture();
    target.blocks['seconds-one'].opcode = 'math_positive_number';
    target.blocks['seconds-two'].opcode = 'math_positive_number';
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.match(generateC(ir), /uiap_wait_seconds\(1u\);/);
});
