import assert from 'node:assert/strict';

Object.defineProperty(globalThis, 'navigator', {value: {hid: {}}, configurable: true});
const moduleUrl = new URL('../dist/uiapduino.mjs', import.meta.url);
const extensionModule = await import(moduleUrl.href);

assert.ok(extensionModule.entry, 'module must export entry');
assert.equal(extensionModule.entry.extensionId, 'uiapduino');
assert.equal(extensionModule.entry.extensionURL, 'https://tarosay.github.io/scratch3-uiapduino/uiapduino.mjs');
assert.equal(typeof extensionModule.blockClass, 'function', 'module must export blockClass');

class RuntimeStub {
    static PROJECT_STOP_ALL = 'PROJECT_STOP_ALL';

    constructor() {
        this.targets = [];
    }

    on() {}
    registerPeripheralExtension() {}
}

const extension = new extensionModule.blockClass(new RuntimeStub());
const info = extension.getInfo();
assert.equal(info.id, 'uiapduino');
assert.ok(info.blocks.some(block => block.opcode === 'openStandaloneBuild' && block.blockType === 'command'));
assert.ok(!info.blocks.some(block => block.opcode === 'standaloneBuild'));
assert.ok(info.blocks.some(block => block.opcode === 'openFirmwareRestore' && block.blockType === 'command'));
assert.ok(info.blocks.some(block => block.opcode === 'digitalWrite'));
const operationModes = [];
extension._openFirmwareOperation = mode => operationModes.push(mode);
extension.openStandaloneBuild();
extension.openFirmwareRestore();
assert.deepEqual(operationModes, ['build', 'restore']);
console.log('Xcratch module exports and UIAPduino block metadata verified.');
