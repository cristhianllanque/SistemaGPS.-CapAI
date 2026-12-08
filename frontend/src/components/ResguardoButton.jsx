import React, { useState } from 'react';
import axios from 'axios';
import { Shield, ShieldCheck, Loader2 } from 'lucide-react';
import { API_BASE_URL } from '../config';
import { emitLiveSync } from '../utils/liveSync';
import { updateVehicleResguardoInAllFleetCaches } from '../utils/fleet';

/**
 * Botón táctil icónico (sin texto) de Modo Resguardo / Parqueo Seguro.
 * - Activo: Escudo brillante índigo/azul con pulso verde vivo (protege contra encendido, movimiento/remolque y Jammer).
 * - Inactivo: Escudo neutro plomo discreto listo para activar en 1 toque.
 */
export default function ResguardoButton({
  vehiculo,
  size = 'md',
  variant = 'icon',
  darkSurface = false,
  onToggled,
}) {
  const [busy, setBusy] = useState(false);
  const isArmed = Boolean(vehiculo?.modo_resguardo);

  const handleToggle = async (e) => {
    if (e) e.stopPropagation();
    if (!vehiculo?.id || busy) return;
    const token = localStorage.getItem('token');
    if (!token) return;

    const nextState = !isArmed;
    setBusy(true);
    try {
      const { data } = await axios.put(
        `${API_BASE_URL}/api/vehiculos/${vehiculo.id}/resguardo`,
        { activo: nextState, radio_m: 20 },
        { headers: { Authorization: `Bearer ${token}` }, timeout: 8000 }
      );
      const updated = {
        modo_resguardo: Boolean(data?.modo_resguardo),
        resguardo_lat: data?.resguardo_lat ?? null,
        resguardo_lng: data?.resguardo_lng ?? null,
        resguardo_radio_m: data?.resguardo_radio_m ?? 20,
        resguardo_activado_at: data?.resguardo_activado_at ?? null,
      };
      updateVehicleResguardoInAllFleetCaches(vehiculo.id, updated);
      emitLiveSync({
        type: 'resguardo_updated',
        entity: 'vehiculos',
        vehiculo_id: vehiculo.id,
        placa: vehiculo.placa,
        ...updated,
      });
      if (onToggled) onToggled(updated);
      try {
        window.dispatchEvent(
          new CustomEvent('copai:toast', {
            detail: updated.modo_resguardo
              ? `🛡️ Modo Resguardo ACTIVADO (${vehiculo.placa})`
              : `🔓 Modo Resguardo desactivado (${vehiculo.placa})`,
          })
        );
      } catch {}
    } catch (err) {
      console.error('Error cambiando Modo Resguardo:', err);
      try {
        window.dispatchEvent(
          new CustomEvent('copai:toast', {
            detail: err?.response?.data?.detail || 'No se pudo cambiar Modo Resguardo',
          })
        );
      } catch {}
    } finally {
      setBusy(false);
    }
  };

  const dimCls =
    variant === 'tile'
      ? 'w-16 sm:w-[72px] py-2 px-1 rounded-2xl flex-col gap-0.5'
      : variant === 'pill'
      ? 'h-12 w-full px-3 rounded-2xl gap-2'
      : size === 'sm'
      ? 'w-8 h-8 rounded-xl'
      : size === 'lg'
      ? 'w-11 h-11 rounded-2xl'
      : 'w-9 h-9 rounded-xl';
  const iconSize =
    variant === 'tile'
      ? 22
      : variant === 'pill'
      ? 19
      : size === 'sm'
      ? 16
      : size === 'lg'
      ? 21
      : 18;

  const armedCls =
    'bg-gradient-to-br from-indigo-600 to-blue-600 text-white shadow-md shadow-indigo-500/40 ring-2 ring-indigo-300/80 hover:from-indigo-500 hover:to-blue-500';
  const idleCls = darkSurface
    ? 'bg-slate-800/90 text-slate-300 border border-slate-600/80 hover:text-white hover:border-indigo-400'
    : 'bg-slate-100 text-slate-500 border border-slate-200 hover:bg-indigo-50 hover:text-indigo-600 hover:border-indigo-200';

  return (
    <button
      type="button"
      onClick={handleToggle}
      disabled={busy}
      aria-pressed={isArmed}
      aria-label={isArmed ? `Desactivar Modo Resguardo en ${vehiculo?.placa || 'vehículo'}` : `Activar Modo Resguardo en ${vehiculo?.placa || 'vehículo'}`}
      title={
        isArmed
          ? 'Modo Resguardo ACTIVO (toca para desactivar)'
          : 'Activar Modo Resguardo (parqueo seguro, movimiento y encendido)'
      }
      className={`relative inline-flex items-center justify-center flex-shrink-0 transition-all active:scale-95 cursor-pointer disabled:opacity-70 ${dimCls} ${
        isArmed ? armedCls : idleCls
      }`}
    >
      {busy ? (
        <Loader2 size={iconSize} className="animate-spin" />
      ) : isArmed ? (
        <ShieldCheck size={iconSize} strokeWidth={2.4} />
      ) : (
        <Shield size={iconSize} strokeWidth={2.1} />
      )}
      {variant === 'tile' && (
        <span className="text-[10px] font-black leading-tight tracking-tight">
          {isArmed ? 'Protegido' : 'Escudo'}
        </span>
      )}
      {variant === 'pill' && (
        <span className="text-xs sm:text-sm font-black leading-tight tracking-tight">
          {isArmed ? 'Resguardo Activo' : 'Modo Resguardo'}
        </span>
      )}
      {isArmed && !busy && (
        <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-85" />
          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400 border border-white" />
        </span>
      )}
    </button>
  );
}
