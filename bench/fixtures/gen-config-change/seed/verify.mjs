import fs from 'node:fs';
const c = JSON.parse(fs.readFileSync('config/app.json', 'utf8'));
const fail = (m) => { console.error(m); process.exit(1); };
if (c.logLevel !== 'debug') fail(`logLevel is ${c.logLevel}`);
if (c.http?.retries !== 3) fail(`http.retries is ${c.http?.retries}`);
if (c.http?.timeoutMs !== 10000) fail(`http.timeoutMs is ${c.http?.timeoutMs}`);
if (c.http?.port !== 8080 || c.name !== 'billing') fail('other settings changed');
console.log('config ok');
