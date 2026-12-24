const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ts=require('typescript');
const test=require('node:test');
const assert=require('node:assert/strict');
const context={exports:{},require,process};
const source=fs.readFileSync(path.join(__dirname,'../next.config.ts'),'utf8');
vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,context);
const apiDir=path.join(__dirname,'../src/app/api');

test('cloudflare mode exposes only public endpoints via route handlers, never Telegram or catch-all API',async()=>{
  const original=process.env.NEXT_PUBLIC_BACKEND_MODE;
  process.env.NEXT_PUBLIC_BACKEND_MODE='cloudflare';
  const rules=await context.exports.default('test').rewrites();
  assert.equal(rules.length,0,'cloudflare mode must not proxy through rewrites (BACKEND service binding is used)');
  const routes=fs.readdirSync(apiDir,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort();
  assert.deepEqual(routes,['contacts','leads','prices']);
  const methods={prices:['GET'],contacts:['GET'],leads:['POST']};
  for(const route of routes){
    const handler=fs.readFileSync(path.join(apiDir,route,'route.ts'),'utf8');
    const exported=[...handler.matchAll(/export (?:async )?function (GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b/g)].map(match=>match[1]);
    assert.deepEqual(exported,methods[route],`unexpected methods for /api/${route}`);
    assert.ok(handler.includes(`proxyToBackend(request, '${route}')`)||handler.includes(`proxyToBackend(request, '${route}', `),`/api/${route} must proxy to the same backend path`);
  }
  assert.ok(routes.every(route=>!route.includes('telegram')&&!route.startsWith('[')));
  if(original===undefined)delete process.env.NEXT_PUBLIC_BACKEND_MODE;else process.env.NEXT_PUBLIC_BACKEND_MODE=original;
});

test('legacy mode keeps the FastAPI public contract',async()=>{
  const original=process.env.NEXT_PUBLIC_BACKEND_MODE;
  process.env.NEXT_PUBLIC_BACKEND_MODE='legacy';
  const rules=await context.exports.default('test').rewrites();
  assert.equal(rules.length,3);
  for(const route of ['v1/contact-information','v1/calculator/estimate','v1/quote-requests'])assert.ok(rules.some(rule=>rule.source===`/api/${route}`));
  assert.ok(rules.every(rule=>!rule.source.includes('telegram')));
  if(original===undefined)delete process.env.NEXT_PUBLIC_BACKEND_MODE;else process.env.NEXT_PUBLIC_BACKEND_MODE=original;
});

const edgeSource=fs.readFileSync(path.join(__dirname,'../src/lib/edgeValidation.ts'),'utf8');
const edge={exports:{}};
vm.runInNewContext(ts.transpileModule(edgeSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:edge.exports,Response,TextDecoder,URL});
const lead={name:'Олена',phone:'+380671234567',email:null,city:'',preferred_contact:'phone',contact_handle:'',comment:'',configuration:null,pricing_version:null,needs_delivery:false,needs_installation:false,consent:true,website:'',turnstile_token:'token'};
const leadRequest=(body,headers={})=>new Request('https://www.vikora.vn.ua/api/leads',{method:'POST',body:typeof body==='string'?body:JSON.stringify(body),headers:{'content-type':'application/json','idempotency-key':'quote-12345678',origin:'https://www.vikora.vn.ua',host:'www.vikora.vn.ua',...headers}});
const status=async(request)=>{try{await edge.exports.checkLeadRequest(request);return 200}catch(error){return error.status}};

test('website Worker pre-validates lead submissions before the API Worker',async()=>{
  assert.equal(await status(leadRequest(lead)),200);
  assert.equal(await status(leadRequest(lead,{origin:'https://evil.example'})),403);
  assert.equal(await status(leadRequest(lead,{'content-type':'text/plain'})),415);
  assert.equal(await status(leadRequest(lead,{'idempotency-key':'x'})),422);
  assert.equal(await status(leadRequest('{bad json')),422);
  assert.equal(await status(leadRequest([lead])),422);
  assert.equal(await status(leadRequest({...lead,website:'spam'})),422);
  assert.equal(await status(leadRequest({...lead,consent:false})),422);
  assert.equal(await status(leadRequest({...lead,phone:'123'})),422);
  assert.equal(await status(leadRequest({...lead,turnstile_token:''})),422);
  assert.equal(await status(leadRequest({...lead,comment:'x'.repeat(2001)})),422);
  assert.equal(await status(leadRequest({...lead,comment:'x'.repeat(40000)})),413);
  // Chunked upload without Content-Length: reading stops right after the limit instead of buffering everything.
  let pulled=0;
  const endless=new ReadableStream({pull(controller){pulled++;controller.enqueue(new Uint8Array(16*1024))}},{highWaterMark:0});
  const base=leadRequest(lead);
  assert.equal(await status(new Request(base.url,{method:'POST',headers:base.headers,body:endless,duplex:'half'})),413);
  assert.ok(pulled<=4);
  assert.throws(()=>edge.exports.checkPublicGet(new Request('https://www.vikora.vn.ua/api/prices?bust=1')),error=>error.status===400);
  assert.doesNotThrow(()=>edge.exports.checkPublicGet(new Request('https://www.vikora.vn.ua/api/prices')));
});
