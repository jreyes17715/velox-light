import { useState, useEffect, useCallback } from 'react';
import { Layout } from '../components/Layout/Layout';
import { useAuthStore } from '../store/authStore';
import api from '../utils/api';

// ============================================================================
// RUTA ROSA -- Carrera Mary Kay oficial (16 niveles, folleto "Trayectoria
// Profesional y Compensaciones" de la Distribuidora, ed. dic-2025). Ver
// backend/src/routes/rutarosa.ts para el detalle completo. Niveles 1-12 se
// calculan automaticamente con datos reales; niveles 13-16 (Directora
// Nacional NIQ/NSD) los otorga el Super Admin a mano, por ser a discrecion
// de un comite segun el folleto.
// ============================================================================

// Kill-switch (mismo patron que Consultoras Estrella) -- por si se necesita
// ocultar el modulo temporalmente sin borrar el trabajo.
export const RUTA_ROSA_ENABLED = true;

interface NivelCarrera {
  orden: number;
  nombre: string;
  tipo: 'automatico' | 'manual' | 'aparte';
  descripcion: string;
}

interface EscaleraItem extends NivelCarrera {
  estado: 'completado' | 'actual' | 'bloqueado' | 'aparte';
}

interface Metricas {
  nivel: number;
  activa: boolean;
  asociadasActivas: number;
  descendientesActivas: number;
  produccionUnidad: number;
}

interface MeResponse {
  nivelActual: number;
  nivelInfo: NivelCarrera | null;
  esNombramientoManual: boolean;
  nombramiento: { nivel: number; fecha: string; notas: string | null } | null;
  metricas: Metricas;
  escalera: EscaleraItem[];
}

interface RankingPersona {
  id: string; name: string; sapUserId: string; role: string; unitName: string | null;
  nivelActual: number; nivelNombre: string; esNombramientoManual: boolean;
}
interface RankingResponse {
  niveles: NivelCarrera[];
  porNivel: Record<number, number>;
  personas: RankingPersona[];
}

interface Nombramiento {
  id: string; userId: string; nivel: number; fecha: string; notas: string | null; revocado: boolean;
  user: { name: string; sapUserId: string };
  otorgadoPor: { name: string };
}

function fmt(n: number) {
  return new Intl.NumberFormat('es-DO', { style: 'currency', currency: 'DOP', maximumFractionDigits: 0 }).format(n);
}
function fmtDate(d: string) {
  return new Date(d).toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' });
}

const I = ({ icon, className = '' }: { icon: string; className?: string }) => (
  <i className={`${icon} fa-fw ${className}`} aria-hidden="true" />
);

// ─── Vista personal: "Mi Ruta Rosa" ────────────────────────────────────────
function MiRutaRosa() {
  const [data, setData] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<MeResponse>('/rutarosa/me')
      .then((r) => setData(r.data))
      .catch(() => setError('Error cargando tu nivel de Carrera Marykay.'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="text-center py-16 text-gray-400"><I icon="fa-solid fa-spinner fa-spin" className="text-3xl" /></div>;
  if (error) return <div className="text-center py-16 text-red-500">{error}</div>;
  if (!data) return null;

  const { nivelInfo, metricas, escalera } = data;

  return (
    <div className="space-y-5">
      <div className="bg-gradient-to-r from-rose-500 to-pink-600 rounded-2xl p-6 text-white">
        <p className="text-xs font-semibold opacity-80 uppercase tracking-wide">Nivel #{data.nivelActual} de la Carrera Mary Kay</p>
        <div className="flex items-center gap-3 mt-1">
          <I icon="fa-solid fa-award" className="text-3xl" />
          <p className="text-xl font-bold">{nivelInfo?.nombre}</p>
        </div>
        <p className="text-sm opacity-90 mt-2">{nivelInfo?.descripcion}</p>
        {data.esNombramientoManual && data.nombramiento && (
          <p className="text-xs mt-3 bg-white/15 rounded-lg px-3 py-2 inline-block">
            <I icon="fa-solid fa-stamp" className="mr-1.5" />
            Nivel otorgado a mano el {fmtDate(data.nombramiento.fecha)}
          </p>
        )}
      </div>

      {!data.esNombramientoManual && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div>
            <p className="text-[11px] text-gray-400 uppercase">Estar Activa</p>
            <p className={`text-sm font-semibold ${metricas.activa ? 'text-emerald-600' : 'text-gray-400'}`}>{metricas.activa ? 'Sí' : 'No'}</p>
          </div>
          <div>
            <p className="text-[11px] text-gray-400 uppercase">Asociadas activas</p>
            <p className="text-sm font-semibold text-gray-800">{metricas.asociadasActivas}</p>
          </div>
          <div>
            <p className="text-[11px] text-gray-400 uppercase">Directoras descendientes activas</p>
            <p className="text-sm font-semibold text-gray-800">{metricas.descendientesActivas}</p>
          </div>
          <div>
            <p className="text-[11px] text-gray-400 uppercase">Producción del mes</p>
            <p className="text-sm font-semibold text-gray-800">{fmt(metricas.produccionUnidad)}</p>
          </div>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-100">
          <p className="font-semibold text-gray-800 text-sm">Carrera Mary Kay completa</p>
        </div>
        <div className="divide-y divide-gray-100">
          {escalera.map((n) => (
            <div key={n.orden} className={`px-5 py-3 flex items-start gap-3 ${n.estado === 'bloqueado' ? 'opacity-50' : ''}`}>
              <span className="text-xs font-bold text-gray-300 w-5 pt-0.5">{n.orden}</span>
              <I
                icon={
                  n.estado === 'completado' ? 'fa-solid fa-circle-check'
                  : n.estado === 'actual' ? 'fa-solid fa-star'
                  : n.estado === 'aparte' ? 'fa-solid fa-gem'
                  : 'fa-solid fa-lock'
                }
                className={`mt-0.5 ${
                  n.estado === 'completado' ? 'text-emerald-500'
                  : n.estado === 'actual' ? 'text-pink-500'
                  : n.estado === 'aparte' ? 'text-amber-500'
                  : 'text-gray-300'
                }`}
              />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-gray-800">{n.nombre}</p>
                <p className="text-xs text-gray-400">{n.descripcion}</p>
              </div>
              {n.estado === 'actual' && <span className="text-xs font-semibold text-pink-600 flex-shrink-0">Nivel actual</span>}
              {n.tipo === 'manual' && <span className="text-[10px] text-gray-400 flex-shrink-0">Comité</span>}
            </div>
          ))}
        </div>
      </div>

      <p className="text-xs text-gray-400 text-center">
        Niveles 1-12 calculados automáticamente con datos del mes en curso. Niveles 13-16 (Directora Nacional) los otorga el Super Admin a discreción del comité. Datos referenciales -- consulta el folleto oficial.
      </p>
    </div>
  );
}

// ─── Super Admin: Ranking + Nombramientos NIQ/NSD ──────────────────────────
function NombrarForm({ candidatos, onSaved }: { candidatos: RankingPersona[]; onSaved: () => void }) {
  const [userId, setUserId] = useState('');
  const [nivel, setNivel] = useState('13');
  const [notas, setNotas] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (!userId) { setError('Selecciona una persona'); return; }
    setSaving(true);
    try {
      await api.post('/rutarosa/nombramientos', { userId, nivel: Number(nivel), notas: notas.trim() || undefined });
      setUserId(''); setNotas('');
      onSaved();
    } catch (e: any) {
      setError(e?.response?.data?.error ?? 'Error otorgando el nivel');
    } finally {
      setSaving(false);
    }
  };

  const inputCls = 'w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-pink-200 focus:border-pink-300';
  const labelCls = 'block text-[11px] font-semibold text-gray-500 uppercase tracking-wide mb-1';

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
      <div className="bg-gradient-to-r from-pink-600 to-rose-500 px-5 py-4 flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center flex-shrink-0">
          <I icon="fa-solid fa-crown" className="text-white text-lg" />
        </div>
        <div>
          <p className="text-white font-bold leading-tight">Otorgar nivel Directora Nacional</p>
          <p className="text-pink-100 text-xs mt-0.5">Niveles 13 al 16 -- se otorgan a discreción del comité</p>
        </div>
      </div>

      <div className="p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <div className="md:col-span-3">
            <label className={labelCls}>Persona</label>
            <select value={userId} onChange={(e) => setUserId(e.target.value)} className={inputCls}>
              <option value="">Selecciona persona...</option>
              {candidatos.map((c) => (
                <option key={c.id} value={c.id}>{c.name} (nivel actual: {c.nivelActual} -- {c.nivelNombre})</option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2">
            <label className={labelCls}>Nivel a otorgar</label>
            <select value={nivel} onChange={(e) => setNivel(e.target.value)} className={inputCls}>
              <option value="13">13 -- NIQ (en calificación)</option>
              <option value="14">14 -- Nacional Senior</option>
              <option value="15">15 -- Nacional Ejecutiva</option>
              <option value="16">16 -- Nacional Ejecutiva Élite</option>
            </select>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
          <div className="flex-1">
            <label className={labelCls}>Notas (opcional)</label>
            <input value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="Ej. base 8/5, fecha de aprobación del comité"
              className={inputCls} />
          </div>
          <button onClick={submit} disabled={saving}
            className="px-6 py-2.5 rounded-xl text-sm font-semibold bg-gradient-to-r from-pink-600 to-rose-500 text-white shadow-sm hover:shadow-md hover:from-pink-700 hover:to-rose-600 disabled:opacity-50 transition-all flex items-center justify-center gap-2">
            {saving ? <I icon="fa-solid fa-spinner fa-spin" /> : <I icon="fa-solid fa-stamp" />} Otorgar nivel
          </button>
        </div>
        {error && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</p>}
      </div>
    </div>
  );
}

// Escalera de distribucion: un renglon por nivel, del 16 (arriba) al 1, con
// barra proporcional. Escala raiz cuadrada: con 1,184 personas en el nivel 1
// y 1 en el nivel 7, una escala lineal haria invisibles los niveles altos.
function DistribucionNiveles({ niveles, porNivel, total }: { niveles: NivelCarrera[]; porNivel: Record<number, number>; total: number }) {
  const max = Math.max(1, ...niveles.map((n) => porNivel[n.orden] ?? 0));
  const ordenados = [...niveles].sort((a, b) => b.orden - a.orden);

  const tier = (n: NivelCarrera) =>
    n.tipo === 'manual'
      ? { bar: 'from-amber-400 to-yellow-500', chip: 'bg-amber-100 text-amber-700', label: 'Comité' }
      : n.orden >= 7
        ? { bar: 'from-pink-600 to-rose-500', chip: 'bg-pink-100 text-pink-700', label: n.tipo === 'aparte' ? 'Aparte' : 'Directora' }
        : { bar: 'from-pink-300 to-pink-400', chip: 'bg-gray-100 text-gray-500', label: n.tipo === 'aparte' ? 'Estrellas' : 'Consultora' };

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
        <div>
          <p className="font-semibold text-gray-800 text-sm">Distribución por nivel</p>
          <p className="text-xs text-gray-400 mt-0.5">Cuántas personas hay en cada escalón de la carrera</p>
        </div>
        <span className="text-xs font-semibold bg-pink-50 text-pink-700 px-3 py-1 rounded-full">{total.toLocaleString('es-DO')} personas</span>
      </div>

      <div className="space-y-1.5">
        {ordenados.map((n) => {
          const count = porNivel[n.orden] ?? 0;
          const pct = count === 0 ? 0 : Math.max(4, Math.sqrt(count / max) * 100);
          const t = tier(n);
          return (
            <div key={n.orden} className={`flex items-center gap-3 rounded-xl px-2 py-1.5 ${count > 0 ? 'bg-gray-50/70' : ''}`}>
              <span className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold flex-shrink-0 ${count > 0 ? 'bg-pink-600 text-white' : 'bg-gray-100 text-gray-400'}`}>
                {n.orden}
              </span>
              <div className="w-40 sm:w-52 min-w-0 flex-shrink-0">
                <p className={`text-xs font-medium truncate ${count > 0 ? 'text-gray-800' : 'text-gray-400'}`}>{n.nombre}</p>
                <span className={`inline-block text-[9px] font-semibold px-1.5 py-px rounded-full mt-0.5 ${t.chip}`}>{t.label}</span>
              </div>
              <div className="flex-1 h-3 bg-gray-100 rounded-full overflow-hidden">
                <div className={`h-full rounded-full bg-gradient-to-r ${t.bar} transition-all`} style={{ width: `${pct}%` }} />
              </div>
              <span className={`w-14 text-right text-sm font-bold flex-shrink-0 ${count > 0 ? 'text-gray-900' : 'text-gray-300'}`}>
                {count.toLocaleString('es-DO')}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function RutaRosaSuperAdmin() {
  const [ranking, setRanking] = useState<RankingResponse | null>(null);
  const [nombramientos, setNombramientos] = useState<Nombramiento[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const [r, n] = await Promise.all([
      api.get<RankingResponse>('/rutarosa/ranking'),
      api.get<Nombramiento[]>('/rutarosa/nombramientos'),
    ]);
    setRanking(r.data); setNombramientos(n.data);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const revocar = async (id: string) => {
    if (!confirm('¿Revocar este nombramiento?')) return;
    try { await api.patch(`/rutarosa/nombramientos/${id}/revocar`); load(); }
    catch (e: any) { alert(e?.response?.data?.error ?? 'Error'); }
  };

  if (loading || !ranking) return <div className="text-center py-16 text-gray-400"><I icon="fa-solid fa-spinner fa-spin" className="text-3xl" /></div>;

  return (
    <div className="space-y-5">
      <NombrarForm candidatos={ranking.personas} onSaved={load} />

      <DistribucionNiveles niveles={ranking.niveles} porNivel={ranking.porNivel} total={ranking.personas.length} />

      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-100">
          <p className="font-semibold text-gray-800 text-sm">Todas las personas ({ranking.personas.length})</p>
        </div>
        <div className="overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs uppercase sticky top-0">
              <tr>
                <th className="px-4 py-3 text-left">Nombre</th>
                <th className="px-4 py-3 text-left">Rol</th>
                <th className="px-4 py-3 text-center">Nivel</th>
                <th className="px-4 py-3 text-left">Título</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {ranking.personas.map((p) => (
                <tr key={p.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-medium text-gray-900">{p.name}</td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{p.role}</td>
                  <td className="px-4 py-3 text-center font-semibold text-pink-600">
                    #{p.nivelActual}{p.esNombramientoManual && <I icon="fa-solid fa-stamp" className="ml-1 text-[10px] text-amber-500" />}
                  </td>
                  <td className="px-4 py-3 text-gray-700 text-xs">{p.nivelNombre}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-100">
          <p className="font-semibold text-gray-800 text-sm">Historial de nombramientos Directora Nacional</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
              <tr>
                <th className="px-4 py-3 text-left">Persona</th>
                <th className="px-4 py-3 text-center">Nivel</th>
                <th className="px-4 py-3 text-left">Fecha</th>
                <th className="px-4 py-3 text-left">Otorgado por</th>
                <th className="px-4 py-3 text-center">Estado</th>
                <th className="px-4 py-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {nombramientos.map((n) => (
                <tr key={n.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-medium text-gray-900">{n.user.name}</td>
                  <td className="px-4 py-3 text-center text-gray-700">#{n.nivel}</td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{fmtDate(n.fecha)}</td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{n.otorgadoPor.name}</td>
                  <td className="px-4 py-3 text-center">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${n.revocado ? 'bg-gray-100 text-gray-500' : 'bg-emerald-100 text-emerald-700'}`}>
                      {n.revocado ? 'Revocado' : 'Vigente'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {!n.revocado && <button onClick={() => revocar(n.id)} className="text-red-500 hover:text-red-700 text-xs font-semibold">Revocar</button>}
                  </td>
                </tr>
              ))}
              {nombramientos.length === 0 && (
                <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-400 text-sm">Aún no hay nombramientos.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default function RutaRosaPage() {
  const { user } = useAuthStore();

  return (
    <Layout>
      <div className="p-4 sm:p-6 max-w-5xl mx-auto">
        <div className="mb-5">
          <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <I icon="fa-solid fa-road" className="text-pink-500" />Carrera Marykay
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">Tu avance en la carrera oficial.</p>
        </div>

        {user?.isSuperAdmin ? <RutaRosaSuperAdmin /> : user?.role === 'empleado' ? (<div className="relative"><div className="mb-3 text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2"><i className="fa-solid fa-eye mr-1.5" aria-hidden="true" />Modo solo lectura</div><div className="pointer-events-none select-none"><RutaRosaSuperAdmin /></div></div>) : <MiRutaRosa />}
      </div>
    </Layout>
  );
}
