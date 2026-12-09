import { Router, Response } from 'express';
import { authenticateJWT } from '../middleware/auth';
import { prisma } from '../utils/prisma';
import { AuthRequest } from '../types';
import { buildPeriodo, periodoBounds, Tipo } from './reportes';
import { syncProductos } from '../services/productosService';
import { requireModulo, MODULO_KEYS } from '../utils/permissions';

const router = Router();

// Notas de credito (no canceladas, no excluidas a mano) de una persona en un rango.
// Bug reportado 26-oct-2026: varias vistas por persona del Super Admin mostraban la
// compra bruta sin restar NC, distinto de lo que ve la propia persona en su dashboard.
async function creditosDe(userId: string, gte: Date, lt: Date): Promise<number> {
  const r = await prisma.creditNote.aggregate({
    where: { userId, docDate: { gte, lt }, cancelled: false, excluidoManual: false },
    _sum: { amount: true },
  });
  return Number(r._sum.amount ?? 0);
}


const ITBIS = 1.18;

function getUnitRate(bruta: number): number {
  if (bruta >= 550_000) return 0.14;
  if (bruta >= 450_000) return 0.08;
  if (bruta >= 1)       return 0.06;
  return 0;
}

function requireSuperAdmin(req: AuthRequest, res: Response): boolean {
  if (!req.user?.isSuperAdmin) {
    res.status(403).json({ error: 'Acceso restringido a Super Admin' });
    return false;
  }
  return true;
}

// GET /api/superadmin/overview?month=5&year=2026
router.get('/overview', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, [...MODULO_KEYS, 'compras'])) return;

    const now = new Date();
    const month = req.query.month ? parseInt(req.query.month as string) : now.getMonth() + 1;
    const year  = req.query.year  ? parseInt(req.query.year  as string) : now.getFullYear();

    const gte = new Date(year, month - 1, 1);
    const lt  = new Date(year, month, 1);

    const directoras = await prisma.user.findMany({
      where: { role: 'directora' },
      select: { id: true, sapUserId: true, name: true, unitName: true },
      orderBy: { name: 'asc' },
    });

    const unidades = await Promise.all(directoras.map(async (dir) => {
      // id: { not: dir.id } -- salvaguarda: si por algun dato viejo de sync la
      // directora quedo asignada como su propia supervisora, no se cuenta a
      // si misma dos veces (una explicita + una como "miembro").
      const miembros = await prisma.user.findMany({
        where: { supervisorId: dir.id, id: { not: dir.id } },
        select: { sapUserId: true },
      });
      const sapIds = [dir.sapUserId, ...miembros.map(m => m.sapUserId)];

      const result = await prisma.sale.aggregate({
        where: { userId: { in: sapIds }, saleDate: { gte, lt }, status: { not: 'cancelled' } },
        _sum: { amount: true },
        _count: { id: true },
      });

      const creditAgg = await prisma.creditNote.aggregate({
        where: { userId: { in: sapIds }, docDate: { gte, lt }, cancelled: false, excluidoManual: false },
        _sum: { amount: true },
      });
      const compraBruta = Math.max(0, Number(result._sum.amount ?? 0) - Number(creditAgg._sum.amount ?? 0));
      const compraNeta  = compraBruta / ITBIS;
      const rate        = getUnitRate(compraBruta);
      const comision    = compraNeta * rate;

      return {
        directoraId: dir.id,
        sapUserId:   dir.sapUserId,
        nombre:      dir.name,
        unidad:      dir.unitName ?? dir.name,
        miembros:    sapIds.length,
        compraBruta,
        compraNeta,
        rate,
        comision,
        pedidos:     result._count.id,
      };
    }));

    unidades.sort((a, b) => b.compraBruta - a.compraBruta);

    const totalBruta    = unidades.reduce((s, u) => s + u.compraBruta, 0);
    const totalNeta     = unidades.reduce((s, u) => s + u.compraNeta, 0);
    const totalComision = unidades.reduce((s, u) => s + u.comision, 0);
    const totalPedidos  = unidades.reduce((s, u) => s + u.pedidos, 0);

    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd   = new Date(todayStart.getTime() + 86400000);
    const yestStart  = new Date(todayStart.getTime() - 86400000);
    const [todayAgg, yestAgg] = await Promise.all([
      prisma.sale.aggregate({ where: { saleDate: { gte: todayStart, lt: todayEnd }, status: { not: 'cancelled' } }, _sum: { amount: true } }),
      prisma.sale.aggregate({ where: { saleDate: { gte: yestStart,  lt: todayStart }, status: { not: 'cancelled' } }, _sum: { amount: true } }),
    ]);
    const todaySales     = Number(todayAgg._sum.amount ?? 0);
    const yesterdaySales = Number(yestAgg._sum.amount  ?? 0);
    const todaySalesNeta     = todaySales / ITBIS;
    const yesterdaySalesNeta = yesterdaySales / ITBIS;

    const prevMonth = month === 1 ? 12 : month - 1;
    const prevYear  = month === 1 ? year - 1 : year;
    const prevGte   = new Date(prevYear, prevMonth - 1, 1);
    const prevLt    = new Date(prevYear, prevMonth, 1);
    const prevMonthAgg = await prisma.sale.aggregate({
      where: { saleDate: { gte: prevGte, lt: prevLt }, status: { not: 'cancelled' } },
      _sum: { amount: true },
    });
    const lastMonthBruta = Number(prevMonthAgg._sum.amount ?? 0);
    const lastMonthNeta  = lastMonthBruta / ITBIS;

    const activeUserIds = await prisma.sale.findMany({
      where: { saleDate: { gte, lt }, status: { not: 'cancelled' } },
      select: { userId: true },
      distinct: ['userId'],
    });
    const consultorasActivas = activeUserIds.length;

    const prevActiveUserIds = await prisma.sale.findMany({
      where: { saleDate: { gte: prevGte, lt: prevLt }, status: { not: 'cancelled' } },
      select: { userId: true },
      distinct: ['userId'],
    });
    const lastMonthConsultorasActivas = prevActiveUserIds.length;

    const unidadesActivas = unidades.filter(u => u.compraBruta > 0).length;
    const prevUnidadesActivas = await (async () => {
      let count = 0;
      for (const dir of directoras) {
        const miembros = await prisma.user.findMany({ where: { supervisorId: dir.id }, select: { sapUserId: true } });
        const sapIds = [dir.sapUserId, ...miembros.map(m => m.sapUserId)];
        const r = await prisma.sale.aggregate({
          where: { userId: { in: sapIds }, saleDate: { gte: prevGte, lt: prevLt }, status: { not: 'cancelled' } },
          _sum: { amount: true },
        });
        if (Number(r._sum.amount ?? 0) > 0) count++;
      }
      return count;
    })();

    const topSalesGroups = await prisma.sale.groupBy({
      by: ['userId'],
      where: { saleDate: { gte, lt }, status: { not: 'cancelled' } },
      _sum: { amount: true },
      orderBy: { _sum: { amount: 'desc' } },
      take: 10,
    });
    const topIds   = topSalesGroups.map(s => s.userId);
    const topUsers = await prisma.user.findMany({ where: { sapUserId: { in: topIds } }, select: { sapUserId: true, name: true, role: true } });
    const rankingPersonas = topSalesGroups
      .map(s => {
        const u = topUsers.find(u => u.sapUserId === s.userId);
        const ventas = Number(s._sum.amount ?? 0);
        return { sapUserId: s.userId, name: u?.name ?? s.userId, role: u?.role ?? '', ventas, ventasNeta: ventas / ITBIS };
      })
      .slice(0, 5);

    // "Total Metas" = suma de metas de UNIDAD asignadas por Super Admin (no la
    // suma de Target, que ahora son las metas individuales resultantes de
    // distribuir esa meta -- sumarlas daria numeros inconsistentes segun si
    // cada directora ya distribuyo o no. Ver comentario en schema.prisma).
    const metasAgg = await prisma.unitTarget.aggregate({
      where: { month, year },
      _sum: { targetAmount: true },
    });
    const totalMetas = Number(metasAgg._sum.targetAmount ?? 0);

    res.json({
      month, year,
      resumen: {
        totalBruta, totalNeta, totalComision, totalPedidos,
        unidadesCount: unidades.length,
        todaySales, yesterdaySales, lastMonthBruta,
        todaySalesNeta, yesterdaySalesNeta, lastMonthNeta,
        consultorasActivas, lastMonthConsultorasActivas,
        unidadesActivas, lastMonthUnidadesActivas: prevUnidadesActivas,
        totalMetas,
      },
      unidades,
      rankingPersonas,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    res.status(500).json({ error: msg });
  }
});

// GET /api/superadmin/search?q=lucia
router.get('/search', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['persona', 'consultoras', 'iniciadoras', 'unidad', 'historial', 'arbol', 'alertas', 'directoras'])) return;
    const q = (req.query.q as string ?? '').trim();
    if (q.length < 2) { res.json([]); return; }

    const users = await prisma.user.findMany({
      where: {
        name: { contains: q, mode: 'insensitive' },
        isSuperAdmin: false,
        localPassword: null,
      },
      select: {
        id: true, sapUserId: true, name: true, role: true, unitName: true,
        supervisor: { select: { name: true, unitName: true } },
      },
      orderBy: { name: 'asc' },
      take: 20,
    });

    res.json(users);
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/superadmin/user/:sapUserId?month=5&year=2026
router.get('/user/:sapUserId', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['persona', 'consultoras', 'directoras', 'iniciadoras', 'unidad', 'historial', 'arbol'])) return;

    const now   = new Date();
    const month = req.query.month ? parseInt(req.query.month as string) : now.getMonth() + 1;
    const year  = req.query.year  ? parseInt(req.query.year  as string) : now.getFullYear();
    const gte   = new Date(year, month - 1, 1);
    const lt    = new Date(year, month, 1);

    const user = await prisma.user.findUnique({
      where: { sapUserId: req.params.sapUserId as string },
      include: {
        supervisor:   { select: { name: true, sapUserId: true, unitName: true } },
        subordinates: { select: { name: true, sapUserId: true } },
        reclutas:     { select: { name: true, sapUserId: true, role: true } },
      },
    });
    if (!user) { res.status(404).json({ error: 'Usuario no encontrado' }); return; }

    const ventasMesRaw = await prisma.sale.aggregate({
      where: { userId: user.sapUserId, saleDate: { gte, lt }, status: { not: 'cancelled' } },
      _sum: { amount: true }, _count: { id: true },
    });
    const creditosMes = await creditosDe(user.sapUserId, gte, lt);
    const ventasMes = { ...ventasMesRaw, _sum: { amount: Math.max(0, Number(ventasMesRaw._sum.amount ?? 0) - creditosMes) } };

    const meta = await prisma.target.findUnique({
      where: { userId_month_year: { userId: user.sapUserId, month, year } },
    });

    const historial = await Promise.all(
      Array.from({ length: 6 }, (_, i) => {
        const d = new Date(year, month - 1 - i, 1);
        return { month: d.getMonth() + 1, year: d.getFullYear() };
      }).map(async ({ month: m, year: y }) => {
        const s = new Date(y, m - 1, 1);
        const e = new Date(y, m, 1);
        const r = await prisma.sale.aggregate({
          where: { userId: user.sapUserId, saleDate: { gte: s, lt: e }, status: { not: 'cancelled' } },
          _sum: { amount: true }, _count: { id: true },
        });
        const cr = await creditosDe(user.sapUserId, s, e);
        return { month: m, year: y, ventas: Math.max(0, Number(r._sum.amount ?? 0) - cr), pedidos: r._count.id };
      })
    );

    const ultimasVentas = await prisma.sale.findMany({
      where: { userId: user.sapUserId, status: { not: 'cancelled' } },
      orderBy: { saleDate: 'desc' },
      take: 10,
      select: { sapDocNum: true, amount: true, saleDate: true, status: true },
    });

    res.json({
      user: {
        id: user.id, sapUserId: user.sapUserId, name: user.name,
        email: user.email, role: user.role, unitName: user.unitName,
        supervisor: user.supervisor,
        subordinadasCount: user.subordinates.length,
        reclutasCount: user.reclutas.length,
        reclutas: user.reclutas,
      },
      mesActual: {
        month, year,
        ventas:  Number(ventasMes._sum.amount ?? 0),
        pedidos: ventasMes._count.id,
        meta:    Number(meta?.targetAmount ?? 0),
      },
      historial: historial.reverse(),
      ultimasVentas,
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/superadmin/unit/:directoraId?month=5&year=2026
router.get('/unit/:directoraId', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['unidad', 'directoras', 'ranking'])) return;

    const now   = new Date();
    const month = req.query.month ? parseInt(req.query.month as string) : now.getMonth() + 1;
    const year  = req.query.year  ? parseInt(req.query.year  as string) : now.getFullYear();
    const gte   = new Date(year, month - 1, 1);
    const lt    = new Date(year, month, 1);

    const directora = await prisma.user.findUnique({
      where: { id: req.params.directoraId as string },
      select: { id: true, sapUserId: true, name: true, unitName: true },
    });
    if (!directora) { res.status(404).json({ error: 'Directora no encontrada' }); return; }

    // id: { not: directora.id } -- salvaguarda: evita que la directora aparezca
    // duplicada (una vez como directora, otra como "miembro" de si misma) si
    // algun dato viejo de sync la dejo con supervisorId = su propio id.
    const miembros = await prisma.user.findMany({
      where: { supervisorId: directora.id, id: { not: directora.id } },
      select: { id: true, sapUserId: true, name: true },
      orderBy: { name: 'asc' },
    });

    const allMembers = [
      { id: directora.id, sapUserId: directora.sapUserId, name: directora.name, esDirectora: true },
      ...miembros.map(m => ({ ...m, esDirectora: false })),
    ];

    const detalle = await Promise.all(allMembers.map(async m => {
      const r = await prisma.sale.aggregate({
        where: { userId: m.sapUserId, saleDate: { gte, lt }, status: { not: 'cancelled' } },
        _sum: { amount: true }, _count: { id: true },
      });
      const meta = await prisma.target.findUnique({
        where: { userId_month_year: { userId: m.sapUserId, month, year } },
      });
      const ventas  = Math.max(0, Number(r._sum.amount ?? 0) - await creditosDe(m.sapUserId, gte, lt));
      const metaAmt = Number(meta?.targetAmount ?? 0);
      return {
        ...m,
        ventas,
        pedidos: r._count.id,
        meta: metaAmt,
        pct: metaAmt > 0 ? Math.min((ventas / metaAmt) * 100, 100) : 0,
      };
    }));

    detalle.sort((a, b) => b.ventas - a.ventas);

    const totalBruta = detalle.reduce((s, m) => s + m.ventas, 0);

    res.json({
      directora: { ...directora, unidad: directora.unitName ?? directora.name },
      month, year,
      totalBruta,
      totalNeta: totalBruta / ITBIS,
      miembros: detalle,
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/superadmin/historial-directoras?q= -- lista de directoras para la pestaña "Historial Directoras"
router.get('/historial-directoras', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['historial'])) return;
    const q = String(req.query.q ?? '').trim();
    const items = await prisma.user.findMany({
      where: {
        role: 'directora',
        ...(q ? { name: { contains: q, mode: 'insensitive' as const } } : {}),
      },
      select: { id: true, sapUserId: true, name: true, unitName: true, status: true, _count: { select: { subordinates: true } } },
      orderBy: { name: 'asc' },
    });
    res.json({
      items: items.map(d => ({
        id: d.id, sapUserId: d.sapUserId, name: d.name, unitName: d.unitName, status: d.status,
        miembros: d._count.subordinates,
      })),
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/superadmin/historial-directora/:id?tipo=mensual|trimestral|semestral|anual&year=2026&n=3
// Historial de compras (ordenes + notas de credito) de UNA directora en un periodo, mas el
// total de su unidad. Periodos del año Mary Kay (ver reportes.ts). Solo lectura.
router.get('/historial-directora/:id', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['historial'])) return;
    const tipo = String(req.query.tipo ?? 'mensual') as Tipo;
    if (!['mensual', 'trimestral', 'semestral', 'anual'].includes(tipo)) {
      res.status(400).json({ error: 'tipo invalido (mensual, trimestral, semestral, anual)' });
      return;
    }
    const year = parseInt(String(req.query.year ?? ''), 10);
    if (!year || year < 2020 || year > new Date().getFullYear() + 1) {
      res.status(400).json({ error: 'year invalido' });
      return;
    }
    const maxN = tipo === 'mensual' ? 12 : tipo === 'trimestral' ? 4 : tipo === 'semestral' ? 2 : 1;
    const n = tipo === 'anual' ? 1 : parseInt(String(req.query.n ?? ''), 10);
    if (!n || n < 1 || n > maxN) {
      res.status(400).json({ error: `n invalido para ${tipo} (1-${maxN})` });
      return;
    }

    const dir = await prisma.user.findUnique({
      where: { id: String(req.params.id) },
      select: { id: true, sapUserId: true, name: true, unitName: true, role: true, status: true },
    });
    if (!dir || dir.role !== 'directora') {
      res.status(404).json({ error: 'Directora no encontrada' });
      return;
    }

    const periodo = buildPeriodo(tipo, year, n);
    const { start, end } = periodoBounds(periodo);

    const [sales, notes, miembros] = await Promise.all([
      prisma.sale.findMany({
        where: { userId: dir.sapUserId, saleDate: { gte: start, lt: end }, status: { not: 'cancelled' } },
        orderBy: { saleDate: 'desc' },
        select: { id: true, sapDocNum: true, sapOrderId: true, saleDate: true, amount: true, status: true },
      }),
      prisma.creditNote.findMany({
        where: { userId: dir.sapUserId, docDate: { gte: start, lt: end }, cancelled: false, excluidoManual: false },
        orderBy: { docDate: 'desc' },
        select: { id: true, sapDocNum: true, docDate: true, amount: true, comments: true },
      }),
      prisma.user.findMany({
        where: { supervisorId: dir.id, id: { not: dir.id } },
        select: { sapUserId: true, name: true },
      }),
    ]);

    const ventasBruta = sales.reduce((s, x) => s + Number(x.amount), 0);
    const ncTotal = notes.reduce((s, x) => s + Number(x.amount), 0);
    const personalBruta = Math.max(0, ventasBruta - ncTotal);

    // Unidad completa (directora + consultoras): suma de la produccion neta de NC de cada persona
    const ids = [dir.sapUserId, ...miembros.map(m => m.sapUserId)];
    const [salesAgg, ncAgg] = await Promise.all([
      prisma.sale.groupBy({
        by: ['userId'], _sum: { amount: true },
        where: { userId: { in: ids }, saleDate: { gte: start, lt: end }, status: { not: 'cancelled' } },
      }),
      prisma.creditNote.groupBy({
        by: ['userId'], _sum: { amount: true },
        where: { userId: { in: ids }, docDate: { gte: start, lt: end }, cancelled: false, excluidoManual: false },
      }),
    ]);
    const ncMap = new Map(ncAgg.map(a => [a.userId, Number(a._sum.amount ?? 0)]));
    let unidadBruta = 0;
    for (const a of salesAgg) unidadBruta += Math.max(0, Number(a._sum.amount ?? 0) - (ncMap.get(a.userId) ?? 0));

    res.json({
      directora: { id: dir.id, sapUserId: dir.sapUserId, name: dir.name, unitName: dir.unitName, status: dir.status },
      periodo: {
        tipo, year, n, label: periodo.label,
        desde: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-01`,
        hasta: new Date(end.getTime() - 86_400_000).toISOString().slice(0, 10),
      },
      resumen: {
        pedidos: sales.length, ventasBruta, ncTotal, personalBruta, personalNeta: personalBruta / ITBIS,
        unidadBruta, unidadNeta: unidadBruta / ITBIS, consultoras: miembros.length,
      },
      ordenes: sales.map(s => ({
        id: s.id, sapDocNum: s.sapDocNum, sapOrderId: s.sapOrderId, fecha: s.saleDate.toISOString().slice(0, 10),
        amount: Number(s.amount), status: s.status,
      })),
      notasCredito: notes.map(c => ({
        id: c.id, sapDocNum: c.sapDocNum, fecha: c.docDate.toISOString().slice(0, 10), amount: Number(c.amount), comments: c.comments,
      })),
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/superadmin/sales-report
router.get('/sales-report', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['ranking', 'directoras', 'compras'])) return;

    const { startDate, endDate, unitId } = req.query as Record<string, string>;

    const now = new Date();
    const gte = startDate ? new Date(startDate) : new Date(now.getFullYear(), now.getMonth(), 1);
    const lt  = endDate   ? new Date(new Date(endDate).setDate(new Date(endDate).getDate() + 1)) : new Date(now.getFullYear(), now.getMonth() + 1, 1);

    let userIds: string[] | undefined;
    if (unitId) {
      const directora = await prisma.user.findUnique({ where: { id: unitId } });
      if (!directora) { res.status(404).json({ error: 'Unidad no encontrada' }); return; }
      const miembros = await prisma.user.findMany({
        where: { supervisorId: unitId },
        select: { sapUserId: true },
      });
      userIds = [directora.sapUserId, ...miembros.map(m => m.sapUserId)];
    }

    const users = await prisma.user.findMany({
      where: {
        isSuperAdmin: false,
        localPassword: null,
        ...(userIds ? { sapUserId: { in: userIds } } : {}),
      },
      select: {
        id: true, sapUserId: true, name: true, role: true, unitName: true, status: true,
        supervisorId: true, inciadoraId: true,
        supervisor: { select: { name: true, unitName: true } },
        iniciadora: { select: { name: true } },
      },
      orderBy: { name: 'asc' },
    });

    const rows = await Promise.all(users.map(async u => {
      const r = await prisma.sale.aggregate({
        where: { userId: u.sapUserId, saleDate: { gte, lt }, status: { not: 'cancelled' } },
        _sum: { amount: true },
        _count: { id: true },
      });
      const creditAgg = await prisma.creditNote.aggregate({
        where: { userId: u.sapUserId, docDate: { gte, lt }, cancelled: false, excluidoManual: false },
        _sum: { amount: true },
      });
      const totalBruta = Math.max(0, Number(r._sum.amount ?? 0) - Number(creditAgg._sum.amount ?? 0));
      const totalNeta  = totalBruta / ITBIS;
      const pedidos    = r._count.id;

      let unidad    = '—';
      let directora = '—';
      if (u.role === 'directora') {
        unidad    = u.unitName ?? u.name;
        directora = u.name;
      } else if (u.supervisor) {
        unidad    = u.supervisor.unitName ?? u.supervisor.name;
        directora = u.supervisor.name;
      }

      return {
        sapUserId: u.sapUserId, nombre: u.name, rol: u.role,
        unidad, directora, totalBruta, totalNeta, pedidos,
        promedio: pedidos > 0 ? totalBruta / pedidos : 0,
        // Ids estables para filtrar (no por nombre)
        directoraId: u.role === 'directora' ? u.id : (u.supervisorId ?? null),
        iniciadoraId: u.inciadoraId ?? null,
        iniciadoraNombre: u.iniciadora?.name ?? null,
        status: u.status ?? null,
      };
    }));

    rows.sort((a, b) => b.totalBruta - a.totalBruta);

    const unidadMap = new Map<string, {
      unidad: string; directora: string;
      totalBruta: number; totalNeta: number; pedidos: number; miembros: number;
    }>();
    for (const r of rows) {
      const key = r.unidad;
      if (!unidadMap.has(key)) {
        unidadMap.set(key, { unidad: r.unidad, directora: r.directora, totalBruta: 0, totalNeta: 0, pedidos: 0, miembros: 0 });
      }
      const u = unidadMap.get(key)!;
      u.totalBruta += r.totalBruta;
      u.totalNeta  += r.totalNeta;
      u.pedidos    += r.pedidos;
      u.miembros   += 1;
    }

    const porUnidad = Array.from(unidadMap.values())
      .map(u => ({
        ...u,
        rate:     getUnitRate(u.totalBruta),
        comision: u.totalNeta * getUnitRate(u.totalBruta),
      }))
      .sort((a, b) => b.totalBruta - a.totalBruta);

    res.json({
      startDate: gte.toISOString().slice(0, 10),
      endDate:   new Date(lt.getTime() - 1).toISOString().slice(0, 10),
      totalRegistros: rows.length,
      porPersona: rows,
      porUnidad,
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/superadmin/metas
router.get('/metas', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['metas'])) return;
    const month = parseInt(req.query.month as string) || new Date().getMonth() + 1;
    const year  = parseInt(req.query.year  as string) || new Date().getFullYear();

    // rol: directora (default) | iniciadora | diq. Iniciadoras y DEC tienen meta propia (de su
    // celula) y distribuyen entre sus asociadas directas (inciadoraId), igual que la directora con su unidad.
    const rolQ = String(req.query.rol ?? 'directora');
    const rol = ['directora', 'iniciadora', 'diq'].includes(rolQ) ? rolQ : 'directora';
    const directorasRaw = await prisma.user.findMany({
      where: { role: rol },
      include: { subordinates: true, reclutas: { select: { id: true, sapUserId: true, name: true, role: true } } },
      orderBy: { name: 'asc' },
    });
    const directoras = directorasRaw.map(d => ({
      ...d,
      subordinates: rol === 'directora' ? d.subordinates : d.reclutas.filter(r => r.role !== 'directora' && r.id !== d.id),
    }));

    // Produccion neta del mes por persona (ventas - notas de credito, piso 0), en 2 consultas
    const gte = new Date(year, month - 1, 1);
    const lt  = new Date(year, month, 1);
    const idsAll = [...new Set(directoras.flatMap(d => [d.sapUserId, ...d.subordinates.map(s => s.sapUserId)]))];
    const [ventasG, creditosG] = await Promise.all([
      prisma.sale.groupBy({ by: ['userId'], where: { userId: { in: idsAll }, saleDate: { gte, lt }, status: { not: 'cancelled' } }, _sum: { amount: true } }),
      prisma.creditNote.groupBy({ by: ['userId'], where: { userId: { in: idsAll }, docDate: { gte, lt }, cancelled: false, excluidoManual: false }, _sum: { amount: true } }),
    ]);
    const prodMap = new Map<string, number>();
    for (const v of ventasG) prodMap.set(v.userId, Number(v._sum.amount ?? 0));
    for (const c of creditosG) prodMap.set(c.userId, (prodMap.get(c.userId) ?? 0) - Number(c._sum.amount ?? 0));
    const prodDe = (id: string) => Math.max(0, prodMap.get(id) ?? 0);

    const grupos = await Promise.all(directoras.map(async (d) => {
      // Meta de UNIDAD -- vive en UnitTarget, no en Target (ver comentario en
      // schema.prisma). "Meta Directora" en esta tabla es el numero que el
      // Super Admin le asigno a toda la unidad, no la meta personal de la
      // directora dentro de su propia distribucion.
      const dirTarget = await prisma.unitTarget.findUnique({
        where: { directoraId_month_year: { directoraId: d.sapUserId, month, year } },
      });

      const miembros = await Promise.all(d.subordinates.map(async (s) => {
        const t = await prisma.target.findUnique({
          where: { userId_month_year: { userId: s.sapUserId, month, year } },
        });
        return {
          id:        s.id,
          sapUserId: s.sapUserId,
          name:      s.name,
          role:      s.role,
          meta:      t ? Number(t.targetAmount) : 0,
          ventas:    Math.round(prodDe(s.sapUserId)),
        };
      }));

      return {
        // Produccion del grupo completo (directora + miembros) y de la directora sola
        produccionGrupo:     Math.round(prodDe(d.sapUserId) + d.subordinates.reduce((a, s) => a + prodDe(s.sapUserId), 0)),
        produccionDirectora: Math.round(prodDe(d.sapUserId)),
        directoraId:     d.id,
        directoraSapId:  d.sapUserId,
        directoraNombre: d.name,
        unidad:          d.unitName ?? '',
        directoraMeta:   dirTarget ? Number(dirTarget.targetAmount) : 0,
        miembros,
      };
    }));

    const aroma = await prisma.aromaTarget.findUnique({ where: { month_year: { month, year } } });
    res.json({ month, year, grupos, metaAroma: aroma ? Number(aroma.targetAmount) : 0 });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// POST /api/superadmin/productos/sync -- baja de SAP el catalogo (precio lista 1) a la tabla local
router.post('/productos/sync', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdmin(req, res)) return;
    const r = await syncProductos();
    res.json({ ok: true, ...r });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

// PUT /api/superadmin/metas/aroma  { month, year, amount } -- meta propia de la distribuidora
router.put('/metas/aroma', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdmin(req, res)) return;
    const { month, year, amount } = req.body as { month: number; year: number; amount: number };
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || typeof amount !== 'number' || !isFinite(amount) || amount < 0) {
      res.status(400).json({ error: 'month, year y amount (>= 0) requeridos' });
      return;
    }
    const r = await prisma.aromaTarget.upsert({
      where:  { month_year: { month, year } },
      create: { month, year, targetAmount: amount, currency: 'DOP', updatedById: req.user!.id },
      update: { targetAmount: amount, updatedById: req.user!.id },
    });
    res.json({ ok: true, metaAroma: Number(r.targetAmount) });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// PUT /api/superadmin/metas
router.put('/metas', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdmin(req, res)) return;
    const { month, year, targets, todoElAnio } = req.body as {
      month: number;
      year:  number;
      // tipo: 'unidad' = meta de la unidad/celula (UnitTarget); 'individual' = meta personal (Target).
      targets: { sapUserId: string; amount: number; tipo?: 'unidad' | 'individual' }[];
      // true: aplica el mismo monto a los 12 meses del año (meses 1..12 de `year`)
      todoElAnio?: boolean;
    };

    if (!month || !year || !Array.isArray(targets)) {
      return res.status(400).json({ error: 'month, year, targets required' });
    }
    const meses = todoElAnio ? Array.from({ length: 12 }, (_, i) => i + 1) : [month];

    // El campo "Meta Directora" de este panel es la meta de UNIDAD (asignada
    // por Super Admin), NO la meta personal de la directora -- esas van a
    // tablas distintas para no pisarse entre si (ver schema.prisma). Se
    // distingue consultando el role real de cada sapUserId recibido.
    const sapIds = targets.map(t => t.sapUserId);
    const users = await prisma.user.findMany({
      where: { sapUserId: { in: sapIds } },
      select: { sapUserId: true, role: true },
    });
    const roleMap = new Map(users.map(u => [u.sapUserId, u.role]));

    const ops = targets.flatMap(t => meses.map(m => {
      const esUnidad = t.tipo ? t.tipo === 'unidad' : roleMap.get(t.sapUserId) === 'directora';
      if (esUnidad) {
        return prisma.unitTarget.upsert({
          where:  { directoraId_month_year: { directoraId: t.sapUserId, month: m, year } },
          create: { directoraId: t.sapUserId, month: m, year, targetAmount: t.amount, currency: 'DOP' },
          update: { targetAmount: t.amount },
        });
      }
      return prisma.target.upsert({
        where:  { userId_month_year: { userId: t.sapUserId, month: m, year } },
        create: { userId: t.sapUserId, month: m, year, targetAmount: t.amount, currency: 'DOP' },
        update: { targetAmount: t.amount },
      });
    }));

    await prisma.$transaction(ops);
    res.json({ ok: true, updated: targets.length, meses: meses.length });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/superadmin/iniciadoras?month=5&year=2026
router.get('/iniciadoras', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['iniciadoras'])) return;

    const now   = new Date();
    const month = req.query.month ? parseInt(req.query.month as string) : now.getMonth() + 1;
    const year  = req.query.year  ? parseInt(req.query.year  as string) : now.getFullYear();
    const gte   = new Date(year, month - 1, 1);
    const lt    = new Date(year, month, 1);

    const iniciadoras = await prisma.user.findMany({
      where: { role: { in: ['iniciadora', 'diq'] } },
      select: {
        id: true, sapUserId: true, name: true, role: true, unitName: true, status: true,
        supervisor: { select: { name: true, unitName: true } },
        reclutas: {
          select: { id: true, sapUserId: true, name: true, role: true, status: true },
          orderBy: { name: 'asc' },
        },
      },
      orderBy: { name: 'asc' },
    });

    const result = await Promise.all(iniciadoras.map(async (ini) => {
      if (ini.reclutas.length === 0) {
        return {
          id: ini.id, sapUserId: ini.sapUserId, name: ini.name,
          role: ini.role, status: ini.status ?? null,
          unidad: ini.supervisor?.unitName ?? ini.supervisor?.name ?? '—',
          totalReclutas: 0, reclutasActivas: 0,
          produccionBruta: 0, produccionNeta: 0,
          reclutas: [],
        };
      }

      const reclutaIds = ini.reclutas.map(r => r.sapUserId);

      // Bug reportado 30-sep-2026 (mismo caso que dashboard.ts /iniciadoras):
      // faltaba restar notas de credito, quedando inconsistente con el resto
      // del sistema.
      const [ventas, creditos] = await Promise.all([
        prisma.sale.groupBy({
          by: ['userId'],
          where: {
            userId: { in: reclutaIds },
            saleDate: { gte, lt },
            status: { not: 'cancelled' },
          },
          _sum: { amount: true },
          _count: { id: true },
        }),
        prisma.creditNote.groupBy({
          by: ['userId'],
          where: { userId: { in: reclutaIds }, docDate: { gte, lt }, cancelled: false, excluidoManual: false },
          _sum: { amount: true },
        }),
      ]);

      const creditosMap = new Map(creditos.map(c => [c.userId, Number(c._sum.amount ?? 0)]));

      const ventasMap = new Map(ventas.map(v => [v.userId, {
        total:   Math.max(0, Number(v._sum.amount ?? 0) - (creditosMap.get(v.userId) ?? 0)),
        pedidos: v._count.id,
      }]));

      const reclutasDetalle = ini.reclutas.map(r => {
        const v = ventasMap.get(r.sapUserId);
        return {
          sapUserId: r.sapUserId,
          name:      r.name,
          role:      r.role,
          status:    r.status ?? null,
          ventas:    v?.total   ?? 0,
          pedidos:   v?.pedidos ?? 0,
          activa:    (v?.total ?? 0) > 0,
        };
      });

      reclutasDetalle.sort((a, b) => b.ventas - a.ventas);

      const produccionBruta = reclutasDetalle.reduce((s, r) => s + r.ventas, 0);
      const reclutasActivas = reclutasDetalle.filter(r => r.activa).length;

      return {
        id: ini.id, sapUserId: ini.sapUserId, name: ini.name,
        role: ini.role, status: ini.status ?? null,
        unidad: ini.supervisor?.unitName ?? ini.supervisor?.name ?? '—',
        totalReclutas:   ini.reclutas.length,
        reclutasActivas,
        produccionBruta,
        produccionNeta:  produccionBruta / ITBIS,
        reclutas:        reclutasDetalle,
      };
    }));

    result.sort((a, b) => b.produccionBruta - a.produccionBruta);

    res.json({ month, year, iniciadoras: result });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/superadmin/consultoras -- lista plana de todas las consultoras/iniciadoras/diq del sistema
router.get('/consultoras', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['consultoras'])) return;

    const now   = new Date();
    const month = req.query.month ? parseInt(req.query.month as string) : now.getMonth() + 1;
    const year  = req.query.year  ? parseInt(req.query.year  as string) : now.getFullYear();
    const gte   = new Date(year, month - 1, 1);
    const lt    = new Date(year, month, 1);

    const users = await prisma.user.findMany({
      where: {
        role: { in: ['consultora', 'iniciadora', 'diq'] },
        isSuperAdmin: false,
      },
      select: {
        id: true, sapUserId: true, name: true, role: true, unitName: true, status: true,
        supervisorId: true, inciadoraId: true,
        supervisor: { select: { name: true, unitName: true } },
        iniciadora: { select: { name: true } },
      },
      orderBy: { name: 'asc' },
    });

    const rows = await Promise.all(users.map(async u => {
      const r = await prisma.sale.aggregate({
        where: { userId: u.sapUserId, saleDate: { gte, lt }, status: { not: 'cancelled' } },
        _sum: { amount: true },
        _count: { id: true },
      });
      return {
        id: u.id, sapUserId: u.sapUserId, name: u.name, role: u.role,
        unidad: u.unitName ?? u.supervisor?.unitName ?? u.supervisor?.name ?? '—',
        ventas: Math.max(0, Number(r._sum.amount ?? 0) - await creditosDe(u.sapUserId, gte, lt)),
        pedidos: r._count.id,
        status: u.status ?? null,
        // Ids estables para filtrar por unidad / iniciadora (no por nombre)
        directoraId: u.supervisorId ?? null,
        directoraName: u.supervisor?.name ?? null,
        iniciadoraId: u.inciadoraId ?? null,
        iniciadoraName: u.iniciadora?.name ?? null,
      };
    }));

    res.json({ month, year, consultoras: rows });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// ─── Arbol manual de directoras ───────────────────────────────────────────────
// Pedido Padrino 06-oct-2026: SAP no tiene bien cargada la relacion directora
// madre -> directora hija (U_CodIni / GroupCode), y TI no puede corregirlo. El
// Super Admin la arma a mano (cambia ~1 vez al mes). Se guarda en
// User.madreManualId y SOLO afecta vistas informativas (tarjeta "Produccion
// de directoras / grupos" de /dashboard/directoras-hijas). El motor de
// comisiones (Tipo B) NO lo usa.

// GET /api/superadmin/directoras-arbol -- todas las directoras con su madre manual y la que sugiere SAP
router.get('/directoras-arbol', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['arbol', 'alertas', 'reportes'])) return;

    const directoras = await prisma.user.findMany({
      where: { role: 'directora', isSuperAdmin: false },
      select: {
        id: true, sapUserId: true, name: true, unitName: true,
        madreManualId: true, supervisorId: true, inciadoraId: true,
      },
      orderBy: { name: 'asc' },
    });
    const ids = new Set(directoras.map(d => d.id));

    res.json({
      directoras: directoras.map(d => {
        // Madre(s) que SAP sugiere: solo cuentan si tambien son directoras
        const sapMadres = [d.supervisorId, d.inciadoraId]
          .filter((x): x is string => !!x && x !== d.id && ids.has(x));
        return {
          id: d.id, sapUserId: d.sapUserId, name: d.name, unitName: d.unitName,
          madreManualId: d.madreManualId,
          sapMadreIds: [...new Set(sapMadres)],
        };
      }),
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// PUT /api/superadmin/directoras-arbol/:id  body: { madreId: string | null }
// madreId null = quitar la asignacion manual (vuelve a regir lo que diga SAP)
router.put('/directoras-arbol/:id', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdmin(req, res)) return;

    const hijaId  = String(req.params.id);
    const madreId = req.body?.madreId === null || req.body?.madreId === undefined
      ? null : String(req.body.madreId);

    const hija = await prisma.user.findUnique({ where: { id: hijaId }, select: { id: true, role: true } });
    if (!hija || hija.role !== 'directora') {
      res.status(404).json({ error: 'La directora no existe' });
      return;
    }

    if (madreId) {
      if (madreId === hijaId) {
        res.status(400).json({ error: 'Una directora no puede ser su propia madre' });
        return;
      }
      const madre = await prisma.user.findUnique({ where: { id: madreId }, select: { id: true, role: true } });
      if (!madre || madre.role !== 'directora') {
        res.status(400).json({ error: 'La madre debe ser una directora' });
        return;
      }

      // Evitar ciclos: subir por la cadena manual de la madre; si aparece la
      // hija, A->B->...->A.
      let cursor: string | null = madreId;
      const visto = new Set<string>();
      while (cursor && !visto.has(cursor)) {
        if (cursor === hijaId) {
          res.status(400).json({ error: 'Esa asignacion crearia un ciclo en el arbol' });
          return;
        }
        visto.add(cursor);
        const up: { madreManualId: string | null } | null = await prisma.user.findUnique({
          where: { id: cursor }, select: { madreManualId: true },
        });
        cursor = up?.madreManualId ?? null;
      }
    }

    await prisma.user.update({ where: { id: hijaId }, data: { madreManualId: madreId } });
    res.json({ ok: true, id: hijaId, madreManualId: madreId });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Correccion manual de la fecha de una compra (30-nov-2026).
// Caso: pedido confirmado un dia pero facturado en SAP con otra fecha (cierre de
// mes). saleDate es la fecha efectiva que leen todas las vistas; con
// saleDateManual=true el sync no la pisa. Solo Super Admin.
// ─────────────────────────────────────────────────────────────────────────────
const fechaSaleSelect = {
  id: true, sapOrderId: true, sapDocNum: true, userId: true, amount: true, status: true,
  saleDate: true, saleDateManual: true, saleDateOriginal: true, saleDateNote: true,
  user: { select: { name: true } },
} as const;

function mapFechaSale(s: any) {
  return {
    id: s.id,
    sapOrderId: s.sapOrderId,
    sapDocNum: s.sapDocNum,
    userId: s.userId,
    userName: s.user?.name ?? s.userId,
    amount: Number(s.amount),
    status: s.status,
    saleDate: s.saleDate,
    saleDateManual: s.saleDateManual,
    saleDateOriginal: s.saleDateOriginal,
    saleDateNote: s.saleDateNote,
  };
}

// GET /api/superadmin/sale-dates?q=NUMERO — busca por DocNum / DocEntry. Sin q: lista las corregidas.
router.get('/sale-dates', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdmin(req, res)) return;
    const q = String(req.query.q ?? '').trim();
    if (!q) {
      const rows = await prisma.sale.findMany({
        where: { saleDateManual: true },
        orderBy: { saleDate: 'desc' },
        take: 200,
        select: fechaSaleSelect,
      });
      res.json({ data: rows.map(mapFechaSale), corregidas: true });
      return;
    }
    const num = /^\d+$/.test(q) ? parseInt(q, 10) : null;
    const rows = await prisma.sale.findMany({
      where: {
        OR: [
          ...(num !== null ? [{ sapDocNum: num }] : []),
          { sapOrderId: q },
          { sapDocEntry: q },
        ],
      },
      orderBy: { saleDate: 'desc' },
      take: 20,
      select: fechaSaleSelect,
    });
    res.json({ data: rows.map(mapFechaSale), corregidas: false });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// PUT /api/superadmin/sale-dates/:id  body: { date: 'YYYY-MM-DD', note?: string }
router.put('/sale-dates/:id', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdmin(req, res)) return;
    const id = req.params.id as string;
    const date = String(req.body?.date ?? '');
    const note = req.body?.note ? String(req.body.note).slice(0, 200) : null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { res.status(400).json({ error: 'Fecha invalida, usa YYYY-MM-DD' }); return; }
    const nueva = new Date(date); // medianoche UTC, igual que DocDate de SAP
    if (isNaN(nueva.getTime())) { res.status(400).json({ error: 'Fecha invalida' }); return; }

    const actual = await prisma.sale.findUnique({ where: { id }, select: { saleDate: true, saleDateManual: true, saleDateOriginal: true } });
    if (!actual) { res.status(404).json({ error: 'Compra no encontrada' }); return; }

    const updated = await prisma.sale.update({
      where: { id },
      data: {
        saleDate: nueva,
        saleDateManual: true,
        // conserva la fecha de SAP: la ya guardada, o la que tenia antes de esta primera correccion
        saleDateOriginal: actual.saleDateManual ? actual.saleDateOriginal : actual.saleDate,
        saleDateNote: note,
      },
      select: fechaSaleSelect,
    });
    res.json({ ok: true, data: mapFechaSale(updated) });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// DELETE /api/superadmin/sale-dates/:id — deshace la correccion y restaura la fecha de SAP
router.delete('/sale-dates/:id', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdmin(req, res)) return;
    const id = req.params.id as string;
    const actual = await prisma.sale.findUnique({ where: { id }, select: { saleDate: true, saleDateManual: true, saleDateOriginal: true } });
    if (!actual) { res.status(404).json({ error: 'Compra no encontrada' }); return; }
    if (!actual.saleDateManual) { res.status(400).json({ error: 'Esta compra no tiene fecha corregida' }); return; }
    const updated = await prisma.sale.update({
      where: { id },
      data: {
        saleDate: actual.saleDateOriginal ?? actual.saleDate,
        saleDateManual: false,
        saleDateOriginal: null,
        saleDateNote: null,
      },
      select: fechaSaleSelect,
    });
    res.json({ ok: true, data: mapFechaSale(updated) });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

export default router;
