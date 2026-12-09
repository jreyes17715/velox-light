import { useEffect, useState } from 'react';
import { Layout } from '../components/Layout/Layout';
import { LoadingSpinner } from '../components/Common/LoadingSpinner';
import { ErrorAlert } from '../components/Common/ErrorAlert';
import api from '../utils/api';
import { formatCurrency } from '../utils/formatters';
import { PersonaLink } from '../components/Common/PersonaLink';

// ============================================================================
// Vista "Mis Iniciadoras" -- para Directoras y DEC (antes DIQ), ya que ambas
// pueden tener reclutas personales propias en SAP. Muestra en formato de
// celulas a quien el usuario reclutó personalmente (inciadoraId / U_CodIni
// de SAP, NO tiene relación con supervisorId/unidad SAP), y recursivamente
// las reclutas de sus reclutas, hasta 4 niveles de profundidad (extendido
// 30-sep-2026 a pedido de Padrino -- el reclutamiento personal es una
// piramide de niveles arbitrarios, antes se cortaba fijo en 2). Backend:
// GET /dashboard/iniciadoras -- el backend filtra siempre por el id del
// usuario logueado, asi que esta misma vista ya muestra los valores
// correctos para quien la abra.
// ============================================================================

const MONTHS = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];

interface IniciadoraNode {
  sapUserId: string;
  name: string;
  role: string;
  porUnidad?: boolean;
  ventasPersonales: number;
  pedidosPersonales: number;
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

function coincide(n: IniciadoraNode, q: string) {
  return normalizar(n.name).includes(q) || n.sapUserId.toLowerCase().includes(q);
}

function filtrarArbol(nodes: IniciadoraNode[], q: string): IniciadoraNode[] {
  const out: IniciadoraNode[] = [];
  for (const n of nodes) {
    if (coincide(n, q)) {
      out.push(n);
      continue;
    }
    const hijos = filtrarArbol(n.reclutas, q);
    if (hijos.length > 0) out.push({ ...n, reclutas: hijos });
  }
  return out;
}

function contarCoincidencias(nodes: IniciadoraNode[], q: string): number {
  return nodes.reduce((s, n) => s + (coincide(n, q) ? 1 : 0) + contarCoincidencias(n.reclutas, q), 0);
}

// Componente recursivo: cada "celula" puede tener sus propias celulas
// anidadas (reclutas de reclutas), hasta MAX_DEPTH niveles. `depth` solo se
// usa para el badge de nivel -- el backend ya limita la profundidad real.
// `forceOpen`: mientras hay una busqueda activa se expanden todas las ramas
// para que se vean las coincidencias; al limpiar la busqueda se colapsan.
function CelulaCard({ ini, depth = 1, forceOpen }: { ini: IniciadoraNode; depth?: number; forceOpen?: boolean }) {
  const [open, setOpen] = useState(false);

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
                {ini.porUnidad && <span title="Su iniciadora ya no existe en SAP; se incluye por pertenecer a tu unidad" className="ml-2 align-middle text-[10px] font-semibold bg-sky-100 text-sky-700 px-2 py-0.5 rounded-full">Por unidad</span>}
              </p>
              <RoleBadge role={ini.role} />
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
            </div>
            <div className="bg-white rounded-lg border border-gray-100 p-2.5">
              <p className="text-gray-400 uppercase font-semibold text-[10px]">Producción de sus asociadas</p>
              <p className="font-bold text-gray-800 mt-0.5">{formatCurrency(ini.produccionReclutas)}</p>
              <p className="text-gray-400 mt-0.5">Neta: {formatCurrency(ini.produccionNeta)}</p>
              <p className="text-gray-400 mt-0.5 leading-snug">Suma la célula completa de cada asociada directa (ella y todo lo que hay debajo de ella).</p>
            </div>
          </div>

          {ini.reclutas.length === 0 ? (
            <p className="text-xs text-gray-400 text-center py-3">Todavía no ha reclutado a nadie.</p>
          ) : (
            <div className="pl-3 border-l-2 border-purple-100 space-y-2">
              {ini.reclutas.map(r => (
                <CelulaCard key={r.sapUserId} ini={r} depth={depth + 1} forceOpen={forceOpen} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function IniciadorasPage() {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [data, setData] = useState<IniciadorasResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState('');

  useEffect(() => {
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const { data } = await api.get<IniciadorasResponse>('/dashboard/iniciadoras', { params: { month, year } });
        setData(data);
      } catch {
        setError('No se pudieron cargar tus iniciadoras.');
      } finally {
        setLoading(false);
      }
    })();
  }, [month, year]);

  const years = Array.from({ length: 4 }, (_, i) => now.getFullYear() - i);

  return (
    <Layout>
      <div className="flex flex-col min-h-screen">
        <div className="bg-white border-b border-gray-200 px-6 py-3 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
              <i className="fa-solid fa-star text-purple-500 text-sm" aria-hidden="true" />Mis Iniciadoras
            </h2>
            <p className="text-xs text-gray-500">Personas que reclutaste personalmente (y las de tu unidad que se quedaron sin iniciadora), con la producción de su propio equipo</p>
          </div>
          <div className="flex items-center gap-2">
            <select value={month} onChange={e => setMonth(Number(e.target.value))} className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-purple-200">
              {MONTHS.map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
            </select>
            <select value={year} onChange={e => setYear(Number(e.target.value))} className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-purple-200">
              {years.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
        </div>

        <div className="flex-1 p-6 space-y-5 max-w-4xl mx-auto w-full">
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
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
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
                const buscando = q.length > 0;
                const lista = buscando ? filtrarArbol(data.iniciadoras, q) : data.iniciadoras;
                const total = buscando ? contarCoincidencias(data.iniciadoras, q) : 0;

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
                      {buscando && (
                        <button
                          onClick={() => setBusqueda('')}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                          aria-label="Limpiar búsqueda"
                        >
                          <i className="fa-solid fa-xmark text-sm" aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {buscando && (
                      <p className="text-xs text-gray-500">
                        {total} {total === 1 ? 'resultado' : 'resultados'} para "{busqueda.trim()}"
                      </p>
                    )}

                    {lista.length === 0 ? (
                      <div className="bg-white rounded-xl border border-gray-100 shadow-sm py-10 text-center text-gray-400 text-sm">
                        No se encontró a nadie con ese nombre o código en tu red.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {lista.map(ini => (
                          <CelulaCard key={ini.sapUserId} ini={ini} forceOpen={buscando} />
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
    </Layout>
  );
}
