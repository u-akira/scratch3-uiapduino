import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {generateC} from './c-generator.mjs';
import {analogReadExpression as adc, digitalReadExpression as digital} from './expression.mjs';

const number = (value, id = `n${value}`) => ({type: 'number', valueType: 'number', value, sourceBlockId: id});
const binary = (operator, left, right, valueType, id) => ({type: 'binary', operator, left, right, valueType, sourceBlockId: id});
const script = body => ({version: 2, variables: [], scripts: [{event: 'greenFlag', body}]});
const variable = id => ({id, name: id, scope: 'Stage', value: 0, valueType: 'number', cName: `v_${id}`});
const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../.tmp-phase3/fixtures');

const fixtures = {
    gpio: script([
        {type: 'pinMode', pin: 5, mode: 1, sourceBlockId: 'pin-mode'},
        {type: 'forever', sourceBlockId: 'loop', body: [
            {type: 'digitalWrite', pin: 5, value: number(1), sourceBlockId: 'high'},
            {type: 'wait', seconds: 0.1, sourceBlockId: 'wait-high'},
            {type: 'digitalWrite', pin: 5, value: number(0), sourceBlockId: 'low'},
            {type: 'wait', seconds: 0.1, sourceBlockId: 'wait-low'}
        ]}
    ]),
    'digital-input': script([
        {type: 'pinMode', pin: 3, mode: 2, sourceBlockId: 'pullup'},
        {type: 'waitUntil', condition: digital(3, 'read'), sourceBlockId: 'wait-button'}
    ]),
    adc: {...script([]), variables: [variable('a0'), variable('a1'), variable('a2'), variable('a3')], scripts: [{event: 'greenFlag', body: [0, 1, 2, 3].map(channel => ({type: 'setVariable', variableId: `a${channel}`, value: adc(channel, `adc-${channel}`), sourceBlockId: `assign-${channel}`}))}]},
    pwm: script([0, 1, 64, 128, 254, 255].map((value, index) => ({type: 'analogWrite', pin: 5, value: number(value, `duty-${index}`), sourceBlockId: `pwm-${index}`})).concat([
        {type: 'analogWrite', pin: 2, value: number(128, 'tim2-duty'), sourceBlockId: 'tim2'},
        {type: 'analogWrite', pin: 0, value: number(64, 'tim1-ch2'), sourceBlockId: 'tim1-ch2'},
        {type: 'analogWrite', pin: 6, value: number(254, 'tim1-ch4'), sourceBlockId: 'tim1-ch4'},
        {type: 'analogWrite', pin: 12, value: number(1, 'tim1-ch1'), sourceBlockId: 'tim1-ch1'}
    ])),
    'gpio-neopixel': script([
        {type: 'pinMode', pin: 3, mode: 1, sourceBlockId: 'gpio-mode'},
        {type: 'digitalWrite', pin: 3, value: number(1), sourceBlockId: 'gpio-write'},
        {type: 'neoBegin', count: 2, brightness: 100, sourceBlockId: 'neo-begin'}
    ]),
    'adc-neopixel': script([
        {type: 'neoBegin', count: 2, brightness: 100, sourceBlockId: 'neo-begin'},
        {type: 'neoBrightness', brightness: adc(0, 'adc-a0'), sourceBlockId: 'brightness'},
        {type: 'neoSetHsv', index: number(1), hsv: [adc(1, 'adc-a1'), number(100), adc(2, 'adc-a2')], sourceBlockId: 'hsv'}
    ]),
    'adc-rgb-hsv': script([
        {type: 'neoBegin', count: 2, brightness: 100, sourceBlockId: 'neo-begin'},
        {type: 'neoSetRgb', index: number(1, 'rgb-index'), rgb: [adc(0, 'red-a0'), adc(1, 'green-a1'), adc(2, 'blue-a2')], sourceBlockId: 'rgb'},
        {type: 'neoSetHsv', index: number(2, 'hsv-index'), hsv: [adc(0, 'hue-a0'), adc(1, 'sat-a1'), adc(2, 'value-a2')], sourceBlockId: 'hsv'}
    ]),
    'adc-multi-expression': script([
        {type: 'neoBegin', count: 2, brightness: 100, sourceBlockId: 'neo-begin'},
        {type: 'neoSetRgb', index: adc(3, 'rgb-index-a3'), rgb: [
            binary('add', adc(0, 'red-left'), adc(1, 'red-right'), 'number', 'red-sum'),
            adc(2, 'green-a2'), adc(3, 'blue-a3')
        ], sourceBlockId: 'rgb'},
        {type: 'if', sourceBlockId: 'if', condition: binary('gt', binary('add', adc(0, 'condition-left'), adc(1, 'condition-right'), 'number', 'condition-sum'), adc(2, 'condition-threshold'), 'boolean', 'condition-gt'), body: [
            {type: 'waitUntil', sourceBlockId: 'wait-until', condition: binary('gt', adc(3, 'wait-current'), number(0, 'zero'), 'boolean', 'wait-condition')}
        ]}
    ]),
    'adc-pwm': script([
        {type: 'analogWrite', pin: 5, value: adc(0, 'adc-a0'), sourceBlockId: 'pwm-tim1'},
        {type: 'analogWrite', pin: 2, value: adc(3, 'adc-a3'), sourceBlockId: 'pwm-tim2'}
    ]),
    integrated: script([
        {type: 'pinMode', pin: 3, mode: 2, sourceBlockId: 'button'},
        {type: 'neoBegin', count: 4, brightness: 50, sourceBlockId: 'neo-begin'},
        {type: 'analogWrite', pin: 5, value: adc(0, 'adc-pwm'), sourceBlockId: 'pwm'},
        {type: 'if', sourceBlockId: 'if', condition: binary('and', digital(3, 'digital'), binary('gt', adc(2, 'adc-color'), number(100), 'boolean', 'compare'), 'boolean', 'and'), body: [
            {type: 'neoSetHsv', index: number(1), hsv: [adc(1, 'adc-hue'), number(100), number(100)], sourceBlockId: 'hsv'}
        ]}
    ]),
    empty: script([])
};

await mkdir(outDir, {recursive: true});
for (const [name, ir] of Object.entries(fixtures)) await writeFile(path.join(outDir, `${name}.c`), generateC(ir));
console.log(`Wrote ${Object.keys(fixtures).length} Phase 3 C fixtures to ${outDir}`);
