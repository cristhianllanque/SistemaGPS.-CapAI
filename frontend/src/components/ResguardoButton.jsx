import React, { useState } from 'react';
import axios from 'axios';
import { Shield, ShieldCheck, Loader2 } from 'lucide-react';
import { API_BASE_URL } from '../config';
import { emitLiveSync } from '../utils/liveSync';
import { updateVehicleResguardoInAllFleetCaches } from '../utils/fleet';
import { parseServerUTC } from '../utils/peruTime';

/**
 * Botón táctil de Modo Resguardo / Parqueo Seguro.
 * - Activo: Escudo índigo/azul sólido con pulso verde vivo (siempre permite desactivar).
 * - Carro estacionado / apagado (listo): Estilo índigo suave y atractivo ("Proteger" / "Proteger parqueo")
 *   que invita de forma natural y no invasiva a resguardar la unidad al estacionar.
 * - Carro encendido / en marcha: Discreto/atenuado; al tocar muestra aviso amable sin armar falsas alarmas.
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

  const u = vehiculo?.ultima_lectura;
  const readingDate = parseServerUTC(u?.timestamp);
  const diffMinutes = readingDate ? Math.abs(Date.now() - readingDate.getTime()) / (60 * 1000) : 9999;
  const isOnline = Boolean(u && u.online === true && diffMinutes < 15);
  const liveSpeed = isOnline && u ? Number(u.velocidad || 0) : 0;
  const isIgnitionOn = Boolean(isOnline && u && u.ignicion);
  const isMotorBlocked = Boolean(vehiculo?.motor_cortado);
  const isRunningOrMoving = Boolean(isOnline && (liveSpeed > 2 || (isIgnitionOn && !isMotorBlocked)));
  const canArmNow = isArmed || !isRunningOrMoving;

  const handleToggle = async (e) => {
    if (e) e.stopPropagation();
    if (!vehiculo?.id || busy) return;

    if (!isArmed && isRunningOrMoving) {
      try {
        window.dispatchEvent(
          new CustomEvent('copai:toast', {
            detail: `🅿️ Estaciona y apaga el motor de ${vehiculo.placa || 'tu vehículo'} para activar el Modo Resguardo`,
          })
        );
      } catch {}
      return;
    }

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
              ? `🛡️ Parqueo protegido · Modo Resguardo ACTIVADO (${vehiculo.placa})`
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
  const parkedReadyCls = darkSurface
    ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/60 hover:bg-indigo-500/30 hover:text-white'
    : 'bg-indigo-50/90 text-indigo-700 border border-indigo-300/90 shadow-2xs shadow-indigo-500/10 hover:bg-indigo-100 hover:border-indigo-400';
  const drivingMutedCls = darkSurface
    ? 'bg-slate-800/60 text-slate-500 border border-slate-700/60 opacity-65'
    : 'bg-slate-100/80 text-slate-400 border border-slate-200/80 opacity-65';

  const visualCls = isArmed
    ? armedCls
    : isRunningOrMoving
    ? drivingMutedCls
    : parkedReadyCls;

  return (
    <button
      type="button"
      onClick={handleToggle}
      disabled={busy}
      aria-pressed={isArmed}
      aria-disabled={!canArmNow}
      aria-label={
        isArmed
          ? `Desactivar Modo Resguardo en ${vehiculo?.placa || 'vehículo'}`
          : isRunningOrMoving
          ? `Modo Resguardo disponible al estacionar ${vehiculo?.placa || 'vehículo'}`
          : `Proteger parqueo de ${vehiculo?.placa || 'vehículo'}`
      }
      title={
        isArmed
          ? 'Modo Resguardo ACTIVO (toca para desactivar)'
          : isRunningOrMoving
          ? 'Estaciona y apaga el motor para activar el Modo Resguardo'
          : 'Vehículo estacionado: toca para proteger tu parqueo'
      }
      className={`relative inline-flex items-center justify-center flex-shrink-0 transition-all cursor-pointer disabled:opacity-70 ${
        canArmNow ? 'active:scale-95' : ''
      } ${dimCls} ${visualCls}`}
    >
      {busy ? (
        <Loader2 size={iconSize} className="animate-spin" />
      ) : isArmed ? (
        <ShieldCheck size={iconSize} strokeWidth={2.4} />
      ) : (
        <Shield size={iconSize} strokeWidth={isRunningOrMoving ? 1.8 : 2.2} />
      )}
      {variant === 'tile' && (
        <span className="text-[10px] font-black leading-tight tracking-tight">
          {isArmed ? 'Protegido' : isRunningOrMoving ? 'Escudo' : 'Proteger'}
        </span>
      )}
      {variant === 'pill' && (
        <span className="text-xs sm:text-sm font-black leading-tight tracking-tight truncate">
          {isArmed
            ? 'Resguardo Activo'
            : isRunningOrMoving
            ? 'Al estacionar'
            : 'Proteger parqueo'}
        </span>
      )}
      {isArmed && !busy && (
        <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-85" />
          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400 border border-white" />
        </span>
      )}
      {!isArmed && !isRunningOrMoving && !busy && (
        <span
          className="absolute -top-0.5 -right-0.5 flex h-2 w-2"
          aria-hidden="true"
        >
          <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-500 border border-white" />
        </span>
      )}
    </button>
  );
}
