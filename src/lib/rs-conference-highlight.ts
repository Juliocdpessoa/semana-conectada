/** Visual only: the first appropriation stays preserved in the RS calculation. */
export function isRepeatedSapOccurrence(sapWeeks:number,actual:number){
  return sapWeeks>1&&actual>0;
}
