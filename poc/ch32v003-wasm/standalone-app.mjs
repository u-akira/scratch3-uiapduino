import rv003usbFlasher from './rv003usbFlasher.js';

const sourceBox = document.querySelector('#source');
const errorsBox = document.querySelector('#errors');
const compileButton = document.querySelector('#compile');
const flashButton = document.querySelector('#flash');
const restoreButton = document.querySelector('#restore');
const downloadLink = document.querySelector('#download');
const summary = document.querySelector('#summary');
const log = document.querySelector('#log');
let generatedBin;
let generatedReport;
let binUrl;
let received = false;

function writeLog(text) {
    log.textContent += `${text}\n`;
    log.scrollTop = log.scrollHeight;
}

function showErrors(errors) {
    errorsBox.replaceChildren();
    if (!errors.length) {
        errorsBox.textContent = '未対応ブロックはありません。';
        return;
    }
    for (const error of errors) {
        const item = document.createElement('li');
        item.textContent = `${error.target} / ${error.blockName || error.opcode} / ${error.opcode} / block ${error.blockId}: ${error.reason}`;
        errorsBox.append(item);
    }
}

function digest(bytes) {
    return crypto.subtle.digest('SHA-256', bytes).then(result => [...new Uint8Array(result)]
        .map(value => value.toString(16).padStart(2, '0')).join(''));
}

function runFlasher(bin, label, expectedSha) {
    return (async () => {
        const sha = await digest(bin);
        if (expectedSha && sha !== expectedSha) throw new Error(`${label} SHA-256 mismatch: ${sha}`);
        const recovery = '復帰時はボタンを押しながらUSBを接続し直し、この画面の復元操作を行います。';
        if (!window.confirm(`${label}\nサイズ: ${bin.byteLength} bytes\nSHA-256: ${sha}\n\n通常のXcratch接続は切断されます。\n${recovery}\n\nブートモードの1209:B803へ書き込みますか？`)) return;
        const ok = await rv003usbFlasher(bin, status => writeLog(`${label}: step ${status.step}, ${status.offset}/${status.size} bytes`));
        if (!ok) throw new Error(`${label}の書き込みに失敗しました。ブートモードとデバイス選択を確認してください。`);
        writeLog(`${label}: 書き込み・照合完了。アプリ起動を要求しました。`);
    })();
}

compileButton.addEventListener('click', () => {
    if (!received || sourceBox.value.length === 0) return;
    compileButton.disabled = true;
    flashButton.disabled = true;
    log.textContent = '';
    summary.textContent = '';
    downloadLink.hidden = true;
    if (binUrl) URL.revokeObjectURL(binUrl);
    const workerUrl = new URL('./worker.js', location.href);
    workerUrl.searchParams.set('toolchain', new URLSearchParams(location.search).get('toolchain') || '../../.poc/wasm-toolchain/');
    const worker = new Worker(workerUrl, {type: 'classic'});
    worker.onmessage = async event => {
        const message = event.data;
        if (message.type === 'log') writeLog(message.message);
        if (message.type === 'error') {
            writeLog(message.message);
            compileButton.disabled = false;
            worker.terminate();
        }
        if (message.type === 'result') {
            generatedBin = new Uint8Array(message.bin);
            generatedReport = message.report;
            const sha = await digest(generatedBin);
            summary.textContent = `Flash ${generatedReport.flashBytes}/16384 bytes、RAM ${generatedReport.ramBytes} + stack ${generatedReport.stackBytes} = ${generatedReport.ramTotalBytes}/2048 bytes、ELF ${generatedReport.elfBytes} bytes、BIN ${generatedReport.binBytes} bytes、SHA-256 ${sha}、entry ${generatedReport.entry}`;
            binUrl = URL.createObjectURL(new Blob([generatedBin], {type: 'application/octet-stream'}));
            downloadLink.href = binUrl;
            downloadLink.download = 'uiapduino-standalone.bin';
            downloadLink.hidden = false;
            flashButton.disabled = !generatedReport.addressesFit || !generatedReport.underFlashLimit || !generatedReport.underRamLimit;
            writeLog('生成成功。実行アドレスはFlash alias 0x00000000、物理書き込み先は0x08000000です。');
            compileButton.disabled = false;
            worker.terminate();
        }
    };
    worker.onerror = event => {
        writeLog(event.message || 'Wasm worker failed.');
        compileButton.disabled = false;
        worker.terminate();
    };
    worker.postMessage({type: 'compile', source: sourceBox.value});
});

flashButton.addEventListener('click', async () => {
    flashButton.disabled = true;
    try {
        await runFlasher(generatedBin, 'Scratch生成BIN', null);
    } catch (error) {
        writeLog(error.message);
    } finally {
        flashButton.disabled = false;
    }
});

restoreButton.addEventListener('click', async () => {
    restoreButton.disabled = true;
    try {
        const response = await fetch('../../ScratchUiapduino.ino.bin', {cache: 'no-store'});
        if (!response.ok) throw new Error(`復元BINの取得に失敗しました: HTTP ${response.status}`);
        const bin = new Uint8Array(await response.arrayBuffer());
        await runFlasher(bin, '通常ファームウェア', '16e3f82d30db48e26d0f4108158a44c8bc9141c84c390204c5021100ba35375b');
    } catch (error) {
        writeLog(error.message);
    } finally {
        restoreButton.disabled = false;
    }
});

function receiveProject(event) {
    const parentOrigin = new URLSearchParams(location.search).get('parentOrigin');
    if (event.source !== window.opener || (parentOrigin && event.origin !== parentOrigin) || !event.data || event.data.type !== 'uiapduino-standalone-project') return;
    received = true;
    window.removeEventListener('message', receiveProject);
    sourceBox.value = event.data.source || '';
    showErrors(event.data.errors || []);
    compileButton.disabled = !event.data.source || (event.data.errors || []).length > 0;
    if (event.data.errors?.length) writeLog('未対応ブロックが残っているため、ビルドと書き込みを停止しました。');
}

window.addEventListener('message', receiveProject);
const ready = () => window.opener?.postMessage({type: 'uiapduino-standalone-ready'}, '*');
ready();
const readyTimer = setInterval(() => {
    if (received || !window.opener || window.opener.closed) clearInterval(readyTimer);
    else ready();
}, 500);
