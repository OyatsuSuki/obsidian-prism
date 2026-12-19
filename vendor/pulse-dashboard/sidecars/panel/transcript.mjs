// Upstream: ATtacK030130/antigrative-dashboard v0.9.1 (MIT License — Copyright (c) 2026 AG Pulse contributors)
// Integrated & adapted for Obsidian Prism under GPL-3.0-only compatibility terms.
// Optional local text estimates. Never substitute these for host context or
// request usage. The cache contains numeric summaries, not transcript bodies.
const fields=['userTokens','assistantTokens','toolTokens','systemTokens'];
const count=n=>Number.isSafeInteger(n)&&n>=0;
const statuses=['loading','ready','partial','unavailable'];
const reasons=['reading','missing','unsafe-path','invalid-boundary','row-limit','invalid-record','unmatched-record','incomplete-line','io-error'];
export function safeTranscriptStats(value){
 if(!value||typeof value!=='object'||!statuses.includes(value.status)||value.version!==undefined&&value.version!==1)return null;
 const result={version:1,status:value.status,reason:reasons.includes(value.reason)?value.reason:null,
  source:'local-recorded-text',estimated:true,complete:value.status==='ready'&&value.complete===true};
 for(const key of [...fields,'matchedSteps','compactionMarkers','imageSteps'])result[key]=count(value[key])?value[key]:0;
 result.totalTokens=fields.reduce((n,k)=>n+result[k],0);
 if(!count(result.totalTokens))return null;
 // Unknown/unavailable is not a measured zero, and malformed saved estimates
 // cannot claim complete coverage. Extra fields and arbitrary URLs are dropped.
 if([...fields,'matchedSteps','compactionMarkers','imageSteps'].some(k=>!count(value[k])))result.complete=false;
 if(result.matchedSteps>8192||result.compactionMarkers>result.matchedSteps||result.imageSteps>result.matchedSteps)return null;
 if(['unavailable','loading'].includes(result.status)){for(const k of [...fields,'matchedSteps','compactionMarkers','imageSteps','totalTokens'])result[k]=0;result.complete=false;}
 return result;
}
