// Periodos de produccion (mes / trimestre / semestre del año Mary Kay).
// Trimestres: T1 Dic-Feb, T2 Mar-May, T3 Jun-Ago, T4 Sep-Nov. Semestres: S1 Dic-May, S2 Jun-Nov.
// Diciembre pertenece al año Mary Kay siguiente. Misma regla que backend/routes/reportes.ts.
export type TipoPeriodo = 'mensual' | 'trimestral' | 'semestral';

export const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
export const Q_LABEL = ['T1 (Dic - Feb)', 'T2 (Mar - May)', 'T3 (Jun - Ago)', 'T4 (Sep - Nov)'];
export const S_LABEL = ['S1 (Dic - May)', 'S2 (Jun - Nov)'];

export function mkAhora(now: Date): { mkYear: number; q: number } {
  const m = now.getMonth();
  return { mkYear: m === 11 ? now.getFullYear() + 1 : now.getFullYear(), q: m === 11 || m <= 1 ? 1 : m <= 4 ? 2 : m <= 7 ? 3 : 4 };
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Primer y ultimo dia (YYYY-MM-DD) del periodo
export function rangoPeriodo(tipo: TipoPeriodo, year: number, n: number, month: number): { desde: string; hasta: string } {
  if (tipo === 'mensual') return { desde: ymd(new Date(year, month - 1, 1)), hasta: ymd(new Date(year, month, 0)) };
  const q = (qq: number) => (qq === 1 ? [new Date(year - 1, 11, 1), new Date(year, 2, 0)]
    : qq === 2 ? [new Date(year, 2, 1), new Date(year, 5, 0)]
    : qq === 3 ? [new Date(year, 5, 1), new Date(year, 8, 0)]
    : [new Date(year, 8, 1), new Date(year, 11, 0)]);
  if (tipo === 'trimestral') { const [a, b] = q(n); return { desde: ymd(a), hasta: ymd(b) }; }
  const [a] = q(n === 1 ? 1 : 3);
  const [, b] = q(n === 1 ? 2 : 4);
  return { desde: ymd(a), hasta: ymd(b) };
}
