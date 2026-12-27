import {pageMetadata} from '@/lib/seo';
import PageIntro from '@/components/PageIntro';
import Calculator from '@/components/Calculator';
export const metadata=pageMetadata({title:'Калькулятор вартості вікон у Гайсинському районі',description:'Оберіть конструкцію, розміри, профіль і склопакет — і дізнайтеся орієнтовну вартість металопластикового вікна онлайн, без реєстрації.',path:'/calculator'});
export default function Page(){return <main id="main" className="panels"><PageIntro label="Калькулятор" title="Скільки коштуватиме ваше вікно?" description="Кілька простих параметрів — і ви знаєте орієнтовний бюджет. Розраховуємо лише виріб; додаткові послуги погоджуємо окремо."/><Calculator/></main>}
