import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import test from 'node:test';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {generateNeoPixelDriverC} from './neopixel-driver.mjs';

test('NeoPixel helpers preserve logical colors and batch flush semantics in host C', t => {
    if (process.platform !== 'win32') return t.skip('MSVC host compiler harness is Windows-only.');
    const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    const vs = spawnSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], {encoding: 'utf8', windowsHide: true});
    if (vs.status !== 0 || !vs.stdout.trim()) return t.skip('Visual Studio host compiler is unavailable.');
    const vcvars = path.join(vs.stdout.trim(), 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
    const directory = mkdtempSync(path.join(tmpdir(), 'uiap-neopixel-'));
    try {
        let driver = generateNeoPixelDriverC();
        assert.match(driver, /neo_wrap_hue\(h\)/);
        assert.match(driver, /sector=neo_div_u32\(h6,100u\); f=neo_mod_u32\(h6,100u\)/);
        assert.doesNotMatch(driver, /h%100|h6\/100u|h6%100u/);
        const showStart = driver.indexOf('static void neo_show(void)\n{');
        const showEnd = driver.indexOf('\nstatic void neo_prepare_scaled(void)', showStart);
        assert.ok(showStart >= 0 && showEnd > showStart, 'locate hardware sender for host stub');
        driver = driver.slice(0, showStart) + 'static int neo_show_calls;\nstatic void neo_show(void) { ++neo_show_calls; neo_dirty=0u; }' + driver.slice(showEnd);
        const source = [
            '#include <limits.h>',
            '#include <stdio.h>',
            '#include <stdlib.h>',
            'typedef unsigned int u32; typedef unsigned char u8; typedef unsigned short u16;',
            'static u32 reg_spi_stat,reg_spi_data,reg_spi_ctlr,reg_gpio_cfglr,reg_gpio_bcr,reg_rcc;',
            '#define SPI1_STATR reg_spi_stat', '#define SPI1_DATAR reg_spi_data', '#define SPI1_CTLR1 reg_spi_ctlr',
            '#define GPIOC_CFGLR reg_gpio_cfglr', '#define GPIOC_BCR reg_gpio_bcr', '#define RCC_APB2PCEN reg_rcc',
            'static void uiap_wait_milliseconds(u32 ms) { (void)ms; }',
            driver,
            'static u32 ref_hsv(int h,int s,int v) { double hue=((h%100)+100)%100/100.0, sat=s/100.0, val=v/100.0, pos=hue*6.0, f=pos-(int)pos, p=val*(1.0-sat), q=val*(1.0-f*sat), t=val*(1.0-(1.0-f)*sat), r,g,b; int sector=(int)pos; if(sector==0){r=val;g=t;b=p;} else if(sector==1){r=q;g=val;b=p;} else if(sector==2){r=p;g=val;b=t;} else if(sector==3){r=p;g=q;b=val;} else if(sector==4){r=t;g=p;b=val;} else {r=val;g=p;b=q;} return ((u32)(r*255.0+0.5)<<16)|((u32)(g*255.0+0.5)<<8)|(u32)(b*255.0+0.5); }',
            'int main(void) { int before,maxdiff=0; static const u8 expected[6][3]={{50,100,25},{50,25,100},{100,50,25},{25,100,50},{25,50,100},{100,25,50}}; if(neo_wrap_hue(INT_MIN)!=52u || neo_wrap_hue(INT_MAX)!=47u || neo_wrap_hue(-101)!=99u || neo_wrap_hue(-100)!=0u || neo_wrap_hue(-1)!=99u) return 17; neo_set_order(5u); neo_begin(4u,100u); if(neo_show_calls!=1 || neo_order!=5u || neo_get_color(1)!=0u) return 1;',
            'for(u32 order=0;order<6u;order++) for(u32 level=0;level<=100u;level+=50u) { u32 scale=neo_div_u32(level*255u+50u,100u)+1u; neo_set_order(order); neo_set_brightness(level); neo_set_pixel(0u,100u,50u,25u); neo_prepare_scaled(); for(u32 c=0;c<3u;c++) if(neo_scaled_grb[c]!=(u8)(((u32)expected[order][c]*scale)>>8)) return 12; if(neo_get_color(1)!=0x643219u) return 13; }',
            'for(u32 order=0;order<6u;order++) { neo_set_order(order); neo_begin(4u,100u); if(neo_order!=order) return 14; neo_set_pixel(0u,100u,50u,25u); neo_prepare_scaled(); for(u32 c=0;c<3u;c++) if(neo_scaled_grb[c]!=expected[order][c]) return 15; if(neo_get_color(1)!=0x643219u) return 16; }',
            'neo_set_color(1,0x123456u); if(neo_get_color(1)!=0x123456u) return 2; neo_set_order(2u); if(neo_get_color(1)!=0x123456u) return 11;',
            'neo_set_brightness(10u); if(neo_get_color(1)!=0x123456u) return 3; neo_auto_show();',
            'neo_set_range_color(3,INT_MAX,0xABCDEFu); if(neo_get_color(3)!=0xABCDEFu || neo_get_color(4)!=0xABCDEFu) return 4;',
            'if(neo_get_color(INT_MAX)!=0u || neo_get_color(0)!=0u) return 5;',
            'neo_set_color(1,0x123456u); neo_dim(50); if(neo_get_color(1)!=0x091A2Bu || neo_get_color(3)!=0x566778u) return 6;',
            'before=neo_show_calls; neo_batch_begin(); neo_set_rgb(1,1,2,3); neo_batch_begin(); neo_fill(4u,5u,6u); neo_batch_end(); if(neo_show_calls!=before) return 7; neo_batch_end(); if(neo_show_calls!=before+1) return 8;',
            'before=neo_show_calls; neo_batch_begin(); neo_fill(1u,1u,1u); neo_show(); neo_set_rgb(2,2,2,2); neo_batch_end(); if(neo_show_calls!=before+2) return 9;',
            'neo_batch_begin(); for(int h=0;h<100;h++) for(int sat=0;sat<=100;sat++) for(int val=0;val<=100;val++) { u32 actual,expected; int er,eg,eb; neo_set_hsv(1,h,sat,val); actual=neo_get_color(1); expected=ref_hsv(h,sat,val); er=(int)((actual>>16)&255u)-(int)((expected>>16)&255u); eg=(int)((actual>>8)&255u)-(int)((expected>>8)&255u); eb=(int)(actual&255u)-(int)(expected&255u); if(er>1||er< -1||eg>1||eg< -1||eb>1||eb< -1) return 10; if((er<0?-er:er)>maxdiff)maxdiff=er<0?-er:er; if((eg<0?-eg:eg)>maxdiff)maxdiff=eg<0?-eg:eg; if((eb<0?-eb:eb)>maxdiff)maxdiff=eb<0?-eb:eb; } neo_batch_end(); printf(\"HSV max channel delta: %d\\n\",maxdiff);',
            'return 0; }'
        ].join('\n');
        const sourcePath = path.join(directory, 'neopixel.c');
        const objectPath = path.join(directory, 'neopixel.obj');
        const executablePath = path.join(directory, 'neopixel.exe');
        const batchPath = path.join(directory, 'build.cmd');
        writeFileSync(sourcePath, source);
        writeFileSync(batchPath, `@echo off\r\ncall "${vcvars}" >nul\r\nif errorlevel 1 exit /b 1\r\ncl /nologo /TC /O2 "${sourcePath}" /Fo:"${objectPath}" /Fe:"${executablePath}"\r\nexit /b %errorlevel%\r\n`);
        const build = spawnSync('cmd.exe', ['/d', '/c', batchPath], {encoding: 'utf8', windowsHide: true});
        assert.equal(build.status, 0, `host C compile failed:\n${build.stdout}\n${build.stderr}`);
        const run = spawnSync(executablePath, [], {encoding: 'utf8', windowsHide: true});
        assert.equal(run.status, 0, `host NeoPixel behavior failed with code ${run.status}: ${run.stderr}`);
        assert.match(run.stdout, /HSV max channel delta: 0|HSV max channel delta: 1/);
        t.diagnostic(run.stdout.trim());
    } finally {
        rmSync(directory, {recursive: true, force: true});
    }
});
