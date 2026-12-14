// Local-only fixtures. No network, persistent data, provider or real credentials.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {afterVerification,authenticate,digest} from './session.mjs';
import worker from './worker.mjs';

export async function fixture(){
  const sql=new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  const DB={
    prepare(query){
      const stmt=sql.prepare(query);
      let params=[];
      return {
        bind(...args){params=args;return this;},
        first(){return stmt.get(...params)??null;},
        all(){return {results:stmt.all(...params)};},
        run(){return {meta:stmt.run(...params)};}
      };
    },
    batch(statements){
      sql.exec('BEGIN IMMEDIATE');
      try {
        const results=statements.map(stmt=>stmt.all());
        sql.exec('COMMIT');
        return results;
      } catch(e) {sql.exec('ROLLBACK');throw e;}
    }
  };
  sql.exec(`INSERT INTO js_person(person_id,label,role,workshop_id) VALUES
    ('staff','Dílna','staff','w'),('other','Dílna 2','staff','w2'),
    ('a','Test A','customer',NULL),('b','Test B','customer',NULL);
    INSERT INTO js_activation(account_id,workshop_id,contact_ref) VALUES ('a','w','test-a'),('b','w','test-b');
    INSERT INTO js_vehicle VALUES ('car','Škoda Fabia','000001'),('car2','Test','000002');
    INSERT INTO js_visit VALUES ('v','w','car','TEST-01',42350,'2026-10-12',NULL),
      ('v2','w','car','TEST-02',42500,'2026-11-12',NULL),
      ('else','w2','car','TEST-03',42600,'2026-11-13',NULL);`);
  sql.exec(`INSERT INTO js_vehicle_role(role_id,workshop_id,vehicle_id,account_id,party_id,role,valid_from,billing,service) VALUES
    ('a1','w','car','a','test-party','owner','2020-01-01',1,1),
    ('b1','w','car','b','test-party','payer','2020-01-01',1,1),
    ('a2','w','car2','a','test-party','owner','2020-01-01',1,1);
    INSERT INTO js_source_review(source_key,visit_id,kind,party_id,issued_on,verified) VALUES
      ('invoice','v','invoice','test-party','2026-10-12',1),
      ('service','v','service',NULL,'2026-10-12',1),
      ('credit','v','credit','test-party','2026-10-12',1),
      ('test-model','v','invoice','test-party','2026-10-12',1),
      ('second','v2','service',NULL,'2026-11-12',1);`);
  for (const [source,content] of [['invoice','fixture'],['service','fixture'],['credit','fixture'],['test-model','sample'],['second','second']]) {
    sql.prepare('UPDATE js_source_review SET file_hash=? WHERE source_key=?').run(await digest('%PDF-'+content),source);
  }
  // Legacy examples are previously checked visits. New visits default to pending.
  sql.exec("UPDATE js_arrival SET decision='known',recorded_by='staff',recorded_at=1");
  const objects=new Map(), sms=[];
  const env={MODE:'private-preview',APP_ORIGIN:'https://test.invalid',DB,OTP_SECRET:crypto.randomUUID(),
    DOCUMENTS:{put(k,v){objects.set(k,v);return true;},get(k){return objects.has(k)?{body:objects.get(k)}:null;}},
    SMS:{send(msg){sms.push(msg);return true;}}};
  const login=async who=>(await afterVerification(DB,who)).split(';')[0];
  const actor=async who=>authenticate(DB,new Request(env.APP_ORIGIN,{headers:{Cookie:await login(who)}}));
  function call(cookie='',form=null,path='',headers={}){
    const body=form?new URLSearchParams(form).toString():undefined;
    return worker.fetch(new Request(env.APP_ORIGIN+'/predani/'+path,{
      method:form?'POST':'GET',body,headers:{Cookie:cookie,Origin:env.APP_ORIGIN,
        'Content-Type':'application/x-www-form-urlencoded','Content-Length':String(body?.length||0),...headers}
    }),env);
  }
  return {env,sql,DB,login,actor,call,sms,objects};
}
