import {test} from 'node:test';
import assert from 'node:assert/strict';
import {summarize,validateConfig} from './read-load-metrics.mjs';
test('nearest rank percentiles, error and sample floor',()=>{
  const s=Array.from({length:100},(_,i)=>({ok:true,ms:i+1}));
  assert.deepEqual(summarize(s,100),{requests:100,errors:0,p50Ms:50,p95Ms:95,p99Ms:99,targetMs:100,passed:true});
  assert.equal(summarize(s,94).passed,false);
  assert.equal(summarize(s.slice(0,19),100).passed,false);
  assert.equal(summarize([...s,{ok:false,ms:10}],100).passed,false);
  assert.equal(summarize([],100).p95Ms,null);
});
test('reject unsafe hosts, duplicate accounts and bad dates',()=>{
  const config={baseURL:'http://127.0.0.1:8084',accounts:Array.from({length:10},(_,i)=>({username:'test'+i,password:'synthetic'})),iterations:20,from:'2026-01-01',to:'2026-12-31'};
  assert.equal(validateConfig(config),config);
  assert.doesNotThrow(()=>validateConfig({...config,baseURL:'http://127.0.0.1:8086'}));
  assert.throws(()=>validateConfig({...config,baseURL:'https://example.com'}));
  assert.throws(()=>validateConfig({...config,baseURL:'http://127.0.0.1:8080'}));
  assert.throws(()=>validateConfig({...config,accounts:Array(10).fill(config.accounts[0])}));
  assert.throws(()=>validateConfig({...config,from:'2026-02-30'}));
});
