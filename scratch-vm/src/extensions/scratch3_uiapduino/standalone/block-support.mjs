// Extension blocks marked as directly compilable in the Scratch palette.
// Standard Scratch blocks are validated by the frontend and don't get an
// extension-specific checkmark here.
export const standaloneExtensionOpcodes = Object.freeze(new Set([
    'pinMode', 'digitalWrite',
    'neoBegin', 'neoBrightness', 'neoSetColor', 'neoFill',
    'neoShow', 'neoClear', 'neoRainbow', 'neoShift'
]));

export const standaloneExtensionConstraints = Object.freeze({
    pinMode: 'D2 output only',
    digitalWrite: 'D2 only; numeric VALUE, zero is LOW and nonzero is HIGH',
    neoBegin: 'COUNT is a literal from 1 to 64; BRIGHTNESS is a literal clamped to 0..100',
    neoBrightness: 'numeric expression, rounded and clamped to 0..100',
    neoSetColor: 'INDEX is Scratch 1-based; out of configured range is a no-op; COLOR is literal',
    neoFill: 'COLOR is literal',
    neoShow: 'no arguments',
    neoClear: 'no arguments',
    neoRainbow: 'numeric OFFSET wraps every 100 units',
    neoShift: 'numeric STEP is rounded and wraps by configured LED count'
});
