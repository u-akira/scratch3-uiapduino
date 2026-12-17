/*
 * Small compatibility surface for Scratch extension metadata and Cast helpers.
 *
 * These values mirror scratch-vm's extension-support/argument-type and
 * block-type enums. Keeping them local lets the Xcratch module bundle build
 * without importing Scratch VM source files. Cast methods here intentionally
 * cover only methods used by this extension.
 */

export const ArgumentType = Object.freeze({
    ANGLE: 'angle',
    BOOLEAN: 'Boolean',
    COLOR: 'color',
    NUMBER: 'number',
    STRING: 'string'
});

export const BlockType = Object.freeze({
    BOOLEAN: 'Boolean',
    BUTTON: 'button',
    COMMAND: 'command',
    HAT: 'hat',
    LOOP: 'loop',
    REPORTER: 'reporter'
});

function number(value) {
    if (typeof value === 'number') return Number.isNaN(value) ? 0 : value;
    const converted = Number(value);
    return Number.isNaN(converted) ? 0 : converted;
}

function rgbFromHex(value) {
    const hex = value.slice(1);
    if (/^[\da-f]{3}$/i.test(hex)) {
        return hex.split('').map(channel => parseInt(channel + channel, 16));
    }
    if (/^[\da-f]{6}$/i.test(hex)) {
        return [0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
    }
    return [0, 0, 0];
}

const Cast = Object.freeze({
    toNumber: number,
    toString: value => String(value),
    toRgbColorList: value => {
        if (typeof value === 'string' && value.startsWith('#')) return rgbFromHex(value);
        const color = number(value) >>> 0;
        return [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff];
    }
});

export default Cast;
