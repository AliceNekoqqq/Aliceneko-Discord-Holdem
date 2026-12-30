// Adapter for the novel's planner, chapter writer and independent reviewer.
// Use the shared, sourced Chinese-first corpus and bounded deterministic retrieval.
import {DELTA_FORCE_KB_VERSION,selectDeltaForceContext} from './community-novel-deltaforce.mjs';
export const DELTA_REFERENCE_VERSION=DELTA_FORCE_KB_VERSION;
export function deltaReference(inputs=[]){
 return selectDeltaForceContext(inputs,{maxChars:2400,maxEntries:12});
}
