import { prisma } from '../utils/prisma';
import { logger } from '../utils/logger';
import { calcDIQKPIs } from '../routes/diq';
import { computeLlaveRosaStatus, getUnitSapIds, buildMonthBruta } from '../routes/llaverosa';
import {
  NIVELES_ESTRELLA, classifyNivel, nombreNivel, getCurrentMkQuarter, mkQuarterBounds, mkQuarterLabel,
} from '../routes/estrellas';
import { getLlaveRosaConfig } from '../utils/llaveRosaConfig';
import { hoyRD } from '../routes/cumpleanos';

// ============================================================================
// SISTEMA DE ALERTAS (pedido Padrino 12-oct-2026).
//
// Tipos automaticos (cada uno activable/desactivable, con popup opcional y
// texto editable por el Super Admin -- ver NotificationSetting):
//   meta_personal    -> la persona llego al 100% de su meta mensual (Target)
//   meta_unidad      -> la unidad llego al 100% de la meta que le asigno el Super Admin (UnitTarget)
//   llave_mensual    -> directora cumple la meta mensual de Llave Rosa
//   llave_trimestral -> directora cumple la meta trimestral de Llave Rosa
//   dec_calificada   -> DEC cumple TODAS las metas para ser Directora (consultoras, iniciaciones, produccion)
//   estrella         -> alcanza un nivel Consultora Estrella en el trimestre fijo en curso
//   cumpleanos       -> NO se guarda: la campanita lo calcula en vivo (GET /api/cumpleanos);
//                       aqui solo se guarda su configuracion (activo / texto).
//
// El generador (runAutoAlerts) es idempotente: cada evento tiene un dedupeKey
// y (userId, dedupeKey) es unico, asi que correr cada 15 min no duplica nada.
// ============================================================================

export type TipoAuto =
  | 'meta_personal' | 'meta_unidad' | 'llave_mensual' | 'llave_trimestral'
  | 'dec_calificada' | 'estrella' | 'cumpleanos' | 'marketing_recordatorio';

export interface TipoDef {
  tipo: TipoAuto;
  nombre: string;       // etiqueta en el panel admin
  descripcion: string;  // cuando se dispara
  variables: string[];  // {placeholders} disponibles en titulo/mensaje
  enabled: boolean;
  popup: boolean;
  titulo: string;
  mensaje: string;
}

const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];

export const DEFAULTS: Record<TipoAuto, TipoDef> = {
  meta_personal: {
    tipo: 'meta_personal', nombre: 'Meta personal alcanzada',
    descripcion: 'Cuando una persona llega al 100% de su meta mensual individual (módulo Metas).',
    variables: ['nombre', 'periodo', 'actual', 'meta'],
    enabled: true, popup: true,
    titulo: '¡Meta alcanzada!',
    mensaje: '{nombre}, alcanzaste tu meta de {periodo}: {actual} de {meta}. ¡Felicidades!',
  },
  meta_unidad: {
    tipo: 'meta_unidad', nombre: 'Meta de unidad alcanzada',
    descripcion: 'Cuando la unidad de una directora llega al 100% de la meta de unidad del mes.',
    variables: ['nombre', 'unidad', 'periodo', 'actual', 'meta'],
    enabled: true, popup: true,
    titulo: '¡Tu unidad alcanzó la meta!',
    mensaje: '{nombre}, tu unidad {unidad} alcanzó la meta de {periodo}: {actual} de {meta}.',
  },
  llave_mensual: {
    tipo: 'llave_mensual', nombre: 'Llave Rosa: meta mensual',
    descripcion: 'Cuando una directora cumple la meta mensual de Llave Rosa.',
    variables: ['nombre', 'periodo', 'actual', 'meta'],
    enabled: true, popup: true,
    titulo: '¡Meta mensual de Llave Rosa!',
    mensaje: '{nombre}, cumpliste la meta mensual de Llave Rosa de {periodo}: {actual} de {meta}.',
  },
  llave_trimestral: {
    tipo: 'llave_trimestral', nombre: 'Llave Rosa: meta trimestral',
    descripcion: 'Cuando una directora cumple la meta trimestral de Llave Rosa.',
    variables: ['nombre', 'periodo', 'actual', 'meta'],
    enabled: true, popup: true,
    titulo: '¡Meta trimestral de Llave Rosa!',
    mensaje: '{nombre}, cumpliste la meta trimestral de Llave Rosa ({periodo}): {actual} de {meta}.',
  },
  dec_calificada: {
    tipo: 'dec_calificada', nombre: 'DEC calificada',
    descripcion: 'Cuando una DEC cumple todas las metas (consultoras activas, iniciaciones y producción) para calificar como Directora. Se avisa a la DEC y a quien la registró.',
    variables: ['nombre'],
    enabled: true, popup: true,
    titulo: '¡DEC calificada!',
    mensaje: '{nombre} cumplió todas las metas para calificar como Directora.',
  },
  estrella: {
    tipo: 'estrella', nombre: 'Consultora Estrella',
    descripcion: 'Cuando una persona alcanza un nivel Estrella (Zafiro, Rubí, Diamante…) en el trimestre en curso. Se avisa cada vez que sube de nivel.',
    variables: ['nombre', 'nivel', 'periodo', 'actual'],
    enabled: true, popup: true,
    titulo: '¡Eres Consultora Estrella {nivel}!',
    mensaje: '{nombre}, alcanzaste el nivel {nivel} en {periodo} con {actual} en compras.',
  },
  marketing_recordatorio: {
    tipo: 'marketing_recordatorio', nombre: 'Mi CRM: recordatorio de seguimiento',
    descripcion: 'Cuando llega (o ya pasó) la fecha de seguimiento que una persona programó en la bitácora de una compradora. Le llega solo a quien la registró.',
    variables: ['contacto', 'motivo', 'fecha', 'telefono'],
    enabled: true, popup: true,
    titulo: 'Recordatorio: {contacto}',
    mensaje: '{motivo}. Fecha programada: {fecha}.',
  },
  cumpleanos: {
    tipo: 'cumpleanos', nombre: 'Cumpleaños del día',
    descripcion: 'Aviso en la campanita de los cumpleaños de hoy de tu gente (se calcula en vivo; aquí solo se activa/desactiva y se edita el texto).',
    variables: ['nombre'],
    enabled: true, popup: false,
    titulo: 'Cumpleaños de hoy',
    mensaje: '{nombre} cumple años hoy.',
  },
};

export const TIPOS_AUTO = Object.keys(DEFAULTS) as TipoAuto[];

export async function getSettings(): Promise<Record<TipoAuto, TipoDef>> {
  const rows = await prisma.notificationSetting.findMany();
  const out = {} as Record<TipoAuto, TipoDef>;
  for (const t of TIPOS_AUTO) {
    const row = rows.find(r => r.tipo === t);
    out[t] = row
      ? { ...DEFAULTS[t], enabled: row.enabled, popup: row.popup, titulo: row.titulo, mensaje: row.mensaje }
      : { ...DEFAULTS[t] };
  }
  return out;
}

export function render(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

const fmt = (n: number) => `RD$ ${Math.round(n).toLocaleString('en-US')}`;

interface NotifyOpts { silencioso?: boolean }

// Crea (si no existe) la notificacion de un evento para un usuario. Devuelve 1 si creo, 0 si ya existia / esta desactivado.
async function notify(
  def: TipoDef, userId: string, dedupeKey: string, vars: Record<string, string | number>, opts: NotifyOpts,
): Promise<number> {
  if (!def.enabled) return 0;
  const now = new Date();
  const res = await prisma.notification.createMany({
    data: [{
      userId, tipo: def.tipo, dedupeKey,
      titulo: render(def.titulo, vars),
      mensaje: render(def.mensaje, vars),
      popup: def.popup && !opts.silencioso,
      // Silencioso (primer arranque / backfill): se guarda ya leida y sin popup
      readAt: opts.silencioso ? now : null,
      popupShownAt: opts.silencioso ? now : null,
    }],
    skipDuplicates: true,
  });
  return res.count;
}

export interface AlertRunResult {
  silencioso: boolean;
  porTipo: Record<string, number>;
  total: number;
  ms: number;
}

let corriendo = false;

// Genera todas las alertas automaticas pendientes. `silencioso` guarda los
// eventos ya existentes como leidos y sin popup (para no inundar a todos al
// activar el sistema por primera vez).
export async function runAutoAlerts(options: { silencioso?: boolean } = {}): Promise<AlertRunResult | null> {
  if (corriendo) { logger.warn('ALERTAS: ya hay una corrida en curso, se omite'); return null; }
  corriendo = true;
  const t0 = Date.now();
  try {
    const settings = await getSettings();
    // Primera vez: si nunca se genero ninguna alerta automatica, se siembra en silencio
    const hayPrevias = await prisma.notification.count({ where: { tipo: { not: 'aviso' } } });
    const silencioso = options.silencioso ?? hayPrevias === 0;
    const opts: NotifyOpts = { silencioso };
    const porTipo: Record<string, number> = {};
    const add = (t: string, n: number) => { porTipo[t] = (porTipo[t] ?? 0) + n; };

    const now = new Date();
    const month = now.getMonth() + 1;
    const year = now.getFullYear();
    const mm = String(month).padStart(2, '0');
    const gte = new Date(year, month - 1, 1);
    const lt  = new Date(year, month, 1);
    const periodoMes = `${MESES[month - 1]} ${year}`;

    // ── 1) Metas del mes: personal (Target) y de unidad (UnitTarget) ─────────
    if (settings.meta_personal.enabled || settings.meta_unidad.enabled) {
      const [sales, creditos] = await Promise.all([
        prisma.sale.groupBy({
          by: ['userId'], where: { saleDate: { gte, lt }, status: { not: 'cancelled' } }, _sum: { amount: true },
        }),
        prisma.creditNote.groupBy({
          by: ['userId'], where: { docDate: { gte, lt }, cancelled: false, excluidoManual: false }, _sum: { amount: true },
        }),
      ]);
      const bruto = new Map<string, number>();
      for (const s of sales) bruto.set(s.userId, Number(s._sum?.amount ?? 0));
      for (const c of creditos) bruto.set(c.userId, (bruto.get(c.userId) ?? 0) - Number(c._sum?.amount ?? 0));
      const prod = (sapId: string) => Math.max(0, bruto.get(sapId) ?? 0);

      if (settings.meta_personal.enabled) {
        const targets = await prisma.target.findMany({
          where: { month, year, targetAmount: { gt: 0 } },
          select: { targetAmount: true, user: { select: { id: true, sapUserId: true, name: true } } },
        });
        for (const t of targets) {
          const meta = Number(t.targetAmount);
          const actual = prod(t.user.sapUserId);
          if (actual >= meta) {
            add('meta_personal', await notify(settings.meta_personal, t.user.id, `meta_personal:${year}-${mm}`,
              { nombre: t.user.name.split(' ')[0], periodo: periodoMes, actual: fmt(actual), meta: fmt(meta) }, opts));
          }
        }
      }

      if (settings.meta_unidad.enabled) {
        const unitTargets = await prisma.unitTarget.findMany({
          where: { month, year, targetAmount: { gt: 0 } },
          select: { targetAmount: true, directora: { select: { id: true, sapUserId: true, name: true, unitName: true } } },
        });
        for (const u of unitTargets) {
          const meta = Number(u.targetAmount);
          const miembros = await prisma.user.findMany({
            where: { supervisorId: u.directora.id, id: { not: u.directora.id } }, select: { sapUserId: true },
          });
          const actual = [u.directora.sapUserId, ...miembros.map(m => m.sapUserId)].reduce((s, id) => s + prod(id), 0);
          if (actual >= meta) {
            add('meta_unidad', await notify(settings.meta_unidad, u.directora.id, `meta_unidad:${year}-${mm}`,
              { nombre: u.directora.name.split(' ')[0], unidad: u.directora.unitName ?? 'tu unidad', periodo: periodoMes, actual: fmt(actual), meta: fmt(meta) }, opts));
          }
        }
      }
    }

    // ── 2) Llave Rosa: meta mensual / trimestral de cada directora ───────────
    if (settings.llave_mensual.enabled || settings.llave_trimestral.enabled) {
      const directoras = await prisma.user.findMany({
        where: { role: 'directora', isSuperAdmin: false },
        select: { id: true, sapUserId: true, name: true, unitName: true },
      });
      const premioPref = getLlaveRosaConfig().premioPreferencias;
      for (const d of directoras) {
        try {
          const sapIds = await getUnitSapIds(d);
          const { monthBruta, oldestMonthKey } = await buildMonthBruta(sapIds, now);
          const st = computeLlaveRosaStatus(d.sapUserId, d.name, d.unitName, monthBruta, oldestMonthKey, now, premioPref[d.sapUserId]);
          const nombre = d.name.split(' ')[0];
          if (settings.llave_mensual.enabled && st.metas.mensual.meta > 0 && st.metas.mensual.actual >= st.metas.mensual.meta) {
            add('llave_mensual', await notify(settings.llave_mensual, d.id, `llave_mensual:${year}-${mm}`,
              { nombre, periodo: periodoMes, actual: fmt(st.metas.mensual.actual), meta: fmt(st.metas.mensual.meta) }, opts));
          }
          if (settings.llave_trimestral.enabled && st.metas.trimestral.meta > 0 && st.metas.trimestral.actual >= st.metas.trimestral.meta) {
            add('llave_trimestral', await notify(settings.llave_trimestral, d.id, `llave_trimestral:${st.quarterLabel}`,
              { nombre, periodo: st.quarterLabel, actual: fmt(st.metas.trimestral.actual), meta: fmt(st.metas.trimestral.meta) }, opts));
          }
        } catch (e) {
          logger.warn(`ALERTAS: Llave Rosa fallo para ${d.sapUserId}: ${e}`);
        }
      }
    }

    // ── 3) DEC calificada: cumple TODAS las metas para ser Directora ─────────
    if (settings.dec_calificada.enabled) {
      const decs = await prisma.dIQ.findMany({
        where: { status: 'active' },
        select: { id: true, userId: true, registeredById: true, startDate: true, endDate: true, user: { select: { name: true } } },
      });
      for (const dec of decs) {
        try {
          const k = await calcDIQKPIs(dec.userId, dec.startDate, dec.endDate);
          const califica = k.consultoras.activas >= k.consultoras.meta
            && k.iniciaciones.total >= k.iniciaciones.meta
            && k.produccion.aprobada;
          if (!califica) continue;
          const vars = { nombre: dec.user.name };
          for (const uid of new Set([dec.userId, dec.registeredById])) {
            add('dec_calificada', await notify(settings.dec_calificada, uid, `dec_calificada:${dec.id}`, vars, opts));
          }
        } catch (e) {
          logger.warn(`ALERTAS: DEC ${dec.id} fallo: ${e}`);
        }
      }
    }

    // ── 4) Consultora Estrella: nivel alcanzado en el trimestre fijo en curso ─
    if (settings.estrella.enabled) {
      const { mkYear, q } = getCurrentMkQuarter(now);
      const { start, end } = mkQuarterBounds(mkYear, q);
      const periodoQ = mkQuarterLabel(mkYear, q);
      const [sales, creditos] = await Promise.all([
        prisma.sale.groupBy({
          by: ['userId'], where: { saleDate: { gte: start, lt: end }, status: { not: 'cancelled' } }, _sum: { amount: true },
        }),
        prisma.creditNote.groupBy({
          by: ['userId'], where: { docDate: { gte: start, lt: end }, cancelled: false, excluidoManual: false }, _sum: { amount: true },
        }),
      ]);
      const bruta = new Map<string, number>();
      for (const s of sales) bruta.set(s.userId, Number(s._sum?.amount ?? 0));
      for (const c of creditos) bruta.set(c.userId, (bruta.get(c.userId) ?? 0) - Number(c._sum?.amount ?? 0));

      // Solo quienes llegan al minimo (Zafiro) -- evita traer a todos los usuarios
      const minimo = NIVELES_ESTRELLA[0].minBruta;
      const candidatos = [...bruta.entries()].filter(([, v]) => v >= minimo).map(([id]) => id);
      if (candidatos.length > 0) {
        const users = await prisma.user.findMany({
          where: { sapUserId: { in: candidatos } }, select: { id: true, sapUserId: true, name: true },
        });
        for (const u of users) {
          const total = Math.max(0, bruta.get(u.sapUserId) ?? 0);
          const nivel = classifyNivel(total);
          if (!nivel) continue;
          add('estrella', await notify(settings.estrella, u.id, `estrella:${mkYear}-T${q}:${nivel}`,
            { nombre: u.name.split(' ')[0], nivel: nombreNivel(nivel) ?? nivel, periodo: periodoQ, actual: fmt(total) }, opts));
        }
      }
    }

    // ── 5) Mi Marketing: recordatorios de seguimiento vencidos o de hoy ──────
    //    (hora de Republica Dominicana). Nunca en silencio: son recordatorios
    //    pendientes reales de la duena. Un recordatorio por contacto y fecha.
    if (settings.marketing_recordatorio.enabled) {
      const h = hoyRD(now);
      const hoy = new Date(Date.UTC(h.y, h.m, h.d, 12));
      const pendientes = await prisma.marketingContact.findMany({
        where: { proximoSeguimiento: { lte: hoy } },
        select: { id: true, ownerId: true, nombre: true, telefono: true, proximoSeguimiento: true, seguimientoMotivo: true },
      });
      for (const c of pendientes) {
        const iso = c.proximoSeguimiento!.toISOString().slice(0, 10);
        const [y, m, d] = iso.split('-');
        add('marketing_recordatorio', await notify(settings.marketing_recordatorio, c.ownerId, `mkt:${c.id}:${iso}`, {
          contacto: c.nombre, motivo: c.seguimientoMotivo ?? 'Dar seguimiento', fecha: `${d}/${m}/${y}`, telefono: c.telefono ?? '',
        }, { silencioso: false }));
      }
    }

    const total = Object.values(porTipo).reduce((s, n) => s + n, 0);
    const ms = Date.now() - t0;
    logger.info(`ALERTAS: ${total} nuevas${silencioso ? ' (siembra silenciosa)' : ''} en ${ms}ms ${JSON.stringify(porTipo)}`);
    return { silencioso, porTipo, total, ms };
  } finally {
    corriendo = false;
  }
}

// ─── Avisos manuales del Super Admin ─────────────────────────────────────────

export type Audiencia =
  | { tipo: 'todos' }
  | { tipo: 'rol'; valor: string }
  | { tipo: 'unidad'; valor: string }     // User.id de la directora
  | { tipo: 'persona'; valor: string };   // sapUserId

export async function resolverAudiencia(a: Audiencia): Promise<{ ids: string[]; label: string }> {
  if (a.tipo === 'todos') {
    const u = await prisma.user.findMany({ select: { id: true } });
    return { ids: u.map(x => x.id), label: 'Todos los usuarios' };
  }
  if (a.tipo === 'rol') {
    const u = await prisma.user.findMany({ where: { role: a.valor }, select: { id: true } });
    const nombres: Record<string, string> = { directora: 'Directoras', consultora: 'Consultoras', diq: 'DEC', iniciadora: 'Iniciadoras' };
    return { ids: u.map(x => x.id), label: nombres[a.valor] ?? a.valor };
  }
  if (a.tipo === 'unidad') {
    const dir = await prisma.user.findUnique({ where: { id: a.valor }, select: { id: true, name: true, unitName: true } });
    if (!dir) return { ids: [], label: 'Unidad no encontrada' };
    const m = await prisma.user.findMany({ where: { supervisorId: dir.id }, select: { id: true } });
    return { ids: [...new Set([dir.id, ...m.map(x => x.id)])], label: `Unidad ${dir.unitName ?? dir.name}` };
  }
  const p = await prisma.user.findUnique({ where: { sapUserId: a.valor }, select: { id: true, name: true } });
  return { ids: p ? [p.id] : [], label: p ? p.name : 'Persona no encontrada' };
}

export async function enviarAviso(input: {
  titulo: string; mensaje: string; popup: boolean; audiencia: Audiencia; createdById: string;
  // Directoras / DEC / iniciadoras (16-oct-2026): destinatarios ya validados por la ruta
  // (su propio equipo). Si viene, reemplaza a la audiencia resuelta.
  destinatarios?: { ids: string[]; label: string; tipo: string; valor: string | null };
}): Promise<{ id: string; recipients: number }> {
  const { ids, label } = input.destinatarios ?? await resolverAudiencia(input.audiencia);
  const ann = await prisma.announcement.create({
    data: {
      titulo: input.titulo, mensaje: input.mensaje, popup: input.popup,
      audienciaTipo: input.destinatarios ? input.destinatarios.tipo : input.audiencia.tipo,
      audienciaValor: input.destinatarios ? input.destinatarios.valor : (input.audiencia.tipo === 'todos' ? null : input.audiencia.valor),
      audienciaLabel: label, recipients: ids.length, createdById: input.createdById,
    },
  });
  if (ids.length > 0) {
    await prisma.notification.createMany({
      data: ids.map(userId => ({
        userId, tipo: 'aviso', titulo: input.titulo, mensaje: input.mensaje, popup: input.popup,
        dedupeKey: `aviso:${ann.id}`, announcementId: ann.id,
      })),
      skipDuplicates: true,
    });
  }
  return { id: ann.id, recipients: ids.length };
}
