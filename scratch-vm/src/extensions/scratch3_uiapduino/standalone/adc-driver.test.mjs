import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import test from 'node:test';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {generateAdcDriverC, generateAdcWaitHelperC} from './adc-driver.mjs';

test('ADC wait helper uses a bounded non-underflowing poll count for clear and set flags', t => {
    assert.doesNotMatch(generateAdcDriverC(), /timeout--/);
    assert.equal((generateAdcDriverC().match(/uiap_adc_wait\(/g) || []).length, 4);
    if (process.platform !== 'win32') return t.skip('MSVC host compiler harness is Windows-only.');
    const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    const vs = spawnSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], {encoding: 'utf8', windowsHide: true});
    if (vs.status !== 0 || !vs.stdout.trim()) return t.skip('Visual Studio host compiler is unavailable.');
    const vcvars = path.join(vs.stdout.trim(), 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
    const directory = mkdtempSync(path.join(tmpdir(), 'uiap-adc-wait-'));
    try {
        const sourcePath = path.join(directory, 'adc_wait.c');
        const executablePath = path.join(directory, 'adc_wait.exe');
        const batchPath = path.join(directory, 'build.cmd');
        writeFileSync(sourcePath, [
            '#include <stdio.h>',
            'typedef unsigned int u32;',
            generateAdcWaitHelperC(),
            'int main(void) { volatile u32 reg=0u; if(!uiap_adc_wait(&reg,1u,0u,1u)) return 1; if(uiap_adc_wait(&reg,1u,1u,1u)) return 2; reg=1u; if(!uiap_adc_wait(&reg,1u,1u,1u)) return 3; if(uiap_adc_wait(&reg,1u,0u,1u)) return 4; if(uiap_adc_wait(&reg,1u,1u,0u)) return 5; puts("ADC wait clear/set/boundary/timeout passed"); return 0; }'
        ].join('\n'));
        writeFileSync(batchPath, `@echo off\r\ncall "${vcvars}" >nul\r\nif errorlevel 1 exit /b 1\r\ncl /nologo /TC /O2 "${sourcePath}" /Fe:"${executablePath}"\r\nexit /b %errorlevel%\r\n`);
        const build = spawnSync('cmd.exe', ['/d', '/c', batchPath], {encoding: 'utf8', windowsHide: true});
        assert.equal(build.status, 0, `host ADC C compile failed:\n${build.stdout}\n${build.stderr}`);
        const run = spawnSync(executablePath, [], {encoding: 'utf8', windowsHide: true});
        assert.equal(run.status, 0, `host ADC wait behavior failed: ${run.stderr}`);
        assert.match(run.stdout, /passed/);
        t.diagnostic(run.stdout.trim());
    } finally {
        rmSync(directory, {recursive: true, force: true});
    }
});
