import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  LineChart, Line, CartesianGrid, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import { Layout } from '../components/Layout/Layout';
import { LoadingSpinner } from '../components/Common/LoadingSpinner';
import { ErrorAlert } from '../components/Common/ErrorAlert';
import { PersonaLink } from '../components/Common/PersonaLink';
import { useAuthStore } from '../store/authStore';
import api from '../utils/api';
import { formatCurrency } from '../utils/formatters';

// ============================================================================
// REPORTES POR PERIODO (pedido Padrino 12-oct-2026) -- la directora consulta su
// produccion y la de sus consultoras por mes, trimestre, semestre o año, contra
// el periodo anterior. Los trimestres/semestres/año son del año Mary Kay
// (T1 Dic-Feb, T2 Mar-May, T3 Jun-Ago, T4 Sep-Nov; el año va de Dic a Nov). El
// mensual es mes calendario. Backend: GET /api/reportes. Solo lectura.
// ============================================================================

type Tipo = 'mensual' | 'trimestral' | 'semestral' | 'anual';

interface Resumen {
  propiaBruta: number; propiaNeta: number; unidadBruta: number; unidadNeta: number;
  pedidos: number; consultorasActivas: number; consultorasTotal: number;
}
interface Fila {
  id: string; sapUserId: string; name: string; role: string; status: string | null; esPropia: boolean;
  bruta: number; neta: number; pedidos: number; brutaAnterior: number; variacionPct: number | null;
}
interface ReporteResponse {
  tipo: Tipo;
  periodo: { label: string; year: number; n: number; desde: string; hasta: string };
  anterior: { label: string; year: number; n: number };
  directora: { id: string; sapUserId: string; name: string; unitName: string | null };
  resumen: {
    actual: Resumen; anterior: Resumen;
    variacion: { propia: number | null; unidad: number | null; pedidos: number | null };
  };
  comparativo: { n: number; label: string; labelAnterior: string; seleccionado: boolean; actual: number; anterior: number }[];
  serie: { key: string; mes: string; mesAnterior?: string | null; meta?: number | null; propia: number; unidad: number; unidadAnterior: number }[];
  consultoras: Fila[];
}
interface DirectoraOpt { id: string; name: string; unitName: string | null; }

const MONTHS = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const TRIM_LABELS = ['T1 · Dic - Feb', 'T2 · Mar - May', 'T3 · Jun - Ago', 'T4 · Sep - Nov'];
const SEM_LABELS  = ['S1 · Dic - May', 'S2 · Jun - Nov'];
const TIPOS: { key: Tipo; label: string }[] = [
  { key: 'mensual', label: 'Mensual' }, { key: 'trimestral', label: 'Trimestral' },
  { key: 'semestral', label: 'Semestral' }, { key: 'anual', label: 'Anual' },
];

// Año Mary Kay y trimestre (1-4) al que pertenece una fecha. Diciembre cuenta
// para el T1 del año Mary Kay siguiente (misma regla que backend/estrellas.ts).
function mkPosicion(d: Date): { mkYear: number; q: number } {
  const m = d.getMonth();
  if (m === 11) return { mkYear: d.getFullYear() + 1, q: 1 };
  if (m <= 1) return { mkYear: d.getFullYear(), q: 1 };
  if (m <= 4) return { mkYear: d.getFullYear(), q: 2 };
  if (m <= 7) return { mkYear: d.getFullYear(), q: 3 };
  return { mkYear: d.getFullYear(), q: 4 };
}

function defaults(tipo: Tipo, now: Date): { year: number; n: number } {
  const { mkYear, q } = mkPosicion(now);
  if (tipo === 'mensual') return { year: now.getFullYear(), n: now.getMonth() + 1 };
  if (tipo === 'trimestral') return { year: mkYear, n: q };
  if (tipo === 'semestral') return { year: mkYear, n: q <= 2 ? 1 : 2 };
  return { year: mkYear, n: 1 };
}

const I = ({ icon, className = '' }: { icon: string; className?: string }) => (
  <i className={`${icon} ${className}`} aria-hidden="true" />
);

function Variacion({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-xs text-gray-400">sin base</span>;
  const up = pct >= 0;
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-semibold ${up ? 'text-emerald-600' : 'text-red-500'}`}>
      <I icon={up ? 'fa-solid fa-arrow-trend-up' : 'fa-solid fa-arrow-trend-down'} className="text-[10px]" />
      {up ? '+' : ''}{pct.toFixed(1)}%
    </span>
  );
}

type SortKey = 'name' | 'bruta' | 'neta' | 'pedidos' | 'brutaAnterior' | 'variacionPct';

export default function ReportesPage() {
  const { user } = useAuthStore();
  const now = useMemo(() => new Date(), []);
  const [tipo, setTipo] = useState<Tipo>('trimestral');
  const [year, setYear] = useState(() => defaults('trimestral', now).year);
  const [n, setN]       = useState(() => defaults('trimestral', now).n);
  const [directoras, setDirectoras] = useState<DirectoraOpt[]>([]);
  const [directoraId, setDirectoraId] = useState('');
  const [data, setData] = useState<ReporteResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>('bruta');
  const [sortDesc, setSortDesc] = useState(true);
  const [search, setSearch] = useState('');
  // Filtros de la tabla por consultora (se combinan; vacio = sin filtro)
  const [fRol, setFRol] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [fVar, setFVar] = useState<'' | 'sube' | 'baja' | 'sin' | 'nueva'>('');
  const [fr, setFr] = useState({ bMin: '', bMax: '', pMin: '', pMax: '' });
  const [verMas, setVerMas] = useState(false);
  const setR = (k: 'bMin' | 'bMax' | 'pMin' | 'pMax', v: string) => setFr(p => ({ ...p, [k]: v }));
  const hayFiltros = !!(search || fRol || fStatus || fVar || Object.values(fr).some(v => v !== ''));
  const limpiarFiltros = () => { setSearch(''); setFRol(''); setFStatus(''); setFVar(''); setFr({ bMin: '', bMax: '', pMin: '', pMax: '' }); };
  // Periodo de comparacion (mismo tipo). Por defecto: el mismo periodo del año anterior.
  const [cmpSel, setCmpSel] = useState<{ key: string; year: number; n: number } | null>(null);
  const claveBase = `${tipo}-${year}-${n}`;
  const cmpYear = cmpSel && cmpSel.key === claveBase ? cmpSel.year : year - 1;
  const cmpN = cmpSel && cmpSel.key === claveBase ? cmpSel.n : n;

  const isSuper = !!user?.isSuperAdmin || user?.role === 'empleado';

  // Super Admin: lista de directoras para elegir de quien ver el reporte
  useEffect(() => {
    if (!isSuper) return;
    api.get<{ directoras: DirectoraOpt[] }>('/superadmin/directoras-arbol')
      .then(r => {
        setDirectoras(r.data.directoras);
        if (r.data.directoras.length > 0) setDirectoraId(prev => prev || r.data.directoras[0].id);
      })
      .catch(() => setError('No se pudo cargar la lista de directoras'));
  }, [isSuper]);

  useEffect(() => {
    if (isSuper && !directoraId) return; // espera a tener directora elegida
    let cancelled = false;
    setLoading(true); setError(null);
    api.get<ReporteResponse>('/reportes', {
      params: { tipo, year, n, cmpYear, cmpN, ...(isSuper ? { directoraId } : {}) },
    })
      .then(r => { if (!cancelled) setData(r.data); })
      .catch(e => { if (!cancelled) setError(e?.response?.data?.error ?? 'No se pudo cargar el reporte'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [tipo, year, n, cmpYear, cmpN, directoraId, isSuper]);

  const cambiarTipo = (t: Tipo) => {
    const d = defaults(t, now);
    setTipo(t); setYear(d.year); setN(d.n);
  };

  const { mkYear: mkNow } = mkPosicion(now);
  const yearOptions = tipo === 'mensual'
    ? Array.from({ length: 4 }, (_, i) => now.getFullYear() - i)
    : Array.from({ length: 4 }, (_, i) => mkNow - i);

  const nOptions: { value: number; label: string }[] =
    tipo === 'mensual' ? MONTHS.map((m, i) => ({ value: i + 1, label: m }))
    : tipo === 'trimestral' ? TRIM_LABELS.map((l, i) => ({ value: i + 1, label: l }))
    : tipo === 'semestral' ? SEM_LABELS.map((l, i) => ({ value: i + 1, label: l }))
    : [];

  const filas = useMemo(() => {
    if (!data) return [];
    const term = search.trim().toLowerCase();
    const n = (v: string) => (v.trim() === '' ? null : Number(v));
    const enRango = (v: number, a: string, b: string) => { const lo = n(a), hi = n(b); return (lo === null || v >= lo) && (hi === null || v <= hi); };
    const base = data.consultoras.filter(f =>
      (!term || f.name.toLowerCase().includes(term) || f.sapUserId.toLowerCase().includes(term)) &&
      (!fRol || f.role === fRol) &&
      (!fStatus || (fStatus === '__sin__' ? !f.status : f.status === fStatus)) &&
      (!fVar || (fVar === 'sube' ? (f.variacionPct ?? 0) > 0 : fVar === 'baja' ? (f.variacionPct ?? 0) < 0
        : fVar === 'sin' ? f.variacionPct === 0 : f.variacionPct === null)) &&
      enRango(f.bruta, fr.bMin, fr.bMax) && enRango(f.pedidos, fr.pMin, fr.pMax));
    const dir = sortDesc ? -1 : 1;
    return [...base].sort((a, b) => {
      if (sortKey === 'name') return a.name.localeCompare(b.name) * dir;
      const av = a[sortKey] ?? -Infinity; const bv = b[sortKey] ?? -Infinity;
      return ((av as number) - (bv as number)) * dir;
    });
  }, [data, search, fRol, fStatus, fVar, fr, sortKey, sortDesc]);
  const statusOpts = useMemo(() => [...new Set((data?.consultoras ?? []).map(f => f.status).filter((x): x is string => !!x))].sort(), [data]);

  const toggleSort = (k: SortKey) => {
    if (k === sortKey) setSortDesc(d => !d);
    else { setSortKey(k); setSortDesc(k !== 'name'); }
  };

  const exportarExcel = () => {
    if (!data) return;
    const { actual, anterior } = data.resumen;
    const resumenRows = [
      ['Reporte de producción por período'],
      ['Directora', data.directora.name],
      ['Unidad', data.directora.unitName ?? ''],
      ['Período', data.periodo.label],
      ['Desde', data.periodo.desde], ['Hasta', data.periodo.hasta],
      ['Período anterior', data.anterior.label],
      [],
      ['Concepto', 'Período actual', 'Período anterior'],
      ['Producción bruta de la unidad', actual.unidadBruta, anterior.unidadBruta],
      ['Producción neta de la unidad', actual.unidadNeta, anterior.unidadNeta],
      ['Producción bruta propia', actual.propiaBruta, anterior.propiaBruta],
      ['Producción neta propia', actual.propiaNeta, anterior.propiaNeta],
      ['Pedidos', actual.pedidos, anterior.pedidos],
      ['Consultoras activas', actual.consultorasActivas, anterior.consultorasActivas],
    ];
    const detalleRows = [
      ['Nombre', 'Código', 'Rol', 'Bruta', 'Neta', 'Pedidos', 'Bruta período anterior', 'Variación %'],
      ...filas.map(f => [
        f.esPropia ? `${f.name} (propia)` : f.name, f.sapUserId, f.role, f.bruta, f.neta, f.pedidos,
        f.brutaAnterior, f.variacionPct === null ? '' : f.variacionPct,
      ]),
    ];
    const serieRows = [
      ['Mes', 'Unidad (bruta)', 'Propia (bruta)', 'Unidad período anterior (bruta)'],
      ...data.serie.map(s => [s.mes, s.unidad, s.propia, s.unidadAnterior]),
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(resumenRows), 'Resumen');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(detalleRows), 'Por consultora');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(serieRows), 'Por mes');
    const safe = data.periodo.label.replace(/[^\w\-]+/g, '_');
    XLSX.writeFile(wb, `Reporte_${safe}.xlsx`);
  };

  const Th = ({ k, label, right = true }: { k: SortKey; label: string; right?: boolean }) => (
    <th className={`px-4 py-3 ${right ? 'text-right' : 'text-left'}`}>
      <button type="button" onClick={() => toggleSort(k)} className="inline-flex items-center gap-1 hover:text-gray-700">
        {label}
        {sortKey === k && <I icon={sortDesc ? 'fa-solid fa-caret-down' : 'fa-solid fa-caret-up'} />}
      </button>
    </th>
  );

  const r = data?.resumen;
  const totalBruta = filas.reduce((s, f) => s + f.bruta, 0);
  const totalNeta  = filas.reduce((s, f) => s + f.neta, 0);
  const totalPed   = filas.reduce((s, f) => s + f.pedidos, 0);
  const totalPrev  = filas.reduce((s, f) => s + f.brutaAnterior, 0);

  return (
    <Layout>
      <div className="p-6 max-w-7xl mx-auto space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <I icon="fa-solid fa-chart-column" className="text-pink-500" />Reportes
            </h1>
            <p className="text-sm text-gray-500 mt-0.5">
              Producción tuya y de tus consultoras por período, comparada con el período anterior.
            </p>
          </div>
          <button type="button" onClick={exportarExcel} disabled={!data || loading}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50">
            <I icon="fa-solid fa-file-excel" />Exportar a Excel
          </button>
        </div>

        {/* Controles */}
        <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
          <div className="flex gap-1 bg-gray-100 p-1 rounded-xl w-fit flex-wrap">
            {TIPOS.map(t => (
              <button key={t.key} type="button" onClick={() => cambiarTipo(t.key)}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tipo === t.key ? 'bg-white shadow text-pink-700' : 'text-gray-500 hover:text-gray-700'}`}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isSuper && (
              <select value={directoraId} onChange={e => setDirectoraId(e.target.value)}
                className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300 max-w-xs">
                {directoras.map(d => <option key={d.id} value={d.id}>{d.name}{d.unitName ? ` — ${d.unitName}` : ''}</option>)}
              </select>
            )}
            {nOptions.length > 0 && (
              <select value={n} onChange={e => setN(Number(e.target.value))}
                className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300">
                {nOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            )}
            <select value={year} onChange={e => setYear(Number(e.target.value))}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300">
              {yearOptions.map(y => <option key={y} value={y}>{tipo === 'mensual' ? y : `Año Mary Kay ${y}`}</option>)}
            </select>
            {data && (
              <span className="text-xs text-gray-500 ml-1">
                <I icon="fa-regular fa-calendar" className="mr-1" />
                {data.periodo.label} · vs {data.anterior.label}
              </span>
            )}
          </div>
        </div>

        {error && <ErrorAlert message={error} />}
        {loading && <LoadingSpinner />}

        {!loading && data && r && (
          <>
            {/* Resumen */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { label: 'Producción de la unidad', value: formatCurrency(r.actual.unidadBruta), sub: `Neta ${formatCurrency(r.actual.unidadNeta)}`, prev: formatCurrency(r.anterior.unidadBruta), pct: r.variacion.unidad },
                { label: 'Producción propia', value: formatCurrency(r.actual.propiaBruta), sub: `Neta ${formatCurrency(r.actual.propiaNeta)}`, prev: formatCurrency(r.anterior.propiaBruta), pct: r.variacion.propia },
                { label: 'Pedidos', value: r.actual.pedidos.toLocaleString(), sub: 'en el período', prev: r.anterior.pedidos.toLocaleString(), pct: r.variacion.pedidos },
                { label: 'Consultoras activas', value: `${r.actual.consultorasActivas} / ${r.actual.consultorasTotal}`, sub: 'con compras en el período', prev: `${r.anterior.consultorasActivas} / ${r.anterior.consultorasTotal}`, pct: null as number | null },
              ].map(c => (
                <div key={c.label} className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{c.label}</p>
                  <p className="text-2xl font-bold text-gray-900 mt-1">{c.value}</p>
                  <p className="text-xs text-gray-400">{c.sub}</p>
                  <div className="mt-2 pt-2 border-t border-gray-50 flex items-center justify-between text-xs text-gray-500">
                    <span>Anterior: {c.prev}</span>
                    {c.pct !== null && <Variacion pct={c.pct} />}
                  </div>
                </div>
              ))}
            </div>

            {/* Comparativo mensual: periodo actual vs periodo elegido, con la meta */}
            <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
              <p className="text-base font-bold text-gray-900">Producción mensual comparativa</p>
              <p className="text-xs text-gray-500 mt-1 mb-3">
                Compras brutas de la unidad mes a mes: el periodo que estás viendo contra el que elijas, y la meta de la unidad.
              </p>
              <div className="flex flex-wrap items-center gap-2 mb-4">
                <span className="text-xs font-semibold text-gray-500">Comparar con:</span>
                {nOptions.length > 0 && (
                  <select value={cmpN} onChange={e => setCmpSel({ key: claveBase, year: cmpYear, n: Number(e.target.value) })}
                    className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300">
                    {nOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                )}
                <select value={cmpYear} onChange={e => setCmpSel({ key: claveBase, year: Number(e.target.value), n: cmpN })}
                  className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300">
                  {Array.from(new Set([...yearOptions, cmpYear])).sort((a, b) => b - a).map(y => <option key={y} value={y}>{tipo === 'mensual' ? y : `Año Mary Kay ${y}`}</option>)}
                </select>
                <button type="button" onClick={() => setCmpSel({ key: claveBase, year: year - 1, n })} className="text-xs text-pink-600 font-semibold">Mismo periodo del año anterior</button>
              </div>
              <ResponsiveContainer width="100%" height={320}>
                <LineChart
                  data={data.serie.map(r => ({ ...r, equipo: Math.max(0, r.unidad - r.propia), metaV: r.meta ?? undefined }))}
                  margin={{ left: 8, right: 16, top: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
                  <XAxis dataKey="mes" tick={{ fontSize: 12, fill: '#6b7280' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false}
                    tickFormatter={(v: number) => v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : `${Math.round(v / 1000)}K`} />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const r = payload[0].payload as typeof data.serie[number] & { equipo: number };
                      const dif = r.unidadAnterior > 0 ? Math.round(((r.unidad - r.unidadAnterior) / r.unidadAnterior) * 100) : null;
                      return (
                        <div className="bg-white border border-gray-200 rounded-lg shadow-md px-3 py-2 text-xs space-y-0.5">
                          <p className="font-semibold text-gray-800">{r.mes}</p>
                          <p className="text-gray-900"><strong>Total unidad: {formatCurrency(r.unidad)}</strong></p>
                          <p className="text-purple-700">Directora: {formatCurrency(r.propia)}</p>
                          <p className="text-pink-700">Su equipo: {formatCurrency(r.equipo)}</p>
                          <p className="text-green-700 pt-1 border-t border-gray-100">
                            {r.mesAnterior ? `${r.mesAnterior}: ` : 'Comparación: '}{formatCurrency(r.unidadAnterior)}
                            {dif !== null ? ` (${dif >= 0 ? '+' : ''}${dif}%)` : ''}
                          </p>
                          {r.meta != null && <p className="text-amber-600">Meta: {formatCurrency(r.meta)}</p>}
                        </div>
                      );
                    }}
                  />
                  <Legend iconType="circle" wrapperStyle={{ fontSize: 13 }} />
                  <Line type="monotone" dataKey="unidadAnterior" name={data.anterior.label} stroke="#6fc98a" strokeWidth={2.5} dot={{ r: 4, fill: '#6fc98a', stroke: '#fff', strokeWidth: 2 }} />
                  <Line type="monotone" dataKey="unidad" name={data.periodo.label} stroke="#ee8b5a" strokeWidth={2.5} dot={{ r: 4, fill: '#ee8b5a', stroke: '#fff', strokeWidth: 2 }} />
                  {data.serie.some(r => r.meta != null) && (
                    <Line type="monotone" dataKey="metaV" name="Meta" stroke="#f5d061" strokeWidth={2.5} dot={{ r: 4, fill: '#f5d061', stroke: '#fff', strokeWidth: 2 }} connectNulls />
                  )}
                </LineChart>
              </ResponsiveContainer>
              <p className="text-[11px] text-gray-400 mt-2">Los meses se comparan por posición dentro del periodo (el 1.º con el 1.º, etc.).</p>
            </div>

            {/* Tabla por consultora */}
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-gray-100">
                <p className="text-sm font-semibold text-gray-800">
                  Detalle por consultora <span className="text-gray-400 font-normal">({hayFiltros && data ? `${filas.length} de ${data.consultoras.length}` : filas.length})</span>
                </p>
                <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por nombre o código…"
                  className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm w-64 focus:outline-none focus:ring-2 focus:ring-pink-300" />
              </div>
              <div className="px-4 py-3 border-b border-gray-100 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <select value={fRol} onChange={e => setFRol(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm" aria-label="Rol">
                    <option value="">Rol: todos</option>
                    <option value="consultora">Consultora</option>
                    <option value="iniciadora">Iniciadora</option>
                    <option value="diq">DEC</option>
                    <option value="directora">Directora</option>
                  </select>
                  {statusOpts.length > 0 && (
                    <select value={fStatus} onChange={e => setFStatus(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm" aria-label="Estatus SAP">
                      <option value="">Estatus SAP: todos</option>
                      {statusOpts.map(st => <option key={st} value={st}>{st}</option>)}
                      <option value="__sin__">Sin estatus</option>
                    </select>
                  )}
                  <select value={fVar} onChange={e => setFVar(e.target.value as typeof fVar)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm" aria-label="Variación">
                    <option value="">Variación: todas</option>
                    <option value="sube">Suben</option>
                    <option value="baja">Bajan</option>
                    <option value="sin">Sin cambio</option>
                    <option value="nueva">Sin período anterior</option>
                  </select>
                  <button type="button" onClick={() => setVerMas(v => !v)} className="text-sm text-pink-600 hover:underline">{verMas ? 'Menos filtros' : 'Más filtros'}</button>
                  {hayFiltros && <button type="button" onClick={limpiarFiltros} className="text-sm text-gray-500 hover:text-gray-700 underline">Borrar filtros</button>}
                </div>
                {verMas && (
                  <div className="flex flex-wrap gap-4">
                    {([['Producción bruta (RD$)', 'bMin', 'bMax'], ['Pedidos', 'pMin', 'pMax']] as const).map(([label, a, b]) => (
                      <div key={a}>
                        <p className="text-xs text-gray-500 mb-1">{label}</p>
                        <div className="flex items-center gap-1.5">
                          <input type="number" min={0} placeholder="Mín" value={fr[a]} onChange={e => setR(a, e.target.value)} className="w-28 border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
                          <span className="text-gray-300">–</span>
                          <input type="number" min={0} placeholder="Máx" value={fr[b]} onChange={e => setR(b, e.target.value)} className="w-28 border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {hayFiltros && <p className="text-[11px] text-gray-400">Los totales de abajo y el Excel exportado reflejan solo lo filtrado.</p>}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
                    <tr>
                      <Th k="name" label="Nombre" right={false} />
                      <Th k="bruta" label="Bruta" />
                      <Th k="neta" label="Neta" />
                      <Th k="pedidos" label="Pedidos" />
                      <Th k="brutaAnterior" label="Anterior" />
                      <Th k="variacionPct" label="Variación" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filas.map(f => (
                      <tr key={f.id} className={`hover:bg-gray-50 ${f.bruta === 0 ? 'opacity-50' : ''}`}>
                        <td className="px-4 py-3">
                          <p className="font-medium text-gray-900">
                            <PersonaLink sapUserId={f.sapUserId} name={f.name} />
                            {f.esPropia && <span className="ml-2 text-[10px] font-semibold bg-pink-100 text-pink-700 px-2 py-0.5 rounded-full">Propia</span>}
                          </p>
                          <p className="text-[11px] text-gray-400">{f.sapUserId}</p>
                        </td>
                        <td className="px-4 py-3 text-right text-gray-800 font-medium">{formatCurrency(f.bruta)}</td>
                        <td className="px-4 py-3 text-right text-gray-600">{formatCurrency(f.neta)}</td>
                        <td className="px-4 py-3 text-right text-gray-600">{f.pedidos}</td>
                        <td className="px-4 py-3 text-right text-gray-500">{formatCurrency(f.brutaAnterior)}</td>
                        <td className="px-4 py-3 text-right"><Variacion pct={f.variacionPct} /></td>
                      </tr>
                    ))}
                    {filas.length === 0 && (
                      <tr><td colSpan={6} className="px-4 py-10 text-center text-gray-400">Sin resultados{hayFiltros ? ' con esos filtros' : ''}. {hayFiltros && <button type="button" onClick={limpiarFiltros} className="text-pink-600 hover:underline">Borrar filtros</button>}</td></tr>
                    )}
                  </tbody>
                  <tfoot className="bg-pink-50">
                    <tr>
                      <td className="px-4 py-3 font-bold text-pink-800">TOTAL</td>
                      <td className="px-4 py-3 text-right font-bold text-pink-800">{formatCurrency(totalBruta)}</td>
                      <td className="px-4 py-3 text-right font-bold text-pink-800">{formatCurrency(totalNeta)}</td>
                      <td className="px-4 py-3 text-right font-bold text-pink-800">{totalPed}</td>
                      <td className="px-4 py-3 text-right font-bold text-pink-800">{formatCurrency(totalPrev)}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}
