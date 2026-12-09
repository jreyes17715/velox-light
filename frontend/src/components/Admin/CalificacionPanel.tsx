import { useEffect, useMemo, useState } from 'react';
import api from '../../utils/api';
import { ESTADO_CAL, fmtFechaCal } from '../Common/CalificacionCard';

// Lista Super Admin: personas nuevas en su etapa de calificacion (90 dias, RD$40,000 brutos Seccion 1).

interface Fila {
  userId: string;
  sapUserId: string;
  name: string;
  role: string;
  inicio: string;
  fin: string;
  diasRestantes: number;
  produccion: number;
  meta: number;
  falta: number;
  pct: number;
  estado: 'en_proceso' | 'calificada' | 'no_calificada';
  directora: string | null;
  iniciadora: string | null;
}
interface Resp {
  meta: number;
  dias: number;
  resumen: { total: number; enProceso: number; calificadas: number; noCalificadas: number };
  data: Fila[];
}

const fmt = (n: number) => new Intl.NumberFormat('es-DO', { style: 'currency', currency: 'DOP', maximumFractionDigits: 0 }).format(n);
const ROL: Record<string, string> = { consultora: 'Consultora', iniciadora: 'Iniciadora', diq: 'DEC', directora: 'Directora' };

export function CalificacionPanel() {
  const [resp, setResp] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [estado, setEstado] = useState('');
  const [q, setQ] = useState('');
  const [dias, setDias] = useState('180');

  useEffect(() => {
    setLoading(true); setError(null);
    api.get<Resp>('/calificacion/lista', { params: { dias } })
      .then(r => setResp(r.data))
      .catch(e => setError(e.response?.data?.error ?? 'Error cargando la lista'))
      .finally(() => setLoading(false));
  }, [dias]);

  const filas = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (resp?.data ?? []).filter(f =>
      (!estado || f.estado === estado) &&
      (!term || f.name.toLowerCase().includes(term) || f.sapUserId.toLowerCase().includes(term)
        || (f.directora ?? '').toLowerCase().includes(term) || (f.iniciadora ?? '').toLowerCase().includes(term)));
  }, [resp, estado, q]);

  const r = resp?.resumen;
  const chips: { key: string; label: string; n: number }[] = [
    { key: '',              label: 'Todas',         n: r?.total ?? 0 },
    { key: 'en_proceso',    label: 'En proceso',    n: r?.enProceso ?? 0 },
    { key: 'calificada',    label: 'Calificadas',   n: r?.calificadas ?? 0 },
    { key: 'no_calificada', label: 'No calificadas', n: r?.noCalificadas ?? 0 },
  ];

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl border border-gray-100 p-5">
        <h2 className="font-semibold text-gray-800 text-sm">Personas calificadas</h2>
        <p className="text-xs text-gray-500 mt-1">
          Personas nuevas que en sus primeros {resp?.dias ?? 90} días desde el registro en SAP compran
          {' '}{fmt(resp?.meta ?? 40000)} brutos de Sección 1 (menos notas de crédito). Se muestran las registradas en los últimos {dias} días.
        </p>

        <div className="flex flex-wrap items-center gap-2 mt-4">
          {chips.map(c => (
            <button key={c.key} onClick={() => setEstado(c.key)}
              className={`text-xs font-semibold px-3 py-1.5 rounded-full border ${estado === c.key ? 'bg-pink-600 text-white border-pink-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}>
              {c.label} ({c.n})
            </button>
          ))}
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar nombre, código, directora o iniciadora"
            className="flex-1 min-w-[200px] border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300" />
          <select value={dias} onChange={e => setDias(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm">
            <option value="90">Registradas últimos 90 días</option>
            <option value="180">Registradas últimos 180 días</option>
            <option value="365">Registradas último año</option>
          </select>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-gray-100 overflow-x-auto">
        {loading ? (
          <p className="p-6 text-sm text-gray-400">Cargando…</p>
        ) : error ? (
          <p className="p-6 text-sm text-red-600">{error}</p>
        ) : filas.length === 0 ? (
          <p className="p-6 text-sm text-gray-400">No hay personas con esos filtros.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-400 border-b border-gray-100">
                <th className="py-3 px-4">Persona</th>
                <th className="px-3">Directora</th>
                <th className="px-3">Iniciadora</th>
                <th className="px-3">Registro</th>
                <th className="px-3 min-w-[170px]">Avance</th>
                <th className="px-3 text-right">Le falta</th>
                <th className="px-3 text-right">Días</th>
                <th className="px-3">Estado</th>
              </tr>
            </thead>
            <tbody>
              {filas.map(f => {
                const e = ESTADO_CAL[f.estado];
                return (
                  <tr key={f.sapUserId} className="border-b border-gray-50 hover:bg-gray-50/60">
                    <td className="py-2.5 px-4">
                      <p className="font-medium text-gray-800">{f.name}</p>
                      <p className="text-[11px] text-gray-400">{f.sapUserId} · {ROL[f.role] ?? f.role}</p>
                    </td>
                    <td className="px-3 text-gray-600">{f.directora ?? '—'}</td>
                    <td className="px-3 text-gray-600">{f.iniciadora ?? '—'}</td>
                    <td className="px-3 text-gray-500 whitespace-nowrap">{fmtFechaCal(f.inicio)}</td>
                    <td className="px-3">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
                          <div className={`h-full ${e.bar}`} style={{ width: `${f.pct}%` }} />
                        </div>
                        <span className="text-xs font-semibold text-gray-700 whitespace-nowrap">{fmt(f.produccion)}</span>
                      </div>
                    </td>
                    <td className="px-3 text-right font-semibold text-gray-800 whitespace-nowrap">{f.falta > 0 ? fmt(f.falta) : '—'}</td>
                    <td className="px-3 text-right text-gray-500">{f.estado === 'en_proceso' ? f.diasRestantes : '—'}</td>
                    <td className="px-3"><span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${e.chip}`}>{e.label}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
