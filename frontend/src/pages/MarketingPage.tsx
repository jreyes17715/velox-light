import { useCallback, useEffect, useState } from 'react';
import { Layout } from '../components/Layout/Layout';
import { LoadingSpinner } from '../components/Common/LoadingSpinner';
import { ErrorAlert } from '../components/Common/ErrorAlert';
import { PersonaLink } from '../components/Common/PersonaLink';
import api from '../utils/api';
import { useAuthStore } from '../store/authStore';
import { formatCurrency } from '../utils/formatters';

// ============================================================================
// MI MARKETING (pedido Padrino 12-oct-2026) -- bitacora personal de
// compradoras. Cada usuario registra a mano a las personas a las que le vende
// (fuera de SAP, o de su equipo SAP para darles seguimiento propio), anota
// compras / llamadas / "no contesto" y programa un recordatorio de seguimiento
// que luego le llega a la campanita. Nada se escribe en SAP. Backend:
// /api/marketing. El nombre del modulo es provisional.
//
// <MarketingView ownerId> es reutilizable: con ownerId (solo Super Admin) se
// muestra la bitacora de otra persona en MODO LECTURA.
// ============================================================================

type Estado = 'atraccion' | 'interes' | 'asesoria' | 'demostracion' | 'compra' | 'fidelizacion';
type TipoEntrada = 'compra' | 'llamada' | 'no_contesto' | 'whatsapp' | 'visita' | 'nota';

interface Contacto {
  id: string; nombre: string; telefono: string | null; estado: Estado;
  sap: { sapUserId: string; role: string } | null;
  proximoSeguimiento: string | null; seguimientoMotivo: string | null;
  vencido: boolean; hoy: boolean;
  ultimaCompra: string | null; ultimoContacto: string | null;
  comprasCount: number; comprasMonto: number;
}
interface ListaResponse {
  resumen: { total: number; etapas: Record<Estado, number>; pendientesHoy: number };
  contactos: Contacto[];
  soloLectura: boolean;
}
interface Entrada {
  id: string; tipo: TipoEntrada; nota: string | null; producto: string | null;
  items?: { codigo: string; nombre: string; cantidad: number }[] | null;
  cantidad: number | null; monto: number | null; fecha: string;
}
interface DetalleResponse {
  contacto: Contacto & { email: string | null; notas: string | null; creado: string };
  entradas: Entrada[];
  soloLectura: boolean;
}

// Etapas del embudo de ventas (12-nov-2026), en orden
// Tolerancia a valores viejos (prospecta / compradora / inactiva) si la migracion aun no se aplico
const LEGACY: Record<string, Estado> = { prospecta: 'atraccion', compradora: 'compra', inactiva: 'fidelizacion' };
const ETAPAS: Estado[] = ['atraccion', 'interes', 'asesoria', 'demostracion', 'compra', 'fidelizacion'];
const ESTADO_STYLE: Record<Estado, { label: string; num: string; hint: string; cls: string }> = {
  atraccion:    { label: 'Atracción',    num: '1. Atracción',    hint: 'Redes sociales · Reels · Referidos',   cls: 'bg-pink-100 text-pink-800' },
  interes:      { label: 'Interés',      num: '2. Interés',      hint: 'Catálogo · Tendencias · Tutoriales',    cls: 'bg-pink-100 text-pink-700' },
  asesoria:     { label: 'Asesoría',     num: '3. Asesoría',     hint: 'Diagnóstico · Tono · Rutina',          cls: 'bg-fuchsia-100 text-fuchsia-700' },
  demostracion: { label: 'Demostración', num: '4. Demostración', hint: 'Pruebas · Looks · Sesiones',           cls: 'bg-purple-100 text-purple-700' },
  compra:       { label: 'Compra',       num: '5. Compra',       hint: 'Pedido · Pago · Entrega',              cls: 'bg-emerald-100 text-emerald-700' },
  fidelizacion: { label: 'Fidelización', num: '6. Fidelización', hint: 'Recompra · Referidos',                 cls: 'bg-rose-200 text-rose-800' },
};
const estiloDe = (e: string) => ESTADO_STYLE[(LEGACY[e] ?? e) as Estado] ?? ESTADO_STYLE.atraccion;

const TIPO_INFO: Record<TipoEntrada, { label: string; icon: string; bg: string; color: string }> = {
  compra:      { label: 'Compró',        icon: 'fa-solid fa-bag-shopping',  bg: 'bg-emerald-100', color: 'text-emerald-600' },
  llamada:     { label: 'Llamada',       icon: 'fa-solid fa-phone',         bg: 'bg-blue-100',    color: 'text-blue-600' },
  no_contesto: { label: 'No contestó',   icon: 'fa-solid fa-phone-slash',   bg: 'bg-red-100',     color: 'text-red-500' },
  whatsapp:    { label: 'WhatsApp',      icon: 'fa-brands fa-whatsapp',     bg: 'bg-green-100',   color: 'text-green-600' },
  visita:      { label: 'Visita',        icon: 'fa-solid fa-location-dot',  bg: 'bg-purple-100',  color: 'text-purple-600' },
  nota:        { label: 'Nota',          icon: 'fa-regular fa-note-sticky', bg: 'bg-amber-100',   color: 'text-amber-600' },
};

const I = ({ icon, className = '' }: { icon: string; className?: string }) => (
  <i className={`${icon} ${className}`} aria-hidden="true" />
);

// ─── Fechas (calendario local del navegador, formato YYYY-MM-DD) ─────────────
const pad = (n: number) => String(n).padStart(2, '0');
const isoLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hoyISO = () => isoLocal(new Date());
const masDias = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return isoLocal(d); };
const verFecha = (iso: string | null) => {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};
function diasEntre(aISO: string, bISO: string) {
  const a = new Date(`${aISO}T12:00:00`).getTime(), b = new Date(`${bISO}T12:00:00`).getTime();
  return Math.round((b - a) / 86_400_000);
}
function cuando(iso: string | null): string {
  if (!iso) return '';
  const d = diasEntre(hoyISO(), iso);
  if (d === 0) return 'hoy';
  if (d === 1) return 'mañana';
  if (d === -1) return 'ayer';
  return d > 0 ? `en ${d} días` : `hace ${-d} días`;
}

function waLink(tel: string | null): string | null {
  if (!tel) return null;
  const digits = tel.replace(/\D/g, '');
  if (digits.length < 10) return null;
  return `https://wa.me/${digits.length === 10 ? '1' + digits : digits}`;
}

const inputCls = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300';

function Modal({ onClose, children, wide = false }: { onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className={`relative bg-white rounded-2xl shadow-2xl w-full ${wide ? 'max-w-2xl' : 'max-w-md'} max-h-[92vh] overflow-y-auto`}>
        {children}
      </div>
    </div>
  );
}

// ─── Selector de productos desde SAP ─────────────────────────────────────────
interface ProductoSel { codigo: string; nombre: string; cantidad: number; precio?: number | null }

function ProductoPicker({ value, onChange }: { value: ProductoSel[]; onChange: (v: ProductoSel[]) => void }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<{ codigo: string; nombre: string; precio?: number | null }[]>([]);
  const [fallo, setFallo] = useState(false);
  const esAdmin = useAuthStore(st => st.user?.isSuperAdmin);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const sincronizar = async () => {
    setSyncing(true); setSyncMsg(null);
    try {
      const r = await api.post<{ total: number; conPrecio: number }>('/superadmin/productos/sync');
      setSyncMsg(`${r.data.total} productos, ${r.data.conPrecio} con precio.`);
    } catch (e: any) { setSyncMsg(e?.response?.data?.error ?? 'Error al sincronizar'); }
    finally { setSyncing(false); }
  };

  useEffect(() => {
    if (q.trim().length < 2) { setRes([]); return; }
    const t = setTimeout(async () => {
      try {
        const r = await api.get<{ items: { codigo: string; nombre: string; precio?: number | null }[] }>('/marketing/productos', { params: { q: q.trim() } });
        setRes(r.data.items); setFallo(false);
      } catch { setRes([]); setFallo(true); }
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const agregar = (p: { codigo: string; nombre: string; precio?: number | null }) => {
    const ya = value.find(v => v.codigo === p.codigo);
    onChange(ya ? value.map(v => v.codigo === p.codigo ? { ...v, cantidad: v.cantidad + 1 } : v) : [...value, { ...p, cantidad: 1 }]);
    setQ(''); setRes([]);
  };

  return (
    <div className="space-y-2">
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar producto por nombre o código…" className={inputCls} />
      {esAdmin && (
        <p className="text-[11px] text-gray-500">
          <button type="button" onClick={sincronizar} disabled={syncing} className="text-pink-600 hover:underline disabled:opacity-50">
            {syncing ? 'Sincronizando…' : 'Actualizar catálogo desde SAP'}
          </button>
          {syncMsg && <span className="ml-2">{syncMsg}</span>}
        </p>
      )}
      {fallo && <p className="text-[11px] text-red-600">No se pudo consultar el catálogo. Puedes escribir el producto a mano.</p>}
      {res.length > 0 && (
        <div className="border border-gray-200 rounded-lg bg-white max-h-48 overflow-y-auto divide-y divide-gray-100">
          {res.map(p => (
            <button key={p.codigo} type="button" onClick={() => agregar(p)} className="w-full text-left px-3 py-2 hover:bg-pink-50">
              <span className="text-sm text-gray-800">{p.nombre}</span>
              <span className="text-[11px] text-gray-400 ml-2">{p.codigo}</span>
              {p.precio ? <span className="float-right text-xs font-semibold text-gray-600">{formatCurrency(p.precio)}</span> : null}
            </button>
          ))}
        </div>
      )}
      {value.length > 0 && (
        <div className="space-y-1.5">
          {value.map(v => (
            <div key={v.codigo} className="flex items-center gap-2 bg-white border border-gray-200 rounded-lg px-3 py-1.5">
              <span className="flex-1 min-w-0 text-sm text-gray-800 truncate">{v.nombre} <span className="text-[11px] text-gray-400">{v.codigo}</span>{v.precio ? <span className="text-[11px] text-gray-500"> · {formatCurrency(v.precio * v.cantidad)}</span> : null}</span>
              <input type="number" min={1} max={10000} value={v.cantidad}
                onChange={e => onChange(value.map(x => x.codigo === v.codigo ? { ...x, cantidad: Math.max(1, Math.floor(Number(e.target.value) || 1)) } : x))}
                className="w-16 border border-gray-300 rounded px-2 py-1 text-sm text-right" aria-label={`Cantidad de ${v.nombre}`} />
              <button type="button" onClick={() => onChange(value.filter(x => x.codigo !== v.codigo))} aria-label="Quitar" className="text-gray-300 hover:text-red-500 text-xs"><I icon="fa-solid fa-xmark" /></button>
            </div>
          ))}
        </div>
      )}
      {value.some(v => v.precio) && (
        <p className="text-xs text-gray-600 text-right">Total estimado (con ITBIS): <b>{formatCurrency(value.reduce((s, v) => s + (v.precio ?? 0) * v.cantidad, 0))}</b></p>
      )}
    </div>
  );
}

// ─── Alta rapida de una persona externa ──────────────────────────────────────
function NuevaPersonaModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [nombre, setNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const [notas, setNotas] = useState('');
  const [estado, setEstado] = useState<Estado>('atraccion');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const guardar = async () => {
    setSaving(true); setErr(null);
    try {
      const r = await api.post<{ id: string }>('/marketing/contactos', { nombre, telefono, notas, estado });
      onCreated(r.data.id);
    } catch (e: any) {
      setErr(e?.response?.data?.error ?? 'No se pudo guardar');
    } finally { setSaving(false); }
  };

  return (
    <Modal onClose={onClose}>
      <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
        <h2 className="font-bold text-gray-900">Nuevo cliente</h2>
        <button type="button" onClick={onClose} aria-label="Cerrar" className="text-gray-400 hover:text-gray-600"><I icon="fa-solid fa-xmark" /></button>
      </div>
      <div className="p-5 space-y-3">
        <label className="block text-xs font-medium text-gray-500">Nombre *
          <input autoFocus value={nombre} onChange={e => setNombre(e.target.value)} maxLength={120} className={`${inputCls} mt-1`} />
        </label>
        <label className="block text-xs font-medium text-gray-500">Teléfono / WhatsApp
          <input value={telefono} onChange={e => setTelefono(e.target.value)} inputMode="tel" placeholder="809-000-0000" className={`${inputCls} mt-1`} />
        </label>
        <label className="block text-xs font-medium text-gray-500">Notas (opcional)
          <textarea value={notas} onChange={e => setNotas(e.target.value)} rows={2} maxLength={1000} className={`${inputCls} mt-1`} />
        </label>
        <label className="block text-xs font-medium text-gray-500">Etapa del embudo
          <select value={estado} onChange={e => setEstado(e.target.value as Estado)} className={`${inputCls} mt-1`}>
            {ETAPAS.map(k => <option key={k} value={k}>{ESTADO_STYLE[k].num} — {ESTADO_STYLE[k].hint}</option>)}
          </select>
        </label>
        {err && <p className="text-xs text-red-600">{err}</p>}
        <button type="button" disabled={!nombre.trim() || saving} onClick={guardar}
          className="w-full py-2.5 rounded-lg bg-pink-600 text-white text-sm font-semibold hover:bg-pink-700 disabled:opacity-40">
          {saving ? 'Guardando…' : 'Guardar y abrir'}
        </button>
      </div>
    </Modal>
  );
}

// ─── Agregar a alguien de Mi equipo ──────────────────────────────────────
function EquipoModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<{ id: string; sapUserId: string; name: string; role: string; unitName: string | null }[]>([]);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (q.trim().length < 2) { setItems([]); return; }
    const t = setTimeout(async () => {
      try {
        const r = await api.get<{ items: typeof items }>('/marketing/equipo', { params: { q: q.trim() } });
        setItems(r.data.items);
      } catch { setItems([]); }
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const elegir = async (sapUserId: string) => {
    setErr(null);
    try {
      const r = await api.post<{ id: string }>('/marketing/contactos', { linkedSapUserId: sapUserId });
      onCreated(r.data.id);
    } catch (e: any) {
      if (e?.response?.status === 409 && e.response.data?.id) { onCreated(e.response.data.id); return; }
      setErr(e?.response?.data?.error ?? 'No se pudo agregar');
    }
  };

  return (
    <Modal onClose={onClose}>
      <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
        <h2 className="font-bold text-gray-900">Mi equipo</h2>
        <button type="button" onClick={onClose} aria-label="Cerrar" className="text-gray-400 hover:text-gray-600"><I icon="fa-solid fa-xmark" /></button>
      </div>
      <div className="p-5 space-y-3">
        <p className="text-xs text-gray-500">Busca a alguien de tu equipo en SAP para llevarle tu propia bitácora. No se modifica nada en SAP.</p>
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por nombre…" className={inputCls} />
        {err && <p className="text-xs text-red-600">{err}</p>}
        <div className="divide-y divide-gray-100 border border-gray-100 rounded-lg">
          {items.map(i => (
            <button key={i.id} type="button" onClick={() => elegir(i.sapUserId)} className="w-full text-left px-3 py-2.5 hover:bg-pink-50">
              <p className="text-sm font-medium text-gray-800">{i.name}</p>
              <p className="text-[11px] text-gray-400">{i.sapUserId} · {i.role}{i.unitName ? ` · ${i.unitName}` : ''}</p>
            </button>
          ))}
          {q.trim().length >= 2 && items.length === 0 && <p className="px-3 py-4 text-xs text-gray-400 text-center">Sin resultados en tu equipo</p>}
        </div>
      </div>
    </Modal>
  );
}

// ─── Detalle + bitacora de una persona ───────────────────────────────────────
type SegModo = 'mantener' | 'ninguno' | 'dias' | 'fecha';

function ContactoDetalle({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<DetalleResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  // formulario de entrada
  const [tipo, setTipo] = useState<TipoEntrada | null>(null);
  const [fecha, setFecha] = useState(hoyISO());
  const [nota, setNota] = useState('');
  const [producto, setProducto] = useState('');
  const [itemsSel, setItemsSel] = useState<ProductoSel[]>([]);
  const [cantidad, setCantidad] = useState('');
  const [monto, setMonto] = useState('');
  const [montoManual, setMontoManual] = useState(false);
  // El monto se llena solo con (precio x cantidad) de los productos elegidos, salvo que lo escriban a mano
  useEffect(() => {
    if (montoManual) return;
    const total = itemsSel.reduce((a, v) => a + (v.precio ?? 0) * v.cantidad, 0);
    setMonto(total > 0 ? String(Math.round(total * 100) / 100) : '');
  }, [itemsSel, montoManual]);
  const [segModo, setSegModo] = useState<SegModo>('mantener');
  const [segDias, setSegDias] = useState(15);
  const [segFecha, setSegFecha] = useState(masDias(15));
  const [segMotivo, setSegMotivo] = useState('');
  const [saving, setSaving] = useState(false);

  // edicion de datos
  const [editando, setEditando] = useState(false);
  const [eNombre, setENombre] = useState('');
  const [eTel, setETel] = useState('');
  const [eEmail, setEEmail] = useState('');
  const [eNotas, setENotas] = useState('');

  // reprogramar recordatorio
  const [reprog, setReprog] = useState(false);
  const [rFecha, setRFecha] = useState(masDias(7));
  const [rMotivo, setRMotivo] = useState('');

  const cargar = useCallback(async () => {
    try {
      const r = await api.get<DetalleResponse>(`/marketing/contactos/${id}`);
      setData(r.data);
    } catch (e: any) { setError(e?.response?.data?.error ?? 'No se pudo cargar'); }
  }, [id]);
  useEffect(() => { cargar(); }, [cargar]);

  const abrirForm = (t: TipoEntrada) => {
    setTipo(t); setError(null);
    setFecha(hoyISO()); setNota(''); setProducto(''); setItemsSel([]); setCantidad(''); setMonto(''); setMontoManual(false);
    // Sugerencias por tipo: tras una compra, volver a preguntar en 15 dias; si no contesto, mañana
    if (t === 'compra')           { setSegModo('dias'); setSegDias(15); setSegMotivo('Preguntar si volverá a comprar'); }
    else if (t === 'no_contesto') { setSegModo('dias'); setSegDias(1);  setSegMotivo('Volver a llamar'); }
    else if (t === 'nota')        { setSegModo('mantener'); setSegMotivo(''); }
    else                          { setSegModo('ninguno'); setSegMotivo(''); }
    setSegFecha(masDias(t === 'no_contesto' ? 1 : 15));
  };

  const guardarEntrada = async () => {
    if (!tipo) return;
    setSaving(true); setError(null);
    const body: Record<string, unknown> = { tipo, fecha, nota };
    if (tipo === 'compra') {
      if (itemsSel.length > 0) body.items = itemsSel; else { body.producto = producto; body.cantidad = cantidad; }
      body.monto = monto;
    }
    if (segModo === 'ninguno') body.seguimiento = null;
    if (segModo === 'dias')    { body.seguimiento = masDias(segDias); body.seguimientoMotivo = segMotivo; }
    if (segModo === 'fecha')   { body.seguimiento = segFecha;         body.seguimientoMotivo = segMotivo; }
    try {
      await api.post(`/marketing/contactos/${id}/entradas`, body);
      setTipo(null);
      await cargar(); onChanged();
    } catch (e: any) {
      setError(e?.response?.data?.error ?? 'No se pudo guardar');
    } finally { setSaving(false); }
  };

  const guardarDatos = async () => {
    setSaving(true); setError(null);
    try {
      await api.put(`/marketing/contactos/${id}`, { nombre: eNombre, telefono: eTel, email: eEmail, notas: eNotas });
      setEditando(false); await cargar(); onChanged();
    } catch (e: any) { setError(e?.response?.data?.error ?? 'No se pudo guardar'); }
    finally { setSaving(false); }
  };

  const cambiarEstado = async (estado: Estado) => {
    try { await api.put(`/marketing/contactos/${id}`, { estado }); await cargar(); onChanged(); }
    catch (e: any) { setError(e?.response?.data?.error ?? 'No se pudo cambiar el estado'); }
  };

  const guardarRecordatorio = async (fechaNueva: string | null, motivo?: string) => {
    try {
      await api.put(`/marketing/contactos/${id}/seguimiento`, { fecha: fechaNueva, motivo });
      setReprog(false); await cargar(); onChanged();
    } catch (e: any) { setError(e?.response?.data?.error ?? 'No se pudo guardar el recordatorio'); }
  };

  const borrarEntrada = async (entradaId: string) => {
    if (!window.confirm('¿Borrar esta entrada de la bitácora?')) return;
    try { await api.delete(`/marketing/entradas/${entradaId}`); await cargar(); onChanged(); }
    catch (e: any) { setError(e?.response?.data?.error ?? 'No se pudo borrar'); }
  };

  const borrarContacto = async () => {
    if (!window.confirm('¿Eliminar a esta persona y TODA su bitácora? No se puede deshacer.')) return;
    try { await api.delete(`/marketing/contactos/${id}`); onChanged(); onClose(); }
    catch (e: any) { setError(e?.response?.data?.error ?? 'No se pudo eliminar'); }
  };

  const c = data?.contacto;
  const ro = !!data?.soloLectura;
  const wa = waLink(c?.telefono ?? null);

  return (
    <Modal onClose={onClose} wide>
      <div className="sticky top-0 z-10 bg-gradient-to-r from-pink-500 to-purple-500 text-white px-5 py-4 rounded-t-2xl flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-bold text-lg leading-tight truncate">{c?.nombre ?? 'Cargando…'}</h2>
          {c && (
            <p className="text-xs text-white/80 mt-0.5 flex flex-wrap items-center gap-x-3">
              {c.sap && <span>Mi equipo · {c.sap.sapUserId}</span>}
              <span>En tu bitácora desde {verFecha(c.creado)}</span>
            </p>
          )}
        </div>
        <button type="button" onClick={onClose} aria-label="Cerrar" className="text-white/80 hover:text-white w-8 h-8 flex items-center justify-center flex-shrink-0">
          <I icon="fa-solid fa-xmark" className="text-lg" />
        </button>
      </div>

      <div className="p-5 space-y-4">
        {!data && !error && <div className="text-center py-8 text-gray-400"><I icon="fa-solid fa-spinner fa-spin" className="text-2xl" /></div>}
        {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

        {c && (
          <>
            {ro && <p className="text-xs text-blue-700 bg-blue-50 border border-blue-100 rounded-lg px-3 py-2"><I icon="fa-solid fa-eye" className="mr-1.5" />Modo lectura (Super Admin)</p>}

            {/* Datos de contacto */}
            {!editando ? (
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 text-sm">
                  <p className="flex flex-wrap items-center gap-2 text-gray-800">
                    <I icon="fa-solid fa-phone" className="text-gray-300 w-4" />
                    {c.telefono ? (<>
                      <a href={`tel:${c.telefono}`} className="hover:text-pink-600">{c.telefono}</a>
                      {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="text-[11px] font-semibold text-emerald-600 hover:text-emerald-700"><I icon="fa-brands fa-whatsapp" className="mr-1" />WhatsApp</a>}
                    </>) : <span className="text-gray-300">Sin teléfono</span>}
                  </p>
                  {c.email && <p className="text-gray-600"><I icon="fa-regular fa-envelope" className="text-gray-300 w-4 mr-1" />{c.email}</p>}
                  {c.notas && <p className="text-gray-500 text-xs max-w-md"><I icon="fa-regular fa-note-sticky" className="text-gray-300 w-4 mr-1" />{c.notas}</p>}
                  {c.sap && <p className="text-xs"><PersonaLink sapUserId={c.sap.sapUserId} name={c.nombre} className="text-pink-600 font-medium">Ver ficha SAP completa</PersonaLink></p>}
                </div>
                <div className="flex flex-col items-end gap-2">
                  <select value={c.estado} disabled={ro} onChange={e => cambiarEstado(e.target.value as Estado)}
                    className={`text-xs font-semibold rounded-full px-3 py-1.5 border-0 ${estiloDe(c.estado).cls} disabled:opacity-100`}>
                    {ETAPAS.map(k => <option key={k} value={k}>{ESTADO_STYLE[k].num}</option>)}
                  </select>
                  {!ro && (
                    <button type="button" onClick={() => { setENombre(c.nombre); setETel(c.telefono ?? ''); setEEmail(c.email ?? ''); setENotas(c.notas ?? ''); setEditando(true); }}
                      className="text-[11px] text-gray-500 hover:text-pink-600"><I icon="fa-solid fa-pen" className="mr-1" />Editar datos</button>
                  )}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-gray-50 rounded-xl p-3">
                <label className="text-xs text-gray-500 font-medium">Nombre<input value={eNombre} onChange={e => setENombre(e.target.value)} className={`${inputCls} mt-1`} /></label>
                <label className="text-xs text-gray-500 font-medium">Teléfono<input value={eTel} onChange={e => setETel(e.target.value)} inputMode="tel" className={`${inputCls} mt-1`} /></label>
                <label className="text-xs text-gray-500 font-medium">Correo<input value={eEmail} onChange={e => setEEmail(e.target.value)} className={`${inputCls} mt-1`} /></label>
                <label className="text-xs text-gray-500 font-medium sm:col-span-2">Notas<textarea value={eNotas} onChange={e => setENotas(e.target.value)} rows={2} className={`${inputCls} mt-1`} /></label>
                <div className="sm:col-span-2 flex gap-2 justify-end">
                  <button type="button" onClick={() => setEditando(false)} className="px-3 py-1.5 text-sm text-gray-500">Cancelar</button>
                  <button type="button" disabled={saving || !eNombre.trim()} onClick={guardarDatos} className="px-4 py-1.5 rounded-lg bg-pink-600 text-white text-sm font-semibold disabled:opacity-40">Guardar</button>
                </div>
              </div>
            )}

            {/* Resumen de compras */}
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="bg-gray-50 rounded-xl p-3"><p className="text-lg font-bold text-gray-900">{c.comprasCount}</p><p className="text-[11px] text-gray-500">compras</p></div>
              <div className="bg-gray-50 rounded-xl p-3"><p className="text-lg font-bold text-gray-900">{c.comprasMonto > 0 ? formatCurrency(c.comprasMonto) : '—'}</p><p className="text-[11px] text-gray-500">total registrado</p></div>
              <div className="bg-gray-50 rounded-xl p-3"><p className="text-sm font-bold text-gray-900 pt-1">{c.ultimaCompra ? verFecha(c.ultimaCompra) : '—'}</p><p className="text-[11px] text-gray-500">última compra</p></div>
            </div>

            {/* Recordatorio vigente */}
            {c.proximoSeguimiento && !reprog && (
              <div className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-2 ${c.vencido || c.hoy ? 'bg-red-50 border-red-200' : 'bg-sky-50 border-sky-200'}`}>
                <div>
                  <p className={`text-sm font-semibold ${c.vencido || c.hoy ? 'text-red-700' : 'text-sky-800'}`}>
                    <I icon="fa-solid fa-bell" className="mr-1.5" />
                    {c.vencido ? 'Recordatorio vencido' : c.hoy ? 'Recordatorio para hoy' : 'Próximo recordatorio'}: {verFecha(c.proximoSeguimiento)} <span className="font-normal">({cuando(c.proximoSeguimiento)})</span>
                  </p>
                  {c.seguimientoMotivo && <p className="text-xs text-gray-600 mt-0.5">{c.seguimientoMotivo}</p>}
                </div>
                {!ro && (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => { setRFecha(masDias(7)); setRMotivo(c.seguimientoMotivo ?? ''); setReprog(true); }} className="text-xs font-semibold text-gray-600 hover:text-gray-900">Cambiar</button>
                    <button type="button" onClick={() => guardarRecordatorio(null)} className="text-xs font-semibold text-gray-600 hover:text-red-600">Quitar</button>
                  </div>
                )}
              </div>
            )}
            {!ro && !c.proximoSeguimiento && !reprog && (
              <button type="button" onClick={() => { setRFecha(masDias(7)); setRMotivo(''); setReprog(true); }} className="text-xs font-semibold text-sky-700 hover:text-sky-900">
                <I icon="fa-regular fa-bell" className="mr-1" />Programar recordatorio
              </button>
            )}
            {reprog && (
              <div className="bg-sky-50 border border-sky-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <label className="text-xs text-gray-500 font-medium">Fecha<input type="date" min={hoyISO()} value={rFecha} onChange={e => setRFecha(e.target.value)} className={`${inputCls} mt-1`} /></label>
                <label className="text-xs text-gray-500 font-medium sm:col-span-2">Motivo<input value={rMotivo} onChange={e => setRMotivo(e.target.value)} maxLength={200} placeholder="Ej: preguntar si repite su pedido" className={`${inputCls} mt-1`} /></label>
                <div className="sm:col-span-3 flex justify-end gap-2">
                  <button type="button" onClick={() => setReprog(false)} className="px-3 py-1.5 text-sm text-gray-500">Cancelar</button>
                  <button type="button" disabled={!rFecha} onClick={() => guardarRecordatorio(rFecha, rMotivo)} className="px-4 py-1.5 rounded-lg bg-sky-600 text-white text-sm font-semibold disabled:opacity-40">Guardar recordatorio</button>
                </div>
              </div>
            )}

            {/* Acciones rapidas */}
            {!ro && (
              <div>
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Registrar en la bitácora</p>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(TIPO_INFO) as TipoEntrada[]).map(t => (
                    <button key={t} type="button" onClick={() => abrirForm(t)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${tipo === t ? 'border-pink-400 bg-pink-50 text-pink-700' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
                      <I icon={TIPO_INFO[t].icon} className={TIPO_INFO[t].color} />{TIPO_INFO[t].label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {tipo && !ro && (
              <div className="border border-pink-200 bg-pink-50/40 rounded-xl p-4 space-y-3">
                <p className="text-sm font-bold text-gray-800"><I icon={TIPO_INFO[tipo].icon} className={`${TIPO_INFO[tipo].color} mr-2`} />{TIPO_INFO[tipo].label}</p>

                {tipo === 'compra' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-3">
                      <p className="text-xs text-gray-500 font-medium mb-1">¿Qué compró? (productos de SAP)</p>
                      <ProductoPicker value={itemsSel} onChange={setItemsSel} />
                    </div>
                    {itemsSel.length === 0 && (
                      <>
                        <label className="text-xs text-gray-500 font-medium sm:col-span-2">…o escríbelo a mano si no está en SAP
                          <input value={producto} onChange={e => setProducto(e.target.value)} maxLength={300} placeholder="Ej: set de regalo" className={`${inputCls} mt-1`} />
                        </label>
                        <label className="text-xs text-gray-500 font-medium">Cantidad
                          <input type="number" min={0} value={cantidad} onChange={e => setCantidad(e.target.value)} className={`${inputCls} mt-1`} />
                        </label>
                      </>
                    )}
                    <label className="text-xs text-gray-500 font-medium">Monto (RD$)
                      <input type="number" min={0} value={monto} onChange={e => { setMonto(e.target.value); setMontoManual(e.target.value !== ''); }} placeholder={itemsSel.some(v => v.precio) ? 'Auto con los productos' : ''} className={`${inputCls} mt-1`} />
                    </label>
                    <label className="text-xs text-gray-500 font-medium">Fecha
                      <input type="date" max={hoyISO()} value={fecha} onChange={e => setFecha(e.target.value)} className={`${inputCls} mt-1`} />
                    </label>
                  </div>
                )}
                {tipo !== 'compra' && (
                  <label className="text-xs text-gray-500 font-medium block">Fecha
                    <input type="date" max={hoyISO()} value={fecha} onChange={e => setFecha(e.target.value)} className={`${inputCls} mt-1 sm:w-48`} />
                  </label>
                )}
                <label className="text-xs text-gray-500 font-medium block">{tipo === 'nota' ? 'Nota *' : 'Nota (opcional)'}
                  <textarea value={nota} onChange={e => setNota(e.target.value)} rows={2} maxLength={1000} className={`${inputCls} mt-1`} />
                </label>

                <div className="bg-white border border-gray-200 rounded-lg p-3 space-y-2">
                  <p className="text-xs font-semibold text-gray-600"><I icon="fa-regular fa-bell" className="text-sky-500 mr-1.5" />¿Volver a contactarla?</p>
                  <div className="flex flex-wrap gap-1.5">
                    {([1, 3, 7, 15, 30] as const).map(n => (
                      <button key={n} type="button" onClick={() => { setSegModo('dias'); setSegDias(n); }}
                        className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${segModo === 'dias' && segDias === n ? 'bg-sky-600 text-white border-sky-600' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
                        {n === 1 ? 'Mañana' : `${n} días`}
                      </button>
                    ))}
                    <button type="button" onClick={() => setSegModo('fecha')}
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${segModo === 'fecha' ? 'bg-sky-600 text-white border-sky-600' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>Otra fecha</button>
                    <button type="button" onClick={() => setSegModo('ninguno')}
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${segModo === 'ninguno' ? 'bg-gray-700 text-white border-gray-700' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>Sin recordatorio</button>
                    {tipo === 'nota' && (
                      <button type="button" onClick={() => setSegModo('mantener')}
                        className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${segModo === 'mantener' ? 'bg-gray-700 text-white border-gray-700' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>Dejar el actual</button>
                    )}
                  </div>
                  {segModo === 'fecha' && <input type="date" min={hoyISO()} value={segFecha} onChange={e => setSegFecha(e.target.value)} className={`${inputCls} sm:w-48`} />}
                  {(segModo === 'dias' || segModo === 'fecha') && (
                    <>
                      <p className="text-[11px] text-gray-400">Te recordaremos el {verFecha(segModo === 'dias' ? masDias(segDias) : segFecha)}.</p>
                      <input value={segMotivo} onChange={e => setSegMotivo(e.target.value)} maxLength={200} placeholder="Para qué (ej: preguntar si repite su pedido)" className={inputCls} />
                    </>
                  )}
                </div>

                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setTipo(null)} className="px-3 py-2 text-sm text-gray-500">Cancelar</button>
                  <button type="button" disabled={saving} onClick={guardarEntrada} className="px-5 py-2 rounded-lg bg-pink-600 text-white text-sm font-semibold hover:bg-pink-700 disabled:opacity-40">
                    {saving ? 'Guardando…' : 'Guardar'}
                  </button>
                </div>
              </div>
            )}

            {/* Linea de tiempo */}
            <div>
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Bitácora ({data?.entradas.length ?? 0})</p>
              {data && data.entradas.length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-6">Aún no hay movimientos registrados.</p>
              ) : (
                <div className="space-y-2">
                  {data?.entradas.map(e => {
                    const info = TIPO_INFO[e.tipo];
                    return (
                      <div key={e.id} className="flex items-start gap-3 bg-white border border-gray-100 rounded-xl px-3 py-2.5">
                        <div className={`w-8 h-8 rounded-full ${info.bg} flex items-center justify-center flex-shrink-0`}><I icon={info.icon} className={`${info.color} text-xs`} /></div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-gray-800">{info.label} <span className="text-xs font-normal text-gray-400">· {verFecha(e.fecha)}</span></p>
                          {e.producto && <p className="text-sm text-gray-700">{e.producto}</p>}
                          {(e.cantidad !== null || e.monto !== null) && (
                            <p className="text-xs text-gray-500">{e.cantidad !== null ? `${e.cantidad} productos` : ''}{e.cantidad !== null && e.monto !== null ? ' · ' : ''}{e.monto !== null ? formatCurrency(e.monto) : ''}</p>
                          )}
                          {e.nota && <p className="text-xs text-gray-500 whitespace-pre-wrap">{e.nota}</p>}
                        </div>
                        {!ro && <button type="button" onClick={() => borrarEntrada(e.id)} aria-label="Borrar" className="text-gray-300 hover:text-red-500 text-xs"><I icon="fa-regular fa-trash-can" /></button>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {!ro && (
              <div className="pt-2 border-t border-gray-100 text-right">
                <button type="button" onClick={borrarContacto} className="text-xs text-gray-400 hover:text-red-600"><I icon="fa-regular fa-trash-can" className="mr-1" />Eliminar persona</button>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

// ─── Vista principal (reutilizable) ──────────────────────────────────────────
export function MarketingView({ ownerId }: { ownerId?: string }) {
  const [data, setData] = useState<ListaResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [estado, setEstado] = useState<'todas' | Estado>('todas');
  const [soloPend, setSoloPend] = useState(false);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [nueva, setNueva] = useState(false);
  const [equipo, setEquipo] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const r = await api.get<ListaResponse>('/marketing/contactos', { params: ownerId ? { ownerId } : {} });
      setData(r.data); setError(null);
    } catch (e: any) { setError(e?.response?.data?.error ?? 'No se pudo cargar tu bitácora'); }
    finally { setLoading(false); }
  }, [ownerId]);
  useEffect(() => { setLoading(true); cargar(); }, [cargar]);

  if (loading) return <LoadingSpinner />;

  const ro = !!data?.soloLectura;
  const term = q.trim().toLowerCase();
  const lista = (data?.contactos ?? []).filter(c =>
    (estado === 'todas' || c.estado === estado) &&
    (!soloPend || c.hoy || c.vencido) &&
    (!term || c.nombre.toLowerCase().includes(term) || (c.telefono ?? '').includes(term)));
  const r = data?.resumen;
  const listaSap = lista.filter(c => !!c.sap);
  const listaPropias = lista.filter(c => !c.sap);
  const totalSap = (data?.contactos ?? []).filter(c => !!c.sap).length;
  const totalPropias = (data?.contactos ?? []).length - totalSap;

  const fila = (c: Contacto) => {
    const wa = waLink(c.telefono);
    const alerta = c.vencido || c.hoy;
    return (
      <div key={c.id} onClick={() => setAbierto(c.id)} role="button" tabIndex={0}
        onKeyDown={e => { if (e.key === 'Enter') setAbierto(c.id); }}
        className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-gray-50 cursor-pointer">
        <div className="w-10 h-10 rounded-full bg-pink-100 flex items-center justify-center flex-shrink-0">
          <span className="text-pink-600 text-sm font-bold">{c.nombre.charAt(0).toUpperCase()}</span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-gray-900 truncate">
            {c.nombre}
            <span className={`ml-2 text-[10px] font-semibold px-2 py-0.5 rounded-full ${estiloDe(c.estado).cls}`}>{estiloDe(c.estado).label}</span>
          </p>
          <p className="text-xs text-gray-400 truncate">
            {c.telefono ?? 'Sin teléfono'}
            {c.ultimaCompra ? ` · Última compra ${verFecha(c.ultimaCompra)}` : ''}
            {c.comprasCount > 0 ? ` · ${c.comprasCount} compra${c.comprasCount === 1 ? '' : 's'}` : ''}
          </p>
        </div>
        {c.proximoSeguimiento && (
          <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-full ${alerta ? 'bg-red-100 text-red-700' : 'bg-sky-100 text-sky-700'}`}
            title={c.seguimientoMotivo ?? undefined}>
            <I icon="fa-solid fa-bell" className="mr-1" />{alerta ? (c.hoy ? 'Hoy' : `Vencido ${verFecha(c.proximoSeguimiento)}`) : verFecha(c.proximoSeguimiento)}
          </span>
        )}
        <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
          {c.telefono && <a href={`tel:${c.telefono}`} title="Llamar" className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 flex items-center justify-center"><I icon="fa-solid fa-phone" className="text-xs" /></a>}
          {wa && <a href={wa} target="_blank" rel="noopener noreferrer" title="WhatsApp" className="w-8 h-8 rounded-lg bg-green-50 text-green-600 hover:bg-green-100 flex items-center justify-center"><I icon="fa-brands fa-whatsapp" /></a>}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {error && <ErrorAlert message={error} />}

      {r && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          <button type="button" onClick={() => { setSoloPend(s => !s); setEstado('todas'); }}
            className={`rounded-xl border p-3 text-left transition-colors ${soloPend ? 'border-red-300 bg-red-50' : 'border-gray-100 bg-white hover:bg-gray-50'}`}>
            <p className={`text-2xl font-bold ${r.pendientesHoy > 0 ? 'text-red-600' : 'text-gray-800'}`}>{r.pendientesHoy}</p>
            <p className="text-[11px] text-gray-500 font-medium"><I icon="fa-solid fa-bell" className="mr-1" />Seguimientos pendientes</p>
          </button>
          {ETAPAS.map(k => [k, ESTADO_STYLE[k].num, r.etapas?.[k] ?? 0] as [Estado, string, number]).map(([k, label, n]) => (
            <button key={k} type="button" onClick={() => { setEstado(e => (e === k ? 'todas' : k)); setSoloPend(false); }}
              className={`rounded-xl border p-3 text-left transition-colors ${estado === k ? 'border-pink-300 bg-pink-50' : 'border-gray-100 bg-white hover:bg-gray-50'}`}>
              <p className="text-2xl font-bold text-gray-800">{n}</p>
              <p className="text-[11px] text-gray-500 font-medium">{label}</p>
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por nombre o teléfono…"
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm w-full sm:w-72 focus:outline-none focus:ring-2 focus:ring-pink-300" />
        {!ro && (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setEquipo(true)} className="px-3 py-2 rounded-lg border border-gray-300 text-sm font-semibold text-gray-700 hover:bg-gray-50">
              <I icon="fa-solid fa-people-group" className="mr-1.5 text-gray-400" />Mi equipo
            </button>
            <button type="button" onClick={() => setNueva(true)} className="px-4 py-2 rounded-lg bg-pink-600 text-white text-sm font-semibold hover:bg-pink-700">
              <I icon="fa-solid fa-plus" className="mr-1.5" />Nuevo cliente
            </button>
          </div>
        )}
      </div>

      {/* Dos listas separadas: consultoras del equipo SAP y clientas propias (bitacora fuera de SAP) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {([
          { titulo: 'Consultoras (SAP)', icono: 'fa-solid fa-people-group', items: listaSap, total: totalSap, vacio: 'Aún no das seguimiento a nadie de tu equipo. Usa "Mi equipo".' },
          { titulo: 'Clientes (propios)', icono: 'fa-solid fa-user-group', items: listaPropias, total: totalPropias, vacio: 'Aún no tienes clientes propios. Agrega el primero con "Nuevo cliente".' },
        ]).map(sec => (
          <div key={sec.titulo} className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <p className="px-4 py-3 text-sm font-bold text-gray-800 border-b border-gray-100 flex items-center justify-between">
              <span><I icon={sec.icono} className="text-pink-500 mr-2" />{sec.titulo}</span>
              <span className="text-xs font-semibold text-gray-400">{sec.items.length}{sec.items.length !== sec.total ? ` de ${sec.total}` : ''}</span>
            </p>
            {sec.items.length === 0 ? (
              <div className="py-10 px-4 text-center text-sm text-gray-400">
                {sec.total === 0 ? (ro ? 'Sin registros en esta lista.' : sec.vacio) : 'Sin resultados con esos filtros.'}
              </div>
            ) : (
              <div className="divide-y divide-gray-100">{sec.items.map(fila)}</div>
            )}
          </div>
        ))}
      </div>

      {abierto && <ContactoDetalle id={abierto} onClose={() => setAbierto(null)} onChanged={cargar} />}
      {nueva && <NuevaPersonaModal onClose={() => setNueva(false)} onCreated={id => { setNueva(false); cargar(); setAbierto(id); }} />}
      {equipo && <EquipoModal onClose={() => setEquipo(false)} onCreated={id => { setEquipo(false); cargar(); setAbierto(id); }} />}
    </div>
  );
}

export default function MarketingPage() {
  return (
    <Layout>
      <div className="p-6 max-w-6xl mx-auto space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <I icon="fa-solid fa-address-book" className="text-pink-500" />Mi CRM
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Tu bitácora personal de clientes: registra lo que compran, tus llamadas y cuándo volver a contactarlas. Solo tú la ves y no se envía a SAP.
          </p>
        </div>
        <MarketingView />
      </div>
    </Layout>
  );
}
