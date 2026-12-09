import { Router, Response } from 'express';
import { authenticateJWT } from '../middleware/auth';
import { prisma } from '../utils/prisma';
import { AuthRequest } from '../types';
import { hoyRD } from './cumpleanos';
import { puedeVer } from './ficha';
import { tieneModulo, requireModulo } from '../utils/permissions';

const router = Router();

// ============================================================================
// MI MARKETING (pedido Padrino 12-oct-2026): bitacora PERSONAL de compradoras.
// Cada usuario registra a mano a las personas a las que le vende (fuera de SAP,
// o de su equipo SAP si quiere darles seguimiento propio), anota compras,
// llamadas, "no contesto", etc., y programa un recordatorio de seguimiento
// ("volver a preguntar en 15 dias"). Nada de esto se escribe en SAP.
//
// Privacidad (confirmado por Padrino): cada duena ve solo lo suyo; el Super
// Admin puede LEER (nunca modificar) la bitacora de cualquiera.
// Los recordatorios los convierte en Notification el generador de alertas
// (services/notificationService.ts, tipo 'marketing_recordatorio').
// ============================================================================

const ESTADOS = ['atraccion', 'interes', 'asesoria', 'demostracion', 'compra', 'fidelizacion'];
const TIPOS_ENTRADA = ['compra', 'llamada', 'no_contesto', 'whatsapp', 'visita', 'nota'];

const noon = (iso: string) => new Date(`${iso}T12:00:00.000Z`);
const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const reFecha = /^\d{4}-\d{2}-\d{2}$/;

function parseFecha(v: unknown): Date | null | 'invalida' {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || !reFecha.test(v)) return 'invalida';
  const d = noon(v);
  if (isNaN(d.getTime()) || d.getUTCFullYear() < 2020 || d.getUTCFullYear() > 2100) return 'invalida';
  return d;
}

function limpiarTexto(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
}

function limpiarTel(v: unknown): string | null | 'invalido' {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string') return 'invalido';
  const t = v.trim();
  if (!t) return null;
  return /^[0-9+()\-\s.]{5,30}$/.test(t) ? t : 'invalido';
}

// "hoy" (hora de Republica Dominicana) como fecha a mediodia UTC, comparable con proximoSeguimiento
function hoyNoon(): Date {
  const h = hoyRD();
  return new Date(Date.UTC(h.y, h.m, h.d, 12));
}

const SELECT_CONTACTO = {
  id: true, nombre: true, telefono: true, email: true, notas: true, estado: true,
  proximoSeguimiento: true, seguimientoMotivo: true, ultimaCompra: true, ultimoContacto: true,
  createdAt: true, ownerId: true,
  linkedUser: { select: { sapUserId: true, name: true, role: true } },
} as const;

type ViewerReq = AuthRequest & { user: NonNullable<AuthRequest['user']> };

// Duena de los datos a leer: ella misma, o (solo Super Admin, solo lectura) la indicada
function duenaDeLectura(req: ViewerReq): string {
  const q = typeof req.query.ownerId === 'string' ? req.query.ownerId : '';
  return tieneModulo(req.user, ['crm']) && q ? q : req.user.id; // Super Admin / empleado con CRM: solo lectura
}

function fila(c: {
  id: string; nombre: string; telefono: string | null; estado: string;
  proximoSeguimiento: Date | null; seguimientoMotivo: string | null;
  ultimaCompra: Date | null; ultimoContacto: Date | null;
  linkedUser: { sapUserId: string; name: string; role: string } | null;
}, hoy: Date, agg?: { count: number; monto: number }) {
  const prox = c.proximoSeguimiento;
  return {
    id: c.id, nombre: c.nombre, telefono: c.telefono, estado: c.estado,
    sap: c.linkedUser ? { sapUserId: c.linkedUser.sapUserId, role: c.linkedUser.role } : null,
    proximoSeguimiento: prox ? isoDate(prox) : null,
    seguimientoMotivo: c.seguimientoMotivo,
    vencido: !!prox && prox.getTime() < hoy.getTime(),
    hoy: !!prox && prox.getTime() === hoy.getTime(),
    ultimaCompra: c.ultimaCompra ? isoDate(c.ultimaCompra) : null,
    ultimoContacto: c.ultimoContacto ? isoDate(c.ultimoContacto) : null,
    comprasCount: agg?.count ?? 0,
    comprasMonto: agg?.monto ?? 0,
  };
}

// Recalcula ultimaCompra / ultimoContacto desde la bitacora (tras borrar una entrada)
async function recalcular(contactId: string): Promise<void> {
  const [compra, contacto] = await Promise.all([
    prisma.marketingEntry.findFirst({ where: { contactId, tipo: 'compra' }, orderBy: { fecha: 'desc' }, select: { fecha: true } }),
    prisma.marketingEntry.findFirst({ where: { contactId, tipo: { not: 'nota' } }, orderBy: { fecha: 'desc' }, select: { fecha: true } }),
  ]);
  await prisma.marketingContact.update({
    where: { id: contactId },
    data: { ultimaCompra: compra?.fecha ?? null, ultimoContacto: contacto?.fecha ?? null },
  });
}

// ─── Lectura ────────────────────────────────────────────────────────────────

// GET /api/marketing/contactos?estado=&q=[&ownerId=]
router.get('/contactos', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const ownerId = duenaDeLectura(req as ViewerReq);
    const hoy = hoyNoon();

    const [todos, compras] = await Promise.all([
      prisma.marketingContact.findMany({ where: { ownerId }, select: SELECT_CONTACTO }),
      prisma.marketingEntry.groupBy({
        by: ['contactId'], where: { ownerId, tipo: 'compra' }, _count: { id: true }, _sum: { monto: true },
      }),
    ]);
    const aggMap = new Map(compras.map(c => [c.contactId, { count: c._count.id, monto: Number(c._sum?.monto ?? 0) }]));
    const filas = todos.map(c => fila(c, hoy, aggMap.get(c.id)));

    const etapas: Record<string, number> = Object.fromEntries(ESTADOS.map(e => [e, filas.filter(f => f.estado === e).length]));
    const resumen = {
      total: filas.length,
      etapas,
      pendientesHoy: filas.filter(f => f.hoy || f.vencido).length,
    };

    const estado = typeof req.query.estado === 'string' && ESTADOS.includes(req.query.estado) ? req.query.estado : null;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    let lista = filas;
    if (estado) lista = lista.filter(f => f.estado === estado);
    if (q) lista = lista.filter(f => f.nombre.toLowerCase().includes(q) || (f.telefono ?? '').includes(q));

    // Primero lo vencido / de hoy, luego recordatorios futuros por fecha, luego el resto por nombre
    lista.sort((a, b) => {
      const ra = a.proximoSeguimiento, rb = b.proximoSeguimiento;
      if (ra && rb) return ra.localeCompare(rb);
      if (ra) return -1;
      if (rb) return 1;
      return a.nombre.localeCompare(b.nombre);
    });

    res.json({ resumen, contactos: lista, soloLectura: ownerId !== req.user!.id });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/marketing/contactos/:id -- detalle con bitacora
router.get('/contactos/:id', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const c = await prisma.marketingContact.findFirst({
      where: { id: String(req.params.id), ...(tieneModulo(user, ['crm']) ? {} : { ownerId: user.id }) },
      select: SELECT_CONTACTO,
    });
    if (!c) {
      res.status(404).json({ error: 'Persona no encontrada' });
      return;
    }
    const entradas = await prisma.marketingEntry.findMany({
      where: { contactId: c.id }, orderBy: [{ fecha: 'desc' }, { createdAt: 'desc' }], take: 300,
      select: { id: true, tipo: true, nota: true, producto: true, items: true, cantidad: true, monto: true, fecha: true },
    });
    const hoy = hoyNoon();
    res.json({
      contacto: { ...fila(c, hoy), email: c.email, notas: c.notas, creado: isoDate(c.createdAt) },
      entradas: entradas.map(e => ({
        id: e.id, tipo: e.tipo, nota: e.nota, producto: e.producto, items: e.items ?? null, cantidad: e.cantidad,
        monto: e.monto === null ? null : Number(e.monto), fecha: isoDate(e.fecha),
      })),
      soloLectura: c.ownerId !== user.id,
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/marketing/equipo?q=texto -- buscar a alguien de MI equipo SAP para darle seguimiento
router.get('/equipo', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) { res.json({ items: [] }); return; }

    const yaLigados = await prisma.marketingContact.findMany({
      where: { ownerId: user.id, linkedUserId: { not: null } }, select: { linkedUserId: true },
    });
    const excluir = new Set(yaLigados.map(l => l.linkedUserId as string));

    const candidatos = await prisma.user.findMany({
      where: { name: { contains: q, mode: 'insensitive' }, id: { not: user.id }, isSuperAdmin: false },
      select: { id: true, sapUserId: true, name: true, role: true, unitName: true, supervisorId: true, inciadoraId: true },
      orderBy: { name: 'asc' }, take: 30,
    });
    const items: { id: string; sapUserId: string; name: string; role: string; unitName: string | null }[] = [];
    for (const c of candidatos) {
      if (excluir.has(c.id)) continue;
      if (await puedeVer(user, c)) items.push({ id: c.id, sapUserId: c.sapUserId, name: c.name, role: c.role, unitName: c.unitName });
      if (items.length >= 10) break;
    }
    res.json({ items });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/marketing/admin/duenas -- Super Admin: quienes tienen bitacora
router.get('/admin/duenas', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['crm'])) return;
    const hoy = hoyNoon();
    const grupos = await prisma.marketingContact.groupBy({ by: ['ownerId'], _count: { id: true } });
    const pendientes = await prisma.marketingContact.groupBy({
      by: ['ownerId'], where: { proximoSeguimiento: { lte: hoy } }, _count: { id: true },
    });
    const pendMap = new Map(pendientes.map(p => [p.ownerId, p._count.id]));
    const users = await prisma.user.findMany({
      where: { id: { in: grupos.map(g => g.ownerId) } }, select: { id: true, name: true, role: true, unitName: true },
    });
    const items = grupos.map(g => {
      const u = users.find(x => x.id === g.ownerId);
      return { id: g.ownerId, name: u?.name ?? '—', role: u?.role ?? '', unitName: u?.unitName ?? null, contactos: g._count.id, pendientes: pendMap.get(g.ownerId) ?? 0 };
    }).sort((a, b) => b.contactos - a.contactos);
    res.json({ items });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/marketing/admin/estadisticas?desde=YYYY-MM-DD&hasta=YYYY-MM-DD -- Super Admin
// Actividad de todas las usuarias en el rango (por defecto, ultimos 30 dias).
router.get('/admin/estadisticas', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireModulo(req, res, ['crm'])) return;
    const hoy = hoyNoon();
    const hastaP = parseFecha(req.query.hasta);
    const desdeP = parseFecha(req.query.desde);
    if (hastaP === 'invalida' || desdeP === 'invalida') {
      res.status(400).json({ error: 'Fecha inválida (use YYYY-MM-DD)' });
      return;
    }
    const hasta = hastaP ?? hoy;
    const desde = desdeP ?? new Date(hasta.getTime() - 29 * 86_400_000);
    if (desde > hasta) {
      res.status(400).json({ error: 'El rango de fechas es inválido' });
      return;
    }

    const [entradas, contactos, nuevos] = await Promise.all([
      prisma.marketingEntry.findMany({
        where: { fecha: { gte: desde, lte: hasta } },
        select: { ownerId: true, tipo: true, monto: true, cantidad: true, fecha: true },
      }),
      prisma.marketingContact.findMany({
        select: { ownerId: true, estado: true, proximoSeguimiento: true },
      }),
      prisma.marketingContact.findMany({
        where: { createdAt: { gte: desde, lte: new Date(hasta.getTime() + 86_400_000) } },
        select: { ownerId: true },
      }),
    ]);

    type Fila = {
      ownerId: string; contactos: number; etapas: Record<string, number>;
      nuevos: number; pendientes: number; llamadas: number; noContestaron: number; whatsapp: number;
      visitas: number; notas: number; compras: number; montoCompras: number; productos: number; interacciones: number;
    };
    const filas = new Map<string, Fila>();
    const get = (id: string): Fila => {
      let f = filas.get(id);
      if (!f) {
        f = { ownerId: id, contactos: 0, etapas: Object.fromEntries(ESTADOS.map(e => [e, 0])), nuevos: 0, pendientes: 0,
          llamadas: 0, noContestaron: 0, whatsapp: 0, visitas: 0, notas: 0, compras: 0, montoCompras: 0, productos: 0, interacciones: 0 };
        filas.set(id, f);
      }
      return f;
    };

    for (const c of contactos) {
      const f = get(c.ownerId);
      f.contactos++;
      if (c.estado in f.etapas) f.etapas[c.estado]++;
      if (c.proximoSeguimiento && c.proximoSeguimiento <= hoy) f.pendientes++;
    }
    for (const n of nuevos) get(n.ownerId).nuevos++;
    for (const e of entradas) {
      const f = get(e.ownerId);
      if (e.tipo === 'llamada') f.llamadas++;
      else if (e.tipo === 'no_contesto') f.noContestaron++;
      else if (e.tipo === 'whatsapp') f.whatsapp++;
      else if (e.tipo === 'visita') f.visitas++;
      else if (e.tipo === 'nota') f.notas++;
      else if (e.tipo === 'compra') {
        f.compras++;
        f.montoCompras += Number(e.monto ?? 0);
        f.productos += Number(e.cantidad ?? 0);
      }
      if (e.tipo !== 'nota') f.interacciones++;
    }

    const users = await prisma.user.findMany({
      where: { id: { in: [...filas.keys()] } }, select: { id: true, name: true, role: true, unitName: true },
    });
    const uMap = new Map(users.map(u => [u.id, u]));
    const porPersona = [...filas.values()].map(f => {
      const u = uMap.get(f.ownerId);
      const contactadas = f.llamadas + f.noContestaron;
      return {
        ...f, id: f.ownerId, name: u?.name ?? '—', role: u?.role ?? '', unitName: u?.unitName ?? null,
        montoCompras: Math.round(f.montoCompras * 100) / 100,
        tasaContestadas: contactadas > 0 ? Math.round((f.llamadas / contactadas) * 100) : null,
      };
    }).sort((a, b) => b.interacciones - a.interacciones || b.contactos - a.contactos);

    const tot = porPersona.reduce((t, f) => {
      t.contactos += f.contactos; for (const k of ESTADOS) t.etapas[k] += f.etapas[k] ?? 0;
      t.nuevos += f.nuevos; t.pendientes += f.pendientes; t.llamadas += f.llamadas; t.noContestaron += f.noContestaron;
      t.whatsapp += f.whatsapp; t.visitas += f.visitas; t.notas += f.notas; t.compras += f.compras;
      t.montoCompras += f.montoCompras; t.productos += f.productos;
      if (f.interacciones > 0) t.activas++;
      return t;
    }, { personasConBitacora: porPersona.length, activas: 0, contactos: 0, etapas: Object.fromEntries(ESTADOS.map(e => [e, 0])) as Record<string, number>, nuevos: 0, pendientes: 0,
         llamadas: 0, noContestaron: 0, whatsapp: 0, visitas: 0, notas: 0, compras: 0, montoCompras: 0, productos: 0 });
    tot.montoCompras = Math.round(tot.montoCompras * 100) / 100;

    // Actividad por dia (para el grafico)
    const porDia = new Map<string, { fecha: string; llamadas: number; noContestaron: number; compras: number; otras: number }>();
    for (let t = desde.getTime(); t <= hasta.getTime(); t += 86_400_000) {
      const k = isoDate(new Date(t));
      porDia.set(k, { fecha: k, llamadas: 0, noContestaron: 0, compras: 0, otras: 0 });
    }
    for (const e of entradas) {
      const d = porDia.get(isoDate(e.fecha));
      if (!d || e.tipo === 'nota') continue;
      if (e.tipo === 'llamada') d.llamadas++;
      else if (e.tipo === 'no_contesto') d.noContestaron++;
      else if (e.tipo === 'compra') d.compras++;
      else d.otras++;
    }

    res.json({
      desde: isoDate(desde), hasta: isoDate(hasta),
      totales: tot, porPersona, porDia: [...porDia.values()],
      sinActividad: porPersona.filter(f => f.interacciones === 0).length,
    });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// ─── Escritura (solo la duena) ───────────────────────────────────────────────

// POST /api/marketing/contactos
router.post('/contactos', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const b = req.body ?? {};

    const tel = limpiarTel(b.telefono);
    if (tel === 'invalido') { res.status(400).json({ error: 'Telefono invalido' }); return; }
    const estado = typeof b.estado === 'string' && ESTADOS.includes(b.estado) ? b.estado : 'atraccion';

    let nombre = limpiarTexto(b.nombre, 120);
    let linkedUserId: string | null = null;

    if (typeof b.linkedSapUserId === 'string' && b.linkedSapUserId) {
      const t = await prisma.user.findUnique({
        where: { sapUserId: b.linkedSapUserId },
        select: { id: true, name: true, role: true, supervisorId: true, inciadoraId: true },
      });
      if (!t || t.id === user.id || !(await puedeVer(user, t))) {
        res.status(403).json({ error: 'Esa persona no esta en tu equipo' });
        return;
      }
      const ya = await prisma.marketingContact.findFirst({ where: { ownerId: user.id, linkedUserId: t.id }, select: { id: true } });
      if (ya) { res.status(409).json({ error: 'Ya tienes a esta persona en tu bitacora', id: ya.id }); return; }
      linkedUserId = t.id;
      nombre = nombre ?? t.name;
    }
    if (!nombre) { res.status(400).json({ error: 'El nombre es obligatorio' }); return; }

    const c = await prisma.marketingContact.create({
      data: {
        ownerId: user.id, linkedUserId, nombre, telefono: tel, estado,
        email: limpiarTexto(b.email, 120), notas: limpiarTexto(b.notas, 1000),
      },
      select: { id: true },
    });
    res.status(201).json({ ok: true, id: c.id });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// PUT /api/marketing/contactos/:id -- editar datos y estado
router.put('/contactos/:id', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const id = String(req.params.id);
    const b = req.body ?? {};
    const data: Record<string, unknown> = {};

    if (b.nombre !== undefined) {
      const n = limpiarTexto(b.nombre, 120);
      if (!n) { res.status(400).json({ error: 'El nombre es obligatorio' }); return; }
      data.nombre = n;
    }
    if (b.telefono !== undefined) {
      const t = limpiarTel(b.telefono);
      if (t === 'invalido') { res.status(400).json({ error: 'Telefono invalido' }); return; }
      data.telefono = t;
    }
    if (b.email !== undefined) data.email = limpiarTexto(b.email, 120);
    if (b.notas !== undefined) data.notas = limpiarTexto(b.notas, 1000);
    if (b.estado !== undefined) {
      if (typeof b.estado !== 'string' || !ESTADOS.includes(b.estado)) { res.status(400).json({ error: 'Estado invalido' }); return; }
      data.estado = b.estado;
    }

    const r = await prisma.marketingContact.updateMany({ where: { id, ownerId: user.id }, data });
    if (r.count === 0) { res.status(404).json({ error: 'Persona no encontrada' }); return; }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// DELETE /api/marketing/contactos/:id
router.delete('/contactos/:id', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const r = await prisma.marketingContact.deleteMany({ where: { id: String(req.params.id), ownerId: req.user!.id } });
    if (r.count === 0) { res.status(404).json({ error: 'Persona no encontrada' }); return; }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// PUT /api/marketing/contactos/:id/seguimiento  body: { fecha: 'YYYY-MM-DD' | null, motivo?: string }
router.put('/contactos/:id/seguimiento', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const b = req.body ?? {};
    const fecha = parseFecha(b.fecha);
    if (fecha === 'invalida') { res.status(400).json({ error: 'Fecha invalida (YYYY-MM-DD)' }); return; }
    const r = await prisma.marketingContact.updateMany({
      where: { id: String(req.params.id), ownerId: req.user!.id },
      data: { proximoSeguimiento: fecha, seguimientoMotivo: fecha ? limpiarTexto(b.motivo, 200) : null },
    });
    if (r.count === 0) { res.status(404).json({ error: 'Persona no encontrada' }); return; }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// POST /api/marketing/contactos/:id/entradas
// body: { tipo, nota?, producto?, cantidad?, monto?, fecha?, seguimiento?: 'YYYY-MM-DD'|null, seguimientoMotivo? }
// Regla de recordatorio: si viene `seguimiento` se programa; si viene null se
// borra el vigente; si NO viene, cualquier interaccion real (no 'nota') da por
// atendido el recordatorio pendiente y lo borra -- una 'nota' no lo toca.
router.post('/contactos/:id/entradas', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const id = String(req.params.id);
    const b = req.body ?? {};

    const tipo = typeof b.tipo === 'string' ? b.tipo : '';
    if (!TIPOS_ENTRADA.includes(tipo)) { res.status(400).json({ error: 'Tipo de entrada invalido' }); return; }

    const contacto = await prisma.marketingContact.findFirst({
      where: { id, ownerId: user.id }, select: { id: true, estado: true, ultimaCompra: true, ultimoContacto: true },
    });
    if (!contacto) { res.status(404).json({ error: 'Persona no encontrada' }); return; }

    const fechaIn = parseFecha(b.fecha);
    if (fechaIn === 'invalida') { res.status(400).json({ error: 'Fecha invalida' }); return; }
    const fecha = fechaIn ?? new Date();

    // Productos elegidos del catalogo SAP: [{ codigo, nombre, cantidad }]
    let items: { codigo: string; nombre: string; cantidad: number }[] | null = null;
    if (Array.isArray(b.items) && b.items.length > 0) {
      if (b.items.length > 50) { res.status(400).json({ error: 'Demasiados productos (max. 50)' }); return; }
      items = [];
      for (const it of b.items as Record<string, unknown>[]) {
        const codigo = limpiarTexto(it?.codigo, 60);
        const nombre = limpiarTexto(it?.nombre, 200) ?? codigo;
        const cant = Number(it?.cantidad);
        if (!codigo || !nombre || !Number.isInteger(cant) || cant < 1 || cant > 10000) { res.status(400).json({ error: 'Producto o cantidad invalida' }); return; }
        items.push({ codigo, nombre, cantidad: cant });
      }
    }

    // Precio de cada producto (lista 1, con ITBIS) tomado de la tabla local, no del cliente
    let montoItems: number | null = null;
    if (items) {
      const precios = await prisma.producto.findMany({ where: { codigo: { in: items.map(i => i.codigo) } }, select: { codigo: true, precio: true } });
      const pm = new Map<string, number | null>(precios.map((p: { codigo: string; precio: unknown }): [string, number | null] => [p.codigo, p.precio === null ? null : Number(p.precio)]));
      let total = 0; let alguno = false;
      for (const it of items as { codigo: string; nombre: string; cantidad: number; precio?: number | null }[]) {
        const pr = pm.get(it.codigo) ?? null;
        it.precio = pr;
        if (pr !== null) { total += pr * it.cantidad; alguno = true; }
      }
      if (alguno) montoItems = Math.round(total * 100) / 100;
    }

    const cantidadIn = b.cantidad === undefined || b.cantidad === null || b.cantidad === '' ? null : Number(b.cantidad);
    const cantidad = items ? items.reduce((s, it) => s + it.cantidad, 0) : cantidadIn;
    if (cantidad !== null && (!Number.isInteger(cantidad) || cantidad < 0 || cantidad > 100000)) {
      res.status(400).json({ error: 'Cantidad invalida' }); return;
    }
    const montoIn = b.monto === undefined || b.monto === null || b.monto === '' ? null : Number(b.monto);
    const monto = montoIn !== null && montoIn > 0 ? montoIn : (montoIn === null || montoIn === 0 ? (montoItems ?? montoIn) : montoIn);
    if (monto !== null && (!isFinite(monto) || monto < 0 || monto > 1e9)) {
      res.status(400).json({ error: 'Monto invalido' }); return;
    }

    const nota = limpiarTexto(b.nota, 1000);
    const producto = items ? items.map(it => `${it.cantidad}× ${it.nombre}`).join(', ').slice(0, 300) : limpiarTexto(b.producto, 300);
    if (tipo === 'nota' && !nota) { res.status(400).json({ error: 'Escribe la nota' }); return; }
    if (tipo === 'compra' && !producto && !nota && monto === null) {
      res.status(400).json({ error: 'Indica que compro (producto, nota o monto)' }); return;
    }

    const seg = b.seguimiento === undefined ? undefined : parseFecha(b.seguimiento);
    if (seg === 'invalida') { res.status(400).json({ error: 'Fecha de seguimiento invalida' }); return; }

    const update: Record<string, unknown> = {};
    if (tipo !== 'nota' && (!contacto.ultimoContacto || fecha > contacto.ultimoContacto)) update.ultimoContacto = fecha;
    if (tipo === 'compra') {
      if (!contacto.ultimaCompra || fecha > contacto.ultimaCompra) update.ultimaCompra = fecha;
      // Primera compra -> etapa Compra; si ya habia comprado antes (recompra) -> Fidelizacion
      update.estado = contacto.ultimaCompra ? 'fidelizacion' : (contacto.estado === 'fidelizacion' ? 'fidelizacion' : 'compra');
    }
    if (seg !== undefined) {
      update.proximoSeguimiento = seg;
      update.seguimientoMotivo = seg ? limpiarTexto(b.seguimientoMotivo, 200) : null;
    } else if (tipo !== 'nota') {
      update.proximoSeguimiento = null;
      update.seguimientoMotivo = null;
    }

    const [entrada] = await prisma.$transaction([
      prisma.marketingEntry.create({
        data: { contactId: id, ownerId: user.id, tipo, nota, producto, items: items ?? undefined, cantidad, monto, fecha },
        select: { id: true },
      }),
      prisma.marketingContact.update({ where: { id }, data: update }),
    ]);
    res.status(201).json({ ok: true, id: entrada.id });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// DELETE /api/marketing/entradas/:id
router.delete('/entradas/:id', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const e = await prisma.marketingEntry.findFirst({
      where: { id: String(req.params.id), ownerId: req.user!.id }, select: { id: true, contactId: true },
    });
    if (!e) { res.status(404).json({ error: 'Entrada no encontrada' }); return; }
    await prisma.marketingEntry.delete({ where: { id: e.id } });
    await recalcular(e.contactId);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// GET /api/marketing/productos?q=texto -- busca en la tabla local `productos`
// (copia de SAP con precio lista 1, refrescada por cron). No consulta SAP.
router.get('/productos', authenticateJWT, async (req: AuthRequest, res: Response) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) { res.json({ items: [] }); return; }
    const rows = await prisma.producto.findMany({
      where: { activo: true, OR: [{ nombre: { contains: q, mode: 'insensitive' } }, { codigo: { contains: q, mode: 'insensitive' } }] },
      orderBy: { nombre: 'asc' },
      take: 20,
    });
    res.json({ items: rows.map(p => ({ codigo: p.codigo, nombre: p.nombre, precio: p.precio === null ? null : Number(p.precio) })) });
  } catch (error) {
    res.status(500).json({ error: 'No se pudo consultar el catalogo', detalle: String(error) });
  }
});

export default router;
