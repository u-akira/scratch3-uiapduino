import assert from 'node:assert/strict';
import test from 'node:test';
import {getServoPin} from './board-pins.mjs';
import {generateC} from './c-generator.mjs';
import {analogReadExpression, binaryExpression, distanceReadExpression, numberExpression, validateExpression, validateProgramIR} from './expression.mjs';

const number = (value, id = 'number') => numberExpression(value, id);
const script = body => ({version: 2, variables: [], scripts: [{event: 'greenFlag', body}]});

test('servo menu labels map to the V1.4 PWM timer channels without changing D numbering', () => {
    assert.deepEqual([0, 2, 5, 6, 12].map(pin => {
        const {port, bit, timer, channel} = getServoPin(pin);
        return {pin, port, bit, timer, channel};
    }), [
        {pin: 0, port: 'PA', bit: 1, timer: 'TIM1', channel: 2},
        {pin: 2, port: 'PC', bit: 0, timer: 'TIM2', channel: 3},
        {pin: 5, port: 'PC', bit: 3, timer: 'TIM1', channel: 3},
        {pin: 6, port: 'PC', bit: 4, timer: 'TIM1', channel: 4},
        {pin: 12, port: 'PD', bit: 2, timer: 'TIM1', channel: 1}
    ]);
    assert.equal(getServoPin(14), undefined);
});

test('distance reporter is a numeric side-effecting expression and lowers through a single read call', () => {
    const expression = distanceReadExpression('distance-block');
    assert.deepEqual(validateExpression(expression), {valid: true, valueType: 'number'});
    const ir = {version: 2, variables: [{id: 'cm', name: 'cm', scope: 'Stage', value: 0, valueType: 'number', cName: 'v_cm'}], scripts: [{event: 'greenFlag', body: [{type: 'setVariable', variableId: 'cm', value: expression, sourceBlockId: 'set'}]}]};
    assert.match(generateC(ir), /uiap_distance_read/);
});

test('servo and distance drivers are emitted only when their opcode is present', () => {
    const plain = generateC(script([]));
    assert.doesNotMatch(plain, /uiap_servo_write|uiap_distance_read/);
    const servo = generateC(script([{type: 'servo', pin: 2, angle: number(90), sourceBlockId: 'servo'}]));
    assert.match(servo, /uiap_servo_write\(2u,90\)/);
    assert.match(servo, /TIM2_CH3CVR/);
    assert.doesNotMatch(servo, /uiap_distance_read/);
    const distanceC = generateC(script([{type: 'waitUntil', condition: binaryExpression('gt', distanceReadExpression('d'), number(10), 'boolean', 'gt'), sourceBlockId: 'wait'}]));
    assert.match(distanceC, /uiap_distance_read\(\)/);
    assert.match(distanceC, /while \(!\(/);
    assert.doesNotMatch(distanceC, /uiap_servo_write/);
});

test('servo angle is an expression and is clamped by the generated hardware driver', () => {
    const code = generateC(script([
        {type: 'servoConfig', freqHz: 50, minUs: 500, maxUs: 2270, sourceBlockId: 'config'},
        {type: 'servo', pin: 12, angle: analogReadExpression(0, 'adc-angle'), sourceBlockId: 'servo'}
    ]));
    assert.match(code, /if\(angle<0\)angle=0; if\(angle>180\)angle=180/);
    assert.match(code, /uiap_adc_read\(0u\)/);
    assert.match(code, /TIM1_CH1CVR/);
});

test('IR validation rejects timer frequency and physical pin conflicts and invalid sensor settings', () => {
    const pwmConflict = validateProgramIR(script([
        {type: 'servo', pin: 5, angle: number(90), sourceBlockId: 'servo'},
        {type: 'analogWrite', pin: 6, value: number(128), sourceBlockId: 'pwm'}
    ]));
    assert.equal(pwmConflict.valid, false);
    assert.match(pwmConflict.message, /TIM1.*conflicting/);

    const adcConflict = validateProgramIR({...script([
        {type: 'servo', pin: 0, angle: number(90), sourceBlockId: 'servo'},
        {type: 'setVariable', variableId: 'v', value: analogReadExpression(1, 'adc'), sourceBlockId: 'set'}
    ]), variables: [{id: 'v', name: 'v', scope: 'Stage', value: 0, valueType: 'number', cName: 'v_value'}]});
    assert.equal(adcConflict.valid, false);
    assert.match(adcConflict.message, /shares D0/);

    const servoGpioConflict = validateProgramIR(script([
        {type: 'servo', pin: 5, angle: number(90), sourceBlockId: 'servo'},
        {type: 'pinMode', pin: 5, mode: 1, sourceBlockId: 'mode'}
    ]));
    assert.equal(servoGpioConflict.valid, false);
    assert.match(servoGpioConflict.message, /servo D5 conflicts with GPIO/);

    const customDistanceUsesDefaultConflict = validateProgramIR(script([
        {type: 'distanceConfig', echo: 5, trig: 6, sourceBlockId: 'config'},
        {type: 'pinMode', pin: 3, mode: 0, sourceBlockId: 'mode'},
        {type: 'waitUntil', condition: binaryExpression('gt', distanceReadExpression('distance'), number(0), 'boolean', 'condition'), sourceBlockId: 'wait'}
    ]));
    assert.equal(customDistanceUsesDefaultConflict.valid, false);
    assert.match(customDistanceUsesDefaultConflict.message, /distance sensor pin D3 conflicts/);

    const configFrequencyConflict = validateProgramIR(script([
        {type: 'servoConfig', freqHz: 50, minUs: 500, maxUs: 2270, sourceBlockId: 'config-50'},
        {type: 'servoConfig', freqHz: 60, minUs: 500, maxUs: 1500, sourceBlockId: 'config-60'},
        {type: 'servo', pin: 2, angle: number(90), sourceBlockId: 'servo'}
    ]));
    assert.equal(configFrequencyConflict.valid, false);
    assert.match(configFrequencyConflict.message, /conflicting PWM\/servo frequencies/);

    for (const body of [
        [{type: 'distanceConfig', echo: 3, trig: 3, sourceBlockId: 'same'}],
        [{type: 'neoBegin', count: 1, brightness: 50, sourceBlockId: 'neo'}, {type: 'distanceConfig', echo: 8, trig: 4, sourceBlockId: 'config'}]
    ]) {
        assert.equal(validateProgramIR(script(body)).valid, false);
    }
});

test('servo settings reject malformed timer periods and IR v1 refuses all new operations', () => {
    assert.equal(validateProgramIR(script([{type: 'servoConfig', freqHz: 500, minUs: 1, maxUs: 2000, sourceBlockId: 'bad'}])).valid, false);
    assert.throws(() => generateC({version: 1, scripts: [{event: 'greenFlag', body: [{type: 'servo', pin: 2, angle: '90'}]}]}), /IR v1 does not support servo/);
    assert.throws(() => generateC({version: 1, scripts: [{event: 'greenFlag', body: [{type: 'setVariable', variableId: 'v', value: {type: 'distanceRead', valueType: 'number', sourceBlockId: 'd'}, sourceBlockId: 'set'}]}]}), /IR v1 does not support distanceRead/);
});
