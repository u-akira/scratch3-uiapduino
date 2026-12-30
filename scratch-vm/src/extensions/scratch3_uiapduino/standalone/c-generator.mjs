import {generateNeoPixelDriverC} from './neopixel-driver.mjs';
import {checkedArithmeticC, expressionHasRead, expressionIrVersion, expressionTempCount, lowerExpressionToC, validateProgramIR, visitIrTree} from './expression.mjs';
import {generateAdcDriverC} from './adc-driver.mjs';
import {generatePwmDriverC} from './pwm-driver.mjs';
import {generateServoDriverC} from './servo-driver.mjs';
import {generateDistanceDriverC} from './distance-driver.mjs';
import {getDigitalPin} from './board-pins.mjs';

const indent = level => '    '.repeat(level);

function validateRgbLiteral(rgb, node) {
    const location = node.sourceBlockId || '(unknown block)';
    if (!Array.isArray(rgb) || rgb.length !== 3) throw new Error(`Invalid RGB literal at ${location}: expected exactly three channels.`);
    for (let channel = 0; channel < 3; channel++) {
        const value = rgb[channel];
        if (!Number.isInteger(value) || value < 0 || value > 255) {
            throw new Error(`Invalid RGB literal at ${location}: channel ${channel} must be an integer from 0 to 255.`);
        }
    }
    return rgb;
}

export function generateC(ir) {
    if (!ir || ![1, expressionIrVersion].includes(ir.version) || !Array.isArray(ir.scripts) || ir.scripts.length !== 1) {
        throw new Error('単独動作のC生成は、緑の旗スクリプト1本のIRを必要とします。');
    }
    if (ir.version === expressionIrVersion) {
        const validation = validateProgramIR(ir);
        if (!validation.valid) throw new Error(`Invalid IR at ${validation.path}: ${validation.message}`);
    } else if (ir.scripts[0]?.event !== 'greenFlag' || !Array.isArray(ir.scripts[0]?.body)) {
        throw new Error('Invalid legacy IR: expected one greenFlag script body.');
    } else {
        const nodes = [];
        visitIrTree(ir.scripts[0].body, value => { if (typeof value.type === 'string') nodes.push(value); });
        for (const node of nodes) {
            if (node.type === 'pinMode' && (node.pin !== 2 || node.mode !== 1)) throw new Error(`Invalid legacy pinMode at ${node.sourceBlockId || '(unknown block)'}: only D2 output mode 1 is supported.`);
            if (node.type === 'digitalWrite' && node.pin !== 2) throw new Error(`Invalid legacy digitalWrite pin D${String(node.pin)} at ${node.sourceBlockId || '(unknown block)'}.`);
            if (node.type === 'analogWrite' || node.type === 'digitalRead') throw new Error(`IR v1 does not support ${node.type}.`);
            if (node.type === 'analogRead') throw new Error('IR v1 does not support analogRead.');
            if (['servo', 'servoConfig', 'distanceConfig', 'distanceRead'].includes(node.type)) throw new Error(`IR v1 does not support ${node.type}.`);
            if (node.type === 'pinMode' && !getDigitalPin(node.pin)) throw new Error(`Reserved legacy GPIO pin D${String(node.pin)}.`);
        }
        if (nodes.some(node => node.type === 'neoBegin') && nodes.some(node => ['pinMode', 'digitalWrite'].includes(node.type) && node.pin === 8)) {
            throw new Error('D8/PC6 is reserved for NeoPixel while neoBegin is used.');
        }
    }
    const variableInfo = new Map((ir.variables || []).map(variable => [variable.id, variable]));
    const script = ir.scripts[0];
    const allNodes = [];
    const expressionRoots = [];
    visitIrTree(script.body, value => {
        if (typeof value.type !== 'string') return;
        allNodes.push(value);
        if (['number', 'boolean', 'variable', 'binary', 'unary', 'digitalRead', 'analogRead', 'distanceRead', 'neoGetColor'].includes(value.type)) expressionRoots.push(value);
    });
    const hasReadExpression = expressionRoots.some(value => {
        let found = false;
        visitIrTree(value, node => { if (['analogRead', 'digitalRead', 'distanceRead'].includes(node.type)) found = true; });
        return found;
    });
    const needsAdc = expressionRoots.some(value => {
        let found = false;
        visitIrTree(value, node => { if (node.type === 'analogRead') found = true; });
        return found;
    });
    const needsPwm = allNodes.some(node => node.type === 'analogWrite');
    const needsServo = allNodes.some(node => node.type === 'servo' || node.type === 'servoConfig');
    const needsDistance = allNodes.some(node => node.type === 'distanceRead' || node.type === 'distanceConfig');
    const callArgumentGroups = node => {
        if (node.type === 'neoSetColor') return [node.index, node.color];
        if (node.type === 'neoSetRgb') return [node.index, ...(node.rgb || [])];
        if (node.type === 'neoSetHsv') return [node.index, ...(node.hsv || [])];
        if (node.type === 'neoSetRange') return [node.index, node.count, node.color];
        return [];
    };
    const stagedCapacity = allNodes.reduce((max, node) => {
        const args = callArgumentGroups(node);
        if (!args.some(expressionHasRead)) return max;
        const slots = args.reduce((total, arg) => total + (arg?.type ? expressionTempCount(arg) + 1 : 0), 0);
        return Math.max(max, slots);
    }, 0);
    const tempSlots = Math.max(2, stagedCapacity, ...expressionRoots.map(expressionTempCount));
    if (script.event !== 'greenFlag') throw new Error('未対応の開始イベントです。');
    const lines = [
        `/* Generated from Scratch IR v${ir.version}. D2 maps to CH32V003 PC0. */`,
        'typedef unsigned int u32;',
        'typedef unsigned char u8;',
        'typedef unsigned short u16;',
        ...(hasReadExpression ? [`static int uiap_expr_tmp[${tempSlots}];`] : []),
        ...(ir.version === expressionIrVersion ? checkedArithmeticC().split('\n') : []),
        ...[...(ir.variables || [])].map(variable => {
            if (!Number.isInteger(variable.value) || variable.value < -2147483648 || variable.value > 2147483647 || !/^v_[A-Za-z0-9_]+$/.test(variable.cName || '')) throw new Error(`Invalid variable declaration ${variable.id}.`);
            return `static int ${variable.cName} = ${variable.value};`;
        }),
        '#define REG32(address) (*(volatile u32 *)(address))',
        '#define REG16(address) (*(volatile u16 *)(address))',
        '#define RCC_CFGR0 REG32(0x40021004u)',
        '#define RCC_APB2PCEN REG32(0x40021018u)',
        '#define GPIOC_CFGLR REG32(0x40011000u)',
        '#define GPIOC_INDR REG32(0x40011008u)',
        '#define GPIOC_BSHR REG32(0x40011010u)',
        '#define GPIOC_BCR REG32(0x40011014u)',
        '#define GPIOA_CFGLR REG32(0x40010800u)',
        '#define GPIOA_INDR REG32(0x40010808u)',
        '#define GPIOA_BSHR REG32(0x40010810u)',
        '#define GPIOA_BCR REG32(0x40010814u)',
        '#define GPIOD_INDR REG32(0x40011408u)',
        '#define GPIOD_BSHR REG32(0x40011410u)',
        '#define GPIOD_BCR REG32(0x40011414u)',
        '#define SPI1_CTLR1 REG16(0x40013000u)',
        '#define SPI1_STATR REG16(0x40013008u)',
        '#define SPI1_DATAR REG16(0x4001300Cu)',
        '#define STK_CTLR REG32(0xE000F000u)',
        '#define STK_SR REG32(0xE000F004u)',
        '#define STK_CNTR REG32(0xE000F008u)',
        '#define STK_CMPR REG32(0xE000F010u)',
        '#define FLASH_KEYR REG32(0x40022004u)',
        '#define FLASH_STATR REG32(0x4002200Cu)',
        '#define FLASH_CTLR REG32(0x40022010u)',
        '#define FLASH_BOOT_MODEKEYR REG32(0x40022028u)',
        '#define PFIC_CFGR REG32(0xE000E048u)',
        '#define GPIOD_CFGLR REG32(0x40011400u)',
        '#define GPIOD_BCR REG32(0x40011414u)',
        ...(needsDistance ? ['static void uiap_gpio_mode(u32 pin,u32 mode);', 'static void uiap_gpio_write(u32 pin,u32 value);', 'static u32 uiap_gpio_read(u32 pin);'] : []),
        ...(needsAdc ? generateAdcDriverC().split('\n') : []),
        ...(needsPwm ? generatePwmDriverC().split('\n') : []),
        ...(needsServo ? generateServoDriverC().split('\n') : []),
        ...(needsDistance ? generateDistanceDriverC().split('\n') : []),
        '',
        'static void uiap_wait_milliseconds(u32 milliseconds);',
        ...generateNeoPixelDriverC().split('\n'),
        '',
        'static void uiap_hold_usb_dm_low(void)',
        '{',
        '    RCC_APB2PCEN |= (1u << 5);',
        '    GPIOD_BCR = (1u << 4);',
        '    GPIOD_CFGLR = (GPIOD_CFGLR & ~(0xFu << 16)) | (1u << 16);',
        '}',
        '',
        'static void uiap_system_reset(void)',
        '{',
        '    PFIC_CFGR = 0xBEEF0080u;',
        '    for (;;) { }',
        '}',
        '',
        'static void uiap_enable_reset_to_bootloader(void)',
        '{',
        '    if (FLASH_STATR & (1u << 14)) {',
        '        uiap_hold_usb_dm_low();',
        '        uiap_wait_milliseconds(10u);',
        '        uiap_system_reset();',
        '    }',
        '    FLASH_KEYR = 0x45670123u;',
        '    FLASH_KEYR = 0xCDEF89ABu;',
        '    FLASH_BOOT_MODEKEYR = 0x45670123u;',
        '    FLASH_BOOT_MODEKEYR = 0xCDEF89ABu;',
        '    FLASH_STATR &= ~(1u << 14);',
        '    FLASH_STATR |= (1u << 14);',
        '    FLASH_CTLR |= (1u << 7);',
        '    uiap_hold_usb_dm_low();',
        '}',
        '',
        'static void uiap_init(void)',
        '{',
        '    RCC_APB2PCEN |= (1u << 4);',
        '    GPIOC_BCR = 1u;',
        '    GPIOC_CFGLR = (GPIOC_CFGLR & ~0xFu) | 0x1u;',
        '}',
        '',
        'static void uiap_d2_write(u32 value)',
        '{',
        '    if (value) GPIOC_BSHR = 1u;',
        '    else GPIOC_BCR = 1u;',
        '}',
        '',
        'static void uiap_gpio_mode(u32 pin,u32 mode)',
        '{',
        '    volatile u32 *cfg=0; u32 bit=0u,clock=0u,shift; if(mode>2u) { uiap_runtime_fault(); return; }',
        '    switch(pin) { case 0u: cfg=(volatile u32*)0x40010800u; bit=1u; clock=1u<<2; break; case 1u: cfg=(volatile u32*)0x40010800u; bit=2u; clock=1u<<2; break;',
        '    case 2u: case 3u: case 4u: case 5u: case 6u: case 7u: case 8u: case 9u: cfg=(volatile u32*)0x40011000u; bit=pin-2u; clock=1u<<4; break;',
        '    case 10u: case 11u: case 12u: cfg=(volatile u32*)0x40011400u; bit=pin-10u; clock=1u<<5; break; default: uiap_runtime_fault(); return; }',
        '    RCC_APB2PCEN |= clock; shift=bit*4u;',
        '    if(mode==1u) { if(pin<2u) GPIOA_BCR=(1u<<bit); else if(pin<10u) GPIOC_BCR=(1u<<bit); else GPIOD_BCR=(1u<<bit); *cfg=(*cfg&~(15u<<shift))|(1u<<shift); }',
        '    else { if(mode==2u) { if(pin<2u) GPIOA_BSHR=(1u<<bit); else if(pin<10u) GPIOC_BSHR=(1u<<bit); else GPIOD_BSHR=(1u<<bit); } *cfg=(*cfg&~(15u<<shift))|((mode==2u?8u:4u)<<shift); }',
        '}',
        'static void uiap_gpio_write(u32 pin,u32 value)',
        '{ switch(pin) { case 0u: case 1u: if(value) GPIOA_BSHR=1u<<(pin+1u); else GPIOA_BCR=1u<<(pin+1u); break; case 2u: case 3u: case 4u: case 5u: case 6u: case 7u: case 8u: case 9u: if(value) GPIOC_BSHR=1u<<(pin-2u); else GPIOC_BCR=1u<<(pin-2u); break; case 10u: case 11u: case 12u: if(value) GPIOD_BSHR=1u<<(pin-10u); else GPIOD_BCR=1u<<(pin-10u); break; default: uiap_runtime_fault(); return; } }',
        'static u32 uiap_gpio_read(u32 pin)',
        '{ switch(pin) { case 0u: case 1u: return (GPIOA_INDR>>(pin+1u))&1u; case 2u: case 3u: case 4u: case 5u: case 6u: case 7u: case 8u: case 9u: return (GPIOC_INDR>>(pin-2u))&1u; case 10u: case 11u: case 12u: return (GPIOD_INDR>>(pin-10u))&1u; default: uiap_runtime_fault(); return 0u; } }',
        '',
        'static void uiap_wait_milliseconds(u32 milliseconds);',
        '',
        'static void uiap_wait_seconds(u32 seconds)',
        '{',
        '    while (seconds--) uiap_wait_milliseconds(1000u);',
        '}',
        '',
        'static void uiap_wait_milliseconds(u32 milliseconds)',
        '{',
        '    if (!milliseconds) return;',
        '    STK_CTLR = 0u;',
        '    STK_CNTR = 0u;',
        '    STK_CMPR = 3000u; /* 24 MHz HCLK / 8 = 3 MHz; 1 ms */',
        '    STK_SR = 0u;',
        '    STK_CTLR = 0x9u; /* auto-reload and enable; clock is HCLK/8 */',
        '    while (milliseconds--) {',
        '        while ((STK_SR & 1u) == 0u) { }',
        '        STK_SR = 0u;',
        '    }',
        '    STK_CTLR = 0u;',
        '}',
        '',
        'int main(void)',
        '{',
        '    RCC_CFGR0 &= ~(0xFu << 4); /* HSI 24 MHz, HCLK/PCLK2 24 MHz for 6 MHz NeoPixel SPI */',
        '    uiap_enable_reset_to_bootloader();',
        '    uiap_init();'
    ];
    const emit = (nodes, level) => {
        const orderedArgs = (args, level) => {
            if (!args.some(expressionHasRead)) return args.map(value => value?.type ? lowerExpressionToC(value, variableInfo) : String(value));
            let offset = 0;
            return args.map(value => {
                if (!value?.type) return String(value);
                const slot = offset + expressionTempCount(value);
                lines.push(`${indent(level)}uiap_expr_tmp[${slot}] = (${lowerExpressionToC(value, variableInfo, offset)});`);
                offset = slot + 1;
                return `uiap_expr_tmp[${slot}]`;
            });
        };
        for (const node of nodes || []) {
            if (node.type === 'neoSetColor' || node.type === 'neoSetRange' || node.type === 'neoFill') {
                if (ir.version === 1 || node.rgb !== undefined) validateRgbLiteral(node.rgb, node);
            }
            if ((node.type === 'setVariable' || node.type === 'changeVariable') && ir.version === expressionIrVersion) {
                const variable = variableInfo.get(node.variableId);
                if (!variable) throw new Error(`Unknown variable ID ${node.variableId}.`);
                const value = lowerExpressionToC(node.value, variableInfo);
                lines.push(`${indent(level)}${variable.cName} ${node.type === 'setVariable' ? '=' : '='} ${node.type === 'setVariable' ? value : `uiap_i32_add(${variable.cName}, ${value})`};`);
                continue;
            } else if (node.type === 'pinMode') {
                if (needsPwm && [0, 2, 5, 6, 12].includes(node.pin)) lines.push(`${indent(level)}uiap_pwm_stop(${node.pin}u);`);
                lines.push(`${indent(level)}uiap_gpio_mode(${node.pin}u, ${node.mode}u);`);
                continue;
            } else if (node.type === 'servoConfig') {
                lines.push(`${indent(level)}uiap_servo_config(${node.freqHz}u,${node.minUs}u,${node.maxUs}u);`);
                continue;
            } else if (node.type === 'distanceConfig') {
                lines.push(`${indent(level)}uiap_distance_config(${node.echo}u,${node.trig}u);`);
                continue;
            } else if (node.type === 'servo') {
                const angle = lowerExpressionToC(node.angle, variableInfo);
                lines.push(`${indent(level)}uiap_servo_write(${node.pin}u,${angle});`);
                continue;
            }
            if (node.type === 'analogWrite' && ((Number.isInteger(node.value) && node.value >= -2147483648 && node.value <= 2147483647) || node.value?.type)) {
                const duty = node.value?.type ? lowerExpressionToC(node.value, variableInfo) : String(node.value);
                lines.push(`${indent(level)}uiap_pwm_write(${node.pin}u, ${duty});`);
                continue;
            }
            if (node.type === 'neoBegin' && Number.isInteger(node.count) && node.count >= 1 && node.count <= 64 && Number.isInteger(node.brightness) && node.brightness >= 0 && node.brightness <= 100) {
                lines.push(`${indent(level)}neo_begin(${node.count}u, ${node.brightness}u);`);
            } else if (node.type === 'neoBrightness' && (Number.isInteger(node.brightness) || node.brightness?.type)) {
                const value = node.brightness?.type ? lowerExpressionToC(node.brightness, variableInfo) : `${node.brightness}`;
                if (node.brightness?.type) lines.push(`${indent(level)}{ int b=${value}; if(b<0)b=0; if(b>100)b=100; neo_set_brightness((u32)b); neo_auto_show(); }`);
                else if (node.brightness >= 0 && node.brightness <= 100) lines.push(`${indent(level)}neo_set_brightness(${node.brightness}u); neo_auto_show();`);
            } else if (node.type === 'neoSetColor' && (Number.isInteger(node.index) || node.index?.type) && (Array.isArray(node.rgb) || node.color?.type)) {
                if (node.color?.type) {
                    const [index, color] = orderedArgs([node.index?.type ? node.index : node.index + 1, node.color], level);
                    lines.push(`${indent(level)}neo_set_color(${index}, ${color});`);
                } else if (node.index?.type) {
                    const [index, ...rgb] = orderedArgs([node.index, ...node.rgb], level);
                    lines.push(`${indent(level)}neo_set_rgb(${index}, ${rgb.join(', ')});`);
                } else if (node.index === -1) { /* Out of range follows normal firmware's no-op behavior. */ }
                else if (node.index >= 0 && node.index < 64) lines.push(`${indent(level)}neo_set_rgb(${node.index + 1}, ${node.rgb[0]}, ${node.rgb[1]}, ${node.rgb[2]});`);
            } else if (node.type === 'neoSetRgb' && (Number.isInteger(node.index) || node.index?.type) && Array.isArray(node.rgb) && node.rgb.length === 3) {
                const [index, ...rgb] = orderedArgs([node.index, ...node.rgb], level);
                lines.push(`${indent(level)}neo_set_rgb(${index}, ${rgb.join(', ')});`);
            } else if (node.type === 'neoBatch' && Array.isArray(node.body)) {
                const containsBegin = nodes => nodes.some(child => child.type === 'neoBegin' || (child.body && containsBegin(child.body)) || (child.elseBody && containsBegin(child.elseBody)));
                if (containsBegin(node.body)) throw new Error(`neoBegin inside neoBatch at ${node.sourceBlockId} is unsupported.`);
                lines.push(indent(level) + 'neo_batch_begin();');
                emit(node.body, level);
                lines.push(indent(level) + 'neo_batch_end();');
            } else if (node.type === 'neoSeen' && Number.isInteger(node.order) && node.order >= 0 && node.order <= 5) {
                lines.push(indent(level) + 'neo_set_order(' + node.order + 'u);');
            } else if (node.type === 'neoSetHsv' && (Number.isInteger(node.index) || node.index?.type) && Array.isArray(node.hsv) && node.hsv.length === 3) {
                const [index, ...hsv] = orderedArgs([node.index, ...node.hsv], level);
                lines.push(indent(level) + 'neo_set_hsv(' + index + ', ' + hsv.join(', ') + ');');
            } else if (node.type === 'neoSetRange' && (Number.isInteger(node.index) || node.index?.type) && (Number.isInteger(node.count) || node.count?.type) && (Array.isArray(node.rgb) || node.color?.type)) {
                const args = orderedArgs(node.color?.type ? [node.index, node.count, node.color] : [node.index, node.count], level);
                const [index, count] = args;
                if (node.color?.type) lines.push(`${indent(level)}neo_set_range_color(${index}, ${count}, ${args[2]});`);
                else lines.push(`${indent(level)}neo_set_range(${index}, ${count}, ${node.rgb[0]}u, ${node.rgb[1]}u, ${node.rgb[2]}u);`);
            } else if (node.type === 'neoDim' && (Number.isInteger(node.percent) || node.percent?.type)) {
                const percent = node.percent?.type ? lowerExpressionToC(node.percent, variableInfo) : String(node.percent);
                lines.push(`${indent(level)}neo_dim(${percent});`);
            } else if (node.type === 'neoFill' && (Array.isArray(node.rgb) || node.color?.type)) {
                if (node.color?.type) lines.push(`${indent(level)}neo_fill_color(${lowerExpressionToC(node.color, variableInfo)});`);
                else lines.push(`${indent(level)}neo_fill(${node.rgb[0]}u, ${node.rgb[1]}u, ${node.rgb[2]}u);`);
            } else if (node.type === 'neoShow') {
                lines.push(`${indent(level)}neo_show();`);
            } else if (node.type === 'neoClear') {
                lines.push(`${indent(level)}neo_clear();`);
            } else if (node.type === 'neoRainbow' && (Number.isInteger(node.offset) || node.offset?.type)) {
                if (node.offset?.type) { const v = lowerExpressionToC(node.offset, variableInfo); lines.push(`${indent(level)}{ int o=uiap_i32_mod(${v},100); u32 rem; neo_rainbow(uiap_udiv((u32)uiap_i32_add(uiap_i32_mul(o,1536),50),100u,&rem)); }`); }
                else lines.push(`${indent(level)}neo_rainbow(${node.offset >>> 0}u);`);
            } else if (node.type === 'neoShift' && (Number.isInteger(node.step) || node.step?.type)) {
                const step = node.step?.type ? lowerExpressionToC(node.step, variableInfo) : `${node.step}`;
                lines.push(`${indent(level)}neo_shift(${step});`);
            } else if (node.type === 'digitalWrite' && ((Number.isInteger(node.value) && node.value >= -2147483648 && node.value <= 2147483647) || node.value?.type)) {
                const value = node.value?.type ? lowerExpressionToC(node.value, variableInfo) : `${node.value !== 0 ? 1 : 0}u`;
                if (node.pin === 2) lines.push(node.value?.type ? `${indent(level)}uiap_d2_write((u32)(${value} != 0));` : `${indent(level)}uiap_d2_write(${value});`);
                else lines.push(node.value?.type ? `${indent(level)}uiap_gpio_write(${node.pin}u, (u32)(${value} != 0));` : `${indent(level)}uiap_gpio_write(${node.pin}u, ${value});`);
            } else if (node.type === 'wait' && (Number.isFinite(node.seconds) || (ir.version === expressionIrVersion && node.seconds?.type))) {
                if (node.seconds?.type) {
                    const seconds = lowerExpressionToC(node.seconds, variableInfo);
                    lines.push(`${indent(level)}{ int wait_seconds = ${seconds}; if (wait_seconds < 0 || wait_seconds > 4294967) uiap_runtime_fault(); uiap_wait_seconds((u32)wait_seconds); }`);
                    continue;
                }
                const totalMs = Math.round(node.seconds * 1000);
                if (!Number.isSafeInteger(totalMs) || totalMs < 0 || totalMs > 0xFFFFFFFF) throw new Error(`Wait duration out of range at ${node.sourceBlockId}.`);
                const wholeSeconds = Math.floor(totalMs / 1000);
                const remainderMs = totalMs % 1000;
                if (wholeSeconds) lines.push(`${indent(level)}uiap_wait_seconds(${wholeSeconds}u);`);
                if (remainderMs) lines.push(`${indent(level)}uiap_wait_milliseconds(${remainderMs}u);`);
            } else if (node.type === 'repeat' && (Number.isInteger(node.count) || (ir.version === expressionIrVersion && node.count?.type))) {
                const id = `repeat_${safeId(node.sourceBlockId)}`;
                if (node.count?.type) {
                    const count = lowerExpressionToC(node.count, variableInfo);
                    lines.push(`${indent(level)}int ${id}_count = ${count}; if (${id}_count < 0 || ${id}_count > 1000000) uiap_runtime_fault();`);
                    lines.push(`${indent(level)}for (u32 ${id} = 0; ${id} < (u32)${id}_count; ++${id}) {`);
                } else {
                    if (node.count < 0 || node.count > 1000000) throw new Error(`Repeat count out of range at ${node.sourceBlockId}.`);
                    lines.push(`${indent(level)}for (u32 ${id} = 0; ${id} < ${node.count}u; ++${id}) {`);
                }
                emit(node.body, level + 1);
                lines.push(`${indent(level)}}`);
            } else if (node.type === 'if' && (typeof node.condition === 'string' || ir.version === expressionIrVersion)) {
                const condition = typeof node.condition === 'string' ? node.condition : lowerExpressionToC(node.condition, variableInfo);
                lines.push(`${indent(level)}if (${condition}) {`);
                emit(node.body, level + 1);
                if (node.elseBody) {
                    lines.push(`${indent(level)}} else {`);
                    emit(node.elseBody, level + 1);
                }
                lines.push(`${indent(level)}}`);
            } else if (node.type === 'repeatUntil' && ir.version === expressionIrVersion) {
                const condition = lowerExpressionToC(node.condition, variableInfo);
                lines.push(`${indent(level)}while (!(${condition})) {`);
                emit(node.body, level + 1);
                lines.push(`${indent(level)}}`);
            } else if (node.type === 'waitUntil' && ir.version === expressionIrVersion) {
                const condition = lowerExpressionToC(node.condition, variableInfo);
                lines.push(`${indent(level)}while (!(${condition})) uiap_wait_milliseconds(33u);`);
            } else if (node.type === 'forever') {
                lines.push(`${indent(level)}for (;;) {`);
                emit(node.body, level + 1);
                lines.push(`${indent(level)}}`);
            } else {
                throw new Error(`未対応IRノード: ${node.type}`);
            }
        }
    };
    emit(script.body, 1);
    lines.push('    return 0;', '}', '');
    return lines.join('\n');
}

function safeId(value) {
    return String(value || 'loop').replace(/[^A-Za-z0-9_]/g, '_');
}
