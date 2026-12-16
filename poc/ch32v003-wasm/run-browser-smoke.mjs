import {spawn} from 'node:child_process';
import {mkdtemp, readFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const profile = await mkdtemp(path.join(os.tmpdir(), 'uiapduino-wasm-chrome-'));
const child = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'
], {stdio: 'ignore'});

let ws;
try {
    let activePort;
    for (let attempt = 0; attempt < 100; attempt++) {
        try {
            activePort = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0];
            break;
        } catch {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }
    if (!activePort) throw new Error('Chrome did not start its DevTools endpoint.');
    const targets = await (await fetch(`http://127.0.0.1:${activePort}/json/list`)).json();
    const page = targets.find(target => target.type === 'page');
    if (!page) throw new Error('Chrome has no page target.');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, {once: true});
        ws.addEventListener('error', reject, {once: true});
    });
    let nextId = 0;
    const pending = new Map();
    ws.addEventListener('message', event => {
        const message = JSON.parse(event.data);
        if (message.id && pending.has(message.id)) {
            const {resolve, reject} = pending.get(message.id);
            pending.delete(message.id);
            if (message.error) reject(new Error(message.error.message));
            else resolve(message.result);
        }
    });
    const call = (method, params = {}) => new Promise((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, {resolve, reject});
        ws.send(JSON.stringify({id, method, params}));
    });
    await call('Page.enable');
    await call('Runtime.enable');
    await call('Page.navigate', {url: 'http://127.0.0.1:8765/poc/ch32v003-wasm/browser-smoke.html'});
    const result = await call('Runtime.evaluate', {
        expression: `new Promise(resolve => { const deadline = Date.now() + 120000; const timer = setInterval(() => { const el = document.querySelector('#result'); if (el?.dataset.status) { clearInterval(timer); resolve({status: el.dataset.status, text: el.textContent}); } else if (Date.now() > deadline) { clearInterval(timer); resolve({status: 'timeout', text: el?.textContent || document.documentElement.innerText}); } }, 200); })`,
        awaitPromise: true,
        returnByValue: true
    });
    console.log(JSON.stringify(result.result.value, null, 2));
    if (result.result.value?.status !== 'success') process.exitCode = 1;
} finally {
    ws?.close();
    child.kill();
}
