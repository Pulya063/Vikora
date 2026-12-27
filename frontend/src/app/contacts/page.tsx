import {pageMetadata} from '@/lib/seo';
import PageIntro from '@/components/PageIntro';
import QuoteForm from '@/components/QuoteForm';
import ContactDetails from '@/components/ContactDetails';
export const metadata=pageMetadata({title:'Контакти — вікна та двері у Гайсині',description:'Зателефонуйте, напишіть у Telegram чи Viber або залиште заявку на вікна, вхідні двері чи комплектуючі. Працюємо у Гайсині та Гайсинському районі.',path:'/contacts'});
export default function Page(){return <main id="main" className="panels"><PageIntro label="Контакти" title="Поговорімо про ваші вікна." description="Працюємо у Гайсинському районі. Залиште запит — підберемо зручний спосіб зв’язку."/><ContactDetails/><QuoteForm/></main>}
