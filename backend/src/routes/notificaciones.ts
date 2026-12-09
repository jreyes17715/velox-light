import { Router, Response } from 'express';
import { authenticateJWT } from '../middleware/auth';
import { prisma } from '../utils/prisma';
import { AuthRequest } from '../types';
import { requireModulo, tieneModulo, MODULOS_PERFIL } from '../utils/permissions';
import {
  DEFAULTS, TIPOS_AUTO, TipoAuto, Audiencia, getSettings, runAutoAlerts, enviarAviso,
} from '../services/notificationService';

const router = Router();

// ============================================================================
// /api/notificaciones -- campanita + popups (cualquier usuario autenticado) y
// administracion de alertas (Super Admin). Logica de generacion en
// services/notificationService.ts. El orden de las rutas importa: las
// especificas ('/popups', '/leer-todas', '/admin/...') van antes de '/:id/...'.
// ============================================================================

const POPUP_MAX_DIAS = 3; // un popup mas viejo que esto ya no se muestra

function requireSuperAdmin(req: AuthRequest, res: Response): boolean {
  if (!req.user?.isSuperAdmin) {
    res.status(403).json({ error: 'Acceso restringido a Super Admin' });
    return false;
  }
  return true;
}

// GET /api/notificaciones -- ultimas 40 del usuario + no leidas + config de cumpleaños
router.get('/', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const [items, unread, settings] = await Promise.all([
      prisma.notification.findMany({
        where: { userId }, orderBy: { createdAt: 'desc' }, take: 40,
        select: { id: true, tipo: true, titulo: true, mensaje: true, readAt: true, createdAt: true },
      }),
      prisma.notification.count({ where: { userId, readAt: null } }),
      getSettings(),
    ]);
    const c = settings.cumpleanos;
    res.json({
      unread,
      items: items.map(n => ({ ...n, leida: !!n.readAt })),
      cumpleanos: { enabled: c.enabled, titulo: c.titulo, mensaje: c.mensaje },
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/notificaciones/historial?userId=&tipo=&page=&limit=
// Historial completo (paginado) para el perfil. Cada quien ve el suyo;
// el Super Admin puede ver el de cualquier persona (userId = id interno).
router.get('/historial', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const me = req.user!;
    const target = typeof req.query.userId === 'string' && req.query.userId ? req.query.userId : me.id;
    if (target !== me.id && !tieneModulo(me, MODULOS_PERFIL)) {
      res.status(403).json({ error: 'Sin permiso para ver este historial' });
      return;
    }
    const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(String(req.query.limit ?? '20'), 10) || 20));
    const where: { userId: string; tipo?: string } = { userId: target };
    if (typeof req.query.tipo === 'string' && req.query.tipo) where.tipo = req.query.tipo;

    const [total, items, tipos] = await Promise.all([
      prisma.notification.count({ where }),
      prisma.notification.findMany({
        where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit,
        select: { id: true, tipo: true, titulo: true, mensaje: true, readAt: true, createdAt: true },
      }),
      prisma.notification.groupBy({ by: ['tipo'], where: { userId: target }, _count: { id: true } }),
    ]);
    res.json({
      data: items.map(n => ({ ...n, leida: !!n.readAt })),
      page, limit, total,
      tipos: tipos.map(t => ({ tipo: t.tipo, count: t._count.id })),
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/notificaciones/popups -- popups pendientes de mostrar
router.get('/popups', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const desde = new Date(Date.now() - POPUP_MAX_DIAS * 86_400_000);
    const items = await prisma.notification.findMany({
      where: { userId: req.user!.id, popup: true, popupShownAt: null, createdAt: { gte: desde } },
      orderBy: { createdAt: 'asc' }, take: 5,
      select: { id: true, tipo: true, titulo: true, mensaje: true, createdAt: true },
    });
    res.json({ items });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// POST /api/notificaciones/leer-todas
router.post('/leer-todas', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const r = await prisma.notification.updateMany({
      where: { userId: req.user!.id, readAt: null }, data: { readAt: new Date() },
    });
    res.json({ ok: true, count: r.count });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// ─── Tarjetas / avisos de directoras, DEC e iniciadoras a su equipo ──────────
// (16-oct-2026) Quien tiene gente a su cargo puede enviarle avisos con el mismo
// sistema de notificaciones (campanita + popup opcional). "A su cargo" = las
// subordinadas del usuario (unidad si es directora; reclutas si es DEC/iniciadora)
// mas sus reclutas directas. Nunca puede escribirle a alguien fuera de ese grupo.

const ROLES_EMISORES = ['directora', 'diq', 'iniciadora'];
const MAX_ENVIOS_DIA = 20;

async function miEquipo(me: NonNullable<AuthRequest['user']>) {
  const base = (me as unknown as { subordinates: { id: string }[] }).subordinates ?? [];
  const reclutas = await prisma.user.findMany({ where: { inciadoraId: me.id }, select: { id: true } });
  const ids = Array.from(new Set([...base.map(s => s.id), ...reclutas.map(r => r.id)])).filter(id => id !== me.id);
  if (ids.length === 0) return [];
  return prisma.user.findMany({
    where: { id: { in: ids }, isSuperAdmin: false, role: { not: 'empleado' } },
    select: { id: true, sapUserId: true, name: true, role: true },
    orderBy: { name: 'asc' },
  });
}

// GET /api/notificaciones/mi-equipo -- a quien puede enviarle tarjetas
router.get('/mi-equipo', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const me = req.user!;
    const puede = me.isSuperAdmin || ROLES_EMISORES.includes(me.role);
    const items = puede ? await miEquipo(me) : [];
    res.json({ puede: puede && items.length > 0, items });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// POST /api/notificaciones/enviar  body: { titulo, mensaje, popup, destino: 'equipo' | 'persona', valor?: sapUserId }
router.post('/enviar', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const me = req.user!;
    if (!ROLES_EMISORES.includes(me.role) && !me.isSuperAdmin) {
      res.status(403).json({ error: 'No tienes permiso para enviar tarjetas' });
      return;
    }
    const b = req.body ?? {};
    const titulo = String(b.titulo ?? '').trim();
    const mensaje = String(b.mensaje ?? '').trim();
    if (!titulo || titulo.length > 120 || !mensaje || mensaje.length > 400) {
      res.status(400).json({ error: 'Título (máx. 120) y mensaje (máx. 400) son obligatorios' });
      return;
    }

    const hace24h = new Date(Date.now() - 24 * 3600_000);
    const recientes = await prisma.announcement.count({ where: { createdById: me.id, createdAt: { gte: hace24h } } });
    if (!me.isSuperAdmin && recientes >= MAX_ENVIOS_DIA) {
      res.status(429).json({ error: `Alcanzaste el máximo de ${MAX_ENVIOS_DIA} envíos en 24 horas` });
      return;
    }

    const equipo = await miEquipo(me);
    let destinatarios: { ids: string[]; label: string; tipo: string; valor: string | null };
    if (b.destino === 'persona') {
      const p = equipo.find(x => x.sapUserId === String(b.valor ?? ''));
      if (!p) { res.status(403).json({ error: 'Esa persona no está en tu equipo' }); return; }
      destinatarios = { ids: [p.id], label: p.name, tipo: 'persona', valor: p.sapUserId };
    } else if (b.destino === 'equipo') {
      if (equipo.length === 0) { res.status(400).json({ error: 'No tienes personas a tu cargo' }); return; }
      destinatarios = { ids: equipo.map(x => x.id), label: `Mi equipo (${equipo.length})`, tipo: 'equipo', valor: me.id };
    } else {
      res.status(400).json({ error: 'Destino inválido' });
      return;
    }

    // Se firma el mensaje para que quien lo recibe sepa de parte de quien viene
    const firmado = `${mensaje}\n— ${me.name}`;
    const r = await enviarAviso({
      titulo, mensaje: firmado, popup: !!b.popup, audiencia: { tipo: 'todos' }, createdById: me.id, destinatarios,
    });
    res.json({ ok: true, ...r });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/notificaciones/mis-envios -- lo que yo he enviado
router.get('/mis-envios', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const items = await prisma.announcement.findMany({
      where: { createdById: req.user!.id }, orderBy: { createdAt: 'desc' }, take: 30,
      select: { id: true, titulo: true, mensaje: true, popup: true, audienciaLabel: true, recipients: true, createdAt: true },
    });
    res.json({ items });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// ─── Administracion (Super Admin) ────────────────────────────────────────────

// GET /api/notificaciones/admin/config -- tipos automaticos con su configuracion actual
router.get('/admin/config', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['alertas'])) return;
    const settings = await getSettings();
    res.json({ tipos: TIPOS_AUTO.map(t => ({ ...settings[t], defaultTitulo: DEFAULTS[t].titulo, defaultMensaje: DEFAULTS[t].mensaje })) });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// PUT /api/notificaciones/admin/config/:tipo  body: { enabled, popup, titulo, mensaje } | { reset: true }
router.put('/admin/config/:tipo', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdmin(req, res)) return;
    const tipo = String(req.params.tipo) as TipoAuto;
    if (!TIPOS_AUTO.includes(tipo)) {
      res.status(404).json({ error: 'Tipo de alerta desconocido' });
      return;
    }
    const body = req.body ?? {};
    if (body.reset === true) {
      await prisma.notificationSetting.deleteMany({ where: { tipo } });
      res.json({ ok: true, reset: true });
      return;
    }
    const titulo = String(body.titulo ?? '').trim();
    const mensaje = String(body.mensaje ?? '').trim();
    if (!titulo || titulo.length > 120 || !mensaje || mensaje.length > 400) {
      res.status(400).json({ error: 'Titulo (max 120) y mensaje (max 400) son obligatorios' });
      return;
    }
    const data = { enabled: !!body.enabled, popup: !!body.popup, titulo, mensaje };
    await prisma.notificationSetting.upsert({ where: { tipo }, create: { tipo, ...data }, update: data });
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// POST /api/notificaciones/admin/avisos  body: { titulo, mensaje, popup, audiencia: {tipo, valor?} }
router.post('/admin/avisos', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdmin(req, res)) return;
    const b = req.body ?? {};
    const titulo = String(b.titulo ?? '').trim();
    const mensaje = String(b.mensaje ?? '').trim();
    if (!titulo || titulo.length > 120 || !mensaje || mensaje.length > 400) {
      res.status(400).json({ error: 'Titulo (max 120) y mensaje (max 400) son obligatorios' });
      return;
    }
    const a = b.audiencia ?? {};
    let audiencia: Audiencia;
    if (a.tipo === 'todos') audiencia = { tipo: 'todos' };
    else if (a.tipo === 'rol' && ['directora', 'consultora', 'diq', 'iniciadora'].includes(a.valor)) audiencia = { tipo: 'rol', valor: a.valor };
    else if ((a.tipo === 'unidad' || a.tipo === 'persona') && typeof a.valor === 'string' && a.valor) audiencia = { tipo: a.tipo, valor: a.valor };
    else {
      res.status(400).json({ error: 'Audiencia invalida' });
      return;
    }
    const r = await enviarAviso({ titulo, mensaje, popup: !!b.popup, audiencia, createdById: req.user!.id });
    if (r.recipients === 0) {
      res.status(400).json({ error: 'La audiencia elegida no tiene destinatarios', id: r.id });
      return;
    }
    res.json({ ok: true, ...r });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/notificaciones/admin/avisos -- historial
router.get('/admin/avisos', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['alertas'])) return;
    const rows = await prisma.announcement.findMany({ orderBy: { createdAt: 'desc' }, take: 30 });
    const autores = await prisma.user.findMany({ where: { id: { in: Array.from(new Set(rows.map(r => r.createdById))) } }, select: { id: true, name: true } });
    const nombre = new Map(autores.map(a => [a.id, a.name]));
    res.json({ items: rows.map(r => ({ ...r, remitente: nombre.get(r.createdById) ?? null })) });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// POST /api/notificaciones/admin/ejecutar  body: { silencioso?: boolean } -- corre el generador ahora
router.post('/admin/ejecutar', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireSuperAdmin(req, res)) return;
    const silencioso = typeof req.body?.silencioso === 'boolean' ? req.body.silencioso : undefined;
    const r = await runAutoAlerts({ silencioso });
    if (!r) {
      res.status(409).json({ error: 'Ya hay una corrida en curso, intenta en unos segundos' });
      return;
    }
    res.json({ ok: true, ...r });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// ─── Por notificacion (despues de las rutas especificas) ────────────────────

// POST /api/notificaciones/:id/leer
router.post('/:id/leer', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    await prisma.notification.updateMany({
      where: { id: String(req.params.id), userId: req.user!.id, readAt: null }, data: { readAt: new Date() },
    });
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// POST /api/notificaciones/:id/popup-visto -- marca el popup como mostrado (y la notificacion como leida)
router.post('/:id/popup-visto', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const now = new Date();
    await prisma.notification.updateMany({
      where: { id: String(req.params.id), userId: req.user!.id }, data: { popupShownAt: now, readAt: now },
    });
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

export default router;
