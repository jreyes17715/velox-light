import { Decimal } from '@prisma/client/runtime/library';
import { prisma } from '../utils/prisma';
import { logger } from '../utils/logger';

// ─── Constantes ──────────────────────────────────────────────────────────────

const ITBIS = 1.18; // IVA dominicano 18%

// Tipo A — Comisión por Producción de Unidad
// Base: Compra Neta (Bruta / 1.18) de toda la unidad en el mes
const UNIT_TIERS = [
  { min: 550_000, rate: 0.14 },
  { min: 450_000, rate: 0.08 },
  { min: 1,       rate: 0.06 },
];

// Tipo B — Comisión por Unidades Descendientes
// Base: Compra Neta de cada unidad descendiente. Umbrales oficiales confirmados
// 23-sep-2026 via folleto "Trayectoria Profesional y Compensaciones" (Distribuidora,
// ed. dic-2025), pagina 17 "Ganancias de Directoras Descendientes":
//   1-2 directoras 1era linea -> 3%
//   3-4 directoras 1era linea -> 4%
//   5-7 directoras 1era linea -> 4.5% (1era linea) + 0.5% (2da linea)
//   8+  directoras 1era linea -> 4.5% (1era linea) + 1%   (2da linea)
// El % de 1era linea se paga sobre la produccion de CADA unidad descendiente
// directa; el % de 2da linea se paga sobre la produccion de las unidades de
// las directoras descendientes DE ESAS descendientes (nietas). El conteo que
// determina el tier es siempre la cantidad de descendientes de 1era linea.
const DESCENDANT_TIERS_1RA = [
  { min: 5, rate: 0.045 }, // cubre 5-7 y 8+ (mismo % en 1era linea para ambos)
  { min: 3, rate: 0.04  },
  { min: 1, rate: 0.03  },
];
const DESCENDANT_TIERS_2DA = [
  { min: 8, rate: 0.01  },
  { min: 5, rate: 0.005 },
];

// Tipo C — Comisión por Asociadas Personales (Iniciadora)
// Base: Compra Neta de reclutas con al menos 1 compra en el período (proxy de "activa")
// Umbrales oficiales confirmados 23-sep-2026 via folleto (paginas 6-9):
//   1-2 activas -> 2%   3-4 activas -> 4%   5+ activas -> 6% base
// A partir de 5 activas (tanto "Lider de Equipo" 5-7 como "Lider de Equipo
// Elite" 8+) la tasa SUBE a 8% solo si se cumple, en el mismo mes, la
// condicion de "pedido calificado": la propia persona ordena >= RD$60,000
// (Bruta) Y al menos 5 de sus asociadas ordenan >= RD$20,000 (Bruta) cada
// una. Sin cumplir eso, se queda en 6% aunque tenga 8+ activas -- por eso
// NO hay un tier separado para 8+, es la misma base que 5-7.
const INICIADORA_TIERS = [
  { min: 5,  rate: 0.06 },
  { min: 3,  rate: 0.04 },
  { min: 1,  rate: 0.02 },
];
const PEDIDO_CALIFICADO_PROPIO   = 60_000; // Bruta, propio, mismo mes
const PEDIDO_CALIFICADO_RECLUTA  = 20_000; // Bruta, por recluta, mismo mes
const PEDIDO_CALIFICADO_MIN_RECLUTAS = 5;  // cantidad de reclutas que deben cumplir el monto de arriba
const TASA_INICIADORA_CALIFICADA = 0.08;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function toNumber(d: Decimal | number): number {
  return typeof d === 'number' ? d : Number(d.toString());
}

function getRate(tiers: { min: number; rate: number }[], value: number): number {
  for (const tier of tiers) {
    if (value >= tier.min) return tier.rate;
  }
  return 0;
}

/** Rango de fechas para un mes dado */
function monthRange(month: number, year: number): { gte: Date; lt: Date } {
  const gte = new Date(year, month - 1, 1);
  const lt  = new Date(year, month, 1);
  return { gte, lt };
}

/** Suma de ventas (brutas) de un usuario en el período, excluyendo canceladas */
async function getUserGrossSales(sapUserId: string, month: number, year: number): Promise<number> {
  const range = monthRange(month, year);
  const result = await prisma.sale.aggregate({
    where: {
      userId: sapUserId,
      saleDate: range,
      status: { not: 'cancelled' },
    },
    _sum: { amount: true },
  });
  return toNumber(result._sum.amount ?? 0);
}

// ─── Tipo A: Producción de Unidad ────────────────────────────────────────────

export interface TipoAResult {
  compraBruta: number;
  compraNeta: number;
  rate: number;
  comision: number;
  consultoras: { name: string; sapUserId: string; ventas: number }[];
}

export async function calcTipoA(
  userId: string,
  month: number,
  year: number,
): Promise<TipoAResult> {
  // Obtener todas las consultoras de la unidad (subordinadas directas)
  const subordinates = await prisma.user.findMany({
    where: { supervisorId: userId },
    select: { id: true, sapUserId: true, name: true },
  });

  // Incluir a la propia directora si también compra
  const directora = await prisma.user.findUnique({
    where: { id: userId },
    select: { sapUserId: true, name: true },
  });

  const members = directora
    ? [{ id: userId, sapUserId: directora.sapUserId, name: directora.name }, ...subordinates]
    : subordinates;

  const range = monthRange(month, year);

  // Ventas brutas por miembro
  const detalle: { name: string; sapUserId: string; ventas: number }[] = [];
  let totalBruto = 0;

  for (const m of members) {
    const result = await prisma.sale.aggregate({
      where: { userId: m.sapUserId, saleDate: range, status: { not: 'cancelled' } },
      _sum: { amount: true },
    });
    const ventas = toNumber(result._sum.amount ?? 0);
    if (ventas > 0) detalle.push({ name: m.name, sapUserId: m.sapUserId, ventas });
    totalBruto += ventas;
  }

  const compraNeta = totalBruto / ITBIS;
  const rate = getRate(UNIT_TIERS, totalBruto); // tier se determina por Bruta, comisión se paga sobre Neta
  const comision = compraNeta * rate;

  return { compraBruta: totalBruto, compraNeta, rate, comision, consultoras: detalle };
}

// ─── Tipo B: Unidades Descendientes ──────────────────────────────────────────

export interface TipoBUnit {
  unitName: string;
  directoraName: string;
  directoraSapUserId: string;
  compraBruta: number;
  compraNeta: number;
  comision: number;
  linea: 1 | 2;
}

export interface TipoBResult {
  rate: number;       // % de 1era linea
  rate2: number;       // % de 2da linea (0 si no aplica, <5 descendientes)
  totalComision: number;
  descendantCount: number; // cantidad de directoras descendientes de 1era linea (define el tier)
  unidades: TipoBUnit[];
}

/** Suma la produccion Bruta de una directora + sus subordinadas (su unidad completa) en el rango dado. */
async function unitGrossSales(directoraId: string, directoraSapUserId: string, range: { gte: Date; lt: Date }): Promise<number> {
  const subIds = await prisma.user.findMany({
    where: { supervisorId: directoraId },
    select: { sapUserId: true },
  });
  const allSapIds = [directoraSapUserId, ...subIds.map(s => s.sapUserId)];
  const result = await prisma.sale.aggregate({
    where: { userId: { in: allSapIds }, saleDate: range, status: { not: 'cancelled' } },
    _sum: { amount: true },
  });
  return toNumber(result._sum.amount ?? 0);
}

export async function calcTipoB(
  userId: string,
  month: number,
  year: number,
): Promise<TipoBResult> {
  // Directoras descendientes DIRECTAS -- 1era linea (supervisorId = este userId Y son directoras)
  const descendantDirectoras = await prisma.user.findMany({
    where: { supervisorId: userId, role: 'directora' },
    select: { id: true, sapUserId: true, name: true, unitName: true },
  });

  if (descendantDirectoras.length === 0) {
    return { rate: 0, rate2: 0, totalComision: 0, descendantCount: 0, unidades: [] };
  }

  const descendantCount = descendantDirectoras.length;
  const rate  = getRate(DESCENDANT_TIERS_1RA, descendantCount);
  const rate2 = getRate(DESCENDANT_TIERS_2DA, descendantCount);
  const range = monthRange(month, year);
  const unidades: TipoBUnit[] = [];
  let totalComision = 0;

  for (const dir of descendantDirectoras) {
    const compraBruta = await unitGrossSales(dir.id, dir.sapUserId, range);
    const compraNeta = compraBruta / ITBIS;
    const comision = compraNeta * rate;
    totalComision += comision;

    unidades.push({
      unitName: dir.unitName ?? dir.name,
      directoraName: dir.name,
      directoraSapUserId: dir.sapUserId,
      compraBruta,
      compraNeta,
      comision,
      linea: 1,
    });

    // 2da linea: directoras descendientes DE esta descendiente ("nietas" de userId).
    // Solo aplica si el tier de descendantCount desbloquea comision de 2da linea (5+).
    if (rate2 > 0) {
      const nietas = await prisma.user.findMany({
        where: { supervisorId: dir.id, role: 'directora' },
        select: { id: true, sapUserId: true, name: true, unitName: true },
      });
      for (const nieta of nietas) {
        const compraBruta2 = await unitGrossSales(nieta.id, nieta.sapUserId, range);
        const compraNeta2 = compraBruta2 / ITBIS;
        const comision2 = compraNeta2 * rate2;
        totalComision += comision2;

        unidades.push({
          unitName: nieta.unitName ?? nieta.name,
          directoraName: nieta.name,
          directoraSapUserId: nieta.sapUserId,
          compraBruta: compraBruta2,
          compraNeta: compraNeta2,
          comision: comision2,
          linea: 2,
        });
      }
    }
  }

  return { rate, rate2, totalComision, descendantCount, unidades };
}

// ─── Tipo C: Asociadas Personales (Iniciadora) ───────────────────────────────

export interface TipoCRecluta {
  name: string;
  sapUserId: string;
  compraBruta: number;
  compraNeta: number;
  activa: boolean; // tiene al menos 1 compra en el período
}

export interface TipoCResult {
  rate: number;
  totalComision: number;
  totalReclutas: number;
  reclutasActivas: number;
  reclutas: TipoCRecluta[];
  // Info del "pedido calificado" que sube la tasa de 6% a 8% (solo relevante con 5+ activas)
  calificada8: boolean;
  pedidoPropio: number;          // compra Bruta propia del mes
  reclutasConPedidoMinimo: number; // cuantas reclutas llegaron a RD$20,000 Bruta este mes
}

export async function calcTipoC(
  userId: string,
  month: number,
  year: number,
): Promise<TipoCResult> {
  const persona = await prisma.user.findUnique({ where: { id: userId }, select: { sapUserId: true } });

  // Reclutas personales directas (inciadoraId = este userId)
  const reclutas = await prisma.user.findMany({
    where: { inciadoraId: userId },
    select: { sapUserId: true, name: true },
  });

  if (reclutas.length === 0) {
    return {
      rate: 0, totalComision: 0, totalReclutas: 0, reclutasActivas: 0, reclutas: [],
      calificada8: false, pedidoPropio: 0, reclutasConPedidoMinimo: 0,
    };
  }

  const range = monthRange(month, year);
  const detalle: TipoCRecluta[] = [];
  let reclutasActivas = 0;
  let reclutasConPedidoMinimo = 0;

  for (const r of reclutas) {
    const result = await prisma.sale.aggregate({
      where: { userId: r.sapUserId, saleDate: range, status: { not: 'cancelled' } },
      _sum: { amount: true },
    });
    const compraBruta = toNumber(result._sum.amount ?? 0);
    const activa = compraBruta > 0;
    if (activa) reclutasActivas++;
    if (compraBruta >= PEDIDO_CALIFICADO_RECLUTA) reclutasConPedidoMinimo++;
    detalle.push({
      name: r.name,
      sapUserId: r.sapUserId,
      compraBruta,
      compraNeta: compraBruta / ITBIS,
      activa,
    });
  }

  // Tasa base segun reclutas activas (proxy: compraron en el mes)
  let rate = getRate(INICIADORA_TIERS, reclutasActivas);

  // A partir de 5 activas, sube a 8% solo si cumple el "pedido calificado"
  // (propio >= 60k Bruta Y 5+ reclutas con >= 20k Bruta cada una este mes).
  const pedidoPropio = persona ? await getUserGrossSales(persona.sapUserId, month, year) : 0;
  const calificada8 = reclutasActivas >= 5
    && pedidoPropio >= PEDIDO_CALIFICADO_PROPIO
    && reclutasConPedidoMinimo >= PEDIDO_CALIFICADO_MIN_RECLUTAS;
  if (calificada8) rate = TASA_INICIADORA_CALIFICADA;

  // Comisión sobre Compra Neta TOTAL de todas las reclutas (activas e inactivas)
  const totalNeta = detalle.reduce((sum, r) => sum + r.compraNeta, 0);
  const totalComision = totalNeta * rate;

  return {
    rate,
    totalComision,
    totalReclutas: reclutas.length,
    reclutasActivas,
    reclutas: detalle,
    calificada8,
    pedidoPropio,
    reclutasConPedidoMinimo,
  };
}

// ─── Resultado completo ───────────────────────────────────────────────────────

export interface CommissionResult {
  userId: string;
  month: number;
  year: number;
  tipoA: TipoAResult;
  tipoB: TipoBResult;
  tipoC: TipoCResult;
  totalComision: number;
}

export async function calcCommissions(
  userId: string,
  month: number,
  year: number,
): Promise<CommissionResult> {
  logger.info(`COMMISSIONS: calculando para userId=${userId} mes=${month}/${year}`);

  const [tipoA, tipoB, tipoC] = await Promise.all([
    calcTipoA(userId, month, year),
    calcTipoB(userId, month, year),
    calcTipoC(userId, month, year),
  ]);

  const totalComision = tipoA.comision + tipoB.totalComision + tipoC.totalComision;

  return { userId, month, year, tipoA, tipoB, tipoC, totalComision };
}
