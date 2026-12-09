import { useEffect, useState } from 'react';
import { Layout } from '../components/Layout/Layout';
import { SalesDetailModal } from '../components/Sales/SalesDetailModal';
import { LoadingSpinner } from '../components/Common/LoadingSpinner';
import { ErrorAlert } from '../components/Common/ErrorAlert';
import { StatusBadge, STATUS_BADGE_ENABLED } from '../components/Common/StatusBadge';
import { PersonaLink } from '../components/Common/PersonaLink';
import api from '../utils/api';
import { rangoPeriodo } from '../utils/periodos';
import { SubordinateData } from '../types';
import { formatCurrency, formatPercent } from '../utils/formatters';

type SortKey = 'name' | 'totalSales' | 'achievementPercent';

// Contenido sin Layout para poder incrustarlo en Compras y Produccion (vista de grupo).
export function ConsultorasContenido({ embebido = false }: { embebido?: boolean }) {
  const [consultoras, setConsultoras] = useState<SubordinateData[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('totalSales');
  const [sortAsc, setSortAsc] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  const now = new Date();
  // Año Mary Kay: diciembre pertenece al año siguiente
  const mkYearNow = now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
  const mkQNow = (() => { const m = now.getMonth(); return m === 11 || m <= 1 ? 1 : m <= 4 ? 2 : m <= 7 ? 3 : 4; })();
  const [tipo, setTipo] = useState<'mensual' | 'trimestral' | 'semestral'>('mensual');
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [n, setN] = useState(mkQNow);
  const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
  const Q_LABEL = ['T1 (Dic - Feb)', 'T2 (Mar - May)', 'T3 (Jun - Ago)', 'T4 (Sep - Nov)'];
  const S_LABEL = ['S1 (Dic - May)', 'S2 (Jun - Nov)'];
  const cambiarTipo = (t: 'mensual' | 'trimestral' | 'semestral') => {
    setTipo(t);
    if (t === 'mensual') { setMonth(now.getMonth() + 1); setYear(now.getFullYear()); }
    else { setYear(mkYearNow); setN(t === 'trimestral' ? mkQNow : (mkQNow <= 2 ? 1 : 2)); }
  };
  const periodoLabel = tipo === 'mensual' ? `${MESES[month - 1]} ${year}`
    : tipo === 'trimestral' ? `${Q_LABEL[n - 1]} ${year}` : `${S_LABEL[n - 1]} ${year}`;

  useEffect(() => { fetchConsultoras(); }, [tipo, month, year, n]);

  const fetchConsultoras = async () => {
    setIsLoading(true);
    setError(null);
    try {
      // limit alto a proposito -- ver comentario en DashboardPage.tsx (bug real
      // 25-ago-2026: limit=100 truncaba silenciosamente unidades con mas de 100
      // consultoras, ej. caso Lucero/Carmen Santiago con 146 subordinadas).
      const { data } = await api.get<{ data: SubordinateData[] }>(
        `/dashboard/subordinates?month=${month}&year=${year}&limit=1000` + (tipo !== 'mensual' ? `&tipo=${tipo}&n=${n}` : '')
      );
      setConsultoras(data.data);
    } catch {
      setError('Error cargando consultoras.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc(!sortAsc);
    else { setSortKey(key); setSortAsc(false); }
  };

  // Filtros (todos se combinan entre si). Vacio = sin filtro.
  const [fEstado, setFEstado] = useState<'' | 'alcanzada' | 'progreso' | 'bajo'>('');
  const [fStatus, setFStatus] = useState('');
  const [fr, setFr] = useState({ comprasMin: '', comprasMax: '', metaMin: '', metaMax: '', avanceMin: '', avanceMax: '', pedMin: '', pedMax: '' });
  const [verMas, setVerMas] = useState(false);
  const setR = (k: keyof typeof fr, v: string) => setFr(prev => ({ ...prev, [k]: v }));
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const hayFiltros = !!(search || fEstado || fStatus || Object.values(fr).some(v => v !== ''));
  const limpiarFiltros = () => {
    setSearch(''); setFEstado(''); setFStatus('');
    setFr({ comprasMin: '', comprasMax: '', metaMin: '', metaMax: '', avanceMin: '', avanceMax: '', pedMin: '', pedMax: '' });
  };
  const statusOpciones = [...new Set(consultoras.map(c => c.status).filter((x): x is string => !!x))].sort();
  const enRango = (v: number, min: string, max: string) => {
    const a = num(min), b = num(max);
    return (a === null || v >= a) && (b === null || v <= b);
  };
  const filtradas = consultoras.filter((c) => {
    if (!c.name.toLowerCase().includes(search.toLowerCase())) return false;
    if (fEstado === 'alcanzada' && c.achievementPercent < 100) return false;
    if (fEstado === 'progreso' && !(c.achievementPercent >= 70 && c.achievementPercent < 100)) return false;
    if (fEstado === 'bajo' && c.achievementPercent >= 70) return false;
    if (fStatus === '__sin__' ? !!c.status : (fStatus && c.status !== fStatus)) return false;
    return enRango(c.totalSales, fr.comprasMin, fr.comprasMax) && enRango(c.targetAmount, fr.metaMin, fr.metaMax)
      && enRango(c.achievementPercent, fr.avanceMin, fr.avanceMax) && enRango(c.salesCount, fr.pedMin, fr.pedMax);
  });

  const sorted = [...filtradas]
    .sort((a, b) => {
      const val = sortAsc ? 1 : -1;
      if (sortKey === 'name') return a.name.localeCompare(b.name) * val;
      return (a[sortKey] - b[sortKey]) * val;
    });

  const getStatusInfo = (pct: number) => {
    if (pct >= 100) return { label: '✓ Meta alcanzada', bg: 'bg-green-50', text: 'text-green-700', bar: '#16a34a' };
    if (pct >= 70) return { label: 'En progreso', bg: 'bg-yellow-50', text: 'text-yellow-700', bar: '#db2777' };
    return { label: 'Bajo meta', bg: 'bg-red-50', text: 'text-red-600', bar: '#f59e0b' };
  };

  // Resumen general
  // Los indicadores siguen a los filtros aplicados
  const totalVentas = filtradas.reduce((s, c) => s + c.totalSales, 0);
  const metaCumplida = filtradas.filter((c) => c.achievementPercent >= 100).length;
  const enProgreso = filtradas.filter((c) => c.achievementPercent >= 70 && c.achievementPercent < 100).length;
  const bajoMeta = filtradas.filter((c) => c.achievementPercent < 70).length;

  if (isLoading) return <LoadingSpinner message="Cargando consultoras..." />;

  return (
    <>
      <div className="flex flex-col">
        <div className={`${embebido ? '' : 'bg-white border-b border-gray-200 px-6 py-3'}`}>
          {!embebido && <h2 className="text-lg font-bold text-gray-800">Consultoras</h2>}
          <p className="text-xs text-gray-500">Desempeño individual de tu unidad — {periodoLabel}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-gray-200 overflow-hidden text-sm">
              {(['mensual', 'trimestral', 'semestral'] as const).map(t => (
                <button key={t} type="button" onClick={() => cambiarTipo(t)}
                  className={`px-3 py-1.5 ${tipo === t ? 'bg-pink-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                  {t === 'mensual' ? 'Mes' : t === 'trimestral' ? 'Trimestre' : 'Semestre'}
                </button>
              ))}
            </div>
            {tipo === 'mensual' ? (
              <>
                <select value={month} onChange={e => setMonth(Number(e.target.value))} className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm">
                  {MESES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                </select>
                <select value={year} onChange={e => setYear(Number(e.target.value))} className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm">
                  {[0, 1, 2].map(k => { const y = now.getFullYear() - k; return <option key={y} value={y}>{y}</option>; })}
                </select>
              </>
            ) : (
              <>
                <select value={n} onChange={e => setN(Number(e.target.value))} className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm">
                  {(tipo === 'trimestral' ? Q_LABEL : S_LABEL).map((l, i) => <option key={l} value={i + 1}>{l}</option>)}
                </select>
                <select value={year} onChange={e => setYear(Number(e.target.value))} className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm">
                  {[0, 1, 2].map(k => { const y = mkYearNow - k; return <option key={y} value={y}>Año MK {y}</option>; })}
                </select>
              </>
            )}
          </div>
        </div>

        <div className="flex-1 p-6 space-y-5 max-w-6xl mx-auto w-full">
          {error && <ErrorAlert message={error} />}

          {/* Resumen cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 text-center">
              <p className="text-2xl font-bold text-gray-800">{filtradas.length}</p>
              <p className="text-xs text-gray-500 mt-1">{hayFiltros ? `Consultoras filtradas (de ${consultoras.length})` : 'Total consultoras'}</p>
            </div>
            <div className="bg-green-50 rounded-xl border border-green-100 p-4 text-center">
              <p className="text-2xl font-bold text-green-700">{metaCumplida}</p>
              <p className="text-xs text-green-600 mt-1">Meta alcanzada</p>
            </div>
            <div className="bg-yellow-50 rounded-xl border border-yellow-100 p-4 text-center">
              <p className="text-2xl font-bold text-yellow-700">{enProgreso}</p>
              <p className="text-xs text-yellow-600 mt-1">En progreso</p>
            </div>
            <div className="bg-red-50 rounded-xl border border-red-100 p-4 text-center">
              <p className="text-2xl font-bold text-red-600">{bajoMeta}</p>
              <p className="text-xs text-red-500 mt-1">Bajo meta</p>
            </div>
          </div>

          {/* Producción total */}
          <div className="bg-pink-50 border border-pink-100 rounded-xl p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-pink-600 font-medium uppercase tracking-wide">{hayFiltros ? 'Producción de la selección' : 'Producción total del grupo'}</p>
              <p className="text-2xl font-bold text-pink-700 mt-0.5">{formatCurrency(totalVentas)}</p>
            </div>
            <i className="fa-solid fa-chart-simple fa-2x text-pink-300" aria-hidden="true" />
          </div>

          {/* Filtro y tabla */}
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 space-y-3">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <input
                  type="text"
                  placeholder="Buscar consultora..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-pink-300 w-full sm:w-64"
                />
                <select value={fEstado} onChange={e => setFEstado(e.target.value as typeof fEstado)} className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm" aria-label="Estado">
                  <option value="">Estado: todos</option>
                  <option value="alcanzada">Meta alcanzada</option>
                  <option value="progreso">En progreso</option>
                  <option value="bajo">Bajo meta</option>
                </select>
                {STATUS_BADGE_ENABLED && (
                  <select value={fStatus} onChange={e => setFStatus(e.target.value)} className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm" aria-label="Estatus SAP">
                    <option value="">Estatus SAP: todos</option>
                    {statusOpciones.map(st => <option key={st} value={st}>{st}</option>)}
                    <option value="__sin__">Sin estatus</option>
                  </select>
                )}
                <button type="button" onClick={() => setVerMas(v => !v)} className="text-sm text-pink-600 hover:underline">
                  {verMas ? 'Menos filtros' : 'Más filtros (compras, meta, avance, pedidos)'}
                </button>
                {hayFiltros && <button type="button" onClick={limpiarFiltros} className="text-sm text-gray-500 hover:text-gray-700 underline">Borrar filtros</button>}
                <p className="text-xs text-gray-400 ml-auto">{sorted.length} consultoras</p>
              </div>
              {verMas && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {([
                    ['Compras (RD$)', 'comprasMin', 'comprasMax'],
                    ['Meta (RD$)', 'metaMin', 'metaMax'],
                    ['Avance (%)', 'avanceMin', 'avanceMax'],
                    ['Pedidos', 'pedMin', 'pedMax'],
                  ] as const).map(([label, a, b]) => (
                    <div key={a}>
                      <p className="text-xs text-gray-500 mb-1">{label}</p>
                      <div className="flex items-center gap-1.5">
                        <input type="number" min={0} placeholder="Mín" value={fr[a]} onChange={e => setR(a, e.target.value)} className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-sm" />
                        <span className="text-gray-300">–</span>
                        <input type="number" min={0} placeholder="Máx" value={fr[b]} onChange={e => setR(b, e.target.value)} className="w-full border border-gray-200 rounded-lg px-2 py-1.5 text-sm" />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {sorted.length === 0 ? (
              <div className="py-12 text-center text-gray-400">
                No se encontraron consultoras con esos filtros.
                {hayFiltros && <div><button type="button" onClick={limpiarFiltros} className="mt-2 text-sm text-pink-600 hover:underline">Borrar filtros</button></div>}
              </div>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wide border-b border-gray-100">
                    <th className="text-left px-5 py-3 cursor-pointer hover:text-gray-700" onClick={() => handleSort('name')}>
                      Nombre {sortKey === 'name' ? (sortAsc ? '↑' : '↓') : ''}
                    </th>
                    <th className="text-right px-5 py-3 cursor-pointer hover:text-gray-700" onClick={() => handleSort('totalSales')}>
                      Compras {sortKey === 'totalSales' ? (sortAsc ? '↑' : '↓') : ''}
                    </th>
                    <th className="text-right px-5 py-3">Meta</th>
                    <th className="text-left px-5 py-3 min-w-44 cursor-pointer hover:text-gray-700" onClick={() => handleSort('achievementPercent')}>
                      Avance {sortKey === 'achievementPercent' ? (sortAsc ? '↑' : '↓') : ''}
                    </th>
                    <th className="text-center px-5 py-3">Estado</th>
                    {STATUS_BADGE_ENABLED && <th className="text-center px-5 py-3">Estatus SAP</th>}
                    <th className="text-center px-5 py-3">Pedidos</th>
                    <th className="text-center px-5 py-3">Detalle</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {sorted.map((c) => {
                    const status = getStatusInfo(c.achievementPercent);
                    return (
                      <tr key={c.id} className="hover:bg-gray-50 transition-colors">
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 bg-pink-100 rounded-full flex items-center justify-center flex-shrink-0">
                              <span className="text-pink-600 text-xs font-bold">{c.name.charAt(0)}</span>
                            </div>
                            <PersonaLink sapUserId={c.sapUserId} name={c.name} className="font-medium text-gray-800" />
                          </div>
                        </td>
                        <td className="px-5 py-3 text-right font-semibold text-gray-800">{formatCurrency(c.totalSales)}</td>
                        <td className="px-5 py-3 text-right text-gray-500">{formatCurrency(c.targetAmount)}</td>
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 bg-gray-100 rounded-full h-2">
                              <div
                                className="h-2 rounded-full transition-all duration-500"
                                style={{ width: `${Math.min(c.achievementPercent, 100)}%`, backgroundColor: status.bar }}
                              />
                            </div>
                            <span className="text-xs font-medium text-gray-600 w-10 text-right">
                              {formatPercent(c.achievementPercent)}
                            </span>
                          </div>
                        </td>
                        <td className="px-5 py-3 text-center">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold ${status.bg} ${status.text}`}>
                            {status.label}
                          </span>
                        </td>
                        {STATUS_BADGE_ENABLED && (
                          <td className="px-5 py-3 text-center">
                            <StatusBadge status={c.status} />
                          </td>
                        )}
                        <td className="px-5 py-3 text-center text-gray-600">{c.salesCount}</td>
                        <td className="px-5 py-3 text-center">
                          <button
                            onClick={() => setSelectedUserId(c.sapUserId)}
                            className="text-pink-600 hover:text-pink-800 text-xs font-medium bg-pink-50 hover:bg-pink-100 px-3 py-1 rounded-lg transition-colors"
                          >
                            Ver compras
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {selectedUserId && (
        <SalesDetailModal
          userId={selectedUserId}
          isOpen={!!selectedUserId}
          onClose={() => setSelectedUserId(null)}
          month={month}
          year={year}
          {...(tipo !== 'mensual' ? rangoPeriodo(tipo, year, n, month) : {})}
        />
      )}
    </>
  );
}

export function ConsultorasPage() {
  return <Layout><ConsultorasContenido /></Layout>;
}
