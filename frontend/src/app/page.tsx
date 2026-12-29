import MeshConfigurator from '@/components/MeshConfigurator';
import Hero from '@/components/Hero';
import {Categories,Products,CalculatorTeaser,Technologies,Doors,Accessories,Process,FAQ,TrustStats} from '@/components/Sections';
import QuoteForm from '@/components/QuoteForm';
import JsonLd from '@/components/JsonLd';
import {localBusinessJsonLd} from '@/lib/seo';
import {faq} from '@/lib/data';
export const metadata={alternates:{canonical:'/'}};
export default function Home(){return <main id="main"><JsonLd data={localBusinessJsonLd()}/><JsonLd data={{'@context':'https://schema.org','@type':'FAQPage',mainEntity:faq.map(([question,answer])=>({'@type':'Question',name:question,acceptedAnswer:{'@type':'Answer',text:answer}}))}}/><Hero/><div className="page-content panels"><TrustStats/><Categories/><Products areaLink/><CalculatorTeaser/><Technologies/><Doors/><Accessories/><MeshConfigurator/><Process/><FAQ/><QuoteForm/></div></main>}
