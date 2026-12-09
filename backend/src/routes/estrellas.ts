import { Router, Response } from 'express';
import { authenticateJWT } from '../middleware/auth';
import { prisma } from '../utils/prisma';
import { AuthRequest } from '../types';
import { requireModulo } from '../utils/permissions';
import { getEstrellasConfig, saveEstrellasConfig, NivelEstrella, PremioNivel } from '../utils/estrellasConfig';

const router = Router();

// ============================================================================
// MODULO "CONSULTORAS ESTRELLA" -- niveles trimestrales por compra INDIVIDUAL
// (no de unidad, a diferencia de Llave Rosa) de cada consultora/directora,
// segun el reglamento entregado por Padrino (08-sep-2026).
//
// Reglas confirmadas:
//   - Base de calculo: compra BRUTA de Seccion 1 de la persona, ella sola --
//     no de su unidad completa (a diferencia de Llave Rosa, donde tambien es
//     Bruta pero de unidad completa). CORREGIDO 23-sep-2026: se paso de Neta
//     a Bruta y se ajustaron los 6 umbrales para que coincidan EXACTO con el
//     folleto oficial "Trayectoria Profesional y Compensaciones" (edicion
//     dic-2025) de la Distribuidora -- pagina 2, "Programa Consultora
//     Estrella". Los umbrales anteriores (Neta, 720k-2.5M) no venian de ese
//     folleto y quedaron reemplazados.
//   - El "trimestre" NO es el trimestre calendario normal -- es el trimestre
//     fijo de estrellas de Mary Kay:
//       T1: 1 Dic - 28/29 Feb   T2: 1 Mar - 31 May
//       T3: 1 Jun - 31 Ago      T4: 1 Sep - 30 Nov
//     El "año Mary Kay" agrupa T1(Dic del año anterior-Feb) .. T4(Sep-Nov) de
//     un mismo año calendario Y (T1 empieza en diciembre del año Y-1).
//   - Niveles (por compra Bruta del trimestre): Zafiro, Rubi, Diamante,
//     Esmeralda, Perla, Perla Plus (umbrales en NIVELES_ESTRELLA abajo).
//   - "Estrellas Constantes": 5to bono si la persona alcanza y mantiene
//     CUALQUIER nivel Estrella los 4 trimestres del mismo año Mary Kay.
//   - "Directoras Estrellas": bono de UNIDAD (no individual) -- si 5+ de las
//     consultoras de la unidad de una directora (incluida ella misma)
//     alcanzan cualquier nivel Estrella en el mismo trimestre, la directora
//     recibe un bono base, mas un bono adicional por cada estrella extra
//     sobre 5. Montos configurables por Super Admin (ver estrellasConfig.ts).
//
// Igual que Llave Rosa: NO hay tabla de inscripcion/nivel en el schema
// todavia -- todo se infiere del historial real de Sale/CreditNote. Los
// premios (monto, descripcion, imagen) SI son reales y administrables desde
// ahora (GET/PUT /config, guardados en backend/data/estrellasConfig.json).
// ============================================================================

const ITBIS = 1.18;

export const NIVELES_ESTRELLA: { key: NivelEstrella; nombre: string; minBruta: number }[] = [
  { key: 'zafiro',    nombre: 'Zafiro',     minBruta: 180_000 },
  { key: 'rubi',      nombre: 'Rubí',       minBruta: 240_000 },
  { key: 'diamante',  nombre: 'Diamante',   minBruta: 300_000 },
  { key: 'esmeralda', nombre: 'Esmeralda',  minBruta: 360_000 },
  { key: 'perla',     nombre: 'Perla',      minBruta: 480_000 },
  { key: 'perlaPlus', nombre: 'Perla Plus', minBruta: 600_000 },
];

export function nombreNivel(key: NivelEstrella | null): string | null {
  if (!key) return null;
  return NIVELES_ESTRELLA.find(n => n.key === key)?.nombre ?? null;
}

// Nivel mas alto alcanzado con esa compra BRUTA, o null si no llega ni a Zafiro.
export function classifyNivel(bruta: number): NivelEstrella | null {
  let result: NivelEstrella | null = null;
  for (const n of NIVELES_ESTRELLA) {
    if (bruta >= n.minBruta) result = n.key;
  }
  return result;
}

// Siguiente nivel a alcanzar y cuanto falta, o null si ya esta en Perla Plus (el maximo).
function siguienteNivel(bruta: number): { key: NivelEstrella; nombre: string; faltante: number } | null {
  for (const n of NIVELES_ESTRELLA) {
    if (bruta < n.minBruta) return { key: n.key, nombre: n.nombre, faltante: Math.round(n.minBruta - bruta) };
  }
  return null;
}

function monthKey(y: number, mZeroBased: number): string {
  return `${y}-${String(mZeroBased + 1).padStart(2, '0')}`;
}

export type QuarterIdx = 1 | 2 | 3 | 4;

// Los 3 "YYYY-MM" que componen un trimestre fijo de estrellas del año Mary Kay `mkYear`.
function mkQuarterMonthKeys(mkYear: number, q: QuarterIdx): string[] {
  if (q === 1) return [monthKey(mkYear - 1, 11), monthKey(mkYear, 0), monthKey(mkYear, 1)]; // Dic(Y-1), Ene, Feb
  if (q === 2) return [monthKey(mkYear, 2), monthKey(mkYear, 3), monthKey(mkYear, 4)];       // Mar, Abr, May
  if (q === 3) return [monthKey(mkYear, 5), monthKey(mkYear, 6), monthKey(mkYear, 7)];       // Jun, Jul, Ago
  return [monthKey(mkYear, 8), monthKey(mkYear, 9), monthKey(mkYear, 10)];                   // Sep, Oct, Nov
}

export function mkQuarterBounds(mkYear: number, q: QuarterIdx): { start: Date; end: Date } {
  if (q === 1) return { start: new Date(mkYear - 1, 11, 1), end: new Date(mkYear, 2, 1) };
  if (q === 2) return { start: new Date(mkYear, 2, 1), end: new Date(mkYear, 5, 1) };
  if (q === 3) return { start: new Date(mkYear, 5, 1), end: new Date(mkYear, 8, 1) };
  return { start: new Date(mkYear, 8, 1), end: new Date(mkYear, 11, 1) };
}

export function mkQuarterLabel(mkYear: number, q: QuarterIdx): string {
  if (q === 1) return `T1 ${mkYear} (Dic ${mkYear - 1} - Feb ${mkYear})`;
  if (q === 2) return `T2 ${mkYear} (Mar - May)`;
  if (q === 3) return `T3 ${mkYear} (Jun - Ago)`;
  return `T4 ${mkYear} (Sep - Nov)`;
}

// Dada una fecha cualquiera, en que trimestre fijo de estrellas (y de que año
// Mary Kay) cae. Diciembre pertenece al T1 del año Mary Kay SIGUIENTE.
export function getCurrentMkQuarter(date: Date): { mkYear: number; q: QuarterIdx } {
  const m = date.getMonth(); // 0=Ene ... 11=Dic
  if (m === 11) return { mkYear: date.getFullYear() + 1, q: 1 };
  if (m <= 1) return { mkYear: date.getFullYear(), q: 1 };       // Ene, Feb
  if (m <= 4) return { mkYear: date.getFullYear(), q: 2 };       // Mar-May
  if (m <= 7) return { mkYear: date.getFullYear(), q: 3 };       // Jun-Ago
  return { mkYear: date.getFullYear(), q: 4 };                   // Sep-Nov
}

// ─── Acceso a datos: produccion real (Sale - CreditNote), por persona, mes a mes ──

export async function buildMonthBruta(sapIds: string[], start: Date, endExclusive: Date): Promise<Map<string, Map<string, number>>> {
  // Retorna sapUserId -> "YYYY-MM" -> monto BRUTO (sin dividir ITBIS todavia).
  const [sales, creditNotes] = await Promise.all([
    prisma.sale.findMany({
      where: { userId: { in: sapIds }, saleDate: { gte: start, lt: endExclusive }, status: { not: 'cancelled' } },
      select: { userId: true, saleDate: true, amount: true },
    }),
    prisma.creditNote.findMany({
      where: { userId: { in: sapIds }, docDate: { gte: start, lt: endExclusive }, cancelled: false, excluidoManual: false },
      select: { userId: true, docDate: true, amount: true },
    }),
  ]);

  const byUserMonth = new Map<string, Map<string, number>>();
  const add = (userId: string, k: string, delta: number) => {
    if (!byUserMonth.has(userId)) byUserMonth.set(userId, new Map());
    const inner = byUserMonth.get(userId)!;
    inner.set(k, (inner.get(k) ?? 0) + delta);
  };
  for (const s of sales) add(s.userId, monthKey(s.saleDate.getFullYear(), s.saleDate.getMonth()), Number(s.amount));
  for (const c of creditNotes) add(c.userId, monthKey(c.docDate.getFullYear(), c.docDate.getMonth()), -Number(c.amount));

  return byUserMonth;
}

export function sumQuarterBruta(monthMap: Map<string, number> | undefined, mkYear: number, q: QuarterIdx): number {
  if (!monthMap) return 0;
  const keys = mkQuarterMonthKeys(mkYear, q);
  return Math.max(0, keys.reduce((s, k) => s + (monthMap.get(k) ?? 0), 0));
}

interface TrimestreInfo {
  q: QuarterIdx;
  label: string;
  bruta: number;
  neta: number;
  nivel: NivelEstrella | null;
  nivelNombre: string | null;
  estado: 'completado_cumplido' | 'completado_incumplido' | 'en_curso';
}

function buildTrimestresAnio(monthMap: Map<string, number> | undefined, mkYear: number, now: Date): TrimestreInfo[] {
  const out: TrimestreInfo[] = [];
  for (const q of [1, 2, 3, 4] as QuarterIdx[]) {
    const bruta = sumQuarterBruta(monthMap, mkYear, q);
    const neta = bruta / ITBIS; // solo informativo -- la clasificacion de nivel usa Bruta
    const nivel = classifyNivel(bruta);
    const { end } = mkQuarterBounds(mkYear, q);
    const estado: TrimestreInfo['estado'] = now < end ? 'en_curso' : (nivel !== null ? 'completado_cumplido' : 'completado_incumplido');
    out.push({ q, label: mkQuarterLabel(mkYear, q), bruta: Math.round(bruta), neta: Math.round(neta), nivel, nivelNombre: nombreNivel(nivel), estado });
  }
  return out;
}

// GET /api/estrellas/me -- vista individual, cualquier usuario autenticado
router.get('/me', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const now = new Date();
    const { mkYear, q } = getCurrentMkQuarter(now);
    const yearStart = mkQuarterBounds(mkYear, 1).start;
    const yearEnd   = mkQuarterBounds(mkYear, 4).end;

    const byUserMonth = await buildMonthBruta([user.sapUserId], yearStart, yearEnd);
    const monthMap = byUserMonth.get(user.sapUserId);

    const trimestresAnio = buildTrimestresAnio(monthMap, mkYear, now);
    const actual = trimestresAnio[q - 1];
    const siguiente = siguienteNivel(actual.bruta);

    const cfg = getEstrellasConfig();
    const premioActual = actual.nivel ? cfg.niveles[actual.nivel] : null;
    const premioSiguiente = siguiente ? cfg.niveles[siguiente.key] : null;

    const trimestresCompletos = trimestresAnio.filter(t => t.estado !== 'en_curso');
    const estrellaConstanteLogrado = trimestresCompletos.length === 4 && trimestresAnio.every(t => t.estado === 'completado_cumplido');

    res.json({
      sapUserId: user.sapUserId,
      name: user.name,
      role: user.role,
      trimestreActual: actual,
      siguienteNivel: siguiente,
      premioActual,
      premioSiguiente,
      trimestresAnio,
      estrellaConstanteLogrado,
      configEstrellasConstantes: cfg.estrellasConstantes,
      niveles: NIVELES_ESTRELLA,
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/estrellas/unidad -- exclusivo Directora: nivel de cada miembro de
// su unidad este trimestre + progreso hacia el bono "Directoras Estrellas".
router.get('/unidad', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    if (user.role !== 'directora' && user.role !== 'diq') {
      res.status(403).json({ error: 'Vista de unidad exclusiva para Directoras' });
      return;
    }
    const now = new Date();
    const { mkYear, q } = getCurrentMkQuarter(now);
    const { start, end } = mkQuarterBounds(mkYear, q);

    // .filter(...) -- misma salvaguarda contra self-supervision que en llaverosa.ts
    const miembrosBase = [user, ...user.subordinates.filter(s => s.id !== user.id)];
    const sapIds = miembrosBase.map(m => m.sapUserId);

    const byUserMonth = await buildMonthBruta(sapIds, start, end);

    const miembros = miembrosBase.map(m => {
      const bruta = sumQuarterBruta(byUserMonth.get(m.sapUserId), mkYear, q);
      const nivel = classifyNivel(bruta);
      return {
        sapUserId: m.sapUserId,
        name: m.name,
        esDirectora: m.sapUserId === user.sapUserId,
        bruta: Math.round(bruta),
        nivel,
        nivelNombre: nombreNivel(nivel),
      };
    });

    const conEstrella = miembros.filter(m => m.nivel !== null).length;
    const cfg = getEstrellasConfig().directoraEstrellas;
    const bono = conEstrella >= 5 ? cfg.montoBase + Math.max(0, conEstrella - 5) * cfg.montoAdicional : 0;
    const faltante = Math.max(0, 5 - conEstrella);

    res.json({
      quarterLabel: mkQuarterLabel(mkYear, q),
      unitName: user.unitName ?? null,
      miembros: miembros.sort((a, b) => b.bruta - a.bruta),
      conEstrella,
      faltanteParaBono: faltante,
      bono,
      config: cfg,
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/estrellas/ranking -- vista Super Admin: todas las personas + resumen de unidades
router.get('/ranking', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['estrellas'])) return;
    const now = new Date();
    const { mkYear, q } = getCurrentMkQuarter(now);
    const { start, end } = mkQuarterBounds(mkYear, q);

    const [personas, directoras] = await Promise.all([
      prisma.user.findMany({ select: { id: true, sapUserId: true, name: true, role: true, unitName: true, supervisorId: true } }),
      prisma.user.findMany({ where: { role: 'directora' }, select: { id: true, sapUserId: true, name: true, unitName: true } }),
    ]);

    const allSapIds = personas.map(p => p.sapUserId);
    const byUserMonth = await buildMonthBruta(allSapIds, start, end);

    const nivelPorSapId = new Map<string, NivelEstrella | null>();
    const personasConNivel = personas.map(p => {
      const bruta = sumQuarterBruta(byUserMonth.get(p.sapUserId), mkYear, q);
      const nivel = classifyNivel(bruta);
      nivelPorSapId.set(p.sapUserId, nivel);
      return { sapUserId: p.sapUserId, name: p.name, role: p.role, unitName: p.unitName, bruta: Math.round(bruta), nivel, nivelNombre: nombreNivel(nivel) };
    });

    const cfg = getEstrellasConfig().directoraEstrellas;
    const unidades = directoras.map(dir => {
      const miembrosIds = new Set<string>([dir.sapUserId, ...personas.filter(p => p.supervisorId === dir.id).map(p => p.sapUserId)]);
      const conEstrella = personasConNivel.filter(p => miembrosIds.has(p.sapUserId) && p.nivel !== null).length;
      const bono = conEstrella >= 5 ? cfg.montoBase + Math.max(0, conEstrella - 5) * cfg.montoAdicional : 0;
      return { sapUserId: dir.sapUserId, name: dir.name, unitName: dir.unitName, miembros: miembrosIds.size, conEstrella, bono };
    }).sort((a, b) => b.conEstrella - a.conEstrella);

    const porNivel: Record<NivelEstrella, number> = { zafiro: 0, rubi: 0, diamante: 0, esmeralda: 0, perla: 0, perlaPlus: 0 };
    for (const p of personasConNivel) if (p.nivel) porNivel[p.nivel]++;

    res.json({
      quarterLabel: mkQuarterLabel(mkYear, q),
      totalConNivel: personasConNivel.filter(p => p.nivel !== null).length,
      totalPersonas: personasConNivel.length,
      porNivel,
      personas: personasConNivel.filter(p => p.nivel !== null).sort((a, b) => b.bruta - a.bruta),
      unidades,
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/estrellas/config -- cualquier usuario autenticado puede leer los premios
router.get('/config', authenticateJWT, async (_req: AuthRequest, res: Response) => {
  try {
    res.json(getEstrellasConfig());
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// PUT /api/estrellas/config -- solo Super Admin
router.put('/config', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.isSuperAdmin) {
      res.status(403).json({ error: 'Acceso restringido a Super Admin' });
      return;
    }
    const { niveles, directoraEstrellas, estrellasConstantes } = req.body as {
      niveles?: Partial<Record<NivelEstrella, Partial<PremioNivel>>>;
      directoraEstrellas?: Partial<{ montoBase: number; montoAdicional: number; descripcion: string; imagen: string | null }>;
      estrellasConstantes?: Partial<{ monto: number; descripcion: string; imagen: string | null }>;
    };
    const updated = saveEstrellasConfig({ niveles, directoraEstrellas, estrellasConstantes });
    res.json(updated);
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

export default router;
