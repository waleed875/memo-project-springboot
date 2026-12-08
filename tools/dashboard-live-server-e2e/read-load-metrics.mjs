export function summarize(samples, targetMs) {
  const ok = samples.filter(s => s.ok).map(s => s.ms).sort((a,b) => a-b);
  const q = p => ok.length ? Math.round(ok[Math.ceil(p * ok.length)-1]*100)/100 : null;
  const errors = samples.length - ok.length;
  return { requests:samples.length, errors, p50Ms:q(.5), p95Ms:q(.95), p99Ms:q(.99), targetMs,
    passed:errors===0 && ok.length>=20 && q(.95)<=targetMs };
}

export function validateConfig(config) {
  const url = new URL(config.baseURL);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !['8084','8086'].includes(url.port) ||
      url.pathname !== '/' || url.search || url.hash || url.username || url.password)
    throw new Error('Only isolated loopback acceptance frontend on port 8084 or dedicated performance port 8086 is allowed');
  if (!Array.isArray(config.accounts) || config.accounts.length!==10 ||
      config.accounts.some(a=>typeof a.username!=='string'||!a.username.trim()||typeof a.password!=='string'||!a.password) ||
      new Set(config.accounts.map(a=>a.username.trim().toLowerCase())).size!==10)
    throw new Error('Ten distinct existing test accounts are required');
  if (!Number.isInteger(config.iterations) || config.iterations<20 || config.iterations>100)
    throw new Error('iterations must be 20..100');
  for (const key of ['from','to']) {
    const d = config[key];
    if (typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)||Number.isNaN(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d)
      throw new Error('Valid ISO filter dates required');
  }
  if(config.from>config.to) throw new Error('Invalid date range');
  return config;
}
