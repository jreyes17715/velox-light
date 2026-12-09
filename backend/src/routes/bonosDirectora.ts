import { Router, Response } from 'express';
import { authenticateJWT } from '../middleware/auth';
import { prisma } from '../utils/prisma';
import { AuthRequest } from '../types';
import { getEstrellasConfig } from '../utils/estrellasConfig';
import {
  buildMonthBruta, sumQuarterBruta, classifyNivel, getCurrentMkQuarter,
  mkQuarterBounds, mkQuarterLabel, QuarterIdx,
} from './estrellas';

// ============================================================================
// BONOS INCENTIVOS PARA DIRECTORAS (folleto Mary Kay RD, nov-2026).
// Solo directoras (y Super Admin viendo a una directora). Solo informativo --
// NO toca el motor de comisiones (Tipo A/B/C).
//   1. Directora Estrella: 5+ Consultoras Estrella en la unidad al cerrar el trimestre.
//   2. Constancia: estrella en los 4 trimestres (monto segun nivel, lo define Admin).
//   3. Reclutamiento: RD$5,000 por cada consultora PERSONAL nueva con compra >= 60,000.
//   4. Crecimiento de unidad: 4+ nuevas calificadas en la unidad -> 20,000 (+5,000 desde la 5ta).
//   5. Desarrollo de directoras: RD$50,000 en efectivo por cada nueva directora (DEC completado).
// "Compra calificada" = compra BRUTA del mes (Sale - notas de credito) >= 60,000 (confirmado
// por Padrino). "Nueva" = fecha de alta en SAP (CreateDate) dentro del mismo mes de la compra.
// Pendiente confirmar con ARI: periodo exacto del bono de crecimiento (aqui: mensual).
// ============================================================================

const router = Router();

const COMPRA_CALIFICADA = 60_000;
const RECLUTAMIENTO_BONO = 5_000;
const CRECIMIENTO_MIN = 4;
const CRECIMIENTO_BASE = 20_000;
const CRECIMIENTO_EXTRA = 5_000;
const NUEVA_DIRECTORA_BONO = 50_000;

const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const mk = (y: number, m0: number) => `${y}-${String(m0 + 1).padStart(2, '0')}`;

router.get('/directora', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const me = req.user!;
    const wanted = typeof req.query.userId === 'string' ? req.query.userId : '';
    let target: { id: string; sapUserId: string; name: string; role: string } = me;
    if (wanted && wanted !== me.id) {
      if (!me.isSuperAdmin) { res.status(403).json({ error: 'Sin acceso' }); return; }
      const t = await prisma.user.findUnique({ where: { id: wanted }, select: { id: true, sapUserId: true, name: true, role: true } });
      if (!t) { res.status(404).json({ error: 'No encontrada' }); return; }
      target = t;
    }
    if (target.role !== 'directora') { res.status(403).json({ error: 'Exclusivo para directoras' }); return; }

    const now = new Date();
    const { mkYear, q: qActual } = getCurrentMkQuarter(now);
    const yearStart = mkQuarterBounds(mkYear, 1).start;
    const yearEnd = mkQuarterBounds(mkYear, 4).end;

    // Unidad (supervisorId) + reclutas personales (inciadoraId), sin la propia directora
    const gente = await prisma.user.findMany({
      where: { id: { not: target.id }, OR: [{ supervisorId: target.id }, { inciadoraId: target.id }] },
      select: { id: true, sapUserId: true, name: true, role: true, supervisorId: true, inciadoraId: true, sapCreateDate: true },
    });
    const unidad = gente.filter(g => g.supervisorId === target.id);
    const ids = [target.sapUserId, ...gente.map(g => g.sapUserId)];
    const brutas = await buildMonthBruta(ids, yearStart, yearEnd);

    // 1. Directora Estrella -- por trimestre
    const cfgEst = getEstrellasConfig();
    const dirEst = cfgEst.directoraEstrellas;
    const miembrosEstrella = [target.sapUserId, ...unidad.map(u => u.sapUserId)];
    const trimestres = ([1, 2, 3, 4] as QuarterIdx[]).map(q => {
      const { end } = mkQuarterBounds(mkYear, q);
      const conEstrella = miembrosEstrella.filter(id => classifyNivel(sumQuarterBruta(brutas.get(id), mkYear, q)) !== null).length;
      const bono = conEstrella >= 5 ? dirEst.montoBase + Math.max(0, conEstrella - 5) * dirEst.montoAdicional : 0;
      const estado = q > qActual ? 'futuro' : (now < end ? 'en_curso' : 'cerrado');
      return { q, label: mkQuarterLabel(mkYear, q), estado, conEstrella, faltante: Math.max(0, 5 - conEstrella), bono };
    });

    // 2. Constancia -- estrella propia en los 4 trimestres
    const propios = ([1, 2, 3, 4] as QuarterIdx[]).map(q => {
      const { end } = mkQuarterBounds(mkYear, q);
      const nivel = classifyNivel(sumQuarterBruta(brutas.get(target.sapUserId), mkYear, q));
      return { q, estado: q > qActual ? 'futuro' : (now < end ? 'en_curso' : 'cerrado'), cumple: nivel !== null };
    });
    const constancia = {
      trimestresCumplidos: propios.filter(p => p.cumple).length,
      detalle: propios,
      logrado: propios.every(p => p.estado === 'cerrado' && p.cumple),
      monto: cfgEst.estrellasConstantes.monto,
    };

    // 3 y 4. Reclutamiento y crecimiento -- mes a mes del año Mary Kay (solo hasta el mes actual)
    const personales = gente.filter(g => g.inciadoraId === target.id && g.role !== 'directora');
    const enUnidad = new Map<string, typeof gente[number]>();
    for (const g of [...unidad, ...personales]) if (g.role !== 'directora') enUnidad.set(g.id, g);
    const meses: {
      key: string; label: string; actual: boolean;
      reclutas: { name: string; compra: number; califica: boolean }[];
      reclutasCalificadas: number; bonoReclutamiento: number;
      unidadCalificadas: number; bonoCrecimiento: number; faltaCrecimiento: number;
    }[] = [];
    for (let i = 0; i < 12; i++) {
      const y = i === 0 ? mkYear - 1 : mkYear;
      const m0 = i === 0 ? 11 : i - 1;
      const ini = new Date(y, m0, 1);
      if (ini > now) break;
      const fin = new Date(y, m0 + 1, 1);
      const key = mk(y, m0);
      const nuevaEnMes = (g: { sapCreateDate: Date | null }) => !!g.sapCreateDate && g.sapCreateDate >= ini && g.sapCreateDate < fin;
      const compraDe = (g: { sapUserId: string }) => Math.max(0, brutas.get(g.sapUserId)?.get(key) ?? 0);

      const reclutas = personales.filter(nuevaEnMes).map(g => {
        const compra = Math.round(compraDe(g));
        return { name: g.name, compra, califica: compra >= COMPRA_CALIFICADA };
      }).sort((a, b) => b.compra - a.compra);
      const reclutasCalificadas = reclutas.filter(r => r.califica).length;

      const unidadCalificadas = [...enUnidad.values()].filter(g => nuevaEnMes(g) && compraDe(g) >= COMPRA_CALIFICADA).length;
      const bonoCrecimiento = unidadCalificadas >= CRECIMIENTO_MIN
        ? CRECIMIENTO_BASE + Math.max(0, unidadCalificadas - CRECIMIENTO_MIN) * CRECIMIENTO_EXTRA : 0;
      meses.push({
        key, label: `${MESES[m0]} ${y}`, actual: now >= ini && now < fin,
        reclutas, reclutasCalificadas, bonoReclutamiento: reclutasCalificadas * RECLUTAMIENTO_BONO,
        unidadCalificadas, bonoCrecimiento, faltaCrecimiento: Math.max(0, CRECIMIENTO_MIN - unidadCalificadas),
      });
    }
    const sinFechaIngreso = [...enUnidad.values()].filter(g => !g.sapCreateDate).length;

    // 5. Nuevas directoras -- DEC completados dentro del año Mary Kay
    const decs = await prisma.dIQ.findMany({
      where: {
        OR: [
          { registeredById: target.id },
          { user: { OR: [{ supervisorId: target.id }, { inciadoraId: target.id }] } },
        ],
      },
      select: { status: true, completedAt: true, endDate: true, user: { select: { name: true } } },
    });
    const completadas = decs.filter(d => d.status === 'completed' && d.completedAt && d.completedAt >= yearStart && d.completedAt < yearEnd)
      .map(d => ({ name: d.user.name, fecha: d.completedAt }));
    const enProceso = decs.filter(d => d.status === 'active').map(d => ({ name: d.user.name, fin: d.endDate }));

    const totalGanado =
      trimestres.filter(t => t.estado === 'cerrado').reduce((s, t) => s + t.bono, 0) +
      meses.reduce((s, m) => s + m.bonoReclutamiento + m.bonoCrecimiento, 0) +
      completadas.length * NUEVA_DIRECTORA_BONO;

    res.json({
      directora: { id: target.id, name: target.name },
      mkYear, quarterActual: qActual,
      config: {
        compraCalificada: COMPRA_CALIFICADA, reclutamientoBono: RECLUTAMIENTO_BONO,
        crecimientoMin: CRECIMIENTO_MIN, crecimientoBase: CRECIMIENTO_BASE, crecimientoExtra: CRECIMIENTO_EXTRA,
        estrellaBase: dirEst.montoBase, estrellaExtra: dirEst.montoAdicional,
        nuevaDirectoraBono: NUEVA_DIRECTORA_BONO,
      },
      estrella: { trimestres },
      constancia,
      reclutamiento: { meses },
      crecimiento: { meses },
      nuevasDirectoras: { completadas, enProceso, bono: NUEVA_DIRECTORA_BONO, total: completadas.length * NUEVA_DIRECTORA_BONO },
      sinFechaIngreso,
      totalGanado,
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

export default router;
