/** node check.mjs <name>: src/<name>.ts and src/index.ts export <name>, it passes specs.json, and test/<name>.test.ts exists. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
const name = process.argv[2];
const spec = JSON.parse(fs.readFileSync('specs.json', 'utf8'))[name];
if (!spec) { console.error(`no spec for ${name}`); process.exit(2); }
const fail = (m) => { console.error(m); process.exit(1); };
if (!fs.existsSync(`src/${name}.ts`)) fail(`src/${name}.ts is missing`);
if (!fs.existsSync(`test/${name}.test.ts`)) fail(`test/${name}.test.ts is missing`);
const mod = await import(`./src/${name}.ts`);
const idx = await import('./src/index.ts');
if (typeof mod[name] !== 'function') fail(`src/${name}.ts does not export function ${name}`);
if (idx[name] !== mod[name]) fail(`src/index.ts does not re-export ${name}`);
for (const c of spec.cases) {
  const got = mod[name](...structuredClone(c.args));
  try {
    if (typeof c.expected === 'number' && typeof got === 'number') assert.ok(Math.abs(got - c.expected) < 1e-9, `${got}`);
    else assert.deepEqual(got, c.expected);
  } catch { fail(`${name}(${c.args.map((a) => JSON.stringify(a)).join(', ')}) returned ${JSON.stringify(got)}, expected ${JSON.stringify(c.expected)}`); }
}
console.log(`${name}: ${spec.cases.length} cases ok`);
