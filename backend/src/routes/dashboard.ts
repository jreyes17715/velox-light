import { Router, Response } from 'express';
import { authenticateJWT } from '../middleware/auth';
import { AuthRequest } from '../types';
import { buildPeriodo, periodoBounds, Tipo } from './reportes';
import { prisma } from '../utils/prisma';

const router = Router();


// ─── Helper: créditos activos de un usuario en un rango ─────────────────────
async function creditNotesTotal(userId: string, gte: Date, lt: Date): Promise<number> {
  const r = await prisma.creditNote.aggregate({
    where: { userId, docDate: { gte, lt }, cancelled: false, excluidoManual: false },
    _sum: { amount: true },
  });
  return Number(r._sum.amount ?? 0);
}

// GET /api/dashboard/overview
router.get('/overview', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user   = req.user!;
    const month  = parseInt(req.query.month as string) || new Date().getMonth() + 1;
    const year   = parseInt(req.query.year  as string) || new Date().getFullYear();

    const gte     = new Date(year, month - 1, 1);
    const lt      = new Date(year, month, 1);

    // ── mes anterior ─────────────────────────────────────────────────────────
    const prevMonth = month === 1 ? 12 : month - 1;
    const prevYear  = month === 1 ? year - 1 : year;
    const prevGte   = new Date(prevYear, prevMonth - 1, 1);
    const prevLt    = new Date(prevYear, prevMonth, 1);

    // ── hoy / ayer ────────────────────────────────────────────────────────────
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    const todayEnd   = new Date(); todayEnd.setHours(23, 59, 59, 999);
    const yestStart  = new Date(todayStart); yestStart.setDate(yestStart.getDate() - 1);
    const yestEnd    = new Date(todayEnd);   yestEnd.setDate(yestEnd.getDate() - 1);

    // ── ventas personales ─────────────────────────────────────────────────────
    const [salesAgg, todayAgg, yestAgg, prevSalesAgg, targetRow] = await Promise.all([
      prisma.sale.aggregate({
        where: { userId: user.sapUserId, saleDate: { gte, lt }, status: { not: 'cancelled' } },
        _sum: { amount: true }, _count: { id: true },
      }),
      prisma.sale.aggregate({
        where: { userId: user.sapUserId, saleDate: { gte: todayStart, lte: todayEnd }, status: { not: 'cancelled' } },
        _sum: { amount: true }, _count: { id: true },
      }),
      prisma.sale.aggregate({
        where: { userId: user.sapUserId, saleDate: { gte: yestStart, lte: yestEnd }, status: { not: 'cancelled' } },
        _sum: { amount: true }, _count: { id: true },
      }),
      prisma.sale.aggregate({
        where: { userId: user.sapUserId, saleDate: { gte: prevGte, lt: prevLt }, status: { not: 'cancelled' } },
        _sum: { amount: true },
      }),
      prisma.target.findUnique({
        where: { userId_month_year: { userId: user.sapUserId, month, year } },
      }),
    ]);

    const creditosPersonales = await creditNotesTotal(user.sapUserId, gte, lt);
    const totalSales         = Math.max(0, Number(salesAgg._sum.amount    || 0) - creditosPersonales);
    const todaySales         = Number(todayAgg._sum.amount    || 0);
    const yesterdaySales   = Number(yestAgg._sum.amount     || 0);
    const lastMonthSales   = Number(prevSalesAgg._sum.amount || 0);
    const targetAmount     = Number(targetRow?.targetAmount  || 0);
    const achievementPercent = targetAmount > 0 ? (totalSales / targetAmount) * 100 : 0;

    // ── datos de grupo (subordinadas) ─────────────────────────────────────────
    // .filter(...) -- salvaguarda: si algun dato viejo de sync dejo a la
    // directora con supervisorId = su propio id, no se cuenta a si misma
    // dentro de "su grupo" (duplicaria su produccion personal y apareceria
    // en su propio ranking de consultoras). Ver fix de raiz en syncService.ts.
    const subs = user.subordinates.filter(s => s.id !== user.id);
    const subIds = subs.map(s => s.sapUserId);

    let groupTotalSales   = 0;
    let lastMonthGroupSales = 0;
    let groupTargetAmount = 0;
    let consultorasActivas = 0;
    let lastMonthConsultorasActivas = 0;
    let consultoraRanking: { sapUserId: string; name: string; ventas: number; meta: number; pedidos: number }[] = [];

    if (subIds.length > 0) {
      const [grpAgg, prevGrpAgg, metasAgg, activasIds, prevActivasIds, grpRows] = await Promise.all([
        // ventas grupo mes actual
        prisma.sale.aggregate({
          where: { userId: { in: subIds }, saleDate: { gte, lt }, status: { not: 'cancelled' } },
          _sum: { amount: true },
        }),
        // ventas grupo mes anterior
        prisma.sale.aggregate({
          where: { userId: { in: subIds }, saleDate: { gte: prevGte, lt: prevLt }, status: { not: 'cancelled' } },
          _sum: { amount: true },
        }),
        // suma metas del grupo
        prisma.target.aggregate({
          where: { userId: { in: subIds }, month, year },
          _sum: { targetAmount: true },
        }),
        // consultoras activas este mes
        prisma.sale.findMany({
          where: { userId: { in: subIds }, saleDate: { gte, lt }, status: { not: 'cancelled' } },
          select: { userId: true }, distinct: ['userId'],
        }),
        // consultoras activas mes anterior
        prisma.sale.findMany({
          where: { userId: { in: subIds }, saleDate: { gte: prevGte, lt: prevLt }, status: { not: 'cancelled' } },
          select: { userId: true }, distinct: ['userId'],
        }),
        // ventas por consultora (para ranking)
        prisma.sale.groupBy({
          by: ['userId'],
          where: { userId: { in: subIds }, saleDate: { gte, lt }, status: { not: 'cancelled' } },
          _sum: { amount: true }, _count: { id: true },
          orderBy: { _sum: { amount: 'desc' } },
        }),
      ]);

      const grpCredits             = await prisma.creditNote.aggregate({
        where: { userId: { in: subIds }, docDate: { gte, lt }, cancelled: false, excluidoManual: false },
        _sum: { amount: true },
      });
      groupTotalSales             = Math.max(0, Number(grpAgg._sum.amount || 0) - Number(grpCredits._sum.amount ?? 0));
      lastMonthGroupSales         = Number(prevGrpAgg._sum.amount || 0);
      groupTargetAmount           = Number(metasAgg._sum.targetAmount || 0);
      consultorasActivas          = activasIds.length;
      lastMonthConsultorasActivas = prevActivasIds.length;

      // Metas individuales para el ranking
      const metaMap: Record<string, number> = {};
      const targets = await prisma.target.findMany({ where: { userId: { in: subIds }, month, year } });
      targets.forEach(t => { metaMap[t.userId] = Number(t.targetAmount); });

      const nameMap: Record<string, string> = {};
      subs.forEach(s => { nameMap[s.sapUserId] = s.name; });

      consultoraRanking = grpRows.map(r => ({
        sapUserId: r.userId,
        name:      nameMap[r.userId] ?? r.userId,
        ventas:    Number(r._sum.amount || 0),
        meta:      metaMap[r.userId]   ?? 0,
        pedidos:   r._count.id,
      })).slice(0, 5);
    }

    const groupAchievementPercent = groupTargetAmount > 0
      ? (groupTotalSales / groupTargetAmount) * 100 : 0;

    // ── unidad completa (directora + grupo) ────────────────────────────────────
    // Confirmado 12-ago-2026: "groupTotalSales" a propósito excluye la
    // producción personal de la directora (ver comentario arriba), pero eso
    // dejaba a las directoras/DEC sin forma de ver la producción TOTAL de su
    // unidad (ella + sus consultoras) en un solo número. Se agrega esto como
    // campos NUEVOS y separados -- no se toca groupTotalSales ni su significado,
    // para no romper nada que ya dependa de ese campo (Llave Rosa, Super Admin, etc).
    const unitTotalSales        = totalSales + groupTotalSales;
    const lastMonthUnitSales    = lastMonthSales + lastMonthGroupSales;
    const unitTargetAmount      = targetAmount + groupTargetAmount;
    const unitAchievementPercent = unitTargetAmount > 0 ? (unitTotalSales / unitTargetAmount) * 100 : 0;

    res.json({
      user: { name: user.name, role: user.role, unitName: user.unitName },
      // personales
      totalSales, todaySales, yesterdaySales, lastMonthSales,
      todayCount: todayAgg._count.id,
      salesCount:  salesAgg._count.id,
      targetAmount, achievementPercent: Math.round(achievementPercent * 10) / 10,
      // grupo (solo consultoras, sin la directora -- ver comentario arriba)
      groupTotalSales, lastMonthGroupSales,
      groupTargetAmount,
      groupAchievementPercent: Math.round(groupAchievementPercent * 10) / 10,
      consultorasActivas, lastMonthConsultorasActivas,
      subordinateCount: subs.length,
      consultoraRanking,
      // unidad completa (directora + grupo)
      unitTotalSales, lastMonthUnitSales,
      unitTargetAmount,
      unitAchievementPercent: Math.round(unitAchievementPercent * 10) / 10,
      currency: 'DOP',
      period: { month, year },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error fetching overview' });
  }
});

// GET /api/dashboard/subordinates
router.get('/subordinates', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user  = req.user!;
    const month = parseInt(req.query.month as string) || new Date().getMonth() + 1;
    const year  = parseInt(req.query.year  as string) || new Date().getFullYear();
    const page  = parseInt(req.query.page  as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;

    // Periodo opcional: ?tipo=trimestral|semestral&n=1..4 / 1..2 (año Mary Kay `year`).
    // Sin tipo (o 'mensual') se mantiene el comportamiento por mes.
    const tipoQ = String(req.query.tipo ?? 'mensual');
    const nQ = parseInt(String(req.query.n ?? ''), 10);
    const maxN = tipoQ === 'trimestral' ? 4 : tipoQ === 'semestral' ? 2 : 0;
    const usaPeriodo = maxN > 0 && Number.isInteger(nQ) && nQ >= 1 && nQ <= maxN;
    const periodo = usaPeriodo ? buildPeriodo(tipoQ as Tipo, year, nQ) : null;
    const bounds = periodo ? periodoBounds(periodo) : null;

    const startDate = bounds ? bounds.start : new Date(year, month - 1, 1);
    const endExclusive = bounds ? bounds.end : new Date(year, month, 1);
    const endDate   = new Date(endExclusive.getTime() - 1000);

    const subordinates = user.subordinates.filter(s => s.id !== user.id); // salvaguarda self-supervision
    const total        = subordinates.length;
    const paginated    = subordinates.slice((page - 1) * limit, page * limit);

    const data = await Promise.all(
      paginated.map(async (sub) => {
        const salesResult = await prisma.sale.aggregate({
          where: { userId: sub.sapUserId, saleDate: { gte: startDate, lte: endDate }, status: { not: 'cancelled' } },
          _sum: { amount: true }, _count: true,
        });
        // Bug reportado 29-sep-2026: esta tabla (la que ve la directora por
        // consultora) no restaba las notas de credito, mostrando la produccion
        // bruta sin netear aunque el total del grupo (mas abajo, groupTotalSales)
        // si lo hacia -- inconsistencia entre el detalle y el agregado.
        const creditos = await creditNotesTotal(sub.sapUserId, startDate, endExclusive);

        // Meta = suma de las metas mensuales de los meses del periodo
        const monthsOfPeriod = periodo ? periodo.months : [{ y: year, m: month - 1 }];
        const targetRows = await prisma.target.findMany({
          where: { userId: sub.sapUserId, OR: monthsOfPeriod.map(x => ({ month: x.m + 1, year: x.y })) },
          select: { targetAmount: true },
        });

        const totalSalesAmt    = Math.max(0, Number(salesResult._sum.amount || 0) - creditos);
        const targetAmt        = targetRows.reduce((a, t) => a + Number(t.targetAmount || 0), 0);
        const achievementPct   = targetAmt > 0 ? (totalSalesAmt / targetAmt) * 100 : 0;

        return {
          id: sub.id, name: sub.name, sapUserId: sub.sapUserId,
          totalSales: totalSalesAmt, targetAmount: targetAmt,
          achievementPercent: Math.round(achievementPct * 10) / 10,
          salesCount: salesResult._count,
          status: sub.status ?? null,
        };
      })
    );

    res.json({ data, page, limit, total });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error fetching subordinates' });
  }
});

// Personas a quienes la usuaria puede distribuir meta: directora -> su unidad (supervisorId);
// iniciadora / DEC -> sus asociadas directas (inciadoraId, sin directoras). 19-nov-2026.
async function miEquipoMetas(user: NonNullable<AuthRequest['user']>): Promise<{ id: string; sapUserId: string; name: string }[]> {
  if (user.role === 'iniciadora' || user.role === 'diq') {
    return prisma.user.findMany({
      where: { inciadoraId: user.id, id: { not: user.id }, role: { not: 'directora' } },
      select: { id: true, sapUserId: true, name: true },
      orderBy: { name: 'asc' },
    });
  }
  return (user.subordinates ?? []).filter(s => s.id !== user.id).map(s => ({ id: s.id, sapUserId: s.sapUserId, name: s.name }));
}

// GET /api/dashboard/metas
// La Target de la directora = meta de unidad (asignada por superadmin)
router.get('/metas', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user  = req.user!;
    const month = parseInt(req.query.month as string) || new Date().getMonth() + 1;
    const year  = parseInt(req.query.year  as string) || new Date().getFullYear();

    // Consultoras: vista de solo lectura con la meta que les pusieron (Target individual)
    // y su avance del mes. No distribuyen nada. 20-nov-2026.
    if (user.role !== 'directora' && user.role !== 'diq' && user.role !== 'iniciadora') {
      const start = new Date(year, month - 1, 1);
      const end   = new Date(year, month, 0, 23, 59, 59);
      const [tg, agg, creditos, sup] = await Promise.all([
        prisma.target.findUnique({ where: { userId_month_year: { userId: user.sapUserId, month, year } } }),
        prisma.sale.aggregate({
          where: { userId: user.sapUserId, saleDate: { gte: start, lte: end }, status: { not: 'cancelled' } },
          _sum: { amount: true },
        }),
        creditNotesTotal(user.sapUserId, start, new Date(year, month, 1)),
        user.supervisorId ? prisma.user.findUnique({ where: { id: user.supervisorId }, select: { name: true } }) : Promise.resolve(null),
      ]);
      const produccion = Math.max(0, Number(agg._sum.amount || 0) - creditos);
      const meta = Number(tg?.targetAmount ?? 0);
      return res.json({
        month, year, soloLectura: true,
        miMeta: meta, produccion,
        porcentaje: meta > 0 ? Math.round((produccion / meta) * 1000) / 10 : 0,
        asignadaPor: sup?.name ?? null,
      });
    }

    // Meta de UNIDAD asignada por Super Admin -- vive en UnitTarget, separada
    // de Target (que es la meta individual de cada miembro, incluida la
    // porcion personal de la directora dentro de su propia distribucion).
    // Ver comentario en schema.prisma sobre el bug que esto corrige.
    const unitTargetRow = await prisma.unitTarget.findUnique({
      where: { directoraId_month_year: { directoraId: user.sapUserId, month, year } },
    });
    const unitGoal = Number(unitTargetRow?.targetAmount ?? 0);
    // Meta propia (la define ella misma, independiente del Super Admin)
    const ownRow = await prisma.selfTarget.findUnique({
      where: { userId_month_year: { userId: user.sapUserId, month, year } },
    });
    const ownGoal = Number(ownRow?.targetAmount ?? 0);

    const subordinates = await miEquipoMetas(user);
    const allMembers = [
      { id: user.id, sapUserId: user.sapUserId, name: user.name, role: user.role, isDirectora: true },
      ...subordinates.map(s => ({ id: s.id, sapUserId: s.sapUserId, name: s.name, role: 'consultora', isDirectora: false })),
    ];

    const allIds = allMembers.map(m => m.sapUserId);
    const existingTargets = await prisma.target.findMany({
      where: { userId: { in: allIds }, month, year },
    });
    const targetMap = new Map(existingTargets.map(t => [t.userId, Number(t.targetAmount)]));

    const members = allMembers.map(m => ({
      id:            m.id,
      sapUserId:     m.sapUserId,
      name:          m.name,
      role:          m.role,
      isDirectora:   m.isDirectora,
      currentTarget: targetMap.get(m.sapUserId) ?? 0,
    }));

    const totalDistributed = members.reduce((s, m) => s + m.currentTarget, 0);

    res.json({ month, year, unitGoal, ownGoal, totalDistributed, members });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error cargando metas' });
  }
});

// PUT /api/dashboard/metas/propia  body: { month, year, amount, todoElAnio? }
// La directora / iniciadora / DEC define SU PROPIA meta de equipo (independiente de la del Super Admin).
router.put('/metas/propia', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    if (user.role !== 'directora' && user.role !== 'diq' && user.role !== 'iniciadora') {
      res.status(403).json({ error: 'No tienes permiso para definir una meta propia' });
      return;
    }
    const { month, year, amount, todoElAnio } = req.body as { month: number; year: number; amount: number; todoElAnio?: boolean };
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || typeof amount !== 'number' || !isFinite(amount) || amount < 0 || amount > 1e10) {
      res.status(400).json({ error: 'month, year y amount (>= 0) requeridos' });
      return;
    }
    const meses = todoElAnio ? Array.from({ length: 12 }, (_, i) => i + 1) : [month];
    await prisma.$transaction(meses.map(m =>
      prisma.selfTarget.upsert({
        where:  { userId_month_year: { userId: user.sapUserId, month: m, year } },
        create: { userId: user.sapUserId, month: m, year, targetAmount: amount, currency: 'DOP' },
        update: { targetAmount: amount },
      })
    ));
    res.json({ ok: true, meses: meses.length });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error guardando la meta propia' });
  }
});

// PUT /api/dashboard/metas — directora guarda distribucion
router.put('/metas', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    if (user.role !== 'directora' && user.role !== 'diq' && user.role !== 'iniciadora' && !user.isSuperAdmin) {
      res.status(403).json({ error: 'No tienes permiso para distribuir metas' });
      return;
    }

    const { month, year, targets, todoElAnio } = req.body as {
      month:   number;
      year:    number;
      targets: { sapUserId: string; amount: number }[];
      todoElAnio?: boolean; // mismo monto en los 12 meses del año
    };

    if (!month || !year || !Array.isArray(targets)) {
      res.status(400).json({ error: 'month, year y targets son requeridos' });
      return;
    }

    const allowedIds = new Set([
      user.sapUserId,
      ...(await miEquipoMetas(user)).map(s => s.sapUserId),
    ]);

    const forbidden = targets.find(t => !allowedIds.has(t.sapUserId));
    if (forbidden) {
      res.status(403).json({ error: 'No tienes permiso sobre ese usuario' });
      return;
    }

    const meses = todoElAnio ? Array.from({ length: 12 }, (_, i) => i + 1) : [month];
    const ops = targets.flatMap(t => meses.map(m =>
      prisma.target.upsert({
        where:  { userId_month_year: { userId: t.sapUserId, month: m, year } },
        create: { userId: t.sapUserId, month: m, year, targetAmount: t.amount, currency: 'DOP' },
        update: { targetAmount: t.amount },
      })
    ));

    await prisma.$transaction(ops);
    res.json({ ok: true, updated: targets.length });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error guardando metas' });
  }
});

// GET /api/dashboard/iniciadoras -- vista "celulas" para la directora: sus
// reclutas personales directas (inciadoraId = ella, viene de U_CodIni en SAP
// -- reclutamiento personal, NO tiene que ver con supervisorId/unidad SAP) y,
// recursivamente, las reclutas de sus reclutas.
// Extendido 30-sep-2026 a pedido de Padrino: antes se cortaba fijo en 2
// niveles (reclutas directas + reclutas de esas reclutas). El reclutamiento
// personal es en realidad una piramide de niveles arbitrarios (una Directora/
// DEC/Iniciadora puede tener sus propias iniciadoras, que a su vez tienen las
// suyas) -- se definio MAX_DEPTH=4 y desde 27-nov-2026 es 5. Cada nodo resta
// notas de credito activas igual que el resto del sistema (cancelled:false,
// excluidoManual:false). No toca el motor de comisiones (commissionService.ts).
const DASHBOARD_ITBIS = 1.18;
const INICIADORAS_MAX_DEPTH = 5; // 5 niveles desde 27-nov-2026 (antes 4)

interface IniciadoraRawNode {
  id: string;
  sapUserId: string;
  name: string;
  role: string;
  parentId: string;
  status: string | null;
  unidad: string | null;
  unidadId: string | null;
  porUnidad: boolean; // adoptada por pertenecer a la unidad (su iniciadora ya no existe)
}

interface IniciadoraTreeNode {
  sapUserId: string;
  name: string;
  role: string;
  status: string | null;
  unidad: string | null;
  unidadId: string | null;
  porUnidad: boolean;
  ventasPersonales: number;
  pedidosPersonales: number;
  metaPersonal: number;
  avancePersonal: number;
  activa: boolean;
  totalReclutas: number;
  reclutasActivas: number;
  produccionReclutas: number;
  produccionCelula: number;
  produccionNeta: number;
  reclutas: IniciadoraTreeNode[];
}

router.get('/iniciadoras', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    // DEC (antes DIQ) tambien puede tener reclutas personales propias (U_CodIni
    // en SAP) igual que una directora -- misma vista, mismos datos, solo que
    // filtrados por su propio id via inciadoraId (ver query de abajo).
    if (user.role !== 'directora' && user.role !== 'diq' && !user.isSuperAdmin) {
      res.status(403).json({ error: 'Esta vista es exclusiva para Directoras y DEC' });
      return;
    }

    const now   = new Date();
    const month = req.query.month ? parseInt(req.query.month as string) : now.getMonth() + 1;
    const year  = req.query.year  ? parseInt(req.query.year  as string) : now.getFullYear();
    // Periodo opcional (igual que /subordinates): ?tipo=trimestral|semestral&n=.. (año Mary Kay `year`)
    const tipoQ = String(req.query.tipo ?? 'mensual');
    const nQ = parseInt(String(req.query.n ?? ''), 10);
    const maxN = tipoQ === 'trimestral' ? 4 : tipoQ === 'semestral' ? 2 : 0;
    const periodo = maxN > 0 && Number.isInteger(nQ) && nQ >= 1 && nQ <= maxN ? buildPeriodo(tipoQ as Tipo, year, nQ) : null;
    const bounds = periodo ? periodoBounds(periodo) : null;
    const gte   = bounds ? bounds.start : new Date(year, month - 1, 1);
    const lt    = bounds ? bounds.end : new Date(year, month, 1);
    const monthsOfPeriod = periodo ? periodo.months : [{ y: year, m: month - 1 }];
    // Opt-in (filtro "Directoras" del front): incluir directoras debajo de ella en el arbol.
    // Por defecto NO se incluyen (pedido Padrino 01-oct-2026: relacion directora-a-directora tiene su propia vista).
    const incluirDirectoras = String(req.query.directoras ?? '') === '1';

    // Recorrido nivel por nivel (BFS) hasta INICIADORAS_MAX_DEPTH, guardando
    // parentId de cada nodo para poder reconstruir el arbol despues sin tener
    // que anidar `reclutas: { reclutas: { reclutas: ... } } }` a mano en el select.
    //
    // Pedido Padrino 01-oct-2026: una Directora NO debe aparecer como "recluta"
    // dentro de la celula personal de otra Directora/DEC, aunque U_CodIni asi
    // lo tenga en SAP (esa relacion directora-a-directora es real y se usa
    // para la Comision Tipo B / unidades descendientes -- tiene su propia
    // vista -- pero no debe mezclarse con esta vista de reclutamiento
    // personal). Por eso se excluye role:'directora' al bajar cada nivel: si
    // alguien reclutado resulta ser directora, ni ella ni su descendencia
    // entran al arbol de esta vista. El root (quien abre la pantalla) si
    // puede ser directora -- el filtro solo aplica a los niveles de abajo.
    // PERSONAL = RED DE RECLUTAMIENTO + UNIDAD (27-nov-2026, caso Alicia Mercado /
    // Mujeres Virtuosas). Una consultora cuya iniciadora ya no esta activa (o no
    // es alcanzable desde esta directora) queda fuera de la cadena de reclutamiento,
    // pero SAP la asigna al grupo (unidad) de la directora. Para no perderla a ella
    // ni a su equipo, toda persona de la unidad (supervisorId) que NO es alcanzable
    // por la cadena de iniciadoras de esta directora se agrega como recluta directa
    // marcada "Por unidad". No depende de por que se rompio la cadena (iniciadora
    // vacia, inactiva, de otra unidad o que paso por una directora hija). Sus propias
    // reclutas cuelgan de ella normalmente.
    const orphanIds = new Set<string>();
    if (user.role === 'directora') {
      // 1) todo lo alcanzable por iniciadora desde la directora (hasta 10 niveles, sin directoras)
      const reach = new Set<string>();
      let frontier: string[] = [user.id];
      for (let d = 0; d < 10 && frontier.length > 0; d++) {
        const rows = await prisma.user.findMany({
          where: { inciadoraId: { in: frontier }, role: { not: 'directora' } },
          select: { id: true },
        });
        const nuevos = rows.filter(r => !reach.has(r.id) && r.id !== user.id);
        nuevos.forEach(r => reach.add(r.id));
        frontier = nuevos.map(r => r.id);
      }
      // 2) personas de la unidad que no estan en esa cadena
      const unidad = await prisma.user.findMany({
        where: { supervisorId: user.id, id: { not: user.id }, role: { not: 'directora' } },
        select: { id: true, inciadoraId: true },
      });
      const fuera = unidad.filter(u => !reach.has(u.id));
      const fueraIds = new Set(fuera.map(u => u.id));
      // 3) solo las "raices": las que no cuelgan de otra persona tambien fuera de la cadena
      for (const u of fuera) {
        if (!u.inciadoraId || !fueraIds.has(u.inciadoraId)) orphanIds.add(u.id);
      }
    }

    const allNodes: IniciadoraRawNode[] = [];
    const nivelCounts: number[] = [];
    let parentIds: string[] = [user.id];
    const vistos = new Set<string>();

    for (let depth = 0; depth < INICIADORAS_MAX_DEPTH && parentIds.length > 0; depth++) {
      const nivel = await prisma.user.findMany({
        where: {
          ...(incluirDirectoras ? {} : { role: { not: 'directora' } }),
          OR: [
            { inciadoraId: { in: parentIds } },
            ...(depth === 0 && orphanIds.size > 0 ? [{ id: { in: [...orphanIds] } }] : []),
          ],
        },
        select: {
          id: true, sapUserId: true, name: true, role: true, status: true, inciadoraId: true,
          unitName: true, supervisorId: true, supervisor: { select: { name: true, unitName: true } },
        },
        orderBy: { name: 'asc' },
      });
      const nuevos = nivel.filter(n => !vistos.has(n.id) && n.id !== user.id);
      nivelCounts.push(nuevos.length);
      if (nuevos.length === 0) break;
      for (const n of nuevos) {
        vistos.add(n.id);
        const porUnidad = depth === 0 && orphanIds.has(n.id) && n.inciadoraId !== user.id;
        allNodes.push({
          id: n.id, sapUserId: n.sapUserId, name: n.name, role: n.role, status: n.status ?? null,
          unidad: n.role === 'directora' ? (n.unitName ?? n.name) : (n.supervisor ? (n.supervisor.unitName ?? n.supervisor.name) : null),
          unidadId: n.role === 'directora' ? n.id : (n.supervisorId ?? null),
          parentId: porUnidad ? user.id : n.inciadoraId!, porUnidad,
        });
      }
      parentIds = nuevos.map(n => n.id);
    }

    if (allNodes.length === 0) {
      res.json({ month, year, totalReclutas: 0, totalReclutasNivel2: 0, nivelCounts, produccionTotal: 0, iniciadoras: [] });
      return;
    }

    const allIds = allNodes.map(n => n.sapUserId);

    // Meta personal del periodo = suma de las metas mensuales de esos meses
    const metaRows = await prisma.target.findMany({
      where: { userId: { in: allIds }, OR: monthsOfPeriod.map(x => ({ month: x.m + 1, year: x.y })) },
      select: { userId: true, targetAmount: true },
    });
    const metaMap = new Map<string, number>();
    for (const t of metaRows) metaMap.set(t.userId, (metaMap.get(t.userId) ?? 0) + Number(t.targetAmount));

    const [ventas, creditos] = await Promise.all([
      prisma.sale.groupBy({
        by: ['userId'],
        where: { userId: { in: allIds }, saleDate: { gte, lt }, status: { not: 'cancelled' } },
        _sum: { amount: true },
        _count: { id: true },
      }),
      prisma.creditNote.groupBy({
        by: ['userId'],
        where: { userId: { in: allIds }, docDate: { gte, lt }, cancelled: false, excluidoManual: false },
        _sum: { amount: true },
      }),
    ]);

    const creditosMap = new Map(creditos.map(c => [c.userId, Number(c._sum.amount ?? 0)]));
    const ventasMap = new Map(ventas.map(v => [v.userId, {
      total:   Math.max(0, Number(v._sum.amount ?? 0) - (creditosMap.get(v.userId) ?? 0)),
      pedidos: v._count.id,
    }]));

    // children por parentId, para construir el arbol recursivamente
    const childrenByParent = new Map<string, IniciadoraRawNode[]>();
    for (const n of allNodes) {
      if (!childrenByParent.has(n.parentId)) childrenByParent.set(n.parentId, []);
      childrenByParent.get(n.parentId)!.push(n);
    }

    function buildNode(raw: IniciadoraRawNode): IniciadoraTreeNode {
      const v = ventasMap.get(raw.sapUserId);
      const ventasPersonales = v?.total ?? 0;

      const hijos = (childrenByParent.get(raw.id) ?? [])
        .map(buildNode)
        .sort((a, b) => (b.ventasPersonales + b.produccionReclutas) - (a.ventasPersonales + a.produccionReclutas));

      const produccionReclutas = hijos.reduce((s, h) => s + h.ventasPersonales + h.produccionReclutas, 0);

      return {
        sapUserId:          raw.sapUserId,
        name:                raw.name,
        role:                raw.role,
        status:              raw.status,
        unidad:              raw.unidad,
        unidadId:            raw.unidadId,
        porUnidad:           raw.porUnidad,
        ventasPersonales,
        pedidosPersonales:   v?.pedidos ?? 0,
        metaPersonal:        metaMap.get(raw.sapUserId) ?? 0,
        avancePersonal:      (metaMap.get(raw.sapUserId) ?? 0) > 0 ? Math.round((ventasPersonales / (metaMap.get(raw.sapUserId) ?? 1)) * 1000) / 10 : 0,
        activa:              ventasPersonales > 0,
        totalReclutas:       hijos.length,
        reclutasActivas:     hijos.filter(h => h.activa).length,
        produccionReclutas,
        produccionCelula:    ventasPersonales + produccionReclutas,
        produccionNeta:      produccionReclutas / DASHBOARD_ITBIS,
        reclutas:            hijos,
      };
    }

    const nivel1Raw = allNodes.filter(n => n.parentId === user.id);
    const result = nivel1Raw
      .map(buildNode)
      .sort((a, b) => b.produccionCelula - a.produccionCelula);

    const produccionTotal = result.reduce((s, n) => s + n.produccionCelula, 0);

    res.json({
      month, year,
      totalReclutas:       nivelCounts[0] ?? 0,
      totalReclutasNivel2: nivelCounts[1] ?? 0,
      nivelCounts,
      totalRed:            allNodes.length,
      incluyeDirectoras:   incluirDirectoras,
      produccionTotal,
      iniciadoras: result,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error cargando iniciadoras' });
  }
});

// GET /api/dashboard/directoras-hijas?month=&year=
// Pedido Padrino 04-oct-2026: la directora "madre" ve, solo como acumulado
// (sin detalle de ventas), cuanto lleva la produccion de cada una de sus
// directoras hijas directas (1era linea). "Hija" = role 'directora' cuyo
// supervisorId O inciadoraId apunta a la madre (supervisorId es lo que usa
// commissionService.ts / Tipo B; inciadoraId es U_CodIni de SAP -- se
// aceptan ambas para no perder hijas segun como este cargado el dato).
// La produccion de cada hija = ella + sus miembros (supervisorId = hija),
// misma definicion de "unidad" que Tipo B, neta de notas de credito activas.
// Solo informativo -- no toca el motor de comisiones.
router.get('/directoras-hijas', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user  = req.user!;
    const now   = new Date();
    const month = parseInt(req.query.month as string) || now.getMonth() + 1;
    const year  = parseInt(req.query.year  as string) || now.getFullYear();
    const gte   = new Date(year, month - 1, 1);
    const lt    = new Date(year, month, 1);

    const hijas = await prisma.user.findMany({
      where: {
        role: 'directora',
        id: { not: user.id },
        // Arbol manual (Super Admin) REEMPLAZA a SAP: si la directora tiene
        // madreManualId, solo cuenta para esa madre; si no, rige SAP.
        OR: [
          { madreManualId: user.id },
          { madreManualId: null, OR: [{ supervisorId: user.id }, { inciadoraId: user.id }] },
        ],
      },
      select: { id: true, sapUserId: true, name: true, unitName: true },
      orderBy: { name: 'asc' },
    });

    if (hijas.length === 0) {
      res.json({ month, year, directoras: [], total: 0, totalNeta: 0 });
      return;
    }

    const miembros = await prisma.user.findMany({
      where: { supervisorId: { in: hijas.map(h => h.id) } },
      select: { sapUserId: true, supervisorId: true },
    });

    // sapUserId -> id de la hija a la que cuenta. Una hija cuenta siempre para
    // si misma, aunque tambien sea miembro de otra hija (evita doble conteo).
    const ownerOf = new Map<string, string>();
    for (const h of hijas) ownerOf.set(h.sapUserId, h.id);
    const miembrosCount = new Map<string, number>();
    for (const m of miembros) {
      if (!m.supervisorId || ownerOf.has(m.sapUserId)) continue;
      ownerOf.set(m.sapUserId, m.supervisorId);
      miembrosCount.set(m.supervisorId, (miembrosCount.get(m.supervisorId) ?? 0) + 1);
    }
    const allIds = [...ownerOf.keys()];

    const [ventas, creditos] = await Promise.all([
      prisma.sale.groupBy({
        by: ['userId'],
        where: { userId: { in: allIds }, saleDate: { gte, lt }, status: { not: 'cancelled' } },
        _sum: { amount: true },
      }),
      prisma.creditNote.groupBy({
        by: ['userId'],
        where: { userId: { in: allIds }, docDate: { gte, lt }, cancelled: false, excluidoManual: false },
        _sum: { amount: true },
      }),
    ]);

    const bruta = new Map<string, number>();
    for (const v of ventas) {
      const owner = ownerOf.get(v.userId);
      if (owner) bruta.set(owner, (bruta.get(owner) ?? 0) + Number(v._sum.amount ?? 0));
    }
    for (const c of creditos) {
      const owner = ownerOf.get(c.userId);
      if (owner) bruta.set(owner, (bruta.get(owner) ?? 0) - Number(c._sum.amount ?? 0));
    }

    const directoras = hijas
      .map(h => {
        const produccion = Math.max(0, bruta.get(h.id) ?? 0);
        return {
          sapUserId:      h.sapUserId,
          name:           h.name,
          unitName:       h.unitName,
          miembros:       miembrosCount.get(h.id) ?? 0,
          produccion,
          produccionNeta: produccion / DASHBOARD_ITBIS,
        };
      })
      .sort((a, b) => b.produccion - a.produccion);

    const total = directoras.reduce((s, d) => s + d.produccion, 0);

    res.json({ month, year, directoras, total, totalNeta: total / DASHBOARD_ITBIS });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error cargando directoras hijas' });
  }
});

export default router;
