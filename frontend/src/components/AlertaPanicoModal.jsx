import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { AlertTriangle, X, ShieldAlert, MapPin, Zap, Gauge, ExternalLink } from 'lucide-react';
import { siren } from '../utils/sound';
import { API_BASE_URL } from '../config';
import { formatPeruTime } from '../utils/peruTime';
import { getCachedAddressSync, resolveStreetAddress } from '../utils/reverseGeocode';

export default function AlertaPanicoModal({ alertData, onClose, onAttended, onTrackOnMap }) {
  const [estado, setEstado] = useState('atendida');
  const [observaciones, setObservaciones] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const latNum = alertData?.latitud !== undefined && alertData?.latitud !== null ? Number(alertData.latitud) : null;
  const lngNum = alertData?.longitud !== undefined && alertData?.longitud !== null ? Number(alertData.longitud) : null;
  const hasValidCoords = latNum !== null && lngNum !== null && !isNaN(latNum) && !isNaN(lngNum) && (Math.abs(latNum) > 0.001 || Math.abs(lngNum) > 0.001);

  const [locationAddress, setLocationAddress] = useState(() =>
    hasValidCoords ? getCachedAddressSync(latNum, lngNum) || '' : ''
  );
  const [loadingAddress, setLoadingAddress] = useState(false);

  useEffect(() => {
    let active = true;
    if (!hasValidCoords) {
      setLocationAddress('');
      setLoadingAddress(false);
      return;
    }
    const cached = getCachedAddressSync(latNum, lngNum);
    if (cached) {
      setLocationAddress(cached);
      setLoadingAddress(false);
      return;
    }
    setLoadingAddress(true);
    resolveStreetAddress(latNum, lngNum)
      .then((addr) => {
        if (active && addr) setLocationAddress(addr);
      })
      .finally(() => {
        if (active) setLoadingAddress(false);
      });
    return () => {
      active = false;
    };
  }, [hasValidCoords, latNum, lngNum]);

  const isSpeed = alertData?.tipo === 'exceso_velocidad';
  const isSabotage = alertData?.tipo === 'sabotaje';
  const isCrash = alertData?.tipo === 'choque';
  const isJammer = alertData?.tipo === 'jammer';
  const isResguardoMove = alertData?.tipo === 'movimiento_resguardo';
  const isUnauthorizedIgn = alertData?.tipo === 'encendido_no_autorizado';
  const isResguardo = isJammer || isResguardoMove;
  const velocidad = alertData?.velocidad || alertData?.data?.velocidad;
  const limite = alertData?.limite || alertData?.limite_velocidad || 90;
  const batExt = alertData?.bateria_ext !== undefined ? alertData.bateria_ext : 0.0;

  const handleGoToMap = () => {
    if (onTrackOnMap) {
      onTrackOnMap(alertData);
    } else {
      siren.stop();
      onClose();
    }
    if (alertData?.vehiculo_id) {
      navigate(`/monitoreo?vehiculo=${alertData.vehiculo_id}`);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      const finalObs =
        (observaciones || '').trim() ||
        (isSabotage
          ? 'Sabotaje verificado desde el aplicativo'
          : isCrash
          ? 'Posible choque / caída verificado desde el aplicativo'
          : isSpeed
          ? 'Exceso de velocidad verificado desde el aplicativo'
          : isJammer
          ? 'Alerta de posible Jammer verificada desde el aplicativo'
          : isResguardoMove
          ? 'Movimiento en Modo Resguardo verificado desde el aplicativo'
          : isUnauthorizedIgn
          ? 'Encendido no autorizado verificado y solucionado'
          : 'Alerta SOS verificada desde el aplicativo');

      await axios.put(
        `${API_BASE_URL}/api/alertas/${alertData.id}/atender`,
        {
          estado,
          observaciones_atencion: finalObs
        },
        {
          headers: { Authorization: `Bearer ${token}` }
        }
      );

      onAttended();
      onClose();
    } catch (error) {
      console.error(error);
      alert('Error al registrar atención');
    } finally {
      setLoading(false);
    }
  };

  if (!alertData) return null;

  const headerBg = isSabotage
    ? 'bg-orange-600 text-white'
    : isCrash
    ? 'bg-fuchsia-600 text-white'
    : isSpeed
    ? 'bg-yellow-400 text-slate-950'
    : isResguardo
    ? 'bg-indigo-600 text-white'
    : 'bg-red-600 text-white';
  const headerSubText = isSpeed ? 'text-slate-900/80' : 'text-white/90';
  const headerIconBg = isSpeed ? 'bg-slate-950/12 text-slate-950' : 'bg-white/20 text-white';
  const closeBtnColor = isSpeed ? 'text-slate-900/75 hover:text-slate-950' : 'text-white/85 hover:text-white';
  const borderClass = isSabotage
    ? 'border-orange-500 animate-pulse-border-orange'
    : isCrash
    ? 'border-fuchsia-500 animate-pulse-border-fuchsia'
    : isSpeed
    ? 'border-yellow-400 animate-pulse-border-yellow'
    : isResguardo
    ? 'border-indigo-500 animate-pulse-border-indigo'
    : 'border-red-600 animate-pulse-border';

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/55 backdrop-blur-[2px] px-4"
      style={{
        paddingTop: 'calc(0.5rem + var(--android-safe-top, 0px))',
        paddingBottom: 'calc(0.5rem + var(--android-safe-bottom, 0px))'
      }}
    >
      {/* Modal Compacto: ocupa solo el espacio necesario en móvil sin tapar toda la pantalla */}
      <div
        className={`bg-white rounded-2xl shadow-2xl w-full max-w-[338px] sm:max-w-md flex flex-col overflow-hidden border-[3px] ${borderClass}`}
      >
        {/* Cabecera Compacta */}
        <div className={`${headerBg} px-3.5 py-2.5 sm:px-4 sm:py-3 flex justify-between items-center`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`p-1.5 rounded-full animate-pulse flex-shrink-0 ${headerIconBg}`}>
              {isSabotage ? (
                <ShieldAlert size={18} />
              ) : isSpeed ? (
                <Zap size={18} />
              ) : (
                <AlertTriangle size={18} />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wide leading-tight truncate">
                {isSabotage
                  ? '¡ALERTA DE SABOTAJE / BATERÍA!'
                  : isCrash
                  ? '¡POSIBLE CHOQUE / CAÍDA!'
                  : isSpeed
                  ? '¡EXCESO DE VELOCIDAD!'
                  : isJammer
                  ? '¡POSIBLE JAMMER / SIN SEÑAL!'
                  : isResguardoMove
                  ? '¡MOVIMIENTO EN RESGUARDO!'
                  : isUnauthorizedIgn
                  ? '¡ENCENDIDO NO AUTORIZADO!'
                  : '¡BOTÓN DE PÁNICO SOS!'}
              </h2>
              <p className={`text-[11px] leading-tight truncate mt-0.5 ${headerSubText}`}>
                {isSabotage
                  ? 'Corte de energía principal detectado'
                  : isCrash
                  ? `Impacto fuerte detectado${velocidad != null ? ` (${velocidad} km/h)` : ''}`
                  : isSpeed
                  ? 'Superó el límite de velocidad'
                  : isJammer
                  ? 'Interferencia o corte súbito de señal GPS'
                  : isResguardoMove
                  ? (alertData.message || 'Movimiento o remolque detectado')
                  : isUnauthorizedIgn
                  ? 'Confirmado por el usuario (No fui yo) · En seguimiento'
                  : 'Emergencia activada en tiempo real'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`${closeBtnColor} p-1 rounded-lg flex-shrink-0 cursor-pointer`}
          >
            <X size={18} />
          </button>
        </div>

        {/* Cuerpo Compacto */}
        <div className="p-3 sm:p-4 space-y-2.5">
          {/* Fila Placa + Hora */}
          <div className="grid grid-cols-2 gap-2">
            <div className="bg-slate-50 px-2.5 py-1.5 rounded-xl border border-slate-100">
              <p className="text-[10px] text-slate-400 font-bold uppercase">Vehículo</p>
              <p className="text-sm font-black text-slate-800 truncate">
                {alertData.placa || 'Unidad'}
              </p>
            </div>
            <div className="bg-slate-50 px-2.5 py-1.5 rounded-xl border border-slate-100">
              <p className="text-[10px] text-slate-400 font-bold uppercase">Hora (Perú)</p>
              <p className="text-xs sm:text-sm font-bold text-slate-800 truncate">
                {formatPeruTime(alertData.fecha_hora || new Date(), true)}
              </p>
            </div>
          </div>

          {/* Tira compacta de telemetría según tipo de alerta */}
          {isSabotage && (
            <div className="bg-orange-50 px-3 py-2 rounded-xl border border-orange-200 flex items-center justify-between text-xs">
              <div>
                <span className="text-[10px] font-bold uppercase text-orange-700 block">
                  Batería Vehículo
                </span>
                <span className="text-sm font-black text-orange-950">{batExt} V (Corte)</span>
              </div>
              <div className="text-right">
                <span className="text-[10px] font-bold uppercase text-emerald-700 block">
                  Respaldo GPS
                </span>
                <span className="text-xs font-extrabold text-emerald-800">
                  🔋{' '}
                  {alertData.bateria_porcentaje !== undefined &&
                  alertData.bateria_porcentaje !== null
                    ? `${alertData.bateria_porcentaje}%`
                    : '88%'}{' '}
                  Activo
                </span>
              </div>
            </div>
          )}

          {isSpeed && (
            <div className="bg-yellow-50 px-3 py-2 rounded-xl border border-yellow-300 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <Gauge size={16} className="text-yellow-700 flex-shrink-0" />
                <div>
                  <span className="text-[10px] font-bold uppercase text-yellow-800 block">
                    Velocidad
                  </span>
                  <span className="text-sm font-black text-slate-900 tabular-nums">{velocidad} km/h</span>
                </div>
              </div>
              <div className="text-right">
                <span className="text-[10px] font-semibold text-yellow-900 block">
                  Límite: {limite} km/h
                </span>
                <span className="text-[10px] font-bold text-slate-900 bg-yellow-300 px-1.5 py-0.5 rounded-full tabular-nums">
                  +{Math.max(0, (velocidad || 0) - limite)} km/h
                </span>
              </div>
            </div>
          )}

          {/* Ubicación / Calle de Referencia del Evento */}
          <div className="bg-indigo-50/70 px-2.5 py-2 rounded-xl border border-indigo-100 flex items-start justify-between gap-2 text-xs">
            <div className="flex items-start gap-2 min-w-0">
              <MapPin size={14} className="text-indigo-600 mt-0.5 flex-shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase text-indigo-700 leading-tight">
                  Ubicación / Referencia
                </p>
                {hasValidCoords ? (
                  <>
                    <p className="text-xs font-bold text-slate-800 leading-snug mt-0.5 break-words">
                      {loadingAddress && !locationAddress
                        ? 'Buscando calle o referencia...'
                        : locationAddress || `${latNum.toFixed(5)}, ${lngNum.toFixed(5)}`}
                    </p>
                    <p className="font-mono text-[10px] text-slate-500 tabular-nums mt-0.5">
                      {latNum.toFixed(5)}, {lngNum.toFixed(5)}
                    </p>
                  </>
                ) : (
                  <p className="text-[11px] font-medium text-slate-600 mt-0.5">
                    Sin señal satelital en el evento (vehículo bajo techo)
                  </p>
                )}
              </div>
            </div>
            {hasValidCoords && (
              <a
                href={`https://www.google.com/maps?q=${latNum},${lngNum}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2 py-1 rounded-lg bg-white border border-indigo-200 text-indigo-700 hover:bg-indigo-100 text-[10px] font-bold inline-flex items-center gap-1 flex-shrink-0 mt-0.5"
                title="Abrir ubicación exacta en Google Maps"
              >
                <span>Maps</span>
                <ExternalLink size={10} />
              </a>
            )}
          </div>

          {/* Conductor en línea compacta */}
          <div className="bg-slate-50 px-2.5 py-1.5 rounded-xl border border-slate-100 flex items-center justify-between text-xs">
            <span className="text-[10px] text-slate-400 font-bold uppercase">Conductor:</span>
            <span className="font-bold text-slate-700 truncate max-w-[190px]">
              {alertData.conductor_nombre || alertData.conductor || 'Titular / Unidad'}
            </span>
          </div>

          {/* Formulario de Atención Rápida */}
          <form onSubmit={handleSubmit} className="space-y-2 pt-1 border-t border-slate-100">
            <select
              className="w-full py-1.5 px-2.5 text-xs sm:text-sm border border-slate-300 rounded-xl outline-none font-semibold text-slate-700 bg-white"
              value={estado}
              onChange={(e) => setEstado(e.target.value)}
            >
              {isSabotage ? (
                <>
                  <option value="atendida">Atendida / Vehículo y Batería Verificados</option>
                  <option value="falsa_alarma">Falsa Alarma / Mantenimiento de Batería</option>
                </>
              ) : isSpeed ? (
                <>
                  <option value="atendida">Atendida / Conductor Notificado</option>
                  <option value="falsa_alarma">Falsa Alarma / Revisión GPS</option>
                </>
              ) : isResguardo ? (
                <>
                  <option value="atendida">Atendida / Vehículo Verificado</option>
                  <option value="falsa_alarma">Falsa Alarma / Uso Autorizado</option>
                </>
              ) : (
                <>
                  <option value="atendida">Atendida / Emergencia Verificada</option>
                  <option value="falsa_alarma">Falsa Alarma / Prueba de Botón</option>
                </>
              )}
            </select>

            <input
              type="text"
              className="w-full py-1.5 px-2.5 text-xs sm:text-sm border border-slate-300 rounded-xl outline-none text-slate-700"
              placeholder="Nota opcional (o toca Atender directo)..."
              value={observaciones}
              onChange={(e) => setObservaciones(e.target.value)}
            />

            <div className="flex gap-2 pt-0.5">
              <button
                type="button"
                onClick={handleGoToMap}
                className="flex-1 bg-slate-800 hover:bg-slate-900 text-white font-semibold py-2 px-3 rounded-xl text-xs sm:text-sm transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <MapPin size={14} />
                <span>Ver Mapa</span>
              </button>
              <button
                type="submit"
                disabled={loading}
                className={`flex-1 ${
                  isSabotage
                    ? 'bg-orange-600 hover:bg-orange-700 text-white'
                    : isCrash
                    ? 'bg-fuchsia-600 hover:bg-fuchsia-700 text-white'
                    : isSpeed
                    ? 'bg-yellow-400 hover:bg-yellow-500 text-slate-950'
                    : isResguardo
                    ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                    : 'bg-red-600 hover:bg-red-700 text-white'
                } font-bold py-2 px-3 rounded-xl text-xs sm:text-sm transition-colors shadow-md flex justify-center items-center cursor-pointer`}
              >
                {loading ? 'Guardando...' : 'Atender'}
              </button>
            </div>
          </form>
        </div>
      </div>

      <style
        dangerouslySetInnerHTML={{
          __html: `
        @keyframes pulse-border {
          0%, 100% { border-color: #dc2626; box-shadow: 0 0 0 0 rgba(220, 38, 38, 0.65); }
          50% { border-color: #fca5a5; box-shadow: 0 0 0 10px rgba(220, 38, 38, 0); }
        }
        @keyframes pulse-border-orange {
          0%, 100% { border-color: #ea580c; box-shadow: 0 0 0 0 rgba(234, 88, 12, 0.65); }
          50% { border-color: #fdba74; box-shadow: 0 0 0 10px rgba(234, 88, 12, 0); }
        }
        @keyframes pulse-border-yellow {
          0%, 100% { border-color: #facc15; box-shadow: 0 0 0 0 rgba(250, 204, 21, 0.65); }
          50% { border-color: #fef08a; box-shadow: 0 0 0 10px rgba(250, 204, 21, 0); }
        }
        @keyframes pulse-border-indigo {
          0%, 100% { border-color: #4f46e5; box-shadow: 0 0 0 0 rgba(79, 70, 229, 0.65); }
          50% { border-color: #a5b4fc; box-shadow: 0 0 0 10px rgba(79, 70, 229, 0); }
        }
        @keyframes pulse-border-fuchsia {
          0%, 100% { border-color: #c026d3; box-shadow: 0 0 0 0 rgba(217, 70, 239, 0.7); }
          50% { border-color: #f0abfc; box-shadow: 0 0 0 10px rgba(217, 70, 239, 0); }
        }
        .animate-pulse-border {
          animation: pulse-border 2s infinite;
        }
        .animate-pulse-border-orange {
          animation: pulse-border-orange 2s infinite;
        }
        .animate-pulse-border-yellow {
          animation: pulse-border-yellow 2s infinite;
        }
        .animate-pulse-border-indigo {
          animation: pulse-border-indigo 2s infinite;
        }
        .animate-pulse-border-fuchsia {
          animation: pulse-border-fuchsia 2s infinite;
        }
      `
        }}
      />
    </div>
  );
}
