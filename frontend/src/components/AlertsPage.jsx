import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  XCircle,
  FileText,
  User,
  ShieldAlert,
  Unplug,
  Gauge,
  ChevronDown,
  ChevronUp,
  MapPin,
  ExternalLink,
  Map as MapIcon,
  ShieldCheck,
  Radio
} from 'lucide-react';
import { formatPeruDateTime } from '../utils/peruTime';
import AlertaPanicoModal from './AlertaPanicoModal';
import { API_BASE_URL as API } from '../config';
import { emitLiveSync, useLiveSync } from '../utils/liveSync';
import { getCachedAddressSync, resolveStreetAddress } from '../utils/reverseGeocode';
import { clearVehicleAlertInAllFleetCaches } from '../utils/fleet';

function hasValidAlertCoords(a) {
  if (!a || a.latitud == null || a.longitud == null) return false;
  const lat = Number(a.latitud);
  const lng = Number(a.longitud);
  return !isNaN(lat) && !isNaN(lng) && (Math.abs(lat) > 0.001 || Math.abs(lng) > 0.001);
}

export default function AlertsPage() {
  const navigate = useNavigate();
  const [alertas, setAlertas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedAlert, setSelectedAlert] = useState(null);
  const [filterTipo, setFilterTipo] = useState('todos');
  const [soloPendientes, setSoloPendientes] = useState(false);
  const [expandedId, setExpandedId] = useState(null);
  const [alertAddresses, setAlertAddresses] = useState({});

  const token = localStorage.getItem('token');
  const headers = { Authorization: `Bearer ${token}` };

  const fetchAlertas = async () => {
    try {
      const res = await axios.get(`${API}/api/alertas/historial`, { headers });
      setAlertas(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAlertas();
  }, []);

  useLiveSync(['alertas'], () => {
    fetchAlertas();
  });

  const handleAtenderClick = (alerta, e) => {
    if (e) e.stopPropagation();
    setSelectedAlert(alerta);
  };

  const counts = useMemo(() => {
    let panico = 0;
    let sabotaje = 0;
    let velocidad = 0;
    let resguardo = 0;
    let pendientes = 0;
    for (const a of alertas) {
      if (a.tipo === 'panico') panico += 1;
      else if (a.tipo === 'sabotaje') sabotaje += 1;
      else if (a.tipo === 'exceso_velocidad') velocidad += 1;
      else if (a.tipo === 'movimiento_resguardo' || a.tipo === 'jammer') resguardo += 1;
      if (a.estado === 'pendiente') pendientes += 1;
    }
    return { total: alertas.length, panico, sabotaje, velocidad, resguardo, pendientes };
  }, [alertas]);

  const filteredAlertas = useMemo(() => {
    return alertas.filter((a) => {
      if (soloPendientes && a.estado !== 'pendiente') return false;
      if (filterTipo === 'panico') return a.tipo === 'panico';
      if (filterTipo === 'sabotaje') return a.tipo === 'sabotaje';
      if (filterTipo === 'velocidad') return a.tipo === 'exceso_velocidad';
      if (filterTipo === 'resguardo') return a.tipo === 'movimiento_resguardo' || a.tipo === 'jammer';
      return true;
    });
  }, [alertas, filterTipo, soloPendientes]);

  // Resolver direcciones/calles de referencia para las alertas visibles (caché instantáneo)
  useEffect(() => {
    let active = true;
    const targets = filteredAlertas.slice(0, 18).filter(hasValidAlertCoords);
    if (expandedId) {
      const expItem = filteredAlertas.find((x) => x.id === expandedId);
      if (expItem && hasValidAlertCoords(expItem) && !targets.some((t) => t.id === expItem.id)) {
        targets.push(expItem);
      }
    }

    const immediate = {};
    const pendingFetch = [];
    targets.forEach((a) => {
      if (alertAddresses[a.id]) return;
      const cached = getCachedAddressSync(a.latitud, a.longitud);
      if (cached) {
        immediate[a.id] = cached;
      } else {
        pendingFetch.push(a);
      }
    });

    if (Object.keys(immediate).length > 0) {
      setAlertAddresses((prev) => ({ ...prev, ...immediate }));
    }

    pendingFetch.forEach((a, idx) => {
      setTimeout(() => {
        resolveStreetAddress(a.latitud, a.longitud).then((addr) => {
          if (active && addr) {
            setAlertAddresses((prev) => (prev[a.id] === addr ? prev : { ...prev, [a.id]: addr }));
          }
        });
      }, idx * 140);
    });

    return () => {
      active = false;
    };
  }, [filteredAlertas, expandedId]);

  // Tonos modernos suavizados (menos intensos a la vista, manteniendo dos tonos limpios y dinámicos)
  // Rojo suave = Botón de Pánico · Naranja suave = Sabotaje · Amarillo miel = Exceso de Velocidad
  const getCardTheme = (alerta) => {
    if (alerta.tipo === 'sabotaje') {
      return {
        label: 'Sabotaje de Batería',
        metric: alerta.bateria_ext != null ? `${alerta.bateria_ext} V` : 'Corte 12V',
        Icon: Unplug,
        bodyStyle: { background: 'linear-gradient(135deg, #DD6E32 0%, #CC5F25 100%)' },
        footerStyle: { backgroundColor: '#E98249' },
        textMain: 'text-white',
        textMuted: 'text-white/85',
        badgeBg: 'bg-black/15 text-white border-white/20',
        actionBtn: 'bg-white text-orange-700 hover:bg-orange-50',
      };
    }
    if (alerta.tipo === 'exceso_velocidad') {
      return {
        label: 'Exceso de Velocidad',
        metric: alerta.velocidad ? `${alerta.velocidad} km/h` : 'Exceso',
        Icon: Gauge,
        bodyStyle: { background: 'linear-gradient(135deg, #DFB336 0%, #CFA229 100%)' },
        footerStyle: { backgroundColor: '#EBC34F' },
        textMain: 'text-slate-900',
        textMuted: 'text-slate-900/75',
        badgeBg: 'bg-slate-900/12 text-slate-900 border-slate-900/15',
        actionBtn: 'bg-slate-900 text-amber-200 hover:bg-slate-800',
      };
    }
    if (alerta.tipo === 'jammer' || alerta.tipo === 'movimiento_resguardo') {
      const isJam = alerta.tipo === 'jammer';
      return {
        label: isJam ? 'Posible Jammer / Sin Señal' : 'Movimiento en Modo Resguardo',
        metric: isJam ? 'JAMMER' : 'RESGUARDO',
        Icon: isJam ? Radio : ShieldCheck,
        bodyStyle: { background: 'linear-gradient(135deg, #5658CE 0%, #4849B8 100%)' },
        footerStyle: { backgroundColor: '#6B6DDC' },
        textMain: 'text-white',
        textMuted: 'text-white/85',
        badgeBg: 'bg-black/15 text-white border-white/20',
        actionBtn: 'bg-white text-indigo-700 hover:bg-indigo-50',
      };
    }
    return {
      label: 'Botón de Pánico SOS',
      metric: 'SOS',
      Icon: ShieldAlert,
      bodyStyle: { background: 'linear-gradient(135deg, #D24343 0%, #BD3434 100%)' },
      footerStyle: { backgroundColor: '#DF5959' },
      textMain: 'text-white',
      textMuted: 'text-white/85',
      badgeBg: 'bg-black/15 text-white border-white/20',
      actionBtn: 'bg-white text-red-700 hover:bg-red-50',
    };
  };

  const getStatusLabel = (estado) => {
    if (estado === 'pendiente') return { text: 'Pendiente', pulse: true };
    if (estado === 'atendida') return { text: 'Atendida', pulse: false };
    return { text: 'Falsa Alarma', pulse: false };
  };

  const filterTabs = [
    { id: 'todos', label: 'Todas', count: counts.total, Icon: null, activeCls: 'bg-slate-900 text-white shadow-xs' },
    { id: 'panico', label: 'Pánico', count: counts.panico, Icon: ShieldAlert, activeCls: 'bg-[#D24343] text-white shadow-xs' },
    { id: 'sabotaje', label: 'Sabotaje', count: counts.sabotaje, Icon: Unplug, activeCls: 'bg-[#DD6E32] text-white shadow-xs' },
    { id: 'velocidad', label: 'Velocidad', count: counts.velocidad, Icon: Gauge, activeCls: 'bg-[#E3B739] text-slate-900 shadow-xs' },
    { id: 'resguardo', label: 'Resguardo', count: counts.resguardo, Icon: ShieldCheck, activeCls: 'bg-[#5658CE] text-white shadow-xs' },
  ];

  return (
    <div className="w-full px-3 sm:px-5 md:px-6 py-3 md:py-4 space-y-3 select-none">
      {selectedAlert && (
        <AlertaPanicoModal
          alertData={selectedAlert}
          onClose={() => setSelectedAlert(null)}
          onAttended={() => {
            clearVehicleAlertInAllFleetCaches(selectedAlert.vehiculo_id, {
              keepSabotaje: false,
              keepPanico: false,
            });
            emitLiveSync({
              type: 'alert_resolved',
              alerta_id: selectedAlert.id,
              vehiculo_id: selectedAlert.vehiculo_id,
              alerta_tipo: selectedAlert.tipo,
              has_pending_sabotaje: false,
              has_pending_panico: false,
            });
            fetchAlertas();
          }}
        />
      )}

      {/* Barra Superior Limpia a Ancho Completo (Sin textos de relleno) */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 w-full">
        <div className="grid grid-cols-5 sm:flex bg-slate-200/80 p-1 rounded-xl gap-1 flex-1 sm:flex-initial">
          {filterTabs.map((tab) => {
            const isActive = filterTipo === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTipo(tab.id)}
                className={`flex items-center justify-center gap-1.5 px-2 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold transition-all active:scale-[0.97] cursor-pointer ${
                  isActive ? tab.activeCls : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.Icon && <tab.Icon size={13} className="hidden sm:inline-block flex-shrink-0" />}
                <span className="truncate">{tab.label}</span>
                <span className={`text-[10px] tabular-nums px-1.5 rounded-full ${isActive ? 'bg-black/15' : 'text-slate-500'}`}>
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setSoloPendientes((prev) => !prev)}
          className={`flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold border transition-all active:scale-[0.98] cursor-pointer flex-shrink-0 ${
            soloPendientes
              ? 'bg-[#D24343] text-white border-[#D24343] shadow-xs'
              : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              soloPendientes ? 'bg-white' : counts.pendientes > 0 ? 'bg-red-500 animate-pulse' : 'bg-slate-300'
            }`}
          />
          <span>Pendientes</span>
          <span
            className={`tabular-nums px-1.5 rounded-full text-[10px] ${
              soloPendientes ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            {counts.pendientes}
          </span>
        </button>
      </div>

      {/* Skeleton de Carga */}
      {loading ? (
        <div className="flex flex-col gap-2.5 w-full">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="w-full rounded-2xl overflow-hidden shadow-xs animate-pulse">
              <div className="h-14 bg-slate-200" />
              <div className="h-8 bg-slate-300/70" />
            </div>
          ))}
        </div>
      ) : filteredAlertas.length === 0 ? (
        <div className="w-full bg-white rounded-2xl shadow-xs border border-slate-200 p-8 md:p-12 text-center">
          <CheckCircle2 size={38} className="mx-auto mb-2.5 text-emerald-500 opacity-80" />
          <p className="font-bold text-slate-800 text-sm md:text-base">
            {soloPendientes ? 'Sin alertas pendientes' : 'No hay alertas en esta vista'}
          </p>
        </div>
      ) : (
        /* Una Sola Columna Dinámica a Todo el Ancho (Móvil y Escritorio sin espacios sobrantes) */
        <div className="flex flex-col gap-2.5 w-full">
          {filteredAlertas.map((a) => {
            const theme = getCardTheme(a);
            const statusMeta = getStatusLabel(a.estado);
            const isPending = a.estado === 'pendiente';
            const isExpanded = expandedId === a.id;
            const streetText = alertAddresses[a.id];

            return (
              <div
                key={a.id}
                onClick={() => setExpandedId(isExpanded ? null : a.id)}
                className="w-full rounded-2xl overflow-hidden shadow-sm hover:shadow-md transition-all active:scale-[0.995] cursor-pointer"
              >
                {/* Franja Superior Principal (Ancho completo, limpia y legible) */}
                <div style={theme.bodyStyle} className={`px-4 py-3 sm:px-5 ${theme.textMain}`}>
                  <div className="flex items-center justify-between gap-3">
                    {/* Izquierda: Placa + Tipo de Evento + Estado */}
                    <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xl sm:text-2xl font-black font-mono tracking-tight leading-none">
                          {a.placa || 'SIN PLACA'}
                        </span>
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${theme.badgeBg}`}>
                          {statusMeta.pulse && <span className="w-1.5 h-1.5 rounded-full bg-current animate-ping" />}
                          <span>{statusMeta.text}</span>
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 min-w-0">
                        <theme.Icon size={15} className="flex-shrink-0 opacity-95" />
                        <span className="text-sm font-extrabold tracking-tight leading-tight truncate">
                          {theme.label}
                        </span>
                      </div>
                    </div>

                    {/* Derecha: Hora + Métrica o Botón Atender */}
                    <div className="flex flex-col sm:flex-row items-end sm:items-center gap-1.5 sm:gap-3 flex-shrink-0">
                      <span className={`text-xs font-extrabold tabular-nums ${theme.textMuted}`}>
                        {formatPeruDateTime(a.fecha_hora, true)}
                      </span>
                      {isPending ? (
                        <button
                          type="button"
                          onClick={(e) => handleAtenderClick(a, e)}
                          className={`px-3.5 py-1 rounded-xl text-xs font-black shadow-xs active:scale-95 transition-all cursor-pointer ${theme.actionBtn}`}
                        >
                          Atender
                        </button>
                      ) : (
                        <span className={`text-xs sm:text-sm font-black tracking-tight tabular-nums px-2 py-0.5 rounded-lg bg-black/10 ${theme.textMain}`}>
                          {theme.metric}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Franja Inferior del Mismo Color (tono más claro con ubicación y quién atendió) */}
                <div
                  style={theme.footerStyle}
                  className={`px-4 sm:px-5 py-1.5 flex items-center justify-between gap-2 ${theme.textMain}`}
                >
                  <div className="flex items-center gap-1.5 min-w-0 flex-1 text-xs font-bold">
                    <MapPin size={13} className="flex-shrink-0 opacity-90" />
                    <span className="truncate">
                      {streetText || a.conductor_nombre || 'Toca para ver ubicación y detalles'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0 text-[11px] font-bold opacity-90">
                    {!isPending && a.usuario_atendio_nombre && (
                      <span className="truncate max-w-[160px] sm:max-w-[260px]">
                        {a.usuario_atendio_nombre}
                      </span>
                    )}
                    {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </div>
                </div>

                {/* Panel Desplegable Limpio al Tocar */}
                {isExpanded && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="bg-white px-4 sm:px-5 py-3 space-y-2.5 text-xs text-slate-700 border-x border-b border-slate-200/80 rounded-b-2xl"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-slate-600 min-w-0">
                        <User size={13} className="text-slate-400 flex-shrink-0" />
                        <span className="truncate">
                          Conductor: <strong className="text-slate-900">{a.conductor_nombre || 'Titular / Unidad'}</strong>
                        </span>
                      </div>
                      {a.tipo === 'exceso_velocidad' && a.velocidad && (
                        <span className="font-black text-amber-900 bg-amber-100 px-2 py-0.5 rounded-full text-[11px] tabular-nums flex-shrink-0">
                          {a.velocidad} km/h
                        </span>
                      )}
                    </div>

                    {hasValidAlertCoords(a) && (
                      <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-start gap-1.5 text-slate-800 font-semibold">
                            <MapPin size={13} className="text-indigo-600 mt-0.5 flex-shrink-0" />
                            <span className="leading-snug">
                              {streetText || 'Ubicación satelital registrada'}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-slate-400 tabular-nums pl-5 block mt-0.5">
                            {Number(a.latitud).toFixed(5)}, {Number(a.longitud).toFixed(5)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 pl-5 sm:pl-0 flex-shrink-0">
                          {a.vehiculo_id && (
                            <button
                              type="button"
                              onClick={() => navigate(`/monitoreo?vehiculo=${a.vehiculo_id}`)}
                              className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <MapIcon size={11} />
                              <span>Ver Mapa</span>
                            </button>
                          )}
                          <a
                            href={`https://www.google.com/maps?q=${a.latitud},${a.longitud}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-bold inline-flex items-center gap-1"
                          >
                            <span>Maps</span>
                            <ExternalLink size={11} />
                          </a>
                        </div>
                      </div>
                    )}

                    {!isPending && (
                      <div className="space-y-1.5 pt-1 border-t border-slate-100">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                          <span className="flex items-center gap-1.5">
                            <CheckCircle2 size={13} className="text-emerald-600 flex-shrink-0" />
                            <span>
                              Atendido por: <strong className="text-slate-900">{a.usuario_atendio_nombre || 'Sistema'}</strong>
                            </span>
                          </span>
                          {a.fecha_atencion && (
                            <span className="text-slate-400 tabular-nums flex items-center gap-1">
                              <Clock size={11} />
                              {formatPeruDateTime(a.fecha_atencion, false)}
                            </span>
                          )}
                        </div>
                        {a.observaciones_atencion && (
                          <div className="flex items-start gap-1.5 bg-slate-50 px-2.5 py-2 rounded-lg border border-slate-100">
                            <FileText size={13} className="text-indigo-500 mt-0.5 flex-shrink-0" />
                            <span className="italic text-slate-600 select-text">"{a.observaciones_atencion}"</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
