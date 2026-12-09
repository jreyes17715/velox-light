import { useSearchParams } from 'react-router-dom';
import { Layout } from '../components/Layout/Layout';
import { IniciadorasContenido } from './IniciadorasPage';
import { ConsultorasContenido } from './ConsultorasPage';

// ============================================================================
// COMPRAS Y PRODUCCION (directoras y DEC) -- une las antiguas vistas
// "Compras y Produccion" (Mis Iniciadoras) y "Consultoras" en una sola pantalla
// con dos modos (25-nov-2026, pedido de Padrino):
//   - Produccion personal: mi celula de reclutamiento (iniciadoras y su equipo,
//     por niveles) + las personas de mi unidad fuera de esa cadena ("Por unidad").
//   - Produccion de grupo: toda mi unidad (por grupo SAP), con periodo
//     mes/trimestre/semestre, metas y avance.
// Ambos modos tienen historial de compras por persona. Punto de partida para
// volver atras: _respaldos/2026-11-25_antes_de_fusion/
// ============================================================================

type Vista = 'personal' | 'grupo';

export default function ComprasProduccionPage() {
  const [params, setParams] = useSearchParams();
  const vista: Vista = params.get('vista') === 'grupo' ? 'grupo' : 'personal';
  const cambiar = (v: Vista) => setParams(v === 'grupo' ? { vista: 'grupo' } : {}, { replace: true });

  return (
    <Layout>
      <div className="flex flex-col min-h-screen">
        <div className="bg-white border-b border-gray-200 px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-gray-800">Compras y Producción</h2>
            <p className="text-xs text-gray-500">
              {vista === 'personal'
                ? 'Tu producción personal: tu red de reclutamiento y las personas de tu unidad que quedaron fuera de ella'
                : 'La producción de tu grupo: todas las personas de tu unidad'}
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-gray-200 overflow-hidden text-sm" role="tablist" aria-label="Tipo de producción">
            {([['personal', 'Producción personal'], ['grupo', 'Producción de grupo']] as const).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={vista === k} onClick={() => cambiar(k)}
                className={`px-4 py-2 font-medium ${vista === k ? 'bg-pink-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex-1 p-6 max-w-6xl mx-auto w-full">
          {vista === 'personal' ? <IniciadorasContenido embebido /> : <ConsultorasContenido embebido />}
        </div>
      </div>
    </Layout>
  );
}
