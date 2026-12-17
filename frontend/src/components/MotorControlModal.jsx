import React, { useState, useEffect } from 'react';
import axios from 'axios';
import {
  Power,
  PowerOff,
  ShieldAlert,
  Lock,
  Eye,
  EyeOff,
  X,
  CheckCircle2,
  Clock,
  Gauge,
  AlertTriangle,
  Loader2,
  History
} from 'lucide-react';
import { API_BASE_URL as API } from '../config';
import { formatPeruDateTime, parseServerUTC } from '../utils/peruTime';
import { emitLiveSync } from '../utils/liveSync';
import { updateVehicleMotorStatusInAllFleetCaches, updateVehicleResguardoInAllFleetCaches } from '../utils/fleet';

export default function MotorControlModal({ vehiculo, onClose, onUpdated }) {
  const [isCurrentlyCut, setIsCurrentlyCut] = useState(Boolean(vehiculo?.motor_cortado));
  const [motorCutBy, setMotorCutBy] = useState(vehiculo?.motor_cortado_por || null);
  const [initialAction] = useState(() => (vehiculo?.motor_cortado ? 'encender' : 'apagar'));

  useEffect(() => {
    setIsCurrentlyCut(Boolean(vehiculo?.motor_cortado));
    setMotorCutBy(vehiculo?.motor_cortado_por || null);
  }, [vehiculo?.id, vehiculo?.motor_cortado, vehiculo?.motor_cortado_por]);

  const readingDate = parseServerUTC(vehiculo?.ultima_lectura?.timestamp);
  const diffMinutes = readingDate ? Math.abs(Date.now() - readingDate.getTime()) / (60 * 1000) : 9999;
  const isVehicleOnline = Boolean(vehiculo?.ultima_lectura?.online && diffMinutes < 15);
  const isEngineRunning = Boolean(isVehicleOnline && vehiculo?.ultima_lectura?.ignicion);
  const targetAction = initialAction;
  const liveSpeed = isVehicleOnline ? Number(vehiculo?.ultima_lectura?.velocidad || 0) : 0;
  const speedBlocked = targetAction === 'apagar' && liveSpeed > 20;

  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [resultMsg, setResultMsg] = useState('');
  const [resultStatus, setResultStatus] = useState('');
  const [history, setHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  const token = localStorage.getItem('token');
  const headers = { Authorization: `Bearer ${token}` };

  const loadHistory = async () => {
    if (!vehiculo?.id) return;
    try {
      const { data } = await axios.get(`${API}/api/vehiculos/${vehiculo.id}/comandos`, { headers, timeout: 6000 });
      setHistory(Array.isArray(data) ? data : []);
    } catch {
      setHistory([]);
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    loadHistory();
  }, [vehiculo?.id]);

  if (!vehiculo) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (speedBlocked) return;
    if (!password.trim()) {
      setError('Ingresa tu contraseña para autorizar este comando.');
      return;
    }

    setLoading(true);
    setError('');
    setResultMsg('');
    try {
      const { data } = await axios.post(
        `${API}/api/vehiculos/${vehiculo.id}/motor-control`,
        { accion: targetAction, password },
        { headers, timeout: 12000 }
      );
      const nextCut = Boolean(data?.motor_cortado);
      const nextCutBy = nextCut ? (data?.motor_cortado_por || null) : null;
      const nextCutAt = nextCut ? (data?.motor_cortado_at || null) : null;
      setIsCurrentlyCut(nextCut);
      setMotorCutBy(nextCutBy);
      setResultMsg(data?.message || 'Comando ejecutado correctamente.');
      setResultStatus(data?.estado || 'enviado');
      setPassword('');
      const patch = {
        motor_cortado: nextCut,
        motor_cortado_por: nextCutBy,
        motor_cortado_at: nextCutAt,
        ...(data?.resguardo_desactivado ? { modo_resguardo: false } : {}),
      };
      updateVehicleMotorStatusInAllFleetCaches(vehiculo.id, patch);
      if (data?.resguardo_desactivado) {
        updateVehicleResguardoInAllFleetCaches(vehiculo.id, { modo_resguardo: false });
        emitLiveSync({
          type: 'resguardo_updated',
          entity: 'vehiculos',
          vehiculo_id: vehiculo.id,
          modo_resguardo: false,
        });
      }
      emitLiveSync({
        type: 'motor_control_updated',
        entity: 'vehiculos',
        vehiculo_id: vehiculo.id,
        ...patch,
      });
      if (onUpdated) {
        onUpdated(patch);
      }
      loadHistory();
    } catch (err) {
      setError(err?.response?.data?.detail || 'No se pudo enviar el comando al GPS.');
    } finally {
      setLoading(false);
    }
  };

  const isCutAction = targetAction === 'apagar';
  const isParkedBlock = isCutAction && !isEngineRunning;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[9995] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden border border-slate-200 flex flex-col max-h-[90dvh]"
      >
        {/* Cabecera */}
        <div
          className={`px-5 py-4 flex items-center justify-between text-white ${
            !isCutAction
              ? 'bg-gradient-to-r from-emerald-600 to-teal-600'
              : isParkedBlock
              ? 'bg-gradient-to-r from-slate-700 to-slate-900'
              : 'bg-gradient-to-r from-red-600 to-rose-700'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center flex-shrink-0">
              {!isCutAction ? <Power size={20} /> : isParkedBlock ? <Lock size={20} /> : <PowerOff size={20} />}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black tracking-tight leading-tight truncate">
                {!isCutAction
                  ? 'Desbloquear Motor'
                  : isParkedBlock
                  ? 'Bloquear Arranque de Motor'
                  : 'Apagar Motor Remotamente'}
              </h2>
              <p className="text-xs text-white/85 font-mono font-bold truncate mt-0.5">
                {vehiculo.placa} · {vehiculo.dispositivo?.modelo || 'Teltonika'} (DOUT1)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/15 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Contenido */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* Tarjetas rápidas de estado y velocidad */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className={`rounded-xl p-3 border ${isCurrentlyCut ? 'bg-rose-50/80 border-rose-200' : 'bg-slate-50 border-slate-200/80'}`}>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Estado del Motor</p>
              <p
                className={`text-xs sm:text-sm font-black mt-1 ${
                  isCurrentlyCut
                    ? 'text-rose-700'
                    : isEngineRunning
                    ? 'text-emerald-700'
                    : 'text-slate-600'
                }`}
              >
                {isCurrentlyCut
                  ? '🔒 BLOQUEADO'
                  : isEngineRunning
                  ? '🟢 ENCENDIDO'
                  : '⚪ APAGADO'}
              </p>
              {isCurrentlyCut && (
                <p className="text-[10px] font-semibold text-rose-600/90 mt-0.5 leading-tight truncate">
                  {motorCutBy ? `Por ${motorCutBy}` : 'Esperando desbloqueo'}
                  {isEngineRunning ? ' · Llave ON' : ''}
                </p>
              )}
            </div>
            <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Velocidad Actual</p>
              <p
                className={`text-xs sm:text-sm font-black mt-1 flex items-center gap-1 tabular-nums ${
                  speedBlocked ? 'text-red-600' : 'text-slate-800'
                }`}
              >
                <Gauge size={14} className={speedBlocked ? 'text-red-500' : 'text-indigo-500'} />
                <span>{liveSpeed} km/h</span>
              </p>
            </div>
          </div>

          {/* Aviso de bloqueo por seguridad vial (> 20 km/h) */}
          {speedBlocked && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2.5">
              <ShieldAlert size={18} className="text-red-600 flex-shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-extrabold">Bloqueo de seguridad vial activo</p>
                <p className="leading-snug">
                  La unidad circula a <strong>{liveSpeed} km/h</strong>. Por seguridad vial no se puede apagar el motor a más de <strong>20 km/h</strong>. Espera a que disminuya la velocidad o se detenga.
                </p>
              </div>
            </div>
          )}

          {/* Mensaje claro y coherente según el estado actual del motor */}
          {!speedBlocked && !resultMsg && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                !isCutAction
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : isParkedBlock
                  ? 'bg-slate-50 border-slate-200 text-slate-700'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              {!isCutAction ? (
                <Power size={16} className="text-emerald-600 flex-shrink-0 mt-0.5" />
              ) : isParkedBlock ? (
                <Lock size={16} className="text-slate-600 flex-shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle size={16} className="text-amber-600 flex-shrink-0 mt-0.5" />
              )}
              <p className="leading-snug">
                {!isCutAction
                  ? 'Tu motor está bloqueado actualmente. Al confirmar, se liberará el bloqueo para que puedas encender tu vehículo normalmente con tu llave.'
                  : isParkedBlock
                  ? 'El motor está apagado en este momento. Si confirmas, quedará bloqueado para que nadie pueda encenderlo con llave hasta que tú lo desbloquees aquí.'
                  : 'El motor está encendido. Al confirmar, se apagará de inmediato y quedará bloqueado para impedir que vuelvan a arrancarlo hasta que tú lo desbloquees.'}
              </p>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-start gap-2">
              <AlertTriangle size={15} className="flex-shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {resultMsg && (
            <div
              className={`p-3.5 rounded-xl border text-xs font-semibold flex items-start gap-2.5 ${
                resultStatus === 'confirmado'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-sky-50 border-sky-200 text-sky-900'
              }`}
            >
              {resultStatus === 'confirmado' ? (
                <CheckCircle2 size={17} className="text-emerald-600 flex-shrink-0 mt-0.5" />
              ) : (
                <Clock size={17} className="text-sky-600 flex-shrink-0 mt-0.5" />
              )}
              <span className="leading-snug">{resultMsg}</span>
            </div>
          )}

          {/* Formulario con contraseña obligatoria */}
          {!resultMsg && (
            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <Lock size={13} className="text-slate-500" />
                  <span>Confirma tu contraseña para autorizar</span>
                </label>
                <div className="relative">
                  <input
                    type={showPwd ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError('');
                    }}
                    disabled={speedBlocked || loading}
                    placeholder="Ingresa tu contraseña de CopAI"
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100"
                    autoFocus={!speedBlocked}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((p) => !p)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 text-xs font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={loading || speedBlocked}
                  className={`flex-1 py-2.5 px-4 rounded-xl text-white text-xs sm:text-sm font-extrabold shadow-md flex items-center justify-center gap-2 transition-all active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    !isCutAction
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : isParkedBlock
                      ? 'bg-slate-800 hover:bg-slate-900'
                      : 'bg-red-600 hover:bg-red-700'
                  }`}
                >
                  {loading ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      <span>Enviando al GPS...</span>
                    </>
                  ) : !isCutAction ? (
                    <>
                      <Power size={16} />
                      <span>Desbloquear Motor</span>
                    </>
                  ) : isParkedBlock ? (
                    <>
                      <Lock size={16} />
                      <span>Bloquear Arranque</span>
                    </>
                  ) : (
                    <>
                      <PowerOff size={16} />
                      <span>Confirmar Apagado</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {resultMsg && (
            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold cursor-pointer"
            >
              Cerrar
            </button>
          )}

          {/* Historial de Auditoría */}
          <div className="pt-3 border-t border-slate-100">
            <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mb-2">
              <History size={12} />
              <span>Últimos comandos de motor</span>
            </div>
            {loadingHistory ? (
              <p className="text-xs text-slate-400">Cargando historial...</p>
            ) : history.length === 0 ? (
              <p className="text-xs text-slate-400">Aún no se han enviado comandos a esta unidad.</p>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                {history.slice(0, 6).map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-col gap-1 text-[11px] bg-slate-50 border border-slate-200/70 rounded-lg px-2.5 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`font-extrabold truncate ${c.accion === 'apagar_motor' ? 'text-rose-700' : 'text-emerald-700'}`}>
                        {c.accion === 'apagar_motor' ? '🔒 Bloquear / Apagar' : '🔓 Desbloquear'}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase flex-shrink-0 ${
                          c.estado === 'confirmado'
                            ? 'bg-emerald-100 text-emerald-700'
                            : c.estado === 'enviado'
                            ? 'bg-sky-100 text-sky-700'
                            : 'bg-amber-100 text-amber-700'
                        }`}
                      >
                        {c.estado}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                      <span className="font-medium truncate">{c.usuario_nombre || 'Usuario'}</span>
                      <span className="text-slate-400 tabular-nums flex-shrink-0">
                        {formatPeruDateTime(c.created_at, false)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
