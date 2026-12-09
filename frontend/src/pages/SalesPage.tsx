import { useEffect, useState, useCallback } from 'react';
import { Layout } from '../components/Layout/Layout';
import { LoadingSpinner } from '../components/Common/LoadingSpinner';
import { ErrorAlert } from '../components/Common/ErrorAlert';
import { useAuthStore } from '../store/authStore';
import api from '../utils/api';
import { Sale, PaginatedResponse } from '../types';
import { formatCurrency, formatDate } from '../utils/formatters';

// ─── Tipos reporte SuperAdmin ─────────────────────────────────────────────────

interface PersonaRow {
  sapUserId: string; nombre: string; rol: string;
  unidad: string; directora: string;
  totalBruta: number; totalNeta: number; pedidos: number; promedio: number;
  directoraId?: string | null; iniciadoraId?: string | null; iniciadoraNombre?: string | null; status?: string | null;
}
interface UnidadRow {
  unidad: string; directora: string; miembros: number;
  totalBruta: number; totalNeta: number; pedidos: number; rate: number; comision: number;
}
interface ReportResponse {
  startDate: string; endDate: string; totalRegistros: number;
  porPersona: PersonaRow[]; porUnidad: UnidadRow[];
}
interface UnidadOption { id: string; nombre: string; unidad: string; }

function fmtDOP(n: number) {
  return new Intl.NumberFormat('es-DO', { style: 'currency', currency: 'DOP', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}

// ─── Vista Ventas SuperAdmin ──────────────────────────────────────────────────

function SuperAdminSalesView() {
  const now = new Date();
  const defaultStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const defaultEnd   = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().slice(0, 10);

  const [startDate, setStartDate] = useState(defaultStart);
  const [endDate,   setEndDate]   = useState(defaultEnd);
  const [unitId,    setUnitId]    = useState('');
  const [tab,       setTab]       = useState<'persona' | 'unidad'>('persona');
  const [data,      setData]      = useState<ReportResponse | null>(null);
  const [unidades,  setUnidades]  = useState<UnidadOption[]>([]);
  const [loading,   setLoading]   = useState(false);
  const [error,     setError]     = useState<string | null>(null);

  // Filtros de la tabla (del lado del cliente; todos se combinan). Vacio = sin filtro.
  const [q, setQ] = useState('');
  const [fRol, setFRol] = useState('');
  const [fIni, setFIni] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [fr, setFr] = useState({ bMin: '', bMax: '', pMin: '', pMax: '' });
  const setR = (k: keyof typeof fr, v: string) => setFr(p => ({ ...p, [k]: v }));
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const hayFiltros = !!(q || fRol || fIni || fStatus || Object.values(fr).some(v => v !== ''));
  const limpiarTabla = () => { setQ(''); setFRol(''); setFIni(''); setFStatus(''); setFr({ bMin: '', bMax: '', pMin: '', pMax: '' }); };
  const enRango = (v: number, a: string, b: string) => { const lo = num(a), hi = num(b); return (lo === null || v >= lo) && (hi === null || v <= hi); };

  // Cargar lista de unidades para el filtro
  useEffect(() => {
    api.get<{ unidades: { directoraId: string; nombre: string; unidad: string }[] }>(
      '/superadmin/overview', { params: { month: now.getMonth() + 1, year: now.getFullYear() } }
    ).then(r => setUnidades(r.data.unidades.map(u => ({ id: u.directoraId, nombre: u.nombre, unidad: u.unidad }))));
  }, []);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await api.get<ReportResponse>('/superadmin/sales-report', {
        params: { startDate, endDate, ...(unitId ? { unitId } : {}) },
      });
      setData(r.data);
    } catch {
      setError('Error cargando el reporte.');
    } finally { setLoading(false); }
  }, [startDate, endDate, unitId]);

  useEffect(() => { fetchReport(); }, [fetchReport]);

  const ql = q.trim().toLowerCase();
  const personas = (data?.porPersona ?? []).filter(r =>
    (!ql || r.nombre.toLowerCase().includes(ql) || r.sapUserId.toLowerCase().includes(ql) || r.unidad.toLowerCase().includes(ql)) &&
    (!fRol || r.rol === fRol) &&
    (!fIni || r.iniciadoraId === fIni) &&
    (!fStatus || (fStatus === '__sin__' ? !r.status : r.status === fStatus)) &&
    enRango(r.totalBruta, fr.bMin, fr.bMax) && enRango(r.pedidos, fr.pMin, fr.pMax));
  const unidadesF = (data?.porUnidad ?? []).filter(r =>
    (!ql || r.unidad.toLowerCase().includes(ql) || r.directora.toLowerCase().includes(ql)) &&
    enRango(r.totalBruta, fr.bMin, fr.bMax) && enRango(r.pedidos, fr.pMin, fr.pMax));
  const iniOpts = [...new Map((data?.porPersona ?? []).filter(r => r.iniciadoraId).map(r => [r.iniciadoraId as string, r.iniciadoraNombre ?? ''])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]));
  const statusOpts = [...new Set((data?.porPersona ?? []).map(r => r.status).filter((x): x is string => !!x))].sort();
  // Totales: siguen a los filtros de la tabla
  const totalBruta = personas.reduce((s, r) => s + r.totalBruta, 0);
  const totalPedidos = personas.reduce((s, r) => s + r.pedidos, 0);

  return (
    <Layout>
      <div className="flex flex-col min-h-screen">
        {/* Header */}
        <div className="bg-white border-b border-gray-200 px-6 py-4">
          <h2 className="text-lg font-bold text-gray-800">Compras y Producción</h2>
          <p className="text-xs text-gray-500">Reporte global — exportable a Excel</p>
        </div>

        <div className="flex-1 p-6 space-y-4 max-w-7xl mx-auto w-full">
          {error && <ErrorAlert message={error} />}

          {/* Filtros */}
          <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap gap-3 items-end">
            <div>
              <label className="block text-xs text-gray-500 mb-1">Desde</label>
              <input type="date" value={startDate}
                onChange={e => setStartDate(e.target.value)}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300" />
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Hasta</label>
              <input type="date" value={endDate}
                onChange={e => setEndDate(e.target.value)}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300" />
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Unidad</label>
              <select value={unitId} onChange={e => setUnitId(e.target.value)}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300">
                <option value="">Todas las unidades</option>
                {unidades.map(u => <option key={u.id} value={u.id}>{u.unidad}</option>)}
              </select>
            </div>
            <button onClick={() => { setStartDate(defaultStart); setEndDate(defaultEnd); setUnitId(''); }}
              className="text-sm text-gray-400 hover:text-gray-600 underline self-end pb-2">
              Limpiar
            </button>

            {/* Totales rápidos */}
            {data && (
              <div className="ml-auto flex gap-5 items-center">
                <div className="text-right">
                  <p className="text-xs text-gray-400">Producción Bruta</p>
                  <p className="text-lg font-bold text-pink-600">{fmtDOP(totalBruta)}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-gray-400">Pedidos</p>
                  <p className="text-lg font-bold text-gray-700">{totalPedidos}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-gray-400">Personas</p>
                  <p className="text-lg font-bold text-gray-700">{personas.length}</p>
                </div>
              </div>
            )}
          </div>

          {/* Tabs */}
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex gap-1 bg-gray-100 p-1 rounded-xl">
              {([['persona', '👤 Por Persona'], ['unidad', '🏢 Por Unidad']] as const).map(([key, label]) => (
                <button key={key} onClick={() => setTab(key)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tab === key ? 'bg-white shadow text-pink-700' : 'text-gray-500 hover:text-gray-700'}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Filtros de la tabla */}
          <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap items-end gap-3">
            <input type="text" value={q} onChange={e => setQ(e.target.value)}
              placeholder={tab === 'persona' ? 'Buscar nombre, código o unidad...' : 'Buscar unidad o directora...'}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm w-full sm:w-64" />
            {tab === 'persona' && (
              <>
                <select value={fRol} onChange={e => setFRol(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-2 text-sm" aria-label="Rol">
                  <option value="">Rol: todos</option>
                  <option value="directora">Directora</option>
                  <option value="consultora">Consultora</option>
                  <option value="iniciadora">Iniciadora</option>
                  <option value="diq">DEC</option>
                </select>
                <select value={fIni} onChange={e => setFIni(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-2 text-sm max-w-[220px]" aria-label="Iniciadora">
                  <option value="">Iniciadora: todas</option>
                  {iniOpts.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
                </select>
                <select value={fStatus} onChange={e => setFStatus(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-2 text-sm" aria-label="Estatus SAP">
                  <option value="">Estatus SAP: todos</option>
                  {statusOpts.map(st => <option key={st} value={st}>{st}</option>)}
                  <option value="__sin__">Sin estatus</option>
                </select>
              </>
            )}
            <div>
              <p className="text-xs text-gray-400 mb-1">Compra bruta (RD$)</p>
              <div className="flex items-center gap-1">
                <input type="number" min={0} placeholder="Mín" value={fr.bMin} onChange={e => setR('bMin', e.target.value)} className="w-28 border border-gray-300 rounded-lg px-2 py-2 text-sm" />
                <span className="text-gray-300">–</span>
                <input type="number" min={0} placeholder="Máx" value={fr.bMax} onChange={e => setR('bMax', e.target.value)} className="w-28 border border-gray-300 rounded-lg px-2 py-2 text-sm" />
              </div>
            </div>
            <div>
              <p className="text-xs text-gray-400 mb-1">Pedidos</p>
              <div className="flex items-center gap-1">
                <input type="number" min={0} placeholder="Mín" value={fr.pMin} onChange={e => setR('pMin', e.target.value)} className="w-20 border border-gray-300 rounded-lg px-2 py-2 text-sm" />
                <span className="text-gray-300">–</span>
                <input type="number" min={0} placeholder="Máx" value={fr.pMax} onChange={e => setR('pMax', e.target.value)} className="w-20 border border-gray-300 rounded-lg px-2 py-2 text-sm" />
              </div>
            </div>
            {hayFiltros && <button type="button" onClick={limpiarTabla} className="text-sm text-gray-500 hover:text-gray-700 underline pb-2">Borrar filtros</button>}
          </div>

          {/* Tabla Por Persona */}
          {loading && <LoadingSpinner message="Cargando reporte..." />}

          {!loading && data && tab === 'persona' && (
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between">
                <p className="text-sm font-semibold text-gray-700">
                  {personas.length} personas{hayFiltros ? ` (de ${data.porPersona.length})` : ''} · {data.startDate} → {data.endDate}
                </p>
                <p className="text-xs text-gray-400">Ordenado por venta bruta desc</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
                    <tr>
                      <th className="px-4 py-3 text-center w-10">#</th>
                      <th className="px-4 py-3 text-left">Nombre</th>
                      <th className="px-4 py-3 text-left">Unidad</th>
                      <th className="px-4 py-3 text-center">Rol</th>
                      <th className="px-4 py-3 text-right">Venta Bruta</th>
                      <th className="px-4 py-3 text-right">Venta Neta</th>
                      <th className="px-4 py-3 text-right">Pedidos</th>
                      <th className="px-4 py-3 text-right">Promedio</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {personas.map((r, i) => (
                      <tr key={r.sapUserId} className={`hover:bg-gray-50 ${r.totalBruta === 0 ? 'opacity-40' : ''}`}>
                        <td className="px-4 py-3 text-center text-xs text-gray-400">{i + 1}</td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-gray-900">{r.nombre}</p>
                          <p className="text-xs text-gray-400">{r.sapUserId}</p>
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-500">{r.unidad}</td>
                        <td className="px-4 py-3 text-center">
                          <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${r.rol === 'directora' ? 'bg-purple-100 text-purple-700' : 'bg-gray-100 text-gray-500'}`}>
                            {r.rol}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-gray-800">{r.totalBruta > 0 ? fmtDOP(r.totalBruta) : '—'}</td>
                        <td className="px-4 py-3 text-right text-gray-600">{r.totalNeta > 0 ? fmtDOP(r.totalNeta) : '—'}</td>
                        <td className="px-4 py-3 text-right text-gray-600">{r.pedidos}</td>
                        <td className="px-4 py-3 text-right text-gray-400 text-xs">{r.promedio > 0 ? fmtDOP(r.promedio) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                  {personas.length === 0 && <tbody><tr><td colSpan={8} className="text-center text-gray-400 py-10">Sin resultados con esos filtros.</td></tr></tbody>}
                  <tfoot className="bg-pink-50">
                    <tr>
                      <td colSpan={4} className="px-4 py-3 font-bold text-pink-800 text-sm">TOTAL</td>
                      <td className="px-4 py-3 text-right font-bold text-pink-800">{fmtDOP(totalBruta)}</td>
                      <td className="px-4 py-3 text-right font-bold text-pink-800">{fmtDOP(totalBruta / 1.18)}</td>
                      <td className="px-4 py-3 text-right font-bold text-pink-800">{totalPedidos}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* Tabla Por Unidad */}
          {!loading && data && tab === 'unidad' && (
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between">
                <p className="text-sm font-semibold text-gray-700">
                  {unidadesF.length} unidades{hayFiltros ? ` (de ${data.porUnidad.length})` : ''} · {data.startDate} → {data.endDate}
                </p>
                <p className="text-xs text-gray-400">Ordenado por venta bruta desc</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
                    <tr>
                      <th className="px-4 py-3 text-center w-10">#</th>
                      <th className="px-4 py-3 text-left">Unidad</th>
                      <th className="px-4 py-3 text-left">Directora</th>
                      <th className="px-4 py-3 text-right">Miembros</th>
                      <th className="px-4 py-3 text-right">Venta Bruta</th>
                      <th className="px-4 py-3 text-right">Venta Neta</th>
                      <th className="px-4 py-3 text-right">Pedidos</th>
                      <th className="px-4 py-3 text-center">Tasa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {unidadesF.map((r, i) => (
                      <tr key={r.unidad} className={`hover:bg-gray-50 ${r.totalBruta === 0 ? 'opacity-40' : ''}`}>
                        <td className="px-4 py-3 text-center">
                          {i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : <span className="text-xs text-gray-400">{i + 1}</span>}
                        </td>
                        <td className="px-4 py-3 font-medium text-gray-900">{r.unidad}</td>
                        <td className="px-4 py-3 text-xs text-gray-500">{r.directora}</td>
                        <td className="px-4 py-3 text-right text-gray-600">{r.miembros}</td>
                        <td className="px-4 py-3 text-right font-semibold text-gray-800">{r.totalBruta > 0 ? fmtDOP(r.totalBruta) : '—'}</td>
                        <td className="px-4 py-3 text-right text-gray-600">{r.totalNeta > 0 ? fmtDOP(r.totalNeta) : '—'}</td>
                        <td className="px-4 py-3 text-right text-gray-600">{r.pedidos}</td>
                        <td className="px-4 py-3 text-center">
                          <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${
                            r.rate >= 0.14 ? 'bg-purple-100 text-purple-700' :
                            r.rate >= 0.08 ? 'bg-green-100 text-green-700' :
                            r.rate >= 0.06 ? 'bg-blue-100 text-blue-700' :
                            'bg-gray-100 text-gray-400'
                          }`}>{r.rate > 0 ? `${(r.rate * 100).toFixed(0)}%` : '—'}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-pink-50">
                    <tr>
                      <td colSpan={4} className="px-4 py-3 font-bold text-pink-800 text-sm">TOTAL</td>
                      <td className="px-4 py-3 text-right font-bold text-pink-800">{fmtDOP(unidadesF.reduce((s, r) => s + r.totalBruta, 0))}</td>
                      <td className="px-4 py-3 text-right font-bold text-pink-800">{fmtDOP(unidadesF.reduce((s, r) => s + r.totalNeta, 0))}</td>
                      <td className="px-4 py-3 text-right font-bold text-pink-800">{unidadesF.reduce((s, r) => s + r.pedidos, 0)}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}

const statusLabel: Record<string, { label: string; color: string }> = {
  completed: { label: 'Completada', color: 'text-green-700 bg-green-50' },
  pending: { label: 'Pendiente', color: 'text-yellow-700 bg-yellow-50' },
  cancelled: { label: 'Cancelada', color: 'text-red-700 bg-red-50' },
};

export function SalesPage() {
  const { user } = useAuthStore();

  // SuperAdmin tiene su propia vista de reporte
  if (user?.isSuperAdmin || user?.role === 'empleado') return <SuperAdminSalesView />;
  const [sales, setSales] = useState<Sale[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [status, setStatus] = useState('');
  const [orden, setOrden] = useState('');
  const [ordenQ, setOrdenQ] = useState('');
  const [minMonto, setMinMonto] = useState('');
  const [maxMonto, setMaxMonto] = useState('');
  const [totalFiltrado, setTotalFiltrado] = useState(0);
  const [page, setPage] = useState(1);
  const limit = 20;

  // Pequena espera al escribir para no consultar en cada tecla
  useEffect(() => { const t = setTimeout(() => { setOrdenQ(orden.trim()); setPage(1); }, 350); return () => clearTimeout(t); }, [orden]);
  useEffect(() => { fetchSales(); }, [page, startDate, endDate, status, ordenQ, minMonto, maxMonto]);

  const fetchSales = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (startDate) params.append('startDate', startDate);
      if (endDate) params.append('endDate', endDate);
      if (status) params.append('status', status);
      if (ordenQ) params.append('q', ordenQ);
      if (minMonto) params.append('minAmount', minMonto);
      if (maxMonto) params.append('maxAmount', maxMonto);

      const { data } = await api.get<PaginatedResponse<Sale>>(`/sales?${params}`);
      setSales(data.data);
      setTotal(data.total);
      setTotalFiltrado(data.totalAmount ?? 0);
    } catch {
      setError('Error cargando compras.');
    } finally {
      setIsLoading(false);
    }
  };

  const totalPages = Math.ceil(total / limit);
  const hayFiltros = !!(startDate || endDate || status || ordenQ || minMonto || maxMonto);

  return (
    <Layout>
      <div className="flex flex-col min-h-screen">
        {/* Header */}
        <div className="bg-white border-b border-gray-200 px-6 py-3">
          <h2 className="text-lg font-bold text-gray-800">Compras y Producción</h2>
          <p className="text-xs text-gray-500">Historial de compras de {user?.name}</p>
        </div>

        <div className="flex-1 p-6 space-y-4 max-w-7xl mx-auto w-full">
          {error && <ErrorAlert message={error} />}

          {/* Filtros */}
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 flex flex-wrap gap-3 items-end">
            <div>
              <label className="block text-xs text-gray-500 mb-1">Desde</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => { setStartDate(e.target.value); setPage(1); }}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-pink-300"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Hasta</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => { setEndDate(e.target.value); setPage(1); }}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-pink-300"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Estado</label>
              <select
                value={status}
                onChange={(e) => { setStatus(e.target.value); setPage(1); }}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-pink-300"
              >
                <option value="">Todos</option>
                <option value="completed">Completadas</option>
                <option value="pending">Pendientes</option>
                <option value="cancelled">Canceladas</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">N.º de orden</label>
              <input type="text" value={orden} onChange={(e) => setOrden(e.target.value)} placeholder="Buscar orden..."
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm w-36 focus:outline-none focus:ring-1 focus:ring-pink-300" />
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Monto (RD$)</label>
              <div className="flex items-center gap-1">
                <input type="number" min={0} placeholder="Mín" value={minMonto} onChange={(e) => { setMinMonto(e.target.value); setPage(1); }}
                  className="border border-gray-200 rounded-lg px-2 py-2 text-sm w-24" />
                <span className="text-gray-300">–</span>
                <input type="number" min={0} placeholder="Máx" value={maxMonto} onChange={(e) => { setMaxMonto(e.target.value); setPage(1); }}
                  className="border border-gray-200 rounded-lg px-2 py-2 text-sm w-24" />
              </div>
            </div>
            <button
              onClick={() => { setStartDate(''); setEndDate(''); setStatus(''); setOrden(''); setOrdenQ(''); setMinMonto(''); setMaxMonto(''); setPage(1); }}
              className="text-sm text-gray-400 hover:text-gray-600 underline"
            >
              Limpiar filtros
            </button>

            {/* Resumen rápido */}
            <div className="ml-auto flex gap-4">
              <div className="text-right">
                <p className="text-xs text-gray-500">{hayFiltros ? 'Total de lo filtrado' : 'Total compras'}</p>
                <p className="text-base font-bold text-pink-600">{formatCurrency(totalFiltrado)}</p>
              </div>
              <div className="text-right">
                <p className="text-xs text-gray-500">Registros</p>
                <p className="text-base font-bold text-gray-700">{total}</p>
              </div>
            </div>
          </div>

          {/* Tabla */}
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            {isLoading ? (
              <div className="flex items-center justify-center py-16 text-gray-400">
                <LoadingSpinner message="Cargando compras..." />
              </div>
            ) : sales.length === 0 ? (
              <div className="flex items-center justify-center py-16 text-gray-400">
                {hayFiltros ? 'No hay compras con esos filtros.' : 'No hay compras en el período seleccionado'}
              </div>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wide border-b border-gray-100">
                    <th className="text-left px-5 py-3">Orden SAP</th>
                    <th className="text-left px-5 py-3">Fecha</th>
                    <th className="text-right px-5 py-3">Monto</th>
                    <th className="text-center px-5 py-3">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {sales.map((sale) => {
                    const st = statusLabel[sale.status] || { label: sale.status, color: '' };
                    return (
                      <tr key={sale.id} className="hover:bg-gray-50 transition-colors">
                        <td className="px-5 py-3 font-mono text-gray-600 text-xs">
                          {sale.sapOrderId}
                          {sale.isManualInvoice && (
                            <span className="ml-2 inline-block px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-sky-100 text-sky-700 font-sans">
                              Factura manual
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3 text-gray-600">{formatDate(sale.saleDate)}</td>
                        <td className="px-5 py-3 text-right font-semibold text-gray-800">{formatCurrency(sale.amount)}</td>
                        <td className="px-5 py-3 text-center">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold ${st.color}`}>
                            {st.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            )}
          </div>

          {/* Paginación */}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2">
              <button
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
                className="px-3 py-1.5 text-sm border border-gray-200 rounded-lg disabled:opacity-40 hover:bg-gray-50"
              >
                ← Anterior
              </button>
              <span className="text-sm text-gray-600">
                Página {page} de {totalPages}
              </span>
              <button
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="px-3 py-1.5 text-sm border border-gray-200 rounded-lg disabled:opacity-40 hover:bg-gray-50"
              >
                Siguiente →
              </button>
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
