import fs from 'node:fs';
const f = 'test/slug.test.js';
if (!fs.existsSync(f)) { console.error(`${f} is missing`); process.exit(1); }
const n = (fs.readFileSync(f, 'utf8').match(/\btest\(/g) ?? []).length;
if (n < 3) { console.error(`expected at least 3 test() calls, found ${n}`); process.exit(1); }
console.log(`${n} tests`);
