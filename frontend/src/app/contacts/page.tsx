import PageIntro from '@/components/PageIntro';
import QuoteForm from '@/components/QuoteForm';
import ContactDetails from '@/components/ContactDetails';
export const metadata={title:'Контакти — VIKORA у Гайсинському районі'};
export default function Page(){return <main id="main" className="panels"><PageIntro label="Контакти" title="Поговорімо про ваші вікна." description="Працюємо у Гайсинському районі. Залиште запит — підберемо зручний спосіб зв’язку."/><ContactDetails/><QuoteForm/></main>}
