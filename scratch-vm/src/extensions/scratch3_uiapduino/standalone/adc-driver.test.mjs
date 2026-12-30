import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import test from 'node:test';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {generateAdcDriverC, generateAdcRegisterHelpersC, generateAdcWaitHelperC} from './adc-driver.mjs';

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
        writeFileSync(batchPath, `@echo off\r\ncall "${vcvars}" >nul\r\nif errorlevel 1 exit /b 1\r\npushd "${directory}"\r\ncl /nologo /TC /O2 "${sourcePath}" /Fe:"${executablePath}"\r\nset result=%errorlevel%\r\npopd\r\nexit /b %result%\r\n`);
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

test('ADC register helpers use WCH clock/trigger fields and preserve unrelated RCC bits', t => {
    const driver = generateAdcDriverC();
    const configureClock = driver.indexOf('RCC_CFGR0=uiap_adc_configure_clock(RCC_CFGR0)');
    const configureTrigger = driver.indexOf('ADC1_CTLR2=uiap_adc_configure_trigger(ADC1_CTLR2)');
    const powerOn = driver.indexOf('ADC1_CTLR2|=1u; /* power on */');
    const resetCalibration = driver.indexOf('ADC1_CTLR2|=1u<<3');
    const calibration = driver.indexOf('ADC1_CTLR2|=1u<<2');
    const startConversion = driver.indexOf('ADC1_CTLR2=uiap_adc_start_conversion(ADC1_CTLR2)');
    const waitEoc = driver.indexOf('uiap_adc_wait(&ADC1_STATR,1u<<1,1u,timeout)');
    const readData = driver.indexOf('return ADC1_RDATAR&1023u');
    assert.ok(configureClock < configureTrigger && configureTrigger < powerOn);
    assert.ok(powerOn < resetCalibration && resetCalibration < calibration);
    assert.ok(startConversion < waitEoc && waitEoc < readData);
    assert.match(generateAdcRegisterHelpersC(), /0xF800u\)\|0x4000u/);
    assert.match(generateAdcRegisterHelpersC(), /0x000E0000u/);
    assert.match(generateAdcRegisterHelpersC(), /0x00500000u/);
    if (process.platform !== 'win32') return t.skip('MSVC host compiler harness is Windows-only.');
    const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    const vs = spawnSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], {encoding: 'utf8', windowsHide: true});
    if (vs.status !== 0 || !vs.stdout.trim()) return t.skip('Visual Studio host compiler is unavailable.');
    const vcvars = path.join(vs.stdout.trim(), 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
    const directory = mkdtempSync(path.join(tmpdir(), 'uiap-adc-registers-'));
    try {
        const sourcePath = path.join(directory, 'adc_registers.c');
        const executablePath = path.join(directory, 'adc_registers.exe');
        const batchPath = path.join(directory, 'build.cmd');
        writeFileSync(sourcePath, [
            '#include <stdio.h>',
            'typedef unsigned int u32;',
            generateAdcRegisterHelpersC(),
            'int main(void) { u32 rcc=0xA5A5FFFFu; u32 configured=uiap_adc_configure_clock(rcc); if((configured&0xF800u)!=0x4000u) return 1; if((configured&~0xF800u)!=(rcc&~0xF800u)) return 2; if((24000000u/4u)!=6000000u) return 3; u32 ctlr2=0x80000001u; u32 trigger=uiap_adc_configure_trigger(ctlr2); if((trigger&0x000E0000u)!=0x000E0000u) return 4; if((trigger&~(7u<<17))!=(ctlr2&~(7u<<17))) return 5; if((trigger&0x00500000u)!=0u) return 6; u32 started=uiap_adc_start_conversion(trigger); if((started&0x00500000u)!=0x00500000u) return 7; puts("ADC RCC/EXTSEL/SWSTART register checks passed"); return 0; }'
        ].join('\n'));
        writeFileSync(batchPath, `@echo off\r\ncall "${vcvars}" >nul\r\nif errorlevel 1 exit /b 1\r\npushd "${directory}"\r\ncl /nologo /TC /O2 "${sourcePath}" /Fe:"${executablePath}"\r\nset result=%errorlevel%\r\npopd\r\nexit /b %result%\r\n`);
        const build = spawnSync('cmd.exe', ['/d', '/c', batchPath], {encoding: 'utf8', windowsHide: true});
        assert.equal(build.status, 0, `host ADC register C compile failed:\n${build.stdout}\n${build.stderr}`);
        const run = spawnSync(executablePath, [], {encoding: 'utf8', windowsHide: true});
        assert.equal(run.status, 0, `host ADC register behavior failed: ${run.stderr}`);
        assert.match(run.stdout, /passed/);
        t.diagnostic(run.stdout.trim());
    } finally {
        rmSync(directory, {recursive: true, force: true});
    }
});
