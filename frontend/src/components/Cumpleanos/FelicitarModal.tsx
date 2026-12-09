import { useMemo, useState } from 'react';
import api from '../../utils/api';
import { CumpleItem } from '../../utils/cumpleanos';

// Plantillas genericas de felicitacion de cumpleaños (16-oct-2026).
// La persona elige un diseño, edita el mensaje y: lo envia a su campanita de
// notificaciones, descarga la tarjeta como imagen (para WhatsApp) o copia el texto.

interface Plantilla {
  id: string; nombre: string; emoji: string; c1: string; c2: string; texto: string; titulo: string; msg: string;
  confeti?: boolean; // fondo blanco con globos, banderines y confeti dibujados (diseño propio)
}

const PLANTILLAS: Plantilla[] = [
  { id: 'confeti', nombre: 'Confeti', emoji: '🎈', c1: '#7c3aed', c2: '#f59e0b', texto: '#4c1d95', titulo: 'Feliz cumpleaños, {n}',
    msg: 'Te deseo mucha felicidad en este nuevo año que comienza. ¡Que se cumplan todos tus sueños!', confeti: true },
  { id: 'rosa',    nombre: 'Rosa clásico', emoji: '🎂', c1: '#ec4899', c2: '#f9a8d4', texto: '#ffffff', titulo: '¡Feliz cumpleaños, {n}!',
    msg: 'Hoy celebramos tu vida y todo lo bueno que aportas al equipo. ¡Que este nuevo año te llene de bendiciones y éxitos!' },
  { id: 'dorado',  nombre: 'Dorado elegante', emoji: '✨', c1: '#b45309', c2: '#fbbf24', texto: '#ffffff', titulo: '¡Feliz cumpleaños, {n}!',
    msg: 'Eres una mujer brillante y valiosa. Que este nuevo año de vida esté lleno de logros, salud y mucha alegría.' },
  { id: 'flores',  nombre: 'Flores', emoji: '🌸', c1: '#be185d', c2: '#fda4af', texto: '#ffffff', titulo: '¡Un día muy especial, {n}!',
    msg: 'Te deseo un cumpleaños tan hermoso como tú. Gracias por tu cariño y tu entrega. ¡Disfruta tu día!' },
  { id: 'fiesta',  nombre: 'Fiesta', emoji: '🎉', c1: '#7c3aed', c2: '#f472b6', texto: '#ffffff', titulo: '¡A celebrar, {n}!',
    msg: '¡Hoy es tu día! Que no falten la risa, el pastel y las personas que más quieres. ¡Feliz cumpleaños!' },
  { id: 'fe',      nombre: 'Bendiciones', emoji: '🙏', c1: '#0f766e', c2: '#5eead4', texto: '#ffffff', titulo: 'Dios te bendiga, {n}',
    msg: 'Que Dios te colme de salud, paz y prosperidad en este nuevo año. ¡Feliz cumpleaños, que sea un día maravilloso!' },
  { id: 'meta',    nombre: 'Motivación', emoji: '🌟', c1: '#1d4ed8', c2: '#93c5fd', texto: '#ffffff', titulo: '¡Feliz cumpleaños, {n}!',
    msg: 'Que este nuevo año te traiga metas cumplidas y sueños hechos realidad. ¡Estoy orgullosa de ti y cuentas conmigo!' },
];

const primerNombre = (n: string) => n.trim().split(/\s+/)[0] ?? n;

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = []; let line = '';
  for (const w of text.split(/\s+/)) {
    const t = line ? `${line} ${w}` : w;
    if (ctx.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t;
  }
  if (line) out.push(line);
  return out;
}

const PALETA = ['#7c3aed', '#f59e0b', '#ec4899', '#14b8a6', '#f97316', '#3b82f6'];

function render(p: Plantilla, titulo: string, mensaje: string, firma: string): HTMLCanvasElement | null {
  const W = 1080, H = 1080;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d'); if (!ctx) return null;
  ctx.textAlign = 'center';
  let y: number;
  if (p.confeti) {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    // Banderines arriba (diseño propio: guirnalda recta de triangulos)
    for (let i = 0; i < 12; i++) {
      const x = 60 + i * 85;
      ctx.fillStyle = PALETA[i % PALETA.length];
      ctx.beginPath(); ctx.moveTo(x, 40); ctx.lineTo(x + 70, 40); ctx.lineTo(x + 35, 130); ctx.closePath(); ctx.fill();
    }
    ctx.strokeStyle = '#9ca3af'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(40, 40); ctx.lineTo(W - 40, 40); ctx.stroke();
    // Globos en las esquinas inferiores
    const globo = (x: number, yy: number, r: number, c: string) => {
      ctx.fillStyle = c; ctx.globalAlpha = 0.85;
      ctx.beginPath(); ctx.ellipse(x, yy, r, r * 1.2, 0, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
      ctx.strokeStyle = '#9ca3af'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x, yy + r * 1.2); ctx.lineTo(x + 10, yy + r * 1.2 + 120); ctx.stroke();
    };
    globo(120, 880, 70, PALETA[0]); globo(230, 920, 60, PALETA[2]); globo(W - 120, 880, 70, PALETA[3]); globo(W - 230, 920, 60, PALETA[1]);
    // Confeti
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 70; i++) {
      const x = rnd() * W, yy = 150 + rnd() * 800;
      if (x > 220 && x < W - 220 && yy > 300 && yy < 850) continue; // zona de texto limpia
      ctx.fillStyle = PALETA[Math.floor(rnd() * PALETA.length)];
      ctx.save(); ctx.translate(x, yy); ctx.rotate(rnd() * Math.PI); ctx.fillRect(-8, -4, 16, 8); ctx.restore();
    }
    ctx.fillStyle = p.texto;
    ctx.font = 'bold 84px Georgia, serif'; y = 400;
    for (const l of wrap(ctx, titulo, W - 300)) { ctx.fillText(l, W / 2, y); y += 96; }
    ctx.font = '44px Georgia, serif'; y += 30;
    for (const l of wrap(ctx, mensaje, W - 360)) { ctx.fillText(l, W / 2, y); y += 62; }
    ctx.font = 'italic 44px Georgia, serif'; ctx.fillText(`— ${firma}`, W / 2, 900);
    return cv;
  }
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, p.c1); g.addColorStop(1, p.c2);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath(); ctx.arc(W - 120, 140, 260, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(120, H - 100, 220, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = p.texto;
  ctx.font = '200px serif'; ctx.fillText(p.emoji, W / 2, 330);
  ctx.font = 'bold 76px Georgia, serif';
  y = 470;
  for (const l of wrap(ctx, titulo, W - 200)) { ctx.fillText(l, W / 2, y); y += 90; }
  ctx.font = '44px Georgia, serif'; y += 30;
  for (const l of wrap(ctx, mensaje, W - 260)) { ctx.fillText(l, W / 2, y); y += 62; }
  ctx.font = 'italic 46px Georgia, serif';
  ctx.fillText(`— ${firma}`, W / 2, H - 90);
  return cv;
}

function descargar(p: Plantilla, titulo: string, mensaje: string, firma: string) {
  const cv = render(p, titulo, mensaje, firma); if (!cv) return;
  const a = document.createElement('a');
  a.href = cv.toDataURL('image/png'); a.download = `cumpleanos-${p.id}.png`; a.click();
}

// Mensaje predeterminado propio (guardado en este navegador, por usuario)
const claveMsg = (firma: string) => `felicitacion_msg_${firma}`;
const leerMsg = (firma: string): string | null => { try { return localStorage.getItem(claveMsg(firma)); } catch { return null; } };

export function FelicitarModal({ persona, firma, puedeEnviar, onClose }: {
  persona: CumpleItem; firma: string; puedeEnviar: boolean; onClose: () => void;
}) {
  const nombre = primerNombre(persona.name);
  const [sel, setSel] = useState(PLANTILLAS[0]);
  const [titulo, setTitulo] = useState(PLANTILLAS[0].titulo.replace('{n}', nombre));
  const [mensaje, setMensaje] = useState(leerMsg(firma) ?? PLANTILLAS[0].msg);
  const [guardarDefault, setGuardarDefault] = useState(!!leerMsg(firma));
  const [estado, setEstado] = useState<{ ok: boolean; t: string } | null>(null);
  const [enviando, setEnviando] = useState(false);

  const elegir = (p: Plantilla) => { setSel(p); setTitulo(p.titulo.replace('{n}', nombre)); setMensaje(leerMsg(firma) ?? p.msg); setEstado(null); };
  const bg = useMemo(() => ({ background: `linear-gradient(135deg, ${sel.c1}, ${sel.c2})` }), [sel]);
  const imgConfeti = useMemo(() => sel.confeti ? render(sel, titulo, mensaje, firma)?.toDataURL('image/png') ?? null : null, [sel, titulo, mensaje, firma]);

  const recordar = () => {
    try { if (guardarDefault) localStorage.setItem(claveMsg(firma), mensaje); else localStorage.removeItem(claveMsg(firma)); } catch { /* sin storage */ }
  };

  const enviar = async () => {
    recordar();
    setEnviando(true); setEstado(null);
    try {
      await api.post('/notificaciones/enviar', {
        titulo: `${sel.emoji} ${titulo}`.slice(0, 120), mensaje, popup: true, destino: 'persona', valor: persona.sapUserId,
      });
      setEstado({ ok: true, t: 'Tarjeta enviada a su campanita (con ventana emergente).' });
    } catch (e: any) {
      setEstado({ ok: false, t: e?.response?.data?.error ?? 'No se pudo enviar' });
    } finally { setEnviando(false); }
  };

  const copiar = async () => {
    recordar();
    try { await navigator.clipboard.writeText(`${sel.emoji} ${titulo}\n\n${mensaje}\n\n— ${firma}`); setEstado({ ok: true, t: 'Mensaje copiado.' }); }
    catch { setEstado({ ok: false, t: 'No se pudo copiar' }); }
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-100">
          <p className="font-bold text-gray-900">Felicitar a {persona.name}</p>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl" aria-label="Cerrar">×</button>
        </div>
        <div className="p-5 space-y-4">
          <div className="flex gap-2 overflow-x-auto pb-1">
            {PLANTILLAS.map(p => (
              <button key={p.id} type="button" onClick={() => elegir(p)}
                className={`flex-shrink-0 w-24 rounded-xl p-2 text-center text-white text-xs font-semibold border-2 ${sel.id === p.id ? 'border-gray-900' : 'border-transparent'}`}
                style={{ background: `linear-gradient(135deg, ${p.c1}, ${p.c2})` }}>
                <div className="text-2xl">{p.emoji}</div>{p.nombre}
              </button>
            ))}
          </div>

          {sel.confeti && imgConfeti ? (
            <img src={imgConfeti} alt="Vista previa" className="w-full max-w-md mx-auto rounded-2xl border border-gray-200" />
          ) : (
            <div className="rounded-2xl p-6 text-center text-white" style={bg}>
              <div className="text-6xl mb-2">{sel.emoji}</div>
              <p className="text-2xl font-bold" style={{ fontFamily: 'Georgia, serif' }}>{titulo}</p>
              <p className="mt-3 text-sm leading-relaxed whitespace-pre-line">{mensaje}</p>
              <p className="mt-4 text-sm italic">— {firma}</p>
            </div>
          )}

          <div className="grid gap-3">
            <input value={titulo} maxLength={100} onChange={e => setTitulo(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm" />
            <textarea value={mensaje} maxLength={350} rows={3} onChange={e => setMensaje(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm" />
          </div>

          <label className="flex items-center gap-2 text-xs text-gray-600">
            <input type="checkbox" checked={guardarDefault} onChange={e => setGuardarDefault(e.target.checked)} />
            Usar este mensaje como mi predeterminado en próximas felicitaciones
          </label>

          {estado && <div className={`text-sm rounded-lg px-3 py-2 ${estado.ok ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>{estado.t}</div>}

          <div className="flex flex-wrap gap-2 justify-end">
            <button type="button" onClick={copiar} className="px-4 py-2 rounded-lg border border-gray-300 text-sm text-gray-700 hover:bg-gray-50">Copiar mensaje</button>
            <button type="button" onClick={() => { recordar(); descargar(sel, titulo, mensaje, firma); }} className="px-4 py-2 rounded-lg border border-gray-300 text-sm text-gray-700 hover:bg-gray-50">Descargar imagen</button>
            {puedeEnviar && (
              <button type="button" disabled={enviando || !titulo.trim() || !mensaje.trim()} onClick={enviar}
                className="px-4 py-2 rounded-lg bg-pink-600 hover:bg-pink-700 text-white text-sm font-semibold disabled:opacity-50">
                {enviando ? 'Enviando…' : 'Enviar a su campanita'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
