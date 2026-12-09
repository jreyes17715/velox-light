import { Router, Response } from 'express';
import { authenticateJWT } from '../middleware/auth';
import { prisma } from '../utils/prisma';
import { AuthRequest } from '../types';
import { tieneModulo } from '../utils/permissions';

const router = Router();

// ============================================================================
// REPORTERIA POR PERIODO (pedido Padrino 12-oct-2026): la directora consulta
// la produccion propia y la de sus consultoras por mes, trimestre, semestre o
// año, comparada contra el periodo anterior.
//
// Periodos (año Mary Kay `Y` = Dic(Y-1) .. Nov(Y), igual que Consultoras Estrella):
//   mensual    -> mes calendario (year + n=1..12)
//   trimestral -> T1 Dic-Feb, T2 Mar-May, T3 Jun-Ago, T4 Sep-Nov (n=1..4)
//   semestral  -> S1 = T1+T2 (Dic-May), S2 = T3+T4 (Jun-Nov)      (n=1..2)
//   anual      -> Dic(Y-1) .. Nov(Y)
//
// Produccion: misma regla del resto de la app -- Sale.amount (Seccion 1, bruta
// con ITBIS) del mes, menos notas de credito activas (cancelled:false,
// excluidoManual:false) del mismo mes, por persona; Neta = Bruta / 1.18.
// "Unidad" = la directora + sus consultoras (supervisorId = directora).
// Solo lectura: no toca el motor de comisiones.
// ============================================================================

const ITBIS = 1.18;
const MONTHS_FULL  = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const MONTHS_SHORT = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];

export type Tipo = 'mensual' | 'trimestral' | 'semestral' | 'anual';
type YM = { y: number; m: number }; // m: 0..11

const monthKey = (y: number, m: number) => `${y}-${String(m + 1).padStart(2, '0')}`;

function quarterMonths(mkYear: number, q: number): YM[] {
  if (q === 1) return [{ y: mkYear - 1, m: 11 }, { y: mkYear, m: 0 }, { y: mkYear, m: 1 }];
  const start = (q - 1) * 3 - 1; // q2 -> 2 (Mar), q3 -> 5 (Jun), q4 -> 8 (Sep)
  return [0, 1, 2].map(i => ({ y: mkYear, m: start + i }));
}

interface Periodo { tipo: Tipo; year: number; n: number; label: string; months: YM[]; }

export function buildPeriodo(tipo: Tipo, year: number, n: number): Periodo {
  if (tipo === 'mensual') {
    return { tipo, year, n, label: `${MONTHS_FULL[n - 1]} ${year}`, months: [{ y: year, m: n - 1 }] };
  }
  if (tipo === 'trimestral') {
    const labels = [
      `T1 ${year} (Dic ${year - 1} - Feb ${year})`, `T2 ${year} (Mar - May)`,
      `T3 ${year} (Jun - Ago)`, `T4 ${year} (Sep - Nov)`,
    ];
    return { tipo, year, n, label: labels[n - 1], months: quarterMonths(year, n) };
  }
  if (tipo === 'semestral') {
    const months = n === 1 ? [...quarterMonths(year, 1), ...quarterMonths(year, 2)] : [...quarterMonths(year, 3), ...quarterMonths(year, 4)];
    const label = n === 1 ? `S1 ${year} (Dic ${year - 1} - May ${year})` : `S2 ${year} (Jun - Nov ${year})`;
    return { tipo, year, n, label, months };
  }
  const months = [1, 2, 3, 4].flatMap(q => quarterMonths(year, q));
  return { tipo, year, n: 1, label: `Año Mary Kay ${year} (Dic ${year - 1} - Nov ${year})`, months };
}

function previousPeriodo(p: Periodo): Periodo {
  if (p.tipo === 'mensual')    return p.n > 1 ? buildPeriodo('mensual', p.year, p.n - 1) : buildPeriodo('mensual', p.year - 1, 12);
  if (p.tipo === 'trimestral') return p.n > 1 ? buildPeriodo('trimestral', p.year, p.n - 1) : buildPeriodo('trimestral', p.year - 1, 4);
  if (p.tipo === 'semestral')  return p.n > 1 ? buildPeriodo('semestral', p.year, 1) : buildPeriodo('semestral', p.year - 1, 2);
  return buildPeriodo('anual', p.year - 1, 1);
}

export function periodoBounds(p: Periodo): { start: Date; end: Date } {
  const first = p.months[0];
  const last  = p.months[p.months.length - 1];
  return { start: new Date(first.y, first.m, 1), end: new Date(last.y, last.m + 1, 1) };
}

const pctChange = (actual: number, anterior: number): number | null =>
  anterior > 0 ? Math.round(((actual - anterior) / anterior) * 1000) / 10 : null;

// GET /api/reportes?tipo=trimestral&year=2026&n=4[&directoraId=<id>]
router.get('/', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;

    const tipo = String(req.query.tipo ?? 'mensual') as Tipo;
    if (!['mensual', 'trimestral', 'semestral', 'anual'].includes(tipo)) {
      res.status(400).json({ error: 'tipo invalido (mensual, trimestral, semestral, anual)' });
      return;
    }
    const year = parseInt(String(req.query.year ?? ''), 10);
    const nowYear = new Date().getFullYear();
    if (!year || year < 2020 || year > nowYear + 1) {
      res.status(400).json({ error: 'year invalido' });
      return;
    }
    const maxN = tipo === 'mensual' ? 12 : tipo === 'trimestral' ? 4 : tipo === 'semestral' ? 2 : 1;
    const n = tipo === 'anual' ? 1 : parseInt(String(req.query.n ?? ''), 10);
    if (!n || n < 1 || n > maxN) {
      res.status(400).json({ error: `n invalido para ${tipo} (1-${maxN})` });
      return;
    }

    // Directora objetivo: ella misma, o (Super Admin) la que indique directoraId
    let dir: { id: string; sapUserId: string; name: string; unitName: string | null };
    const directoraId = req.query.directoraId ? String(req.query.directoraId) : null;
    const veComoAdmin = tieneModulo(user as never, ['reportes']); // Super Admin o empleado con permiso (solo lectura)
    if (veComoAdmin && directoraId) {
      const t = await prisma.user.findUnique({
        where: { id: directoraId },
        select: { id: true, sapUserId: true, name: true, unitName: true, role: true },
      });
      if (!t || t.role !== 'directora') {
        res.status(404).json({ error: 'Directora no encontrada' });
        return;
      }
      dir = t;
    } else if (user.role === 'directora') {
      dir = { id: user.id, sapUserId: user.sapUserId, name: user.name, unitName: user.unitName };
    } else if (veComoAdmin) {
      res.status(400).json({ error: 'directoraId requerido' });
      return;
    } else {
      res.status(403).json({ error: 'Reportes por periodo es exclusivo para Directoras' });
      return;
    }

    const miembros = await prisma.user.findMany({
      where: { supervisorId: dir.id, id: { not: dir.id } },
      select: { id: true, sapUserId: true, name: true, role: true, status: true },
      orderBy: { name: 'asc' },
    });
    const sapIds = [dir.sapUserId, ...miembros.map(m => m.sapUserId)];

    const cur  = buildPeriodo(tipo, year, n);
    // Periodo de comparacion: por defecto el inmediatamente anterior; el cliente puede pedir
    // otro del MISMO tipo con cmpYear/cmpN (ej. S1 2025 contra S2 2026).
    const cmpYear = parseInt(String(req.query.cmpYear ?? ''), 10);
    const cmpNraw = parseInt(String(req.query.cmpN ?? ''), 10);
    const cmpN = tipo === 'anual' ? 1 : cmpNraw;
    const cmpValido = Number.isInteger(cmpYear) && cmpYear >= 2020 && cmpYear <= 2100 && Number.isInteger(cmpN) && cmpN >= 1 && cmpN <= maxN;
    const prev = cmpValido ? buildPeriodo(tipo, cmpYear, cmpN) : previousPeriodo(cur);
    const curB = periodoBounds(cur);
    const prvB = periodoBounds(prev);
    // Periodos del grafico "Evolucion por periodo" (pedido Padrino 11-nov-2026):
    // trimestral -> los 4 trimestres del año (8 barras: cada uno vs el anterior),
    // semestral -> los 2 semestres (4 barras), anual y mensual -> 1 par (2 barras).
    // Solo periodos ya iniciados (el seleccionado siempre se incluye).
    const hoyMs = Date.now();
    let periodosGrafico: Periodo[] = tipo === 'trimestral' ? [1, 2, 3, 4].map(i => buildPeriodo('trimestral', year, i))
      : tipo === 'semestral' ? [1, 2].map(i => buildPeriodo('semestral', year, i))
      : [cur];
    periodosGrafico = periodosGrafico.filter(p => p.tipo === cur.tipo && p.n === cur.n || periodoBounds(p).start.getTime() <= hoyMs);
    const grafBounds = periodosGrafico.flatMap(p => [periodoBounds(p), periodoBounds(previousPeriodo(p))]);
    const start = new Date(Math.min(prvB.start.getTime(), curB.start.getTime(), ...grafBounds.map(b => b.start.getTime())));
    const end   = new Date(Math.max(prvB.end.getTime(),   curB.end.getTime(),   ...grafBounds.map(b => b.end.getTime())));

    const [sales, creditNotes] = await Promise.all([
      prisma.sale.findMany({
        where: { userId: { in: sapIds }, saleDate: { gte: start, lt: end }, status: { not: 'cancelled' } },
        select: { userId: true, saleDate: true, amount: true },
      }),
      prisma.creditNote.findMany({
        where: { userId: { in: sapIds }, docDate: { gte: start, lt: end }, cancelled: false, excluidoManual: false },
        select: { userId: true, docDate: true, amount: true },
      }),
    ]);

    // userId -> "YYYY-MM" -> monto neto de NC; y conteo de pedidos por mes
    const monto   = new Map<string, Map<string, number>>();
    const pedidos = new Map<string, Map<string, number>>();
    const bump = (m: Map<string, Map<string, number>>, uid: string, k: string, d: number) => {
      if (!m.has(uid)) m.set(uid, new Map());
      const inner = m.get(uid)!;
      inner.set(k, (inner.get(k) ?? 0) + d);
    };
    for (const s of sales) {
      const k = monthKey(s.saleDate.getFullYear(), s.saleDate.getMonth());
      bump(monto, s.userId, k, Number(s.amount));
      bump(pedidos, s.userId, k, 1);
    }
    for (const c of creditNotes) {
      bump(monto, c.userId, monthKey(c.docDate.getFullYear(), c.docDate.getMonth()), -Number(c.amount));
    }

    const sumPeriodo = (m: Map<string, Map<string, number>>, uid: string, p: Periodo) => {
      const inner = m.get(uid);
      return inner ? p.months.reduce((s, ym) => s + (inner.get(monthKey(ym.y, ym.m)) ?? 0), 0) : 0;
    };
    const brutaDe = (uid: string, p: Periodo) => Math.max(0, sumPeriodo(monto, uid, p));

    const resumenDe = (p: Periodo) => {
      const propiaBruta = brutaDe(dir.sapUserId, p);
      const miembrosBruta = miembros.map(m => brutaDe(m.sapUserId, p));
      const unidadBruta = propiaBruta + miembrosBruta.reduce((s, v) => s + v, 0);
      const pedidosTotal = sapIds.reduce((s, id) => s + sumPeriodo(pedidos, id, p), 0);
      return {
        propiaBruta: Math.round(propiaBruta),
        propiaNeta:  Math.round(propiaBruta / ITBIS),
        unidadBruta: Math.round(unidadBruta),
        unidadNeta:  Math.round(unidadBruta / ITBIS),
        pedidos: pedidosTotal,
        consultorasActivas: miembrosBruta.filter(v => v > 0).length,
        consultorasTotal: miembros.length,
      };
    };
    const actual = resumenDe(cur);
    const anterior = resumenDe(prev);

    const unidadBrutaDe = (p: Periodo) => Math.round(sapIds.reduce((s, id) => s + brutaDe(id, p), 0));
    const comparativo = periodosGrafico.map(p => {
      const pp = previousPeriodo(p);
      return {
        n: p.n, label: p.label, labelAnterior: pp.label,
        seleccionado: p.tipo === cur.tipo && p.n === cur.n && p.year === cur.year,
        actual: unidadBrutaDe(p), anterior: unidadBrutaDe(pp),
      };
    });

    // Meta de unidad (UnitTarget) de cada mes del periodo, para la linea "Meta" del grafico
    const metasUnidad = await prisma.unitTarget.findMany({
      where: { directoraId: dir.sapUserId, OR: cur.months.map(ym => ({ year: ym.y, month: ym.m + 1 })) },
      select: { month: true, year: true, targetAmount: true },
    });
    const metaDe = (y: number, m0: number) => {
      const t = metasUnidad.find(x => x.year === y && x.month === m0 + 1);
      return t ? Math.round(Number(t.targetAmount)) : null;
    };

    // Serie mes a mes dentro del periodo, con el mes equivalente del periodo anterior
    const serie = cur.months.map((ym, i) => {
      const k = monthKey(ym.y, ym.m);
      const pYm = prev.months[i];
      const kPrev = pYm ? monthKey(pYm.y, pYm.m) : null;
      const bruta = (id: string, key: string | null) => key ? Math.max(0, monto.get(id)?.get(key) ?? 0) : 0;
      // Unidad del mes = suma de la bruta (>=0) de cada persona ese mes
      const unidad = sapIds.reduce((s, id) => s + bruta(id, k), 0);
      const unidadPrev = sapIds.reduce((s, id) => s + bruta(id, kPrev), 0);
      return {
        key: k,
        mes: `${MONTHS_SHORT[ym.m]} ${ym.y}`,
        mesAnterior: pYm ? `${MONTHS_SHORT[pYm.m]} ${pYm.y}` : null,
        meta: metaDe(ym.y, ym.m),
        propia: Math.round(bruta(dir.sapUserId, k)),
        unidad: Math.round(unidad),
        unidadAnterior: Math.round(unidadPrev),
      };
    });

    const filaDe = (id: string, sapUserId: string, name: string, role: string, status: string | null, esPropia: boolean) => {
      const bruta = brutaDe(sapUserId, cur);
      const brutaPrev = brutaDe(sapUserId, prev);
      return {
        id, sapUserId, name, role, status, esPropia,
        bruta: Math.round(bruta),
        neta: Math.round(bruta / ITBIS),
        pedidos: sumPeriodo(pedidos, sapUserId, cur),
        brutaAnterior: Math.round(brutaPrev),
        variacionPct: pctChange(bruta, brutaPrev),
      };
    };
    const filas = [
      filaDe(dir.id, dir.sapUserId, dir.name, 'directora', null, true),
      ...miembros.map(m => filaDe(m.id, m.sapUserId, m.name, m.role, m.status ?? null, false)),
    ].sort((a, b) => b.bruta - a.bruta);

    res.json({
      tipo,
      periodo:  { label: cur.label,  year: cur.year,  n: cur.n,  desde: curB.start.toISOString().slice(0, 10), hasta: new Date(curB.end.getTime() - 86400000).toISOString().slice(0, 10) },
      anterior: { label: prev.label, year: prev.year, n: prev.n },
      directora: { id: dir.id, sapUserId: dir.sapUserId, name: dir.name, unitName: dir.unitName },
      resumen: {
        actual,
        anterior,
        variacion: {
          propia: pctChange(actual.propiaBruta, anterior.propiaBruta),
          unidad: pctChange(actual.unidadBruta, anterior.unidadBruta),
          pedidos: pctChange(actual.pedidos, anterior.pedidos),
        },
      },
      serie,
      comparativo,
      consultoras: filas,
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

export default router;
