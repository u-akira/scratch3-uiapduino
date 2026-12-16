import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {scratchToIR} from '../../scratch-vm/src/extensions/scratch3_uiapduino/standalone/scratch-frontend.mjs';
import {generateC} from '../../scratch-vm/src/extensions/scratch3_uiapduino/standalone/c-generator.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const input = path.resolve(process.argv[2] || path.join(here, 'scratch-gpio-blink.json'));
const output = path.resolve(process.argv[3] || path.join(here, 'src/main-scratch-blink.c'));
const project = JSON.parse(await readFile(input, 'utf8'));
const targets = (project.targets || []).map(target => ({name: target.name, blocks: target.blocks}));
const {ir, errors} = scratchToIR(targets);
if (errors.length) throw new Error(`Scratch conversion failed:\n${errors.map(error => `${error.target} ${error.opcode} block ${error.blockId}: ${error.reason}`).join('\n')}`);
await writeFile(output, generateC(ir));
console.log(`Generated ${output} from ${input}`);
