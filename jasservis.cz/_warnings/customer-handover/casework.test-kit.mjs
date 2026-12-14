import assert from 'node:assert/strict';
import {fixture} from './fixture.test-kit.mjs';
import {digest} from './session.mjs';
import {registerVerified} from './intake.mjs';

export async function setup(t) {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-14T12:00Z')});
  const f=await fixture();
  f.sql.exec(`INSERT INTO js_person(person_id,label,role,workshop_id) VALUES
    ('lead','Vedoucí','staff','w'),('desk','Příjem','staff','w');
    INSERT INTO js_supervisor VALUES ('lead','w'),('staff','w')`);
  for (const who of ['staff','lead','desk','a','b','other']) f[who]=await f.login(who);
  f.reviewer=await f.actor('desk');
  f.html=async cookie=>(await f.call(cookie)).text();
  f.form=async(cookie,op)=>{
    const html=await f.html(cookie);
    const form=[...html.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/g)].map(m=>m[1]).find(s=>s.includes('name="op" value="'+op+'"'));
    if(!form) return null;
    const tokens=Object.fromEntries([...form.matchAll(/type="hidden" name="([^"]+)" value="([^"]+)"/g)].map(m=>[m[1],m[2]]));
    const args={arrival:{decision:'recent',acquired:''},propose:{workOrder:'TEST-01',reason:'order'},
      approve:{workOrder:'TEST-01'},close:{workOrder:'TEST-01',reason:'recipient',note:'Ověřeno v dílně'}};
    return {...tokens,confirm:'yes',...args[op]};
  };
  f.add=(patch={})=>registerVerified(f.DB,f.env.DOCUMENTS,f.reviewer,{visitId:'v',kind:'invoice',
    label:'INVOICE-F1',sourceKey:'invoice',recipientIds:['a'],bytes:new TextEncoder().encode('%PDF-fixture'),...patch});
  f.order={checked:true,sourceKey:'invoice',kind:'invoice',fileHash:await digest('%PDF-fixture'),
    accountId:'a',partyId:'test-party',visitId:'v',vehicleId:'car',visitLabel:'TEST-01',roleId:'a1',
    issuedOn:'2026-10-12',completedOn:'2026-10-12'};
  f.take=async (doc,who='a')=>{
    const grant=f.sql.prepare("SELECT grant_id FROM js_grant WHERE account_id=? AND document_id=?").get(who,doc).grant_id;
    assert.equal((await f.call(f.staff,{op:'offer',grant,visit:'v',recipient:who,confirm:'yes'})).status,303);
    assert.equal((await f.call(f[who],{op:'accept',visit:'v',grant})).status,303);
    return grant;
  };
  f.pdf=async(grant,who='a')=>(await f.call(f[who],null,'?doc='+grant+'&download=1')).status;
  return f;
}
