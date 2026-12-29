'use client';
import {useEffect,useState} from 'react';
import Script from 'next/script';
import Calculator from './Calculator';
import type {Configuration} from '@/lib/types';

type TelegramWebApp={platform?:string;ready():void;expand():void;sendData(data:string):void;close():void};
// Telegram leaves initData empty when the page is opened from a reply-keyboard button, the only launch
// that supports sendData, so the platform ("unknown" in an ordinary browser) tells whether we are inside Telegram.
const webApp=()=>{const app=(window as unknown as {Telegram?:{WebApp?:TelegramWebApp}}).Telegram?.WebApp;return app?.platform&&app.platform!=='unknown'?app:null};

/** Window calculator as a Telegram Mini App: the result goes back to the bot, which prices it and takes the lead. */
export default function TelegramCalculator(){
 const [inTelegram,setInTelegram]=useState(true);const [notSent,setNotSent]=useState(false);
 useEffect(()=>{document.body.classList.add('tg-app');return()=>document.body.classList.remove('tg-app')},[]);
 function init(){const app=webApp();if(!app){setInTelegram(false);return}app.ready();app.expand()}
 function send(configuration:Configuration){const app=webApp();if(!app){setInTelegram(false);return}
  try{app.sendData(JSON.stringify({v:1,configuration}))}catch{setNotSent(true);return}
  // Telegram closes the page once the data is sent; still being here means this launch cannot send it.
  setTimeout(()=>setNotSent(true),2500)}
 return <main id="main" className="tg-main">
  <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" onReady={init} onError={()=>setInTelegram(false)}/>
  <header className="container tg-intro"><span className="eyebrow">VIKORA · КАЛЬКУЛЯТОР</span><h1>Розрахуйте вартість вікна</h1><p>Оберіть параметри, натисніть «Розрахувати», а потім надішліть результат у чат — менеджер підготує точну пропозицію.</p>{!inTelegram&&<p role="status" className="caption">Надсилання в чат працює, коли сторінку відкрито кнопкою «🧮 Калькулятор» у Telegram-боті.</p>}</header>
  <Calculator onSend={send}/>
  {notSent&&<p role="alert" className="container tg-alert">Розрахунок не надіслано. Закрийте це вікно, надішліть боту /start і відкрийте калькулятор кнопкою «🧮 Калькулятор» під полем вводу.</p>}
 </main>
}
