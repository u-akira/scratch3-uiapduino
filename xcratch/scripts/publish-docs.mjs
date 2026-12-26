#!/usr/bin/env node
//
// ビルドした .mjs を docs/ へ置く。npm run build の後に自動で走る。
//
// docs/ is the content uploaded as the GitHub Pages artifact by Actions.
// The module remains at the stable URL
//   https://<owner>.github.io/scratch3-uiapduino/uiapduino.mjs
// which Xcratch stores in the project and loads again when it is reopened.
//
// ── なぜ dist/ を直接公開しないのか ──────────────────────────────────────
// URL は公開したら二度と変えられない。dist/ を公開元にすると
// 「xcratch/dist/」という**ビルドの都合**が URL に焼き付き、
// そのディレクトリ名を永久に変えられなくなる。
// docs/ を挟めば、中の構成をどう変えても URL は動かない。
//
// Local builds copy both files to docs/ for review and compatibility. The
// GitHub Actions workflow uploads the generated docs/ as a Pages artifact on
// main; publishing no longer depends on manually committing generated files.

import path from 'path';
import fs from 'fs-extra';

const projectDir = process.cwd();
const distDir = path.resolve(projectDir, 'dist');
const docsDir = path.resolve(projectDir, '../docs');

// .mjs だけでなく .map も要る。.mjs の末尾が .map を参照しており、
// 無いと開発者ツールを開いたときに 404 になる。
const files = ['uiapduino.mjs', 'uiapduino.mjs.map'];

fs.ensureDirSync(docsDir);
files.forEach(name => {
    const from = path.resolve(distDir, name);
    if (!fs.existsSync(from)) {
        console.error(`ありません: ${from}`);
        process.exit(1);
    }
    fs.copySync(from, path.resolve(docsDir, name));
    console.log(`公開: docs/${name}`);
});
