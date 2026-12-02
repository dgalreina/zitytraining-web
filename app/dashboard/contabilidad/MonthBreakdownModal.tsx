'use client';

import { useEffect, useRef, useState } from 'react';
import { X, Pencil, Minus, Plus } from 'lucide-react';
import { AccountingClientMonth, AccountingSegment, setAccountingPayment } from '@/lib/accountingApi';
import { createOwedSession } from '@/lib/owedSessionsApi';

function monthLabel(year: number, month: number) {
  return new Date(year, month - 1, 1).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
}

// Justifica el importe: los días no lo explican cuando se cobra por
// sesiones. Con 'full_month_plus_extra', seg.amount ya lleva las sueltas
// sumadas, así que aquí se resta para decir el precio del mes aparte.
function billingDetail(seg: AccountingSegment) {
  if (seg.basis === 'none') return 'sin cobrar';
  if (seg.basis === 'sessions') {
    const n = seg.sessions ?? 0;
    return `${n} ${n === 1 ? 'sesión' : 'sesiones'} × ${seg.pricePerSession}€`;
  }
  const monthPrice = Math.round((seg.amount - (seg.extraAmount ?? 0)) * 100) / 100;
  if (seg.basis === 'full_month_plus_extra') return `se cobra el mes normal (${monthPrice}€) + sueltas`;
  return `se cobra el mes normal (${monthPrice}€)`;
}

export default function MonthBreakdownModal({
  client,
  year,
  month,
  segmentColor,
  onClose,
  onSaved,
}: {
  client: AccountingClientMonth;
  year: number;
  month: number;
  segmentColor: (label: string, isFreeSessions: boolean) => string;
  onClose: () => void;
  onSaved: (updated: AccountingClientMonth) => void;
}) {
  const [received, setReceived] = useState(client.payment.received);
  const [amount, setAmount] = useState(
    client.payment.amountReceived != null ? String(client.payment.amountReceived) : String(client.due),
  );
  const [editingAmount, setEditingAmount] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [addingOwed, setAddingOwed] = useState(false);
  const [owedAddedForSegment, setOwedAddedForSegment] = useState<number | null>(null);
  // Valor optimista mientras se manda el +/- de sueltas: sin esto, cada
  // clic parte del valor del servidor (que no ha llegado aún) y "pum,
  // pum, pum" rápido no suma, hay que esperar a cada respuesta.
  const [pendingCharged, setPendingCharged] = useState<Record<number, number>>({});
  const chargedDebounce = useRef<Record<number, ReturnType<typeof setTimeout>>>({});

  // Sin importe propio guardado, "Cantidad recibida" sigue al total si cambia.
  useEffect(() => {
    if (client.payment.amountReceived == null) {
      setAmount(String(client.due));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client.due, client.payment.amountReceived]);

  const amountNumber = Number(amount);
  const diff = Number.isFinite(amountNumber) ? Math.round((amountNumber - client.due) * 100) / 100 : 0;

  // amountReceived no se recalcula desde lo que se ve en pantalla (solo
  // un valor por defecto): marcar "Recibido" o tocar sueltas no guarda
  // sin querer un importe que nadie escribió a mano.
  async function persist(opts: {
    received?: boolean;
    amountReceived?: number;
    chargedExtraSessions?: number;
  }) {
    setSaving(true);
    setError('');
    const token = localStorage.getItem('token');
    if (!token) return;
    try {
      const updated = await setAccountingPayment(token, client.clientId, year, month, {
        received: opts.received ?? received,
        amountReceived: opts.amountReceived ?? client.payment.amountReceived ?? undefined,
        chargedExtraSessions: opts.chargedExtraSessions,
      });
      onSaved(updated);
    } catch (err: any) {
      setError(err.message || 'No se pudo guardar');
    } finally {
      setSaving(false);
    }
  }

  function changeCharged(segmentIndex: number, seg: AccountingSegment, next: number) {
    const current = pendingCharged[segmentIndex] ?? seg.chargedExtraSessions ?? 0;
    const max = seg.extraSessions ?? 0;
    const clamped = Math.max(0, Math.min(next, max));
    if (clamped === current) return;
    setPendingCharged((prev) => ({ ...prev, [segmentIndex]: clamped }));

    // Varios clics seguidos solo mandan la última cantidad: una petición
    // por clic no daba tiempo a que la pantalla ya reflejara el clic
    // anterior antes del siguiente.
    if (chargedDebounce.current[segmentIndex]) clearTimeout(chargedDebounce.current[segmentIndex]);
    chargedDebounce.current[segmentIndex] = setTimeout(async () => {
      try {
        await persist({ chargedExtraSessions: clamped });
      } finally {
        setPendingCharged((prev) => {
          const { [segmentIndex]: _removed, ...rest } = prev;
          return rest;
        });
      }
    }, 350);
  }

  // No descuenta nada: solo apunta las que faltaron como clases debidas.
  async function addMissingToOwed(segmentIndex: number, count: number) {
    setAddingOwed(true);
    setError('');
    const token = localStorage.getItem('token');
    if (!token) return;
    try {
      for (let i = 0; i < count; i++) {
        await createOwedSession(token, client.clientId, `No dio clase en ${monthLabel(year, month)}`);
      }
      setOwedAddedForSegment(segmentIndex);
    } catch (err: any) {
      setError(err.message || 'No se pudo añadir a clases debidas');
    } finally {
      setAddingOwed(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <p className="font-[family-name:var(--font-work-sans)] text-[15px] font-bold text-[#2b2b2a]">
              {client.firstName} {client.lastName}
            </p>
            <p className="mt-0.5 text-xs text-[#868585]">{monthLabel(year, month)}</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X size={18} />
          </button>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-[11px] font-bold uppercase tracking-wide text-[#868585]">Planes este mes</p>
          {client.segments.length === 0 ? (
            <p className="text-sm text-gray-400">Sin plan asignado este mes.</p>
          ) : (
            client.segments.map((seg, i) => (
              <div key={i} className="rounded-lg border border-gray-100 px-3 py-2.5">
                <div className="flex items-center gap-2.5">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: segmentColor(seg.label, seg.isFreeSessions) }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[#2b2b2a]">{seg.label}</p>
                    <p className="mt-0.5 text-xs text-[#868585]">
                      {seg.fromDay} – {seg.toDay} · {billingDetail(seg)}
                    </p>
                  </div>
                  {/* Con un solo tramo ya se ve en "Total a pagar"; con varios hace falta aquí. */}
                  {client.segments.length > 1 && (
                    <span className="font-[family-name:var(--font-work-sans)] text-sm font-bold text-[#4b7a1f]">
                      {seg.amount}€
                    </span>
                  )}
                </div>

                {/* No descuenta nada: solo deja las que faltaron como clases debidas. */}
                {!!seg.missingSessions && (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-2.5 py-2">
                    <p className="text-xs font-medium text-[#868585]">
                      Ha dado {seg.missingSessions} {seg.missingSessions === 1 ? 'clase de menos' : 'clases de menos'}
                    </p>
                    {owedAddedForSegment === i ? (
                      <span className="shrink-0 text-[11px] font-semibold text-[#4b7a1f]">
                        Añadida{seg.missingSessions === 1 ? '' : 's'} a clases debidas
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => addMissingToOwed(i, seg.missingSessions!)}
                        disabled={addingOwed}
                        className="shrink-0 rounded-lg border border-gray-300 px-2 py-1 text-[11px] font-semibold text-[#2b2b2a] hover:border-[#6aa842] disabled:opacity-60"
                      >
                        Añadir a clases debidas
                      </button>
                    )}
                  </div>
                )}

                {/* Dar más del cupo no se cobra por defecto: el admin elige
                    cuántas de esas sueltas quiere cobrar aparte. */}
                {!!seg.extraSessions && (() => {
                  const charged = pendingCharged[i] ?? seg.chargedExtraSessions ?? 0;
                  const extraAmount = Math.round(charged * (seg.pricePerSession ?? 0) * 100) / 100;
                  return (
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-amber-50 px-2.5 py-2">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-amber-800">
                          Ha dado {seg.extraSessions} {seg.extraSessions === 1 ? 'clase de más' : 'clases de más'}
                        </p>
                        <p className="mt-0.5 text-[11px] text-amber-700">
                          Cobrar {charged} × {seg.pricePerSession}€
                          {!!charged && ` = +${extraAmount}€`}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => changeCharged(i, seg, charged - 1)}
                          disabled={charged <= 0}
                          className="flex h-6 w-6 items-center justify-center rounded-md border border-amber-300 text-amber-800 hover:bg-amber-100 disabled:opacity-40"
                        >
                          <Minus size={12} />
                        </button>
                        <span className="w-4 text-center text-sm font-bold text-amber-800">{charged}</span>
                        <button
                          type="button"
                          onClick={() => changeCharged(i, seg, charged + 1)}
                          disabled={charged >= (seg.extraSessions ?? 0)}
                          className="flex h-6 w-6 items-center justify-center rounded-md border border-amber-300 text-amber-800 hover:bg-amber-100 disabled:opacity-40"
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            ))
          )}
        </div>

        <div className="mt-4 flex items-center justify-between rounded-lg bg-[#f7f7f5] px-4 py-3">
          <div>
            <p className="text-xs text-[#868585]">Sesiones dadas</p>
            <p className="font-[family-name:var(--font-work-sans)] text-base font-bold text-[#2b2b2a]">
              {client.sessionCount}
            </p>
            {client.cancelledCount > 0 && (
              <p className="mt-0.5 text-[11px] font-medium text-red-600">
                +{client.cancelledCount} cancelada{client.cancelledCount === 1 ? '' : 's'}
              </p>
            )}
          </div>
          <div className="h-8 w-px bg-gray-200" />
          <div className="text-right">
            <p className="text-xs text-[#868585]">Total a pagar</p>
            <p className="font-[family-name:var(--font-work-sans)] text-xl font-bold text-[#4b7a1f]">
              {client.due}€
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-3.5 border-t border-gray-100 pt-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold text-[#2b2b2a]">Recibido</p>
              <p className="mt-0.5 text-xs text-[#868585]">Marca cuando compruebes el ingreso</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={received}
              onClick={() => {
                const next = !received;
                setReceived(next);
                persist({ received: next });
              }}
              disabled={saving}
              className="relative h-6 w-11 shrink-0 rounded-full transition-colors duration-300"
              style={{ backgroundColor: received ? '#6aa842' : '#d1d5db' }}
            >
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all duration-300 ${
                  received ? 'left-[22px]' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[#2b2b2a]">Cantidad recibida</p>
              <p className="mt-0.5 text-xs text-[#868585]">Por si ha llegado de más o de menos</p>
            </div>
            <div className="flex items-center gap-2">
              {editingAmount ? (
                <input
                  type="number"
                  autoFocus
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  onBlur={() => {
                    setEditingAmount(false);
                    const parsed = Number(amount);
                    if (Number.isFinite(parsed)) persist({ amountReceived: parsed });
                  }}
                  className="w-20 rounded-lg border border-[#6aa842] px-2 py-1.5 text-right text-sm font-bold text-[#2b2b2a] focus:outline-none"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingAmount(true)}
                  className="flex items-center gap-1.5 rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm font-bold text-[#2b2b2a] hover:border-[#6aa842]"
                >
                  {amount}€
                  <Pencil size={11} className="text-gray-400" />
                </button>
              )}
              {diff !== 0 && (
                <span className="whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-700">
                  {diff > 0 ? '+' : ''}
                  {diff}€
                </span>
              )}
            </div>
          </div>
        </div>

        {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
      </div>
    </div>
  );
}
