// Adapter for the novel's planner, chapter writer and independent reviewer.
import {DELTA_FORCE_KB_VERSION,selectDeltaForceContext} from './community-novel-deltaforce.mjs';
export const DELTA_REFERENCE_VERSION=DELTA_FORCE_KB_VERSION;
export function deltaReference(inputs=[],{maxChars=2400,maxEntries=12}={}){
 return selectDeltaForceContext(inputs,{maxChars,maxEntries});
}
// Recompute from the exact serialized envelope rather than slicing JSON or dropping
// the locked facts, consent cards, decisions or reference guardrails.
export function fitGameReference(payload,inputs,totalLimit,{maxChars=2400,maxEntries=12}={}){
 const base={...payload,game_reference:null};
 const remaining=totalLimit-JSON.stringify(base).length+4;
 if(remaining<0)return null;
 const reference=deltaReference(inputs,{maxChars:Math.min(remaining,maxChars),maxEntries});
 if(!reference)return null;
 const result={...base,game_reference:reference};
 return JSON.stringify(result).length<=totalLimit?result:null;
}
