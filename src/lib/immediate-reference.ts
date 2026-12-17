type ImmediateReference={id:string;order_number:string|null};
export const immediateOrderKey=(row:ImmediateReference)=>row.order_number?.trim().toUpperCase()||'ID:'+row.id;
export type LinkedImmediateReference={id:string;orderNumber:string;description:string};
type Registration={created_at?:string|null;creator_name?:string|null};
export type ImmediateOrder={orderNumber:string;description:string;createdAt?:string|null;createdByName?:string|null;references?:LinkedImmediateReference[]};
export function immediateOrderCatalogueWithReferences<T extends ImmediateReference & {description:string} & Registration>(rows:T[]):ImmediateOrder[]{
 const groups=new Map<string,LinkedImmediateReference[]>();
 for(const row of rows){if(!row.order_number?.trim())continue;const key=immediateOrderKey(row),reference={id:row.id,orderNumber:row.order_number.trim(),description:row.description};
  const group=groups.get(key);if(group)group.push(reference);else groups.set(key,[reference]);}
 return immediateOrderCatalogue(rows).map(order=>({...order,references:groups.get(order.orderNumber.toUpperCase())??[]}));
}
export function immediateReferenceIndex(orders:ImmediateOrder[]):Map<string,LinkedImmediateReference>{
 return new Map(orders.flatMap(order=>(order.references??[]).map(reference=>[reference.id,reference] as const)));
}
export function immediateOrderCatalogue<T extends ImmediateReference & {description:string} & Registration>(rows:T[]):ImmediateOrder[]{
 return uniqueImmediateReferences(rows.filter(row=>Boolean(row.order_number?.trim())),new Set())
  .map(row=>({orderNumber:row.order_number!.trim(),description:row.description,...('created_at' in row?{createdAt:row.created_at??null,createdByName:row.creator_name??null}:{})}))
  .sort((a,b)=>a.orderNumber.localeCompare(b.orderNumber));
}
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
