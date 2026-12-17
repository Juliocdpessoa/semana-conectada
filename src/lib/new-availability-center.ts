import {
  availabilityKey,
  validateAvailability,
  weekCode,
  type AvailabilityRow,
  type AvailabilityWeek,
} from "./weekly-availability.ts";
import {operationalWeekDates} from './operational-week.ts';

export function availabilityWeekDates(week: AvailabilityWeek): string[] {
  return operationalWeekDates(week);
}

export function createAvailabilityCenter(
  existing: AvailabilityRow[],
  week: AvailabilityWeek,
  input: {
    center: string;
    local: string;
    specialty: string;
    days: Array<{ date: string; hours: number }>;
  },
): AvailabilityRow[] {
  const center = availabilityKey(input.center),
    local = availabilityKey(input.local);
  if (!["IARI", "ROTINA"].includes(local)) throw new Error("Selecione IARI ou ROTINA.");
  const dates = availabilityWeekDates(week);
  if (
    input.days.length !== dates.length ||
    dates.some((date) => !input.days.some((day) => day.date === date))
  )
    throw new Error("Informe o HH de todos os dias da semana, inclusive zero.");
  const next = input.days.map((day) => ({
    center,
    local,
    specialty:
      existing
        .find((row) => availabilityKey(row.specialty) === availabilityKey(input.specialty))
        ?.specialty.trim() ?? input.specialty.trim(),
    week: weekCode(week.code),
    ...day,
  }));
  const errors = validateAvailability(next, week);
  if (existing.length + next.length > 5000) errors.push("A tabela admite até 5.000 linhas.");
  if (
    existing.some(
      (row) =>
        availabilityKey(row.center) === center &&
        availabilityKey(row.specialty) !== availabilityKey(input.specialty),
    )
  )
    errors.push("Este centro já está vinculado a outra especialidade nesta semana.");
  if (
    existing.some(
      (row) =>
        availabilityKey(row.center) === center &&
        availabilityKey(row.local) === local &&
        dates.includes(row.date),
    )
  )
    errors.push(
      "Este centro já tem disponibilidade neste local e semana. Edite as linhas existentes.",
    );
  if (errors.length) throw new Error(errors.join("\n"));
  return next;
}
