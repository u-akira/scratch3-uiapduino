import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import test from 'node:test';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {checkedArithmeticC} from './expression.mjs';
import {generateDistanceDriverC} from './distance-driver.mjs';

function hostCompiler() {
    if (process.platform !== 'win32') return {command: process.env.CC || 'cc'};
    const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    const vs = spawnSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], {encoding: 'utf8', windowsHide: true});
    return vs.status === 0 && vs.stdout.trim() ? {command: 'cmd.exe', vcvars: path.join(vs.stdout.trim(), 'VC', 'Auxiliary', 'Build', 'vcvars64.bat')} : undefined;
}

test('HC-SR04 bounded waits, recovery and integer-centimeter rounding execute in host C', t => {
    const compiler = hostCompiler();
    if (!compiler) return t.skip('Host C compiler is unavailable.');
    const generated = generateDistanceDriverC();
    const start = generated.indexOf('static u32 uiap_distance_elapsed');
    const end = generated.indexOf('static u32 uiap_distance_read', start);
    assert.ok(start >= 0 && end > start);
    const waitHelpers = generated.slice(start, end)
        .replace('static u32 uiap_distance_elapsed(u32 start) { return start-STK_CNTR; }', 'static u32 uiap_distance_elapsed(u32 start) { (void)start; return ++mock_ticks; }')
        .replace('u32 start=STK_CNTR;', 'u32 start=0u;');
    const directory = mkdtempSync(path.join(tmpdir(), 'uiap-distance-'));
    try {
        const sourcePath = path.join(directory, 'distance.c');
        const executablePath = path.join(directory, process.platform === 'win32' ? 'distance.exe' : 'distance');
        const source = [
            '#include <stdlib.h>', '#include <string.h>', 'typedef unsigned int u32; typedef unsigned char u8;',
            checkedArithmeticC().replace('static void uiap_runtime_fault(void) { for (;;) { } }', 'static void uiap_runtime_fault(void) { exit(86); }'),
            'static u32 mock_ticks=0u,mock_threshold=0u,mock_fall=0u;',
            'static u32 uiap_gpio_read(u32 pin) { (void)pin; return mock_fall ? mock_ticks<mock_threshold : mock_ticks>=mock_threshold; }',
            waitHelpers,
            'int main(void){u32 elapsed=0u;',
            'mock_ticks=0u;mock_threshold=5u;mock_fall=0u;if(!uiap_distance_wait(3u,1u,20u,&elapsed)||elapsed!=6u)return 1;',
            'mock_ticks=0u;mock_threshold=5u;mock_fall=1u;if(!uiap_distance_wait(3u,0u,20u,&elapsed)||elapsed!=6u)return 2;',
            'mock_ticks=0u;mock_threshold=100u;mock_fall=0u;if(uiap_distance_wait(3u,1u,7u,&elapsed)||elapsed!=7u)return 3;',
            'mock_ticks=0u;mock_threshold=100u;mock_fall=1u;if(uiap_distance_wait(3u,0u,7u,&elapsed)||elapsed!=7u)return 4;',
            'mock_ticks=0u;mock_threshold=2u;mock_fall=0u;if(!uiap_distance_wait(3u,1u,10u,&elapsed)||elapsed!=3u)return 5;',
            'if(uiap_distance_cm_from_us(28u)!=0u||uiap_distance_cm_from_us(29u)!=1u||uiap_distance_cm_from_us(86u)!=1u||uiap_distance_cm_from_us(87u)!=2u)return 6; return 0;}'
        ].join('\n');
        writeFileSync(sourcePath, source);
        if (process.platform === 'win32') {
            const batch = path.join(directory, 'build.cmd');
            writeFileSync(batch, `@echo off\r\ncall "${compiler.vcvars}" >nul\r\nif errorlevel 1 exit /b 1\r\ncl /nologo /TC /O2 "${sourcePath}" /Fe:"${executablePath}"\r\nexit /b %errorlevel%\r\n`);
            const build = spawnSync(compiler.command, ['/d', '/c', batch], {encoding: 'utf8', windowsHide: true});
            assert.equal(build.status, 0, `Host distance C build failed:\n${build.stdout}\n${build.stderr}`);
        } else {
            const build = spawnSync(compiler.command, ['-std=c99', '-O2', sourcePath, '-o', executablePath], {encoding: 'utf8'});
            assert.equal(build.status, 0, `Host distance C build failed:\n${build.stdout}\n${build.stderr}`);
        }
        const run = spawnSync(executablePath, [], {encoding: 'utf8', windowsHide: true});
        assert.equal(run.status, 0, `HC-SR04 wait/rounding simulation failed with ${run.status}.`);
        t.diagnostic('echo rise/fall, both timeouts, recovery, and 58 us/cm rounding passed');
    } finally {
        rmSync(directory, {recursive: true, force: true});
    }
});
