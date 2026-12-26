import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import test from 'node:test';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {generateC} from './c-generator.mjs';
import {
    binaryExpression,
    colorExpression,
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

test('color reporter expressions stay abstract and validate a numeric LED index', () => {
    const color = colorExpression(numberExpression(1, 'index'), 'get-color');
    assert.deepEqual(validateExpression(color), {valid: true, valueType: 'color'});
    assert.match(lowerExpressionToC(color), /neo_get_color\(1\)/);
    assert.equal(validateExpression({...color, index: booleanExpression(true, 'bad-index')}).valid, false);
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
    assert.throws(() => lowerExpressionToC(numberExpression(1.5, 'fraction')), /signed 32-bit numeric literal/);
});

test('checked arithmetic helpers execute correct 32-bit boundary behavior on a host C compiler', t => {
    if (process.platform !== 'win32') return t.skip('MSVC host compiler harness is Windows-only.');
    const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    const vs = spawnSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], {encoding: 'utf8', windowsHide: true});
    if (vs.status !== 0 || !vs.stdout.trim()) return t.skip('Visual Studio host compiler is unavailable.');
    const vcvars = path.join(vs.stdout.trim(), 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
    const directory = mkdtempSync(path.join(tmpdir(), 'uiap-arithmetic-'));
    try {
        const sourcePath = path.join(directory, 'arithmetic.c');
        const objectPath = path.join(directory, 'arithmetic.obj');
        const executablePath = path.join(directory, 'arithmetic.exe');
        const batchPath = path.join(directory, 'build.cmd');
        const helpers = checkedArithmeticC().replace(
            'static void uiap_runtime_fault(void) { for (;;) { } }',
            'static void uiap_runtime_fault(void) { exit(86); }'
        );
        writeFileSync(sourcePath, [
            '#include <stdio.h>',
            '#include <stdlib.h>',
            '#include <string.h>',
            'typedef unsigned int u32;',
            helpers,
            'int main(int argc, char **argv) { int a, b, result; if (argc != 4) return 2; a=atoi(argv[2]); b=atoi(argv[3]);',
            'if (!strcmp(argv[1], "add")) result=uiap_i32_add(a,b);',
            'else if (!strcmp(argv[1], "sub")) result=uiap_i32_sub(a,b);',
            'else if (!strcmp(argv[1], "mul")) result=uiap_i32_mul(a,b);',
            'else if (!strcmp(argv[1], "div")) result=uiap_i32_div_exact(a,b);',
            'else if (!strcmp(argv[1], "mod")) result=uiap_i32_mod(a,b);',
            'else if (!strcmp(argv[1], "neg")) result=uiap_i32_neg(a); else return 3;',
            'printf("%d\\n", result); return 0; }'
        ].join('\n'));
        writeFileSync(batchPath, `@echo off\r\ncall "${vcvars}" >nul\r\nif errorlevel 1 exit /b 1\r\ncl /nologo /TC /O2 "${sourcePath}" /Fo:"${objectPath}" /Fe:"${executablePath}"\r\nexit /b %errorlevel%\r\n`);
        const build = spawnSync('cmd.exe', ['/d', '/c', batchPath], {encoding: 'utf8', windowsHide: true});
        assert.equal(build.status, 0, `host C compile failed:\n${build.stdout}\n${build.stderr}`);

        const run = (op, a, b = 0) => spawnSync(executablePath, [op, String(a), String(b)], {encoding: 'utf8', windowsHide: true});
        const value = (op, a, b, expected) => {
            const result = run(op, a, b);
            assert.equal(result.status, 0, `${op}(${a}, ${b}) unexpectedly faulted: ${result.stderr}`);
            assert.equal(Number(result.stdout.trim()), expected, `${op}(${a}, ${b}) result`);
        };
        const fault = (op, a, b) => assert.equal(run(op, a, b).status, 86, `${op}(${a}, ${b}) must fault`);
        const min = -2147483648;
        const max = 2147483647;

        fault('mul', min, -1);
        fault('mul', -1, min);
        value('mul', min, 1, min);
        value('mul', min, 0, 0);
        value('mul', max, 1, max);
        fault('mul', max, 2);
        value('mul', max, -1, -max);
        value('mul', 46340, 46340, 2147395600);
        fault('mul', 46341, 46341);
        value('mul', -46340, 46340, -2147395600);
        value('mul', -46340, -46340, 2147395600);

        value('add', min, max, -1);
        fault('add', max, 1);
        fault('add', min, -1);
        value('sub', min, min, 0);
        fault('sub', min, 1);
        fault('sub', max, -1);
        value('neg', 1, 0, -1);
        fault('neg', min, 0);
        value('div', -6, 3, -2);
        value('div', min, 1, min);
        fault('div', 5, 2);
        fault('div', 1, 0);
        fault('div', min, -1);
        value('mod', 5, 3, 2);
        value('mod', -5, 3, 1);
        value('mod', 5, -3, -1);
        value('mod', -5, -3, -2);
        fault('mod', 1, 0);
    } finally {
        rmSync(directory, {recursive: true, force: true});
    }
});

test('program IR requires the expression schema version and validates nested source nodes', () => {
    const good = {version: 2, variables: [], scripts: [{event: 'greenFlag', body: [{type: 'if', sourceBlockId: 'if', condition: booleanExpression(true, 'true'), body: []}]}]};
    assert.deepEqual(validateProgramIR(good), {valid: true});
    assert.match(validateProgramIR({...good, version: 1}).message, /version 2/);
    assert.doesNotThrow(() => generateC({version: 2, variables: [], scripts: [{event: 'greenFlag', body: []}]}));
    assert.throws(() => generateC({version: 2, scripts: [{event: 'greenFlag', body: [{type: 'future', sourceBlockId: '', body: []}]}]}), /Invalid IR/);
});

test('IR v2 requires typed expressions in every expression position', () => {
    const invalid = {version: 2, variables: [], scripts: [{event: 'greenFlag', body: [{type: 'if', sourceBlockId: 'if', condition: 'v_x > 0', body: []}]}]};
    assert.equal(validateProgramIR(invalid).valid, false);
    assert.throws(() => generateC(invalid), /Invalid IR/);
});

test('IR v2 rejects unknown IDs, bad types, missing fields, and unknown statements', () => {
    const base = node => ({version: 2, variables: [], scripts: [{event: 'greenFlag', body: [node]}]});
    assert.equal(validateProgramIR(base({type: 'setVariable', sourceBlockId: 'set', variableId: 'missing', value: numberExpression(1, 'one')})).valid, false);
    assert.equal(validateProgramIR(base({type: 'if', sourceBlockId: 'if', condition: numberExpression(1, 'one'), body: []})).valid, false);
    assert.equal(validateProgramIR(base({type: 'repeat', sourceBlockId: 'repeat', body: []})).valid, false);
    assert.equal(validateProgramIR(base({type: 'future', sourceBlockId: 'future'})).valid, false);
    assert.equal(validateProgramIR(base({type: 'wait', sourceBlockId: 'wait', seconds: 0.1})).valid, true);
});

test('IR v2 rejects invalid numeric literals and malformed statements before C is returned', () => {
    const ir = {version: 2, variables: [], scripts: [{event: 'greenFlag', body: [{type: 'wait', sourceBlockId: 'wait', seconds: numberExpression(1.5, 'fraction')}]}]};
    assert.equal(validateProgramIR(ir).valid, false);
    assert.throws(() => generateC(ir), /Invalid IR/);
    assert.throws(() => generateC({version: 2, variables: [], scripts: [{event: 'greenFlag', body: [{type: 'neoFill', sourceBlockId: 'fill', rgb: [256, 0, 0]}]}]}), /Invalid IR/);
});

test('IR v1 keeps its legacy raw-C condition path and reports the actual version', () => {
    const legacy = {version: 1, scripts: [{event: 'greenFlag', body: [{type: 'if', condition: '1', body: []}]}]};
    assert.match(generateC(legacy), /Generated from Scratch IR v1/);
    const v2 = {version: 2, variables: [], scripts: [{event: 'greenFlag', body: []}]};
    assert.match(generateC(v2), /Generated from Scratch IR v2/);
});
