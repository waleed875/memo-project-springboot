// Read workload only: no memo or attachment mutation, no automatic database seed.
import { request } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { summarize,validateConfig } from './read-load-metrics.mjs';

const configPath=process.argv[2];
if(process.env.MEMO_CONFIRM_ISOLATED_LOAD!=='YES' || !configPath)
  throw new Error('Use a disposable acceptance database only; set MEMO_CONFIRM_ISOLATED_LOAD=YES and pass a private config file');
const cfg=validateConfig(JSON.parse(await readFile(configPath,'utf8')));
const targets={list:1000,numberSearch:1000,detail:1000,attachmentList:1000,dashboard:3000};
const samples=Object.fromEntries(Object.keys(targets).map(k=>[k,[]]));
const clients=[];
const query=new URLSearchParams({from:cfg.from,to:cfg.to});
const register='/api/notes?pageNumber=1&pageSize=25&'+query;
const dashboard='/api/dashboard/snapshot?'+query;

async function get(ctx,path) {
  const response=await ctx.get(path,{timeout:30000,maxRedirects:0});
  try{
    if(response.status()!==200)throw new Error('HTTP '+response.status());
    return await response.json();
  }finally{await response.dispose();}
}
async function login(account) {
  const ctx=await request.newContext({baseURL:cfg.baseURL,timeout:30000});
  clients.push(ctx);
  for(let attempt=0;attempt<3;attempt++){
    const {token}=await get(ctx,'/api/admin/csrf');
    const res=await ctx.post('/api/admin/login',{data:{username:account.username,password:account.password},headers:{'X-CSRF-TOKEN':token},maxRedirects:0});
    const status=res.status(),retry=Number(res.headers()['retry-after']);
    await res.dispose();
    if(status===200)break;
    if(status!==429||!Number.isFinite(retry)||retry<1||retry>60||attempt===2)throw new Error('Login failed: HTTP '+status);
    await sleep((retry+1)*1000);
  }
  const session=await get(ctx,'/api/admin/session');
  if(!session.authenticated||!session.id||session.mustChangePassword)throw new Error('Test account must be authenticated and password already rotated');
  // Select only from authorized results. Each account needs seeded data.
  const page=await get(ctx,register);
  if(!Array.isArray(page.items)||!page.items.length)throw new Error('Test account has no visible memo in filter range');
  return {ctx,session,items:page.items,totalCount:page.totalCount};
}
async function measured(key,fn,record) {
  const start=performance.now();
  let ok=false;
  try{await fn();ok=true;}catch(e){if(!record)throw e;}
  finally{if(record)samples[key].push({ok,ms:performance.now()-start});}
}
async function cycle(client,i,record){
  const {ctx,session,items}=client, note=items[i%items.length], id=encodeURIComponent(note.noteId);
  await measured('list',async()=>{const r=await get(ctx,register);if(!Array.isArray(r.items)||!r.items.length)throw new Error('Empty list');},record);
  await measured('numberSearch',async()=>{const r=await get(ctx,register+'&noteNumber='+encodeURIComponent(note.noteNumber));if(!r.items?.length)throw new Error('Empty search');},record);
  await measured('detail',async()=>{const r=await get(ctx,'/api/notes/'+id+'?includeAttachmentData=false');if(r.id!==note.noteId||r.attachmentData!=null)throw new Error('Invalid lightweight detail');},record);
  await measured('attachmentList',async()=>{const r=await get(ctx,'/api/internal/notes/'+id+'/attachments');if(!Array.isArray(r))throw new Error('Invalid attachment metadata');},record);
  if(session.role==='ADMIN')await measured('dashboard',async()=>{const r=await get(ctx,dashboard);if(!r||typeof r!=='object'||Array.isArray(r))throw new Error('Invalid dashboard');},record);
}
try{
  // Sequential authentication avoids artificial rate-limit pressure.
  const ready=[];
  for(const account of cfg.accounts)ready.push(await login(account));
  if(new Set(ready.map(c=>c.session.id)).size!==10||!ready.some(c=>c.session.role==='ADMIN'))throw new Error('Ten distinct sessions including one ADMIN required');
  await Promise.all(ready.map(c=>cycle(c,0,false)));
  const start=performance.now();
  await Promise.all(ready.map(async c=>{
    for(let i=0;i<cfg.iterations;i++){await cycle(c,i,true);await sleep(250);}
  }));
  const elapsedSeconds=(performance.now()-start)/1000;
  const operations=Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,summarize(v,targets[k])]));
  const report={users:10,iterations:cfg.iterations,filter:{from:cfg.from,to:cfg.to},visibleMemoCounts:ready.map(c=>({role:c.session.role,total:c.totalCount})),elapsedSeconds,operations};
  console.log(JSON.stringify(report,null,2));
  if(!Object.values(operations).every(v=>v.passed))process.exitCode=1;
}catch(e){console.error('Load test stopped: check the isolated server, account readiness and fixture visibility. Request details suppressed to avoid leaking credentials.');process.exitCode=1;}
finally{
  await Promise.allSettled(clients.map(async ctx=>{
    try{const {token}=await get(ctx,'/api/admin/csrf');const r=await ctx.post('/api/admin/logout',{headers:{'X-CSRF-TOKEN':token}});await r.dispose();}catch{}
    finally{await ctx.dispose();}
  }));
}
