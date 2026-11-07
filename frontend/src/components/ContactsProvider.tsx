'use client';
import {createContext,useContext,useEffect,useState} from 'react';
import {apiUrl,emptyContacts,parsePublicContacts,publicPaths,type ContactsSnapshot} from '@/lib/publicApi';
const Context=createContext<ContactsSnapshot>({contacts:emptyContacts,stale:true,fetchedAt:0});
export const usePublicContacts=()=>useContext(Context);
export default function ContactsProvider({initial,children}:{initial:ContactsSnapshot;children:React.ReactNode}) {
  const [snapshot,setSnapshot]=useState(initial);
  useEffect(()=>{
    let stopped=false;let pending:AbortController|null=null;
    async function refresh(){
      if(pending)return;
      const controller=new AbortController();pending=controller;
      const timeout=setTimeout(()=>controller.abort(),5000);
      try{
        const response=await fetch(apiUrl(publicPaths.contacts),{signal:controller.signal});
        if(!response.ok)throw new Error('contacts_unavailable');
        const contacts=parsePublicContacts(await response.json());
        if(!stopped)setSnapshot({contacts,stale:false,fetchedAt:Date.now()});
      }catch{if(!stopped)setSnapshot(old=>({...old,stale:true}));}
      finally{clearTimeout(timeout);pending=null;}
    }
    // Pages are prerendered with the catalog snapshot: refresh once per page load.
    // The API response is browser-cached (max-age=60) and edge-cached, so this is cheap;
    // no interval/focus polling.
    void refresh();
    return()=>{stopped=true;pending?.abort()};
  },[]);
  return <Context.Provider value={snapshot}>{children}</Context.Provider>;
}
