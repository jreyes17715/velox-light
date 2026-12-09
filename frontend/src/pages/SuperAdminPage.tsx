import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Layout } from '../components/Layout/Layout';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, Legend,
} from 'recharts';
import api from '../utils/api';
import { StatusBadge, STATUS_BADGE_ENABLED } from '../components/Common/StatusBadge';
import { PersonaLink } from '../components/Common/PersonaLink';
import { MarketingView } from './MarketingPage';
import { useAuthStore } from '../store/authStore';
import { FechasCompraPanel } from '../components/Admin/FechasCompraPanel';
import { CalificacionPanel } from '../components/Admin/CalificacionPanel';

// ─── Types ────────────────────────────────────────────────────────────────────

interface UnidadRow {
  directoraId: string; sapUserId: string; nombre: string; unidad: string;
  miembros: number; compraBruta: number; compraNeta: number; rate: number;
  comision: number; pedidos: number;
}
interface Resumen {
  totalBruta: number; totalNeta: number; totalComision: number;
  totalPedidos: number; unidadesCount: number;
  todaySales: number; yesterdaySales: number; lastMonthBruta: number;
  todaySalesNeta: number; yesterdaySalesNeta: number; lastMonthNeta: number;
  consultorasActivas: number; lastMonthConsultorasActivas: number;
  unidadesActivas: number; lastMonthUnidadesActivas: number;
  totalMetas: number;
}
interface RankingPersona { sapUserId: string; name: string; role: string; ventas: number; ventasNeta: number; }
interface OverviewResponse { month: number; year: number; resumen: Resumen; unidades: UnidadRow[]; rankingPersonas: RankingPersona[]; }

interface SearchResult {
  id: string; sapUserId: string; name: string; role: string; unitName: string | null;
  supervisor: { name: string; unitName: string | null } | null;
}
interface UserDetail {
  user: {
    id: string; sapUserId: string; name: string; email: string | null;
    role: string; unitName: string | null;
    supervisor: { name: string; sapUserId: string; unitName: string | null } | null;
    subordinadasCount: number; reclutasCount: number;
    reclutas: { name: string; sapUserId: string; role: string }[];
  };
  mesActual: { month: number; year: number; ventas: number; pedidos: number; meta: number };
  historial: { month: number; year: number; ventas: number; pedidos: number }[];
  ultimasVentas: { sapDocNum: number | null; amount: string; saleDate: string; status: string }[];
}
interface UnitDetail {
  directora: { id: string; sapUserId: string; name: string; unidad: string };
  month: number; year: number; totalBruta: number; totalNeta: number;
  miembros: { sapUserId: string; name: string; esDirectora: boolean; ventas: number; pedidos: number; meta: number; pct: number }[];
}
interface MetaMiembro { id: string; sapUserId: string; name: string; role: string; meta: number; ventas?: number; }
interface MetaGrupo {
  directoraId: string; directoraSapId: string; directoraNombre: string;
  unidad: string; directoraMeta: number; miembros: MetaMiembro[];
  produccionGrupo?: number; produccionDirectora?: number;
}
interface MetasResponse { month: number; year: number; grupos: MetaGrupo[]; metaAroma?: number; }
interface ReclutaRow { sapUserId: string; name: string; role: string; status?: string | null; ventas: number; pedidos: number; activa: boolean; }
interface IniciadoraRow {
  id: string; sapUserId: string; name: string; role: string; unidad: string; status?: string | null;
  totalReclutas: number; reclutasActivas: number;
  produccionBruta: number; produccionNeta: number;
  reclutas: ReclutaRow[];
}
interface IniciadorasResponse { month: number; year: number; iniciadoras: IniciadoraRow[]; }
interface ConsultoraRow {
  id: string; sapUserId: string; name: string; role: string;
  unidad: string; ventas: number; pedidos: number; status?: string | null;
  directoraId?: string | null; directoraName?: string | null; iniciadoraId?: string | null; iniciadoraName?: string | null;
}
interface ConsultorasResponse { month: number; year: number; consultoras: ConsultoraRow[]; }

// ─── Helpers ─────────────────────────────────────────────────────────────────

function fmt(n: number) {
  return new Intl.NumberFormat('es-DO', { style: 'currency', currency: 'DOP', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}
function pct(rate: number) { return `${(rate * 100).toFixed(0)}%`; }
function deltaPct(current: number, prev: number): number {
  if (!prev) return 0;
  return ((current - prev) / prev) * 100;
}
const MONTHS = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const MONTHS_SHORT = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];

const I = ({ icon, className = '' }: { icon: string; className?: string }) => (
  <i className={`${icon} fa-fw ${className}`} aria-hidden="true" />
);

function Medal({ pos }: { pos: number }) {
  if (pos === 0) return <I icon="fa-solid fa-trophy" className="text-yellow-500" />;
  if (pos === 1) return <I icon="fa-solid fa-medal" className="text-gray-400" />;
  if (pos === 2) return <I icon="fa-solid fa-medal" className="text-amber-600" />;
  return <span className="text-xs text-gray-400">{pos + 1}</span>;
}

// ─── KPI Card ────────────────────────────────────────────────────────────────

function KpiCard({ icon, iconBg, iconColor, label, value, compareLabel, delta }: {
  icon: string; iconBg: string; iconColor: string;
  label: string; value: string;
  compareLabel: string; delta: number;
}) {
  const positive = delta >= 0;
  return (
    <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5 flex items-center gap-4">
      <div className={`w-12 h-12 ${iconBg} rounded-xl flex items-center justify-center flex-shrink-0`}>
        <I icon={icon} className={`text-xl ${iconColor}`} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs text-gray-500 font-semibold uppercase tracking-wide">{label}</p>
        <p className="text-xl font-bold text-gray-900 mt-0.5 truncate">{value}</p>
        <div className="flex items-center gap-1 mt-0.5">
          <span className="text-xs text-gray-400">{compareLabel}</span>
          <span className={`text-xs font-semibold flex items-center gap-0.5 ${positive ? 'text-green-600' : 'text-red-500'}`}>
            <I icon={positive ? 'fa-solid fa-arrow-up' : 'fa-solid fa-arrow-down'} className="text-[10px]" />
            {Math.abs(delta).toFixed(2)}%
          </span>
        </div>
      </div>
    </div>
  );
}

// ─── Avance General Gauge ────────────────────────────────────────────────────

function AvanceGauge({ produccion, meta }: { produccion: number; meta: number }) {
  const avance = meta > 0 ? Math.min((produccion / meta) * 100, 100) : 0;
  const faltante = meta > produccion ? meta - produccion : 0;

  // Semicirculo dibujado con un <path> de SVG (en vez de recortar un PieChart
  // con overflow-hidden + margin negativo, que se cortaba arriba en algunos
  // navegadores/zooms). El viewBox incluye margen de sobra arriba y a los
  // lados para que el arco nunca quede pegado al borde del contenedor.
  const R = 80;
  const CX = 100, CY = 92;
  const arcPath = `M ${CX - R},${CY} A ${R},${R} 0 0 1 ${CX + R},${CY}`;
  const circumference = Math.PI * R;
  const dashOffset = circumference - (avance / 100) * circumference;

  return (
    <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Avance General de Metas</p>
      <div className="flex flex-col items-center">
        <div className="relative w-full max-w-[200px]">
          <svg viewBox="0 0 200 110" className="w-full">
            <path d={arcPath} fill="none" stroke="#f3f4f6" strokeWidth="16" strokeLinecap="round" />
            <path d={arcPath} fill="none" stroke="#ec4899" strokeWidth="16" strokeLinecap="round"
              strokeDasharray={circumference} strokeDashoffset={dashOffset}
              style={{ transition: 'stroke-dashoffset 0.7s ease' }} />
          </svg>
          <div className="absolute inset-x-0 bottom-1 flex items-center justify-center">
            <p className="text-2xl font-bold text-gray-900">{avance.toFixed(2)}%</p>
          </div>
        </div>
        <p className="text-xs text-gray-400 mt-1">Cumplimiento General</p>
        <p className="text-xs text-gray-500 mt-2">{fmt(produccion)} / {meta > 0 ? fmt(meta) : 'Sin meta'}</p>
        {faltante > 0 && (
          <div className="mt-3 w-full bg-red-50 rounded-lg px-3 py-2 flex justify-between">
            <span className="text-xs text-red-600">Faltante para la meta:</span>
            <span className="text-xs font-bold text-red-700">{fmt(faltante)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Ranking Top 5 ───────────────────────────────────────────────────────────

function RankingTop5({ personas }: { personas: RankingPersona[] }) {
  return (
    <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Ranking de Personas (Produccion del Mes)</p>
      <div className="space-y-3">
        {personas.map((p, i) => (
          <div key={p.sapUserId} className="flex items-center gap-3">
            <div className="w-6 text-center flex-shrink-0">
              {i < 3
                ? <I icon="fa-solid fa-circle" className={`text-xs ${i === 0 ? 'text-yellow-400' : i === 1 ? 'text-gray-400' : 'text-amber-600'}`} />
                : <span className="text-xs text-gray-400">{i + 1}</span>
              }
            </div>
            <div className="w-7 h-7 bg-pink-100 rounded-full flex items-center justify-center flex-shrink-0">
              <span className="text-pink-600 text-xs font-bold">{p.name.charAt(0)}</span>
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-gray-800 truncate">{p.name}</p>
              <p className="text-xs text-gray-400 capitalize">{p.role}</p>
            </div>
            <p className="text-xs font-bold text-pink-700">{fmt(p.ventas)}</p>
          </div>
        ))}
        {personas.length === 0 && <p className="text-xs text-gray-400 text-center py-4">Sin datos</p>}
      </div>
    </div>
  );
}

// ─── Produccion por Nivel ────────────────────────────────────────────────────

function ProduccionPorNivel({ unidades }: { unidades: UnidadRow[] }) {
  type Nivel = 'directoras' | 'unidades';
  const [nivel, setNivel] = useState<Nivel>('directoras');

  const dataDirectoras = [...unidades]
    .filter(u => u.compraBruta > 0)
    .slice(0, 8)
    .map(u => ({ name: u.nombre.split(' ')[0] + ' ' + (u.nombre.split(' ')[1] ?? ''), value: u.compraBruta }));

  const dataUnidades = [...unidades]
    .filter(u => u.compraBruta > 0)
    .slice(0, 8)
    .map(u => ({ name: u.unidad.length > 14 ? u.unidad.slice(0, 14) + '.' : u.unidad, value: u.compraBruta }));

  const chartData = nivel === 'directoras' ? dataDirectoras : dataUnidades;

  const TABS: { key: Nivel; label: string }[] = [
    { key: 'directoras', label: 'Directoras' },
    { key: 'unidades',   label: 'Unidades'   },
  ];

  return (
    <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
      <div className="flex items-center justify-between mb-4">
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Produccion por Nivel</p>
        <div className="flex gap-1 bg-gray-100 p-0.5 rounded-lg">
          {TABS.map(t => (
            <button
              key={t.key}
              onClick={() => setNivel(t.key)}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${nivel === t.key ? 'bg-white shadow text-pink-700' : 'text-gray-500 hover:text-gray-700'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <ResponsiveContainer width="100%" height={220}>
        <BarChart data={chartData} layout="vertical" margin={{ left: 8, right: 16 }}>
          <XAxis type="number" hide />
          <YAxis type="category" dataKey="name" width={90} tick={{ fontSize: 10, fill: '#6b7280' }} axisLine={false} tickLine={false} />
          <Tooltip formatter={(v: number) => fmt(v)} contentStyle={{ fontSize: 11, borderRadius: 8 }} />
          <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={18}>
            {chartData.map((_, i) => <Cell key={i} fill={i === 0 ? '#ec4899' : i === 1 ? '#f472b6' : '#fbcfe8'} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// ─── Termometro Global ───────────────────────────────────────────────────────

function TermometroGlobal({ produccion, meta, month, year }: { produccion: number; meta: number; month: number; year: number }) {
  const avance = meta > 0 ? Math.min((produccion / meta) * 100, 100) : 0;
  const faltante = meta > produccion ? meta - produccion : 0;

  return (
    <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Termometro de Meta ({MONTHS[month - 1]} {year})</p>
      <div className="flex gap-4 items-end">
        {/* Termometro visual */}
        <div className="flex flex-col items-center gap-1 flex-shrink-0">
          <div className="relative w-5 bg-gray-100 rounded-full overflow-hidden" style={{ height: 140 }}>
            <div
              className="absolute bottom-0 w-full bg-pink-500 rounded-full transition-all duration-700"
              style={{ height: `${avance}%` }}
            />
          </div>
          <div className="w-5 h-5 bg-pink-500 rounded-full border-2 border-pink-300" />
        </div>
        {/* Datos */}
        <div className="flex-1 space-y-2 text-sm">
          <div className="bg-pink-50 rounded-lg p-2.5">
            <p className="text-xs text-pink-600 font-semibold">Meta del Mes</p>
            <p className="text-base font-bold text-pink-800">{meta > 0 ? fmt(meta) : 'Sin meta'}</p>
          </div>
          <div className="bg-gray-50 rounded-lg p-2.5">
            <p className="text-xs text-gray-500 font-semibold">Producido</p>
            <p className="text-base font-bold text-gray-800">{fmt(produccion)}</p>
            <p className="text-lg font-black text-pink-600 mt-0.5">{avance.toFixed(2)}%</p>
          </div>
          {faltante > 0 && (
            <div className="bg-red-50 rounded-lg p-2 flex justify-between items-center">
              <span className="text-xs text-red-600">Faltante:</span>
              <span className="text-xs font-bold text-red-700">{fmt(faltante)}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Panel: Buscar Persona ────────────────────────────────────────────────────

function BuscarPersona({ month, year }: { month: number; year: number }) {
  const [q, setQ]               = useState('');
  const [results, setResults]   = useState<SearchResult[]>([]);
  const [selected, setSelected] = useState<UserDetail | null>(null);
  const [loading, setLoading]   = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const search = useCallback((val: string) => {
    if (val.length < 2) { setResults([]); return; }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const r = await api.get<SearchResult[]>('/superadmin/search', { params: { q: val } });
      setResults(r.data);
    }, 300);
  }, []);

  const loadUser = async (sapUserId: string) => {
    setLoading(true); setResults([]); setQ('');
    try {
      const r = await api.get<UserDetail>(`/superadmin/user/${sapUserId}`, { params: { month, year } });
      setSelected(r.data);
    } finally { setLoading(false); }
  };

  if (loading) return <div className="text-center py-16 text-gray-400">Cargando perfil...</div>;

  return (
    <div className="space-y-5">
      <div className="relative">
        <input
          type="text" value={q}
          onChange={e => { setQ(e.target.value); search(e.target.value); if (!e.target.value) setSelected(null); }}
          placeholder="Buscar por nombre..."
          className="w-full border border-gray-300 rounded-xl px-4 py-3 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300"
        />
        <I icon="fa-solid fa-magnifying-glass" className="absolute right-3 top-3.5 text-gray-400 text-sm" />
        {results.length > 0 && (
          <div className="absolute z-10 top-full mt-1 w-full bg-white border border-gray-200 rounded-xl shadow-lg max-h-60 overflow-y-auto">
            {results.map(r => (
              <button key={r.id} onClick={() => loadUser(r.sapUserId)}
                className="w-full text-left px-4 py-3 hover:bg-pink-50 flex items-center justify-between border-b last:border-0">
                <div>
                  <p className="font-medium text-gray-900 text-sm">{r.name}</p>
                  <p className="text-xs text-gray-400">{r.sapUserId}{r.supervisor ? ` - ${r.supervisor.unitName ?? r.supervisor.name}` : ''}</p>
                </div>
                <span className={`text-xs px-2 py-0.5 rounded-full ${r.role === 'directora' ? 'bg-purple-100 text-purple-700' : 'bg-gray-100 text-gray-500'}`}>{r.role}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {selected && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-gray-200 p-5 flex items-center gap-4">
            <div className="w-14 h-14 bg-pink-500 rounded-full flex items-center justify-center flex-shrink-0">
              <span className="text-white text-xl font-bold">{selected.user.name.charAt(0)}</span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-gray-900">{selected.user.name}</h2>
                <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${selected.user.role === 'directora' ? 'bg-purple-100 text-purple-700' : 'bg-gray-100 text-gray-500'}`}>{selected.user.role}</span>
              </div>
              <p className="text-xs text-gray-400 mt-0.5">
                {selected.user.sapUserId}
                {selected.user.unitName ? ` - ${selected.user.unitName}` : ''}
                {selected.user.supervisor ? ` - Supervisora: ${selected.user.supervisor.name}` : ''}
              </p>
            </div>
            <button onClick={() => setSelected(null)} className="text-gray-400 hover:text-gray-600"><I icon="fa-solid fa-xmark" className="text-lg" /></button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'Compras del Mes', value: fmt(selected.mesActual.ventas) },
              { label: 'Pedidos', value: String(selected.mesActual.pedidos) },
              { label: 'Meta', value: selected.mesActual.meta > 0 ? fmt(selected.mesActual.meta) : '-' },
              { label: 'Cumplimiento', value: selected.mesActual.meta > 0 ? `${((selected.mesActual.ventas / selected.mesActual.meta) * 100).toFixed(1)}%` : '-' },
            ].map(s => (
              <div key={s.label} className="bg-white rounded-xl border border-gray-200 p-4">
                <p className="text-xs text-gray-500 uppercase tracking-wide font-semibold">{s.label}</p>
                <p className="text-xl font-bold text-gray-900 mt-1">{s.value}</p>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white rounded-xl border border-gray-200 p-4">
              <p className="text-xs text-gray-500 uppercase tracking-wide font-semibold mb-2">Estructura</p>
              <div className="space-y-1 text-sm">
                {selected.user.supervisor && <div className="flex justify-between"><span className="text-gray-500">Supervisora</span><span className="font-medium">{selected.user.supervisor.name}</span></div>}
                <div className="flex justify-between"><span className="text-gray-500">Consultoras</span><span className="font-medium">{selected.user.subordinadasCount}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">Asociadas</span><span className="font-medium">{selected.user.reclutasCount}</span></div>
              </div>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-4">
              <p className="text-xs text-gray-500 uppercase tracking-wide font-semibold mb-2">Ultimas Compras</p>
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {selected.ultimasVentas.length === 0 && <p className="text-xs text-gray-400">Sin compras</p>}
                {selected.ultimasVentas.map((v, i) => (
                  <div key={i} className="flex justify-between text-xs">
                    <span className="text-gray-500">{new Date(v.saleDate).toLocaleDateString('es-DO')}</span>
                    <span className="font-medium text-gray-800">{fmt(Number(v.amount))}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <p className="text-xs text-gray-500 uppercase tracking-wide font-semibold mb-3">Historial 6 Meses</p>
            <ResponsiveContainer width="100%" height={150}>
              <BarChart data={selected.historial}>
                <XAxis dataKey={d => MONTHS_SHORT[d.month - 1]} tick={{ fontSize: 10, fill: '#9ca3af' }} axisLine={false} tickLine={false} />
                <YAxis hide />
                <Tooltip formatter={(v: number) => fmt(v)} contentStyle={{ fontSize: 11, borderRadius: 8 }} />
                <Bar dataKey="ventas" radius={[4,4,0,0]}>
                  {selected.historial.map((_, i) => <Cell key={i} fill={i === selected.historial.length - 1 ? '#ec4899' : '#f9a8d4'} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
      {!selected && q.length === 0 && (
        <div className="text-center py-12 text-gray-400">
          <I icon="fa-solid fa-magnifying-glass" className="text-5xl mb-3 block" />
          <p>Escribe el nombre de una consultora o directora</p>
        </div>
      )}
    </div>
  );
}

// ─── Panel: Ver Unidad ────────────────────────────────────────────────────────

function VerUnidad({ month, year, unidades }: { month: number; year: number; unidades: UnidadRow[] }) {
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail]         = useState<UnitDetail | null>(null);
  const [loading, setLoading]       = useState(false);

  const load = async (directoraId: string) => {
    if (!directoraId) { setDetail(null); return; }
    setLoading(true);
    try {
      const r = await api.get<UnitDetail>(`/superadmin/unit/${directoraId}`, { params: { month, year } });
      setDetail(r.data);
    } finally { setLoading(false); }
  };

  return (
    <div className="space-y-5">
      <select value={selectedId} onChange={e => { setSelectedId(e.target.value); load(e.target.value); }}
        className="w-full border border-gray-300 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300">
        <option value="">Seleccionar unidad...</option>
        {unidades.map(u => <option key={u.directoraId} value={u.directoraId}>{u.unidad} - {u.nombre}</option>)}
      </select>
      {loading && <div className="text-center py-16 text-gray-400">Cargando unidad...</div>}
      {detail && !loading && (
        <div className="space-y-4">
          <div className="bg-gradient-to-r from-pink-500 to-pink-700 rounded-xl p-5 text-white">
            <p className="text-sm font-semibold opacity-80">Unidad</p>
            <p className="text-2xl font-bold">{detail.directora.unidad}</p>
            <p className="text-sm opacity-80 mt-0.5">Directora: {detail.directora.name}</p>
            <div className="flex gap-6 mt-3 text-sm">
              <div><p className="opacity-70">Prod. Bruta</p><p className="font-bold">{fmt(detail.totalBruta)}</p></div>
              <div><p className="opacity-70">Prod. Neta</p><p className="font-bold">{fmt(detail.totalNeta)}</p></div>
              <div><p className="opacity-70">Miembros</p><p className="font-bold">{detail.miembros.length}</p></div>
            </div>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <div className="px-5 py-3 border-b border-gray-100">
              <p className="font-semibold text-gray-800 text-sm">Miembros - {MONTHS[detail.month - 1]} {detail.year}</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
                  <tr>
                    <th className="px-4 py-3 text-center w-8">#</th>
                    <th className="px-4 py-3 text-left">Nombre</th>
                    <th className="px-4 py-3 text-right">Compras</th>
                    <th className="px-4 py-3 text-right">Pedidos</th>
                    <th className="px-4 py-3 text-right">Meta</th>
                    <th className="px-4 py-3 text-center">% Cumpl.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {detail.miembros.map((m, i) => (
                    <tr key={m.sapUserId} className={`hover:bg-gray-50 ${m.ventas === 0 ? 'opacity-40' : ''}`}>
                      <td className="px-4 py-3 text-center text-xs text-gray-400">{i + 1}</td>
                      <td className="px-4 py-3">
                        <PersonaLink sapUserId={m.sapUserId} name={m.name} className="font-medium text-gray-900" />
                        {m.esDirectora && <span className="ml-2 text-xs bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded-full">Dir.</span>}
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-gray-800">{m.ventas > 0 ? fmt(m.ventas) : '-'}</td>
                      <td className="px-4 py-3 text-right text-gray-500">{m.pedidos}</td>
                      <td className="px-4 py-3 text-right text-gray-500">{m.meta > 0 ? fmt(m.meta) : '-'}</td>
                      <td className="px-4 py-3 text-center">
                        {m.meta > 0 ? (
                          <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${m.pct >= 100 ? 'bg-green-100 text-green-700' : m.pct >= 70 ? 'bg-yellow-100 text-yellow-700' : 'bg-red-100 text-red-600'}`}>
                            {m.pct.toFixed(0)}%
                          </span>
                        ) : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      {!detail && !loading && (
        <div className="text-center py-12 text-gray-400">
          <I icon="fa-solid fa-building" className="text-5xl mb-3 block" />
          <p>Selecciona una unidad para ver su detalle</p>
        </div>
      )}
    </div>
  );
}

// ─── Panel: Directoras ────────────────────────────────────────────────────────

function DirectorasPanel({ unidades, month, year }: { month: number; year: number; unidades: UnidadRow[] }) {
  const [search, setSearch]             = useState('');
  const [modalOpen, setModalOpen]       = useState(false);
  const [detail, setDetail]             = useState<UnitDetail | null>(null);
  const [loadingModal, setLoadingModal] = useState(false);

  const filtered = unidades.filter(u =>
    u.nombre.toLowerCase().includes(search.toLowerCase()) ||
    u.unidad.toLowerCase().includes(search.toLowerCase())
  );

  const openDetail = async (directoraId: string) => {
    setDetail(null); setModalOpen(true); setLoadingModal(true);
    try {
      const r = await api.get<UnitDetail>(`/superadmin/unit/${directoraId}`, { params: { month, year } });
      setDetail(r.data);
    } finally { setLoadingModal(false); }
  };

  return (
    <div className="space-y-4">
      <div className="relative">
        <input type="text" value={search} onChange={e => setSearch(e.target.value)}
          placeholder="Buscar directora o unidad..."
          className="w-full border border-gray-300 rounded-xl px-4 py-3 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300" />
        <I icon="fa-solid fa-magnifying-glass" className="absolute right-3 top-3.5 text-gray-400 text-sm" />
      </div>
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between">
          <p className="font-semibold text-gray-800 text-sm"><I icon="fa-solid fa-id-card" className="mr-2 text-pink-500" />Directoras registradas</p>
          <span className="text-xs text-gray-400">{filtered.length} directoras</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
              <tr>
                <th className="px-4 py-3 text-center w-8">#</th>
                <th className="px-4 py-3 text-left">Directora</th>
                <th className="px-4 py-3 text-left">Unidad</th>
                <th className="px-4 py-3 text-right">Miembros</th>
                <th className="px-4 py-3 text-right">Prod. Bruta</th>
                <th className="px-4 py-3 text-center">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.map((u, i) => (
                <tr key={u.sapUserId} className={`hover:bg-gray-50 transition-colors ${u.compraBruta === 0 ? 'opacity-50' : ''}`}>
                  <td className="px-4 py-3 text-center text-xs text-gray-400">{i + 1}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 bg-purple-100 rounded-full flex items-center justify-center flex-shrink-0">
                        <span className="text-purple-600 text-xs font-bold">{u.nombre.charAt(0)}</span>
                      </div>
                      <PersonaLink sapUserId={u.sapUserId} name={u.nombre} className="font-medium text-gray-900" />
                    </div>
                  </td>
                  <td className="px-4 py-3 text-gray-500">{u.unidad || <span className="italic text-gray-300">Sin nombre</span>}</td>
                  <td className="px-4 py-3 text-right text-gray-600">{u.miembros}</td>
                  <td className="px-4 py-3 text-right font-medium text-gray-700">{u.compraBruta > 0 ? fmt(u.compraBruta) : '-'}</td>
                  <td className="px-4 py-3 text-center">
                    <button onClick={() => openDetail(u.directoraId)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium bg-purple-50 text-purple-700 hover:bg-purple-100 px-3 py-1.5 rounded-lg transition-colors">
                      <I icon="fa-solid fa-users" className="text-xs" />Ver grupo
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {modalOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => { setModalOpen(false); setDetail(null); }}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
              {loadingModal ? <p className="font-semibold text-gray-700">Cargando...</p>
                : detail ? <div><p className="font-bold text-gray-900">{detail.directora.unidad || detail.directora.name}</p><p className="text-xs text-gray-400 mt-0.5">Directora: {detail.directora.name} &middot; {detail.miembros.length} miembros</p></div>
                : null}
              <button onClick={() => { setModalOpen(false); setDetail(null); }} className="text-gray-400 hover:text-gray-600 ml-4"><I icon="fa-solid fa-xmark" className="text-xl" /></button>
            </div>
            <div className="overflow-y-auto flex-1">
              {loadingModal && <div className="flex items-center justify-center py-16 text-gray-400"><I icon="fa-solid fa-spinner fa-spin" className="text-3xl" /></div>}
              {!loadingModal && detail && (
                <>
                  <div className="grid grid-cols-3 gap-px bg-gray-100">
                    <div className="bg-white px-5 py-4"><p className="text-xs text-gray-500 font-semibold uppercase">Prod. Bruta</p><p className="text-lg font-bold text-gray-900 mt-0.5">{fmt(detail.totalBruta)}</p></div>
                    <div className="bg-white px-5 py-4"><p className="text-xs text-gray-500 font-semibold uppercase">Prod. Neta</p><p className="text-lg font-bold text-gray-900 mt-0.5">{fmt(detail.totalNeta)}</p></div>
                    <div className="bg-white px-5 py-4"><p className="text-xs text-gray-500 font-semibold uppercase">Miembros</p><p className="text-lg font-bold text-gray-900 mt-0.5">{detail.miembros.length}</p></div>
                  </div>
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 sticky top-0"><tr className="text-gray-500 text-xs uppercase border-b border-gray-100">
                      <th className="px-5 py-3 text-left">Nombre</th>
                      <th className="px-5 py-3 text-right">Compras</th>
                      <th className="px-5 py-3 text-right">Pedidos</th>
                      <th className="px-5 py-3 text-center">Avance</th>
                    </tr></thead>
                    <tbody className="divide-y divide-gray-100">
                      {detail.miembros.map(m => (
                        <tr key={m.sapUserId} className={`hover:bg-gray-50 ${m.ventas === 0 ? 'opacity-40' : ''}`}>
                          <td className="px-5 py-3">
                            <div className="flex items-center gap-2">
                              <div className="w-7 h-7 bg-pink-100 rounded-full flex items-center justify-center flex-shrink-0"><span className="text-pink-600 text-xs font-bold">{m.name.charAt(0)}</span></div>
                              <PersonaLink sapUserId={m.sapUserId} name={m.name} className="font-medium text-gray-800" />
                              {m.esDirectora && <span className="text-xs bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded-full">Dir.</span>}
                            </div>
                          </td>
                          <td className="px-5 py-3 text-right font-medium text-gray-800">{m.ventas > 0 ? fmt(m.ventas) : '-'}</td>
                          <td className="px-5 py-3 text-right text-gray-500">{m.pedidos}</td>
                          <td className="px-5 py-3 text-center">
                            {m.meta > 0 ? <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${m.pct >= 100 ? 'bg-green-100 text-green-700' : m.pct >= 70 ? 'bg-yellow-100 text-yellow-700' : 'bg-red-100 text-red-600'}`}>{m.pct.toFixed(0)}%</span> : '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Panel: Metas ─────────────────────────────────────────────────────────────

function MetasPanel({ month, year }: { month: number; year: number }) {
  const [grupos, setGrupos]         = useState<MetaGrupo[]>([]);
  const [loading, setLoading]       = useState(false);
  const [modal, setModal]           = useState<MetaGrupo | null>(null);
  const [saving, setSaving]         = useState(false);
  const [search, setSearch]         = useState('');
  const [inputs, setInputs]         = useState<Record<string, string>>({});
  const [metaAroma, setMetaAroma]   = useState(0);
  const [aromaInput, setAromaInput] = useState('');
  const [rol, setRol]                 = useState<'directora' | 'iniciadora' | 'diq'>('directora');
  const [todoAnio, setTodoAnio]        = useState(false);
  const [savingAroma, setSavingAroma] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.get<MetasResponse>('/superadmin/metas', { params: { month, year, rol } });
      setGrupos(r.data.grupos);
      setMetaAroma(r.data.metaAroma ?? 0);
      setAromaInput(r.data.metaAroma ? String(r.data.metaAroma) : '');
    } finally { setLoading(false); }
  }, [month, year, rol]);

  useEffect(() => { load(); }, [load]);

  const guardarAroma = async () => {
    setSavingAroma(true);
    try {
      await api.put('/superadmin/metas/aroma', { month, year, amount: parseFloat(aromaInput) || 0 });
      await load();
    } catch { alert('Error guardando la meta de Aroma'); } finally { setSavingAroma(false); }
  };

  const openModal = (g: MetaGrupo) => {
    const map: Record<string, string> = {};
    map[g.directoraSapId] = g.directoraMeta > 0 ? String(g.directoraMeta) : '';
    g.miembros.forEach(m => { map[m.sapUserId] = m.meta > 0 ? String(m.meta) : ''; });
    setInputs(map); setTodoAnio(false); setModal(g);
  };

  const distribuirEquitativo = () => {
    if (!modal) return;
    const total = parseFloat(inputs[modal.directoraSapId] || '0');
    if (!total || modal.miembros.length === 0) return;
    const perMember = Math.round(total / modal.miembros.length);
    const newInputs = { ...inputs };
    modal.miembros.forEach(m => { newInputs[m.sapUserId] = String(perMember); });
    setInputs(newInputs);
  };

  const save = async () => {
    if (!modal) return;
    setSaving(true);
    try {
      const targets = Object.entries(inputs).map(([sapUserId, val]) => ({
        sapUserId, amount: parseFloat(val) || 0,
        tipo: sapUserId === modal.directoraSapId ? 'unidad' as const : 'individual' as const,
      })).filter(t => t.amount >= 0);
      await api.put('/superadmin/metas', { month, year, targets, todoElAnio: todoAnio });
      await load();
      setModal(null);
    } catch { alert('Error guardando metas'); } finally { setSaving(false); }
  };

  const totalMetas = grupos.reduce((s, g) => s + g.directoraMeta, 0);
  const gruposConMeta = grupos.filter(g => g.directoraMeta > 0).length;
  const filtered = grupos.filter(g => g.directoraNombre.toLowerCase().includes(search.toLowerCase()) || g.unidad.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-gray-200 p-4"><p className="text-xs text-gray-500 uppercase font-semibold">Total Metas</p><p className="text-2xl font-bold text-gray-900 mt-1">{fmt(totalMetas)}</p></div>
        <div className="bg-white rounded-xl border border-gray-200 p-4"><p className="text-xs text-gray-500 uppercase font-semibold">Grupos con Meta</p><p className="text-2xl font-bold text-gray-900 mt-1">{gruposConMeta} <span className="text-sm font-normal text-gray-400">/ {grupos.length}</span></p></div>
        <div className="bg-white rounded-xl border border-gray-200 p-4"><p className="text-xs text-gray-500 uppercase font-semibold">Periodo</p><p className="text-2xl font-bold text-gray-900 mt-1">{MONTHS[month - 1]} {year}</p></div>
      </div>
      <div className="bg-white rounded-xl border border-amber-200 p-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex-1 min-w-[220px]">
            <p className="text-xs text-amber-700 uppercase font-semibold">Meta de Aroma (interna · {MONTHS[month - 1]} {year})</p>
            <p className="text-xs text-gray-400 mt-0.5">Meta propia de la distribuidora. Independiente de la suma de metas de las directoras; no la ven las directoras.</p>
            <div className="flex items-center gap-2 mt-2">
              <input type="number" min="0" placeholder="0" value={aromaInput} onChange={e => setAromaInput(e.target.value)}
                className="w-48 border border-gray-300 rounded-lg px-3 py-2 text-sm text-right focus:outline-none focus:ring-2 focus:ring-amber-300" />
              <button onClick={guardarAroma} disabled={savingAroma || (parseFloat(aromaInput) || 0) === metaAroma}
                className="bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium px-4 py-2 rounded-lg disabled:opacity-50">
                {savingAroma ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </div>
          <div className="text-sm text-gray-600 space-y-1 text-right">
            <p>Suma metas directoras: <span className="font-semibold text-gray-900">{fmt(totalMetas)}</span></p>
            <p>Diferencia (Aroma − directoras): <span className={`font-semibold ${metaAroma - totalMetas < 0 ? 'text-red-600' : 'text-gray-900'}`}>{fmt(metaAroma - totalMetas)}</span></p>
          </div>
        </div>
      </div>
      <div className="flex gap-1 bg-gray-100 p-1 rounded-xl w-fit">
        {([['directora', 'Directoras'], ['iniciadora', 'Iniciadoras'], ['diq', 'DEC']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setRol(k)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${rol === k ? 'bg-white shadow text-pink-700' : 'text-gray-500 hover:text-gray-700'}`}>{l}</button>
        ))}
      </div>
      <div className="relative">
        <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por nombre o unidad..."
          className="w-full border border-gray-300 rounded-xl px-4 py-3 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300" />
        <I icon="fa-solid fa-magnifying-glass" className="absolute right-3 top-3.5 text-gray-400 text-sm" />
      </div>
      {loading ? <div className="text-center py-12 text-gray-400">Cargando metas...</div> : (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs uppercase border-b border-gray-100">
              <tr>
                <th className="px-4 py-3 text-left">Directora / Unidad</th>
                <th className="px-4 py-3 text-right">Miembros</th>
                <th className="px-4 py-3 text-right">Meta de unidad (grupo)</th>
                <th className="px-4 py-3 text-right">Producción del grupo</th>
                <th className="px-4 py-3 text-right">Avance</th>
                <th className="px-4 py-3 text-right">Meta Consultoras</th>
                <th className="px-4 py-3 text-center">Accion</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.map(g => {
                const totalConsultoras = g.miembros.reduce((s, m) => s + m.meta, 0);
                return (
                  <tr key={g.directoraId} className="hover:bg-gray-50 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 bg-pink-100 rounded-full flex items-center justify-center flex-shrink-0"><span className="text-pink-600 text-xs font-bold">{g.directoraNombre.charAt(0)}</span></div>
                        <div><p className="font-medium text-gray-900">{g.directoraNombre}</p><p className="text-xs text-gray-400">{g.unidad}</p></div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right text-gray-600">{g.miembros.length}</td>
                    <td className="px-4 py-3 text-right font-medium">{g.directoraMeta > 0 ? <span className="text-gray-900">{fmt(g.directoraMeta)}</span> : <span className="text-gray-300 italic text-xs">Sin meta</span>}</td>
                    <td className="px-4 py-3 text-right text-gray-700">{fmt(g.produccionGrupo ?? 0)}</td>
                    <td className="px-4 py-3 text-right">
                      {g.directoraMeta > 0 ? (() => {
                        const p = ((g.produccionGrupo ?? 0) / g.directoraMeta) * 100;
                        return <span className={`font-semibold ${p >= 100 ? 'text-green-600' : p >= 70 ? 'text-pink-600' : 'text-amber-600'}`}>{p.toFixed(1)}%</span>;
                      })() : <span className="text-gray-300 text-xs">—</span>}
                    </td>
                    <td className="px-4 py-3 text-right text-gray-500">{totalConsultoras > 0 ? fmt(totalConsultoras) : <span className="text-gray-300 text-xs italic">Sin asignar</span>}</td>
                    <td className="px-4 py-3 text-center">
                      <button onClick={() => openModal(g)} className="inline-flex items-center gap-1.5 text-xs font-medium bg-pink-50 text-pink-700 hover:bg-pink-100 px-3 py-1.5 rounded-lg transition-colors">
                        <I icon="fa-solid fa-pen-to-square" className="text-xs" />Editar
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {modal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => !saving && setModal(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
              <div><p className="font-bold text-gray-900">{modal.unidad}</p><p className="text-xs text-gray-400">{modal.directoraNombre} - {MONTHS[month - 1]} {year}</p></div>
              <button onClick={() => !saving && setModal(null)} className="text-gray-400 hover:text-gray-600"><I icon="fa-solid fa-xmark" className="text-xl" /></button>
            </div>
            <div className="overflow-y-auto flex-1 px-6 py-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">{rol === 'directora' ? 'Meta de la unidad (directora)' : 'Meta de su célula'}</label>
                <input type="number" min="0" placeholder="0" value={inputs[modal.directoraSapId] ?? ''}
                  onChange={e => setInputs({ ...inputs, [modal.directoraSapId]: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300" />
              </div>
              {modal.miembros.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-xs font-semibold text-gray-500 uppercase">Metas por Consultora ({modal.miembros.length})</label>
                    <button onClick={distribuirEquitativo} className="text-xs text-blue-600 hover:text-blue-800 font-medium flex items-center gap-1">
                      <I icon="fa-solid fa-calculator" className="text-xs" />Distribuir equitativamente
                    </button>
                  </div>
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {modal.miembros.map(m => (
                      <div key={m.sapUserId} className="flex items-center gap-3">
                        <div className="w-6 h-6 bg-pink-100 rounded-full flex items-center justify-center flex-shrink-0"><span className="text-pink-600 text-xs font-bold">{m.name.charAt(0)}</span></div>
                        <span className="flex-1 text-sm text-gray-700 truncate">{m.name}</span>
                        <input type="number" min="0" placeholder="0" value={inputs[m.sapUserId] ?? ''}
                          onChange={e => setInputs({ ...inputs, [m.sapUserId]: e.target.value })}
                          className="w-32 border border-gray-200 rounded-lg px-2 py-1.5 text-sm text-right focus:outline-none focus:ring-1 focus:ring-pink-300" />
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 pt-3 border-t border-gray-100 flex justify-between text-sm">
                    <span className="text-gray-500">Total consultoras:</span>
                    <span className="font-semibold text-gray-800">{fmt(modal.miembros.reduce((s, m) => s + (parseFloat(inputs[m.sapUserId] || '0') || 0), 0))}</span>
                  </div>
                </div>
              )}
            </div>
            <div className="px-6 pt-3">
              <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={todoAnio} onChange={e => setTodoAnio(e.target.checked)} />
                <span>Repetir estos montos en los 12 meses de {year}
                  <span className="block text-[11px] text-gray-400">Reemplaza lo que ya haya en cada mes de ese año. Si no la marcas, solo se guarda {MONTHS[month - 1]}.</span>
                </span>
              </label>
            </div>
            <div className="px-6 py-4 border-t border-gray-100 flex items-center justify-end gap-3">
              <button onClick={() => setModal(null)} disabled={saving} className="text-sm text-gray-500 hover:text-gray-700 px-4 py-2">Cancelar</button>
              <button onClick={save} disabled={saving} className="flex items-center gap-2 bg-pink-600 hover:bg-pink-700 text-white text-sm font-medium px-5 py-2 rounded-lg transition-colors disabled:opacity-60">
                {saving ? <I icon="fa-solid fa-spinner fa-spin" className="text-xs" /> : <I icon="fa-solid fa-floppy-disk" className="text-xs" />}
                {saving ? 'Guardando...' : 'Guardar Metas'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── IniciadorasPanel ─────────────────────────────────────────────────────────

function IniciadorasPanel({ month, year }: { month: number; year: number }) {
  const [data, setData]       = useState<IniciadorasResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // Tabla tipo DataTable (22-oct-2026): buscador, filtros, orden por columna y paginacion
  type IniSort = 'name' | 'role' | 'status' | 'unidad' | 'totalReclutas' | 'reclutasActivas' | 'produccionBruta';
  const [q, setQ]                 = useState('');
  const [fRol, setFRol]           = useState('todos');
  const [fStatus, setFStatus]     = useState('todos');
  const [soloConAsoc, setSoloConAsoc] = useState(false);
  const [sortKey, setSortKey]     = useState<IniSort>('name');
  const [sortAsc, setSortAsc]     = useState(true);
  const [pageSize, setPageSize]   = useState(25);
  const [page, setPage]           = useState(1);
  useEffect(() => { setPage(1); }, [q, fRol, fStatus, soloConAsoc, sortKey, sortAsc, pageSize]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.get<IniciadorasResponse>('/superadmin/iniciadoras', { params: { month, year } });
      setData(r.data);
    } finally { setLoading(false); }
  }, [month, year]);

  useEffect(() => { load(); }, [load]);

  const toggle = (id: string) => {
    setExpanded(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  if (loading) return <div className="py-16 text-center text-gray-400"><I icon="fa-solid fa-spinner fa-spin" className="text-3xl" /></div>;
  if (!data) return null;

  const { iniciadoras } = data;

  const statusesPresentes = Array.from(new Set(iniciadoras.map(i => i.status).filter((x): x is string => !!x))).sort();
  const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const term = norm(q.trim());
  const filtradas = iniciadoras.filter(i => {
    if (term && !norm(`${i.name} ${i.sapUserId} ${i.unidad}`).includes(term)) return false;
    if (fRol !== 'todos' && i.role !== fRol) return false;
    if (fStatus === 'sin') { if (i.status) return false; }
    else if (fStatus.startsWith('grp:')) { if (!i.status || i.status.charAt(0).toUpperCase() !== fStatus.slice(4)) return false; }
    else if (fStatus !== 'todos' && i.status !== fStatus) return false;
    if (soloConAsoc && i.totalReclutas === 0) return false;
    return true;
  });
  const ordenadas = [...filtradas].sort((a, b) => {
    const va = a[sortKey] ?? '', vb = b[sortKey] ?? '';
    const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'es', { sensitivity: 'base' });
    return sortAsc ? c : -c;
  });
  const totalPaginas = Math.max(1, Math.ceil(ordenadas.length / pageSize));
  const pagina = Math.min(page, totalPaginas);
  const visibles = ordenadas.slice((pagina - 1) * pageSize, pagina * pageSize);
  const ordenar = (k: IniSort) => { if (sortKey === k) setSortAsc(!sortAsc); else { setSortKey(k); setSortAsc(k === 'name' || k === 'role' || k === 'status' || k === 'unidad'); } };
  const Th = ({ k, label, right }: { k: IniSort; label: string; right?: boolean }) => (
    <th className={`px-4 py-3 ${right ? 'text-right' : 'text-left'} cursor-pointer select-none hover:text-gray-800`} onClick={() => ordenar(k)}>
      {label}{sortKey === k ? <I icon={sortAsc ? 'fa-solid fa-arrow-up' : 'fa-solid fa-arrow-down'} className="ml-1 text-[10px]" /> : <I icon="fa-solid fa-sort" className="ml-1 text-[10px] text-gray-300" />}
    </th>
  );

  // Totales
  const totalIniciadoras  = iniciadoras.length;
  const totalConReclutas  = iniciadoras.filter(i => i.totalReclutas > 0).length;
  const totalReclutas     = iniciadoras.reduce((s, i) => s + i.totalReclutas, 0);
  const totalActivas      = iniciadoras.reduce((s, i) => s + i.reclutasActivas, 0);
  const totalProduccion   = iniciadoras.reduce((s, i) => s + i.produccionBruta, 0);

  const roleBadge = (role: string) => {
    if (role === 'diq')       return <span className="inline-block px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-700">DEC</span>;
    if (role === 'directora') return <span className="inline-block px-2 py-0.5 rounded-full text-xs font-semibold bg-sky-100 text-sky-700">Directora</span>;
    return <span className="inline-block px-2 py-0.5 rounded-full text-xs font-semibold bg-purple-100 text-purple-700">Iniciadora</span>;
  };

  return (
    <div className="space-y-4">
      {/* KPI resumen */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Iniciadoras',         value: totalIniciadoras.toString(),   icon: 'fa-solid fa-star',           bg: 'bg-purple-50',  color: 'text-purple-600' },
          { label: 'Con asociadas',         value: totalConReclutas.toString(),   icon: 'fa-solid fa-users',          bg: 'bg-pink-50',    color: 'text-pink-600'   },
          { label: 'Total asociadas',       value: totalReclutas.toString(),       icon: 'fa-solid fa-user-plus',     bg: 'bg-blue-50',    color: 'text-blue-600'   },
          { label: 'Asociadas activas',     value: `${totalActivas} / ${totalReclutas}`, icon: 'fa-solid fa-circle-check', bg: 'bg-green-50', color: 'text-green-600' },
        ].map(c => (
          <div key={c.label} className={`${c.bg} rounded-xl p-4`}>
            <div className="flex items-center gap-2 mb-1">
              <I icon={c.icon} className={`${c.color} text-sm`} />
              <span className="text-xs text-gray-500 font-medium">{c.label}</span>
            </div>
            <p className={`text-2xl font-bold ${c.color}`}>{c.value}</p>
          </div>
        ))}
      </div>

      <div className="bg-purple-50 rounded-xl p-4 flex items-center justify-between">
        <span className="text-sm text-purple-700 font-medium">Producción total de asociadas — {MONTHS[month - 1]} {year}</span>
        <span className="text-xl font-bold text-purple-900">{fmt(totalProduccion)}</span>
      </div>

      {/* Buscador y filtros */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por nombre, código o unidad…"
            className="w-full border border-gray-300 rounded-lg pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300" />
          <I icon="fa-solid fa-magnifying-glass" className="absolute left-3 top-3 text-gray-400 text-sm" />
        </div>
        <select value={fRol} onChange={e => setFRol(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2 text-sm">
          <option value="todos">Todos los roles</option>
          <option value="iniciadora">Iniciadora</option>
          <option value="diq">DEC</option>
        </select>
        <select value={fStatus} onChange={e => setFStatus(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2 text-sm">
          <option value="todos">Todos los estatus</option>
          <option value="grp:A">Activas (A1-A3)</option>
          <option value="grp:I">Inactivas (I1-I3)</option>
          <option value="grp:T">Nuevas / terminadas (T)</option>
          {statusesPresentes.map(st => <option key={st} value={st}>Solo {st}</option>)}
          <option value="sin">Sin estatus</option>
        </select>
        <label className="flex items-center gap-2 text-sm text-gray-600">
          <input type="checkbox" checked={soloConAsoc} onChange={e => setSoloConAsoc(e.target.checked)} />Solo con asociadas
        </label>
        {(q || fRol !== 'todos' || fStatus !== 'todos' || soloConAsoc) && (
          <button type="button" onClick={() => { setQ(''); setFRol('todos'); setFStatus('todos'); setSoloConAsoc(false); }} className="text-xs text-pink-600 font-semibold">Limpiar filtros</button>
        )}
      </div>

      {/* Tabla */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
              <tr>
                <th className="px-4 py-3 w-8" />
                <Th k="name" label="Iniciadora" />
                <Th k="role" label="Rol" />
                <Th k="status" label="Estatus" />
                <Th k="unidad" label="Unidad" />
                <Th k="totalReclutas" label="Asociadas" right />
                <Th k="reclutasActivas" label="Activas" right />
                <Th k="produccionBruta" label="Producción asociadas" right />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {visibles.length === 0 && <tr><td colSpan={8} className="text-center text-gray-400 py-8">Sin resultados con esos filtros.</td></tr>}
              {visibles.map(ini => (
                <>
                  <tr
                    key={ini.id}
                    className={`hover:bg-gray-50 cursor-pointer ${ini.totalReclutas === 0 ? 'opacity-50' : ''}`}
                    onClick={() => ini.totalReclutas > 0 && toggle(ini.id)}
                  >
                    <td className="px-4 py-3 text-gray-400 text-xs">
                      {ini.totalReclutas > 0 && (
                        <I icon={expanded.has(ini.id) ? 'fa-solid fa-chevron-down' : 'fa-solid fa-chevron-right'} />
                      )}
                    </td>
                    <td className="px-4 py-3 font-medium text-gray-900"><PersonaLink sapUserId={ini.sapUserId} name={ini.name} /></td>
                    <td className="px-4 py-3">{roleBadge(ini.role)}</td>
                    <td className="px-4 py-3">{ini.status ? <StatusBadge status={ini.status} /> : <span className="text-gray-300">—</span>}</td>
                    <td className="px-4 py-3 text-gray-500 text-xs">{ini.unidad}</td>
                    <td className="px-4 py-3 text-right text-gray-700">{ini.totalReclutas}</td>
                    <td className="px-4 py-3 text-right">
                      <span className={ini.reclutasActivas > 0 ? 'text-green-700 font-semibold' : 'text-gray-400'}>
                        {ini.reclutasActivas}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-800">
                      {ini.produccionBruta > 0 ? fmt(ini.produccionBruta) : <span className="text-gray-300">—</span>}
                    </td>
                  </tr>

                  {expanded.has(ini.id) && (
                    <tr key={`${ini.id}-detail`}>
                      <td colSpan={8} className="p-0">
                        <div className="bg-purple-50 border-t border-b border-purple-100 px-6 py-3">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="text-gray-500 uppercase">
                                <th className="py-1 text-left pr-4">Asociada</th>
                                <th className="py-1 text-left pr-4">Rol</th>
                                <th className="py-1 text-right pr-4">Pedidos</th>
                                <th className="py-1 text-right">Producción</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-purple-100">
                              {ini.reclutas.map(r => (
                                <tr key={r.sapUserId} className={r.activa ? '' : 'opacity-50'}>
                                  <td className="py-1.5 pr-4 font-medium text-gray-800 flex items-center gap-1.5">
                                    {r.activa
                                      ? <I icon="fa-solid fa-circle-check" className="text-green-500 text-[10px]" />
                                      : <I icon="fa-regular fa-circle" className="text-gray-300 text-[10px]" />}
                                    <PersonaLink sapUserId={r.sapUserId} name={r.name} />
                                  </td>
                                  <td className="py-1.5 pr-4 text-gray-500">{r.role}</td>
                                  <td className="py-1.5 pr-4 text-right text-gray-600">{r.pedidos > 0 ? r.pedidos : '—'}</td>
                                  <td className="py-1.5 text-right font-semibold text-gray-800">
                                    {r.ventas > 0 ? fmt(r.ventas) : <span className="text-gray-300">—</span>}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </td>
                    </tr>
                  )}
                </>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-gray-100 text-xs text-gray-500">
          <span>Mostrando {ordenadas.length === 0 ? 0 : (pagina - 1) * pageSize + 1}–{Math.min(pagina * pageSize, ordenadas.length)} de {ordenadas.length}{ordenadas.length !== iniciadoras.length ? ` (filtradas de ${iniciadoras.length})` : ''}</span>
          <div className="flex items-center gap-2">
            <select value={pageSize} onChange={e => setPageSize(Number(e.target.value))} className="border border-gray-300 rounded px-2 py-1">
              {[25, 50, 100].map(n => <option key={n} value={n}>{n} por página</option>)}
            </select>
            <button type="button" disabled={pagina <= 1} onClick={() => setPage(pagina - 1)} className="px-2 py-1 border border-gray-300 rounded disabled:opacity-40">Anterior</button>
            <span>{pagina} / {totalPaginas}</span>
            <button type="button" disabled={pagina >= totalPaginas} onClick={() => setPage(pagina + 1)} className="px-2 py-1 border border-gray-300 rounded disabled:opacity-40">Siguiente</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Panel: Consultoras ───────────────────────────────────────────────────────

function ConsultorasPanel({ month, year }: { month: number; year: number }) {
  const navigate = useNavigate();
  const [data, setData]       = useState<ConsultorasResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch]   = useState('');
  const [roleFilter, setRoleFilter] = useState<'todas' | 'consultora' | 'iniciadora' | 'diq'>('todas');
  const [unidadF, setUnidadF] = useState('');
  const [iniF, setIniF] = useState('');
  const [statusF, setStatusF] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.get<ConsultorasResponse>('/superadmin/consultoras', { params: { month, year } });
      setData(r.data);
    } finally { setLoading(false); }
  }, [month, year]);

  useEffect(() => { load(); }, [load]);

  if (loading) return <div className="py-16 text-center text-gray-400"><I icon="fa-solid fa-spinner fa-spin" className="text-3xl" /></div>;
  if (!data) return null;

  const roleBadge = (role: string) => {
    if (role === 'diq')        return <span className="inline-block px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-700">DEC</span>;
    if (role === 'iniciadora') return <span className="inline-block px-2 py-0.5 rounded-full text-xs font-semibold bg-purple-100 text-purple-700">Iniciadora</span>;
    return <span className="inline-block px-2 py-0.5 rounded-full text-xs font-semibold bg-gray-100 text-gray-500">Consultora</span>;
  };

  // Opciones de filtro por id estable (unidad = directora, iniciadora), no por nombre
  const unidadOpts = [...new Map(data.consultoras.filter(c => c.directoraId).map(c => [c.directoraId as string, c.unidad])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]));
  const iniOpts = [...new Map(data.consultoras.filter(c => c.iniciadoraId).map(c => [c.iniciadoraId as string, c.iniciadoraName ?? ''])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]));
  const statusOpts = [...new Set(data.consultoras.map(c => c.status).filter((x): x is string => !!x))].sort();
  const hayFiltrosC = !!(search || unidadF || iniF || statusF || roleFilter !== 'todas');

  const filtered = data.consultoras.filter(c =>
    (roleFilter === 'todas' || c.role === roleFilter) &&
    (!unidadF || c.directoraId === unidadF) &&
    (!iniF || c.iniciadoraId === iniF) &&
    (!statusF || (statusF === '__sin__' ? !c.status : c.status === statusF)) &&
    (c.name.toLowerCase().includes(search.toLowerCase()) || c.sapUserId.toLowerCase().includes(search.toLowerCase()))
  );

  const ROLE_TABS: { key: typeof roleFilter; label: string }[] = [
    { key: 'todas',      label: 'Todas'       },
    { key: 'consultora', label: 'Consultoras' },
    { key: 'iniciadora', label: 'Iniciadoras' },
    { key: 'diq',        label: 'DEC'         },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <input type="text" value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Buscar por nombre o codigo SAP..."
            className="w-full border border-gray-300 rounded-xl px-4 py-3 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300" />
          <I icon="fa-solid fa-magnifying-glass" className="absolute right-3 top-3.5 text-gray-400 text-sm" />
        </div>
        <div className="flex gap-1 bg-gray-100 p-1 rounded-xl">
          {ROLE_TABS.map(t => (
            <button key={t.key} onClick={() => setRoleFilter(t.key)}
              className={`px-3 py-2 rounded-lg text-xs font-medium transition-colors ${roleFilter === t.key ? 'bg-white shadow text-pink-700' : 'text-gray-500 hover:text-gray-700'}`}>
              {t.label}
            </button>
          ))}
        </div>
        <select value={unidadF} onChange={e => setUnidadF(e.target.value)} className="border border-gray-300 rounded-xl px-3 py-3 text-sm max-w-[220px]" aria-label="Unidad">
          <option value="">Unidad: todas</option>
          {unidadOpts.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
        </select>
        <select value={iniF} onChange={e => setIniF(e.target.value)} className="border border-gray-300 rounded-xl px-3 py-3 text-sm max-w-[220px]" aria-label="Iniciadora">
          <option value="">Iniciadora: todas</option>
          {iniOpts.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
        </select>
        {STATUS_BADGE_ENABLED && (
          <select value={statusF} onChange={e => setStatusF(e.target.value)} className="border border-gray-300 rounded-xl px-3 py-3 text-sm" aria-label="Estatus SAP">
            <option value="">Estatus SAP: todos</option>
            {statusOpts.map(st => <option key={st} value={st}>{st}</option>)}
            <option value="__sin__">Sin estatus</option>
          </select>
        )}
        {hayFiltrosC && (
          <button type="button" onClick={() => { setSearch(''); setRoleFilter('todas'); setUnidadF(''); setIniF(''); setStatusF(''); }}
            className="text-sm text-gray-500 hover:text-gray-700 underline">Borrar filtros</button>
        )}
      </div>

      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between">
          <p className="font-semibold text-gray-800 text-sm"><I icon="fa-solid fa-users" className="mr-2 text-pink-500" />Consultoras</p>
          <span className="text-xs text-gray-400">{filtered.length} de {data.consultoras.length}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
              <tr>
                <th className="px-4 py-3 text-center w-8">#</th>
                <th className="px-4 py-3 text-left">Nombre</th>
                <th className="px-4 py-3 text-left">Rol</th>
                <th className="px-4 py-3 text-left">Unidad</th>
                {STATUS_BADGE_ENABLED && <th className="px-4 py-3 text-center">Estatus</th>}
                <th className="px-4 py-3 text-right">Compras del mes</th>
                <th className="px-4 py-3 text-center">Perfil</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.map((c, i) => (
                <tr key={c.id} className={`hover:bg-gray-50 transition-colors ${c.ventas === 0 ? 'opacity-50' : ''}`}>
                  <td className="px-4 py-3 text-center text-xs text-gray-400">{i + 1}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 bg-pink-100 rounded-full flex items-center justify-center flex-shrink-0">
                        <span className="text-pink-600 text-xs font-bold">{c.name.charAt(0)}</span>
                      </div>
                      <div>
                        <PersonaLink sapUserId={c.sapUserId} name={c.name} className="font-medium text-gray-900" />
                        <p className="text-xs text-gray-400">{c.sapUserId}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">{roleBadge(c.role)}</td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{c.unidad}</td>
                  {STATUS_BADGE_ENABLED && (
                    <td className="px-4 py-3 text-center">
                      <StatusBadge status={c.status} />
                    </td>
                  )}
                  <td className="px-4 py-3 text-right font-medium text-gray-700">{c.ventas > 0 ? fmt(c.ventas) : '-'}</td>
                  <td className="px-4 py-3 text-center">
                    <button onClick={() => navigate(`/perfil/${c.id}`)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium bg-pink-50 text-pink-700 hover:bg-pink-100 px-3 py-1.5 rounded-lg transition-colors">
                      <I icon="fa-solid fa-id-badge" className="text-xs" />Ver perfil
                    </button>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={STATUS_BADGE_ENABLED ? 7 : 6} className="px-4 py-12 text-center text-gray-400">Sin resultados</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ─── Arbol manual de directoras ───────────────────────────────────────────────
// SAP no tiene bien la relacion directora madre -> hija y TI no puede
// corregirla, asi que se arma a mano aqui (cambia ~1 vez al mes). Solo afecta
// la tarjeta informativa "Produccion de directoras / grupos"; NO las comisiones.

interface DirArbolRow {
  id: string; sapUserId: string; name: string; unitName: string | null;
  madreManualId: string | null; sapMadreIds: string[];
}

const normTxt = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function DirectoraPicker({ options, onPick, placeholder, autoFocus = false }: {
  options: { id: string; label: string; hint?: string }[];
  onPick: (id: string) => void;
  placeholder: string;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const term = normTxt(q.trim());
  const found = term.length === 0 ? [] : options.filter(o => normTxt(o.label).includes(term)).slice(0, 8);

  return (
    <div className="relative">
      <input
        value={q} autoFocus={autoFocus}
        onChange={e => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        placeholder={placeholder}
        className="w-full border border-gray-300 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-pink-300"
      />
      {open && term.length > 0 && (
        <div className="absolute z-20 mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg max-h-56 overflow-auto">
          {found.length === 0 ? (
            <p className="px-3 py-2 text-xs text-gray-400">Sin resultados</p>
          ) : found.map(o => (
            <button key={o.id} type="button"
              onClick={() => { onPick(o.id); setQ(''); setOpen(false); }}
              className="w-full text-left px-3 py-2 text-xs hover:bg-pink-50 border-b border-gray-50 last:border-0">
              <span className="font-medium text-gray-800">{o.label}</span>
              {o.hint && <span className="block text-[10px] text-gray-400">{o.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ArbolDirectorasPanel() {
  const [rows, setRows] = useState<DirArbolRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [extraCols, setExtraCols] = useState<string[]>([]);   // madres agregadas por buscador (aun sin hijas)
  const [addingTo, setAddingTo] = useState<string | null>(null); // nodo con el buscador de hija abierto

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const r = await api.get<{ directoras: DirArbolRow[] }>('/superadmin/directoras-arbol');
      setRows(r.data.directoras);
    } catch (e: any) {
      setError(e?.response?.data?.error ?? 'No se pudo cargar el arbol de directoras');
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const byId = new Map(rows.map(r => [r.id, r]));
  const children = new Map<string, DirArbolRow[]>();
  for (const r of rows) {
    if (!r.madreManualId) continue;
    const arr = children.get(r.madreManualId) ?? [];
    arr.push(r); children.set(r.madreManualId, arr);
  }

  // Columnas = directoras SIN madre manual que tienen hijas manuales, + las agregadas por buscador
  const colIds = [...new Set([
    ...rows.filter(r => !r.madreManualId && (children.get(r.id)?.length ?? 0) > 0).map(r => r.id),
    ...extraCols.filter(id => byId.has(id) && !byId.get(id)!.madreManualId),
  ])];
  const cols = colIds.map(id => byId.get(id)!).sort((a, b) => a.name.localeCompare(b.name));

  const ancestorsOf = (id: string) => {
    const out = new Set<string>(); let cur = byId.get(id)?.madreManualId ?? null;
    while (cur && !out.has(cur)) { out.add(cur); cur = byId.get(cur)?.madreManualId ?? null; }
    return out;
  };

  const setMadre = async (hijaId: string, madreId: string | null) => {
    setSaving(true); setError(null);
    try {
      await api.put(`/superadmin/directoras-arbol/${hijaId}`, { madreId });
      setRows(prev => prev.map(r => r.id === hijaId ? { ...r, madreManualId: madreId } : r));
      // Si la hija era una columna agregada, deja de serlo (ya cuelga de una madre)
      if (madreId) setExtraCols(prev => prev.filter(id => id !== hijaId));
    } catch (e: any) {
      setError(e?.response?.data?.error ?? 'No se pudo guardar el cambio');
    } finally { setSaving(false); setAddingTo(null); }
  };

  const quitarColumna = async (colId: string) => {
    // Quitar la columna = quitar a todas sus hijas directas de esa madre
    const hijas = children.get(colId) ?? [];
    if (hijas.length > 0 && !window.confirm(`Esto quita a ${hijas.length} hija(s) de esta directora. ¿Continuar?`)) return;
    for (const h of hijas) await setMadre(h.id, null);
    setExtraCols(prev => prev.filter(id => id !== colId));
  };

  const hintDe = (r: DirArbolRow) => {
    if (r.madreManualId) return `Hoy bajo: ${byId.get(r.madreManualId)?.name ?? '—'} (se movera)`;
    const sap = r.sapMadreIds.map(id => byId.get(id)?.name).filter(Boolean);
    return sap.length ? `SAP sugiere: ${sap.join(', ')}` : (r.unitName ?? undefined);
  };

  const Nodo = ({ d, depth }: { d: DirArbolRow; depth: number }) => {
    const hijas = (children.get(d.id) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
    const bloqueadas = new Set<string>([d.id, ...ancestorsOf(d.id), ...hijas.map(h => h.id)]);
    const opciones = rows.filter(r => !bloqueadas.has(r.id)).map(r => ({ id: r.id, label: r.name, hint: hintDe(r) }));
    return (
      <div className={depth > 0 ? 'ml-3 pl-3 border-l-2 border-pink-100' : ''}>
        {depth > 0 && (
          <div className="flex items-center justify-between gap-2 py-1.5 group">
            <div className="min-w-0">
              <p className="text-sm font-medium text-gray-800 truncate">{d.name}</p>
              {d.unitName && <p className="text-[10px] text-gray-400 truncate">{d.unitName}</p>}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button type="button" title="Agregar hija a esta directora" disabled={saving}
                onClick={() => setAddingTo(addingTo === d.id ? null : d.id)}
                className="text-[11px] text-pink-600 hover:bg-pink-50 rounded px-1.5 py-0.5">
                <I icon="fa-solid fa-plus" />
              </button>
              <button type="button" title="Quitar de esta directora" disabled={saving}
                onClick={() => setMadre(d.id, null)}
                className="text-[11px] text-gray-400 hover:text-red-500 hover:bg-red-50 rounded px-1.5 py-0.5">
                <I icon="fa-solid fa-xmark" />
              </button>
            </div>
          </div>
        )}
        {addingTo === d.id && (
          <div className="mb-2">
            <DirectoraPicker autoFocus options={opciones} placeholder="Buscar directora hija…"
              onPick={id => setMadre(id, d.id)} />
          </div>
        )}
        {hijas.map(h => <Nodo key={h.id} d={h} depth={depth + 1} />)}
      </div>
    );
  };

  const opcionesMadre = rows.filter(r => !r.madreManualId && !colIds.includes(r.id))
    .map(r => ({ id: r.id, label: r.name, hint: r.unitName ?? undefined }));

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
        <div>
          <p className="text-sm font-semibold text-gray-800 flex items-center gap-2">
            <I icon="fa-solid fa-sitemap" className="text-pink-500" />Arbol de directoras
          </p>
        </div>
        <div className="max-w-sm">
          <DirectoraPicker options={opcionesMadre} placeholder="Agregar directora madre (buscar por nombre)…"
            onPick={id => setExtraCols(prev => [...prev, id])} />
        </div>
        {error && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
      </div>

      {loading ? (
        <div className="text-center py-10 text-gray-400"><I icon="fa-solid fa-spinner fa-spin" className="text-2xl" /></div>
      ) : cols.length === 0 ? (
        <div className="bg-white rounded-xl border border-dashed border-gray-300 p-10 text-center text-sm text-gray-400">
          Aun no hay columnas. Busca arriba una directora madre para empezar.
        </div>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-3 items-start">
          {cols.map(c => {
            const total = (function contar(id: string): number {
              return (children.get(id) ?? []).reduce((s, h) => s + 1 + contar(h.id), 0);
            })(c.id);
            return (
              <div key={c.id} className="bg-white rounded-xl border border-gray-200 shadow-sm w-72 shrink-0">
                <div className="px-4 py-3 bg-gradient-to-r from-pink-50 to-purple-50 border-b border-gray-100 rounded-t-xl flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-gray-900 truncate">{c.name}</p>
                    <p className="text-[11px] text-gray-500 truncate">{c.unitName ?? c.sapUserId}</p>
                    <p className="text-[10px] text-pink-700 font-semibold mt-0.5">{total} descendiente{total === 1 ? '' : 's'}</p>
                  </div>
                  <button type="button" title="Quitar columna" disabled={saving} onClick={() => quitarColumna(c.id)}
                    className="text-xs text-gray-400 hover:text-red-500 shrink-0 px-1">
                    <I icon="fa-solid fa-xmark" />
                  </button>
                </div>
                <div className="p-3 space-y-2">
                  <DirectoraPicker
                    options={rows.filter(r => r.id !== c.id && !ancestorsOf(c.id).has(r.id) && r.madreManualId !== c.id)
                      .map(r => ({ id: r.id, label: r.name, hint: hintDe(r) }))}
                    placeholder="+ Agregar hija…"
                    onPick={id => setMadre(id, c.id)} />
                  <Nodo d={c} depth={0} />
                  {(children.get(c.id) ?? []).length === 0 && (
                    <p className="text-[11px] text-gray-400 text-center py-2">Sin hijas todavia</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Alertas: automaticas + avisos manuales ───────────────────────────────────
// Sistema de alertas (12-oct-2026). Backend: /api/notificaciones/admin/*.

interface AlertaTipo {
  tipo: string; nombre: string; descripcion: string; variables: string[];
  enabled: boolean; popup: boolean; titulo: string; mensaje: string;
  defaultTitulo: string; defaultMensaje: string;
}
interface AvisoRow {
  id: string; titulo: string; mensaje: string; popup: boolean;
  audienciaLabel: string | null; recipients: number; createdAt: string;
}

function Switch({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className={`inline-flex items-center gap-2 text-xs text-gray-600 ${disabled ? 'opacity-40' : 'cursor-pointer'}`}>
      <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
        className={`relative w-9 h-5 rounded-full transition-colors ${checked ? 'bg-pink-500' : 'bg-gray-300'}`}>
        <span className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${checked ? 'translate-x-4' : ''}`} />
      </button>
      {label}
    </label>
  );
}

function AlertaCard({ t, onSaved }: { t: AlertaTipo; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(t.enabled);
  const [popup, setPopup] = useState(t.popup);
  const [titulo, setTitulo] = useState(t.titulo);
  const [mensaje, setMensaje] = useState(t.mensaje);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = enabled !== t.enabled || popup !== t.popup || titulo !== t.titulo || mensaje !== t.mensaje;
  const esCumple = t.tipo === 'cumpleanos';

  const guardar = async (body: object) => {
    setSaving(true); setMsg(null);
    try {
      await api.put(`/notificaciones/admin/config/${t.tipo}`, body);
      setMsg({ ok: true, text: 'Guardado' });
      onSaved();
    } catch (e: any) {
      setMsg({ ok: false, text: e?.response?.data?.error ?? 'No se pudo guardar' });
    } finally { setSaving(false); }
  };

  return (
    <div className={`bg-white rounded-xl border p-4 space-y-3 ${enabled ? 'border-gray-200' : 'border-gray-100 bg-gray-50/60'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-gray-900">{t.nombre}</p>
          <p className="text-xs text-gray-500 mt-0.5 max-w-xl">{t.descripcion}</p>
        </div>
        <div className="flex items-center gap-4">
          <Switch checked={enabled} onChange={setEnabled} label="Activa" />
          <Switch checked={popup} onChange={setPopup} label="Popup" disabled={esCumple} />
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <label className="text-xs text-gray-500 font-medium md:col-span-1">
          Título
          <input value={titulo} maxLength={120} onChange={e => setTitulo(e.target.value)}
            className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-pink-300" />
        </label>
        <label className="text-xs text-gray-500 font-medium md:col-span-2">
          Mensaje
          <input value={mensaje} maxLength={400} onChange={e => setMensaje(e.target.value)}
            className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-pink-300" />
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-gray-400">
          Variables: {t.variables.map(v => <code key={v} className="bg-gray-100 text-gray-600 rounded px-1 mr-1">{`{${v}}`}</code>)}
        </p>
        <div className="flex items-center gap-2">
          {msg && <span className={`text-xs ${msg.ok ? 'text-emerald-600' : 'text-red-600'}`}>{msg.text}</span>}
          <button type="button" disabled={saving}
            onClick={() => { if (window.confirm('¿Restaurar el título y mensaje originales (y activarla)?')) guardar({ reset: true }); }}
            className="text-xs text-gray-500 hover:text-gray-700 px-2 py-1">Restaurar</button>
          <button type="button" disabled={!dirty || saving}
            onClick={() => guardar({ enabled, popup, titulo, mensaje })}
            className="px-4 py-1.5 rounded-lg bg-pink-600 text-white text-xs font-semibold hover:bg-pink-700 disabled:opacity-40">
            {saving ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Historial de directoras (pedido Padrino 15-oct-2026) ─────────────────────
// Lista de directoras; al elegir una se ve su historial de compras (ordenes y
// notas de credito) filtrado por mes / trimestre / semestre / año Mary Kay.
interface HistDirectora { id: string; sapUserId: string; name: string; unitName: string | null; status: string | null; miembros: number; }
interface HistDetalle {
  directora: { id: string; sapUserId: string; name: string; unitName: string | null };
  periodo: { tipo: string; year: number; n: number; label: string; desde: string; hasta: string };
  resumen: { pedidos: number; ventasBruta: number; ncTotal: number; personalBruta: number; personalNeta: number; unidadBruta: number; unidadNeta: number; consultoras: number };
  ordenes: { id: string; sapDocNum: number | null; sapOrderId: string; fecha: string; amount: number; status: string }[];
  notasCredito: { id: string; sapDocNum: number; fecha: string; amount: number; comments: string | null }[];
}
type HistTipo = 'mensual' | 'trimestral' | 'semestral' | 'anual';

const MESES_FULL = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const verFechaISO = (iso: string) => iso.split('-').reverse().join('/');

// Año y numero de periodo "actual" segun el tipo (año Mary Kay: diciembre pertenece al año siguiente)
function periodoActual(tipo: HistTipo): { year: number; n: number } {
  const d = new Date();
  const m = d.getMonth(); // 0..11
  const y = d.getFullYear();
  const mkYear = m === 11 ? y + 1 : y;
  const q = m === 11 || m <= 1 ? 1 : m <= 4 ? 2 : m <= 7 ? 3 : 4;
  if (tipo === 'mensual') return { year: y, n: m + 1 };
  if (tipo === 'trimestral') return { year: mkYear, n: q };
  if (tipo === 'semestral') return { year: mkYear, n: q <= 2 ? 1 : 2 };
  return { year: mkYear, n: 1 };
}

function HistorialDirectorasPanel() {
  const [lista, setLista] = useState<HistDirectora[] | null>(null);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<HistDirectora | null>(null);
  const [tipo, setTipo] = useState<HistTipo>('mensual');
  const [year, setYear] = useState(periodoActual('mensual').year);
  const [n, setN] = useState(periodoActual('mensual').n);
  const [data, setData] = useState<HistDetalle | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get('/superadmin/historial-directoras').then(r => setLista(r.data.items)).catch(() => setLista([]));
  }, []);

  useEffect(() => {
    if (!sel) return;
    let cancelled = false;
    setLoading(true); setError(null);
    api.get(`/superadmin/historial-directora/${sel.id}`, { params: { tipo, year, n } })
      .then(r => { if (!cancelled) setData(r.data); })
      .catch(e => { if (!cancelled) { setData(null); setError(e?.response?.data?.error ?? 'No se pudo cargar el historial'); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [sel, tipo, year, n]);

  const cambiarTipo = (t: HistTipo) => {
    const p = periodoActual(t);
    setTipo(t); setYear(p.year); setN(p.n);
  };

  const nowY = new Date().getFullYear();
  const years = [nowY + 1, nowY, nowY - 1, nowY - 2];

  // ── Lista ──
  if (!sel) {
    const term = q.trim().toLowerCase();
    const filas = (lista ?? []).filter(d => !term || d.name.toLowerCase().includes(term) || (d.unitName ?? '').toLowerCase().includes(term));
    return (
      <div className="space-y-4">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar directora o unidad…" className="border border-gray-300 rounded-lg px-3 py-2 text-sm w-full sm:w-80" />
        <div className="bg-white rounded-xl border border-gray-200 divide-y divide-gray-100">
          {lista === null && <p className="p-6 text-center text-sm text-gray-400">Cargando…</p>}
          {lista !== null && filas.length === 0 && <p className="p-6 text-center text-sm text-gray-400">Sin resultados.</p>}
          {filas.map(d => (
            <button key={d.id} type="button" onClick={() => { setSel(d); setData(null); }} className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-900 truncate">{d.name}</p>
                <p className="text-xs text-gray-400 truncate">{d.unitName ?? 'Sin unidad'} · {d.sapUserId}</p>
              </div>
              <span className="text-xs text-gray-500 flex-shrink-0">{d.miembros} consultoras <i className="fa-solid fa-chevron-right ml-2 text-gray-300" aria-hidden="true" /></span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  // ── Detalle ──
  const r = data?.resumen;
  return (
    <div className="space-y-4">
      <button type="button" onClick={() => { setSel(null); setData(null); }} className="text-sm text-pink-600 font-semibold">
        <i className="fa-solid fa-arrow-left mr-1.5" aria-hidden="true" />Volver a directoras
      </button>
      <div>
        <h3 className="text-lg font-bold text-gray-900">{sel.name}</h3>
        <p className="text-xs text-gray-400">{sel.unitName ?? 'Sin unidad'} · {sel.sapUserId}</p>
      </div>

      {/* Filtros de periodo */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap items-end gap-3">
        <label className="text-xs text-gray-500 font-medium">Periodo
          <select value={tipo} onChange={e => cambiarTipo(e.target.value as HistTipo)} className="block border border-gray-300 rounded-lg px-3 py-1.5 text-sm mt-1">
            <option value="mensual">Mes</option>
            <option value="trimestral">Trimestre</option>
            <option value="semestral">Semestre</option>
            <option value="anual">Año Mary Kay</option>
          </select>
        </label>
        <label className="text-xs text-gray-500 font-medium">{tipo === 'mensual' ? 'Año' : 'Año Mary Kay'}
          <select value={year} onChange={e => setYear(parseInt(e.target.value, 10))} className="block border border-gray-300 rounded-lg px-3 py-1.5 text-sm mt-1">
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        {tipo === 'mensual' && (
          <label className="text-xs text-gray-500 font-medium">Mes
            <select value={n} onChange={e => setN(parseInt(e.target.value, 10))} className="block border border-gray-300 rounded-lg px-3 py-1.5 text-sm mt-1">
              {MESES_FULL.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          </label>
        )}
        {tipo === 'trimestral' && (
          <label className="text-xs text-gray-500 font-medium">Trimestre
            <select value={n} onChange={e => setN(parseInt(e.target.value, 10))} className="block border border-gray-300 rounded-lg px-3 py-1.5 text-sm mt-1">
              <option value={1}>T1 (Dic–Feb)</option><option value={2}>T2 (Mar–May)</option>
              <option value={3}>T3 (Jun–Ago)</option><option value={4}>T4 (Sep–Nov)</option>
            </select>
          </label>
        )}
        {tipo === 'semestral' && (
          <label className="text-xs text-gray-500 font-medium">Semestre
            <select value={n} onChange={e => setN(parseInt(e.target.value, 10))} className="block border border-gray-300 rounded-lg px-3 py-1.5 text-sm mt-1">
              <option value={1}>S1 (Dic–May)</option><option value={2}>S2 (Jun–Nov)</option>
            </select>
          </label>
        )}
        {data && <p className="text-xs text-gray-500 pb-2">{data.periodo.label} · {verFechaISO(data.periodo.desde)} al {verFechaISO(data.periodo.hasta)}</p>}
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
      {loading && <p className="p-8 text-center text-sm text-gray-400"><i className="fa-solid fa-spinner fa-spin mr-2" aria-hidden="true" />Cargando…</p>}

      {data && r && !loading && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-xl border border-gray-100 p-3"><p className="text-[11px] text-gray-500 font-medium">Compra personal (bruta)</p><p className="text-xl font-bold text-gray-900">{fmt(r.personalBruta)}</p><p className="text-[11px] text-gray-400">Neta {fmt(r.personalNeta)}</p></div>
            <div className="bg-white rounded-xl border border-gray-100 p-3"><p className="text-[11px] text-gray-500 font-medium">Pedidos</p><p className="text-xl font-bold text-gray-900">{r.pedidos}</p><p className="text-[11px] text-gray-400">NC: {r.ncTotal > 0 ? `-${fmt(r.ncTotal)}` : '—'}</p></div>
            <div className="bg-white rounded-xl border border-gray-100 p-3"><p className="text-[11px] text-gray-500 font-medium">Unidad completa (bruta)</p><p className="text-xl font-bold text-gray-900">{fmt(r.unidadBruta)}</p><p className="text-[11px] text-gray-400">Neta {fmt(r.unidadNeta)}</p></div>
            <div className="bg-white rounded-xl border border-gray-100 p-3"><p className="text-[11px] text-gray-500 font-medium">Consultoras en la unidad</p><p className="text-xl font-bold text-gray-900">{r.consultoras}</p></div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <p className="px-4 py-3 text-sm font-bold text-gray-800 border-b border-gray-100">Compras de la directora ({data.ordenes.length})</p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-[11px] uppercase text-gray-500"><tr>
                  <th className="text-left px-4 py-2">Orden SAP</th><th className="text-left px-3 py-2">Fecha</th><th className="text-right px-3 py-2">Monto bruto</th><th className="text-left px-3 py-2">Estado</th>
                </tr></thead>
                <tbody className="divide-y divide-gray-100">
                  {data.ordenes.length === 0 && <tr><td colSpan={4} className="text-center text-gray-400 py-8">Sin compras en este periodo.</td></tr>}
                  {data.ordenes.map(o => (
                    <tr key={o.id}>
                      <td className="px-4 py-2 font-medium text-gray-800">{o.sapDocNum ?? o.sapOrderId}</td>
                      <td className="px-3 py-2 text-gray-600">{verFechaISO(o.fecha)}</td>
                      <td className="px-3 py-2 text-right">{fmt(o.amount)}</td>
                      <td className="px-3 py-2 text-xs text-gray-500">{o.status === 'pending' ? 'Pendiente' : 'Completada'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {data.notasCredito.length > 0 && (
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <p className="px-4 py-3 text-sm font-bold text-gray-800 border-b border-gray-100">Notas de crédito ({data.notasCredito.length})</p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-[11px] uppercase text-gray-500"><tr>
                    <th className="text-left px-4 py-2">NC SAP</th><th className="text-left px-3 py-2">Fecha</th><th className="text-right px-3 py-2">Monto</th><th className="text-left px-3 py-2">Comentario</th>
                  </tr></thead>
                  <tbody className="divide-y divide-gray-100">
                    {data.notasCredito.map(c => (
                      <tr key={c.id}>
                        <td className="px-4 py-2 font-medium text-gray-800">{c.sapDocNum}</td>
                        <td className="px-3 py-2 text-gray-600">{verFechaISO(c.fecha)}</td>
                        <td className="px-3 py-2 text-right text-red-600">-{fmt(c.amount)}</td>
                        <td className="px-3 py-2 text-xs text-gray-500">{c.comments ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// Marketing (12-oct-2026): el Super Admin ve la bitacora de cualquier persona en modo lectura.
interface MktPersona {
  id: string; name: string; role: string; unitName: string | null;
  contactos: number; prospectas: number; compradoras: number; inactivas: number; nuevos: number; pendientes: number;
  llamadas: number; noContestaron: number; whatsapp: number; visitas: number; notas: number;
  compras: number; montoCompras: number; productos: number; interacciones: number; tasaContestadas: number | null;
}
interface MktStats {
  desde: string; hasta: string; sinActividad: number;
  totales: {
    personasConBitacora: number; activas: number; contactos: number; prospectas: number; compradoras: number; inactivas: number;
    nuevos: number; pendientes: number; llamadas: number; noContestaron: number; whatsapp: number; visitas: number; notas: number;
    compras: number; montoCompras: number; productos: number;
  };
  porPersona: MktPersona[];
  porDia: { fecha: string; llamadas: number; noContestaron: number; compras: number; otras: number }[];
}

function MarketingEstadisticas({ onVer }: { onVer: (p: { id: string; name: string }) => void }) {
  const isoL = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const [desde, setDesde] = useState(() => { const d = new Date(); d.setDate(d.getDate() - 29); return isoL(d); });
  const [hasta, setHasta] = useState(() => isoL(new Date()));
  const [data, setData] = useState<MktStats | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');

  const preset = (dias: number) => {
    const h = new Date(); const d = new Date(); d.setDate(d.getDate() - (dias - 1));
    setDesde(isoL(d)); setHasta(isoL(h));
  };

  useEffect(() => {
    setData(null); setErr(null);
    api.get('/marketing/admin/estadisticas', { params: { desde, hasta } })
      .then(r => setData(r.data))
      .catch(e => setErr(e?.response?.data?.error ?? 'No se pudieron cargar las estadísticas'));
  }, [desde, hasta]);

  const fmtMoney = (n: number) => `RD$ ${Math.round(n).toLocaleString('es-DO')}`;
  const t = data?.totales;
  const term = q.trim().toLowerCase();
  const filas = (data?.porPersona ?? []).filter(p => !term || p.name.toLowerCase().includes(term));
  const contest = t && (t.llamadas + t.noContestaron) > 0 ? Math.round((t.llamadas / (t.llamadas + t.noContestaron)) * 100) : null;

  const Kpi = ({ label, value, sub, icon, cls }: { label: string; value: string | number; sub?: string; icon: string; cls: string }) => (
    <div className="bg-white rounded-xl border border-gray-100 p-3">
      <p className="text-[11px] text-gray-500 font-medium"><i className={`${icon} ${cls} mr-1.5`} />{label}</p>
      <p className="text-2xl font-bold text-gray-900 mt-0.5">{value}</p>
      {sub && <p className="text-[11px] text-gray-400">{sub}</p>}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-gray-500 font-medium">Desde
          <input type="date" value={desde} max={hasta} onChange={e => e.target.value && setDesde(e.target.value)} className="block border border-gray-300 rounded-lg px-3 py-1.5 text-sm mt-1" />
        </label>
        <label className="text-xs text-gray-500 font-medium">Hasta
          <input type="date" value={hasta} min={desde} onChange={e => e.target.value && setHasta(e.target.value)} className="block border border-gray-300 rounded-lg px-3 py-1.5 text-sm mt-1" />
        </label>
        {[7, 30, 90].map(n => (
          <button key={n} type="button" onClick={() => preset(n)} className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50">Últimos {n} días</button>
        ))}
      </div>

      {err && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{err}</p>}
      {!data && !err && <p className="p-8 text-center text-sm text-gray-400"><i className="fa-solid fa-spinner fa-spin mr-2" />Cargando…</p>}

      {data && t && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Kpi label="Personas usando Mi CRM" value={`${t.activas}/${t.personasConBitacora}`} sub="con actividad en el período / con bitácora" icon="fa-solid fa-users" cls="text-pink-500" />
            <Kpi label="Llamadas contestadas" value={t.llamadas} sub={contest !== null ? `${contest}% de las llamadas` : undefined} icon="fa-solid fa-phone" cls="text-blue-500" />
            <Kpi label="No contestaron" value={t.noContestaron} icon="fa-solid fa-phone-slash" cls="text-red-500" />
            <Kpi label="WhatsApp / visitas" value={`${t.whatsapp} / ${t.visitas}`} icon="fa-brands fa-whatsapp" cls="text-green-500" />
            <Kpi label="Compras registradas" value={t.compras} sub={`${t.productos} productos`} icon="fa-solid fa-bag-shopping" cls="text-emerald-500" />
            <Kpi label="Monto registrado" value={fmtMoney(t.montoCompras)} icon="fa-solid fa-money-bill-wave" cls="text-emerald-500" />
            <Kpi label="Personas nuevas" value={t.nuevos} sub={`${t.contactos} en total`} icon="fa-solid fa-user-plus" cls="text-purple-500" />
            <Kpi label="Seguimientos pendientes" value={t.pendientes} sub="hoy o vencidos" icon="fa-solid fa-bell" cls="text-amber-500" />
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <p className="text-sm font-bold text-gray-800 mb-2">Actividad por día</p>
            <div style={{ width: '100%', height: 220 }}>
              <ResponsiveContainer>
                <BarChart data={data.porDia}>
                  <XAxis dataKey="fecha" tickFormatter={(v: string) => v.slice(8) + '/' + v.slice(5, 7)} tick={{ fontSize: 10 }} interval="preserveStartEnd" />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10 }} width={28} />
                  <Tooltip labelFormatter={(v: string) => v.split('-').reverse().join('/')} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="llamadas" name="Llamadas" stackId="a" fill="#3b82f6" />
                  <Bar dataKey="noContestaron" name="No contestó" stackId="a" fill="#ef4444" />
                  <Bar dataKey="compras" name="Compras" stackId="a" fill="#10b981" />
                  <Bar dataKey="otras" name="WhatsApp/visitas" stackId="a" fill="#a855f7" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-gray-100">
              <p className="text-sm font-bold text-gray-800">Por persona <span className="text-xs font-normal text-gray-400">· {data.sinActividad} sin actividad en el período</span></p>
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar…" className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm w-full sm:w-56" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-[11px] uppercase text-gray-500">
                  <tr>
                    <th className="text-left px-3 py-2">Persona</th>
                    <th className="px-2 py-2">Personas</th>
                    <th className="px-2 py-2">Llamó</th>
                    <th className="px-2 py-2">No contestó</th>
                    <th className="px-2 py-2">% contestó</th>
                    <th className="px-2 py-2">WA/Visita</th>
                    <th className="px-2 py-2">Compras</th>
                    <th className="px-2 py-2">Monto</th>
                    <th className="px-2 py-2">Pendientes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filas.length === 0 && <tr><td colSpan={9} className="text-center text-gray-400 py-8 text-sm">Sin datos</td></tr>}
                  {filas.map(p => (
                    <tr key={p.id} onClick={() => onVer({ id: p.id, name: p.name })} className="hover:bg-gray-50 cursor-pointer text-center">
                      <td className="text-left px-3 py-2">
                        <p className="font-semibold text-gray-800">{p.name}</p>
                        <p className="text-[11px] text-gray-400">{p.role}{p.unitName ? ` · ${p.unitName}` : ''}</p>
                      </td>
                      <td className="px-2 py-2">{p.contactos}</td>
                      <td className="px-2 py-2">{p.llamadas}</td>
                      <td className="px-2 py-2">{p.noContestaron}</td>
                      <td className="px-2 py-2">{p.tasaContestadas !== null ? `${p.tasaContestadas}%` : '—'}</td>
                      <td className="px-2 py-2">{p.whatsapp + p.visitas}</td>
                      <td className="px-2 py-2">{p.compras}</td>
                      <td className="px-2 py-2">{p.montoCompras > 0 ? fmtMoney(p.montoCompras) : '—'}</td>
                      <td className={`px-2 py-2 ${p.pendientes > 0 ? 'text-red-600 font-semibold' : ''}`}>{p.pendientes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function MarketingAdminPanel() {
  const [vista, setVista] = useState<'stats' | 'bitacoras'>('stats');
  const [sel, setSel] = useState<{ id: string; name: string } | null>(null);
  if (sel) {
    return (
      <div className="space-y-4">
        <button type="button" onClick={() => setSel(null)} className="text-sm text-pink-600 font-semibold">
          <i className="fa-solid fa-arrow-left mr-1.5" />Volver
        </button>
        <h3 className="font-bold text-gray-900">Bitácora de {sel.name} <span className="text-xs font-normal text-gray-400">(solo lectura)</span></h3>
        <MarketingView ownerId={sel.id} />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {([['stats', 'Estadísticas'], ['bitacoras', 'Bitácoras']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setVista(k)}
            className={`px-4 py-1.5 rounded-full text-sm font-semibold ${vista === k ? 'bg-pink-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>{l}</button>
        ))}
      </div>
      {vista === 'stats' ? <MarketingEstadisticas onVer={setSel} /> : <MarketingBitacoras onVer={setSel} />}
    </div>
  );
}

function MarketingBitacoras({ onVer }: { onVer: (p: { id: string; name: string }) => void }) {
  const [items, setItems] = useState<{ id: string; name: string; role: string; unitName: string | null; contactos: number; pendientes: number }[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    api.get('/marketing/admin/duenas').then(r => setItems(r.data.items)).catch(() => setItems([]));
  }, []);
  const term = q.trim().toLowerCase();
  const lista = (items ?? []).filter(i => !term || i.name.toLowerCase().includes(term));
  return (
    <div className="space-y-4">
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar persona…" className="border border-gray-300 rounded-lg px-3 py-2 text-sm w-full sm:w-72" />
      <div className="bg-white rounded-xl border border-gray-200 divide-y divide-gray-100">
        {items === null && <p className="p-6 text-center text-sm text-gray-400">Cargando…</p>}
        {items !== null && lista.length === 0 && <p className="p-6 text-center text-sm text-gray-400">Nadie ha registrado personas todavía.</p>}
        {lista.map(i => (
          <button key={i.id} type="button" onClick={() => onVer({ id: i.id, name: i.name })} className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-gray-50">
            <div>
              <p className="text-sm font-semibold text-gray-800">{i.name}</p>
              <p className="text-xs text-gray-400">{i.role}{i.unitName ? ` · ${i.unitName}` : ''}</p>
            </div>
            <div className="text-xs text-gray-500">
              {i.contactos} personas
              {i.pendientes > 0 && <span className="ml-2 px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-semibold">{i.pendientes} pendientes</span>}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function AlertasPanel() {
  const [tipos, setTipos] = useState<AlertaTipo[]>([]);
  const [avisos, setAvisos] = useState<AvisoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ejecutando, setEjecutando] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);

  // Formulario de aviso manual
  const [aTitulo, setATitulo] = useState('');
  const [aMensaje, setAMensaje] = useState('');
  const [aPopup, setAPopup] = useState(false);
  const [aTipo, setATipo] = useState<'todos' | 'rol' | 'unidad' | 'persona'>('todos');
  const [aRol, setARol] = useState('directora');
  const [aValor, setAValor] = useState<{ id: string; label: string } | null>(null);
  const [directoras, setDirectoras] = useState<{ id: string; name: string; unitName: string | null }[]>([]);
  const [personas, setPersonas] = useState<{ id: string; sapUserId: string; name: string; unitName: string | null }[]>([]);
  const [qPersona, setQPersona] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [avisoMsg, setAvisoMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const cargar = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const [c, a, d] = await Promise.all([
        api.get<{ tipos: AlertaTipo[] }>('/notificaciones/admin/config'),
        api.get<{ items: AvisoRow[] }>('/notificaciones/admin/avisos'),
        api.get<{ directoras: { id: string; name: string; unitName: string | null }[] }>('/superadmin/directoras-arbol'),
      ]);
      setTipos(c.data.tipos); setAvisos(a.data.items); setDirectoras(d.data.directoras);
    } catch (e: any) {
      setError(e?.response?.data?.error ?? 'No se pudo cargar la configuración de alertas');
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  // Buscador de persona (audiencia = persona)
  useEffect(() => {
    if (aTipo !== 'persona' || qPersona.trim().length < 2) { setPersonas([]); return; }
    const t = setTimeout(async () => {
      try {
        const r = await api.get<typeof personas>('/superadmin/search', { params: { q: qPersona.trim() } });
        setPersonas(r.data);
      } catch { setPersonas([]); }
    }, 300);
    return () => clearTimeout(t);
  }, [qPersona, aTipo]);

  const ejecutar = async (silencioso?: boolean) => {
    setEjecutando(true); setResultado(null);
    try {
      const r = await api.post<{ total: number; silencioso: boolean; porTipo: Record<string, number>; ms: number }>(
        '/notificaciones/admin/ejecutar', silencioso === undefined ? {} : { silencioso });
      const detalle = Object.entries(r.data.porTipo).filter(([, n]) => n > 0).map(([k, n]) => `${k}: ${n}`).join(', ');
      setResultado(`${r.data.total} alertas nuevas${r.data.silencioso ? ' (guardadas en silencio, sin popup)' : ''}${detalle ? ` — ${detalle}` : ''} · ${r.data.ms} ms`);
    } catch (e: any) {
      setResultado(e?.response?.data?.error ?? 'No se pudo ejecutar');
    } finally { setEjecutando(false); }
  };

  const audienciaLista =
    aTipo === 'todos' || aTipo === 'rol' || ((aTipo === 'unidad' || aTipo === 'persona') && !!aValor);
  const puedeEnviar = aTitulo.trim() && aMensaje.trim() && audienciaLista && !enviando;

  const enviar = async () => {
    const valor = aTipo === 'rol' ? aRol : aTipo === 'todos' ? undefined : aValor?.id;
    const destino = aTipo === 'todos' ? 'TODOS los usuarios' : aTipo === 'rol' ? `todas las ${aRol === 'diq' ? 'DEC' : aRol + 's'}` : aValor?.label;
    if (!window.confirm(`Se enviará este aviso a ${destino}. ¿Confirmas?`)) return;
    setEnviando(true); setAvisoMsg(null);
    try {
      const r = await api.post<{ recipients: number }>('/notificaciones/admin/avisos', {
        titulo: aTitulo.trim(), mensaje: aMensaje.trim(), popup: aPopup,
        audiencia: { tipo: aTipo, ...(valor ? { valor } : {}) },
      });
      setAvisoMsg({ ok: true, text: `Aviso enviado a ${r.data.recipients} ${r.data.recipients === 1 ? 'persona' : 'personas'}` });
      setATitulo(''); setAMensaje(''); setAPopup(false); setAValor(null); setQPersona('');
      cargar();
    } catch (e: any) {
      setAvisoMsg({ ok: false, text: e?.response?.data?.error ?? 'No se pudo enviar' });
    } finally { setEnviando(false); }
  };

  if (loading) return <div className="text-center py-10 text-gray-400"><I icon="fa-solid fa-spinner fa-spin" className="text-2xl" /></div>;

  return (
    <div className="space-y-6">
      {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-4 py-2">{error}</p>}

      {/* Automáticas */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-gray-900"><I icon="fa-solid fa-bolt" className="text-pink-500 mr-2" />Alertas automáticas</h2>
            <p className="text-xs text-gray-500 mt-0.5">Se generan solas cada 15 minutos. Activa o desactiva cada una, define si lleva popup y edita el texto.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={ejecutando} onClick={() => ejecutar()}
              className="px-3 py-1.5 rounded-lg border border-gray-300 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50">
              {ejecutando ? 'Ejecutando…' : 'Ejecutar ahora'}
            </button>
            <button type="button" disabled={ejecutando}
              onClick={() => { if (window.confirm('Guarda como YA LEÍDAS (sin popup) todas las alertas que correspondan hoy. Útil para no inundar a todos al activar el sistema. ¿Continuar?')) ejecutar(true); }}
              className="px-3 py-1.5 rounded-lg border border-gray-300 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50">
              Ejecutar en silencio
            </button>
          </div>
        </div>
        {resultado && <p className="text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">{resultado}</p>}
        {tipos.map(t => <AlertaCard key={`${t.tipo}:${t.enabled}:${t.popup}:${t.titulo}:${t.mensaje}`} t={t} onSaved={cargar} />)}
        <p className="text-[11px] text-gray-400">
          La primera vez que corre el sistema las alertas que ya correspondían se guardan en silencio (leídas y sin popup) para no avisar de golpe a todo el mundo.
        </p>
      </section>

      {/* Aviso manual */}
      <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
        <div>
          <h2 className="text-sm font-bold text-gray-900"><I icon="fa-solid fa-bullhorn" className="text-blue-500 mr-2" />Enviar aviso manual</h2>
          <p className="text-xs text-gray-500 mt-0.5">Llega a la campanita de cada destinatario, y como popup si lo marcas.</p>
        </div>
        <label className="block text-xs text-gray-500 font-medium">
          Título
          <input value={aTitulo} maxLength={120} onChange={e => setATitulo(e.target.value)}
            className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-pink-300" />
        </label>
        <label className="block text-xs text-gray-500 font-medium">
          Mensaje
          <textarea value={aMensaje} maxLength={400} rows={3} onChange={e => setAMensaje(e.target.value)}
            className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-pink-300" />
        </label>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-gray-500 font-medium">
            Destinatarias
            <select value={aTipo} onChange={e => { setATipo(e.target.value as typeof aTipo); setAValor(null); setQPersona(''); }}
              className="mt-1 block border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-pink-300">
              <option value="todos">Todos</option>
              <option value="rol">Por rol</option>
              <option value="unidad">Una unidad</option>
              <option value="persona">Una persona</option>
            </select>
          </label>
          {aTipo === 'rol' && (
            <select value={aRol} onChange={e => setARol(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-pink-300">
              <option value="directora">Directoras</option>
              <option value="consultora">Consultoras</option>
              <option value="diq">DEC</option>
              <option value="iniciadora">Iniciadoras</option>
            </select>
          )}
          {aTipo === 'unidad' && (
            <div className="w-64">
              {aValor ? (
                <button type="button" onClick={() => setAValor(null)} className="text-sm text-pink-700 font-medium">
                  {aValor.label} <span className="text-gray-400">✕</span>
                </button>
              ) : (
                <DirectoraPicker placeholder="Buscar directora / unidad…"
                  options={directoras.map(d => ({ id: d.id, label: d.name, hint: d.unitName ?? undefined }))}
                  onPick={id => { const d = directoras.find(x => x.id === id); if (d) setAValor({ id, label: `Unidad de ${d.name}` }); }} />
              )}
            </div>
          )}
          {aTipo === 'persona' && (
            <div className="w-64 relative">
              {aValor ? (
                <button type="button" onClick={() => setAValor(null)} className="text-sm text-pink-700 font-medium">
                  {aValor.label} <span className="text-gray-400">✕</span>
                </button>
              ) : (
                <>
                  <input value={qPersona} onChange={e => setQPersona(e.target.value)} placeholder="Buscar por nombre…"
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300" />
                  {personas.length > 0 && (
                    <div className="absolute z-20 mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg max-h-56 overflow-auto">
                      {personas.map(p => (
                        <button key={p.id} type="button" onClick={() => { setAValor({ id: p.sapUserId, label: p.name }); setPersonas([]); }}
                          className="w-full text-left px-3 py-2 text-xs hover:bg-pink-50 border-b border-gray-50 last:border-0">
                          <span className="font-medium text-gray-800">{p.name}</span>
                          <span className="block text-[10px] text-gray-400">{p.sapUserId}{p.unitName ? ` · ${p.unitName}` : ''}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
          <Switch checked={aPopup} onChange={setAPopup} label="Mostrar también como popup" />
        </div>
        <div className="flex items-center gap-3">
          <button type="button" disabled={!puedeEnviar} onClick={enviar}
            className="px-5 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-40">
            {enviando ? 'Enviando…' : 'Enviar aviso'}
          </button>
          {avisoMsg && <span className={`text-xs ${avisoMsg.ok ? 'text-emerald-600' : 'text-red-600'}`}>{avisoMsg.text}</span>}
        </div>
      </section>

      {/* Historial */}
      <section className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <p className="px-5 py-3 text-sm font-bold text-gray-900 border-b border-gray-100">Avisos enviados</p>
        {avisos.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-gray-400">Aún no has enviado avisos.</p>
        ) : (
          <div className="divide-y divide-gray-100">
            {avisos.map(a => (
              <div key={a.id} className="px-5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-gray-800">{a.titulo}{a.popup && <span className="ml-2 text-[10px] font-semibold bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full">Popup</span>}</p>
                  <p className="text-[11px] text-gray-400">{new Date(a.createdAt).toLocaleString('es-DO')}</p>
                </div>
                <p className="text-xs text-gray-500 mt-0.5">{a.mensaje}</p>
                <p className="text-[11px] text-gray-400 mt-1">{a.audienciaLabel ?? '—'} · {a.recipients} {a.recipients === 1 ? 'destinatario' : 'destinatarios'}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// ─── Usuarios del sistema (pedido Padrino 16-oct-2026) ─────────────────────────
// Empleados con login propio y permisos de SOLO LECTURA por modulo. Nunca se
// eliminan (solo se desactivan) y nadie puede editar ni desactivar su propio usuario.
interface UsuarioRow {
  id: string; usuario: string; name: string; email: string | null; tipo: 'superadmin' | 'empleado';
  isActive: boolean; permissions: string[]; esPropio: boolean; editable: boolean; createdAt: string;
}
interface ModuloOpt { key: string; label: string; }

function UsuariosPanel() {
  const [items, setItems] = useState<UsuarioRow[] | null>(null);
  const [modulos, setModulos] = useState<ModuloOpt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ id: string | null; name: string; usuario: string; email: string; password: string; permissions: string[]; tipo: 'empleado' | 'superadmin' } | null>(null);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    try {
      const r = await api.get<{ modulos: ModuloOpt[]; items: UsuarioRow[] }>('/usuarios');
      setItems(r.data.items); setModulos(r.data.modulos.filter(m => m.key !== 'alertas')); setError(null);
    } catch (e: any) { setError(e?.response?.data?.error ?? 'No se pudieron cargar los usuarios'); }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const nuevo = () => { setFormErr(null); setForm({ id: null, name: '', usuario: '', email: '', password: '', permissions: [], tipo: 'empleado' }); };
  const editar = (u: UsuarioRow) => { setFormErr(null); setForm({ id: u.id, name: u.name, usuario: u.usuario, email: u.email ?? '', password: '', permissions: u.permissions, tipo: u.tipo }); };

  const toggleP = (k: string) => setForm(f => f ? ({ ...f, permissions: f.permissions.includes(k) ? f.permissions.filter(x => x !== k) : [...f.permissions, k] }) : f);

  const guardar = async () => {
    if (!form) return;
    setSaving(true); setFormErr(null);
    try {
      if (form.id) {
        await api.put(`/usuarios/${form.id}`, {
          name: form.name, email: form.email, ...(form.tipo === 'empleado' ? { permissions: form.permissions } : {}),
          ...(form.password ? { password: form.password } : {}),
        });
      } else {
        await api.post('/usuarios', { name: form.name, usuario: form.usuario, email: form.email, password: form.password, tipo: form.tipo, permissions: form.permissions });
      }
      setForm(null); await cargar();
    } catch (e: any) { setFormErr(e?.response?.data?.error ?? 'No se pudo guardar'); }
    finally { setSaving(false); }
  };

  const cambiarEstado = async (u: UsuarioRow) => {
    const accion = u.isActive ? 'desactivar' : 'activar';
    if (!window.confirm(`¿Seguro que quieres ${accion} a ${u.name}?${u.isActive ? ' No podrá iniciar sesión hasta que lo actives de nuevo.' : ''}`)) return;
    try { await api.patch(`/usuarios/${u.id}/estado`, { isActive: !u.isActive }); await cargar(); }
    catch (e: any) { setError(e?.response?.data?.error ?? 'No se pudo cambiar el estado'); }
  };

  const labelDe = (k: string) => modulos.find(m => m.key === k)?.label ?? k;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-gray-500 max-w-xl">
          Empleados con usuario y contraseña propios que ven <strong>solo lectura</strong> los módulos que les asignes.
          Los usuarios no se eliminan: se desactivan. No puedes editar ni desactivar tu propio usuario.
        </p>
        <button type="button" onClick={nuevo} className="px-4 py-2 rounded-lg bg-pink-600 text-white text-sm font-semibold hover:bg-pink-700">
          <I icon="fa-solid fa-plus" className="mr-1.5" />Nuevo usuario
        </button>
      </div>
      {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-[11px] uppercase text-gray-500"><tr>
              <th className="text-left px-4 py-2">Usuario</th><th className="text-left px-3 py-2">Módulos</th>
              <th className="text-center px-3 py-2">Estado</th><th className="text-right px-4 py-2">Acciones</th>
            </tr></thead>
            <tbody className="divide-y divide-gray-100">
              {items === null && <tr><td colSpan={4} className="text-center text-gray-400 py-8">Cargando…</td></tr>}
              {items !== null && items.length === 0 && <tr><td colSpan={4} className="text-center text-gray-400 py-8">Aún no hay usuarios.</td></tr>}
              {(items ?? []).map(u => (
                <tr key={u.id} className={u.isActive ? '' : 'bg-gray-50 opacity-70'}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-gray-900">{u.name}{u.esPropio && <span className="ml-2 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">Tú</span>}</p>
                    <p className="text-xs text-gray-400">{u.usuario}{u.email ? ` · ${u.email}` : ''}</p>
                  </td>
                  <td className="px-3 py-3">
                    {u.tipo === 'superadmin'
                      ? <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-yellow-100 text-yellow-700"><I icon="fa-solid fa-crown" className="mr-1" />Super Admin (acceso total)</span>
                      : u.permissions.length === 0
                        ? <span className="text-xs text-gray-400">Sin módulos</span>
                        : <div className="flex flex-wrap gap-1">{u.permissions.map(k => <span key={k} className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-pink-50 text-pink-700">{labelDe(k)}</span>)}</div>}
                  </td>
                  <td className="px-3 py-3 text-center">
                    <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${u.isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-200 text-gray-600'}`}>{u.isActive ? 'Activo' : 'Desactivado'}</span>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    {u.editable ? (
                      <>
                        <button type="button" onClick={() => editar(u)} className="text-xs font-semibold text-gray-600 hover:text-pink-600 mr-3"><I icon="fa-solid fa-pen" className="mr-1" />Editar</button>
                        <button type="button" onClick={() => cambiarEstado(u)} className={`text-xs font-semibold ${u.isActive ? 'text-gray-600 hover:text-red-600' : 'text-emerald-700 hover:text-emerald-800'}`}>
                          <I icon={u.isActive ? 'fa-solid fa-user-slash' : 'fa-solid fa-user-check'} className="mr-1" />{u.isActive ? 'Desactivar' : 'Activar'}
                        </button>
                      </>
                    ) : <span className="text-[11px] text-gray-300">{u.esPropio ? 'Tu usuario no se puede editar' : 'Protegido'}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {form && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/50" onClick={() => setForm(null)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
              <h2 className="font-bold text-gray-900">{form.id ? 'Editar usuario' : 'Nuevo usuario'}</h2>
              <button type="button" onClick={() => setForm(null)} aria-label="Cerrar" className="text-gray-400 hover:text-gray-600"><I icon="fa-solid fa-xmark" /></button>
            </div>
            <div className="p-5 space-y-3">
              {!form.id && (
                <div className="flex gap-2">
                  {([['empleado', 'Empleado (solo lectura)'], ['superadmin', 'Super Admin (acceso total)']] as const).map(([k, l]) => (
                    <button key={k} type="button" onClick={() => setForm({ ...form, tipo: k })}
                      className={`flex-1 text-xs font-semibold px-3 py-2 rounded-lg border ${form.tipo === k ? 'bg-pink-600 text-white border-pink-600' : 'bg-white text-gray-600 border-gray-300'}`}>{l}</button>
                  ))}
                </div>
              )}
              <label className="block text-xs font-medium text-gray-500">Nombre completo *
                <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} maxLength={120} className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-gray-500">Usuario (para iniciar sesión) *
                  <input value={form.usuario} disabled={!!form.id} onChange={e => setForm({ ...form, usuario: e.target.value.toLowerCase() })} maxLength={30} autoComplete="off"
                    className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm disabled:bg-gray-100" placeholder="ej. maria.gomez" />
                </label>
                <label className="block text-xs font-medium text-gray-500">Correo (opcional)
                  <input value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </label>
              </div>
              <label className="block text-xs font-medium text-gray-500">{form.id ? 'Nueva contraseña (dejar vacío para no cambiarla)' : 'Contraseña inicial * (mínimo 8 caracteres)'}
                <input type="password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} autoComplete="new-password" className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
              </label>
              {form.tipo === 'superadmin' && <p className="text-xs bg-yellow-50 border border-yellow-200 text-yellow-800 rounded-lg px-3 py-2">Un Super Admin tiene acceso total y puede modificar datos. Úsalo solo con personas de máxima confianza.</p>}
              {form.tipo === 'empleado' && (() => {
                const MENU_KEYS = ['reportes', 'llaverosa', 'estrellas', 'rutarosa', 'compras'];
                const grupos = [
                  { titulo: 'Pestañas del Panel', items: modulos.filter(m => !MENU_KEYS.includes(m.key)) },
                  { titulo: 'Menú izquierdo', items: modulos.filter(m => MENU_KEYS.includes(m.key)).map(m => ({ ...m, label: m.label.replace('Menú: ', '') })) },
                ];
                const todos = form.permissions.length === modulos.length;
                return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-medium text-gray-500">Módulos que puede ver (solo lectura)</p>
                      <button type="button" className="text-[11px] font-semibold text-pink-600"
                        onClick={() => setForm({ ...form, permissions: todos ? [] : modulos.map(m => m.key) })}>
                        {todos ? 'Quitar todos' : 'Marcar todos (y desmarcar los que no)'}
                      </button>
                    </div>
                    {grupos.map(g => (
                      <div key={g.titulo}>
                        <p className="text-[11px] font-semibold text-gray-400 uppercase mb-1">{g.titulo}</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {g.items.map(m => (
                            <label key={m.key} className="flex items-center gap-2 text-sm text-gray-700 bg-gray-50 rounded-lg px-3 py-2 cursor-pointer">
                              <input type="checkbox" checked={form.permissions.includes(m.key)} onChange={() => toggleP(m.key)} />{m.label}
                            </label>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
              {formErr && <p className="text-xs text-red-600">{formErr}</p>}
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setForm(null)} className="px-3 py-2 text-sm text-gray-500">Cancelar</button>
                <button type="button" disabled={saving || form.name.trim().length < 2 || (!form.id && (form.usuario.length < 3 || form.password.length < 8))} onClick={guardar}
                  className="px-5 py-2 rounded-lg bg-pink-600 text-white text-sm font-semibold hover:bg-pink-700 disabled:opacity-40">
                  {saving ? 'Guardando…' : 'Guardar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Pagina principal ─────────────────────────────────────────────────────────

type SuperAdminTab = 'ranking' | 'directoras' | 'metas' | 'persona' | 'unidad' | 'iniciadoras' | 'consultoras' | 'arbol' | 'alertas' | 'crm' | 'historial' | 'usuarios' | 'fechas' | 'calificacion';
const VALID_TABS: SuperAdminTab[] = ['ranking', 'directoras', 'metas', 'persona', 'unidad', 'iniciadoras', 'consultoras', 'arbol', 'alertas', 'crm', 'historial', 'usuarios', 'fechas', 'calificacion'];
function parseTab(raw: string | null): SuperAdminTab {
  return VALID_TABS.includes(raw as SuperAdminTab) ? (raw as SuperAdminTab) : 'ranking';
}

export default function SuperAdminPage() {
  const now = new Date();
  const authUser = useAuthStore(st => st.user);
  const esEmpleado = authUser?.role === 'empleado' && !authUser?.isSuperAdmin;
  const permisos = authUser?.permissions ?? [];
  const TAB_KEYS = ['ranking','directoras','metas','iniciadoras','persona','unidad','consultoras','arbol','historial','alertas','crm'];
  const sinModulos = esEmpleado && !permisos.some(k => TAB_KEYS.includes(k));
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear]   = useState(now.getFullYear());
  const { tab: tabParam } = useParams<{ tab?: string }>();
  const navigate = useNavigate();

  const [tab, setTab] = useState<SuperAdminTab>(() => parseTab(tabParam ?? null));
  const soloLectura = esEmpleado;
  // Empleado: los modulos con acciones de edicion se muestran sin interaccion (el backend tambien las bloquea)
  const roWrap = (node: React.ReactNode) => soloLectura ? (
    <div className="space-y-3">
      <p className="text-xs text-blue-700 bg-blue-50 border border-blue-100 rounded-lg px-3 py-2"><I icon="fa-solid fa-eye" className="mr-1.5" />Modo solo lectura</p>
      <div className="pointer-events-none select-none" aria-disabled="true">{node}</div>
    </div>
  ) : node;

  // Sincroniza el estado con el path param (navegación externa, ej: sidebar)
  useEffect(() => {
    setTab(parseTab(tabParam ?? null));
  }, [tabParam]);

  // Navegar a la URL correcta cuando el usuario hace click en los tabs internos
  const goTab = (t: SuperAdminTab) => {
    navigate(t === 'ranking' ? '/superadmin' : `/superadmin/${t}`, { replace: true });
  };
  const [data, setData]   = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.get<OverviewResponse>('/superadmin/overview', { params: { month, year } });
      setData(r.data);
    } finally { setLoading(false); }
  }, [month, year]);

  useEffect(() => { if (!sinModulos) load(); }, [load, sinModulos]);

  const years = Array.from({ length: 4 }, (_, i) => now.getFullYear() - i);

  const TABS: { key: typeof tab; icon: string; label: string }[] = [
    { key: 'ranking',     icon: 'fa-solid fa-trophy',           label: 'Ranking Unidades' },
    { key: 'directoras',  icon: 'fa-solid fa-id-card',          label: 'Directoras'       },
    { key: 'metas',       icon: 'fa-solid fa-bullseye',         label: 'Metas'            },
    { key: 'iniciadoras', icon: 'fa-solid fa-star',             label: 'Iniciadoras'      },
    { key: 'persona',     icon: 'fa-solid fa-magnifying-glass', label: 'Buscar Persona'   },
    { key: 'unidad',      icon: 'fa-solid fa-building',         label: 'Ver Unidad'       },
    { key: 'consultoras', icon: 'fa-solid fa-users',            label: 'Consultoras'      },
    { key: 'arbol',       icon: 'fa-solid fa-sitemap',          label: 'Arbol Directoras' },
    { key: 'alertas',     icon: 'fa-solid fa-bell',             label: 'Alertas'          },
    { key: 'historial',   icon: 'fa-solid fa-clock-rotate-left', label: 'Historial Directoras' },
    { key: 'crm',         icon: 'fa-solid fa-address-book',     label: 'CRM'              },
    { key: 'usuarios',    icon: 'fa-solid fa-user-shield',      label: 'Usuarios'         },
    { key: 'calificacion', icon: 'fa-solid fa-medal',           label: 'Calificadas'      },
    { key: 'fechas',      icon: 'fa-solid fa-calendar-check',   label: 'Fechas de compra' },
  ];
  // Super Admin: todas. Empleado: solo los modulos asignados (solo lectura). 'usuarios' es solo del Super Admin.
  // Pestaña Alertas oculta a pedido de Padrino (19-oct-2026). Poner ALERTAS_VISIBLE en true para reactivarla.
  const ALERTAS_VISIBLE = false;
  const TABS_VISIBLES = TABS.filter(t => (t.key !== 'alertas' || ALERTAS_VISIBLE) && (esEmpleado ? permisos.includes(t.key) : true));
  const tabPermitida = (t: SuperAdminTab) => TABS_VISIBLES.some(x => x.key === t);
  useEffect(() => {
    if (esEmpleado && TABS_VISIBLES.length > 0 && !tabPermitida(tab)) goTab(TABS_VISIBLES[0].key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [esEmpleado, tab, permisos.join(',')]);

  const r = data?.resumen;

  return (
    <Layout>
      <div className="p-6 max-w-7xl mx-auto space-y-5">

        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <I icon="fa-solid fa-crown" className="text-yellow-500" />{esEmpleado ? 'Panel' : 'Super Admin'}
            </h1>
            <p className="text-sm text-gray-500 mt-0.5">{esEmpleado ? 'Vista global del negocio (solo lectura)' : 'Vista global del negocio'}</p>
          </div>
          <div className="flex items-center gap-2">
            <select value={month} onChange={e => setMonth(Number(e.target.value))} className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300">
              {MONTHS.map((m, i) => <option key={i+1} value={i+1}>{m}</option>)}
            </select>
            <select value={year} onChange={e => setYear(Number(e.target.value))} className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300">
              {years.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
        </div>

        {/* KPI Cards */}
        {loading && <div className="text-center py-8 text-gray-400"><I icon="fa-solid fa-spinner fa-spin" className="text-3xl" /></div>}
        {r && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiCard
                icon="fa-solid fa-bolt" iconBg="bg-yellow-100" iconColor="text-yellow-600"
                label="Compras del Dia" value={fmt(r.todaySales)}
                compareLabel="vs. ayer" delta={deltaPct(r.todaySales, r.yesterdaySales)}
              />
              <KpiCard
                icon="fa-solid fa-bag-shopping" iconBg="bg-pink-100" iconColor="text-pink-600"
                label="Compras del Mes" value={fmt(r.totalBruta)}
                compareLabel="vs. mes anterior" delta={deltaPct(r.totalBruta, r.lastMonthBruta)}
              />
              <KpiCard
                icon="fa-solid fa-user-group" iconBg="bg-blue-100" iconColor="text-blue-600"
                label="Consultoras Activas" value={r.consultorasActivas.toLocaleString()}
                compareLabel="vs. mes anterior" delta={deltaPct(r.consultorasActivas, r.lastMonthConsultorasActivas)}
              />
              <KpiCard
                icon="fa-solid fa-building" iconBg="bg-purple-100" iconColor="text-purple-600"
                label="Unidades Activas" value={`${r.unidadesActivas} / ${r.unidadesCount}`}
                compareLabel="vs. mes anterior" delta={deltaPct(r.unidadesActivas, r.lastMonthUnidadesActivas)}
              />
            </div>

            {/* Graficas y resumen — solo en tab Ranking */}
            {tab === 'ranking' && (
              <>
                <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
                  <div className="lg:col-span-2">
                    <ProduccionPorNivel unidades={data!.unidades} />
                  </div>
                  <AvanceGauge produccion={r.totalBruta} meta={r.totalMetas} />
                  <RankingTop5 personas={data!.rankingPersonas ?? []} />
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
                  <div className="lg:col-span-1">
                    <TermometroGlobal produccion={r.totalBruta} meta={r.totalMetas} month={month} year={year} />
                  </div>
                  <div className="lg:col-span-3 bg-white rounded-xl border border-gray-100 shadow-sm p-5">
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-4">Resumen Global - {MONTHS[month - 1]} {year}</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      {[
                        { label: 'Produccion Bruta', value: fmt(r.totalBruta), color: 'text-pink-700' },
                        { label: 'Produccion Neta',  value: fmt(r.totalNeta),  color: 'text-gray-900' },
                        { label: 'Total Pedidos',    value: r.totalPedidos.toLocaleString(), color: 'text-gray-900' },
                        { label: 'Total Unidades',   value: String(r.unidadesCount), color: 'text-gray-900' },
                      ].map(s => (
                        <div key={s.label}>
                          <p className="text-xs text-gray-500 font-medium">{s.label}</p>
                          <p className={`text-xl font-bold mt-0.5 ${s.color}`}>{s.value}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}
          </>
        )}

        {/* Tabs */}
        <div className="flex gap-1 bg-gray-100 p-1 rounded-xl w-fit flex-wrap">
          {TABS_VISIBLES.map(t => (
            <button key={t.key} onClick={() => goTab(t.key)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tab === t.key ? 'bg-white shadow text-pink-700' : 'text-gray-500 hover:text-gray-700'}`}>
              <I icon={t.icon} className="text-xs" />{t.label}
            </button>
          ))}
        </div>

        {/* Tab content */}
        {!loading && data && tab === 'ranking' && (
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
                  <tr>
                    <th className="px-4 py-3 text-center w-10">#</th>
                    <th className="px-4 py-3 text-left">Unidad</th>
                    <th className="px-4 py-3 text-left">Directora</th>
                    <th className="px-4 py-3 text-right">Miembros</th>
                    <th className="px-4 py-3 text-right">Bruta</th>
                    <th className="px-4 py-3 text-right">Neta</th>
                    <th className="px-4 py-3 text-center">Tasa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {data.unidades.map((u, i) => (
                    <tr key={u.sapUserId} className={`hover:bg-gray-50 ${u.compraBruta === 0 ? 'opacity-40' : ''}`}>
                      <td className="px-4 py-3 text-center"><Medal pos={i} /></td>
                      <td className="px-4 py-3 font-medium text-gray-900">{u.unidad}</td>
                      <td className="px-4 py-3 text-gray-500 text-xs">{u.nombre}</td>
                      <td className="px-4 py-3 text-right text-gray-600">{u.miembros}</td>
                      <td className="px-4 py-3 text-right text-gray-700">{fmt(u.compraBruta)}</td>
                      <td className="px-4 py-3 text-right text-gray-700">{fmt(u.compraNeta)}</td>
                      <td className="px-4 py-3 text-center">
                        <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold ${u.rate >= 0.14 ? 'bg-purple-100 text-purple-700' : u.rate >= 0.08 ? 'bg-green-100 text-green-700' : u.rate >= 0.06 ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-400'}`}>
                          {u.rate > 0 ? pct(u.rate) : '-'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-pink-50">
                  <tr>
                    <td colSpan={4} className="px-4 py-3 font-bold text-pink-800">TOTAL</td>
                    <td className="px-4 py-3 text-right font-bold text-pink-800">{r && fmt(r.totalBruta)}</td>
                    <td className="px-4 py-3 text-right font-bold text-pink-800">{r && fmt(r.totalNeta)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {sinModulos && <p className="bg-amber-50 border border-amber-200 text-amber-800 text-sm rounded-xl px-4 py-3">{permisos.length > 0 ? 'Usa el menú de la izquierda para abrir tus módulos.' : 'Tu usuario aún no tiene módulos asignados. Pide al administrador que te asigne los que necesitas.'}</p>}
        {tab === 'metas'        && roWrap(<MetasPanel month={month} year={year} />)}
        {!loading && data && tab === 'directoras' && <DirectorasPanel unidades={data.unidades} month={month} year={year} />}
        {tab === 'iniciadoras'  && <IniciadorasPanel month={month} year={year} />}
        {tab === 'persona'      && <BuscarPersona month={month} year={year} />}
        {tab === 'unidad'       && data && <VerUnidad month={month} year={year} unidades={data.unidades} />}
        {tab === 'consultoras'  && <ConsultorasPanel month={month} year={year} />}
        {tab === 'arbol'        && roWrap(<ArbolDirectorasPanel />)}
        {tab === 'alertas' && ALERTAS_VISIBLE && roWrap(<AlertasPanel />)}
        {tab === 'usuarios' && !esEmpleado && <UsuariosPanel />}
        {tab === 'fechas'   && !esEmpleado && <FechasCompraPanel />}
        {tab === 'calificacion' && !esEmpleado && <CalificacionPanel />}
        {tab === 'historial'    && <HistorialDirectorasPanel />}
        {tab === 'crm'          && <MarketingAdminPanel />}

      </div>
    </Layout>
  );
}
