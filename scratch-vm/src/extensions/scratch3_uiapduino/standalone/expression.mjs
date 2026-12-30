// Expression IR deliberately describes Scratch values, not C/RISC-V types.
// The current backend lowers `number` to checked signed 32-bit operations.
export const expressionValueTypes = Object.freeze({
    NUMBER: 'number',
    BOOLEAN: 'boolean',
    COLOR: 'color'
});
import {getAnalogChannel, getDigitalPin, getPwmPin, getServoPin} from './board-pins.mjs';

export const expressionIrVersion = 2;

const binaryOperators = new Set([
    'add', 'subtract', 'multiply', 'divide', 'mod',
    'equals', 'lt', 'gt', 'and', 'or'
]);

export function numberExpression(value, sourceBlockId) {
    return {type: 'number', valueType: 'number', value, sourceBlockId};
}

export function booleanExpression(value, sourceBlockId) {
    return {type: 'boolean', valueType: 'boolean', value, sourceBlockId};
}

export function variableExpression(variableId, valueType = 'number', sourceBlockId) {
    return {type: 'variable', valueType, variableId, sourceBlockId};
}

export function binaryExpression(operator, left, right, valueType, sourceBlockId) {
    return {type: 'binary', operator, left, right, valueType, sourceBlockId};
}

export function colorExpression(index, sourceBlockId) {
    return {type: 'neoGetColor', valueType: 'color', index, sourceBlockId};
}

export function digitalReadExpression(pin, sourceBlockId) {
    return {type: 'digitalRead', valueType: 'boolean', pin, sourceBlockId};
}

export function analogReadExpression(channel, sourceBlockId) {
    return {type: 'analogRead', valueType: 'number', channel, sourceBlockId};
}

export function distanceReadExpression(sourceBlockId) {
    return {type: 'distanceRead', valueType: 'number', sourceBlockId};
}

export function servoPulseTimerCounts(frequencyHz, pulseUs) {
    if (!Number.isInteger(frequencyHz) || frequencyHz < 1 || frequencyHz > 500 ||
        !Number.isInteger(pulseUs) || pulseUs < 1 || pulseUs > 0xFFFFFFFF) return undefined;
    const pulseLimit = Math.floor(1000000 / frequencyHz);
    if (pulseUs >= pulseLimit) return undefined;
    const divisor = Math.ceil(24000000 / (frequencyHz * 65536));
    const periodCounts = Math.floor(24000000 / (frequencyHz * divisor));
    const autoReload = periodCounts - 1;
    const compare = Math.floor((pulseUs * 24) / divisor);
    if (!Number.isInteger(divisor) || divisor < 1 || divisor > 65536 || periodCounts < 2 || periodCounts > 65536 || compare < 1 || compare > autoReload) return undefined;
    return {divisor, periodCounts, autoReload, compare};
}

export function unaryExpression(operator, operand, valueType, sourceBlockId) {
    return {type: 'unary', operator, operand, valueType, sourceBlockId};
}

const expressionTypes = new Set(['number', 'boolean', 'variable', 'binary', 'unary', 'digitalRead', 'analogRead', 'distanceRead', 'neoGetColor']);

// One traversal rule for typed expressions, statement trees, branch arrays, RGB/HSV arrays,
// and arbitrary nested substack fields. Visitors may ignore objects they do not recognize.
export function visitIrTree(value, visitor, path = 'ir') {
    if (Array.isArray(value)) {
        value.forEach((child, index) => visitIrTree(child, visitor, `${path}[${index}]`));
        return;
    }
    if (!value || typeof value !== 'object') return;
    visitor(value, path);
    for (const [key, child] of Object.entries(value)) visitIrTree(child, visitor, `${path}.${key}`);
}

export function expressionHasRead(expression) {
    let found = false;
    visitIrTree(expression, node => {
        if (node.type === 'analogRead' || node.type === 'digitalRead' || node.type === 'distanceRead') found = true;
    });
    return found;
}

export function expressionTempCount(expression) {
    if (!expression || typeof expression !== 'object' || Array.isArray(expression)) return 0;
    if (!expressionTypes.has(expression.type)) return 0;
    let childCount = 0;
    for (const key of ['left', 'right', 'operand', 'index']) childCount += expressionTempCount(expression[key]);
    return childCount + (expression.type === 'binary' && !['and', 'or'].includes(expression.operator) && expressionHasRead(expression) ? 2 : 0);
}

export function validateExpression(expression, variables = new Map(), path = 'expression') {
    const fail = message => ({valid: false, path, message});
    if (!expression || typeof expression !== 'object' || Array.isArray(expression)) return fail('expected expression node');
    if (typeof expression.sourceBlockId !== 'string' || !expression.sourceBlockId) return fail('missing sourceBlockId');
    if (!Object.values(expressionValueTypes).includes(expression.valueType)) return fail('unsupported valueType');
    if (expression.type === 'number') {
        if (expression.valueType !== 'number' || !Number.isInteger(expression.value) || expression.value < -2147483648 || expression.value > 2147483647) return fail('invalid Phase 1 signed 32-bit numeric literal');
        return {valid: true, valueType: 'number'};
    }
    if (expression.type === 'boolean') {
        if (expression.valueType !== 'boolean' || typeof expression.value !== 'boolean') return fail('invalid boolean literal');
        return {valid: true, valueType: 'boolean'};
    }
    if (expression.type === 'digitalRead') {
        if (expression.valueType !== 'boolean' || !getDigitalPin(expression.pin)) return fail('invalid or reserved digital input pin');
        return {valid: true, valueType: 'boolean'};
    }
    if (expression.type === 'analogRead') {
        if (expression.valueType !== 'number' || !Number.isInteger(expression.channel) || expression.channel < 0 || expression.channel > 3) return fail('invalid ADC channel');
        return {valid: true, valueType: 'number'};
    }
    if (expression.type === 'distanceRead') {
        if (expression.valueType !== 'number') return fail('distanceRead must have number valueType');
        return {valid: true, valueType: 'number'};
    }
    if (expression.type === 'variable') {
        const variable = variables instanceof Map ? variables.get(expression.variableId) : variables[expression.variableId];
        if (!variable) return fail(`unknown variable ID ${String(expression.variableId)}`);
        if (variable.valueType !== expression.valueType) return fail('variable valueType mismatch');
        return {valid: true, valueType: expression.valueType};
    }
    if (expression.type === 'neoGetColor') {
        if (expression.valueType !== 'color') return fail('neoGetColor must have color valueType');
        const index = validateExpression(expression.index, variables, `${path}.index`);
        if (!index.valid) return index;
        if (index.valueType !== 'number') return fail('neoGetColor index must be numeric');
        return {valid: true, valueType: 'color'};
    }
    if (expression.type === 'unary') {
        const child = validateExpression(expression.operand, variables, `${path}.operand`);
        if (!child.valid) return child;
        const expected = expression.operator === 'not' ? 'boolean' : 'number';
        if (!['not', 'negate'].includes(expression.operator) || child.valueType !== expected || expression.valueType !== expected) return fail('invalid unary operator or operand type');
        return {valid: true, valueType: expected};
    }
    if (expression.type === 'binary') {
        const left = validateExpression(expression.left, variables, `${path}.left`);
        if (!left.valid) return left;
        const right = validateExpression(expression.right, variables, `${path}.right`);
        if (!right.valid) return right;
        if (!binaryOperators.has(expression.operator)) return fail('unsupported binary operator');
        const logical = ['and', 'or'].includes(expression.operator);
        const comparison = ['equals', 'lt', 'gt'].includes(expression.operator);
        const operandType = logical ? 'boolean' : 'number';
        const resultType = logical || comparison ? 'boolean' : 'number';
        if (left.valueType !== operandType || right.valueType !== operandType || expression.valueType !== resultType) return fail('binary operand valueType mismatch');
        return {valid: true, valueType: resultType};
    }
    return fail(`unsupported expression node type ${String(expression.type)}`);
}

export function validateProgramIR(ir) {
    if (!ir || ir.version !== expressionIrVersion || !Array.isArray(ir.scripts) || ir.scripts.length !== 1 || !Array.isArray(ir.variables)) {
        return {valid: false, path: 'ir', message: `expected IR version ${expressionIrVersion} with one script`};
    }
    const script = ir.scripts[0];
    if (!script || typeof script !== 'object' || script.event !== 'greenFlag' || !Array.isArray(script.body)) return {valid: false, path: 'scripts[0]', message: 'expected greenFlag script body'};
    const fail = (path, message, sourceBlockId) => ({valid: false, path, message, ...(sourceBlockId ? {sourceBlockId} : {})});
    const ids = new Set();
    const symbols = new Set();
    for (let i = 0; i < ir.variables.length; i++) {
        const variable = ir.variables[i];
        const path = `variables[${i}]`;
        if (!variable || typeof variable !== 'object' || Array.isArray(variable)) return fail(path, 'expected variable metadata');
        if (typeof variable.id !== 'string' || !variable.id || ids.has(variable.id)) return fail(`${path}.id`, 'missing or duplicate variable ID');
        if (!Number.isInteger(variable.value) || variable.value < -2147483648 || variable.value > 2147483647) return fail(`${path}.value`, 'expected signed 32-bit initial value');
        if (variable.valueType !== 'number') return fail(`${path}.valueType`, 'expected number variable');
        if (typeof variable.scope !== 'string' || !variable.scope) return fail(`${path}.scope`, 'expected variable scope');
        if (typeof variable.cName !== 'string' || !/^v_[A-Za-z0-9_]+$/.test(variable.cName) || symbols.has(variable.cName)) return fail(`${path}.cName`, 'invalid or duplicate C symbol');
        ids.add(variable.id);
        symbols.add(variable.cName);
    }
    const variableMap = new Map(ir.variables.map(variable => [variable.id, variable]));
    const expression = (candidate, expectedType, path) => {
        if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate) || !candidate.type) return fail(path, 'expected structured Expression IR node');
        const checked = validateExpression(candidate, variableMap, path);
        if (!checked.valid) return checked;
        if (checked.valueType !== expectedType) return fail(path, `expected ${expectedType} expression, got ${checked.valueType}`);
        return {valid: true};
    };
    const numeric = (value, path, {expressionAllowed = true, integer = true, min = -2147483648, max = 2147483647} = {}) => {
        if (expressionAllowed && value && typeof value === 'object' && !Array.isArray(value)) return expression(value, 'number', path);
        if (typeof value !== 'number' || !Number.isFinite(value) || (integer && !Number.isInteger(value)) || value < min || value > max) return fail(path, 'invalid numeric value or range');
        return {valid: true};
    };
    const rgb = (value, path) => {
        if (!Array.isArray(value) || value.length !== 3 || value.some(channel => !Number.isInteger(channel) || channel < 0 || channel > 255)) return fail(path, 'expected three RGB bytes');
        return {valid: true};
    };
    const commonFields = new Set(['type', 'sourceBlockId']);
    const allowedFields = {
        setVariable: ['variableId', 'value'], changeVariable: ['variableId', 'value'],
        pinMode: ['pin', 'mode'], digitalWrite: ['pin', 'value'], analogWrite: ['pin', 'value'],
        servo: ['pin', 'angle'], servoConfig: ['freqHz', 'minUs', 'maxUs'], distanceConfig: ['echo', 'trig'],
        neoBegin: ['count', 'brightness'], neoBrightness: ['brightness'],
        neoSetColor: ['index', 'rgb', 'color'], neoSetRgb: ['index', 'rgb'], neoSetRange: ['index', 'count', 'rgb', 'color'], neoDim: ['percent'], neoSetHsv: ['index', 'hsv'], neoSeen: ['order'], neoBatch: ['body'], neoFill: ['rgb', 'color'], neoShow: [], neoClear: [],
        neoRainbow: ['offset'], neoShift: ['step'], wait: ['seconds'],
        repeat: ['count', 'body'], if: ['condition', 'body', 'elseBody'],
        repeatUntil: ['condition', 'body'], waitUntil: ['condition'], forever: ['body']
    };
    const visit = (nodes, path) => {
        for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i];
            const nodePath = `${path}[${i}]`;
            if (!node || typeof node !== 'object' || typeof node.sourceBlockId !== 'string' || !node.sourceBlockId) return {valid: false, path: nodePath, message: 'invalid statement node provenance'};
            const fields = allowedFields[node.type];
            if (!fields) return fail(`${nodePath}.type`, `unknown statement type ${String(node.type)}`);
            const allowed = new Set([...commonFields, ...fields]);
            for (const key of Object.keys(node)) if (!allowed.has(key)) return fail(`${nodePath}.${key}`, 'unexpected statement field');
            const require = key => Object.hasOwn(node, key) && node[key] !== undefined ? {valid: true} : fail(`${nodePath}.${key}`, 'required field missing');
            let checked;
            switch (node.type) {
            case 'setVariable':
            case 'changeVariable':
                checked = require('variableId'); if (!checked.valid) return checked;
                if (typeof node.variableId !== 'string' || !variableMap.has(node.variableId)) return fail(`${nodePath}.variableId`, 'unknown variable ID');
                checked = require('value'); if (!checked.valid) return checked;
                checked = expression(node.value, 'number', `${nodePath}.value`); if (!checked.valid) return checked;
                break;
            case 'pinMode':
                if (!getDigitalPin(node.pin) || ![0, 1, 2].includes(node.mode)) return fail(nodePath, 'invalid or reserved GPIO pin/mode');
                break;
            case 'digitalWrite':
                if (!getDigitalPin(node.pin)) return fail(`${nodePath}.pin`, 'invalid or reserved digital pin');
                checked = numeric(node.value, `${nodePath}.value`); if (!checked.valid) return checked;
                break;
            case 'analogWrite':
                if (!getPwmPin(node.pin)) return fail(`${nodePath}.pin`, 'pin has no supported PWM output');
                checked = numeric(node.value, `${nodePath}.value`); if (!checked.valid) return checked;
                break;
            case 'servo':
                if (!getServoPin(node.pin)) return fail(`${nodePath}.pin`, 'unsupported or reserved servo pin');
                checked = numeric(node.angle, `${nodePath}.angle`); if (!checked.valid) return checked;
                break;
            case 'servoConfig':
                if (!Number.isInteger(node.freqHz) || node.freqHz < 1 || node.freqHz > 500 ||
                    !Number.isInteger(node.minUs) || !Number.isInteger(node.maxUs) ||
                    !servoPulseTimerCounts(node.freqHz, node.minUs) || !servoPulseTimerCounts(node.freqHz, node.maxUs)) {
                    return fail(nodePath, 'invalid servo frequency or pulse endpoints; converted CCR must be at least 1 and no greater than ARR');
                }
                break;
            case 'distanceConfig':
                if (!getDigitalPin(node.echo) || !getDigitalPin(node.trig) || node.echo === node.trig || node.echo === 8 || node.trig === 8) return fail(nodePath, 'invalid, reserved, identical, or NeoPixel-conflicting distance pins');
                break;
            case 'neoBegin':
                checked = numeric(node.count, `${nodePath}.count`, {expressionAllowed: false, min: 1, max: 64}); if (!checked.valid) return checked;
                checked = numeric(node.brightness, `${nodePath}.brightness`, {expressionAllowed: false, min: 0, max: 100}); if (!checked.valid) return checked;
                break;
            case 'neoBrightness':
                checked = numeric(node.brightness, `${nodePath}.brightness`, {min: 0, max: 100}); if (!checked.valid) return checked;
                break;
            case 'neoSetColor':
                if ((node.rgb === undefined) === (node.color === undefined)) return fail(nodePath, 'expected exactly one of rgb or color');
                checked = numeric(node.index, `${nodePath}.index`, {min: -1, max: 63}); if (!checked.valid) return checked;
                checked = node.color !== undefined ? expression(node.color, 'color', `${nodePath}.color`) : rgb(node.rgb, `${nodePath}.rgb`); if (!checked.valid) return checked;
                break;
            case 'neoSetRgb':
                checked = numeric(node.index, `${nodePath}.index`); if (!checked.valid) return checked;
                if (!Array.isArray(node.rgb) || node.rgb.length !== 3) return fail(`${nodePath}.rgb`, 'expected three numeric RGB components');
                for (let channel = 0; channel < 3; channel++) { checked = numeric(node.rgb[channel], `${nodePath}.rgb[${channel}]`, {min: 0, max: 255}); if (!checked.valid) return checked; }
                break;
            case 'neoSetRange':
                if ((node.rgb === undefined) === (node.color === undefined)) return fail(nodePath, 'expected exactly one of rgb or color');
                checked = numeric(node.index, `${nodePath}.index`); if (!checked.valid) return checked;
                checked = numeric(node.count, `${nodePath}.count`, {min: 0}); if (!checked.valid) return checked;
                checked = node.color !== undefined ? expression(node.color, 'color', `${nodePath}.color`) : rgb(node.rgb, `${nodePath}.rgb`); if (!checked.valid) return checked;
                break;
            case 'neoDim':
                checked = numeric(node.percent, `${nodePath}.percent`, {min: 0, max: 100}); if (!checked.valid) return checked;
                break;
            case 'neoSeen':
                checked = numeric(node.order, `${nodePath}.order`, {expressionAllowed: false, min: 0, max: 5}); if (!checked.valid) return checked;
                break;
            case 'neoSetHsv':
                checked = numeric(node.index, `${nodePath}.index`); if (!checked.valid) return checked;
                if (!Array.isArray(node.hsv) || node.hsv.length !== 3) return fail(`${nodePath}.hsv`, 'expected three numeric HSV components');
                for (let component = 0; component < 3; component++) { checked = numeric(node.hsv[component], `${nodePath}.hsv[${component}]`, {min: 0, max: component === 0 ? 99 : 100}); if (!checked.valid) return checked; }
                break;
            case 'neoFill':
                if ((node.rgb === undefined) === (node.color === undefined)) return fail(nodePath, 'expected exactly one of rgb or color');
                checked = node.color !== undefined ? expression(node.color, 'color', `${nodePath}.color`) : rgb(node.rgb, `${nodePath}.rgb`); if (!checked.valid) return checked;
                break;
            case 'neoRainbow':
                checked = numeric(node.offset, `${nodePath}.offset`, {min: 0, max: 1535}); if (!checked.valid) return checked;
                break;
            case 'neoShift':
                checked = numeric(node.step, `${nodePath}.step`); if (!checked.valid) return checked;
                break;
            case 'wait':
                if (node.seconds && typeof node.seconds === 'object') {
                    checked = expression(node.seconds, 'number', `${nodePath}.seconds`);
                } else {
                    const ms = Math.round(node.seconds * 1000);
                    checked = typeof node.seconds === 'number' && Number.isFinite(node.seconds) && node.seconds >= 0 && Number.isSafeInteger(ms) && ms <= 0xFFFFFFFF
                        ? {valid: true} : fail(`${nodePath}.seconds`, 'invalid seconds literal or millisecond range');
                }
                if (!checked.valid) return checked;
                break;
            case 'repeat':
                checked = numeric(node.count, `${nodePath}.count`, {min: 0, max: 1000000}); if (!checked.valid) return checked;
                checked = require('body'); if (!checked.valid) return checked;
                if (!Array.isArray(node.body)) return fail(`${nodePath}.body`, 'expected statement list');
                break;
            case 'if':
                checked = expression(node.condition, 'boolean', `${nodePath}.condition`); if (!checked.valid) return checked;
                checked = require('body'); if (!checked.valid) return checked;
                if (!Array.isArray(node.body)) return fail(`${nodePath}.body`, 'expected statement list');
                if (node.elseBody !== undefined && !Array.isArray(node.elseBody)) return fail(`${nodePath}.elseBody`, 'expected statement list');
                break;
            case 'repeatUntil':
                checked = expression(node.condition, 'boolean', `${nodePath}.condition`); if (!checked.valid) return checked;
                checked = require('body'); if (!checked.valid) return checked;
                if (!Array.isArray(node.body)) return fail(`${nodePath}.body`, 'expected statement list');
                break;
            case 'waitUntil':
                checked = expression(node.condition, 'boolean', `${nodePath}.condition`); if (!checked.valid) return checked;
                break;
            case 'neoBatch':
                checked = require('body'); if (!checked.valid) return checked;
                if (!Array.isArray(node.body)) return fail(`${nodePath}.body`, 'expected statement list');
                break;
            case 'forever':
                checked = require('body'); if (!checked.valid) return checked;
                if (!Array.isArray(node.body)) return fail(`${nodePath}.body`, 'expected statement list');
                break;
            case 'neoShow':
            case 'neoClear':
                break;
            }
            if (node.body !== undefined) {
                const nested = visit(node.body, `${nodePath}.body`);
                if (!nested.valid) return nested;
            }
            if (node.elseBody !== undefined) {
                const nested = visit(node.elseBody, `${nodePath}.elseBody`);
                if (!nested.valid) return nested;
            }
        }
        return {valid: true};
    };
    const checkedProgram = visit(script.body, 'scripts[0].body');
    if (!checkedProgram.valid) return checkedProgram;
    let usesNeo = false;
    const gpioUses = [];
    const pwmUses = [];
    const adcUses = [];
    const servoUses = [];
    const distanceConfigs = [];
    let usesDistance = false;
    const servoConfigs = [];
    visitIrTree(script.body, (node, path) => {
        if (node.type === 'neoBegin') usesNeo = true;
        if (['pinMode', 'digitalWrite', 'analogWrite'].includes(node.type)) gpioUses.push({pin: node.pin, path: `${path}.pin`});
        if (node.type === 'analogWrite') pwmUses.push({pin: node.pin, sourceBlockId: node.sourceBlockId});
        if (node.type === 'digitalRead') gpioUses.push({pin: node.pin, path});
        if (node.type === 'analogRead') adcUses.push({channel: node.channel, path, sourceBlockId: node.sourceBlockId});
        if (node.type === 'servo') servoUses.push({pin: node.pin, path, sourceBlockId: node.sourceBlockId});
        if (node.type === 'servoConfig') servoConfigs.push(node);
        if (node.type === 'distanceConfig') distanceConfigs.push(node);
        if (node.type === 'distanceRead') usesDistance = true;
    }, 'scripts[0].body');
    if (usesNeo && gpioUses.some(use => use.pin === 8)) return fail('ir', 'D8/PC6 is reserved while NeoPixel is enabled');
    for (const servo of servoUses) {
        const conflict = gpioUses.find(use => use.pin === servo.pin);
        if (conflict) return fail(servo.path, `servo D${servo.pin} conflicts with GPIO/PWM use on the same physical pin`, servo.sourceBlockId);
    }
    for (const adc of adcUses) {
        const pin = getAnalogChannel(adc.channel)?.pin;
        if (gpioUses.some(use => use.pin === pin)) return fail(adc.path, `ADC A${adc.channel} shares D${pin}; this program also configures or reads it as GPIO/PWM`);
        if (servoUses.some(use => use.pin === pin)) return fail(adc.path, `ADC A${adc.channel} shares D${pin} with servo output`, adc.sourceBlockId);
    }
    const distancePins = distanceConfigs.flatMap(config => [config.echo, config.trig]);
    if (usesDistance) distancePins.push(3, 4);
    for (const pin of distancePins) {
        if (usesNeo && pin === 8) return fail('ir', 'D8/PC6 is reserved while NeoPixel is enabled');
        if (gpioUses.some(use => use.pin === pin)) return fail('ir', `distance sensor pin D${pin} conflicts with GPIO/PWM use`, distanceConfigs.find(config => config.echo === pin || config.trig === pin)?.sourceBlockId);
        if (servoUses.some(use => use.pin === pin)) return fail(servoUses.find(use => use.pin === pin).path, `distance sensor pin D${pin} conflicts with servo output`, servoUses.find(use => use.pin === pin).sourceBlockId);
        const adc = adcUses.find(use => getAnalogChannel(use.channel)?.pin === pin);
        if (adc) return fail(adc.path, `ADC A${adc.channel} shares D${pin} with the distance sensor`, adc.sourceBlockId);
    }
    const timers = new Map();
    const statements = allStatementNodes(script.body);
    const firstServo = statements.findIndex(node => node.type === 'servo');
    const firstServoConfig = statements.findIndex(node => node.type === 'servoConfig');
    const hasConditionalConfig = statements.some(node => ['if', 'repeat', 'repeatUntil', 'forever'].includes(node.type) && allStatementNodes([...(node.body || []), ...(node.elseBody || [])]).some(child => child.type === 'servoConfig'));
    const servoFrequencies = new Set(servoConfigs.map(config => config.freqHz));
    if (firstServo < 0 || firstServoConfig < 0 || firstServo < firstServoConfig || hasConditionalConfig) servoFrequencies.add(50);
    const addTimerUse = (pin, frequency, path, kind) => {
        const output = kind === 'servo' ? getServoPin(pin) : getPwmPin(pin);
        if (!output) return;
        const timer = kind === 'servo' ? output.timer : output.pwm;
        const uses = timers.get(timer) || [];
        uses.push({frequency, path, kind, pin});
        timers.set(timer, uses);
    };
    for (const node of allStatementNodes(script.body)) {
        if (node.type === 'analogWrite') addTimerUse(node.pin, 1000, node.sourceBlockId, 'PWM');
        if (node.type === 'servo') {
            for (const frequency of servoFrequencies) addTimerUse(node.pin, frequency, node.sourceBlockId, 'servo');
        }
    }
    for (const [timer, uses] of timers) {
        const frequencies = new Set(uses.map(use => use.frequency));
        if (frequencies.size > 1) return fail('ir', `${timer} is assigned conflicting PWM/servo frequencies: ${[...frequencies].join(', ')} Hz`, uses.find(use => use.kind === 'servo')?.path);
    }
    for (const servo of servoUses) {
        const servoTimer = getServoPin(servo.pin)?.timer;
        if (!servoTimer) continue;
        for (const pwm of pwmUses) {
            if (getPwmPin(pwm.pin)?.pwm !== servoTimer) continue;
            const frequencies = [...servoFrequencies];
            if (frequencies.some(frequency => frequency !== 1000)) return fail(servo.path, `${servoTimer} cannot provide 1 kHz PWM and servo frequency ${frequencies.join(', ')} Hz at the same time`, servo.sourceBlockId);
        }
    }
    return {valid: true};
}

function allStatementNodes(nodes, result = []) {
    for (const node of nodes || []) {
        result.push(node);
        if (Array.isArray(node.body)) allStatementNodes(node.body, result);
        if (Array.isArray(node.elseBody)) allStatementNodes(node.elseBody, result);
    }
    return result;
}

export function lowerExpressionToC(expression, variables = new Map(), tempOffset = 0) {
    const checked = validateExpression(expression, variables);
    if (!checked.valid) throw new Error(`Invalid expression IR at ${checked.path}: ${checked.message}`);
    let temporary = tempOffset;
    const emit = node => {
        if (node.type === 'number') {
            if (!Number.isInteger(node.value) || node.value < -2147483648 || node.value > 2147483647) throw new Error(`Numeric literal at ${node.sourceBlockId} is outside the Phase 1 integer range.`);
            if (node.value === -2147483648) return '(-2147483647 - 1)';
            return String(node.value);
        }
        if (node.type === 'boolean') return node.value ? '1' : '0';
        if (node.type === 'neoGetColor') return `neo_get_color(${emit(node.index)})`;
        if (node.type === 'digitalRead') return `uiap_gpio_read(${node.pin}u)`;
        if (node.type === 'analogRead') return `uiap_adc_read(${node.channel}u)`;
        if (node.type === 'distanceRead') return 'uiap_distance_read()';
        if (node.type === 'variable') {
            const symbol = variables instanceof Map ? variables.get(node.variableId).cName : variables[node.variableId].cName;
            if (!/^v_[A-Za-z0-9_]+$/.test(symbol || '')) throw new Error(`Invalid C symbol for variable ID ${node.variableId}.`);
            return symbol;
        }
        if (node.type === 'unary') return node.operator === 'not' ? `(!${emit(node.operand)})` : `uiap_i32_neg(${emit(node.operand)})`;
        const left = emit(node.left);
        const right = emit(node.right);
        if (expressionHasRead(node) && !['and', 'or'].includes(node.operator)) {
            const leftTemp = temporary++;
            const rightTemp = temporary++;
            const operation = {add: `uiap_i32_add(uiap_expr_tmp[${leftTemp}],uiap_expr_tmp[${rightTemp}])`, subtract: `uiap_i32_sub(uiap_expr_tmp[${leftTemp}],uiap_expr_tmp[${rightTemp}])`, multiply: `uiap_i32_mul(uiap_expr_tmp[${leftTemp}],uiap_expr_tmp[${rightTemp}])`, divide: `uiap_i32_div_exact(uiap_expr_tmp[${leftTemp}],uiap_expr_tmp[${rightTemp}])`, mod: `uiap_i32_mod(uiap_expr_tmp[${leftTemp}],uiap_expr_tmp[${rightTemp}])`, equals: `(uiap_expr_tmp[${leftTemp}]==uiap_expr_tmp[${rightTemp}])`, lt: `(uiap_expr_tmp[${leftTemp}]<uiap_expr_tmp[${rightTemp}])`, gt: `(uiap_expr_tmp[${leftTemp}]>uiap_expr_tmp[${rightTemp}])`}[node.operator];
            return `((uiap_expr_tmp[${leftTemp}]=(${left})),(uiap_expr_tmp[${rightTemp}]=(${right})),${operation})`;
        }
        const checkedOperators = {add: 'add', subtract: 'sub', multiply: 'mul', divide: 'div_exact', mod: 'mod'};
        if (checkedOperators[node.operator]) return `uiap_i32_${checkedOperators[node.operator]}(${left}, ${right})`;
        const symbols = {equals: '==', lt: '<', gt: '>', and: '&&', or: '||'};
        return `((${left}) ${symbols[node.operator]} (${right}))`;
    };
    return emit(expression);
}

export function checkedArithmeticC() {
    return [
        'static void uiap_runtime_fault(void) { for (;;) { } }',
        'static u32 uiap_udiv(u32 n,u32 d,u32 *r) { u32 q=0u,rem=0u,i; if(!d) uiap_runtime_fault(); for(i=32u;i>0u;--i) { rem=(rem<<1)|((n>>(i-1u))&1u); if(rem>=d) { rem-=d; q|=(1u<<(i-1u)); } } *r=rem; return q; }',
        'static int uiap_i32_add(int a,int b) { if ((b>0 && a>2147483647-b)||(b<0 && a<(-2147483647-1)-b)) uiap_runtime_fault(); return a+b; }',
        'static int uiap_i32_sub(int a,int b) { if ((b<0 && a>2147483647+b)||(b>0 && a<(-2147483647-1)+b)) uiap_runtime_fault(); return a-b; }',
        'static int uiap_i32_neg(int a) { if (a==(-2147483647-1)) uiap_runtime_fault(); return -a; }',
        'static int uiap_i32_mul(int a,int b) { u32 x=(u32)a, y=(u32)b, acc=0u, limit=((a<0) != (b<0))?0x80000000u:0x7FFFFFFFu; if(a<0)x=0u-x; if(b<0)y=0u-y; while(y) { if(y&1u) { if(x>limit || acc>limit-x) uiap_runtime_fault(); acc+=x; } y>>=1; if(y) { if(x>limit/2u) uiap_runtime_fault(); x<<=1; } } if(((a<0)!=(b<0)) && acc) { if(acc==0x80000000u) return (-2147483647-1); return -(int)acc; } return (int)acc; }',
        'static int uiap_i32_div_exact(int a,int b) { u32 r,q,ua=(u32)a,ub=(u32)b; if(!b || (a==(-2147483647-1) && b==-1)) uiap_runtime_fault(); if(a<0)ua=0u-ua; if(b<0)ub=0u-ub; q=uiap_udiv(ua,ub,&r); if(r) uiap_runtime_fault(); if((a<0)!=(b<0)) { if(q==0x80000000u) return (-2147483647-1); return -(int)q; } return (int)q; }',
        'static int uiap_i32_mod(int a,int b) { u32 r,q,ua=(u32)a,ub=(u32)b; if(!b || (a==(-2147483647-1) && b==-1)) uiap_runtime_fault(); if(a<0)ua=0u-ua; if(b<0)ub=0u-ub; q=uiap_udiv(ua,ub,&r); (void)q; if(r && ((a<0)!=(b<0))) r=ub-r; if((b<0) && r) { if(r==0x80000000u) return (-2147483647-1); return -(int)r; } return (int)r; }'
    ].join('\n');
}
