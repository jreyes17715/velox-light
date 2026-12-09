import { Router, Response } from 'express';
import { authenticateJWT } from '../middleware/auth';
import { prisma } from '../utils/prisma';
import { AuthRequest } from '../types';
import { requireModulo } from '../utils/permissions';

const router = Router();

// ============================================================================
// RUTA ROSA -- Carrera Mary Kay oficial. Ver comentario completo en
// schema.prisma junto al modelo RutaRosaNombramiento. REDISEÑADO 23-sep-2026
// a partir del folleto oficial "Trayectoria Profesional y Compensaciones"
// (Distribuidora Aroma del Rosal, edicion dic-2025) que Padrino subio.
//
// Los 16 niveles de la Carrera Mary Kay (CARRERA_NIVELES abajo) son FIJOS,
// igual que los tiers de commissionService.ts -- no son editables por el
// Super Admin via UI. Niveles 1-12 se CALCULAN automaticamente para cada
// persona con datos reales (produccion, asociadas activas, directoras
// descendientes). Niveles 13-16 (Directora Nacional NIQ/NSD y sus tiers) son
// a discrecion de un comite segun el folleto -- el Super Admin los otorga o
// revoca a mano via RutaRosaNombramiento; el calculo automatico nunca llega
// mas alla de 12.
//
// "Activa" (definicion oficial, pagina 4 del folleto): pedido minimo de
// RD$20,000 Bruta en el mes. Este modulo usa ese umbral estricto -- distinto
// del proxy "compraBruta > 0" que usan DEC/Tipo C en otros modulos por
// practicidad; aqui, al ser justamente el calculo de la Carrera oficial, se
// usa el numero oficial.
// ============================================================================

const ACTIVA_MIN = 20_000;              // Bruta, pedido minimo mensual para "Activa"
const DIRECTORA_ACTIVA_MIN_UNIDAD = 300_000; // Bruta, produccion minima mensual de unidad para que una directora cuente como "activa" (mismo umbral que el minimo de retencion de Directora, folleto pag.8, y que DEC)

interface NivelCarrera {
  orden: number;
  nombre: string;
  tipo: 'automatico' | 'manual' | 'aparte';
  descripcion: string;
}

export const CARRERA_NIVELES: NivelCarrera[] = [
  { orden: 1,  nombre: 'Consultora de Belleza Independiente',                        tipo: 'automatico', descripcion: 'Estar "Activa" (pedido minimo RD$20,000 en el mes).' },
  { orden: 2,  nombre: 'Programa Consultora Estrella',                               tipo: 'aparte',      descripcion: 'Reconocimiento trimestral aparte -- ver modulo "Consultoras Estrella".' },
  { orden: 3,  nombre: 'Consultora de Belleza Senior Independiente',                 tipo: 'automatico', descripcion: 'Activa + 1 a 2 Asociadas Activas Personales.' },
  { orden: 4,  nombre: 'Impulsora de Equipo',                                        tipo: 'automatico', descripcion: 'Activa + 3 a 4 Asociadas Activas Personales.' },
  { orden: 5,  nombre: 'Líder de Equipo',                                            tipo: 'automatico', descripcion: 'Activa + 5 a 7 Asociadas Activas Personales.' },
  { orden: 6,  nombre: 'Líder de Equipo Élite',                                      tipo: 'automatico', descripcion: 'Activa + 8 o más Asociadas Activas Personales.' },
  { orden: 7,  nombre: 'Directora de Ventas Independiente en Calificación (DIQ)',    tipo: 'automatico', descripcion: 'En proceso de calificacion para Directora -- ver modulo DEC.' },
  { orden: 8,  nombre: 'Directora de Ventas Independiente',                         tipo: 'automatico', descripcion: 'Directora con unidad activa.' },
  { orden: 9,  nombre: 'Directora de Ventas Senior Independiente',                  tipo: 'automatico', descripcion: '1 a 2 Directoras de Ventas Descendientes Activas de 1era línea.' },
  { orden: 10, nombre: 'Futura Directora de Ventas Ejecutiva Independiente',        tipo: 'automatico', descripcion: '3 a 4 Directoras de Ventas Descendientes Activas de 1era línea.' },
  { orden: 11, nombre: 'Directora de Ventas Ejecutiva Independiente',               tipo: 'automatico', descripcion: '5 a 7 Directoras de Ventas Descendientes Activas de 1era línea.' },
  { orden: 12, nombre: 'Directora de Ventas Ejecutiva Élite Independiente',         tipo: 'automatico', descripcion: '8 o más Directoras de Ventas Descendientes Activas de 1era línea.' },
  { orden: 13, nombre: 'Directora Nacional de Ventas Independiente en Calificación (NIQ)', tipo: 'manual', descripcion: 'Bases 8/5, 9/4 o 10/3 de directoras descendientes + 6 meses de calificacion -- a discrecion de comite. Otorgado a mano por Super Admin.' },
  { orden: 14, nombre: 'Directora Nacional de Ventas Senior Independiente',         tipo: 'manual', descripcion: '1 a 2 Directoras Nacionales descendientes no afiliadas. Otorgado a mano por Super Admin.' },
  { orden: 15, nombre: 'Directora Nacional de Ventas Ejecutiva Independiente',      tipo: 'manual', descripcion: '3 a 4 Directoras Nacionales descendientes no afiliadas. Otorgado a mano por Super Admin.' },
  { orden: 16, nombre: 'Directora Nacional de Ventas Ejecutiva Élite Independiente',tipo: 'manual', descripcion: '5 o más Directoras Nacionales descendientes no afiliadas. Otorgado a mano por Super Admin.' },
];

const MAX_NIVEL_AUTOMATICO = 12;

// ─── Helpers de calculo ─────────────────────────────────────────────────────

function monthRange(date: Date): { gte: Date; lt: Date } {
  return { gte: new Date(date.getFullYear(), date.getMonth(), 1), lt: new Date(date.getFullYear(), date.getMonth() + 1, 1) };
}

async function grossSales(sapIds: string[], range: { gte: Date; lt: Date }): Promise<number> {
  const r = await prisma.sale.aggregate({
    where: { userId: { in: sapIds }, saleDate: range, status: { not: 'cancelled' } },
    _sum: { amount: true },
  });
  return Number(r._sum.amount ?? 0);
}

/** Calcula el nivel AUTOMATICO (1-12) de una persona segun datos reales del mes actual. */
async function calcularNivelAutomatico(userId: string): Promise<{
  nivel: number;
  activa: boolean;
  asociadasActivas: number;
  descendientesActivas: number;
  produccionUnidad: number;
}> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, sapUserId: true, role: true } });
  if (!user) throw new Error('Usuario no encontrado');
  const now = new Date();
  const range = monthRange(now);

  const propiaBruta = await grossSales([user.sapUserId], range);
  const activa = propiaBruta >= ACTIVA_MIN;

  if (user.role === 'directora') {
    const subordinadas = await prisma.user.findMany({ where: { supervisorId: userId }, select: { sapUserId: true } });
    const produccionUnidadReal = await grossSales([user.sapUserId, ...subordinadas.map((s) => s.sapUserId)], range);

    const descendantDirectoras = await prisma.user.findMany({ where: { supervisorId: userId, role: 'directora' }, select: { id: true, sapUserId: true } });
    let descendientesActivas = 0;
    for (const dir of descendantDirectoras) {
      const subIds = await prisma.user.findMany({ where: { supervisorId: dir.id }, select: { sapUserId: true } });
      const unidad = await grossSales([dir.sapUserId, ...subIds.map((s) => s.sapUserId)], range);
      if (unidad >= DIRECTORA_ACTIVA_MIN_UNIDAD) descendientesActivas++;
    }

    let nivel = 8;
    if (descendientesActivas >= 8) nivel = 12;
    else if (descendientesActivas >= 5) nivel = 11;
    else if (descendientesActivas >= 3) nivel = 10;
    else if (descendientesActivas >= 1) nivel = 9;

    return { nivel, activa: produccionUnidadReal >= DIRECTORA_ACTIVA_MIN_UNIDAD, asociadasActivas: 0, descendientesActivas, produccionUnidad: produccionUnidadReal };
  }

  if (user.role === 'diq') {
    return { nivel: 7, activa, asociadasActivas: 0, descendientesActivas: 0, produccionUnidad: propiaBruta };
  }

  // Consultora / iniciadora: nivel segun Asociadas Activas Personales (reclutas nivel 1)
  const reclutas = await prisma.user.findMany({ where: { inciadoraId: userId }, select: { sapUserId: true } });
  let asociadasActivas = 0;
  for (const r of reclutas) {
    const bruta = await grossSales([r.sapUserId], range);
    if (bruta >= ACTIVA_MIN) asociadasActivas++;
  }

  let nivel = 1;
  if (activa) {
    if (asociadasActivas >= 8) nivel = 6;
    else if (asociadasActivas >= 5) nivel = 5;
    else if (asociadasActivas >= 3) nivel = 4;
    else if (asociadasActivas >= 1) nivel = 3;
  }

  return { nivel, activa, asociadasActivas, descendientesActivas: 0, produccionUnidad: propiaBruta };
}

async function getNombramientoVigente(userId: string): Promise<{ nivel: number; fecha: Date; notas: string | null } | null> {
  const n = await prisma.rutaRosaNombramiento.findFirst({
    where: { userId, revocado: false },
    orderBy: { nivel: 'desc' },
  });
  return n ? { nivel: n.nivel, fecha: n.fecha, notas: n.notas } : null;
}

function construirEscalera(nivelAutomatico: number, nivelManual: number | null) {
  const nivelEfectivo = nivelManual ?? nivelAutomatico;
  return CARRERA_NIVELES.map((n) => {
    let estado: 'completado' | 'actual' | 'bloqueado' | 'aparte';
    if (n.tipo === 'aparte') estado = 'aparte';
    else if (n.orden === nivelEfectivo) estado = 'actual';
    else if (n.orden < nivelEfectivo) estado = 'completado';
    else estado = 'bloqueado';
    return { ...n, estado };
  });
}

// ─── Endpoints ──────────────────────────────────────────────────────────────

// GET /api/rutarosa/niveles -- la escalera de referencia (estatica), cualquier autenticado
router.get('/niveles', authenticateJWT, async (_req: AuthRequest, res: Response) => {
  res.json(CARRERA_NIVELES);
});

// GET /api/rutarosa/me -- nivel actual (calculado) de la persona logueada + escalera completa
router.get('/me', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const [calculo, nombramiento] = await Promise.all([
      calcularNivelAutomatico(user.id),
      getNombramientoVigente(user.id),
    ]);
    const escalera = construirEscalera(calculo.nivel, nombramiento?.nivel ?? null);
    const nivelEfectivo = nombramiento?.nivel ?? calculo.nivel;
    const nivelInfo = CARRERA_NIVELES.find((n) => n.orden === nivelEfectivo) ?? null;

    res.json({
      nivelActual: nivelEfectivo,
      nivelInfo,
      esNombramientoManual: !!nombramiento,
      nombramiento,
      metricas: calculo,
      escalera,
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

// GET /api/rutarosa/ranking -- Super Admin: nivel de todos + distribucion
router.get('/ranking', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['rutarosa'])) return;
    const users = await prisma.user.findMany({
      where: { isSuperAdmin: false },
      select: { id: true, name: true, sapUserId: true, role: true, unitName: true },
      orderBy: { name: 'asc' },
    });

    const result = await Promise.all(
      users.map(async (u) => {
        const [calculo, nombramiento] = await Promise.all([
          calcularNivelAutomatico(u.id),
          getNombramientoVigente(u.id),
        ]);
        const nivelEfectivo = nombramiento?.nivel ?? calculo.nivel;
        return {
          id: u.id, name: u.name, sapUserId: u.sapUserId, role: u.role, unitName: u.unitName,
          nivelActual: nivelEfectivo,
          nivelNombre: CARRERA_NIVELES.find((n) => n.orden === nivelEfectivo)?.nombre ?? '',
          esNombramientoManual: !!nombramiento,
        };
      })
    );

    const porNivel: Record<number, number> = {};
    for (const n of CARRERA_NIVELES) porNivel[n.orden] = 0;
    for (const r of result) porNivel[r.nivelActual] = (porNivel[r.nivelActual] ?? 0) + 1;

    res.json({
      niveles: CARRERA_NIVELES,
      porNivel,
      personas: result.sort((a, b) => b.nivelActual - a.nivelActual),
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

// POST /api/rutarosa/nombramientos -- Super Admin otorga nivel 13-16 (NIQ/NSD) a mano
router.post('/nombramientos', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user!.isSuperAdmin) { res.status(403).json({ error: 'Solo Super Admin' }); return; }
    const { userId, nivel, notas } = req.body as { userId?: string; nivel?: number; notas?: string };
    if (!userId || !nivel) { res.status(400).json({ error: 'userId y nivel son requeridos' }); return; }
    if (nivel < 13 || nivel > 16) { res.status(400).json({ error: 'Solo los niveles 13 a 16 (Directora Nacional) se otorgan a mano' }); return; }

    const candidata = await prisma.user.findUnique({ where: { id: userId } });
    if (!candidata) { res.status(404).json({ error: 'Persona no encontrada' }); return; }

    const nombramiento = await prisma.$transaction(async (tx) => {
      // Revoca cualquier nombramiento previo vigente (solo puede tener uno activo a la vez)
      await tx.rutaRosaNombramiento.updateMany({
        where: { userId, revocado: false },
        data: { revocado: true, revocadoAt: new Date() },
      });
      return tx.rutaRosaNombramiento.create({
        data: { userId, nivel, otorgadoPorId: req.user!.id, notas: notas ?? null },
        include: { user: { select: { name: true, sapUserId: true } }, otorgadoPor: { select: { name: true } } },
      });
    });

    res.status(201).json(nombramiento);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

// GET /api/rutarosa/nombramientos -- Super Admin: historial completo
router.get('/nombramientos', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['rutarosa'])) return;
    const nombramientos = await prisma.rutaRosaNombramiento.findMany({
      include: { user: { select: { name: true, sapUserId: true } }, otorgadoPor: { select: { name: true } } },
      orderBy: { fecha: 'desc' },
    });
    res.json(nombramientos);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

// PATCH /api/rutarosa/nombramientos/:id/revocar -- Super Admin
router.patch('/nombramientos/:id/revocar', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user!.isSuperAdmin) { res.status(403).json({ error: 'Solo Super Admin' }); return; }
    const nombramiento = await prisma.rutaRosaNombramiento.findUnique({ where: { id: req.params.id as string } });
    if (!nombramiento) { res.status(404).json({ error: 'Nombramiento no encontrado' }); return; }
    const updated = await prisma.rutaRosaNombramiento.update({
      where: { id: req.params.id as string },
      data: { revocado: true, revocadoAt: new Date() },
    });
    res.json(updated);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

// Exportado para que /api/auth/me pueda mostrar el titulo visible sin recalcular todo.
export async function getTituloActual(userId: string): Promise<{ titulo: string; orden: number } | null> {
  const [calculo, nombramiento] = await Promise.all([
    calcularNivelAutomatico(userId),
    getNombramientoVigente(userId),
  ]);
  const nivelEfectivo = nombramiento?.nivel ?? calculo.nivel;
  const info = CARRERA_NIVELES.find((n) => n.orden === nivelEfectivo);
  return info ? { titulo: info.nombre, orden: info.orden } : null;
}

export default router;
