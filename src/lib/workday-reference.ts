/** Company reference confirmed for all worksites, by the service date (not today's date). */
export const WORKDAY_CHANGE_DATE='2026-12-21';
export function workdayReference(date:string){
 const reduced=/^\d{4}-\d{2}-\d{2}$/.test(date)&&date>=WORKDAY_CHANGE_DATE;
 return {hours:reduced?8.4:8.8,departure:reduced?'16:54':'17:18'};
}
