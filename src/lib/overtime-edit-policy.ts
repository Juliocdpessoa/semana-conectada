type EditData={expectedVersion:number;pt_number?:string|null;order_number:string|null;service_description:string;justification:string;overtime_date:string;entry_time:string|null;departure_time:string;needs_snack:boolean;needs_transport:boolean};
export function overtimeEditPatch(data:EditData,sourceType:string,userId:string,canEditScaleDetails:boolean){
 const pt=data.pt_number!==undefined?{pt_number:data.pt_number?.trim().toUpperCase()||null,pt_updated_by:userId}:{};
 const business={order_number:data.order_number||null,service_description:data.service_description,justification:data.justification};
 if(sourceType==='scale_change')return {...pt,...(canEditScaleDetails?business:{}),version:data.expectedVersion+1};
 return {...pt,...business,overtime_date:data.overtime_date,entry_time:data.entry_time,departure_time:data.departure_time,needs_snack:data.needs_snack,needs_transport:data.needs_transport,version:data.expectedVersion+1};
}
