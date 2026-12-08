import {normalize,rank,termsFor} from './catalog.mjs?v=2';

export const stateRoute='/api/asistent-tema-stav';
export const eventRoute='/api/asistent-tema-udalost';
// Cloudflare Access protects preview deployments. The primary Pages origin
// is not a preview and is handled separately by the worker.
export const pilotPreviewOrigin=o=>/^https:\/\/(?:[a-f0-9]{8}|codex-volitelna-ai-zaloha(?:-v110)?|asistent-web)\.jasservis-vibe\.pages\.dev$/.test(o);
export const events=['offer','start','article'];

// First live trial: only comfort/infotainment articles, never emergency,
// driving, maintenance procedures, warning lights, paid services or prices.
const allowed=new Set([
 'infotainment-nefunguje-spravne','opakovane-zamlzena-skla',
 'klimatizace-prestava-chladit','auto-netopi-ventilator-fouka',
 'nezavisle-topeni-nefunguje','elektricke-viko-kufru-zlobi',
 'elektricke-okno-se-vraci-nebo-nejde-zavrit','zatuhly-nebo-zaseknuty-zamek-dveri',
]);
const hazard=/\b(?:stop|sos|112|150|155|158|1224|nehod\w*|naraz\w*|unfall\w*|crash\w*|accident\w*|(?:ne)?brzd\w*|brak\w*|brems\w*|kour\w*|d[yý]m\w*|smok\w*|rauch\w*|hori\w*|pozar\w*|feuer\w*|brand\w*|burn\w*|ohen\w*|flam\w*|benz[ií]n\w*|naft\w*|petrol\w*|diesel\w*|kraftstoff\w*|zapach\w*|smrd\w*|geruch\w*|smel\w*|spalin\w*|vyfuk\w*|abgas\w*|exhaust\w*|prehriv\w*|overheat\w*|uberhitz\w*|olej\w*|oil|oldruck\w*|tlak\w*|druck\w*|pressure|kontrolk\w*|vystrah\w*|warn\w*|cerven\w*|rot\w*|red|volant\w*|steer\w*|lenk\w*|airbag\w*|abs|esp|defekt\w*|pneu\w*|reifen\w*|tyres?|li-ion|48v|hochvolt\w*|high.voltage|bater\w*|batter\w*|trakcn\w*|unik\w*|leak\w*|provozni kapalin\w*|syc\w*|hiss\w*|plyn\w*|zdrav\w*|dusi\w*|dusim\w*|dych\w*|chok\w*|suffocat\w*|erstick\w*|atemnot|zran\w*|injur\w*|verletz\w*|kabel\w*|cables?|zasekl.{0,18}(?:prst|ruku)|pinch\w*|eingeklemmt|cena|cenik|price|cost|kosten|preis|vin|spz)\b/i;

export function protectedWords(q){
 return typeof q!=='string'||hazard.test(normalize(q))||/\b[pbcu]\s?\d[a-z0-9]{2,}\b/i.test(q);
}
export function eligible({ordinaryMiss,result,query,pendingChoice,continuation,picked}) {
 return !!ordinaryMiss&&!pendingChoice&&!continuation&&!picked&&!protectedWords(query)&&
  !['emergency','drivingAdvice','noTopicAI','intake','scopeOnly','clarification','registryVin'].some(k=>result[k]);
}
export function candidates(c,ids) {
 if(!ids.length||protectedWords(ids.map(i=>c.words[i]).join(' ')))return [];
 return rank(c,ids).filter(i=>allowed.has(c.records[i].path.match(/^rady-pro-ridice\/([a-z0-9-]+)\/(?:#[a-z0-9-]+)?$/)?.[1]));
}
export function prepare(question,c) {
 const ids=protectedWords(question)?[]:termsFor(question,c);
 return {ids,list:candidates(c,ids)};
}
