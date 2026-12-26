import assert from 'node:assert/strict';
import test from 'node:test';
import {generateC} from './c-generator.mjs';
import {
    binaryExpression,
    booleanExpression,
    numberExpression,
    unaryExpression,
    validateExpression,
    variableExpression,
    lowerExpressionToC,
    checkedArithmeticC,
    validateProgramIR
} from './expression.mjs';

test('expression IR carries abstract Scratch value types and source block IDs', () => {
    const expr = binaryExpression('add', numberExpression(5, 'five'), numberExpression(2, 'two'), 'number', 'add');
    assert.deepEqual(validateExpression(expr), {valid: true, valueType: 'number'});
    assert.equal(expr.sourceBlockId, 'add');
    assert.equal(expr.left.valueType, 'number');
    assert.equal(JSON.stringify(expr).includes('int32_t'), false);
    assert.equal(JSON.stringify(expr).includes('"C"'), false);
});

test('boolean and unary expressions validate their declared types', () => {
    const expr = unaryExpression('not', booleanExpression(false, 'false'), 'boolean', 'not');
    assert.deepEqual(validateExpression(expr), {valid: true, valueType: 'boolean'});
});

test('variable references are resolved by ID and checked against metadata', () => {
    const variables = new Map([['var-id', {valueType: 'number'}]]);
    assert.equal(validateExpression(variableExpression('var-id', 'number', 'reporter'), variables).valid, true);
    assert.match(validateExpression(variableExpression('wrong', 'number', 'reporter'), variables).message, /unknown variable ID/);
});

test('invalid IR is rejected for missing provenance, types, and operators', () => {
    assert.equal(validateExpression({type: 'number', valueType: 'number', value: 1}).valid, false);
    const bad = binaryExpression('divide', booleanExpression(true, 'a'), numberExpression(2, 'b'), 'number', 'div');
    assert.match(validateExpression(bad).message, /valueType mismatch/);
    const unknown = {...numberExpression(1, 'n'), type: 'rawC'};
    assert.match(validateExpression(unknown).message, /unsupported expression node type/);
});

test('C lowering routes checked integer operations through fault-aware helpers', () => {
    const expr = binaryExpression('divide', numberExpression(5, 'five'), numberExpression(2, 'two'), 'number', 'divide');
    assert.equal(lowerExpressionToC(expr), 'uiap_i32_div_exact(5, 2)');
    const helpers = checkedArithmeticC();
    assert.match(helpers, /if\(!d\)/);
    assert.match(helpers, /uiap_udiv/);
    assert.doesNotMatch(helpers, /\ba\s*%\s*b|\ba\s*\/\s*b/);
    assert.match(helpers, /uiap_runtime_fault/);
    assert.match(lowerExpressionToC(unaryExpression('negate', numberExpression(1, 'one'), 'number', 'neg')), /uiap_i32_neg/);
    assert.throws(() => lowerExpressionToC(numberExpression(1.5, 'fraction')), /integer range/);
});

test('program IR requires the expression schema version and validates nested source nodes', () => {
    const good = {version: 2, scripts: [{event: 'greenFlag', body: [{type: 'if', sourceBlockId: 'if', condition: booleanExpression(true, 'true'), body: []}]}]};
    assert.deepEqual(validateProgramIR(good), {valid: true});
    assert.match(validateProgramIR({...good, version: 1}).message, /version 2/);
    assert.doesNotThrow(() => generateC({version: 2, scripts: [{event: 'greenFlag', body: []}]}));
    assert.throws(() => generateC({version: 2, scripts: [{event: 'greenFlag', body: [{type: 'future', sourceBlockId: '', body: []}]}]}), /Invalid IR/);
});
