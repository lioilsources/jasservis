// Service binding only. No public fetch route, schedule, import or live secrets.
// One synthetic exercise per fresh, dedicated pair of D1 databases.
import {DurableObject,WorkerEntrypoint} from 'cloudflare:workers';
import {anchor} from './lab.mjs';
import {raceAfterLoss} from './lab-witness.mjs';
import {exercise} from './lab-scenario.mjs';
import {coordinator,runCoordinated} from './lab-sequence.mjs';

export default class RecoveryLab extends WorkerEntrypoint {
  async runCoordinatedRecovery(){
    const {LAB_MODE,LAB_SEQUENCE}=this.env;
    if(LAB_MODE!=='synthetic-only'||!LAB_SEQUENCE)throw Error('Vypnuto.');
    const scope='demo-'+crypto.randomUUID();
    return LAB_SEQUENCE.get(LAB_SEQUENCE.idFromName(scope)).run(scope);
  }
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

// Private rehearsal only. No RPC methods to commit, approve, or pass keys.
export class SequenceCoordinator extends DurableObject {
  async run(scope){
    const {LAB_A,LAB_B,LAB_ARCHIVE,LAB_MODE}=this.env;
    if(LAB_MODE!=='synthetic-only'||!LAB_A||!LAB_B||!LAB_ARCHIVE||LAB_A===LAB_B||
        this.ctx.id.toString()!==this.env.LAB_SEQUENCE.idFromName(scope).toString())
      throw Error('Neplatné zkušební prostředí.');
    return runCoordinated(LAB_A,LAB_B,LAB_ARCHIVE,scope,coordinator(this.ctx.storage,LAB_ARCHIVE));
  }
}
