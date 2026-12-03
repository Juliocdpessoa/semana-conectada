/** Sum the displayed repetition rows only; never change the RS or its sources. */
export function repetitionWeekTotals(
  weeks: {id:string;code:string}[],
  rows: {weekId:string;planned_hh:number}[],
) {
  return weeks.map(week => ({
    ...week,
    hours: rows.filter(row => row.weekId === week.id).reduce((total,row) => total + row.planned_hh, 0),
  }));
}
