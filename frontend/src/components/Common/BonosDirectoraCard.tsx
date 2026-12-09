import { useEffect, useState } from 'react';
import api from '../../utils/api';
import { formatCurrency } from '../../utils/formatters';

// Bonos Incentivos para Directoras (folleto Mary Kay RD). Solo se monta para
// perfiles de directora. Los datos vienen de GET /api/bonos/directora.

interface MesBono {
  key: string; label: string; actual: boolean;
  reclutas: { name: string; compra: number; califica: boolean }[];
  reclutasCalificadas: number; bonoReclutamiento: number;
  unidadCalificadas: number; bonoCrecimiento: number; faltaCrecimiento: number;
}
interface Bonos {
  directora: { id: string; name: string };
  mkYear: number;
  config: {
    compraCalificada: number; reclutamientoBono: number; crecimientoMin: number; crecimientoBase: number;
    crecimientoExtra: number; estrellaBase: number; estrellaExtra: number; nuevaDirectoraBono: number;
  };
  estrella: { trimestres: { q: number; label: string; estado: string; conEstrella: number; faltante: number; bono: number }[] };
  constancia: { trimestresCumplidos: number; logrado: boolean; monto: number; detalle: { q: number; estado: string; cumple: boolean }[] };
  reclutamiento: { meses: MesBono[] };
  crecimiento: { meses: MesBono[] };
  nuevasDirectoras: { completadas: { name: string }[]; enProceso: { name: string }[]; bono: number; total: number };
  sinFechaIngreso: number;
  totalGanado: number;
}

const estadoTxt: Record<string, string> = { cerrado: 'Cerrado', en_curso: 'En curso', futuro: 'Próximo' };

function Bono({ n, titulo, children }: { n: number; titulo: string; children: React.ReactNode }) {
  return (
    <div className="border border-pink-100 rounded-xl p-4 bg-white">
      <h4 className="font-bold text-pink-700 text-sm mb-2">{n}. {titulo}</h4>
      {children}
    </div>
  );
}

export function BonosDirectoraCard({ directoraId, esPropio }: { directoraId: string; esPropio: boolean }) {
  const [d, setD] = useState<Bonos | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    api.get<Bonos>('/bonos/directora', { params: esPropio ? {} : { userId: directoraId } })
      .then(r => { if (!off) setD(r.data); })
      .catch(() => { if (!off) setErr('No se pudieron cargar los bonos.'); });
    return () => { off = true; };
  }, [directoraId, esPropio]);

  if (err) return <div className="bg-white rounded-xl border border-gray-200 p-4 text-sm text-red-600">{err}</div>;
  if (!d) return null;
  const c = d.config;
  const mesActual = d.reclutamiento.meses.find(m => m.actual) ?? d.reclutamiento.meses[d.reclutamiento.meses.length - 1];
  const crecActual = d.crecimiento.meses.find(m => m.actual) ?? d.crecimiento.meses[d.crecimiento.meses.length - 1];
  const totRecl = d.reclutamiento.meses.reduce((s, m) => s + m.bonoReclutamiento, 0);
  const totCrec = d.crecimiento.meses.reduce((s, m) => s + m.bonoCrecimiento, 0);
  const tActual = d.estrella.trimestres.find(t => t.estado === 'en_curso') ?? d.estrella.trimestres[0];

  return (
    <div className="bg-pink-50/60 rounded-xl border border-pink-200 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-bold text-gray-900 text-lg"><i className="fa-solid fa-gift text-pink-600 mr-2" />Bonos incentivos para directoras</h3>
          <p className="text-xs text-gray-500">Año Mary Kay {d.mkYear}. Avance calculado con tu producción bruta (con ITBIS) de SAP.</p>
        </div>
        <div className="text-right">
          <p className="text-[11px] text-gray-500">Acumulado del año (trimestres cerrados + meses)</p>
          <p className="text-xl font-bold text-pink-700">{formatCurrency(d.totalGanado)}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Bono n={1} titulo="Bono Directora Estrella">
          <p className="text-xs text-gray-600 mb-2">{formatCurrency(c.estrellaBase)} en CCN con 5+ Consultoras Estrella en tu unidad al cerrar el trimestre, más {formatCurrency(c.estrellaExtra)} por cada estrella extra desde la sexta.</p>
          <div className="space-y-1">
            {d.estrella.trimestres.map(t => (
              <div key={t.q} className={`flex items-center justify-between text-xs rounded px-2 py-1 ${t.q === tActual.q ? 'bg-pink-100' : 'bg-gray-50'}`}>
                <span className="text-gray-700">T{t.q} · {estadoTxt[t.estado]}</span>
                <span className="text-gray-600">{t.conEstrella} estrella{t.conEstrella === 1 ? '' : 's'}{t.faltante > 0 && t.estado !== 'futuro' ? ` · faltan ${t.faltante}` : ''}</span>
                <span className="font-semibold text-gray-800 w-24 text-right">{t.bono > 0 ? formatCurrency(t.bono) : '—'}</span>
              </div>
            ))}
          </div>
        </Bono>

        <Bono n={2} titulo="Bono de Constancia">
          <p className="text-xs text-gray-600 mb-2">Al alcanzar los 4 trimestres de Estrellas recibes un bono adicional según el nivel de estrella alcanzado.</p>
          <div className="flex gap-1.5 mb-2">
            {d.constancia.detalle.map(t => (
              <span key={t.q} className={`flex-1 text-center text-xs rounded px-2 py-1 font-medium ${t.cumple ? 'bg-green-100 text-green-700' : t.estado === 'cerrado' ? 'bg-red-50 text-red-600' : 'bg-gray-100 text-gray-500'}`}>T{t.q}{t.cumple ? ' ✓' : ''}</span>
            ))}
          </div>
          <p className="text-sm text-gray-800"><b>{d.constancia.trimestresCumplidos}/4</b> trimestres con estrella{d.constancia.logrado ? ' — ¡Constancia lograda!' : ''}</p>
          {d.constancia.monto > 0 && <p className="text-[11px] text-gray-500 mt-1">Referencia configurada: {formatCurrency(d.constancia.monto)}</p>}
        </Bono>

        <Bono n={3} titulo="Bono de Reclutamiento">
          <p className="text-xs text-gray-600 mb-2">{formatCurrency(c.reclutamientoBono)} en CCN por cada nueva consultora personal con compra calificada de {formatCurrency(c.compraCalificada)} en el mes.</p>
          {mesActual && (
            <>
              <p className="text-sm text-gray-800 mb-1">{mesActual.label}: <b>{mesActual.reclutasCalificadas}</b> calificada{mesActual.reclutasCalificadas === 1 ? '' : 's'} → <b className="text-pink-700">{formatCurrency(mesActual.bonoReclutamiento)}</b></p>
              {mesActual.reclutas.length === 0
                ? <p className="text-xs text-gray-400">Sin nuevas consultoras personales este mes.</p>
                : mesActual.reclutas.map(r => (
                  <div key={r.name} className="flex justify-between text-xs py-0.5">
                    <span className="text-gray-700 truncate pr-2">{r.name}</span>
                    <span className={r.califica ? 'text-green-700 font-semibold' : 'text-gray-500'}>{formatCurrency(r.compra)}{r.califica ? ' ✓' : ''}</span>
                  </div>))}
            </>
          )}
          <p className="text-[11px] text-gray-500 mt-2">Acumulado del año: {formatCurrency(totRecl)}</p>
        </Bono>

        <Bono n={4} titulo="Bono por Crecimiento de Unidad">
          <p className="text-xs text-gray-600 mb-2">{formatCurrency(c.crecimientoBase)} en CCN con {c.crecimientoMin}+ nuevas consultoras calificadas en tu unidad, más {formatCurrency(c.crecimientoExtra)} por cada una extra desde la quinta.</p>
          {crecActual && (
            <>
              <p className="text-sm text-gray-800">{crecActual.label}: <b>{crecActual.unidadCalificadas}</b> nueva{crecActual.unidadCalificadas === 1 ? '' : 's'} calificada{crecActual.unidadCalificadas === 1 ? '' : 's'}
                {crecActual.faltaCrecimiento > 0 ? ` · faltan ${crecActual.faltaCrecimiento}` : ''}</p>
              <p className="text-sm mt-1">Bono del mes: <b className="text-pink-700">{crecActual.bonoCrecimiento > 0 ? formatCurrency(crecActual.bonoCrecimiento) : '—'}</b></p>
            </>
          )}
          <p className="text-[11px] text-gray-500 mt-2">Acumulado del año: {formatCurrency(totCrec)}</p>
        </Bono>

        <div className="lg:col-span-2">
          <Bono n={5} titulo="Bono por Desarrollo de Nuevas Directoras">
            <p className="text-xs text-gray-600 mb-2">{formatCurrency(c.nuevaDirectoraBono)} <b>en efectivo</b> por cada nueva directora desarrollada en tu unidad. Es el único bono entregado en efectivo.</p>
            <div className="flex flex-wrap gap-x-8 gap-y-1 text-sm">
              <span>Nuevas directoras este año: <b>{d.nuevasDirectoras.completadas.length}</b> → <b className="text-pink-700">{formatCurrency(d.nuevasDirectoras.total)}</b></span>
              {d.nuevasDirectoras.completadas.length > 0 && <span className="text-xs text-gray-500">{d.nuevasDirectoras.completadas.map(x => x.name).join(', ')}</span>}
            </div>
            {d.nuevasDirectoras.enProceso.length > 0 && (
              <p className="text-xs text-gray-500 mt-1">En proceso DEC: {d.nuevasDirectoras.enProceso.map(x => x.name).join(', ')}</p>
            )}
          </Bono>
        </div>
      </div>

      <p className="text-[11px] text-gray-500">
        Referencial: la compra calificada se mide con la compra bruta del mes y “nueva” es la fecha de alta en SAP. Los montos oficiales los confirma la administración.
        {d.sinFechaIngreso > 0 && ` ${d.sinFechaIngreso} persona(s) de tu equipo aún no tienen fecha de alta cargada (se llena en el próximo sync de usuarios).`}
      </p>
    </div>
  );
}
