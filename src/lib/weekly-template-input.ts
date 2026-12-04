/** Formula/helper outputs alone are not an activity. Column positions may change. */
export function hasWeeklyOperationalInput(row:Record<string,unknown>){
 const keys=new Set(['nota','confirmacao','ordem','txtdesc.oper.','descricao','servico']);
 return Object.entries(row).some(([key,value])=>keys.has(key.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase())&&value!==null&&value!==undefined&&String(value).trim()!=='');
}
