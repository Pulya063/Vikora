import Link from 'next/link';
import {ArrowUpRight} from 'lucide-react';
import JsonLd from '@/components/JsonLd';
import PageIntro from '@/components/PageIntro';
import {PriceExamples,SamplePrice} from '@/components/PriceExamples';
import QuoteForm from '@/components/QuoteForm';
import {FAQ,Process,Products} from '@/components/Sections';
import {products} from '@/lib/data';
import {businessId,localBusinessJsonLd,pageMetadata,serviceArea,siteUrl} from '@/lib/seo';

const path='/vikna-haisyn';
const description='Металопластикові вікна у Гайсині та районі: ціни на типові розміри, замір, доставка й монтаж. Профілі VEKA, гарантія 5–10 років. Розрахуйте вартість онлайн.';
const faq=[
  ['Чи виїжджаєте на замір у села Гайсинського району?','Так, працюємо в усьому районі: у Гайсині, Ладижині, Бершаді, Тростянці, Теплику, Чечельнику та навколишніх селах. Вкажіть своє село чи місто в заявці — узгодимо час та умови виїзду.'],
  ['Скільки коштують вікна у Гайсині?','Вартість залежить від розміру, профілю, склопакета, способу відкривання та комплектації. Орієнтовну суму за виріб покаже калькулятор, а остаточну менеджер підтвердить після заміру. Доставку й монтаж рахуємо окремо.'],
  ['Що підготувати до заявки?','Достатньо номера телефону. Якщо знаєте приблизну ширину й висоту прорізу та кількість стулок, додайте їх — перший розрахунок буде точнішим. Для виготовлення розміри однаково уточнюємо на замірі.'],
  ['Чи можна разом із вікнами замовити двері, підвіконня та сітки?','Так. Підберемо вхідні двері, підвіконня, відливи, москітні сітки та ручки й узгодимо їх із вікнами за розміром і кольором.'],
];

export const metadata=pageMetadata({title:'Металопластикові вікна Гайсин: ціни й монтаж',description,path});

export default function Page(){return <main id="main" className="panels">
  <JsonLd data={localBusinessJsonLd()}/>
  <JsonLd data={{'@context':'https://schema.org','@type':'Service',name:'Металопластикові вікна у Гайсині та Гайсинському районі',serviceType:'Підбір, замір, доставка та монтаж металопластикових вікон',description,url:siteUrl+path,provider:{'@id':businessId},areaServed:serviceArea}}/>
  <PageIntro label="Вікна у Гайсині" title="Металопластикові вікна у Гайсині та Гайсинському районі" description="Металопластикові вікна для квартири чи приватного будинку. Допоможемо з вибором, приїдемо на замір, доставимо та встановимо." media={{src:'/images/about-consultation.webp',alt:'Консультація з підбору профілю металопластикового вікна'}} actions={<Link prefetch={false} className="button" href="/calculator">Розрахувати вартість <ArrowUpRight size={18}/></Link>}/>
  <section className="section window-prices" id="prices"><div className="container">
    <div className="section-heading"><div><span className="eyebrow">ОРІЄНТОВНІ ЦІНИ</span><h2>Скільки коштують вікна у Гайсині</h2><p>Ціна білого вікна з енергозберігаючим склопакетом і однією відкривною стулкою, за поточним прайсом.</p></div></div>
    <PriceExamples><table>
      <caption>Вартість виробу, грн. Без доставки й монтажу</caption>
      <thead><tr><th scope="col">Вікно</th>{products.map(p=><th scope="col" key={p.id}><Link prefetch={false} href={'/assortment/'+p.id}>{p.name.replace('LUVIN ','')}</Link></th>)}</tr></thead>
      <tbody>{products[0].constructionPrices.map((size,index)=><tr key={size.dimensions}><th scope="row">{size.type}<span>{size.dimensions}</span></th>{products.map(p=><td key={p.id}><SamplePrice compact profile={p.id} dimensions={size.dimensions} sections={index+1} legacyPrice={p.constructionPrices[index].price}/></td>)}</tr>)}</tbody>
    </table></PriceExamples>
    <p>На ціну впливають розмір, кількість стулок, профіль, склопакет, колір і додаткові деталі. Доставку й монтаж у Гайсині та районі рахуємо окремо, коли знаємо адресу й умови встановлення. Остаточну суму менеджер підтвердить після заміру.</p>
    <Link prefetch={false} className="button" href="/calculator">Розрахувати своє вікно <ArrowUpRight size={18}/></Link>
  </div></section>
  <article className="container prose section">
    <h2>Як обрати вікна для свого дому</h2>
    <p>Почніть не з назви профілю, а з кімнати. Для спальні з вікнами на дорогу важливіша тиша, для кутової чи північної кімнати — тепло, для кухні — зручне провітрювання. Від цього залежать склопакет, спосіб відкривання та фурнітура.</p>
    <h2>Для приватного будинку</h2>
    <p>У будинку прорізи часто різняться між собою, тому кожне вікно заміряємо окремо. Варто одразу подумати про відливи, підвіконня й москітні сітки, а для першого поверху — про <Link prefetch={false} href="/accessories/security-hardware">протизламну фурнітуру</Link>. Заразом можна підібрати <Link prefetch={false} href="/assortment/pvc-doors">вхідні двері</Link> в одному стилі з вікнами.</p>
    <h2>Для квартири</h2>
    <p>Тут зазвичай важливі світло, тиша та простий догляд. Якщо в домі є діти, передбачте <Link prefetch={false} href="/accessories/child-locks">дитячий замок</Link> або <Link prefetch={false} href="/accessories/opening-limiters">обмежувач відкривання</Link>. Про види скла простими словами розповідаємо на сторінці <Link prefetch={false} href="/technologies">технологій</Link>.</p>
    <h2>Де ми працюємо</h2>
    <p>Виїжджаємо на замір, доставляємо та встановлюємо вікна в усьому Гайсинському районі Вінницької області: у Гайсині, Ладижині, Бершаді, Тростянці, Теплику, Чечельнику та селах навколо них. Вкажіть свій населений пункт у <a href="#quote">заявці</a> — узгодимо зручний час.</p>
  </article>
  <Products/><Process/><FAQ items={faq}/><QuoteForm/>
</main>}
