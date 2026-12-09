import { useEffect, useState } from 'react';
import { Layout } from '../components/Layout/Layout';
import { LoadingSpinner } from '../components/Common/LoadingSpinner';
import { ErrorAlert } from '../components/Common/ErrorAlert';
import api from '../utils/api';
import { formatCurrency } from '../utils/formatters';
import { PersonaLink } from '../components/Common/PersonaLink';
import { StatusBadge } from '../components/Common/StatusBadge';
import { SalesDetailModal } from '../components/Sales/SalesDetailModal';
import { MESES, Q_LABEL, S_LABEL, mkAhora, rangoPeriodo, TipoPeriodo } from '../utils/periodos';

// ============================================================================
// Vista "Mis Iniciadoras" -- para Directoras y DEC (antes DIQ), ya que ambas
// pueden tener reclutas personales propias en SAP. Muestra en formato de
// celulas a quien el usuario reclutó personalmente (inciadoraId / U_CodIni
// de SAP, NO tiene relación con supervisorId/unidad SAP), y recursivamente
// las reclutas de sus reclutas, hasta 5 niveles de profundidad (extendido
// 30-sep-2026 a pedido de Padrino -- el reclutamiento personal es una
// piramide de niveles arbitrarios, antes se cortaba fijo en 2). Backend:
// GET /dashboard/iniciadoras -- el backend filtra siempre por el id del
// usuario logueado, asi que esta misma vista ya muestra los valores
// correctos para quien la abra.
// ============================================================================

interface IniciadoraNode {
  sapUserId: string;
  name: string;
  role: string;
  porUnidad?: boolean;
  unidad?: string | null;
  unidadId?: string | null;
  status?: string | null;
  ventasPersonales: number;
  pedidosPersonales: number;
  metaPersonal?: number;
  avancePersonal?: number;
  activa: boolean;
  totalReclutas: number;
  reclutasActivas: number;
  produccionReclutas: number;
  produccionCelula: number;
  produccionNeta: number;
  reclutas: IniciadoraNode[];
}

interface IniciadorasResponse {
  month: number;
  year: number;
  totalReclutas: number;
  totalReclutasNivel2: number;
  nivelCounts: number[];
  totalRed: number;
  produccionTotal: number;
  iniciadoras: IniciadoraNode[];
}

const ROLE_LABEL: Record<string, string> = {
  directora: 'Directora',
  diq: 'En proceso DEC',
  iniciadora: 'Iniciadora',
  consultora: 'Consultora',
};

function RoleBadge({ role }: { role: string }) {
  const cls = role === 'directora' ? 'bg-sky-50 text-sky-700'
    : role === 'diq' ? 'bg-amber-50 text-amber-700'
    : role === 'iniciadora' ? 'bg-purple-50 text-purple-700'
    : 'bg-gray-100 text-gray-500';
  return <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold ${cls}`}>{ROLE_LABEL[role] ?? role}</span>;
}

// ── Buscador (cliente, sobre el arbol ya cargado) ────────────────────────────
// Ignora mayusculas y acentos; busca por nombre o codigo SAP en TODOS los
// niveles. Si un nodo coincide se conserva con todo su equipo; si no coincide
// pero alguien debajo si, se conserva solo la rama que lleva hasta ella.
function normalizar(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

type Pred = (n: IniciadoraNode) => boolean;

// Si un nodo cumple el filtro se conserva con todo su equipo; si no, solo se
// conservan las ramas que llevan hasta alguien que si lo cumple.
function filtrarArbol(nodes: IniciadoraNode[], pred: Pred): IniciadoraNode[] {
  const out: IniciadoraNode[] = [];
  for (const n of nodes) {
    if (pred(n)) {
      out.push(n);
      continue;
    }
    const hijos = filtrarArbol(n.reclutas, pred);
    if (hijos.length > 0) out.push({ ...n, reclutas: hijos });
  }
  return out;
}

function coincidencias(nodes: IniciadoraNode[], pred: Pred): IniciadoraNode[] {
  return nodes.flatMap(n => [...(pred(n) ? [n] : []), ...coincidencias(n.reclutas, pred)]);
}

// Componente recursivo: cada "celula" puede tener sus propias celulas
// anidadas (reclutas de reclutas), hasta MAX_DEPTH niveles. `depth` solo se
// usa para el badge de nivel -- el backend ya limita la profundidad real.
// `forceOpen`: mientras hay una busqueda activa se expanden todas las ramas
// para que se vean las coincidencias; al limpiar la busqueda se colapsan.
function CelulaCard({ ini, depth = 1, forceOpen, month, year, rango }: { ini: IniciadoraNode; depth?: number; forceOpen?: boolean; month: number; year: number; rango?: { desde: string; hasta: string } }) {
  const [open, setOpen] = useState(false);
  const [historial, setHistorial] = useState(false);

  useEffect(() => {
    if (forceOpen !== undefined) setOpen(forceOpen);
  }, [forceOpen]);

  return (
    <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-gray-50 transition-colors text-left"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-purple-100 flex items-center justify-center flex-shrink-0">
            <span className="text-purple-600 text-sm font-bold">{ini.name.charAt(0)}</span>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="font-semibold text-gray-800 truncate"><PersonaLink sapUserId={ini.sapUserId} name={ini.name} />
                {ini.porUnidad && <span title="Está en tu unidad pero su cadena de reclutamiento no llega a ti (por ejemplo, su iniciadora ya no está activa); se incluye para no perder su producción" className="ml-2 align-middle text-[10px] font-semibold bg-sky-100 text-sky-700 px-2 py-0.5 rounded-full">Por unidad</span>}
              </p>
              <RoleBadge role={ini.role} />
              <StatusBadge status={ini.status} />
              <span className="text-[10px] text-gray-300 font-medium">Nivel {depth}</span>
            </div>
            <p className="text-xs text-gray-400 mt-0.5">
              {ini.totalReclutas} {ini.totalReclutas === 1 ? 'asociada' : 'asociadas'} · {ini.reclutasActivas} activa{ini.reclutasActivas === 1 ? '' : 's'}
              {!ini.activa && ' · Sin compras propias'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-4 flex-shrink-0">
          <div className="text-right hidden sm:block">
            <p className="text-[10px] text-gray-400 uppercase font-semibold tracking-wide">Producción célula</p>
            <p className="text-sm font-bold text-purple-700">{formatCurrency(ini.produccionCelula)}</p>
          </div>
          <i className={`fa-solid fa-chevron-down text-gray-300 text-xs transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </div>
      </button>

      {open && (
        <div className="border-t border-gray-100 bg-gray-50/60 px-4 py-3 space-y-3">
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="bg-white rounded-lg border border-gray-100 p-2.5">
              <p className="text-gray-400 uppercase font-semibold text-[10px]">Producción personal</p>
              <p className="font-bold text-gray-800 mt-0.5">{formatCurrency(ini.ventasPersonales)}</p>
              <p className="text-gray-400 mt-0.5">{ini.pedidosPersonales} pedidos</p>
              {(ini.metaPersonal ?? 0) > 0 && (
                <p className="text-gray-500 mt-0.5">Meta: {formatCurrency(ini.metaPersonal ?? 0)} · Avance: <b className={(ini.avancePersonal ?? 0) >= 100 ? 'text-green-600' : 'text-gray-700'}>{(ini.avancePersonal ?? 0).toFixed(1)}%</b></p>
              )}
            </div>
            <div className="bg-white rounded-lg border border-gray-100 p-2.5">
              <p className="text-gray-400 uppercase font-semibold text-[10px]">Producción de sus asociadas</p>
              <p className="font-bold text-gray-800 mt-0.5">{formatCurrency(ini.produccionReclutas)}</p>
              <p className="text-gray-400 mt-0.5">Neta: {formatCurrency(ini.produccionNeta)}</p>
              <p className="text-gray-400 mt-0.5 leading-snug">Suma la célula completa de cada asociada directa (ella y todo lo que hay debajo de ella).</p>
            </div>
          </div>

          <button type="button" onClick={() => setHistorial(true)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-purple-700 bg-purple-50 hover:bg-purple-100 px-3 py-1.5 rounded-lg">
            <i className="fa-solid fa-clock-rotate-left" aria-hidden="true" />Ver historial de compras
          </button>
          {historial && <SalesDetailModal userId={ini.sapUserId} isOpen onClose={() => setHistorial(false)} month={month} year={year} {...(rango ?? {})} />}

          {ini.reclutas.length === 0 ? (
            <p className="text-xs text-gray-400 text-center py-3">Todavía no ha reclutado a nadie.</p>
          ) : (
            <div className="pl-3 border-l-2 border-purple-100 space-y-2">
              {ini.reclutas.map(r => (
                <CelulaCard key={r.sapUserId} ini={r} depth={depth + 1} forceOpen={forceOpen} month={month} year={year} rango={rango} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Contenido sin Layout para incrustarlo en Compras y Produccion (vista personal).
export function IniciadorasContenido({ embebido = false }: { embebido?: boolean }) {
  const now = new Date();
  const { mkYear: mkYearNow, q: mkQNow } = mkAhora(now);
  const [tipo, setTipo] = useState<TipoPeriodo>('mensual');
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [n, setN] = useState(mkQNow);
  const cambiarTipo = (t: TipoPeriodo) => {
    setTipo(t);
    if (t === 'mensual') { setMonth(now.getMonth() + 1); setYear(now.getFullYear()); }
    else { setYear(mkYearNow); setN(t === 'trimestral' ? mkQNow : (mkQNow <= 2 ? 1 : 2)); }
  };
  // Filtros (mismos que Produccion de grupo; se combinan). Vacio = sin filtro.
  const [fEstado, setFEstado] = useState<'' | 'alcanzada' | 'progreso' | 'bajo'>('');
  const [fStatus, setFStatus] = useState('');
  const [fRol, setFRol] = useState<'' | 'iniciadora' | 'consultora' | 'diq' | 'directora'>('');
  const [fUnidad, setFUnidad] = useState('');
  const [fr, setFr] = useState({ cMin: '', cMax: '', mMin: '', mMax: '', aMin: '', aMax: '', pMin: '', pMax: '' });
  const [verMas, setVerMas] = useState(false);
  const setR = (k: keyof typeof fr, v: string) => setFr(p => ({ ...p, [k]: v }));
  const [data, setData] = useState<IniciadorasResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState('');

  useEffect(() => {
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const { data } = await api.get<IniciadorasResponse>('/dashboard/iniciadoras', { params: { month, year, ...(tipo !== 'mensual' ? { tipo, n } : {}), ...(fRol === 'directora' ? { directoras: 1 } : {}) } });
        setData(data);
      } catch {
        setError('No se pudieron cargar tus iniciadoras.');
      } finally {
        setLoading(false);
      }
    })();
  }, [tipo, month, year, n, fRol === 'directora']);

  const years = Array.from({ length: 3 }, (_, i) => (tipo === 'mensual' ? now.getFullYear() : mkYearNow) - i);

  return (
    <>
      <div className="flex flex-col">
        <div className={`${embebido ? '' : 'bg-white border-b border-gray-200 px-6 py-3'} flex items-center justify-between gap-3 flex-wrap`}>
          <div>
            {!embebido && <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
              <i className="fa-solid fa-star text-purple-500 text-sm" aria-hidden="true" />Mis Iniciadoras
            </h2>}
            <p className="text-xs text-gray-500">Tu red de reclutamiento, más las personas de tu unidad que quedaron fuera de esa cadena (marcadas “Por unidad”), con la producción de su propio equipo</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-gray-200 overflow-hidden text-sm">
              {(['mensual', 'trimestral', 'semestral'] as const).map(t => (
                <button key={t} type="button" onClick={() => cambiarTipo(t)}
                  className={`px-3 py-2 ${tipo === t ? 'bg-pink-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                  {t === 'mensual' ? 'Mes' : t === 'trimestral' ? 'Trimestre' : 'Semestre'}
                </button>
              ))}
            </div>
            {tipo === 'mensual' ? (
              <select value={month} onChange={e => setMonth(Number(e.target.value))} className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-purple-200">
                {MESES.map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
              </select>
            ) : (
              <select value={n} onChange={e => setN(Number(e.target.value))} className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-purple-200">
                {(tipo === 'trimestral' ? Q_LABEL : S_LABEL).map((l, i) => <option key={l} value={i + 1}>{l}</option>)}
              </select>
            )}
            <select value={year} onChange={e => setYear(Number(e.target.value))} className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-purple-200">
              {years.map(y => <option key={y} value={y}>{tipo === 'mensual' ? y : `Año MK ${y}`}</option>)}
            </select>
          </div>
        </div>

        <div className={`${embebido ? 'pt-5' : 'p-6 max-w-4xl mx-auto w-full'} flex-1 space-y-5`}>
          {error && <ErrorAlert message={error} />}

          {loading ? (
            <LoadingSpinner message="Cargando tus iniciadoras..." />
          ) : !data || data.totalReclutas === 0 ? (
            <div className="bg-white rounded-xl border border-gray-100 shadow-sm py-16 text-center text-gray-400">
              <i className="fa-solid fa-star text-3xl mb-3 block text-gray-200" aria-hidden="true" />
              Todavía no tienes iniciadoras registradas.
              <p className="text-xs mt-1">Aquí aparecerán las personas que reclutes personalmente.</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {data.nivelCounts.map((count, i) => (
                  <div key={i} className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 text-center">
                    <p className="text-2xl font-bold text-gray-800">{count}</p>
                    <p className="text-xs text-gray-500 mt-1">Nivel {i + 1}</p>
                  </div>
                ))}
                <div className="bg-purple-50 rounded-xl border border-purple-100 p-4 text-center col-span-2 sm:col-span-1">
                  <p className="text-2xl font-bold text-purple-700">{formatCurrency(data.produccionTotal)}</p>
                  <p className="text-xs text-purple-600 mt-1">Producción total de tu red ({data.totalRed})</p>
                </div>
              </div>

              {(() => {
                const q = normalizar(busqueda);
                const num = (v: string) => (v.trim() === '' ? null : Number(v));
                const enRango = (v: number, lo: string, hi: string) => { const a = num(lo), b = num(hi); return (a === null || v >= a) && (b === null || v <= b); };
                const avance = (nd: IniciadoraNode) => nd.avancePersonal ?? 0;
                const pred: Pred = nd =>
                  (!q || normalizar(nd.name).includes(q) || nd.sapUserId.toLowerCase().includes(q)) &&
                  (!fEstado || (fEstado === 'alcanzada' ? avance(nd) >= 100 : fEstado === 'progreso' ? (avance(nd) >= 70 && avance(nd) < 100) : avance(nd) < 70)) &&
                  (!fRol || nd.role === fRol) &&
                  (!fUnidad || nd.unidadId === fUnidad) &&
                  (!fStatus || (fStatus === '__sin__' ? !nd.status : nd.status === fStatus)) &&
                  enRango(nd.ventasPersonales, fr.cMin, fr.cMax) && enRango(nd.metaPersonal ?? 0, fr.mMin, fr.mMax) &&
                  enRango(avance(nd), fr.aMin, fr.aMax) && enRango(nd.pedidosPersonales, fr.pMin, fr.pMax);
                const buscando = !!(q || fEstado || fStatus || fRol || fUnidad || Object.values(fr).some(v => v !== ''));
                const lista = buscando ? filtrarArbol(data.iniciadoras, pred) : data.iniciadoras;
                const aciertos = buscando ? coincidencias(data.iniciadoras, pred) : [];
                const total = aciertos.length;
                const statusOpts = [...new Set(coincidencias(data.iniciadoras, () => true).map(x => x.status).filter((x): x is string => !!x))].sort();
                const todos = coincidencias(data.iniciadoras, () => true);
                const unidadOpts = [...new Map(todos.filter(x => x.unidadId).map(x => [x.unidadId as string, x.unidad ?? ''])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
                const limpiar = () => { setBusqueda(''); setFEstado(''); setFStatus(''); setFRol(''); setFUnidad(''); setFr({ cMin: '', cMax: '', mMin: '', mMax: '', aMin: '', aMax: '', pMin: '', pMax: '' }); };

                return (
                  <>
                    <div className="relative">
                      <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm" aria-hidden="true" />
                      <input
                        type="text"
                        value={busqueda}
                        onChange={e => setBusqueda(e.target.value)}
                        placeholder="Buscar por nombre o código en toda tu red..."
                        className="w-full border border-gray-300 rounded-lg pl-9 pr-9 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-purple-200"
                      />
                      {busqueda && (
                        <button
                          onClick={() => setBusqueda('')}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                          aria-label="Limpiar búsqueda"
                        >
                          <i className="fa-solid fa-xmark text-sm" aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select value={fRol} onChange={e => setFRol(e.target.value as typeof fRol)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm" aria-label="Tipo de persona">
                        <option value="">Tipo: todas</option>
                        <option value="iniciadora">Iniciadoras</option>
                        <option value="consultora">Consultoras</option>
                        <option value="diq">DEC (en proceso)</option>
                        <option value="directora">Directoras (debajo de ti)</option>
                      </select>
                      <select value={fUnidad} onChange={e => setFUnidad(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm max-w-[220px]" aria-label="Unidad">
                        <option value="">Unidad: todas</option>
                        {unidadOpts.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
                      </select>
                      <select value={fEstado} onChange={e => setFEstado(e.target.value as typeof fEstado)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm" aria-label="Estado">
                        <option value="">Estado: todos</option>
                        <option value="alcanzada">Meta alcanzada</option>
                        <option value="progreso">En progreso</option>
                        <option value="bajo">Bajo meta</option>
                      </select>
                      {statusOpts.length > 0 && (
                        <select value={fStatus} onChange={e => setFStatus(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm" aria-label="Estatus SAP">
                          <option value="">Estatus SAP: todos</option>
                          {statusOpts.map(st => <option key={st} value={st}>{st}</option>)}
                          <option value="__sin__">Sin estatus</option>
                        </select>
                      )}
                      <button type="button" onClick={() => setVerMas(v => !v)} className="text-sm text-pink-600 hover:underline">
                        {verMas ? 'Menos filtros' : 'Más filtros (compras, meta, avance, pedidos)'}
                      </button>
                      {buscando && <button type="button" onClick={limpiar} className="text-sm text-gray-500 hover:text-gray-700 underline">Borrar filtros</button>}
                    </div>
                    {verMas && (
                      <div className="flex flex-wrap gap-4">
                        {([['Compras (RD$)', 'cMin', 'cMax'], ['Meta (RD$)', 'mMin', 'mMax'], ['Avance (%)', 'aMin', 'aMax'], ['Pedidos', 'pMin', 'pMax']] as const).map(([label, lo, hi]) => (
                          <div key={lo}>
                            <p className="text-xs text-gray-500 mb-1">{label}</p>
                            <div className="flex items-center gap-1.5">
                              <input type="number" min={0} placeholder="Mín" value={fr[lo]} onChange={e => setR(lo, e.target.value)} className="w-24 border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
                              <span className="text-gray-300">–</span>
                              <input type="number" min={0} placeholder="Máx" value={fr[hi]} onChange={e => setR(hi, e.target.value)} className="w-24 border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {fRol === 'directora' && (
                      <p className="text-[11px] text-amber-700">Con este filtro se incluyen las directoras de tu red, y sus totales suman su producción.</p>
                    )}
                    {buscando && (
                      <p className="text-xs text-gray-500">
                        {total} {total === 1 ? 'resultado' : 'resultados'} · compras de la selección: <b className="text-purple-700">{formatCurrency(aciertos.reduce((a, x) => a + x.ventasPersonales, 0))}</b>
                      </p>
                    )}

                    {lista.length === 0 ? (
                      <div className="bg-white rounded-xl border border-gray-100 shadow-sm py-10 text-center text-gray-400 text-sm">
                        No se encontró a nadie con esos filtros en tu red.
                        {buscando && <div><button type="button" onClick={limpiar} className="mt-2 text-sm text-pink-600 hover:underline">Borrar filtros</button></div>}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {lista.map(ini => (
                          <CelulaCard key={ini.sapUserId} ini={ini} forceOpen={buscando} month={month} year={year} rango={tipo !== 'mensual' ? rangoPeriodo(tipo, year, n, month) : undefined} />
                        ))}
                      </div>
                    )}
                  </>
                );
              })()}
            </>
          )}
        </div>
      </div>
    </>
  );
}

export default function IniciadorasPage() {
  return <Layout><IniciadorasContenido /></Layout>;
}
