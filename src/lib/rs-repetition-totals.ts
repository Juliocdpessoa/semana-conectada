/** Additional distinct weeks after the first, not daily splits or SAP rows. */
export function confirmationRepeatCount(occurrences: {week_id:string}[]) {
  return Math.max(0, new Set(occurrences.map(row => row.week_id)).size - 1);
}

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
