// Usage: node scripts/demo-students.mjs seed [10000] | status | cleanup
// Only records created by this run are eligible for cleanup.
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
const env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8')
  .split(/\r?\n/).filter(l => l && !l.startsWith('#') && l.includes('='))
  .map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^['"]|['"]$/g, '')]));
const base = `http://127.0.0.1:${env.BACKEND_PORT || 8000}`;
const folder = resolve('tmp/student-demo');
const file = resolve(folder, 'manifest.json');
mkdirSync(folder, { recursive: true });
const command = process.argv[2] || 'status';
if (!['seed', 'status', 'cleanup'].includes(command)) throw Error('Use seed [10000], status or cleanup');
let manifest = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
let token;
async function login() {
  const response = await fetch(`${base}/api/auth/login`, { method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: env.BOOTSTRAP_ADMIN_USERNAME, password: env.BOOTSTRAP_ADMIN_PASSWORD }) });
  if (!response.ok) throw Error(`Login failed: ${response.status}`);
  token = (await response.json()).accessToken;
}
async function api(path, method = 'GET', body) {
  const send = () => fetch(base + '/api/requests' + path, { method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  let response = await send();
  if (response.status === 401) { await login(); response = await send(); }
  return response;
}
function save() { writeFileSync(file, JSON.stringify(manifest, null, 2)); }
await login();
if (command === 'seed') {
  const count = Number(process.argv[3] || 10000);
  if (!Number.isInteger(count) || count < 1 || count > 10000) throw Error('Count must be 1..10000');
  if (manifest && !manifest.cleaned) throw Error('An existing run is saved. Use status or cleanup first.');
  const marker = `CSR_SSR_DEMO_${randomUUID()}`;
  manifest = { marker, backend: base, requested: count, created: [], started: new Date().toISOString(), cleaned: false };
  save();
  let next = 0, failed = null;
  const start = Date.now();
  async function worker() {
    while (!failed) {
      const index = next++;
      if (index >= count) return;
      const body = { fullName: `Демо Студент ${String(index + 1).padStart(5, '0')}`, group: `P${3300 + index % 100}`,
        isuId: 700000000000 + (Date.now() % 100000000) * 10000 + index,
        dormitory: ['Белорусская улица, 6', 'Вяземский переулок, 5-7', 'Альпийский переулок, 15к2'][index % 3],
        room: index % 500 + 1, moveInDate: '2026-09-01', foreigner: index % 4 === 0, notes: marker };
      try {
        const response = await api('', 'POST', body);
        if (response.status !== 201) throw Error(`Create ${index}: HTTP ${response.status}`);
        const student = await response.json();
        manifest.created.push({ id: student.id, isuId: student.isuId });
        save();
        if (manifest.created.length % 500 === 0) console.log(`${manifest.created.length}/${count}, ${((Date.now() - start) / 1000).toFixed(1)} s`);
      } catch (error) { failed = error; }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  manifest.finished = new Date().toISOString(); save();
  if (failed) throw failed;
  console.log(`Created ${manifest.created.length}. Marker: ${marker}`);
} else if (command === 'status') {
  if (!manifest) console.log('No demo run saved.');
  else {
    const response = await api(`?notes=${encodeURIComponent(manifest.marker)}&size=1`);
    if (!response.ok) throw Error(`Status HTTP ${response.status}`);
    console.log(JSON.stringify({ marker: manifest.marker, recorded: manifest.created.length, inDatabase: (await response.json()).total, cleaned: manifest.cleaned }, null, 2));
  }
} else {
  if (!manifest) throw Error('No manifest: refusing to delete without recorded IDs.');
  if (manifest.backend !== base) throw Error('Backend differs from original run.');
  let removed = 0;
  for (const entry of manifest.created) {
    const response = await api(`/${entry.id}`);
    if (response.status === 404) continue;
    if (!response.ok) throw Error(`Read ${entry.id}: ${response.status}`);
    const student = await response.json();
    if (student.notes !== manifest.marker || student.isuId !== entry.isuId) throw Error(`Identity mismatch ${entry.id}; refusing deletion`);
    const deleted = await api(`/${entry.id}`, 'DELETE');
    if (deleted.status !== 204) throw Error(`Delete ${entry.id}: ${deleted.status}`);
    if (++removed % 500 === 0) console.log(`Removed ${removed}`);
  }
  manifest.cleaned = true; save();
  console.log(`Removed ${removed} verified demo records. Other records unchanged.`);
}
