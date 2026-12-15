type ImmediateReference={id:string;order_number:string|null};
export const immediateOrderKey=(row:ImmediateReference)=>row.order_number?.trim().toUpperCase()||'ID:'+row.id;
/** Historical IDs are never merged/deleted. Prefer an already-linked row when
 * presenting one choice per order, so existing references remain selectable. */
export function uniqueImmediateReferences<T extends ImmediateReference>(rows:T[],selected:Set<string>):T[]{
 const groups=new Map<string,T[]>();
 for(const row of rows){const key=immediateOrderKey(row),group=groups.get(key);if(group)group.push(row);else groups.set(key,[row]);}
 return [...groups.values()].map(group=>group.find(row=>selected.has(row.id))??group[0]);
}
export function toggleImmediateReference<T extends ImmediateReference>(rows:T[],selected:Set<string>,id:string):Set<string>{
 const row=rows.find(row=>row.id===id);if(!row)return new Set(selected);
 const siblings=rows.filter(other=>immediateOrderKey(other)===immediateOrderKey(row));
 const next=new Set(selected),checked=siblings.some(other=>next.has(other.id));
 siblings.forEach(other=>next.delete(other.id));
 if(!checked)next.add(id);
 return next;
}
