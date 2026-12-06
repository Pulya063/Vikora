'use client';
import {useEffect,useState} from 'react';
import Script from 'next/script';
import Calculator from './Calculator';
import type {Configuration} from '@/lib/types';

type TelegramWebApp={initData:string;ready():void;expand():void;sendData(data:string):void;close():void};
const webApp=()=>(window as unknown as {Telegram?:{WebApp?:TelegramWebApp}}).Telegram?.WebApp;

/** Window calculator as a Telegram Mini App: the result goes back to the bot, which prices it and takes the lead. */
export default function TelegramCalculator(){
 const [inTelegram,setInTelegram]=useState(true);
 useEffect(()=>{document.body.classList.add('tg-app');return()=>document.body.classList.remove('tg-app')},[]);
 function init(){const app=webApp();if(!app?.initData){setInTelegram(false);return}app.ready();app.expand()}
 function send(configuration:Configuration){const app=webApp();if(!app?.initData){setInTelegram(false);return}app.sendData(JSON.stringify({v:1,configuration}))}
 return <main id="main" className="tg-main">
  <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" onReady={init} onError={()=>setInTelegram(false)}/>
  <header className="container tg-intro"><span className="eyebrow">VIKORA · КАЛЬКУЛЯТОР</span><h1>Розрахуйте вартість вікна</h1><p>Оберіть параметри, натисніть «Розрахувати», а потім надішліть результат у чат — менеджер підготує точну пропозицію.</p>{!inTelegram&&<p role="status" className="caption">Надсилання в чат працює, коли сторінку відкрито кнопкою «🧮 Калькулятор» у Telegram-боті.</p>}</header>
  <Calculator onSend={send}/>
 </main>
}
