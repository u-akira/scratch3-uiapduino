import assert from 'node:assert/strict';
import test from 'node:test';
import FirmwareOperationDialog, {
    RESTORE_FIRMWARE_SHA256,
    validateBuildArtifact,
    validateRestoreArtifact
} from './firmware-operation-dialog.mjs';

class FakeElement {
    constructor(tagName) {
        this.tagName = tagName;
        this.children = [];
        this.listeners = new Map();
        this.dataset = {};
        this.style = {cssText: ''};
        this.attributes = {};
        this.hidden = false;
        this.disabled = false;
        this.textContent = '';
    }

    append(...children) { this.children.push(...children); }
    addEventListener(type, listener) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(listener);
    }
    removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
    setAttribute(name, value) { this.attributes[name] = value; }
    remove() { this.removed = true; }
    async click() {
        if (this.disabled || this.hidden) return;
        for (const listener of this.listeners.get('click') || []) await listener({type: 'click'});
    }
    find(predicate) {
        if (predicate(this)) return this;
        for (const child of this.children) {
            const found = child.find(predicate);
            if (found) return found;
        }
        return null;
    }
}

class FakeDocument extends FakeElement {
    constructor() {
        super('#document');
        this.body = new FakeElement('body');
    }
    createElement(tagName) { return new FakeElement(tagName); }
}

function makeElf({machine = 0xf3, entry = 0, flags = 9, physicalAddress = 0, fileBytes = 3} = {}) {
    const elf = new Uint8Array(84);
    elf.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1]);
    const view = new DataView(elf.buffer);
    view.setUint16(16, 2, true);
    view.setUint16(18, machine, true);
    view.setUint32(20, 1, true);
    view.setUint32(24, entry, true);
    view.setUint32(28, 52, true);
    view.setUint32(36, flags, true);
    view.setUint16(40, 52, true);
    view.setUint16(42, 32, true);
    view.setUint16(44, 1, true);
    view.setUint32(52, 1, true);
    view.setUint32(64, physicalAddress, true);
    view.setUint32(68, fileBytes, true);
    view.setUint32(72, fileBytes, true);
    return elf;
}

const goodBuild = () => ({
    bin: Uint8Array.from([1, 2, 3]),
    elf: makeElf(),
    report: {
        machine: '0xf3', elfFlags: '0x9', entry: '0x0', loadStart: '0x0', loadEnd: '0x3',
        loadSegments: [{address: 0, physicalAddress: 0, fileBytes: 3, memoryBytes: 3}], addressesFit: true,
        flashBytes: 3, binBytes: 3, ramTotalBytes: 512,
        underFlashLimit: true, underRamLimit: true
    }
});

function makeDialog(overrides = {}) {
    const calls = {inspect: 0, compile: 0, request: 0, prepare: 0, flash: 0, restore: 0};
    const document = new FakeDocument();
    const dialog = new FirmwareOperationDialog({
        document,
        inspectProject: () => { calls.inspect++; return {source: 'unchanged'}; },
        compile: async () => { calls.compile++; return goodBuild(); },
        loadRestoreImage: () => ({bin: Uint8Array.from([9, 8, 7]), expectedSize: 3}),
        sha256: async () => 'build-hash',
        requestDevice: () => {
            calls.request++;
            return Promise.resolve([{vendorId: 0x1209, productId: 0xb803, opened: false}]);
        },
        prepareFlash: async () => { calls.prepare++; },
        flash: async () => { calls.flash++; return true; },
        afterRestore: async () => { calls.restore++; },
        ...overrides
    });
    const control = action => dialog.root.find(node => node.dataset?.action === action);
    return {dialog, calls, control};
}

test('COMMAND operation modal performs inspection only on open and compiles only after explicit click', async () => {
    const {dialog, calls, control} = makeDialog();
    dialog.open('build');
    assert.equal(calls.inspect, 1);
    assert.equal(calls.compile, 0);
    assert.equal(calls.request, 0);
    assert.equal(control('final').disabled, true);

    await control('compile').click();
    assert.equal(calls.compile, 1);
    assert.equal(calls.request, 0);
    assert.equal(control('final').disabled, false);
    assert.match(dialog.details.textContent, /CH32V003/);
    assert.match(dialog.details.textContent, /build-hash/);
    dialog.dispose();
});

test('cancel before final confirmation never requests or flashes a device', async () => {
    const {dialog, calls, control} = makeDialog();
    dialog.open('build');
    await control('compile').click();
    control('cancel').click();
    assert.equal(calls.request, 0);
    assert.equal(calls.flash, 0);
    assert.equal(dialog.root, null);
});

test('final user click is the only path that requests a device and starts flashing', async () => {
    const {dialog, calls, control} = makeDialog();
    dialog.open('build');
    await control('compile').click();
    const finalClick = control('final').click();
    assert.equal(calls.request, 1);
    assert.equal(calls.flash, 0);
    await finalClick;
    assert.equal(calls.prepare, 1);
    assert.equal(calls.flash, 1);
    assert.match(dialog.status.textContent, /成功/);
    dialog.dispose();
});

test('a second final click while device selection is pending cannot duplicate the operation', async () => {
    let releaseSelection;
    const selected = new Promise(resolve => { releaseSelection = resolve; });
    const {dialog, calls, control} = makeDialog({requestDevice: () => {
        calls.request++;
        return selected;
    }});
    dialog.open('build');
    await control('compile').click();
    const first = control('final').click();
    const second = control('final').click();
    assert.equal(calls.request, 1);
    releaseSelection([{vendorId: 0x1209, productId: 0xb803, opened: false}]);
    await Promise.all([first, second]);
    assert.equal(calls.flash, 1);
    dialog.dispose();
});

test('unsupported blocks and compiler errors keep final write disabled', async () => {
    const unsupported = makeDialog({
        inspectProject: () => { throw Object.assign(new Error('unsupported'), {blockErrors: [{target: 'Sprite1', opcode: 'unsupported', blockId: 'b1', reason: 'not supported'}]}); }
    });
    unsupported.dialog.open('build');
    assert.equal(unsupported.control('compile').disabled, true);
    assert.equal(unsupported.control('final').disabled, true);
    assert.equal(unsupported.calls.request, 0);
    unsupported.dialog.dispose();

    const failed = makeDialog({compile: async () => { throw new Error('compile failed'); }});
    failed.dialog.open('build');
    await failed.control('compile').click();
    assert.equal(failed.control('final').disabled, true);
    assert.equal(failed.calls.request, 0);
    failed.dialog.dispose();
});

test('restore BIN must match its pinned size and digest', async () => {
    const goodSha = async () => RESTORE_FIRMWARE_SHA256;
    const image = await validateRestoreArtifact(Uint8Array.from([1, 2, 3]), goodSha, 3);
    assert.equal(image.sha256, RESTORE_FIRMWARE_SHA256);
    await assert.rejects(validateRestoreArtifact(Uint8Array.from([1, 2]), goodSha, 3), /サイズ/);
    await assert.rejects(validateRestoreArtifact(Uint8Array.from([1, 2, 3]), async () => 'wrong', 3), /SHA-256/);
});

test('invalid ELF placement, flash size, RAM size and BIN report are rejected', () => {
    assert.throws(() => validateBuildArtifact({...goodBuild(), report: {...goodBuild().report, machine: '0x3'}}), /ELF/);
    assert.throws(() => validateBuildArtifact({...goodBuild(), report: {...goodBuild().report, loadStart: '0x8000000'}}), /ロード先/);
    assert.throws(() => validateBuildArtifact({...goodBuild(), elf: makeElf({flags: 1})}), /ELF/);
    assert.throws(() => validateBuildArtifact({...goodBuild(), elf: makeElf({physicalAddress: 0x4000})}), /ロード先/);
    assert.throws(() => validateBuildArtifact({...goodBuild(), report: {...goodBuild().report, flashBytes: 16385}}), /Flash/);
    assert.throws(() => validateBuildArtifact({...goodBuild(), report: {...goodBuild().report, ramTotalBytes: 2049}}), /RAM/);
    assert.throws(() => validateBuildArtifact({...goodBuild(), report: {...goodBuild().report, binBytes: 4}}), /サイズ/);
});

test('restore operation waits for explicit confirmation and verifies device identity', async () => {
    const flushRestoreValidation = () => new Promise(resolve => setImmediate(resolve));
    const mismatched = makeDialog({
        sha256: async () => RESTORE_FIRMWARE_SHA256,
        requestDevice: () => Promise.resolve([{vendorId: 0x1234, productId: 0x5678}])
    });
    mismatched.dialog.open('restore');
    await flushRestoreValidation();
    assert.equal(mismatched.calls.request, 0);
    assert.equal(mismatched.control('final').disabled, false);
    await mismatched.control('final').click();
    assert.equal(mismatched.calls.flash, 0);
    assert.match(mismatched.dialog.error.textContent, /1209:B803/);
    mismatched.dialog.dispose();

    const restore = makeDialog({sha256: async () => RESTORE_FIRMWARE_SHA256});
    restore.dialog.open('restore');
    await flushRestoreValidation();
    await restore.control('final').click();
    assert.equal(restore.calls.flash, 1);
    assert.equal(restore.calls.restore, 1);
    restore.dialog.dispose();
});
