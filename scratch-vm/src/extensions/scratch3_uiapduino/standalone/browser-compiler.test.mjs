import assert from 'node:assert/strict';
import test from 'node:test';
import {compileProjectInBrowser, formatBlockErrors} from './browser-compiler.mjs';

function runtimeWithSupportedScript() {
    return {targets: [{
        name: 'Stage',
        blocks: {
            flag: {id: 'flag', opcode: 'event_whenflagclicked', topLevel: true, parent: null, next: 'forever', inputs: {}},
            forever: {id: 'forever', opcode: 'control_forever', topLevel: false, parent: 'flag', next: null, inputs: {SUBSTACK: [2, null]}}
        }
    }]};
}

test('browser compiler builds C from the live runtime and uses a same-origin Blob worker', async () => {
    const originalFetch = globalThis.fetch;
    const originalWorker = globalThis.Worker;
    const workerCalls = [];
    globalThis.fetch = async url => {
        assert.match(String(url), /127\.0\.0\.1:8765\/poc\/ch32v003-wasm\/worker\.js/);
        return {ok: true, text: async () => '/* worker source */'};
    };
    globalThis.Worker = class {
        constructor(url, options) {
            workerCalls.push({url, options});
        }
        postMessage(message) {
            assert.equal(message.type, 'compile');
            assert.match(message.source, /uiap_enable_reset_to_bootloader/);
            queueMicrotask(() => this.onmessage({data: {
                type: 'result',
                report: {binBytes: 4, addressesFit: true, underFlashLimit: true, underRamLimit: true, entry: '0x0'},
                bin: Uint8Array.from([1, 2, 3, 4]).buffer,
                elf: Uint8Array.from([5, 6]).buffer
            }}));
        }
        terminate() {}
    };

    try {
        const result = await compileProjectInBrowser(runtimeWithSupportedScript(), 'http://127.0.0.1:8765/uiapduino.mjs');
        assert.equal(result.bin.byteLength, 4);
        assert.equal(result.elf.byteLength, 2);
        assert.equal(result.report.entry, '0x0');
        assert.equal(workerCalls.length, 1);
        assert.match(workerCalls[0].url, /^blob:/);
        assert.deepEqual(workerCalls[0].options, {type: 'classic'});
    } finally {
        globalThis.fetch = originalFetch;
        if (originalWorker === undefined) delete globalThis.Worker;
        else globalThis.Worker = originalWorker;
    }
});

test('unsupported Scratch blocks stop before fetching or starting the compiler', async () => {
    const originalFetch = globalThis.fetch;
    let fetched = false;
    globalThis.fetch = async () => {
        fetched = true;
        throw new Error('must not load compiler');
    };
    try {
        await assert.rejects(
            compileProjectInBrowser({targets: [{
                name: 'Sprite1',
                blocks: {
                    flag: {id: 'flag', opcode: 'event_whenflagclicked', topLevel: true, parent: null, next: 'unknown', inputs: {}},
                    unknown: {id: 'unknown', opcode: 'looks_say', topLevel: false, parent: 'flag', next: null, inputs: {}}
                }
            }]}, 'http://127.0.0.1:8765/uiapduino.mjs'),
            error => {
                assert.ok(error.blockErrors.length > 0);
                assert.match(formatBlockErrors(error.blockErrors), /Sprite1/);
                return true;
            }
        );
        assert.equal(fetched, false);
    } finally {
        globalThis.fetch = originalFetch;
    }
});
