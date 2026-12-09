import { useEffect, useState } from 'react';
import api from '../utils/api';
import { Layout } from '../components/Layout/Layout';

// Tarjetas de motivacion / avisos a mi equipo (16-oct-2026).
// Usa el modulo de notificaciones: llega a la campanita (y como popup si se marca).

interface Persona { id: string; sapUserId: string; name: string; role: string }
interface Envio { id: string; titulo: string; mensaje: string; popup: boolean; audienciaLabel: string; recipients: number; createdAt: string }

const PLANTILLAS = [
  { e: '🌟', t: '¡Lo estás haciendo increíble!', m: 'Quiero reconocer tu esfuerzo y dedicación. ¡Sigue brillando!' },
  { e: '💪', t: '¡Tú puedes con esta meta!', m: 'Estamos cerca del cierre del mes. Un último empujón y lo logramos juntas.' },
  { e: '🎉', t: '¡Felicidades por tu logro!', m: 'Gracias por tu constancia. Tu resultado nos inspira a todas.' },
  { e: '💖', t: 'Gracias por ser parte del equipo', m: 'Me siento orgullosa de trabajar contigo. ¡Cuenta conmigo siempre!' },
];

export default function TarjetasPage() {
  const [equipo, setEquipo] = useState<Persona[]>([]);
  const [puede, setPuede] = useState(true);
  const [cargando, setCargando] = useState(true);
  const [envios, setEnvios] = useState<Envio[]>([]);
  const [destino, setDestino] = useState<'equipo' | 'persona'>('equipo');
  const [persona, setPersona] = useState('');
  const [titulo, setTitulo] = useState('');
  const [mensaje, setMensaje] = useState('');
  const [popup, setPopup] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);

  const cargarEnvios = () => api.get('/notificaciones/mis-envios').then(r => setEnvios(r.data.items ?? [])).catch(() => {});

  useEffect(() => {
    api.get('/notificaciones/mi-equipo')
      .then(r => { setEquipo(r.data.items ?? []); setPuede(!!r.data.puede); })
      .catch(() => setPuede(false))
      .finally(() => setCargando(false));
    cargarEnvios();
  }, []);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (destino === 'persona' && !persona) { setMsg({ ok: false, t: 'Elige a quién enviarle la tarjeta' }); return; }
    setEnviando(true);
    try {
      const { data } = await api.post('/notificaciones/enviar', { titulo, mensaje, popup, destino, valor: persona });
      setMsg({ ok: true, t: `Tarjeta enviada a ${data.recipients} persona(s)` });
      setTitulo(''); setMensaje('');
      cargarEnvios();
    } catch (err: any) {
      setMsg({ ok: false, t: err.response?.data?.error ?? 'No se pudo enviar' });
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Layout>
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">Enviar tarjetas</h1>
          <p className="text-sm text-gray-500">Envía mensajes de motivación o avisos a las personas a tu cargo. Les llegan a su campanita de notificaciones.</p>
        </div>

        {cargando ? <p className="text-gray-400">Cargando…</p> : !puede ? (
          <div className="bg-white rounded-xl border border-gray-100 p-6 text-gray-500 text-sm">No tienes personas a tu cargo para enviar tarjetas.</div>
        ) : (
          <form onSubmit={enviar} className="bg-white rounded-xl border border-gray-100 shadow-sm p-5 space-y-4">
            <div>
              <p className="text-xs font-semibold text-gray-500 uppercase mb-2">Plantillas rápidas</p>
              <div className="flex flex-wrap gap-2">
                {PLANTILLAS.map(p => (
                  <button type="button" key={p.t} onClick={() => { setTitulo(`${p.e} ${p.t}`.slice(0, 120)); setMensaje(p.m); }}
                    className="text-xs px-3 py-1.5 rounded-full bg-pink-50 text-pink-700 hover:bg-pink-100">
                    {p.e} {p.t}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Para</label>
                <select value={destino} onChange={e => setDestino(e.target.value as 'equipo' | 'persona')}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm">
                  <option value="equipo">Todo mi equipo ({equipo.length})</option>
                  <option value="persona">Una persona</option>
                </select>
              </div>
              {destino === 'persona' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Persona</label>
                  <select value={persona} onChange={e => setPersona(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm">
                    <option value="">Selecciona…</option>
                    {equipo.map(p => <option key={p.id} value={p.sapUserId}>{p.name}</option>)}
                  </select>
                </div>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Título <span className="text-gray-400">({titulo.length}/120)</span></label>
              <input value={titulo} maxLength={120} onChange={e => setTitulo(e.target.value)} required
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Mensaje <span className="text-gray-400">({mensaje.length}/400)</span></label>
              <textarea value={mensaje} maxLength={400} rows={4} onChange={e => setMensaje(e.target.value)} required
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
              <p className="text-xs text-gray-400 mt-1">Se firmará con tu nombre automáticamente.</p>
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={popup} onChange={e => setPopup(e.target.checked)} />
              Mostrar también como ventana emergente al entrar
            </label>

            {msg && <div className={`text-sm rounded-lg px-3 py-2 ${msg.ok ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>{msg.t}</div>}

            <button disabled={enviando} className="bg-pink-600 hover:bg-pink-700 disabled:opacity-50 text-white font-semibold px-5 py-2 rounded-lg text-sm">
              {enviando ? 'Enviando…' : 'Enviar tarjeta'}
            </button>
          </form>
        )}

        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
          <h2 className="font-semibold text-gray-800 mb-3">Mis envíos recientes</h2>
          {envios.length === 0 ? <p className="text-sm text-gray-400">Aún no has enviado tarjetas.</p> : (
            <ul className="divide-y divide-gray-100">
              {envios.map(x => (
                <li key={x.id} className="py-3">
                  <div className="flex justify-between gap-3">
                    <p className="font-medium text-gray-800 text-sm">{x.titulo}</p>
                    <span className="text-xs text-gray-400 whitespace-nowrap">{new Date(x.createdAt).toLocaleString('es-DO')}</span>
                  </div>
                  <p className="text-sm text-gray-600 whitespace-pre-line">{x.mensaje}</p>
                  <p className="text-xs text-gray-400 mt-1">Para: {x.audienciaLabel} · {x.recipients} persona(s){x.popup ? ' · con popup' : ''}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Layout>
  );
}
