// The home page data is read by everyone and costs many D1 rows, so one result is reused for a short time.
// Two layers: this isolate's memory (works on workers.dev) and Cloudflare's edge cache (custom domains only).
// Registration itself always checks the live database; an admin change shows elsewhere within TTL.
export const TTL=30000;
const memory=new WeakMap();
const edge=()=>globalThis.caches?.default;
const edgeKey=origin=>new Request(origin+'/__cache/public-data');
const reply=body=>new Response(body,{headers:{'Content-Type':'application/json'}});
export async function cachedPublic(db,origin,build){
 const now=Date.now(),hit=memory.get(db);if(hit&&now-hit.at<TTL)return reply(hit.body);
 try{const r=await edge()?.match(edgeKey(origin)),at=Number(r?.headers.get('x-built-at'));if(r&&now-at<TTL){const body=await r.text();memory.set(db,{at,body});return reply(body);}}catch{/* cache unavailable */}
 const body=JSON.stringify(await build());memory.set(db,{at:now,body});
 try{await edge()?.put(edgeKey(origin),new Response(body,{headers:{'Content-Type':'application/json','Cache-Control':`public, max-age=${TTL/1000}`,'x-built-at':String(now)}}));}catch{/* cache unavailable */}
 return reply(body);
}
// Single event pages: this isolate's memory only, so a change made here never leaves an edge copy behind. Not-found results are not kept.
const eventPages=new WeakMap();
export async function cachedEvent(db,key,build){
 const now=Date.now();let pages=eventPages.get(db);if(!pages)eventPages.set(db,pages=new Map());
 const hit=pages.get(key);if(hit&&now-hit.at<TTL)return hit.value;
 const value=await build();pages.set(key,{at:now,value});return value;
}
export async function forgetPublic(db,origin){memory.delete(db);eventPages.delete(db);try{await edge()?.delete(edgeKey(origin));}catch{/* cache unavailable */}}
