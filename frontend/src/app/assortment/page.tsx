import {pageMetadata} from '@/lib/seo';
import Link from 'next/link';
import {ArrowDownRight,ArrowUpRight,Blocks,DoorOpen,PanelsTopLeft} from 'lucide-react';
import PageIntro from '@/components/PageIntro';
import {Products,Doors,Accessories} from '@/components/Sections';
import styles from './category-tabs.module.css';
export const metadata=pageMetadata({title:'Асортимент вікон і дверей у Гайсинському районі',description:'Металопластикові вікна LUVIN Grand Pro, Comfort і Comfort Pro, вхідні двері та комплектуючі. Порівняйте профілі, склопакети й варіанти оформлення.',path:'/assortment'});
export default function Page(){return <main id="main" className="panels"><PageIntro label="Асортимент" title="Рішення для вашого дому." description="Вікна, які зберігають затишок. Двері, що зустрічають удома. Деталі, які роблять життя зручнішим." media={{src:'/images/products/comfort-pro-hero-hq.webp',alt:'Панорамні білі ПВХ-вікна у світлій вітальні з видом на озеро'}} actions={<Link prefetch={false} className="button" href="/calculator">Розрахувати вартість <ArrowUpRight size={18}/></Link>}/><nav className={`container ${styles.categoryTabs}`} aria-label="Категорії">
  <a className={styles.categoryTab} href="#windows"><span className={styles.categoryIcon} aria-hidden="true"><PanelsTopLeft size={18} strokeWidth={1.7}/></span><span className={styles.categoryLabel}>Вікна</span><ArrowDownRight className={styles.direction} size={15} aria-hidden="true"/></a>
  <a className={styles.categoryTab} href="#doors"><span className={styles.categoryIcon} aria-hidden="true"><DoorOpen size={18} strokeWidth={1.7}/></span><span className={styles.categoryLabel}>Вхідні двері</span><ArrowDownRight className={styles.direction} size={15} aria-hidden="true"/></a>
  <Link prefetch={false} className={styles.categoryTab} href="/accessories"><span className={styles.categoryIcon} aria-hidden="true"><Blocks size={18} strokeWidth={1.7}/></span><span className={styles.categoryLabel}>Комплектуючі</span><ArrowUpRight className={styles.direction} size={15} aria-hidden="true"/></Link>
 </nav><Products/><Doors/><Accessories/></main>}
