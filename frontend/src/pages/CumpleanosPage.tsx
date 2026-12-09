import { useCallback, useEffect, useState } from 'react';
import { Layout } from '../components/Layout/Layout';
import { LoadingSpinner } from '../components/Common/LoadingSpinner';
import { ErrorAlert } from '../components/Common/ErrorAlert';
import api from '../utils/api';
import { useAuthStore } from '../store/authStore';
import { FelicitarModal } from '../components/Cumpleanos/FelicitarModal';
import { CumpleItem, CumpleResponse, ROLE_LABEL } from '../utils/cumpleanos';

// ============================================================================
// CUMPLEAÑOS (pedido Padrino 12-oct-2026). Lista de cumpleaños de "mi gente"
// (hoy / esta semana / este mes). Backend: GET /api/cumpleanos. La fecha viene
// de SAP cuando se confirme el campo (BIRTHDAY_SAP_FIELD); mientras tanto el
// Super Admin puede cargarla a mano desde esta misma pagina.
// ============================================================================

type Rango = 'hoy' | 'semana' | 'mes';
const RANGOS: { key: Rango; label: string }[] = [
  { key: 'hoy', label: 'Hoy' }, { key: 'semana', label: 'Próximos 7 días' }, { key: 'mes', label: 'Este mes' },
];

const I = ({ icon, className = '' }: { icon: string; className?: string }) => (
  <i className={`${icon} ${className}`} aria-hidden="true" />
);

function Cuando({ item }: { item: CumpleItem }) {
  if (item.esHoy) return <span className="text-[11px] font-bold bg-pink-500 text-white px-2.5 py-0.5 rounded-full">¡Hoy!</span>;
  if (item.diff < 0) return <span className="text-[11px] text-gray-400">hace {-item.diff} {item.diff === -1 ? 'día' : 'días'}</span>;
  if (item.diff === 1) return <span className="text-[11px] font-semibold text-amber-600">mañana</span>;
  return <span className="text-[11px] font-semibold text-gray-500">en {item.diff} días</span>;
}

// Super Admin: cargar cumpleaños a mano a personas que aun no lo tienen
function CargaManual({ onSaved }: { onSaved: () => void }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<{ id: string; sapUserId: string; name: string; role: string; unitName: string | null }[]>([]);
  const [fechas, setFechas] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const buscar = useCallback(async () => {
    try {
      const r = await api.get<{ items: typeof rows }>('/cumpleanos/sin-fecha', { params: { q } });
      setRows(r.data.items);
    } catch { setErr('No se pudo buscar'); }
  }, [q]);

  useEffect(() => {
    const t = setTimeout(buscar, 250);
    return () => clearTimeout(t);
  }, [buscar]);

  const guardar = async (id: string) => {
    const fecha = fechas[id];
    if (!fecha) return;
    setSavingId(id); setErr(null);
    try {
      await api.put(`/cumpleanos/${id}`, { fecha });
      setRows(prev => prev.filter(r => r.id !== id));
      onSaved();
    } catch (e: any) {
      setErr(e?.response?.data?.error ?? 'No se pudo guardar');
    } finally { setSavingId(null); }
  };

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
      <div>
        <p className="text-sm font-semibold text-gray-800"><I icon="fa-solid fa-pen-to-square" className="text-pink-500 mr-2" />Cargar cumpleaños manualmente</p>
        <p className="text-xs text-gray-500 mt-0.5">Personas sin cumpleaños registrado. Busca por nombre o código y asigna la fecha.</p>
      </div>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar persona…"
        className="w-full max-w-sm border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300" />
      {err && <p className="text-xs text-red-600">{err}</p>}
      <div className="divide-y divide-gray-100">
        {rows.map(r => (
          <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <div className="min-w-0">
              <p className="text-sm font-medium text-gray-800 truncate">{r.name}</p>
              <p className="text-[11px] text-gray-400">{r.sapUserId} · {ROLE_LABEL[r.role] ?? r.role}{r.unitName ? ` · ${r.unitName}` : ''}</p>
            </div>
            <div className="flex items-center gap-2">
              <input type="date" value={fechas[r.id] ?? ''} max={new Date().toISOString().slice(0, 10)}
                onChange={e => setFechas(f => ({ ...f, [r.id]: e.target.value }))}
                className="border border-gray-300 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-pink-300" />
              <button type="button" disabled={!fechas[r.id] || savingId === r.id} onClick={() => guardar(r.id)}
                className="px-3 py-1.5 rounded-lg bg-pink-600 text-white text-xs font-semibold hover:bg-pink-700 disabled:opacity-50">
                {savingId === r.id ? '…' : 'Guardar'}
              </button>
            </div>
          </div>
        ))}
        {rows.length === 0 && <p className="text-xs text-gray-400 py-3">Sin resultados.</p>}
      </div>
    </div>
  );
}

export default function CumpleanosPage() {
  const [rango, setRango] = useState<Rango>('hoy');
  const [data, setData] = useState<CumpleResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [felicitar, setFelicitar] = useState<CumpleItem | null>(null);
  const me = useAuthStore(st => st.user);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const r = await api.get<CumpleResponse>('/cumpleanos', { params: { rango } });
      setData(r.data);
    } catch (e: any) {
      setError(e?.response?.data?.error ?? 'No se pudo cargar los cumpleaños');
    } finally { setLoading(false); }
  }, [rango]);

  useEffect(() => { load(); }, [load]);

  const term = search.trim().toLowerCase();
  const items = (data?.items ?? []).filter(i => !term || i.name.toLowerCase().includes(term) || (i.unidad ?? '').toLowerCase().includes(term));

  return (
    <Layout>
      <div className="p-6 max-w-4xl mx-auto space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <I icon="fa-solid fa-cake-candles" className="text-pink-500" />Cumpleaños
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">Cumpleaños de tu equipo para que no se te pase ninguno.</p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-1 bg-gray-100 p-1 rounded-xl w-fit flex-wrap">
            {RANGOS.map(r => (
              <button key={r.key} type="button" onClick={() => setRango(r.key)}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${rango === r.key ? 'bg-white shadow text-pink-700' : 'text-gray-500 hover:text-gray-700'}`}>
                {r.label}
              </button>
            ))}
          </div>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por nombre o unidad…"
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm w-64 focus:outline-none focus:ring-2 focus:ring-pink-300" />
        </div>

        {error && <ErrorAlert message={error} />}
        {loading && <LoadingSpinner />}

        {!loading && data && (
          <>
            {data.conFechaCount === 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-800">
                <I icon="fa-solid fa-circle-info" className="mr-2" />
                Aún no hay fechas de cumpleaños cargadas para tu equipo
                {data.sinFechaCount > 0 ? ` (${data.sinFechaCount} ${data.sinFechaCount === 1 ? 'persona' : 'personas'} sin fecha)` : ''}.
                Aparecerán aquí en cuanto se sincronicen desde SAP.
              </div>
            )}

            {data.conFechaCount > 0 && data.sinFechaCount > 0 && (
              <p className="text-xs text-gray-400">{data.sinFechaCount} {data.sinFechaCount === 1 ? 'persona de tu equipo no tiene' : 'personas de tu equipo no tienen'} cumpleaños registrado todavía.</p>
            )}

            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="px-4 py-3 border-b border-gray-100 text-sm font-semibold text-gray-800">
                {data.total === 0 ? 'Nadie cumple años en este período' : `${data.total} ${data.total === 1 ? 'cumpleaños' : 'cumpleaños'}`}
              </div>
              <div className="divide-y divide-gray-100">
                {items.map(i => (
                  <div key={i.id} className={`flex items-center gap-4 px-4 py-3 ${i.esHoy ? 'bg-pink-50/60' : ''} ${i.diff < 0 ? 'opacity-60' : ''}`}>
                    <div className={`w-11 h-11 rounded-xl flex flex-col items-center justify-center flex-shrink-0 ${i.esHoy ? 'bg-pink-500 text-white' : 'bg-gray-100 text-gray-700'}`}>
                      <span className="text-base font-bold leading-none">{i.dia}</span>
                      <span className="text-[9px] uppercase mt-0.5">{i.fechaLabel.split(' de ')[1].slice(0, 3)}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-gray-900 truncate">
                        {i.esHoy && <I icon="fa-solid fa-cake-candles" className="text-pink-500 mr-1.5" />}
                        {i.name}
                      </p>
                      <p className="text-xs text-gray-500 truncate">
                        {ROLE_LABEL[i.role] ?? i.role}{i.unidad ? ` · ${i.unidad}` : ''} · {i.fechaLabel}
                      </p>
                    </div>
                    <Cuando item={i} />
                    {(i.esHoy || i.diff >= 0) && (
                      <button type="button" onClick={() => setFelicitar(i)}
                        className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-pink-50 text-pink-700 hover:bg-pink-100 whitespace-nowrap">
                        <I icon="fa-solid fa-gift" className="mr-1" />Felicitar
                      </button>
                    )}
                  </div>
                ))}
                {data.total > 0 && items.length === 0 && (
                  <p className="px-4 py-8 text-center text-sm text-gray-400">Sin resultados para esa búsqueda</p>
                )}
              </div>
            </div>

            {felicitar && <FelicitarModal persona={felicitar} firma={me?.name ?? ''} puedeEnviar={!me?.isSuperAdmin} onClose={() => setFelicitar(null)} />}

            {data.puedeEditar && <CargaManual onSaved={load} />}
          </>
        )}
      </div>
    </Layout>
  );
}
