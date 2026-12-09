import { useCallback, useEffect, useState } from 'react';
import api from '../../utils/api';

// Correccion manual de la fecha de una compra (Super Admin).
// Caso: pedido confirmado un dia pero facturado en SAP con otra fecha (cierre de mes).
// La fecha corregida mueve la compra de mes en toda la web y el sync no la pisa.

interface FilaCompra {
  id: string;
  sapOrderId: string;
  sapDocNum: number | null;
  userId: string;
  userName: string;
  amount: number;
  status: string;
  saleDate: string;
  saleDateManual: boolean;
  saleDateOriginal: string | null;
  saleDateNote: string | null;
}

const fmt = (n: number) => new Intl.NumberFormat('es-DO', { style: 'currency', currency: 'DOP', maximumFractionDigits: 0 }).format(n);
// Las fechas de SAP se guardan a medianoche UTC: se muestran en UTC para no correrlas un dia.
const fmtFecha = (iso: string) => new Date(iso).toLocaleDateString('es-DO', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });
const aInput = (iso: string) => iso.slice(0, 10);

const ESTADO: Record<string, string> = { completed: 'Cerrado (facturado)', pending: 'Abierto en SAP', cancelled: 'Cancelado' };

export function FechasCompraPanel() {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<FilaCompra[]>([]);
  const [corregidas, setCorregidas] = useState<FilaCompra[]>([]);
  const [fechas, setFechas] = useState<Record<string, string>>({});
  const [notas, setNotas] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [buscado, setBuscado] = useState(false);

  const cargarCorregidas = useCallback(async () => {
    try {
      const r = await api.get<{ data: FilaCompra[] }>('/superadmin/sale-dates');
      setCorregidas(r.data.data);
    } catch { /* silencioso */ }
  }, []);

  useEffect(() => { cargarCorregidas(); }, [cargarCorregidas]);

  const buscar = async () => {
    if (!q.trim()) return;
    setLoading(true); setMsg(null);
    try {
      const r = await api.get<{ data: FilaCompra[] }>('/superadmin/sale-dates', { params: { q: q.trim() } });
      setRows(r.data.data);
      setFechas(Object.fromEntries(r.data.data.map(f => [f.id, aInput(f.saleDate)])));
      setBuscado(true);
    } catch (e: any) {
      setMsg({ ok: false, text: e.response?.data?.error ?? 'No se pudo buscar' });
    } finally { setLoading(false); }
  };

  const actualizarFila = (nueva: FilaCompra) => {
    setRows(prev => prev.map(f => (f.id === nueva.id ? nueva : f)));
    setFechas(prev => ({ ...prev, [nueva.id]: aInput(nueva.saleDate) }));
  };

  const guardar = async (f: FilaCompra) => {
    const date = fechas[f.id];
    if (!date) return;
    setMsg(null);
    try {
      const r = await api.put<{ data: FilaCompra }>(`/superadmin/sale-dates/${f.id}`, { date, note: notas[f.id] || undefined });
      actualizarFila(r.data.data);
      setMsg({ ok: true, text: `Pedido ${f.sapDocNum ?? f.sapOrderId}: fecha movida al ${fmtFecha(r.data.data.saleDate)}` });
      cargarCorregidas();
    } catch (e: any) {
      setMsg({ ok: false, text: e.response?.data?.error ?? 'No se pudo guardar' });
    }
  };

  const deshacer = async (f: FilaCompra) => {
    setMsg(null);
    try {
      const r = await api.delete<{ data: FilaCompra }>(`/superadmin/sale-dates/${f.id}`);
      actualizarFila(r.data.data);
      setMsg({ ok: true, text: `Pedido ${f.sapDocNum ?? f.sapOrderId}: se restauro la fecha de SAP (${fmtFecha(r.data.data.saleDate)})` });
      cargarCorregidas();
    } catch (e: any) {
      setMsg({ ok: false, text: e.response?.data?.error ?? 'No se pudo deshacer' });
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-xl border border-gray-100 p-5">
        <h2 className="font-semibold text-gray-800 text-sm mb-1">Corregir fecha de una compra</h2>
        <p className="text-xs text-gray-500 mb-4">
          Para pedidos confirmados un dia pero facturados en SAP con otra fecha (por ejemplo, cierre de mes).
          La compra pasa al mes de la fecha que pongas, en toda la web, y el sync no la vuelve a cambiar.
        </p>
        <form onSubmit={e => { e.preventDefault(); buscar(); }} className="flex gap-2">
          <input
            value={q} onChange={e => setQ(e.target.value)}
            placeholder="Numero del pedido (DocNum) o DocEntry"
            className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300"
          />
          <button type="submit" disabled={loading || !q.trim()}
            className="bg-pink-600 hover:bg-pink-700 disabled:opacity-50 text-white text-sm font-semibold px-4 py-2 rounded-lg">
            {loading ? 'Buscando…' : 'Buscar'}
          </button>
        </form>

        {msg && (
          <p className={`mt-3 text-xs rounded-lg px-3 py-2 border ${msg.ok ? 'bg-green-50 border-green-100 text-green-700' : 'bg-red-50 border-red-100 text-red-700'}`}>{msg.text}</p>
        )}

        {buscado && rows.length === 0 && <p className="mt-4 text-sm text-gray-400">No se encontro ningun pedido con ese numero.</p>}

        <div className="mt-4 space-y-3">
          {rows.map(f => (
            <div key={f.id} className="border border-gray-100 rounded-lg p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-gray-800">Pedido {f.sapDocNum ?? f.sapOrderId} · {f.userName}</p>
                  <p className="text-xs text-gray-500">
                    {f.userId} · {fmt(f.amount)} · {ESTADO[f.status] ?? f.status}
                  </p>
                </div>
                <div className="text-right text-xs text-gray-500">
                  <p>Fecha actual: <b className="text-gray-800">{fmtFecha(f.saleDate)}</b></p>
                  {f.saleDateManual && f.saleDateOriginal && (
                    <p className="text-amber-600">Corregida a mano · fecha en SAP: {fmtFecha(f.saleDateOriginal)}</p>
                  )}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input type="date" value={fechas[f.id] ?? ''} onChange={e => setFechas(p => ({ ...p, [f.id]: e.target.value }))}
                  className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm" />
                <input value={notas[f.id] ?? f.saleDateNote ?? ''} onChange={e => setNotas(p => ({ ...p, [f.id]: e.target.value }))}
                  placeholder="Nota (opcional)" maxLength={200}
                  className="flex-1 min-w-[160px] border border-gray-300 rounded-lg px-3 py-1.5 text-sm" />
                <button onClick={() => guardar(f)}
                  disabled={!fechas[f.id] || fechas[f.id] === aInput(f.saleDate)}
                  className="bg-pink-600 hover:bg-pink-700 disabled:opacity-40 text-white text-sm font-semibold px-3 py-1.5 rounded-lg">
                  Guardar fecha
                </button>
                {f.saleDateManual && (
                  <button onClick={() => deshacer(f)} className="text-sm text-gray-600 hover:text-gray-900 border border-gray-300 rounded-lg px-3 py-1.5">
                    Deshacer
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-xl border border-gray-100 p-5">
        <h2 className="font-semibold text-gray-800 text-sm mb-3">Fechas corregidas a mano ({corregidas.length})</h2>
        {corregidas.length === 0 ? (
          <p className="text-sm text-gray-400">Todavia no hay compras con fecha corregida.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-400 border-b border-gray-100">
                  <th className="py-2 pr-3">Pedido</th><th className="pr-3">Persona</th><th className="pr-3 text-right">Monto</th>
                  <th className="pr-3">Fecha en SAP</th><th className="pr-3">Fecha usada</th><th>Nota</th>
                </tr>
              </thead>
              <tbody>
                {corregidas.map(f => (
                  <tr key={f.id} className="border-b border-gray-50">
                    <td className="py-2 pr-3 font-medium">{f.sapDocNum ?? f.sapOrderId}</td>
                    <td className="pr-3">{f.userName}</td>
                    <td className="pr-3 text-right">{fmt(f.amount)}</td>
                    <td className="pr-3 text-gray-500">{f.saleDateOriginal ? fmtFecha(f.saleDateOriginal) : '—'}</td>
                    <td className="pr-3 font-semibold text-pink-700">{fmtFecha(f.saleDate)}</td>
                    <td className="text-gray-500 text-xs">{f.saleDateNote ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
