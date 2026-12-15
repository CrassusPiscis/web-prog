// One-time migration: preserve every old event in Node before dropping Java's table.
// Stop backend first; postgres and the NEW realtime service must be running.
import { execFileSync, spawnSync } from "node:child_process";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const root = fileURLToPath(new URL("../", import.meta.url));
const env = Object.fromEntries((await readFile(new URL("../.env", import.meta.url), "utf8")).split(/\r?\n/)
  .filter(s => s && !s.startsWith("#") && s.includes("=")).map(s => [s.slice(0,s.indexOf("=")),s.slice(s.indexOf("=")+1)]));
const args = ["compose", ...(process.env.LAB6_COMPOSE_PROJECT ? ["-p",process.env.LAB6_COMPOSE_PROJECT] : [])];
function docker(extra, input) {
  const result = spawnSync("docker", [...args,...extra], {cwd:root, encoding:"utf8", input, maxBuffer:64*1024*1024, timeout:120000});
  if(result.status !== 0) throw new Error(result.stderr || result.error?.message || "Docker command failed");
  return result.stdout.trim();
}
const running = docker(["ps","--status","running","--services"]).split(/\r?\n/);
if(running.includes("backend")) throw new Error("Stop backend before migrating: docker compose stop backend");
if(!running.includes("realtime") || !running.includes("postgres")) throw new Error("Start postgres and the new realtime service first");
const psql = ["exec","-T","postgres","psql","-X","-U",env.DB_USERNAME || "postgres","-d","dormitory","-v","ON_ERROR_STOP=1","-t","-A"];
const exists = docker([...psql,"-c","select to_regclass('public.student_outbox') is not null"]);
if(exists !== "t") { console.log("No student_outbox table; migration is already complete."); process.exit(0); }
const sql = `select coalesce(json_agg(e order by e.id),'[]'::json)::text from
  (select id,action,student_id as "studentId",student_name as "studentName",actor,created_at as "createdAt" from student_outbox) e`;
const rows = JSON.parse(docker([...psql,"-c",sql]));
const backup = new URL(`../tmp/outbox-backup-${Date.now()}.json`,import.meta.url);
await mkdir(new URL("../tmp/",import.meta.url),{recursive:true});
await writeFile(backup,JSON.stringify(rows,null,2));
const readJournal = () => JSON.parse(docker(["exec","-T","realtime","node","--input-type=module","-e",
  `import {readFileSync} from 'node:fs'; const lines=readFileSync('/data/audit.jsonl','utf8').trim(); console.log(JSON.stringify(lines ? lines.split('\\n').map(JSON.parse) : []));`]));
const journal = readJournal();
const uuid = id => {
  const hash=createHash("sha256").update(`legacy-student-outbox:${id}`).digest("hex").slice(0,32);
  return `${hash.slice(0,8)}-${hash.slice(8,12)}-${hash.slice(12,16)}-${hash.slice(16,20)}-${hash.slice(20)}`;
};
const same = (stored, old) => stored.action===old.action && stored.studentId===old.studentId &&
  stored.studentName===old.studentName && stored.actor===old.actor && Date.parse(stored.createdAt)===Date.parse(old.createdAt);
const contains = (records,row) => records.some(e => (e.eventId===uuid(row.id) || (!e.eventId && e.id===row.id)) && same(e,row));
const missing = rows.filter(row => !contains(journal,row)).map(({id,...row})=>({...row,revision:id,eventId:uuid(id)}));
const receiver = `import {readFileSync} from 'node:fs';
  const events=JSON.parse(readFileSync(0,'utf8'));
  for(const event of events) {
    const r=await fetch('http://127.0.0.1:3001/internal/student-events',{
      method:'POST',headers:{'Content-Type':'application/json','X-Service-Token':process.env.REALTIME_SERVICE_TOKEN},body:JSON.stringify(event)});
    if(!r.ok) throw new Error('Node rejected legacy event: '+r.status);
  }
  console.log('Imported '+events.length+' historical events into Node');`;
console.log(docker(["exec","-T","realtime","node","--input-type=module","-e",receiver],JSON.stringify(missing)));
const final = readJournal();
if(!rows.every(row=>contains(final,row))) throw new Error("Journal verification failed; table retained");
if(JSON.stringify(rows)!==JSON.stringify(JSON.parse(docker([...psql,"-c",sql])))) throw new Error("Outbox changed during migration; table retained");
// Read the reviewed SQL only after backup, ingestion and verification succeeded.
const removal = await readFile(new URL("../backend/migrations/006_remove_student_outbox.sql",import.meta.url),"utf8");
docker(psql,removal);
console.log(`Verified ${rows.length} historical events in Node. Removed student_outbox. Backup: ${fileURLToPath(backup)}`);
