import rv003usbWebflasher from '../../scratch-vm/src/extensions/scratch3_uiapduino/rv003usbFlasher.js';

const images = {
    diagnostic: {
        url: './build-alias-pc0-diagnostic/wasm.bin',
        bytes: 248,
        sha256: '1129cc4b64929063d069d9ea6bcc872bb655e91a149a67cf5d0d6ab787cdbaae'
    },
    restore: {
        url: '../../sketches/ScratchUiapduino.ino.bin',
        bytes: 12204,
        sha256: '16e3f82d30db48e26d0f4108158a44c8bc9141c84c390204c5021100ba35375b'
    }
};

const status = document.querySelector('#status');
const log = document.querySelector('#log');
const ready = document.querySelector('#ready');
const buttons = [
    document.querySelector('#flashDiagnostic'),
    document.querySelector('#restore')
];
const verifiedImages = {};

function hex(bytes) {
    return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function inspectImage(name, image) {
    const response = await fetch(image.url);
    if (!response.ok) throw new Error(`${image.url}: HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const digest = hex(await crypto.subtle.digest('SHA-256', bytes));
    const ok = bytes.length === image.bytes && digest === image.sha256;
    verifiedImages[name] = ok ? bytes : null;
    return `${name}: ${bytes.length} bytes; SHA-256 ${digest}; ${ok ? '一致' : '不一致'}`;
}

try {
    const reports = await Promise.all(Object.entries(images).map(([name, image]) => inspectImage(name, image)));
    status.textContent = [
        ...reports,
        '',
        '修正済み診断BIN: Flash 0x08000000..0x080000ff (64-byte単位で4ページを処理)。実行aliasは0x00000000。',
        '復元BIN: Flash 0x08000000..0x08002fbf (64-byte単位で191ページを処理)。',
        '診断BINと復元BINのサイズ・SHA-256が一致した場合に限り、書き込み前確認後にボタンを有効化します。'
    ].join('\n');
    const verified = Object.values(verifiedImages).every(Boolean);
    ready.disabled = !verified;
    ready.addEventListener('change', () => buttons.forEach(button => { button.disabled = !ready.checked; }));
} catch (error) {
    status.textContent = `イメージ検査失敗: ${error.message}\n書き込みは無効です。`;
}

async function flash(name) {
    if (!['diagnostic', 'restore'].includes(name) || !ready.checked || !verifiedImages[name]) return;
    const title = name === 'diagnostic' ? '修正済み内蔵LED診断BIN' : '元のUIAPduinoファームウェア';
    log.textContent = `${title}を書き込みます。WebHID選択画面で 1209:B803 を確認してください。`;
    buttons.forEach(button => { button.disabled = true; });
    try {
        const ok = await rv003usbWebflasher(verifiedImages[name], progress => {
            log.textContent = `${title}: step ${progress.step}, ${progress.offset}/${progress.size} bytes`;
        });
        log.textContent += ok
            ? '\n書き込みと照合に成功し、ブートローダからアプリ起動を要求しました。実機のLED/USB状態を確認してください。'
            : '\nフラッシャが失敗を返しました。電源を切らず、手順を追加せず、表示された状態を記録してください。';
    } catch (error) {
        log.textContent += `\n例外: ${error?.message || String(error)}`;
    } finally {
        buttons.forEach(button => { button.disabled = !ready.checked; });
    }
}

document.querySelector('#flashDiagnostic').addEventListener('click', () => flash('diagnostic'));
document.querySelector('#restore').addEventListener('click', () => flash('restore'));
