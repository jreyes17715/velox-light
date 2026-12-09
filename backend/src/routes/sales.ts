import { Router, Response } from 'express';
import { authenticateJWT } from '../middleware/auth';
import { AuthRequest } from '../types';
import { prisma } from '../utils/prisma';
import { tieneModulo, MODULOS_PERFIL } from '../utils/permissions';

const router = Router();

// GET /api/sales
router.get('/', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const { userId, startDate, endDate, status, q, minAmount, maxAmount, page = '1', limit = '20' } = req.query as Record<string, string>;

    const targetUserId = userId || user.sapUserId;

    // Verificar autorización: solo puede ver sus propias ventas, las de sus
    // subordinadas, o cualquiera si es superadmin (agregado 12-ago-2026 al
    // mover el historial de ventas a la pestaña "Ventas y Producción" dentro
    // de Mi Perfil -- superadmin puede ver el perfil de cualquier usuario via
    // /profile/:userId, pero esta ruta no tenia el mismo bypass).
    if (targetUserId !== user.sapUserId && !tieneModulo(user, MODULOS_PERFIL)) {
      let permitido = user.subordinates.some((s) => s.sapUserId === targetUserId);
      // Fusion Compras y Produccion (25-nov-2026): tambien puede ver el historial de
      // las personas de su celula de reclutamiento (hasta 5 niveles por iniciadora).
      if (!permitido && (user.role === 'directora' || user.role === 'diq')) {
        let parentIds: string[] = [user.id];
        for (let depth = 0; depth < 5 && parentIds.length > 0 && !permitido; depth++) {
          const nivel = await prisma.user.findMany({
            where: { inciadoraId: { in: parentIds } },
            select: { id: true, sapUserId: true },
          });
          if (nivel.some(n => n.sapUserId === targetUserId)) permitido = true;
          parentIds = nivel.map(n => n.id);
        }
      }
      if (!permitido) {
        res.status(403).json({ error: 'Forbidden: cannot access this user data' });
        return;
      }
    }

    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);

    const where: Record<string, unknown> = { userId: targetUserId };
    if (startDate) where.saleDate = { ...(where.saleDate as object || {}), gte: new Date(startDate) };
    if (endDate) where.saleDate = { ...(where.saleDate as object || {}), lte: new Date(endDate) };
    if (status) where.status = status;
    // Busqueda por numero de orden (DocEntry o DocNum de SAP)
    const qTrim = (q ?? '').trim();
    if (qTrim) {
      const or: Record<string, unknown>[] = [{ sapOrderId: { contains: qTrim } }];
      if (/^\d+$/.test(qTrim) && qTrim.length < 10) or.push({ sapDocNum: parseInt(qTrim, 10) });
      where.OR = or;
    }
    // Rango de monto
    const min = minAmount !== undefined && minAmount !== '' ? Number(minAmount) : null;
    const max = maxAmount !== undefined && maxAmount !== '' ? Number(maxAmount) : null;
    if ((min !== null && isFinite(min)) || (max !== null && isFinite(max))) {
      where.amount = {
        ...(min !== null && isFinite(min) ? { gte: min } : {}),
        ...(max !== null && isFinite(max) ? { lte: max } : {}),
      };
    }

    const [data, total] = await Promise.all([
      prisma.sale.findMany({
        where,
        orderBy: { saleDate: 'desc' },
        skip: (pageNum - 1) * limitNum,
        take: limitNum,
      }),
      prisma.sale.count({ where }),
    ]);
    // Suma de TODO lo filtrado (no solo la pagina), sin canceladas
    const agg = await prisma.sale.aggregate({ where: { ...where, status: status || { not: 'cancelled' } }, _sum: { amount: true } });

    res.json({
      data: data.map((s) => ({
        id: s.id,
        sapOrderId: s.sapOrderId,
        sapDocNum: s.sapDocNum,
        amount: Number(s.amount),
        currency: s.currency,
        saleDate: s.saleDate,
        status: s.status,
        userId: s.userId,
        isManualInvoice: s.isManualInvoice,
      })),
      page: pageNum,
      limit: limitNum,
      total,
      totalAmount: Number(agg._sum.amount ?? 0),
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error fetching sales' });
  }
});

export default router;
