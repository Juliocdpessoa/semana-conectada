/** One operational week may span multiple calendar weeks and non-working gaps. */
export function operationalWeekDates(week:{start_date:string;end_date:string}):string[]{
 const parse=(value:string)=>{const time=Date.parse(value+'T12:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==value)throw Error('Período operacional inválido.');return time;};
 const start=parse(week.start_date),end=parse(week.end_date);
 if(end<start||end-start>30*86400000)throw Error('A semana operacional deve ter um período válido de até 31 dias.');
 return Array.from({length:(end-start)/86400000+1},(_,i)=>new Date(start+i*86400000).toISOString().slice(0,10));
}
