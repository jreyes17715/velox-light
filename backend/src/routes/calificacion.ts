import { Router, Response } from 'express';
import { authenticateJWT } from '../middleware/auth';
import { prisma } from '../utils/prisma';
import { AuthRequest } from '../types';

// ============================================================================
// PERSONA CALIFICADA (pedido de Padrino, 8-dic-2026).
// Una persona NUEVA queda "calificada" si en sus primeros 90 dias desde que se
// registro (fecha de alta en SAP = User.sapCreateDate) compra al menos
// RD$40,000 BRUTOS de Seccion 1 (Sale.amount ya viene filtrado a Seccion 1),
// restando notas de credito activas. Solo informativo: NO toca el motor de
// comisiones (Tipo A/B/C).
// Estados: en_proceso (dentro de los 90 dias y aun no llega), calificada,
// no_calificada (vencio el plazo sin llegar).
// ============================================================================

const router = Router();

export const CALIFICACION_META = 40_000;
export const CALIFICACION_DIAS = 90;
// Cuanto tiempo despues de vencer el plazo se sigue mostrando la tarjeta propia
const VISIBLE_DIAS_DESPUES = 30;
const DAY_MS = 86_400_000;

type Estado = 'en_proceso' | 'calificada' | 'no_calificada';

interface PersonaBase {
  id: string; sapUserId: string; name: string; role: string; sapCreateDate: Date | null;
}

export interface Calificacion {
  userId: string;
  sapUserId: string;
  name: string;
  role: string;
  inicio: Date;
  fin: Date;            // ultimo dia del plazo (inclusive)
  diasRestantes: number;
  produccion: number;   // bruta Seccion 1 - NC dentro del plazo
  meta: number;
  falta: number;
  pct: number;
  estado: Estado;
}

const sumarDias = (d: Date, n: number) => new Date(d.getTime() + n * DAY_MS);

async function calcular(personas: PersonaBase[], now: Date): Promise<Map<string, Calificacion>> {
  const out = new Map<string, Calificacion>();
  const conFecha = personas.filter(p => p.sapCreateDate);
  if (conFecha.length === 0) return out;

  const ids = conFecha.map(p => p.sapUserId);
  const minStart = new Date(Math.min(...conFecha.map(p => p.sapCreateDate!.getTime())));

  const [ventas, notas] = await Promise.all([
    prisma.sale.findMany({
      where: { userId: { in: ids }, saleDate: { gte: minStart }, status: { not: 'cancelled' } },
      select: { userId: true, saleDate: true, amount: true },
    }),
    prisma.creditNote.findMany({
      where: { userId: { in: ids }, docDate: { gte: minStart }, cancelled: false, excluidoManual: false },
      select: { userId: true, docDate: true, amount: true },
    }),
  ]);
  const ventasPor = new Map<string, { d: Date; a: number }[]>();
  for (const v of ventas) {
    const arr = ventasPor.get(v.userId) ?? [];
    arr.push({ d: v.saleDate, a: Number(v.amount) });
    ventasPor.set(v.userId, arr);
  }
  const notasPor = new Map<string, { d: Date; a: number }[]>();
  for (const n of notas) {
    const arr = notasPor.get(n.userId) ?? [];
    arr.push({ d: n.docDate, a: Number(n.amount) });
    notasPor.set(n.userId, arr);
  }

  for (const p of conFecha) {
    const inicio = p.sapCreateDate!;
    const limite = sumarDias(inicio, CALIFICACION_DIAS); // exclusivo
    const fin = sumarDias(limite, -1);
    const dentro = (d: Date) => d >= inicio && d < limite;
    const comprado = (ventasPor.get(p.sapUserId) ?? []).filter(x => dentro(x.d)).reduce((s, x) => s + x.a, 0);
    const creditos = (notasPor.get(p.sapUserId) ?? []).filter(x => dentro(x.d)).reduce((s, x) => s + x.a, 0);
    const produccion = Math.max(0, Math.round(comprado - creditos));
    const estado: Estado = produccion >= CALIFICACION_META ? 'calificada' : (now < limite ? 'en_proceso' : 'no_calificada');
    out.set(p.sapUserId, {
      userId: p.id, sapUserId: p.sapUserId, name: p.name, role: p.role,
      inicio, fin,
      diasRestantes: Math.max(0, Math.ceil((limite.getTime() - now.getTime()) / DAY_MS)),
      produccion,
      meta: CALIFICACION_META,
      falta: Math.max(0, CALIFICACION_META - produccion),
      pct: Math.min(100, (produccion / CALIFICACION_META) * 100),
      estado,
    });
  }
  return out;
}

// GET /api/calificacion/me?userId=  — tarjeta de una persona. Sin userId: la propia.
// userId distinto al propio: solo Super Admin (perfil en modo Super Admin).
router.get('/me', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const me = req.user!;
    const wanted = typeof req.query.userId === 'string' ? req.query.userId : '';
    let target: PersonaBase & { isSuperAdmin?: boolean } = me as any;
    if (wanted && wanted !== me.id) {
      if (!me.isSuperAdmin) { res.status(403).json({ error: 'Sin acceso' }); return; }
      const t = await prisma.user.findUnique({
        where: { id: wanted },
        select: { id: true, sapUserId: true, name: true, role: true, sapCreateDate: true, isSuperAdmin: true },
      });
      if (!t) { res.status(404).json({ error: 'No encontrada' }); return; }
      target = t;
    } else {
      const t = await prisma.user.findUnique({
        where: { id: me.id },
        select: { id: true, sapUserId: true, name: true, role: true, sapCreateDate: true, isSuperAdmin: true },
      });
      if (t) target = t;
    }
    if (target.isSuperAdmin || target.role === 'empleado' || !target.sapCreateDate) {
      res.json({ visible: false });
      return;
    }
    const now = new Date();
    const c = (await calcular([target], now)).get(target.sapUserId);
    if (!c) { res.json({ visible: false }); return; }
    // Al propio usuario solo se le muestra durante el plazo y un tiempo despues; el Super Admin
    // que mira un perfil lo ve siempre que la persona tenga fecha de alta.
    const esPropio = !wanted || wanted === me.id;
    const limite = sumarDias(c.inicio, CALIFICACION_DIAS + VISIBLE_DIAS_DESPUES);
    const visible = esPropio ? now < limite : true;
    res.json({ visible, ...c });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/calificacion/lista?estado=&q=&dias=  — Super Admin.
// Personas registradas en los ultimos `dias` dias (default 180 = plazo de 90 + 90 de historial).
router.get('/lista', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.isSuperAdmin) { res.status(403).json({ error: 'Acceso restringido a Super Admin' }); return; }
    const now = new Date();
    const dias = Math.min(Math.max(parseInt(String(req.query.dias ?? '180'), 10) || 180, 30), 730);
    const estado = String(req.query.estado ?? '');
    const q = String(req.query.q ?? '').trim().toLowerCase();

    const desde = sumarDias(now, -dias);
    const personas = await prisma.user.findMany({
      where: {
        sapCreateDate: { gte: desde },
        isSuperAdmin: false,
        role: { not: 'empleado' },
      },
      select: {
        id: true, sapUserId: true, name: true, role: true, sapCreateDate: true,
        supervisorId: true, inciadoraId: true, unitName: true,
      },
    });

    const calc = await calcular(personas, now);

    const refIds = Array.from(new Set(personas.flatMap(p => [p.supervisorId, p.inciadoraId]).filter((x): x is string => !!x)));
    const refs = refIds.length
      ? await prisma.user.findMany({ where: { id: { in: refIds } }, select: { id: true, name: true } })
      : [];
    const nombre = new Map(refs.map(r => [r.id, r.name]));

    let rows = personas
      .map(p => {
        const c = calc.get(p.sapUserId);
        if (!c) return null;
        return {
          ...c,
          unidad: p.unitName ?? null,
          directora: p.supervisorId ? nombre.get(p.supervisorId) ?? null : null,
          iniciadora: p.inciadoraId ? nombre.get(p.inciadoraId) ?? null : null,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    const resumen = {
      total: rows.length,
      enProceso: rows.filter(r => r.estado === 'en_proceso').length,
      calificadas: rows.filter(r => r.estado === 'calificada').length,
      noCalificadas: rows.filter(r => r.estado === 'no_calificada').length,
    };

    if (estado) rows = rows.filter(r => r.estado === estado);
    if (q) rows = rows.filter(r => r.name.toLowerCase().includes(q) || r.sapUserId.toLowerCase().includes(q));

    // En proceso primero (las que mas urgen: menos dias restantes), luego calificadas, luego vencidas
    const orden: Record<Estado, number> = { en_proceso: 0, calificada: 1, no_calificada: 2 };
    rows.sort((a, b) => orden[a.estado] - orden[b.estado] || a.diasRestantes - b.diasRestantes || b.produccion - a.produccion);

    res.json({ meta: CALIFICACION_META, dias: CALIFICACION_DIAS, resumen, data: rows });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

export default router;
