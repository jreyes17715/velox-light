import { useState, useEffect, useRef } from 'react';
import { Layout } from '../components/Layout/Layout';
import { useAuthStore } from '../store/authStore';
import api from '../utils/api';

// ============================================================================
// CONSULTORAS ESTRELLA -- niveles trimestrales por compra Bruta INDIVIDUAL
// (no de unidad, a diferencia de Llave Rosa). Ver backend/src/routes/estrellas.ts
// para el reglamento completo y las reglas confirmadas por Padrino
// (08-sep-2026): trimestres fijos de Mary Kay (Dic-Feb, Mar-May, Jun-Ago,
// Sep-Nov), Estrellas Constantes (4/4 trimestres del año MK), y el bono de
// unidad "Directoras Estrellas" (5+ consultoras con nivel). CORREGIDO
// 23-sep-2026: paso de Neta a Bruta y montos oficiales del folleto de la
// Distribuidora (180k/240k/300k/360k/480k/600k por trimestre).
// ============================================================================

// Kill-switch temporal (09-sep-2026, a pedido de Padrino): estuvo apagado
// unos minutos para poder subir otros cambios sin exponerlo. Reactivado
// 10-sep-2026. Poner en false para volver a ocultarlo (no se toca nada mas).
export const ESTRELLAS_ENABLED = true;

type NivelEstrella = 'zafiro' | 'rubi' | 'diamante' | 'esmeralda' | 'perla' | 'perlaPlus';

interface PremioNivel { monto: number; descripcion: string; imagen: string | null; }

interface TrimestreInfo {
  q: 1 | 2 | 3 | 4;
  label: string;
  bruta: number;
  neta: number; // informativo (bruta / 1.18) -- la clasificacion de nivel usa bruta
  nivel: NivelEstrella | null;
  nivelNombre: string | null;
  estado: 'completado_cumplido' | 'completado_incumplido' | 'en_curso';
}

interface MeResponse {
  sapUserId: string;
  name: string;
  role: string;
  trimestreActual: TrimestreInfo;
  siguienteNivel: { key: NivelEstrella; nombre: string; faltante: number } | null;
  premioActual: PremioNivel | null;
  premioSiguiente: PremioNivel | null;
  trimestresAnio: TrimestreInfo[];
  estrellaConstanteLogrado: boolean;
  configEstrellasConstantes: { monto: number; descripcion: string; imagen: string | null };
  niveles: { key: NivelEstrella; nombre: string; minBruta: number }[];
}

interface UnidadMiembro { sapUserId: string; name: string; esDirectora: boolean; bruta: number; nivel: NivelEstrella | null; nivelNombre: string | null; }
interface UnidadResponse {
  quarterLabel: string;
  unitName: string | null;
  miembros: UnidadMiembro[];
  conEstrella: number;
  faltanteParaBono: number;
  bono: number;
  config: { montoBase: number; montoAdicional: number; descripcion: string; imagen: string | null };
}

interface RankingPersona { sapUserId: string; name: string; role: string; unitName: string | null; bruta: number; nivel: NivelEstrella | null; nivelNombre: string | null; }
interface RankingUnidad { sapUserId: string; name: string; unitName: string | null; miembros: number; conEstrella: number; bono: number; }
interface RankingResponse {
  quarterLabel: string;
  totalConNivel: number;
  totalPersonas: number;
  porNivel: Record<NivelEstrella, number>;
  personas: RankingPersona[];
  unidades: RankingUnidad[];
}

interface EstrellasConfig {
  niveles: Record<NivelEstrella, PremioNivel>;
  directoraEstrellas: { montoBase: number; montoAdicional: number; descripcion: string; imagen: string | null };
  estrellasConstantes: { monto: number; descripcion: string; imagen: string | null };
}

const NIVEL_META: Record<NivelEstrella, { label: string; color: string; bg: string; ring: string; icon: string }> = {
  zafiro:    { label: 'Zafiro',     color: 'text-blue-700',    bg: 'bg-blue-50',    ring: 'ring-blue-200',    icon: 'fa-solid fa-gem' },
  rubi:      { label: 'Rubí',       color: 'text-rose-700',    bg: 'bg-rose-50',    ring: 'ring-rose-200',    icon: 'fa-solid fa-gem' },
  diamante:  { label: 'Diamante',   color: 'text-cyan-700',    bg: 'bg-cyan-50',    ring: 'ring-cyan-200',    icon: 'fa-solid fa-gem' },
  esmeralda: { label: 'Esmeralda',  color: 'text-emerald-700', bg: 'bg-emerald-50', ring: 'ring-emerald-200', icon: 'fa-solid fa-gem' },
  perla:     { label: 'Perla',      color: 'text-purple-700',  bg: 'bg-purple-50',  ring: 'ring-purple-200',  icon: 'fa-solid fa-gem' },
  perlaPlus: { label: 'Perla Plus', color: 'text-amber-700',   bg: 'bg-amber-50',   ring: 'ring-amber-200',   icon: 'fa-solid fa-crown' },
};
const NIVEL_ORDEN: NivelEstrella[] = ['zafiro', 'rubi', 'diamante', 'esmeralda', 'perla', 'perlaPlus'];

function fmt(n: number) {
  return new Intl.NumberFormat('es-DO', { style: 'currency', currency: 'DOP', maximumFractionDigits: 0 }).format(n);
}

const I = ({ icon, className = '' }: { icon: string; className?: string }) => (
  <i className={`${icon} fa-fw ${className}`} aria-hidden="true" />
);

function ProgressBar({ percent, colorClass = 'bg-pink-500' }: { percent: number; colorClass?: string }) {
  const clamped = Math.min(Math.max(percent, 0), 100);
  return (
    <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
      <div className={`h-full rounded-full ${colorClass} transition-all duration-700`} style={{ width: `${clamped}%` }} />
    </div>
  );
}

function NivelBadge({ nivel, nivelNombre }: { nivel: NivelEstrella | null; nivelNombre: string | null }) {
  if (!nivel) return <span className="inline-block px-2.5 py-1 rounded-full text-xs font-semibold bg-gray-100 text-gray-500">Sin nivel aún</span>;
  const m = NIVEL_META[nivel];
  return (
    <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${m.bg} ${m.color} ring-1 ${m.ring}`}>
      <I icon={m.icon} className="text-[10px]" />{nivelNombre ?? m.label}
    </span>
  );
}

function PremioCard({ nivel, premio, titulo }: { nivel?: NivelEstrella; premio: PremioNivel | null; titulo: string }) {
  const m = nivel ? NIVEL_META[nivel] : null;
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex gap-3 items-center">
      <div className={`w-16 h-16 rounded-xl flex items-center justify-center flex-shrink-0 overflow-hidden ${m?.bg ?? 'bg-gray-50'}`}>
        {premio?.imagen
          ? <img src={premio.imagen} alt={titulo} className="w-full h-full object-cover" />
          : <I icon={m?.icon ?? 'fa-solid fa-gift'} className={`text-2xl ${m?.color ?? 'text-gray-300'}`} />}
      </div>
      <div className="min-w-0">
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{titulo}</p>
        {premio && premio.monto > 0 && <p className="text-lg font-bold text-gray-900">{fmt(premio.monto)}</p>}
        <p className="text-xs text-gray-500 mt-0.5 line-clamp-2">{premio?.descripcion || 'Sin descripción configurada aún.'}</p>
      </div>
    </div>
  );
}

// ─── Vista individual: "Mi Estrella" ───────────────────────────────────────
function MiEstrella() {
  const [data, setData] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<MeResponse>('/estrellas/me')
      .then(r => setData(r.data))
      .catch(() => setError('Error cargando tu progreso de Estrellas.'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="text-center py-16 text-gray-400"><I icon="fa-solid fa-spinner fa-spin" className="text-3xl" /></div>;
  if (error) return <div className="text-center py-16 text-red-500">{error}</div>;
  if (!data) return null;

  const { trimestreActual: t, siguienteNivel, premioActual, premioSiguiente } = data;
  const pct = siguienteNivel
    ? Math.round((t.bruta / (t.bruta + siguienteNivel.faltante)) * 100)
    : 100;

  return (
    <div className="space-y-5">
      {/* Header nivel actual */}
      <div className="bg-gradient-to-r from-pink-500 to-rose-600 rounded-2xl p-6 text-white">
        <p className="text-xs font-semibold opacity-80 uppercase tracking-wide">{t.label}</p>
        <div className="flex items-center gap-3 mt-1">
          <I icon={t.nivel ? NIVEL_META[t.nivel].icon : 'fa-solid fa-star'} className="text-3xl" />
          <div>
            <p className="text-2xl font-bold">{t.nivelNombre ?? 'Aún sin nivel Estrella'}</p>
            <p className="text-sm opacity-80">Compra bruta del trimestre: {fmt(t.bruta)}</p>
          </div>
        </div>
        {siguienteNivel ? (
          <div className="mt-4">
            <div className="flex justify-between text-xs mb-1 opacity-90">
              <span>Hacia {siguienteNivel.nombre}</span>
              <span>Faltan {fmt(siguienteNivel.faltante)}</span>
            </div>
            <ProgressBar percent={pct} colorClass="bg-white" />
          </div>
        ) : (
          <p className="text-sm mt-3 bg-white/15 rounded-lg px-3 py-2 inline-block">
            <I icon="fa-solid fa-crown" className="mr-1.5" />¡Alcanzaste el nivel más alto, Perla Plus!
          </p>
        )}
      </div>

      {/* Premios */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <PremioCard nivel={t.nivel ?? undefined} premio={premioActual} titulo={t.nivel ? `Tu premio: ${t.nivelNombre}` : 'Aún no tienes premio este trimestre'} />
        {siguienteNivel && <PremioCard nivel={siguienteNivel.key} premio={premioSiguiente} titulo={`Próximo premio: ${siguienteNivel.nombre}`} />}
      </div>

      {/* Estrellas Constantes */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
        <div className="flex items-center justify-between mb-3">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
            <I icon="fa-solid fa-star-half-stroke" className="mr-1.5 text-pink-500" />Estrellas Constantes — Año Mary Kay
          </p>
          {data.estrellaConstanteLogrado && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700">
              <I icon="fa-solid fa-medal" />¡Logrado!
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {data.trimestresAnio.map(tr => {
            const cumplido = tr.estado === 'completado_cumplido';
            const enCurso = tr.estado === 'en_curso';
            return (
              <div key={tr.q} className={`rounded-xl border p-3 text-center ${
                cumplido ? 'bg-emerald-50 border-emerald-200' : enCurso ? 'bg-gray-50 border-gray-200' : 'bg-red-50 border-red-200'
              }`}>
                <p className="text-[10px] font-semibold text-gray-500 uppercase">T{tr.q}</p>
                <I icon={cumplido ? 'fa-solid fa-star' : enCurso ? 'fa-regular fa-clock' : 'fa-solid fa-star-half-stroke'}
                  className={`text-lg mt-1 block ${cumplido ? 'text-emerald-500' : enCurso ? 'text-gray-400' : 'text-red-400'}`} />
                <p className="text-[11px] text-gray-500 mt-1">{tr.nivelNombre ?? (enCurso ? 'En curso' : 'Sin nivel')}</p>
              </div>
            );
          })}
        </div>
        {data.configEstrellasConstantes.monto > 0 && (
          <p className="text-xs text-gray-400 mt-3">
            Bono adicional al lograrlo: {fmt(data.configEstrellasConstantes.monto)} — {data.configEstrellasConstantes.descripcion}
          </p>
        )}
      </div>

      <p className="text-xs text-gray-400 text-center">
        Los niveles se calculan sobre tu compra Bruta de Sección 1, del trimestre fijo de Mary Kay. Datos referenciales -- consulta el reglamento oficial.
      </p>
    </div>
  );
}

// ─── Vista Directora: progreso de su unidad hacia "Directoras Estrellas" ──
function MiUnidadEstrellas() {
  const [data, setData] = useState<UnidadResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get<UnidadResponse>('/estrellas/unidad').then(r => setData(r.data)).finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="text-center py-16 text-gray-400"><I icon="fa-solid fa-spinner fa-spin" className="text-3xl" /></div>;
  if (!data) return null;

  const pct = Math.round((data.conEstrella / 5) * 100);

  return (
    <div className="space-y-5">
      <div className="bg-gradient-to-r from-purple-500 to-pink-600 rounded-2xl p-6 text-white">
        <p className="text-xs font-semibold opacity-80 uppercase tracking-wide">Directoras Estrellas — {data.quarterLabel}</p>
        <p className="text-2xl font-bold mt-1">{data.conEstrella} de 5 consultoras con Estrella</p>
        <div className="mt-3">
          <ProgressBar percent={pct} colorClass="bg-white" />
        </div>
        {data.bono > 0 ? (
          <p className="text-sm mt-3 bg-white/15 rounded-lg px-3 py-2 inline-block">
            <I icon="fa-solid fa-gift" className="mr-1.5" />Bono actual: {fmt(data.bono)}
          </p>
        ) : (
          <p className="text-sm mt-3 opacity-90">Faltan {data.faltanteParaBono} consultora(s) con nivel Estrella para desbloquear el bono.</p>
        )}
      </div>

      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-100">
          <p className="font-semibold text-gray-800 text-sm">Niveles de tu unidad este trimestre</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
              <tr>
                <th className="px-4 py-3 text-left">Nombre</th>
                <th className="px-4 py-3 text-right">Compra Bruta</th>
                <th className="px-4 py-3 text-center">Nivel</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data.miembros.map(m => (
                <tr key={m.sapUserId} className="hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <span className="font-medium text-gray-800">{m.name}</span>
                    {m.esDirectora && <span className="ml-2 text-xs bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded-full">Directora</span>}
                  </td>
                  <td className="px-4 py-3 text-right text-gray-700">{fmt(m.bruta)}</td>
                  <td className="px-4 py-3 text-center"><NivelBadge nivel={m.nivel} nivelNombre={m.nivelNombre} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ─── Super Admin: caja de configuracion de un premio (imagen + monto + descripcion) ──
function PremioConfigBox({ titulo, premio, onSave }: {
  titulo: string; premio: PremioNivel; onSave: (p: Partial<PremioNivel>) => Promise<void>;
}) {
  const [monto, setMonto] = useState(String(premio.monto || ''));
  const [descripcion, setDescripcion] = useState(premio.descripcion);
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const handleFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      setSaving(true);
      try { await onSave({ imagen: reader.result as string }); } finally { setSaving(false); }
    };
    reader.readAsDataURL(file);
  };

  const guardarTexto = async () => {
    setSaving(true);
    try { await onSave({ monto: parseFloat(monto) || 0, descripcion }); } finally { setSaving(false); }
  };

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 space-y-2.5">
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{titulo}</p>
      <div className="h-28 rounded-lg bg-gray-50 border border-dashed border-gray-200 flex items-center justify-center overflow-hidden">
        {premio.imagen ? <img src={premio.imagen} alt={titulo} className="max-h-full max-w-full object-contain" /> : <I icon="fa-solid fa-gift" className="text-3xl text-gray-300" />}
      </div>
      <button onClick={() => fileInput.current?.click()} disabled={saving}
        className="w-full px-3 py-1.5 rounded-lg text-xs font-medium bg-pink-50 text-pink-600 hover:bg-pink-100 disabled:opacity-50">
        {saving ? <I icon="fa-solid fa-spinner fa-spin" /> : <I icon="fa-solid fa-upload" />} Subir imagen
      </button>
      <input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f); }} />
      <input value={monto} onChange={e => setMonto(e.target.value)} onBlur={guardarTexto} type="number" min="0" placeholder="Monto RD$"
        className="w-full border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-pink-200" />
      <textarea value={descripcion} onChange={e => setDescripcion(e.target.value)} onBlur={guardarTexto} rows={2} placeholder="Descripción del premio"
        className="w-full border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-pink-200" />
    </div>
  );
}

// ─── Super Admin: Ranking + Config ─────────────────────────────────────────
function EstrellasSuperAdmin() {
  const [tab, setTab] = useState<'ranking' | 'config'>('ranking');
  const [ranking, setRanking] = useState<RankingResponse | null>(null);
  const [config, setConfig] = useState<EstrellasConfig | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const [rankRes, cfgRes] = await Promise.all([
        api.get<RankingResponse>('/estrellas/ranking'),
        api.get<EstrellasConfig>('/estrellas/config'),
      ]);
      setRanking(rankRes.data);
      setConfig(cfgRes.data);
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const saveNivelConfig = async (nivel: NivelEstrella, partial: Partial<PremioNivel>) => {
    const { data } = await api.put<EstrellasConfig>('/estrellas/config', { niveles: { [nivel]: partial } });
    setConfig(data);
  };
  const saveDirectoraConfig = async (partial: Partial<EstrellasConfig['directoraEstrellas']>) => {
    const { data } = await api.put<EstrellasConfig>('/estrellas/config', { directoraEstrellas: partial });
    setConfig(data);
  };
  const saveConstantesConfig = async (partial: Partial<EstrellasConfig['estrellasConstantes']>) => {
    const { data } = await api.put<EstrellasConfig>('/estrellas/config', { estrellasConstantes: partial });
    setConfig(data);
  };

  if (loading) return <div className="text-center py-16 text-gray-400"><I icon="fa-solid fa-spinner fa-spin" className="text-3xl" /></div>;

  return (
    <div className="space-y-5">
      <div className="flex gap-1 bg-gray-100 p-1 rounded-xl w-fit">
        {([['ranking', 'Ranking'], ['config', 'Configurar premios']] as const).map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tab === key ? 'bg-white shadow text-pink-700' : 'text-gray-500 hover:text-gray-700'}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'ranking' && ranking && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {NIVEL_ORDEN.map(n => (
              <div key={n} className={`rounded-xl border p-3 text-center ${NIVEL_META[n].bg} ${NIVEL_META[n].ring} ring-1`}>
                <I icon={NIVEL_META[n].icon} className={`text-lg ${NIVEL_META[n].color}`} />
                <p className={`text-xl font-bold mt-1 ${NIVEL_META[n].color}`}>{ranking.porNivel[n]}</p>
                <p className="text-[11px] text-gray-500">{NIVEL_META[n].label}</p>
              </div>
            ))}
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
            <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between">
              <p className="font-semibold text-gray-800 text-sm">Directoras Estrellas — {ranking.quarterLabel}</p>
              <span className="text-xs text-gray-400">{ranking.unidades.filter(u => u.bono > 0).length} con bono</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
                  <tr>
                    <th className="px-4 py-3 text-left">Directora</th>
                    <th className="px-4 py-3 text-left">Unidad</th>
                    <th className="px-4 py-3 text-right">Con Estrella</th>
                    <th className="px-4 py-3 text-right">Bono</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {ranking.unidades.map(u => (
                    <tr key={u.sapUserId} className={`hover:bg-gray-50 ${u.bono === 0 ? 'opacity-60' : ''}`}>
                      <td className="px-4 py-3 font-medium text-gray-900">{u.name}</td>
                      <td className="px-4 py-3 text-gray-500 text-xs">{u.unitName ?? '—'}</td>
                      <td className="px-4 py-3 text-right text-gray-700">{u.conEstrella} / {u.miembros}</td>
                      <td className="px-4 py-3 text-right font-semibold text-pink-700">{u.bono > 0 ? fmt(u.bono) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
            <div className="px-5 py-3 border-b border-gray-100">
              <p className="font-semibold text-gray-800 text-sm">Personas con nivel Estrella — {ranking.quarterLabel} ({ranking.totalConNivel} de {ranking.totalPersonas})</p>
            </div>
            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-500 text-xs uppercase sticky top-0">
                  <tr>
                    <th className="px-4 py-3 text-left">Nombre</th>
                    <th className="px-4 py-3 text-left">Unidad</th>
                    <th className="px-4 py-3 text-right">Compra Bruta</th>
                    <th className="px-4 py-3 text-center">Nivel</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {ranking.personas.map(p => (
                    <tr key={p.sapUserId} className="hover:bg-gray-50">
                      <td className="px-4 py-3 font-medium text-gray-900">{p.name}</td>
                      <td className="px-4 py-3 text-gray-500 text-xs">{p.unitName ?? '—'}</td>
                      <td className="px-4 py-3 text-right text-gray-700">{fmt(p.bruta)}</td>
                      <td className="px-4 py-3 text-center"><NivelBadge nivel={p.nivel} nivelNombre={p.nivelNombre} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'config' && config && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {NIVEL_ORDEN.map(n => (
              <PremioConfigBox key={n} titulo={NIVEL_META[n].label} premio={config.niveles[n]}
                onSave={(p) => saveNivelConfig(n, p)} />
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 space-y-2.5">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Directoras Estrellas (bono de unidad)</p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-gray-400">Bono al llegar a 5</label>
                  <input type="number" min="0" defaultValue={config.directoraEstrellas.montoBase}
                    onBlur={e => saveDirectoraConfig({ montoBase: parseFloat(e.target.value) || 0 })}
                    className="w-full border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs" />
                </div>
                <div>
                  <label className="text-[11px] text-gray-400">Adicional por estrella extra</label>
                  <input type="number" min="0" defaultValue={config.directoraEstrellas.montoAdicional}
                    onBlur={e => saveDirectoraConfig({ montoAdicional: parseFloat(e.target.value) || 0 })}
                    className="w-full border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs" />
                </div>
              </div>
              <textarea defaultValue={config.directoraEstrellas.descripcion} rows={2}
                onBlur={e => saveDirectoraConfig({ descripcion: e.target.value })}
                placeholder="Descripción" className="w-full border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs" />
            </div>

            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 space-y-2.5">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Estrellas Constantes (5to bono anual)</p>
              <input type="number" min="0" defaultValue={config.estrellasConstantes.monto}
                onBlur={e => saveConstantesConfig({ monto: parseFloat(e.target.value) || 0 })}
                placeholder="Monto RD$" className="w-full border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs" />
              <textarea defaultValue={config.estrellasConstantes.descripcion} rows={2}
                onBlur={e => saveConstantesConfig({ descripcion: e.target.value })}
                placeholder="Descripción" className="w-full border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs" />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// Periodo (trimestre fijo de estrellas Mary Kay) que se esta evaluando hoy --
// misma regla que getCurrentMkQuarter/mkQuarterLabel del backend
// (estrellas.ts): Dic-Feb, Mar-May, Jun-Ago, Sep-Nov; diciembre ya pertenece
// al T1 del año Mary Kay siguiente.
function periodoActualLabel(date: Date = new Date()): string {
  const m = date.getMonth();
  const y = date.getFullYear();
  if (m === 11) return `T1 ${y + 1} (Dic ${y} - Feb ${y + 1})`;
  if (m <= 1)   return `T1 ${y} (Dic ${y - 1} - Feb ${y})`;
  if (m <= 4)   return `T2 ${y} (Mar - May)`;
  if (m <= 7)   return `T3 ${y} (Jun - Ago)`;
  return `T4 ${y} (Sep - Nov)`;
}

export default function EstrellasPage() {
  const { user } = useAuthStore();
  const [tab, setTab] = useState<'mi' | 'unidad'>('mi');
  const tieneUnidad = user?.role === 'directora' || user?.role === 'diq';

  return (
    <Layout>
      <div className="p-4 sm:p-6 max-w-5xl mx-auto">
        <div className="mb-5">
          <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <I icon="fa-solid fa-star" className="text-pink-500" />Consultoras Estrella
            <span className="text-[10px] font-semibold bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full">Beta</span>
            <span className="text-[11px] font-semibold bg-pink-50 text-pink-700 px-2.5 py-0.5 rounded-full">
              <I icon="fa-regular fa-calendar" className="mr-1 text-[10px]" />Periodo: {periodoActualLabel()}
            </span>
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">Niveles trimestrales por compra individual — trimestres fijos Mary Kay.</p>
        </div>

        {user?.isSuperAdmin ? (
          <EstrellasSuperAdmin />
        ) : user?.role === 'empleado' ? (
          <div className="relative"><div className="mb-3 text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2"><i className="fa-solid fa-eye mr-1.5" aria-hidden="true" />Modo solo lectura</div><div className="pointer-events-none select-none"><EstrellasSuperAdmin /></div></div>
        ) : (
          <>
            {tieneUnidad && (
              <div className="flex gap-1 bg-gray-100 p-1 rounded-xl w-fit mb-5">
                {([['mi', 'Mi Estrella'], ['unidad', 'Mi Unidad']] as const).map(([key, label]) => (
                  <button key={key} onClick={() => setTab(key)}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tab === key ? 'bg-white shadow text-pink-700' : 'text-gray-500 hover:text-gray-700'}`}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            {tab === 'mi' || !tieneUnidad ? <MiEstrella /> : <MiUnidadEstrellas />}
          </>
        )}
      </div>
    </Layout>
  );
}
