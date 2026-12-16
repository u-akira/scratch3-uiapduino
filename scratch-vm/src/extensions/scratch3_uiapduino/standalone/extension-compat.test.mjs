import assert from 'node:assert/strict';
import test from 'node:test';
import Cast, {ArgumentType, BlockType} from '../extension-compat.mjs';

test('extension metadata uses Scratch VM string enum values', () => {
    assert.equal(ArgumentType.ANGLE, 'angle');
    assert.equal(ArgumentType.COLOR, 'color');
    assert.equal(ArgumentType.NUMBER, 'number');
    assert.equal(ArgumentType.STRING, 'string');
    assert.equal(BlockType.BOOLEAN, 'Boolean');
    assert.equal(BlockType.COMMAND, 'command');
    assert.equal(BlockType.HAT, 'hat');
    assert.equal(BlockType.LOOP, 'loop');
    assert.equal(BlockType.REPORTER, 'reporter');
});

test('Cast compatibility preserves the methods used by UIAPduino', () => {
    assert.equal(Cast.toNumber('not a number'), 0);
    assert.equal(Cast.toNumber(Number.NaN), 0);
    assert.equal(Cast.toString(12), '12');
    assert.deepEqual(Cast.toRgbColorList('#f08'), [255, 0, 136]);
    assert.deepEqual(Cast.toRgbColorList('#123456'), [18, 52, 86]);
    assert.deepEqual(Cast.toRgbColorList(0x123456), [18, 52, 86]);
    assert.deepEqual(Cast.toRgbColorList('#invalid'), [0, 0, 0]);
});
