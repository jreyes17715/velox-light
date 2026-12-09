import { ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../../utils/api';
import { StatusBadge } from './StatusBadge';
import { ROLE_LABEL } from '../../utils/cumpleanos';

// ============================================================================
// FICHA DE PERSONA (pedido Padrino 12-oct-2026). <PersonaLink> envuelve el
// nombre de una consultora/directora/iniciadora en cualquier vista de
// produccion; al hacer clic abre una ventana con su informacion completa
// (contacto, cumpleaños, iniciadora, unidad y los demas campos del CardCode en
// SAP). Backend: GET /api/ficha/:sapUserId (SAP en vivo + permisos por rol).
// El trigger es un <span role="button"> (no <button>) para poder usarse dentro
// de filas/botones sin anidar elementos interactivos invalidos.
// ============================================================================

interface Ficha {
  sapDisponible: boolean;
  persona: {
    sapUserId: string; name: string; email: string | null; role: string; status: string | null;
    unitName: string | null; cumpleanos: string | null; cumpleanosSap: string | null; ultimaSync: string | null;
    directora: { sapUserId: string; name: string; unitName: string | null } | null;
    iniciadora: { sapUserId: string; name: string } | null;
  };
  sap: {
    cardForeignName: string | null; telefono1: string | null; telefono2: string | null; celular: string | null;
    email: string | null; contacto: string | null; direccion: string | null; direccionPostal: string | null;
    direcciones: { nombre: string | null; tipo: string | null; calle: string | null; ciudad: string | null; provincia: string | null; pais: string | null; zip: string | null }[];
    grupo: number | null; activo: boolean; congelado: boolean; creadoEn: string | null; actualizadoEn: string | null;
    cedula?: string | null;
  } | null;
  camposSap: { campo: string; valor: string }[];
}

const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];

function fechaCumple(iso: string | null): string | null {
  if (!iso) return null;
  const [, m, d] = iso.split('-').map(Number);
  return m && d ? `${d} de ${MESES[m - 1]}` : null;
}

function fechaCorta(s: string | null): string | null {
  if (!s) return null;
  const d = s.slice(0, 10).split('-');
  return d.length === 3 ? `${d[2]}/${d[1]}/${d[0]}` : s;
}

// 10 digitos dominicanos -> anteponer 1 para WhatsApp
function waLink(tel: string | null): string | null {
  if (!tel) return null;
  const digits = tel.replace(/\D/g, '');
  if (digits.length < 10) return null;
  return `https://wa.me/${digits.length === 10 ? '1' + digits : digits}`;
}

const I = ({ icon, className = '' }: { icon: string; className?: string }) => (
  <i className={`${icon} ${className}`} aria-hidden="true" />
);

function Fila({ icon, label, children }: { icon: string; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2">
      <div className="w-7 h-7 rounded-lg bg-pink-50 flex items-center justify-center flex-shrink-0 mt-0.5">
        <I icon={icon} className="text-pink-500 text-xs" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[10px] text-gray-400 uppercase font-semibold tracking-wide">{label}</p>
        <div className="text-sm text-gray-800 break-words">{children}</div>
      </div>
    </div>
  );
}

const Vacio = () => <span className="text-gray-300">—</span>;

function FichaModal({ sapUserId, nombre, onClose }: { sapUserId: string; nombre: string; onClose: () => void }) {
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.get<Ficha>(`/ficha/${encodeURIComponent(sapUserId)}`)
      .then(r => { if (!cancelled) setFicha(r.data); })
      .catch(e => { if (!cancelled) setError(e?.response?.data?.error ?? 'No se pudo cargar la ficha'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [sapUserId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const p = ficha?.persona;
  const s = ficha?.sap;
  const cumple = fechaCumple(p?.cumpleanos ?? null);
  const email = s?.email || p?.email || null;
  const wa = waLink(s?.celular ?? null);
  const direccion = s?.direcciones?.[0];

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={`Ficha de ${nombre}`}>
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-gradient-to-r from-pink-500 to-purple-500 text-white px-5 py-4 rounded-t-2xl flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-full bg-white/25 flex items-center justify-center flex-shrink-0">
              <span className="text-xl font-bold">{(p?.name ?? nombre).charAt(0)}</span>
            </div>
            <div className="min-w-0">
              <h2 className="font-bold text-lg leading-tight truncate">{p?.name ?? nombre}</h2>
              <p className="text-xs text-white/80 truncate">
                {sapUserId}{p ? ` · ${ROLE_LABEL[p.role] ?? p.role}` : ''}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="text-white/80 hover:text-white w-8 h-8 flex items-center justify-center flex-shrink-0">
            <I icon="fa-solid fa-xmark" className="text-lg" />
          </button>
        </div>

        <div className="p-5">
          {loading && <div className="text-center py-10 text-gray-400"><I icon="fa-solid fa-spinner fa-spin" className="text-2xl" /></div>}
          {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

          {ficha && p && (
            <>
              {!ficha.sapDisponible && (
                <p className="mb-3 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  <I icon="fa-solid fa-triangle-exclamation" className="mr-1.5" />
                  No se pudo consultar SAP en este momento. Se muestran solo los datos guardados en el sistema.
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 mb-2">
                <StatusBadge status={p.status} variant="bubble" />
                {s && !s.activo && <span className="text-[11px] font-semibold bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full">Inactiva en SAP</span>}
                {s?.congelado && <span className="text-[11px] font-semibold bg-blue-50 text-blue-600 px-2 py-0.5 rounded-full">Congelada</span>}
              </div>

              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mt-3">Contacto</p>
              <div className="divide-y divide-gray-50">
                <Fila icon="fa-solid fa-mobile-screen" label="Celular">
                  {s?.celular ? (
                    <span className="flex items-center gap-2 flex-wrap">
                      <a href={`tel:${s.celular}`} className="hover:text-pink-600">{s.celular}</a>
                      {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="text-[11px] font-semibold text-emerald-600 hover:text-emerald-700"><I icon="fa-brands fa-whatsapp" className="mr-1" />WhatsApp</a>}
                    </span>
                  ) : <Vacio />}
                </Fila>
                <Fila icon="fa-solid fa-phone" label="Teléfonos">
                  {s?.telefono1 || s?.telefono2 ? [s?.telefono1, s?.telefono2].filter(Boolean).join(' · ') : <Vacio />}
                </Fila>
                <Fila icon="fa-regular fa-envelope" label="Correo">
                  {email ? <a href={`mailto:${email}`} className="hover:text-pink-600">{email}</a> : <Vacio />}
                </Fila>
                <Fila icon="fa-solid fa-location-dot" label="Dirección">
                  {direccion || s?.direccion ? (
                    <>
                      {direccion
                        ? [direccion.calle, direccion.ciudad, direccion.provincia, direccion.pais].filter(Boolean).join(', ')
                        : s?.direccion}
                    </>
                  ) : <Vacio />}
                </Fila>
              </div>

              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mt-4">Personal</p>
              <div className="divide-y divide-gray-50">
                <Fila icon="fa-solid fa-cake-candles" label="Cumpleaños">
                  {cumple ?? (p.cumpleanosSap ? fechaCorta(p.cumpleanosSap) : <Vacio />)}
                </Fila>
                {s?.cedula !== undefined && (
                  <Fila icon="fa-regular fa-id-card" label="Cédula / RNC">{s.cedula ?? <Vacio />}</Fila>
                )}
              </div>

              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mt-4">Red</p>
              <div className="divide-y divide-gray-50">
                <Fila icon="fa-solid fa-user-plus" label="Iniciadora">
                  {p.iniciadora ? <>{p.iniciadora.name} <span className="text-xs text-gray-400">({p.iniciadora.sapUserId})</span></> : <Vacio />}
                </Fila>
                <Fila icon="fa-solid fa-star" label="Directora / Unidad">
                  {p.directora
                    ? <>{p.directora.name}{p.directora.unitName ? <span className="text-xs text-gray-400"> · {p.directora.unitName}</span> : null}</>
                    : p.unitName ? p.unitName : <Vacio />}
                </Fila>
              </div>

              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mt-4">Datos SAP</p>
              <div className="grid grid-cols-2 gap-x-4 text-sm">
                <Fila icon="fa-solid fa-hashtag" label="CardCode">{p.sapUserId}</Fila>
                <Fila icon="fa-solid fa-people-group" label="Grupo SAP">{s?.grupo ?? <Vacio />}</Fila>
                <Fila icon="fa-regular fa-calendar-plus" label="Creada">{fechaCorta(s?.creadoEn ?? null) ?? <Vacio />}</Fila>
                <Fila icon="fa-solid fa-rotate" label="Actualizada">{fechaCorta(s?.actualizadoEn ?? null) ?? <Vacio />}</Fila>
              </div>

            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function PersonaLink({ sapUserId, name, className = '', children }: {
  sapUserId: string; name: string; className?: string; children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const abrir = (e: { stopPropagation: () => void; preventDefault?: () => void }) => { e.stopPropagation(); setOpen(true); };
  return (
    <>
      <span
        role="button" tabIndex={0} title="Ver ficha"
        onClick={abrir}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(e); } }}
        className={`cursor-pointer hover:text-pink-700 hover:underline decoration-dotted underline-offset-2 ${className}`}
      >
        {children ?? name}
      </span>
      {open && (
        <span onClick={e => e.stopPropagation()}>
          <FichaModal sapUserId={sapUserId} nombre={name} onClose={() => setOpen(false)} />
        </span>
      )}
    </>
  );
}
