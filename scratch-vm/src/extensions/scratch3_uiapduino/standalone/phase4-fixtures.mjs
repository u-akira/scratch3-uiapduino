import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {generateC} from './c-generator.mjs';
import {analogReadExpression as adc, binaryExpression as binary, distanceReadExpression as distance, numberExpression as number, variableExpression as variable} from './expression.mjs';

const script = body => ({version: 2, variables: [], scripts: [{event: 'greenFlag', body}]});
const n = (value, id) => number(value, id);
const a = (channel, id) => adc(channel, id);
const d = id => distance(id);
const v = (id = 'angle') => variable(id, 'number', `read-${id}`);

export const phase4Fixtures = {
    'servo-alone': script([{type: 'servo', pin: 2, angle: n(90, 'angle'), sourceBlockId: 'servo'}]),
    'servo-variable': {...script([{type: 'servo', pin: 5, angle: v(), sourceBlockId: 'servo'}]), variables: [{id: 'angle', name: 'angle', scope: 'Stage', value: 90, valueType: 'number', cName: 'v_angle'}]},
    'servo-adc': script([{type: 'servo', pin: 2, angle: a(0, 'servo-angle'), sourceBlockId: 'servo'}]),
    'servo-pwm': script([{type: 'servo', pin: 2, angle: n(90, 'angle'), sourceBlockId: 'servo'}, {type: 'analogWrite', pin: 5, value: n(128, 'duty'), sourceBlockId: 'pwm'}]),
    'servo-neopixel': script([{type: 'neoBegin', count: 2, brightness: 50, sourceBlockId: 'begin'}, {type: 'servo', pin: 2, angle: n(90, 'angle'), sourceBlockId: 'servo'}]),
    'distance-alone': {...script([{type: 'setVariable', variableId: 'cm', value: d('distance'), sourceBlockId: 'assign'}]), variables: [{id: 'cm', name: 'cm', scope: 'Stage', value: 0, valueType: 'number', cName: 'v_cm'}]},
    'distance-condition': script([{type: 'if', condition: binary('lt', d('distance'), n(20, 'limit'), 'boolean', 'condition'), body: [{type: 'digitalWrite', pin: 2, value: n(1, 'on'), sourceBlockId: 'on'}], sourceBlockId: 'if'}]),
    'distance-neopixel': script([{type: 'neoBegin', count: 2, brightness: 100, sourceBlockId: 'begin'}, {type: 'neoSetHsv', index: n(1, 'index'), hsv: [d('hue'), n(100, 'sat'), n(100, 'value')], sourceBlockId: 'hsv'}]),
    'distance-servo': script([{type: 'servo', pin: 2, angle: d('angle'), sourceBlockId: 'servo'}]),
    integrated: script([
        {type: 'pinMode', pin: 10, mode: 2, sourceBlockId: 'input'},
        {type: 'neoBegin', count: 4, brightness: 50, sourceBlockId: 'begin'},
        {type: 'servoConfig', freqHz: 50, minUs: 500, maxUs: 2270, sourceBlockId: 'servo-config'},
        {type: 'servo', pin: 2, angle: a(0, 'angle'), sourceBlockId: 'servo'},
        {type: 'analogWrite', pin: 5, value: a(0, 'duty'), sourceBlockId: 'pwm'},
        {type: 'neoSetRgb', index: n(1, 'index'), rgb: [d('red'), n(10, 'green'), n(20, 'blue')], sourceBlockId: 'rgb'},
        {type: 'if', condition: binary('gt', d('condition-distance'), n(10, 'threshold'), 'boolean', 'condition'), body: [{type: 'digitalWrite', pin: 11, value: n(1, 'write'), sourceBlockId: 'write'}], sourceBlockId: 'if'}
    ]),
    'servo-distance-unused': script([{type: 'digitalWrite', pin: 10, value: n(1, 'write'), sourceBlockId: 'gpio'}])
};

export async function writePhase4Fixtures(outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../.tmp-phase4/fixtures')) {
    await mkdir(outDir, {recursive: true});
    for (const [name, ir] of Object.entries(phase4Fixtures)) await writeFile(path.join(outDir, `${name}.c`), generateC(ir));
    return outDir;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(await writePhase4Fixtures());
