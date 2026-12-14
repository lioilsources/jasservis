// Service binding only. No public fetch route, schedule, import or live secrets.
// One synthetic exercise per fresh, dedicated pair of D1 databases.
import {WorkerEntrypoint} from 'cloudflare:workers';
import {anchor} from './lab.mjs';
import {raceAfterLoss} from './lab-witness.mjs';
import {exercise} from './lab-scenario.mjs';

export default class RecoveryLab extends WorkerEntrypoint {
  async runSyntheticRecovery() {
    const {LAB_A,LAB_B,LAB_ARCHIVE,LAB_MODE}=this.env;
    if(LAB_MODE!=='synthetic-only'||!LAB_A||!LAB_B||!LAB_ARCHIVE||LAB_A===LAB_B)
      throw Error('Neplatné zkušební prostředí.');
    const scope='demo-'+crypto.randomUUID();
    // Ephemeral by design. Only valid within this rehearsal, never a production key.
    const pair=await crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
    const result=await exercise(LAB_A,LAB_B,LAB_ARCHIVE,scope,{
      publicKey:pair.publicKey,privateKey:pair.privateKey,keyId:'demo-ephemeral'
    });
    const head=await anchor(LAB_A,scope);
    const race=await raceAfterLoss(LAB_B,LAB_ARCHIVE,head,{
      publicKey:pair.publicKey,privateKey:pair.privateKey,keyId:'demo-ephemeral'
    });
    return {scope,...result,race};
  }
}
