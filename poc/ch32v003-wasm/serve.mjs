import {createReadStream, existsSync, statSync} from 'node:fs';
import {createServer} from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const servedRoots = new Map([
    ['/poc/ch32v003-wasm/', path.resolve(repositoryRoot, 'poc/ch32v003-wasm')],
    ['/wasm-toolchain/', path.resolve(repositoryRoot, '.poc/wasm-toolchain')]
]);
const exactFiles = new Map([
    ['/poc/ch32v003-wasm/', path.resolve(repositoryRoot, 'poc/ch32v003-wasm/index.html')],
    ['/uiapduino.mjs', path.resolve(repositoryRoot, 'xcratch/dist/uiapduino.mjs')],
    ['/uiapduino.mjs.map', path.resolve(repositoryRoot, 'xcratch/dist/uiapduino.mjs.map')],
    ['/poc/ch32v003-wasm/rv003usbFlasher.js', path.resolve(repositoryRoot, 'scratch-vm/src/extensions/scratch3_uiapduino/rv003usbFlasher.js')],
    ['/ScratchUiapduino.ino.bin', path.resolve(repositoryRoot, 'sketches/ScratchUiapduino.ino.bin')]
]);
const types = {
    '.c': 'text/plain; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.ld': 'text/plain; charset=utf-8',
    '.s': 'text/plain; charset=utf-8',
    '.wasm': 'application/wasm'
};

function resolveFilename(pathname) {
    const exact = exactFiles.get(pathname);
    if (exact) return exact;

    for (const [prefix, root] of servedRoots) {
        if (!pathname.startsWith(prefix)) continue;
        const relative = pathname.slice(prefix.length);
        if (!relative || relative.split('/').some(part => !part || part === '.' || part === '..')) return null;
        const filename = path.resolve(root, relative);
        return filename.startsWith(`${root}${path.sep}`) ? filename : null;
    }
    return null;
}

createServer((request, response) => {
    const corsHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Access-Control-Request-Private-Network',
        'Access-Control-Allow-Private-Network': 'true',
        'Cross-Origin-Resource-Policy': 'cross-origin'
    };
    if (request.method === 'OPTIONS') {
        response.writeHead(204, corsHeaders).end();
        return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
        response.writeHead(405, {...corsHeaders, Allow: 'GET, HEAD, OPTIONS'}).end('Method not allowed');
        return;
    }
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const filename = resolveFilename(pathname);
    if (!filename || !existsSync(filename) || !statSync(filename).isFile()) {
        response.writeHead(404, corsHeaders).end('Not found');
        return;
    }
    response.writeHead(200, {
        'Content-Type': types[path.extname(filename)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        ...corsHeaders
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(filename).pipe(response);
}).listen(8765, '127.0.0.1', () => {
    console.log('UIAPduino local integration server:');
    console.log('  Extension: http://127.0.0.1:8765/uiapduino.mjs');
    console.log('  Builder:   http://127.0.0.1:8765/poc/ch32v003-wasm/standalone.html');
    console.log('  Wasm:      http://127.0.0.1:8765/wasm-toolchain/');
});
