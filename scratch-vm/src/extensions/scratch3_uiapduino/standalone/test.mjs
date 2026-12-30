import assert from 'node:assert/strict';
import test from 'node:test';
import {projectTargetsFromRuntime, scratchToIR} from './scratch-frontend.mjs';
import {generateC} from './c-generator.mjs';
import {standaloneExtensionOpcodes} from './block-support.mjs';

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
    assert.match(code, /STK_CMPR = 3000u/);
    assert.match(code, /STK_CTLR = 0x9u/);
    assert.doesNotMatch(code, /8000000u|8000u/);
});

test('rejects unsupported extension blocks with block and sprite metadata', () => {
    const target = fixture();
    target.blocks['wait-two'].next = 'extra';
    target.blocks.extra = block('extra', 'uiapduino_neoSetHsv', null, {}, {}, false);
    const {errors} = scratchToIR([target]);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].blockId, 'extra');
    assert.equal(errors[0].opcode, 'uiapduino_neoSetHsv');
    assert.equal(errors[0].blockName, 'uiapduino_neoSetHsv');
    assert.equal(errors[0].target, 'Stage');
});

test('accepts other GPIO and rejects reserved USB pins', () => {
    const target = fixture();
    target.blocks['pin2'].fields.NUM[0] = '6';
    assert.deepEqual(scratchToIR([target]).errors, []);
    target.blocks['pin2'].fields.NUM[0] = '13';
    assert.ok(scratchToIR([target]).errors.some(error => error.blockId === 'high'));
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

test('repeat count limit is enforced by frontend and generator', () => {
    const target = {name: 'Stage', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'repeat', {}, {}, true),
        repeat: block('repeat', 'control_repeat', null, {TIMES: [1, 'count'], SUBSTACK: [2, 'write']}),
        count: block('count', 'math_number', null, {}, {NUM: ['1000001', null]}),
        write: block('write', 'uiapduino_digitalWrite', null, {PIN: [4, '2'], VALUE: [4, '1']})
    }};
    assert.ok(scratchToIR([target]).errors.some(error => error.blockId === 'repeat'));
    assert.throws(() => generateC({version: 1, scripts: [{event: 'greenFlag', body: [{type: 'repeat', count: 1000001, sourceBlockId: 'repeat', body: []}]}]}), /Repeat count out of range/);
});

test('repeat until and wait until preserve live condition evaluation', () => {
    const target = {name: 'Stage', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'until', {}, {}, true),
        until: block('until', 'control_repeat_until', 'wait-until', {CONDITION: [2, 'condition'], SUBSTACK: [2, 'write']}),
        'wait-until': block('wait-until', 'control_wait_until', null, {CONDITION: [2, 'condition']}),
        condition: block('condition', 'operator_gt', null, {OPERAND1: [1, 'one'], OPERAND2: [1, 'zero']}),
        one: block('one', 'math_number', null, {}, {NUM: ['1', null]}),
        zero: block('zero', 'math_number', null, {}, {NUM: ['0', null]}),
        write: block('write', 'uiapduino_digitalWrite', null, {PIN: [4, '2'], VALUE: [4, '1']})
    }};
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.deepEqual(ir.scripts[0].body.map(node => node.type), ['repeatUntil', 'waitUntil']);
    const code = generateC(ir);
    assert.match(code, /while \(!\(\(\(1\) > \(0\)\)\)\)/);
    assert.match(code, /uiap_wait_milliseconds\(33u\)/);
});

test('generator rejects invalid pin mode in a hand-built IR', () => {
    const ir = {version: 2, variables: [], scripts: [{event: 'greenFlag', body: [{type: 'pinMode', pin: 18, mode: 1, sourceBlockId: 'bad'}]}]};
    assert.throws(() => generateC(ir), /Invalid IR/);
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

test('shared support registry contains exactly the standalone extension statement opcodes', () => {
    assert.deepEqual([...standaloneExtensionOpcodes].sort(), [
        'analogA0', 'analogA1', 'analogA2', 'analogA3', 'analogRead', 'analogWrite', 'digitalRead', 'digitalWrite', 'distance', 'distanceConfig', 'neoBatch', 'neoBegin', 'neoBrightness', 'neoClear', 'neoDim', 'neoFill', 'neoGetColor', 'neoRainbow', 'neoSeen', 'neoSetColor', 'neoSetHsv', 'neoSetRange', 'neoSetRgb', 'neoShift', 'neoShow', 'pinMode', 'servo', 'servoConfig'
    ]);
});

test('frontend lowers servo settings, silkscreen pin menu, ADC angle expression, and nested distance reporter', () => {
    const target = {name: 'Stage', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'servo-config', {}, {}, true),
        'servo-config': block('servo-config', 'uiapduino_servoConfig', 'distance-config', {FREQ: [4, '50'], MIN: [4, '500'], MAX: [4, '2270']}),
        'distance-config': block('distance-config', 'uiapduino_distanceConfig', 'servo', {ECHO: [4, '3'], TRIG: [4, '4']}),
        servo: block('servo', 'uiapduino_servo', 'wait-until', {PIN: [1, 'servo-pin'], ANGLE: [2, 'adc-angle']}),
        'servo-pin': block('servo-pin', 'uiapduino_menu_SERVO_PIN', null, {}, {PIN: ['0', null]}),
        'adc-angle': block('adc-angle', 'uiapduino_analogA0'),
        'wait-until': block('wait-until', 'control_wait_until', null, {CONDITION: [2, 'condition']}),
        condition: block('condition', 'operator_gt', null, {OPERAND1: [2, 'distance'], OPERAND2: [4, '10']}),
        distance: block('distance', 'uiapduino_distance')
    }};
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.deepEqual(ir.scripts[0].body.map(node => node.type), ['servoConfig', 'distanceConfig', 'servo', 'waitUntil']);
    assert.equal(ir.scripts[0].body[2].pin, 0);
    assert.equal(ir.scripts[0].body[2].angle.type, 'analogRead');
    assert.equal(ir.scripts[0].body[3].condition.left.type, 'distanceRead');
    const code = generateC(ir);
    assert.match(code, /uiap_servo_config\(50u,500u,2270u\)/);
    assert.match(code, /uiap_distance_config\(3u,4u\)/);
    assert.match(code, /uiap_servo_write\(0u,uiap_adc_read\(0u\)\)/);
    assert.match(code, /while \(!\(/);
});

test('servo frontend diagnostics preserve source block metadata for unsupported pins and nested reporters', () => {
    const unsupportedPin = {name: 'Stage', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'servo', {}, {}, true),
        servo: {...block('servo', 'uiapduino_servo', null, {ANGLE: [1, 'angle']}, {PIN: ['3', null]}), name: 'set servo pin'},
        angle: block('angle', 'math_number', null, {}, {NUM: ['90', null]})
    }};
    const pinResult = scratchToIR([unsupportedPin]);
    assert.equal(pinResult.errors.length, 1);
    assert.deepEqual(Object.keys(pinResult.errors[0]).sort(), ['blockId', 'blockName', 'opcode', 'reason', 'target']);
    assert.equal(pinResult.errors[0].blockId, 'servo');
    assert.equal(pinResult.errors[0].blockName, 'set servo pin');
    assert.equal(pinResult.errors[0].opcode, 'uiapduino_servo');
    assert.equal(pinResult.errors[0].target, 'Stage');
    assert.match(pinResult.errors[0].reason, /available on D2/);

    const nestedReporter = {name: 'Sprite1', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'servo', {}, {}, true),
        servo: block('servo', 'uiapduino_servo', null, {ANGLE: [1, 'random']}, {PIN: ['5', null]}),
        random: {...block('random', 'operator_random', null, {FROM: [1, 'from'], TO: [1, 'to']}), name: 'random number'},
        from: block('from', 'math_number', null, {}, {NUM: ['1', null]}),
        to: block('to', 'math_number', null, {}, {NUM: ['10', null]})
    }};
    const reporterResult = scratchToIR([nestedReporter]);
    assert.equal(reporterResult.errors.length, 1);
    assert.equal(reporterResult.errors[0].blockId, 'random');
    assert.equal(reporterResult.errors[0].blockName, 'random number');
    assert.equal(reporterResult.errors[0].opcode, 'operator_random');
    assert.equal(reporterResult.errors[0].target, 'Sprite1');
    assert.match(reporterResult.errors[0].reason, /unsupported nested reporter operator_random/);
});

test('servo frontend rejects settings whose timer compare quantizes outside C-compatible bounds', () => {
    for (const [freq, min, max] of [[1, 1, 500000], [1, 500000, 999999], [500, 1, 2000], [441, 500, 2267]]) {
        const target = {name: 'Stage', blocks: {
            flag: block('flag', 'event_whenflagclicked', 'config', {}, {}, true),
            config: block('config', 'uiapduino_servoConfig', null, {FREQ: [4, String(freq)], MIN: [4, String(min)], MAX: [4, String(max)]})
        }};
        const {errors} = scratchToIR([target]);
        assert.equal(errors.length, 1, `${freq} Hz ${min}..${max} us should be rejected`);
        assert.equal(errors[0].blockId, 'config');
        assert.match(errors[0].reason, /CCR/);
    }
    const accepted = {name: 'Stage', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'config', {}, {}, true),
        config: block('config', 'uiapduino_servoConfig', null, {FREQ: [4, '441'], MIN: [4, '500'], MAX: [4, '2266']})
    }};
    assert.deepEqual(scratchToIR([accepted]).errors, []);
});

test('reports missing block input and nested next references with source metadata', () => {
    const target = fixture();
    target.blocks.high.inputs.VALUE = [1, 'missing-reporter'];
    target.blocks['wait-two'].next = 'missing-next';
    const {errors} = scratchToIR([target]);
    assert.ok(errors.some(error => error.blockId === 'high' && error.reason.includes('missing-reporter')));
    assert.ok(errors.some(error => error.blockId === 'missing-next' && error.reason.includes('wait-two')));
});

test('reads live Scratch block field objects and inline numeric shadow arrays', () => {
    const target = {name: 'Sprite1', variables: {scoreId: {id: 'scoreId', name: 'score', type: '', value: 0}}, blocks: {
        flag: block('flag', 'event_whenflagclicked', 'set', {}, {}, true),
        set: block('set', 'data_setvariableto', 'repeat', {VALUE: [3, null, [10, '5']]}, {VARIABLE: {name: 'VARIABLE', value: 'score', id: 'scoreId'}}),
        repeat: block('repeat', 'control_repeat', null, {TIMES: [3, null, [10, '3']], SUBSTACK: [2, 'wait'] }),
        wait: block('wait', 'control_wait', null, {DURATION: [3, null, [10, '0.25']]})
    }};
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.equal(ir.scripts[0].body[0].variableId, 'scoreId');
    assert.equal(ir.scripts[0].body[0].value.value, 5);
    assert.equal(ir.scripts[0].body[1].count.value, 3);
    assert.equal(ir.scripts[0].body[1].body[0].seconds, 0.25);
});

test('rejects serial event beside green flag and multiple green flags', () => {
    const target = fixture();
    target.blocks.serial = block('serial', 'uiapduino_whenSerialReceived', null, {}, {}, true);
    const serialErrors = scratchToIR([target]).errors;
    assert.ok(serialErrors.some(error => error.blockId === 'serial' && error.target === 'Stage' && error.opcode === 'uiapduino_whenSerialReceived'));
    target.blocks.serial.opcode = 'event_whenflagclicked';
    const multipleErrors = scratchToIR([target]).errors;
    assert.ok(multipleErrors.some(error => error.opcode === '(multiple-scripts)'));
});

test('rejects nested unsupported reporters and custom block calls with diagnostics', () => {
    const target = fixture();
    target.blocks.high.inputs.VALUE = [1, 'unsupported-reporter'];
    target.blocks['unsupported-reporter'] = block('unsupported-reporter', 'operator_random', null, {}, {}, false);
    target.blocks['wait-two'].next = 'custom-call';
    target.blocks['custom-call'] = block('custom-call', 'procedures_call', null, {}, {mutation: ['{}', null]});
    const {errors} = scratchToIR([target]);
    assert.ok(errors.some(error => error.blockId === 'unsupported-reporter' && error.opcode === 'operator_random'));
    assert.ok(errors.some(error => error.blockId === 'custom-call' && error.opcode === 'procedures_call'));
});

test('reads inline Scratch numeric literal shadows from live VM input arrays', () => {
    const target = fixture();
    target.blocks['wait-one'].inputs.DURATION = [4, '1'];
    target.blocks['wait-two'].inputs.DURATION = [4, '1'];
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.match(generateC(ir), /uiap_wait_seconds\(1u\);/);
});

test('prefers connected arithmetic and variable reporters over their shadows', () => {
    const target = {
        name: 'Sprite1',
        variables: {scoreId: {id: 'scoreId', name: 'score', type: '', value: 4}},
        blocks: {
            flag: block('flag', 'event_whenflagclicked', 'set', {}, {}, true),
            set: block('set', 'data_setvariableto', 'set-variable', {VALUE: [3, 'sum', [4, '0']]}, {VARIABLE: ['score', 'scoreId']}),
            sum: block('sum', 'operator_add', null, {NUM1: [1, 'two', [4, '0']], NUM2: [4, '3']}),
            two: block('two', 'math_number', null, {}, {NUM: ['2', null]}),
            'set-variable': block('set-variable', 'data_setvariableto', null, {VALUE: {block: 'score-ref', shadow: 'zero-shadow'}}, {VARIABLE: ['score', 'scoreId']}),
            'zero-shadow': block('zero-shadow', 'math_number', null, {}, {NUM: ['0', null]}),
            'score-ref': block('score-ref', 'data_variable', null, {}, {VARIABLE: ['score', 'scoreId']})
        }
    };
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.equal(ir.scripts[0].body[0].value.type, 'binary');
    assert.equal(ir.scripts[0].body[0].value.left.value, 2);
    assert.equal(ir.scripts[0].body[0].value.right.value, 3);
    assert.equal(ir.scripts[0].body[1].value.type, 'variable');
    assert.equal(ir.scripts[0].body[1].value.variableId, 'scoreId');
});

test('uses project JSON and live VM shadow-only values when no block is connected', () => {
    const target = {
        name: 'Sprite1',
        variables: {scoreId: {id: 'scoreId', name: 'score', type: '', value: 0}},
        blocks: {
            flag: block('flag', 'event_whenflagclicked', 'set', {}, {}, true),
            set: block('set', 'data_setvariableto', 'wait', {VALUE: [3, null, 'number-shadow']}, {VARIABLE: ['score', 'scoreId']}),
            'number-shadow': block('number-shadow', 'math_whole_number', null, {}, {NUM: ['7', null]}),
            wait: block('wait', 'control_wait', null, {DURATION: [3, null, [10, '0.25']]})
        }
    };
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.equal(ir.scripts[0].body[0].value.value, 7);
    assert.equal(ir.scripts[0].body[1].seconds, 0.25);
});

test('does not fall back to a shadow when a connected Scratch block ID is missing', () => {
    const target = {
        name: 'Sprite1',
        variables: {scoreId: {id: 'scoreId', name: 'score', type: '', value: 0}},
        blocks: {
            flag: block('flag', 'event_whenflagclicked', 'set', {}, {}, true),
            set: block('set', 'data_setvariableto', null, {VALUE: [3, 'missing-expression', [4, '0']]}, {VARIABLE: ['score', 'scoreId']})
        }
    };
    const {ir, errors} = scratchToIR([target]);
    assert.ok(errors.some(error => error.reason.includes('missing-expression')));
    assert.equal(ir.scripts[0].body.length, 0);
});

test('does not hide an unsupported connected reporter behind a valid shadow', () => {
    const target = {
        name: 'Sprite1',
        variables: {scoreId: {id: 'scoreId', name: 'score', type: '', value: 0}},
        blocks: {
            flag: block('flag', 'event_whenflagclicked', 'set', {}, {}, true),
            set: block('set', 'data_setvariableto', null, {VALUE: [3, 'unsupported', [4, '0']]}, {VARIABLE: ['score', 'scoreId']}),
            unsupported: block('unsupported', 'operator_random', null, {}, {}, false)
        }
    };
    const {ir, errors} = scratchToIR([target]);
    assert.ok(errors.some(error => error.blockId === 'set' && error.reason.includes('operator_random (unsupported)')));
    assert.equal(ir.scripts[0].body.length, 0);
});

test('reads inline Scratch variable reporters in assignments and repeat counts by variable ID', () => {
    const target = {
        name: 'Sprite1',
        variables: {scoreId: {id: 'scoreId', name: 'score', type: '', value: 6}},
        blocks: {
            flag: block('flag', 'event_whenflagclicked', 'set', {}, {}, true),
            set: block('set', 'data_setvariableto', 'repeat', {VALUE: [12, 'score', 'scoreId']}, {VARIABLE: ['score', 'scoreId']}),
            repeat: block('repeat', 'control_repeat', null, {TIMES: [12, 'score', 'scoreId']})
        }
    };
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.equal(ir.scripts[0].body[0].value.type, 'variable');
    assert.equal(ir.scripts[0].body[0].value.variableId, 'scoreId');
    assert.equal(ir.scripts[0].body[1].count.type, 'variable');
    assert.equal(ir.scripts[0].body[1].count.variableId, 'scoreId');
});

test('accepts numeric text shadows for numeric inputs and diagnoses ordinary text', () => {
    const target = {
        name: 'Sprite1',
        variables: {scoreId: {id: 'scoreId', name: 'score', type: '', value: 0}},
        blocks: {
            flag: block('flag', 'event_whenflagclicked', 'set', {}, {}, true),
            set: block('set', 'data_setvariableto', null, {VALUE: [1, 'numeric-text']}, {VARIABLE: ['score', 'scoreId']}),
            'numeric-text': block('numeric-text', 'text', null, {}, {TEXT: ['42', null]})
        }
    };
    const compiled = scratchToIR([target]);
    assert.deepEqual(compiled.errors, []);
    assert.equal(compiled.ir.scripts[0].body[0].value.value, 42);

    target.blocks['numeric-text'].fields.TEXT[0] = 'not a number';
    const rejected = scratchToIR([target]).errors;
    assert.ok(rejected.some(error => error.blockId === 'set' && error.reason.includes('Unsupported nested reporter text')));
});

test('reads math_positive_number shadows used by Scratch wait blocks', () => {
    const target = fixture();
    target.blocks['seconds-one'].opcode = 'math_positive_number';
    target.blocks['seconds-two'].opcode = 'math_positive_number';
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.match(generateC(ir), /uiap_wait_seconds\(1u\);/);
});

test('reads Scratch math_whole_number shadows used for repeat counts', () => {
    const target = {
        name: 'Sprite1',
        blocks: {
            flag: block('flag', 'event_whenflagclicked', 'repeat', {}, {}, true),
            repeat: block('repeat', 'control_repeat', null, {TIMES: [1, 'count'], SUBSTACK: [2, 'wait']}),
            count: block('count', 'math_whole_number', null, {}, {NUM: ['3', null]}),
            wait: block('wait', 'control_wait', null, {DURATION: [4, '1']})
        }
    };
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.equal(ir.scripts[0].body[0].count.value, 3);
});

test('compiles variable assignment and nested arithmetic by variable ID and target scope', () => {
    const target = {
        name: 'Sprite1',
        variables: {
            localScore: {id: 'localScore', name: 'score', type: '', value: 4}
        },
        blocks: {
            flag: block('flag', 'event_whenflagclicked', 'set', {}, {}, true),
            set: block('set', 'data_setvariableto', 'change', {VALUE: [1, 'sum']}, {VARIABLE: ['score', 'localScore']}),
            change: block('change', 'data_changevariableby', 'repeat', {VALUE: [1, 'one']}, {VARIABLE: ['score', 'localScore']}),
            repeat: block('repeat', 'control_repeat', null, {TIMES: [1, 'global-ref'], SUBSTACK: [2, 'wait']}),
            wait: block('wait', 'control_wait', null, {DURATION: [1, 'local-ref']}),
            sum: block('sum', 'operator_add', null, {NUM1: [1, 'local-ref'], NUM2: [1, 'scaled']}),
            'local-ref': block('local-ref', 'data_variable', null, {}, {VARIABLE: ['score', 'localScore']}),
            scaled: block('scaled', 'operator_multiply', null, {NUM1: [1, 'global-ref'], NUM2: [1, 'two']}),
            'global-ref': block('global-ref', 'data_variable', null, {}, {VARIABLE: ['score', 'globalScore']}),
            two: block('two', 'math_number', null, {}, {NUM: ['2', null]}),
            one: block('one', 'math_number', null, {}, {NUM: ['1', null]})
        }
    };
    const stage = {name: 'Stage', isStage: true, variables: {globalScore: {id: 'globalScore', name: 'score', type: '', value: 9}}, blocks: {}};
    const {ir, errors} = scratchToIR([stage, target]);
    assert.deepEqual(errors, []);
    assert.equal(ir.version, 2);
    assert.equal(ir.variables.length, 2);
    assert.notEqual(ir.variables[0].cName, ir.variables[1].cName);
    assert.equal(ir.variables.find(variable => variable.id === 'globalScore').scope, 'stage');
    assert.equal(ir.variables.find(variable => variable.id === 'localScore').scope, 'Sprite1');
    assert.match(generateC(ir), /v_6c_6f_63_61_6c_53_63_6f_72_65 = 4;/);
    assert.equal(ir.scripts[0].body[0].value.type, 'binary');
    const code = generateC(ir);
    assert.match(code, /v_6c_6f_63_61_6c_53_63_6f_72_65 = uiap_i32_add\(v_6c_6f_63_61_6c_53_63_6f_72_65, uiap_i32_mul\(v_67_6c_6f_62_61_6c_53_63_6f_72_65/);
    assert.match(code, /v_6c_6f_63_61_6c_53_63_6f_72_65 = uiap_i32_add/);
    assert.match(code, /int repeat_repeat_count = v_67_6c_6f_62_61_6c_53_63_6f_72_65/);
    assert.equal((code.match(/int repeat_repeat_count =/g) || []).length, 1);
    assert.match(code, /wait_seconds = v_6c_6f_63_61_6c_53_63_6f_72_65/);
});

test('converts the six NeoPixel sample blocks to native IR and C', () => {
    const target = {
        name: 'Sprite1',
        blocks: {
            flag: block('flag', 'event_whenflagclicked', 'begin', {}, {}, true),
            begin: block('begin', 'uiapduino_neoBegin', 'fill', {COUNT: [1, 'count'], BRIGHTNESS: [1, 'brightness']}),
            count: block('count', 'math_number', null, {}, {NUM: ['5', null]}),
            brightness: block('brightness', 'math_number', null, {}, {NUM: ['10', null]}),
            fill: block('fill', 'uiapduino_neoFill', 'show', {COLOR: [1, 'color']}),
            color: block('color', 'colour_picker', null, {}, {COLOUR: ['#ff0000', null]}),
            show: block('show', 'uiapduino_neoShow', 'clear'),
            clear: block('clear', 'uiapduino_neoClear', 'rainbow'),
            rainbow: block('rainbow', 'uiapduino_neoRainbow', 'forever', {OFFSET: [1, 'offset']}),
            offset: block('offset', 'math_number', null, {}, {NUM: ['0', null]}),
            forever: block('forever', 'control_forever', null, {SUBSTACK: [2, 'shift']}),
            shift: block('shift', 'uiapduino_neoShift', null, {STEP: [1, 'step']}),
            step: block('step', 'math_number', null, {}, {NUM: ['-1', null]})
        }
    };
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.deepEqual(ir.scripts[0].body.map(node => node.type), ['neoBegin', 'neoFill', 'neoShow', 'neoClear', 'neoRainbow', 'forever']);
    assert.equal(ir.scripts[0].body[5].body[0].step, -1);
    const code = generateC(ir);
    assert.match(code, /neo_begin\(5u, 10u\)/);
    assert.match(code, /neo_fill\(255u, 0u, 0u\)/);
    assert.match(code, /neo_show\(\)/);
    assert.match(code, /neo_clear\(\)/);
    assert.match(code, /neo_rainbow\(0u\)/);
    assert.match(code, /neo_shift\(-1\)/);
    assert.match(code, /GPIOC_CFGLR.*PC6/);
    assert.match(code, /RCC_CFGR0.*24 MHz/);
    assert.match(code, /SPI1_CTLR1.*6 MHz, 16-bit/);
    assert.match(code, /#define SPI1_DATAR REG16/);
    assert.match(code, /T1H=6 clocks/);
    assert.match(code, /park PC6 low while idle/);
    assert.doesNotMatch(code, /DMA_CFGR3/);
    assert.match(code, /csrrci %0, mstatus, 8/);
    assert.match(code, /if \(irq_state\) __asm__ volatile/);
});

test('converts NeoPixel brightness and one-based individual color blocks', () => {
    const target = {name: 'Sprite1', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'begin', {}, {}, true),
        begin: block('begin', 'uiapduino_neoBegin', 'brightness-set', {COUNT: [1, 'count'], BRIGHTNESS: [1, 'initial-brightness']}),
        count: block('count', 'math_number', null, {}, {NUM: ['5', null]}),
        'initial-brightness': block('initial-brightness', 'math_number', null, {}, {NUM: ['100', null]}),
        'brightness-set': block('brightness-set', 'uiapduino_neoBrightness', 'pixel', {BRIGHTNESS: [1, 'brightness']}),
        brightness: block('brightness', 'math_number', null, {}, {NUM: ['10', null]}),
        pixel: block('pixel', 'uiapduino_neoSetColor', null, {INDEX: [1, 'index'], COLOR: [1, 'color']}),
        index: block('index', 'math_number', null, {}, {NUM: ['5', null]}),
        color: block('color', 'colour_picker', null, {}, {COLOUR: ['#123456', null]})
    }};
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.deepEqual(ir.scripts[0].body.map(node => node.type), ['neoBegin', 'neoBrightness', 'neoSetColor']);
    assert.deepEqual(ir.scripts[0].body[2], {type: 'neoSetColor', index: 4, rgb: [0x12, 0x34, 0x56], sourceBlockId: 'pixel'});
    const code = generateC(ir);
    assert.match(code, /neo_set_brightness\(10u\); neo_auto_show\(\);/);
    assert.match(code, /neo_set_rgb\(5, 18, 52, 86\);/);
});

test('out-of-range static NeoPixel pixel indexes safely become no-ops', () => {
    const target = {name: 'Sprite1', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'pixel', {}, {}, true),
        pixel: block('pixel', 'uiapduino_neoSetColor', null, {INDEX: [1, 'index'], COLOR: [1, 'color']}),
        index: block('index', 'math_number', null, {}, {NUM: ['0', null]}),
        color: block('color', 'colour_picker', null, {}, {COLOUR: ['#123456', null]})
    }};
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.equal(ir.scripts[0].body[0].index, -1);
    assert.doesNotMatch(generateC(ir), /neo_set_pixel\(4294967295u/);
});

test('out-of-range neoSetColor validates every nested neoGetColor index expression before no-op lowering', () => {
    const makeProject = (indexInput, extraBlocks = {}) => ({name: 'Sprite1', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'set', {}, {}, true),
        set: block('set', 'uiapduino_neoSetColor', null, {INDEX: [4, '0'], COLOR: [1, 'get']}),
        get: block('get', 'uiapduino_neoGetColor', null, {INDEX: indexInput}),
        ...extraBlocks
    }});
    const valid = scratchToIR([makeProject([4, '1'])]);
    assert.deepEqual(valid.errors, []);
    assert.equal(valid.ir.scripts[0].body[0].index, -1);

    const fractional = scratchToIR([makeProject([4, '1.5'])]);
    assert.ok(fractional.errors.some(error => error.blockId === 'set' && error.reason.includes('NeoPixel color reporter expression is invalid')));

    const unsupported = scratchToIR([makeProject([1, 'random'], {
        random: block('random', 'operator_random', null, {FROM: [4, '1'], TO: [4, '3']})
    })]);
    assert.ok(unsupported.errors.some(error => error.blockId === 'set'));

    const malformedNested = scratchToIR([makeProject([1, 'sum'], {
        sum: block('sum', 'operator_add', null, {NUM1: [4, '1.5'], NUM2: [4, '1']})
    })]);
    assert.ok(malformedNested.errors.some(error => error.blockId === 'set' && error.reason.includes('invalid Phase 1 signed 32-bit numeric literal')));
});

test('IR v1 validates literal RGB arrays before generating neoSetColor, neoSetRange, or neoFill C', () => {
    const valid = {version: 1, scripts: [{event: 'greenFlag', body: [
        {type: 'neoSetColor', index: 0, rgb: [1, 2, 3], sourceBlockId: 'pixel'},
        {type: 'neoSetRange', index: 0, count: 2, rgb: [4, 5, 6], sourceBlockId: 'range'},
        {type: 'neoFill', rgb: [7, 8, 9], sourceBlockId: 'fill'}
    ]}]};
    const code = generateC(valid);
    assert.match(code, /neo_set_rgb\(1, 1, 2, 3\)/);
    assert.match(code, /neo_set_range\(0, 2, 4u, 5u, 6u\)/);
    assert.match(code, /neo_fill\(7u, 8u, 9u\)/);

    const invalidValues = [
        [1, 2], [1, 2, 3, 4], [1, 2.5, 3], [-1, 2, 3], [1, 256, 3],
        ['1', 2, 3], [1, '2u; uiap_fault()', 3], [1, NaN, 3], [1, Infinity, 3], [1, null, 3]
    ];
    for (const type of ['neoSetColor', 'neoSetRange', 'neoFill']) {
        for (const rgb of invalidValues) {
            const node = type === 'neoSetColor' ? {type, index: -1, rgb, sourceBlockId: 'bad'} :
                (type === 'neoSetRange' ? {type, index: 0, count: 1, rgb, sourceBlockId: 'bad'} : {type, rgb, sourceBlockId: 'bad'});
            assert.throws(() => generateC({version: 1, scripts: [{event: 'greenFlag', body: [node]}]}), /Invalid RGB literal/);
        }
        const missing = type === 'neoSetColor' ? {type, index: -1, sourceBlockId: 'missing'} :
            (type === 'neoSetRange' ? {type, index: 0, count: 1, sourceBlockId: 'missing'} : {type, sourceBlockId: 'missing'});
        assert.throws(() => generateC({version: 1, scripts: [{event: 'greenFlag', body: [missing]}]}), /Invalid RGB literal/);
    }
});

test('fixed HEX text blocks remain valid NeoPixel color literals', () => {
    const target = {name: 'Sprite1', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'pixel', {}, {}, true),
        pixel: block('pixel', 'uiapduino_neoSetColor', 'fill', {INDEX: [4, '1'], COLOR: [1, 'hex-text']}),
        'hex-text': block('hex-text', 'text', null, {}, {TEXT: ['#123456', null]}),
        fill: block('fill', 'uiapduino_neoFill', null, {COLOR: [10, '#abcdef']})
    }};
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.deepEqual(ir.scripts[0].body[0].rgb, [0x12, 0x34, 0x56]);
    assert.deepEqual(ir.scripts[0].body[1].rgb, [0xab, 0xcd, 0xef]);
});

test('lowers variable driven GPIO and NeoPixel scalar arguments with index safety', () => {
    const variables = Object.fromEntries(['level','brightness','led','offset','step'].map(id => [id, {id, name: id, type: '', value: 1}]));
    const target = {name: 'Sprite1', variables, blocks: {
        flag: block('flag', 'event_whenflagclicked', 'write', {}, {}, true),
        write: block('write', 'uiapduino_digitalWrite', 'bright', {PIN: [4, '2'], VALUE: [2, 'level-ref']}),
        bright: block('bright', 'uiapduino_neoBrightness', 'pixel', {BRIGHTNESS: [2, 'brightness-ref']}),
        pixel: block('pixel', 'uiapduino_neoSetColor', 'rainbow', {INDEX: [2, 'led-ref'], COLOR: [1, 'color']}),
        color: block('color', 'colour_picker', null, {}, {COLOUR: ['#010203', null]}),
        rainbow: block('rainbow', 'uiapduino_neoRainbow', 'shift', {OFFSET: [2, 'offset-ref']}),
        shift: block('shift', 'uiapduino_neoShift', null, {STEP: [2, 'step-ref']}),
        'level-ref': block('level-ref', 'data_variable', null, {}, {VARIABLE: ['level', 'level']}),
        'brightness-ref': block('brightness-ref', 'data_variable', null, {}, {VARIABLE: ['brightness', 'brightness']}),
        'led-ref': block('led-ref', 'data_variable', null, {}, {VARIABLE: ['led', 'led']}),
        'offset-ref': block('offset-ref', 'data_variable', null, {}, {VARIABLE: ['offset', 'offset']}),
        'step-ref': block('step-ref', 'data_variable', null, {}, {VARIABLE: ['step', 'step']})
    }};
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    const code = generateC(ir);
    assert.match(code, /uiap_d2_write\(\(u32\)\(v_6c_65_76_65_6c != 0\)\)/);
    assert.match(code, /neo_set_rgb\(v_[A-Za-z0-9_]+, 1, 2, 3\)/);
    assert.match(code, /if\(b<0\)b=0; if\(b>100\)b=100/);
    assert.match(code, /neo_shift\(v_73_74_65_70\)/);
});

test('digitalWrite treats every signed integer value consistently for literals, variables, and expressions', () => {
    const values = [0, 1, 2, -1, -2147483648, 2147483647];
    for (const value of values) {
        const target = {name: 'Sprite1', blocks: {
            flag: block('flag', 'event_whenflagclicked', 'write', {}, {}, true),
            write: block('write', 'uiapduino_digitalWrite', null, {PIN: [4, '2'], VALUE: [4, String(value)]})
        }};
        const {ir, errors} = scratchToIR([target]);
        assert.deepEqual(errors, []);
        assert.equal(ir.scripts[0].body[0].value, value);
        assert.match(generateC(ir), new RegExp(`uiap_d2_write\\(${value === 0 ? '0' : '1'}u\\);`));
    }

    const symbol = 'v_6c_65_76_65_6c_49_64';
    for (const value of values) {
        const target = {name: 'Sprite1', variables: {levelId: {id: 'levelId', name: 'level', type: '', value}}, blocks: {
            flag: block('flag', 'event_whenflagclicked', 'write', {}, {}, true),
            write: block('write', 'uiapduino_digitalWrite', null, {PIN: [4, '2'], VALUE: [12, 'level', 'levelId']})
        }};
        const {ir, errors} = scratchToIR([target]);
        assert.deepEqual(errors, []);
        assert.match(generateC(ir), new RegExp(`uiap_d2_write\\(\\(u32\\)\\(${symbol} != 0\\)\\);`));
    }

    const expressionTarget = {name: 'Sprite1', variables: {levelId: {id: 'levelId', name: 'level', type: '', value: 2}}, blocks: {
        flag: block('flag', 'event_whenflagclicked', 'write', {}, {}, true),
        write: block('write', 'uiapduino_digitalWrite', null, {PIN: [4, '2'], VALUE: [1, 'sum']}),
        sum: block('sum', 'operator_add', null, {NUM1: [12, 'level', 'levelId'], NUM2: [4, '0']})
    }};
    const {ir, errors} = scratchToIR([expressionTarget]);
    assert.deepEqual(errors, []);
    assert.match(generateC(ir), new RegExp(`uiap_d2_write\\(\\(u32\\)\\(uiap_i32_add\\(${symbol}, 0\\) != 0\\)\\);`));
});

test('P2-5 uses abstract color reporters to copy and fill logical NeoPixel colors', () => {
    const target = {name: 'Sprite1', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'begin', {}, {}, true),
        begin: block('begin', 'uiapduino_neoBegin', 'set', {COUNT: [4, '4'], BRIGHTNESS: [4, '100']}),
        set: block('set', 'uiapduino_neoSetColor', 'range', {INDEX: [4, '2'], COLOR: [1, 'get']}),
        get: block('get', 'uiapduino_neoGetColor', null, {INDEX: [1, 'source-index']}),
        'source-index': block('source-index', 'math_number', null, {}, {NUM: ['1', null]}),
        range: block('range', 'uiapduino_neoSetRange', 'fill', {INDEX: [4, '2'], COUNT: [4, '2'], COLOR: [1, 'get-range']}),
        'get-range': block('get-range', 'uiapduino_neoGetColor', null, {INDEX: [4, '1']}),
        fill: block('fill', 'uiapduino_neoFill', null, {COLOR: [1, 'get-fill']}),
        'get-fill': block('get-fill', 'uiapduino_neoGetColor', null, {INDEX: [4, '999']})
    }};
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.equal(ir.scripts[0].body[1].color.valueType, 'color');
    assert.equal(ir.scripts[0].body[1].color.type, 'neoGetColor');
    const code = generateC(ir);
    assert.match(code, /neo_set_color\(2, neo_get_color\(1\)\)/);
    assert.match(code, /neo_set_range_color\(2, 2, neo_get_color\(1\)\)/);
    assert.match(code, /neo_fill_color\(neo_get_color\(999\)\)/);
    assert.match(code, /if\(led<1 \|\| \(u32\)led>neo_count\) return 0u/);
    assert.match(code, /neo_get_color\(int led\)/);
});

test('P2-5 rejects color values in numeric expression positions', () => {
    const target = {name: 'Sprite1', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'set', {}, {}, true),
        set: block('set', 'data_setvariableto', null, {VALUE: [1, 'sum']}, {VARIABLE: ['n', 'n']}),
        sum: block('sum', 'operator_add', null, {NUM1: [1, 'color'], NUM2: [4, '1']}),
        color: block('color', 'uiapduino_neoGetColor', null, {INDEX: [4, '1']})
    }, variables: {n: {id: 'n', name: 'n', type: '', value: 0}}};
    const {errors} = scratchToIR([target]);
    assert.ok(errors.some(error => error.blockId === 'set' && error.reason.includes('supported numeric value expression')));
});

test('P2-4 batches nested color changes, loops and explicit shows', () => {
    const target = {name: 'Sprite1', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'begin', {}, {}, true),
        begin: block('begin', 'uiapduino_neoBegin', 'batch', {COUNT: [4, '4'], BRIGHTNESS: [4, '100']}),
        batch: block('batch', 'uiapduino_neoBatch', null, {SUBSTACK: [2, 'fill']}),
        fill: block('fill', 'uiapduino_neoFill', 'inner-batch', {COLOR: [1, 'color1']}),
        'inner-batch': block('inner-batch', 'uiapduino_neoBatch', 'show', {SUBSTACK: [2, 'pixel']}),
        pixel: block('pixel', 'uiapduino_neoSetColor', null, {INDEX: [4, '1'], COLOR: [1, 'color2']}),
        show: block('show', 'uiapduino_neoShow', null),
        color1: block('color1', 'colour_picker', null, {}, {COLOUR: ['#112233', null]}),
        color2: block('color2', 'colour_picker', null, {}, {COLOUR: ['#445566', null]})
    }};
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.equal(ir.scripts[0].body[1].type, 'neoBatch');
    assert.deepEqual(ir.scripts[0].body[1].body.map(node => node.type), ['neoFill', 'neoBatch', 'neoShow']);
    const code = generateC(ir);
    assert.equal((code.match(/neo_batch_begin\(\);/g) || []).length, 2);
    assert.equal((code.match(/neo_batch_end\(\);/g) || []).length, 2);
    assert.match(code, /neo_fill\(17u, 34u, 51u\)/);
    assert.match(code, /neo_auto_show\(\)/);
    assert.match(code, /neo_show\(\)/);
    assert.match(code, /neo_batch_end\(\);\n    return 0/);
});

test('P2-4 rejects neoBegin in a batch instead of silently resetting batch state', () => {
    const target = {name: 'Sprite1', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'batch', {}, {}, true),
        batch: block('batch', 'uiapduino_neoBatch', null, {SUBSTACK: [2, 'begin']}),
        begin: block('begin', 'uiapduino_neoBegin', null, {COUNT: [4, '1'], BRIGHTNESS: [4, '100']})
    }};
    const {errors} = scratchToIR([target]);
    assert.ok(errors.some(error => error.blockId === 'batch' && error.reason.includes('neoBegin inside neoBatch')));
});

test('P2-3 accepts six fixed color orders and preserves logical RGB before transmission', () => {
    const pairs = [['R', 'G', 0], ['B', 'G', 1], ['G', 'R', 2], ['R', 'B', 3], ['G', 'B', 4], ['B', 'R', 5]];
    for (const [red, green, order] of pairs) {
        const target = {name: 'Sprite1', blocks: {
            flag: block('flag', 'event_whenflagclicked', 'seen', {}, {}, true),
            seen: block('seen', 'uiapduino_neoSeen', 'begin', {SEEN_R: [1, 'red-menu'], SEEN_G: [1, 'green-menu']}),
            'red-menu': block('red-menu', 'uiapduino_menu_NEO_SEEN', null, {}, {NEO_SEEN: [red, null]}),
            'green-menu': block('green-menu', 'uiapduino_menu_NEO_SEEN', null, {}, {NEO_SEEN: [green, null]}),
            begin: block('begin', 'uiapduino_neoBegin', 'fill', {COUNT: [4, '1'], BRIGHTNESS: [4, '100']}),
            fill: block('fill', 'uiapduino_neoFill', null, {COLOR: [1, 'color']}),
            color: block('color', 'colour_picker', null, {}, {COLOUR: ['#123456', null]})
        }};
        const {ir, errors} = scratchToIR([target]);
        assert.deepEqual(errors, []);
        assert.equal(ir.scripts[0].body[0].order, order);
    }
    const code = generateC({version: 2, variables: [], scripts: [{event: 'greenFlag', body: [
        {type: 'neoBegin', count: 1, brightness: 100, sourceBlockId: 'begin'},
        {type: 'neoFill', rgb: [18, 52, 86], sourceBlockId: 'fill'},
        {type: 'neoSeen', order: 4, sourceBlockId: 'seen'}
    ]}]});
    assert.match(code, /neo_set_order\(4u\)/);
    assert.match(code, /a=neo_pixels\[i\*3u\+2u\]; b=neo_pixels\[i\*3u\+1u\]; c=neo_pixels\[i\*3u\]/);
    assert.match(code, /neo_pixels\[index\*3u\]=r&255u/);
    assert.match(code, /static u32 neo_order;/);
});

test('P2-2 compiles integer HSV inputs with Scratch wrap and clamp semantics', () => {
    const target = {name: 'Sprite1', variables: {h: {id: 'h', name: 'h', type: '', value: 100}}, blocks: {
        flag: block('flag', 'event_whenflagclicked', 'begin', {}, {}, true),
        begin: block('begin', 'uiapduino_neoBegin', 'hsv', {COUNT: [4, '1'], BRIGHTNESS: [4, '100']}),
        hsv: block('hsv', 'uiapduino_neoSetHsv', null, {INDEX: [4, '1'], H: [1, 'h-ref'], S: [4, '100'], V: [4, '100']}),
        'h-ref': block('h-ref', 'data_variable', null, {}, {VARIABLE: ['h', 'h']})
    }};
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.equal(ir.scripts[0].body[1].type, 'neoSetHsv');
    assert.equal(ir.scripts[0].body[1].hsv[0].type, 'variable');
    const code = generateC(ir);
    assert.match(code, /neo_set_hsv\(1, v_[A-Za-z0-9_]+, 100, 100\);/);
    assert.match(code, /hue=neo_wrap_hue\(h\)/);
    assert.match(code, /neo_hsv_component\(vv,10000u-neo_mul_u32\(f,ss\),1000000u\)/);
    assert.match(code, /neo_mul_u32/);
});

test('P2-1 supports dynamic RGB, range and destructive dim with safe rounding and bounds', () => {
    const target = {name: 'Sprite1', variables: {
        led: {id: 'led', name: 'led', type: '', value: 2},
        red: {id: 'red', name: 'red', type: '', value: 300},
        count: {id: 'count', name: 'count', type: '', value: 99},
        dim: {id: 'dim', name: 'dim', type: '', value: 50}
    }, blocks: {
        flag: block('flag', 'event_whenflagclicked', 'begin', {}, {}, true),
        begin: block('begin', 'uiapduino_neoBegin', 'setrgb', {COUNT: [4, '4'], BRIGHTNESS: [4, '100']}),
        setrgb: block('setrgb', 'uiapduino_neoSetRgb', 'range', {INDEX: [1, 'led-ref'], R: [1, 'red-ref'], G: [4, '260'], B: [4, '-2']}),
        'led-ref': block('led-ref', 'data_variable', null, {}, {VARIABLE: ['led', 'led']}),
        'red-ref': block('red-ref', 'data_variable', null, {}, {VARIABLE: ['red', 'red']}),
        range: block('range', 'uiapduino_neoSetRange', 'dim', {INDEX: [4, '3'], COUNT: [1, 'count-ref'], COLOR: [1, 'color']}),
        'count-ref': block('count-ref', 'data_variable', null, {}, {VARIABLE: ['count', 'count']}),
        color: block('color', 'colour_picker', null, {}, {COLOUR: ['#123456', null]}),
        dim: block('dim', 'uiapduino_neoDim', null, {PERCENT: [1, 'dim-ref']}),
        'dim-ref': block('dim-ref', 'data_variable', null, {}, {VARIABLE: ['dim', 'dim']})
    }};
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.deepEqual(ir.scripts[0].body.map(node => node.type), ['neoBegin', 'neoSetRgb', 'neoSetRange', 'neoDim']);
    assert.equal(ir.scripts[0].body[1].index.type, 'variable');
    assert.equal(ir.scripts[0].body[1].rgb[0].type, 'variable');
    assert.equal(ir.scripts[0].body[1].rgb[1], 255);
    assert.equal(ir.scripts[0].body[1].rgb[2], 0);
    assert.equal(ir.scripts[0].body[2].count.type, 'variable');
    const code = generateC(ir);
    assert.match(code, /neo_set_rgb\(v_[A-Za-z0-9_]+, v_[A-Za-z0-9_]+, 255, 0\);/);
    assert.match(code, /neo_set_range\(3, v_[A-Za-z0-9_]+, 18u, 52u, 86u\);/);
    assert.match(code, /neo_dim\(v_[A-Za-z0-9_]+\);/);
    assert.match(code, /remaining=neo_count-start; n=\(u32\)count; if\(n>remaining\) n=remaining/);
    assert.match(code, /neo_pixels\[i\]=neo_div_u32\(neo_mul_u32\(\(u32\)neo_pixels\[i\],100u-p\)\+50u,100u\)/);
});

test('P2.1 fails closed on malformed NeoPixel reporters even when the LED index is out of range', () => {
    const invalidColor = {name: 'Sprite1', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'set', {}, {}, true),
        set: block('set', 'uiapduino_neoSetColor', null, {INDEX: [4, '0'], COLOR: [1, 'random']}),
        random: block('random', 'operator_random', null, {FROM: [4, '1'], TO: [4, '10']})
    }};
    const rejected = scratchToIR([invalidColor]);
    assert.ok(rejected.errors.some(error => error.blockId === 'set'));
    const validNoop = {name: 'Sprite1', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'set', {}, {}, true),
        set: block('set', 'uiapduino_neoSetColor', null, {INDEX: [4, '0'], COLOR: [1, 'color']}),
        color: block('color', 'colour_picker', null, {}, {COLOUR: ['#123456', null]})
    }};
    const accepted = scratchToIR([validNoop]);
    assert.deepEqual(accepted.errors, []);
    assert.equal(accepted.ir.scripts[0].body[0].index, -1);
});

test('P2.1 rejects malformed numeric inputs across RGB, range, HSV, dim, and color reporter index', () => {
    const cases = [
        ['uiapduino_neoSetRgb', {INDEX: [4, '1'], R: [1, 'bad-number'], G: [4, '0'], B: [4, '0']}, { 'bad-number': block('bad-number', 'math_number', null, {}, {NUM: ['Infinity', null]}) }],
        ['uiapduino_neoSetRange', {INDEX: [4, '1'], COUNT: [10, 'NaN'], COLOR: [1, 'color']}, {color: block('color', 'colour_picker', null, {}, {COLOUR: ['#123456', null]})}],
        ['uiapduino_neoSetRange', {INDEX: [4, '1'], COUNT: [4, '2'], COLOR: [1, 'random']}, {random: block('random', 'operator_random', null, {FROM: [4, '1'], TO: [4, '10']})}],
        ['uiapduino_neoSetHsv', {INDEX: [4, '1'], H: [10, '-Infinity'], S: [4, '100'], V: [4, '100']}, {}],
        ['uiapduino_neoSetHsv', {INDEX: [4, '1'], H: [1, 'random'], S: [4, '100'], V: [4, '100']}, {random: block('random', 'operator_random', null, {FROM: [4, '1'], TO: [4, '10']})}],
        ['uiapduino_neoDim', {PERCENT: [10, '']}, {}],
        ['uiapduino_neoDim', {PERCENT: [1, 'random']}, {random: block('random', 'operator_random', null, {FROM: [4, '1'], TO: [4, '10']})}],
        ['uiapduino_neoSetColor', {INDEX: [4, '1'], COLOR: [1, 'color']}, {color: block('color', 'uiapduino_neoGetColor', null, {INDEX: [1, 'random']}), random: block('random', 'operator_random', null, {FROM: [4, '1'], TO: [4, '10']})}],
        ['uiapduino_neoSetColor', {INDEX: [4, '0'], COLOR: [1, 'random']}, {random: block('random', 'operator_random', null, {FROM: [4, '1'], TO: [4, '10']})}]
    ];
    for (const [opcode, inputs, extra] of cases) {
        const id = `candidate-${opcode}`;
        const target = {name: 'Sprite1', blocks: {flag: block('flag', 'event_whenflagclicked', id, {}, {}, true), [id]: block(id, opcode, null, inputs), ...extra}};
        const {errors} = scratchToIR([target]);
        assert.ok(errors.some(error => error.blockId === id), `${opcode} should reject malformed input`);
    }
});

test('P2.1 gives numeric and text shadows the same strict parse and keeps literal rounding distinct from expression types', () => {
    const target = {name: 'Sprite1', blocks: {
        flag: block('flag', 'event_whenflagclicked', 'rgb', {}, {}, true),
        rgb: block('rgb', 'uiapduino_neoSetRgb', null, {INDEX: [4, '1'], R: [1, 'text-42'], G: [10, '42'], B: [4, '42.5']}),
        'text-42': block('text-42', 'text', null, {}, {TEXT: ['42', null]})
    }};
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    assert.equal(ir.scripts[0].body[0].rgb[0], 42);
    assert.equal(ir.scripts[0].body[0].rgb[1], 42);
    assert.equal(ir.scripts[0].body[0].rgb[2], 43);

    target.variables = {numericName: {id: 'numericName', name: '42', type: '', value: 7}};
    target.blocks.rgb.inputs.R = [12, '42', 'numericName'];
    const numericNamedVariable = scratchToIR([target]);
    assert.deepEqual(numericNamedVariable.errors, []);
    assert.equal(numericNamedVariable.ir.scripts[0].body[0].rgb[0].type, 'variable');

    for (const value of ['NaN', 'Infinity', '-Infinity', '2147483648', '']) {
        target.blocks.rgb.inputs.R = [10, value];
        assert.ok(scratchToIR([target]).errors.some(error => error.blockId === 'rgb'), `reject ${JSON.stringify(value)}`);
    }

    target.blocks.rgb.inputs.R = [4, '1'];
    target.blocks.rgb.inputs.G = [4, '1.5'];
    target.blocks.rgb.inputs.B = [4, '2'];
    target.blocks['fractional-sum'] = block('fractional-sum', 'operator_add', null, {NUM1: [4, '1.5'], NUM2: [4, '2']});
    target.blocks.rgb.inputs.G = [1, 'fractional-sum'];
    const expressionIR = scratchToIR([target]);
    assert.deepEqual(expressionIR.errors, []);
    assert.throws(() => generateC(expressionIR.ir), /invalid Phase 1 signed 32-bit numeric literal/);
});

test('NeoPixel scales a separate copy before sending without changing original RGB', () => {
 const code=generateC({version:1,scripts:[{event:'greenFlag',body:[{type:'neoBegin',count:64,brightness:10},{type:'neoBrightness',brightness:100}]}]});
 const show=code.slice(code.indexOf('static void neo_show(void)\n{'),code.indexOf('static void neo_prepare_scaled(void)\n{'));
 const prepare=code.slice(code.indexOf('static void neo_prepare_scaled(void)\n{'),code.indexOf('static void neo_fill(u32 r, u32 g, u32 b)\n{'));
 const wire=show.slice(show.indexOf('/* hand low SPI stream to PC6 */'));
 assert.match(prepare,/neo_scaled_grb\[i\*3u\]=neo_scale8/);
 assert.match(show,/neo_prepare_scaled\(\)/);
 assert.ok(show.indexOf('neo_prepare_scaled')<show.indexOf('csrrci'));
 assert.doesNotMatch(wire,/neo_scale8|neo_pair|neo_send_byte|neo_pixels/);
 assert.match(wire,/SPI1_DATAR=neo_enc2/);
 assert.match(code,/neo_scaled_grb\[64u \* 3u\]/);
 assert.match(code,/0xC0C0u, 0xC0FCu, 0xFCC0u, 0xFCFCu/);
});
