import { Router, Response } from 'express';
import { authenticateJWT } from '../middleware/auth';
import { prisma } from '../utils/prisma';
import { AuthRequest } from '../types';

const router = Router();

// ============================================================================
// MODULO CUMPLEAÑOS (pedido Padrino 12-oct-2026). Usa User.birthDate
// ("cumpleaños real"), que viene de SAP cuando se confirme el campo
// (BIRTHDAY_SAP_FIELD en sapService.ts) o lo carga a mano el Super Admin.
// Solo importan mes y dia. "Hoy" se calcula en hora de Republica Dominicana
// (America/Santo_Domingo), no en la del servidor (Railway corre en UTC).
//
// Alcance por rol (cada quien ve a su gente):
//   - Super Admin: todas las personas con fecha cargada.
//   - Directora / DEC (diq) / Iniciadora: quienes tienen su supervisorId (su
//     unidad) o su inciadoraId (reclutas directas). Consultoras: sin acceso.
// ============================================================================

const MONTHS_FULL = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];

// Fecha de hoy en hora de Republica Dominicana como { y, m (0-11), d }
export function hoyRD(now = new Date()): { y: number; m: number; d: number } {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const [y, m, d] = s.split('-').map(Number);
  return { y, m: m - 1, d };
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const utcDay = (y: number, m: number, d: number) => Date.UTC(y, m, d) / 86_400_000;

// Dias desde hoy hasta la proxima ocurrencia del cumpleaños (0 = hoy). El 29-feb
// se celebra el 28-feb en años no bisiestos.
function diasHasta(hoy: { y: number; m: number; d: number }, m: number, d: number): number {
  const ocurrencia = (year: number) => (m === 1 && d === 29 && !isLeap(year)) ? utcDay(year, 1, 28) : utcDay(year, m, d);
  const base = utcDay(hoy.y, hoy.m, hoy.d);
  let diff = ocurrencia(hoy.y) - base;
  if (diff < 0) diff = ocurrencia(hoy.y + 1) - base;
  return diff;
}

const ROLES_CON_ACCESO = ['directora', 'diq', 'iniciadora'];

// Filtro Prisma con las personas que el usuario puede ver
function alcance(user: NonNullable<AuthRequest['user']>) {
  if (user.isSuperAdmin) return { isSuperAdmin: false };
  return { id: { not: user.id }, OR: [{ supervisorId: user.id }, { inciadoraId: user.id }] };
}

function puedeVer(user: NonNullable<AuthRequest['user']>): boolean {
  return user.isSuperAdmin || ROLES_CON_ACCESO.includes(user.role);
}

// GET /api/cumpleanos?rango=hoy|semana|mes
router.get('/', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    if (!puedeVer(user)) {
      res.status(403).json({ error: 'Sin acceso al modulo de cumpleaños' });
      return;
    }
    const rango = (['hoy', 'semana', 'mes'] as const).find(r => r === req.query.rango) ?? 'mes';
    const hoy = hoyRD();

    const [conFecha, sinFechaCount] = await Promise.all([
      prisma.user.findMany({
        where: { ...alcance(user), birthDate: { not: null } },
        select: { id: true, sapUserId: true, name: true, role: true, unitName: true, birthDate: true, supervisor: { select: { name: true, unitName: true } } },
      }),
      prisma.user.count({ where: { ...alcance(user), birthDate: null } }),
    ]);

    const items = conFecha.flatMap(u => {
      const m = u.birthDate!.getUTCMonth();
      const d = u.birthDate!.getUTCDate();
      const diasHastaProximo = diasHasta(hoy, m, d);
      // En "mes" tambien se muestran los que ya pasaron este mes (diff negativo)
      const diff = rango === 'mes' && m === hoy.m ? d - hoy.d : diasHastaProximo;
      const incluir =
        rango === 'hoy'    ? diasHastaProximo === 0 :
        rango === 'semana' ? diasHastaProximo <= 6 :
        m === hoy.m;
      if (!incluir) return [];
      return [{
        id: u.id, sapUserId: u.sapUserId, name: u.name, role: u.role,
        unidad: u.unitName ?? u.supervisor?.unitName ?? u.supervisor?.name ?? null,
        mes: m + 1, dia: d,
        fechaLabel: `${d} de ${MONTHS_FULL[m]}`,
        diff,
        esHoy: diasHastaProximo === 0,
      }];
    }).sort((a, b) => a.diff - b.diff || a.name.localeCompare(b.name));

    res.json({
      rango,
      hoy: `${hoy.y}-${String(hoy.m + 1).padStart(2, '0')}-${String(hoy.d).padStart(2, '0')}`,
      total: items.length,
      items,
      sinFechaCount,
      conFechaCount: conFecha.length,
      puedeEditar: !!user.isSuperAdmin,
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/cumpleanos/sin-fecha?q=texto -- Super Admin: personas sin cumpleaños cargado
router.get('/sin-fecha', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.isSuperAdmin) {
      res.status(403).json({ error: 'Acceso restringido a Super Admin' });
      return;
    }
    const q = String(req.query.q ?? '').trim();
    const rows = await prisma.user.findMany({
      where: {
        isSuperAdmin: false, birthDate: null,
        ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { sapUserId: { contains: q, mode: 'insensitive' as const } }] } : {}),
      },
      select: { id: true, sapUserId: true, name: true, role: true, unitName: true },
      orderBy: { name: 'asc' },
      take: 30,
    });
    res.json({ items: rows });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// PUT /api/cumpleanos/:id  body: { fecha: 'YYYY-MM-DD' | null } -- Super Admin
router.put('/:id', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.isSuperAdmin) {
      res.status(403).json({ error: 'Acceso restringido a Super Admin' });
      return;
    }
    const fecha = (req.body ?? {}).fecha as string | null | undefined;
    let value: Date | null = null;
    if (fecha !== null && fecha !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
        res.status(400).json({ error: 'La fecha debe tener formato YYYY-MM-DD' });
        return;
      }
      value = new Date(`${fecha}T12:00:00.000Z`);
      if (isNaN(value.getTime()) || value.getUTCFullYear() < 1900 || value > new Date()) {
        res.status(400).json({ error: 'Fecha invalida' });
        return;
      }
    }
    const u = await prisma.user.update({ where: { id: String(req.params.id) }, data: { birthDate: value }, select: { id: true } });
    res.json({ ok: true, id: u.id, fecha: value ? value.toISOString().slice(0, 10) : null });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

export default router;
