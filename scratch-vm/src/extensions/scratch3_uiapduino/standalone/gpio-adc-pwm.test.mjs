import assert from 'node:assert/strict';
import test from 'node:test';
import {boardPins, getAnalogChannel, getDigitalPin, getPwmPin} from './board-pins.mjs';
import {analogReadExpression, digitalReadExpression, validateProgramIR} from './expression.mjs';
import {scratchToIR} from './scratch-frontend.mjs';
import {generateC} from './c-generator.mjs';

const block = (id, opcode, next = null, inputs = {}, fields = {}, topLevel = false) => ({id, opcode, next, inputs, fields, topLevel, parent: topLevel ? null : 'parent'});

test('V1.4 registry maps GPIO and ADC pins and excludes reserved pins', () => {
    assert.equal(boardPins[2].label, 'PC0');
    assert.equal(boardPins[12].label, 'PD2');
    assert.equal(getAnalogChannel(0).label, 'PA2');
    assert.equal(getAnalogChannel(1).label, 'PA1');
    assert.equal(getAnalogChannel(2).label, 'PC4');
    assert.equal(getAnalogChannel(3).label, 'PD2');
    assert.equal(getDigitalPin(13), undefined);
    assert.equal(getDigitalPin(17), undefined);
    assert.equal(getPwmPin(2).pwm, 'TIM2');
});

test('typed input expressions preserve boolean and numeric values', () => {
    assert.equal(validateProgramIR({version: 2, variables: [], scripts: [{event: 'greenFlag', body: [
        {type: 'if', sourceBlockId: 'if', condition: digitalReadExpression(3, 'read'), body: [{type: 'waitUntil', sourceBlockId: 'wait', condition: digitalReadExpression(3, 'read-again')}]}
    ]}]}).valid, true);
    assert.equal(validateProgramIR({version: 2, variables: [], scripts: [{event: 'greenFlag', body: [
        {type: 'setVariable', sourceBlockId: 'set', variableId: 'missing', value: analogReadExpression(2, 'adc')}
    ]}]}).valid, false);
});

test('frontend lowers digitalRead and analogA reporters into live C reads', () => {
    const target = {name: 'Stage', variables: {v: {id: 'v', name: 'value', type: '', value: 0}}, blocks: {
        flag: block('flag', 'event_whenflagclicked', 'set', {}, {}, true),
        set: block('set', 'data_setvariableto', 'gate', {VALUE: [2, 'adc']} , {VARIABLE: {id: 'v', value: 'value'}}),
        adc: block('adc', 'uiapduino_analogA2'),
        gate: block('gate', 'control_wait_until', null, {CONDITION: [2, 'read']}),
        read: block('read', 'uiapduino_digitalRead', null, {PIN: [4, '3']})
    }};
    const {ir, errors} = scratchToIR([target]);
    assert.deepEqual(errors, []);
    const code = generateC(ir);
    assert.match(code, /uiap_adc_read\(2u\)/);
    assert.match(code, /uiap_gpio_read\(3u\)/);
    assert.match(code, /while \(!\(uiap_gpio_read\(3u\)\)\)/);
});

test('resource conflicts name the source opcode, block, target, pin and reason', () => {
    const target = {name: 'Sprite A', variables: {}, blocks: {
        flag: block('flag', 'event_whenflagclicked', 'mode', {}, {}, true),
        mode: block('mode', 'uiapduino_pinMode', 'set', {PIN: [4, '1'], MODE: [4, '0']}),
        set: block('set', 'uiapduino_digitalWrite', null, {PIN: [4, '1'], VALUE: [2, 'adc']}),
        adc: block('adc', 'uiapduino_analogA0')
    }};
    const {errors} = scratchToIR([target]);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].opcode, 'uiapduino_analogA0');
    assert.equal(errors[0].blockId, 'adc');
    assert.equal(errors[0].target, 'Sprite A');
    assert.match(errors[0].reason, /A0 shares physical D1/);
});

test('PWM driver is generated only for supported PWM pins and clamps duty safely', () => {
    const ir = {version: 2, variables: [], scripts: [{event: 'greenFlag', body: [
        {type: 'analogWrite', pin: 0, value: {type: 'number', valueType: 'number', value: 255, sourceBlockId: 'value'}, sourceBlockId: 'pwm'}
    ]}]};
    const code = generateC(ir);
    assert.match(code, /TIM1_PSC REG32/);
    assert.match(code, /TIM1_CHCTLR2=\(6u<<4\)\|\(1u<<3\)\|\(6u<<12\)\|\(1u<<11\)/);
    assert.match(code, /if\(value<0\)value=0; if\(value>255\)value=255/);
    assert.match(code, /uiap_pwm_write\(0u, 255\)/);
});
