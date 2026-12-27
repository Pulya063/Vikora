'use client';
import {useEffect,useState,useRef} from 'react';
import {ArrowRight,Check,RotateCcw} from 'lucide-react';
import {products,business,money} from '@/lib/data';
import type {Configuration,Estimate} from '@/lib/types';
import {apiUrl,legacyBackend,publicPaths} from '@/lib/publicApi';
import {calculateEstimate,hasPrice,parseConfiguration,parseEstimate,parsePublicPrices,type PublicPrices} from '@/lib/pricing';
import QuoteForm from './QuoteForm';
const defaults:Configuration={product_type:'window',profile:'grand-pro',dimensions:{width_mm:1400,height_mm:1200},construction:'double',sections:2,opening:['fixed','tilt_turn'],glass_unit:'energy_saving',color:'white',extras:[],services_requested:{delivery:false,installation:false}};
const constructions=[['fixed','Глухе',1],['single','Одностулкове',1],['double','Двостулкове',2],['triple','Тристулкове',3]] as const;
const glassLabels:Record<string,string>={standard:'Стандартний',energy_saving:'Енергозберігаючий',solar_control:'Сонцезахисний'};
const extras:Record<string,string>={warm_edge:'Тепла дистанційна рамка',child_lock:'Дитячий замок',upgraded_hardware:'Протизламна фурнітура',hidden_hardware:'Повністю прихована фурнітура activPilot Select'};
const quoteOnlyExtras=new Set(['hidden_hardware']);
type Rules=PublicPrices['rules'];
const defaultOpening=(key:string,n:number)=>Array.from({length:n},(_,i)=>key==='fixed'||i<n-1?'fixed':'tilt_turn') as Configuration['opening'];
/** Positions removed in the admin bot have no price: they are not offered. Without prices (yet) everything is shown. */
const priced=(rules:Rules|null,category:string,key:string)=>!rules||hasPrice({rules},category,key);
/** Moves a configuration off positions that are no longer priced. */
function fit(c:Configuration,rules:Rules|null):Configuration{
 if(!rules)return c;
 let next={...c};
 const cons=constructions.find(([k])=>priced(rules,'construction',k));
 if(!priced(rules,'construction',next.construction)&&cons){const [k,,n]=cons;next={...next,construction:k,sections:n,opening:defaultOpening(k,n)}}
 const openings=(['tilt_turn','turn','fixed'] as const).filter(o=>priced(rules,'opening',o));
 if(next.construction!=='fixed'&&openings[0])next.opening=next.opening.map(o=>priced(rules,'opening',o)?o:openings[0]!);
 const profile=products.find(p=>priced(rules,'profile',p.id));
 if(!priced(rules,'profile',next.profile)&&profile)next={...next,profile:profile.id,extras:[]};
 const glass=(products.find(p=>p.id===next.profile)?.glassOptions??[]).filter(g=>priced(rules,'glass',g));
 if(!glass.includes(next.glass_unit)&&glass[0])next.glass_unit=glass.includes('energy_saving')?'energy_saving':glass[0];
 next.extras=next.extras.filter(x=>quoteOnlyExtras.has(x)||priced(rules,'accessory',x));
 return next;
}
export function WindowDiagram({sections=2,opening=['fixed','tilt_turn']}:{sections?:number;opening?:string[]}){return <svg viewBox="0 0 240 180" className="window-diagram" aria-hidden="true"><rect x="15" y="10" width="210" height="155" fill="#f9f8f3" stroke="currentColor" strokeWidth="3"/>{Array.from({length:sections},(_,i)=>{const w=200/sections,x=20+i*w;return <g key={i}><rect x={x+3} y="18" width={w-6} height="138" fill="#dfe7e5" stroke="currentColor" strokeWidth="1.5"/>{opening[i]!=='fixed'&&<><path d={`M${x+w-10} 23 L${x+10} 87 L${x+w-10} 151`} fill="none" stroke="currentColor" strokeWidth="1"/>{opening[i]==='tilt_turn'&&<path d={`M${x+8} 151 L${x+w/2} 24 L${x+w-8} 151`} fill="none" stroke="currentColor" strokeDasharray="4 3"/>}<path d={`M${x+w-9} 83 v14`} stroke="currentColor" strokeWidth="3"/></>}</g>})}<path d="M7 169 H233" stroke="currentColor" strokeWidth="3"/></svg>}
/** onSend replaces the website quote form (Telegram Mini App: hands the configuration to the bot). */
export default function Calculator({onSend}:{onSend?:(configuration:Configuration)=>void}={}){
 const pending=useRef<AbortController|null>(null);const revision=useRef(0);const retryAt=useRef(0);
 const [c,setC]=useState<Configuration>(defaults);const [estimate,setEstimate]=useState<Estimate|null>(null);const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [showQuote,setShowQuote]=useState(false);
 const [rules,setRules]=useState<Rules|null>(null);const rulesRef=useRef<Rules|null>(null);
 function applyRules(next:Rules){rulesRef.current=next;setRules(next);setC(old=>fit(old,next))}
 useEffect(()=>{if(legacyBackend)return;const controller=new AbortController();fetch(apiUrl(publicPaths.prices),{signal:controller.signal,headers:{'Accept':'application/json'}}).then(r=>r.ok?r.json():null).then(v=>{if(v)applyRules(parsePublicPrices(v).rules)}).catch(()=>{});return()=>controller.abort()},[]);
 useEffect(()=>{const q=new URLSearchParams(location.search);const p=products.find(p=>p.id===q.get('profile'));if(!p)return;const w=parseInt(q.get('w')||'',10);const h=parseInt(q.get('h')||'',10);const s=parseInt(q.get('s')||'',10);const hasDims=w>=400&&w<=3000&&h>=400&&h<=2400;const hasSec=s>=1&&s<=3;const construction=(hasSec?(s===1?'single':s===2?'double':'triple'):'double') as Configuration['construction'];const sections=hasSec?s:2;const opening=Array.from({length:sections},(_,i)=>i===Math.min(1,sections-1)?'tilt_turn':'fixed') as Configuration['opening'];setC(old=>({...old,profile:p.id,glass_unit:p.glassOptions.includes(q.get('glass')||'')?q.get('glass')!:'energy_saving',extras:p.compatibleOptions.includes(q.get('extra')||'')?[q.get('extra')!]:[],...(hasDims?{dimensions:{width_mm:w,height_mm:h}}:{}),...(hasSec?{construction,sections,opening}:{})}))},[]);
 useEffect(()=>()=>pending.current?.abort(),[]);
 const p=products.find(p=>p.id===c.profile)!;
 function change(value:Partial<Configuration>){revision.current++;pending.current?.abort();pending.current=null;setBusy(false);setC(old=>fit({...old,...value},rulesRef.current));setEstimate(null);setShowQuote(false);setError('');try{sessionStorage.removeItem('vikora-estimate')}catch{}}
 async function calculate(e:React.FormEvent){
  e.preventDefault();if(pending.current)return;
  if(Date.now()<retryAt.current){setError('Зачекайте трохи перед наступним розрахунком.');return}
  const controller=new AbortController();pending.current=controller;const current=revision.current;
  const timeout=setTimeout(()=>controller.abort(),20000);setBusy(true);setError('');setEstimate(null);
  try{
   parseConfiguration(c);
   const response=await fetch(apiUrl(legacyBackend?publicPaths.estimate:publicPaths.prices),legacyBackend
    ?{method:'POST',signal:controller.signal,headers:{'Accept':'application/json','Content-Type':'application/json'},body:JSON.stringify(c)}
    :{signal:controller.signal,headers:{'Accept':'application/json'}});
   const result=await response.json().catch(()=>null);
   if(current!==revision.current)return;
   if(response.status===429||response.status===503){const seconds=Number(response.headers.get('Retry-After')||3);retryAt.current=Date.now()+Math.min(60,Math.max(1,Number.isFinite(seconds)?seconds:3))*1000}
   if(!response.ok)throw new Error(result?.detail||'Сервіс розрахунку тимчасово недоступний.');
   if(!result)throw new Error('Сервіс розрахунку тимчасово недоступний.');
   let nextEstimate:Estimate;if(legacyBackend)nextEstimate=parseEstimate(result);else{const prices=parsePublicPrices(result);applyRules(prices.rules);nextEstimate=calculateEstimate(c,prices)}
   setEstimate(nextEstimate);try{sessionStorage.setItem('vikora-estimate',JSON.stringify(nextEstimate))}catch{}
  }catch(e){if(current===revision.current)setError(controller.signal.aborted?'Час очікування вичерпано. Спробуйте ще раз.':e instanceof Error?e.message:'Сервіс недоступний. Спробуйте ще раз.')}
  finally{clearTimeout(timeout);if(pending.current===controller){pending.current=null;setBusy(false)}}
 }

 return <><section className="container calculator-layout"><form onSubmit={calculate} className="calculator-form"><fieldset><legend><span>01</span>Конструкція вікна</legend><div className="type-grid">{constructions.filter(([key])=>priced(rules,'construction',key)).map(([key,label,n])=><button type="button" className={c.construction===key?'selected':''} key={key} onClick={()=>change({construction:key,sections:n,opening:Array.from({length:n},(_,i)=>key==='fixed'||i<n-1?'fixed':'tilt_turn')})} aria-pressed={c.construction===key}><WindowDiagram sections={n} opening={Array.from({length:n},(_,i)=>key==='fixed'||i<n-1?'fixed':'tilt_turn')}/><span>{label}</span></button>)}</div></fieldset><fieldset><legend><span>02</span>Розміри та відкривання</legend><div className="form-row"><label>Ширина, мм<input type="number" min={400} max={3000} step={1} required value={c.dimensions.width_mm} onChange={e=>change({dimensions:{...c.dimensions,width_mm:Number(e.target.value)}})}/></label><label>Висота, мм<input type="number" min={400} max={2400} step={1} required value={c.dimensions.height_mm} onChange={e=>change({dimensions:{...c.dimensions,height_mm:Number(e.target.value)}})}/></label></div><div className="opening-grid">{c.opening.map((v,i)=><label key={i}>Секція {i+1}<select value={v} disabled={c.construction==='fixed'} onChange={e=>change({opening:c.opening.map((o,n)=>n===i?e.target.value as Configuration['opening'][number]:o)})}>{([['fixed','Глуха'],['turn','Поворотна'],['tilt_turn','Поворотно-відкидна']] as const).filter(([o])=>o===v||priced(rules,'opening',o)).map(([o,l])=><option key={o} value={o}>{l}</option>)}</select></label>)}</div><p className="caption">Попередні розміри можна виміряти самостійно. Перед замовленням потрібен професійний замір.</p></fieldset><fieldset><legend><span>03</span>Комплектація</legend><div className="form-row"><label>Профіль<select value={c.profile} onChange={e=>{change({profile:e.target.value,glass_unit:'energy_saving',extras:[]})}}>{products.filter(item=>item.id===c.profile||priced(rules,'profile',item.id)).map(p=><option key={p.id} value={p.id}>{p.name} · {p.profileDepth} мм</option>)}</select></label><label>Склопакет<select value={c.glass_unit} onChange={e=>change({glass_unit:e.target.value})}>{p.glassOptions.filter(v=>v===c.glass_unit||priced(rules,'glass',v)).map(v=><option key={v} value={v}>{glassLabels[v]}</option>)}</select></label></div><div className="option-list">{p.compatibleOptions.filter(x=>quoteOnlyExtras.has(x)||priced(rules,'accessory',x)).map(x=><label key={x}><input type="checkbox" checked={c.extras.includes(x)} onChange={e=>change({extras:e.target.checked?[...c.extras,x]:c.extras.filter(v=>v!==x)})}/><span>{extras[x]}{quoteOnlyExtras.has(x)&&<small>Ціна після перевірки сумісності</small>}</span></label>)}</div><p className="caption">Приховану фурнітуру додаємо до заявки, але не включаємо в орієнтовну суму. Її доступність і ціну підтвердимо за розмірами та вагою відкривної стулки. Москітні сітки, підвіконня та відливи підбираємо окремо.</p></fieldset><fieldset><legend><span>04</span>Чи потрібні додаткові послуги?</legend><div className="checks">{[['delivery','Доставка'],['installation','Монтаж']].map(([key,label])=><label key={key}><input type="checkbox" checked={c.services_requested[key as 'delivery'|'installation']} onChange={e=>change({services_requested:{...c.services_requested,[key]:e.target.checked}})}/>{label}</label>)}</div><p className="service-note">{business.serviceNotice}</p></fieldset>{error&&<p role="alert" className="error">{error}</p>}<button className="button" disabled={busy}>{busy?'Розраховуємо…':'Розрахувати вартість'}<ArrowRight size={18}/></button></form><aside className="calculation-summary"><span className="eyebrow">ВАШЕ МАЙБУТНЄ ВІКНО</span><WindowDiagram sections={c.sections} opening={c.opening}/><h2>{p.name}</h2><p>{c.dimensions.width_mm} × {c.dimensions.height_mm} мм · {c.sections} секц.</p><p>{glassLabels[c.glass_unit]}</p>{c.extras.length>0&&<p className="selected-extras">{c.extras.map(x=>extras[x]).join(' · ')}</p>}<div className="result" aria-live="polite"><span>Орієнтовна вартість виробу</span><strong>{estimate?`≈ ${money(estimate.estimated_product_price_uah)} грн`:'—'}</strong>{estimate?.is_mock&&<small>Тестові ціни · не комерційна пропозиція</small>}</div><p className="caption">{business.estimateNotice}</p>{c.extras.some(x=>quoteOnlyExtras.has(x))&&<p className="caption quote-only-note">Прихована фурнітура передана в комплектацію. Її доплата не входить у показану суму.</p>}<p className="caption">Вартість доставки та монтажу розраховується окремо після уточнення адреси та умов встановлення.</p>{estimate&&onSend?<button type="button" className="button" onClick={()=>onSend(c)}>Надіслати в чат і залишити заявку<Check size={18}/></button>:estimate?<a href="#quote" className="button" onClick={()=>setShowQuote(true)}>Отримати точний розрахунок<Check size={18}/></a>:<p className="caption">Заповніть параметри та натисніть «Розрахувати вартість».</p>}<button className="reset" onClick={()=>change(defaults)}><RotateCcw size={14}/>Скинути параметри</button></aside></section>{showQuote&&estimate&&!onSend&&<QuoteForm key={JSON.stringify(estimate.configuration)} estimate={estimate}/>}</>
}
