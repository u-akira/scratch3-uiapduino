import {projectTargetsFromRuntime, scratchToIR} from './scratch-frontend.mjs';
import {generateC} from './c-generator.mjs';

export function sha256Hex(bytes) {
    return crypto.subtle.digest('SHA-256', bytes).then(hash => [...new Uint8Array(hash)]
        .map(value => value.toString(16).padStart(2, '0')).join(''));
}

export function sourceForProject(runtime) {
    const {ir, errors} = scratchToIR(projectTargetsFromRuntime(runtime));
    if (errors.length) throw Object.assign(new Error('unsupported-blocks'), {blockErrors: errors});

    return {ir, source: generateC(ir)};
}

export function compileProjectInBrowser(runtime, extensionURL, onLog = () => {}) {
    let project;
    try {
        project = sourceForProject(runtime);
    } catch (error) {
        return Promise.reject(error);
    }
    const {ir, source} = project;

    const workerUrl = new URL('./poc/ch32v003-wasm/worker.js', extensionURL);
    const toolchainUrl = new URL('../../wasm-toolchain/', workerUrl);

    return fetch(workerUrl.href).then(response => {
        if (!response.ok) throw new Error(`Could not load the local compiler worker (HTTP ${response.status}).`);
        return response.text();
    }).then(workerSource => new Promise((resolve, reject) => {
        let worker;
        let workerBlobUrl;
        try {
            // External Xcratch extensions run on xcratch.github.io, so a worker
            // served from localhost is cross-origin. A Blob worker inherits the
            // page origin; it can then import the CORS-enabled local tool scripts.
            const config = {
                assetBaseUrl: new URL('./', workerUrl).href,
                toolchainUrl: toolchainUrl.href
            };
            const blob = new Blob([
                `self.UIAPDUINO_WORKER_CONFIG = ${JSON.stringify(config)};\n`,
                workerSource
            ], {type: 'text/javascript'});
            workerBlobUrl = URL.createObjectURL(blob);
            worker = new Worker(workerBlobUrl, {type: 'classic'});
        } catch (error) {
            reject(error);
            return;
        }
        const finish = callback => value => {
            worker.terminate();
            URL.revokeObjectURL(workerBlobUrl);
            callback(value);
        };
        worker.onmessage = event => {
            const message = event.data;
            if (message?.type === 'log') onLog(message.message);
            if (message?.type === 'error') finish(reject)(new Error(message.message));
            if (message?.type === 'result') {
                const bin = new Uint8Array(message.bin);
                const elf = new Uint8Array(message.elf);
                finish(resolve)({source, ir, bin, elf, report: message.report});
            }
        };
        worker.onerror = event => finish(reject)(new Error(event.message || 'Wasm worker failed.'));
        worker.postMessage({type: 'compile', source});
    }));
}

export function formatBlockErrors(errors) {
    return errors.map(error => (
        `${error.target} / ${error.blockName || error.opcode} / ${error.opcode} / block ${error.blockId}: ${error.reason}`
    )).join('\n');
}
