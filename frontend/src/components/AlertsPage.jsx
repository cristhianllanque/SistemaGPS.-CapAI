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
  Map as MapIcon
} from 'lucide-react';
import { formatPeruDateTime } from '../utils/peruTime';
import AlertaPanicoModal from './AlertaPanicoModal';
import { API_BASE_URL as API } from '../config';
import { emitLiveSync, useLiveSync } from '../utils/liveSync';
import { getCachedAddressSync, resolveStreetAddress } from '../utils/reverseGeocode';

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
    let pendientes = 0;
    for (const a of alertas) {
      if (a.tipo === 'panico') panico += 1;
      else if (a.tipo === 'sabotaje') sabotaje += 1;
      else if (a.tipo === 'exceso_velocidad') velocidad += 1;
      if (a.estado === 'pendiente') pendientes += 1;
    }
    return { total: alertas.length, panico, sabotaje, velocidad, pendientes };
  }, [alertas]);

  const filteredAlertas = useMemo(() => {
    return alertas.filter((a) => {
      if (soloPendientes && a.estado !== 'pendiente') return false;
      if (filterTipo === 'panico') return a.tipo === 'panico';
      if (filterTipo === 'sabotaje') return a.tipo === 'sabotaje';
      if (filterTipo === 'velocidad') return a.tipo === 'exceso_velocidad';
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

  // Tarjetas modernas de dos tonos (cuerpo principal vibrante + franja inferior más clara)
  // Rojo = Botón de Pánico SOS · Naranja = Sabotaje de Batería · Amarillo = Exceso de Velocidad
  const getCardTheme = (alerta) => {
    if (alerta.tipo === 'sabotaje') {
      return {
        label: 'Sabotaje de Batería',
        metric: alerta.bateria_ext != null ? `${alerta.bateria_ext} V` : 'Corte 12V',
        Icon: Unplug,
        bodyStyle: { background: 'linear-gradient(135deg, #EA580C 0%, #D94E07 100%)' },
        footerStyle: { backgroundColor: '#F97316' },
        textMain: 'text-white',
        textMuted: 'text-white/85',
        badgeBg: 'bg-black/20 text-white border-white/20',
        actionBtn: 'bg-white text-orange-700 hover:bg-orange-50',
        shadow: 'shadow-orange-600/20',
      };
    }
    if (alerta.tipo === 'exceso_velocidad') {
      return {
        label: 'Exceso de Velocidad',
        metric: alerta.velocidad ? `${alerta.velocidad} km/h` : 'Exceso',
        Icon: Gauge,
        bodyStyle: { background: 'linear-gradient(135deg, #EAB308 0%, #CA8A04 100%)' },
        footerStyle: { backgroundColor: '#FACC15' },
        textMain: 'text-slate-950',
        textMuted: 'text-slate-900/80',
        badgeBg: 'bg-slate-950/12 text-slate-950 border-slate-950/15',
        actionBtn: 'bg-slate-950 text-yellow-300 hover:bg-slate-900',
        shadow: 'shadow-yellow-500/25',
      };
    }
    return {
      label: 'Botón de Pánico SOS',
      metric: 'SOS',
      Icon: ShieldAlert,
      bodyStyle: { background: 'linear-gradient(135deg, #DC2626 0%, #B91C1C 100%)' },
      footerStyle: { backgroundColor: '#EF4444' },
      textMain: 'text-white',
      textMuted: 'text-white/85',
      badgeBg: 'bg-black/20 text-white border-white/20',
      actionBtn: 'bg-white text-red-700 hover:bg-red-50',
      shadow: 'shadow-red-600/20',
    };
  };

  const getStatusLabel = (estado) => {
    if (estado === 'pendiente') return { text: 'Pendiente', Icon: AlertTriangle, pulse: true };
    if (estado === 'atendida') return { text: 'Atendida', Icon: CheckCircle2, pulse: false };
    return { text: 'Falsa Alarma', Icon: XCircle, pulse: false };
  };

  const filterTabs = [
    { id: 'todos', label: 'Todas', count: counts.total, Icon: null, activeCls: 'bg-slate-900 text-white shadow-sm' },
    { id: 'panico', label: 'Pánico', count: counts.panico, Icon: ShieldAlert, activeCls: 'bg-red-600 text-white shadow-sm' },
    { id: 'sabotaje', label: 'Sabotaje', count: counts.sabotaje, Icon: Unplug, activeCls: 'bg-orange-600 text-white shadow-sm' },
    { id: 'velocidad', label: 'Velocidad', count: counts.velocidad, Icon: Gauge, activeCls: 'bg-yellow-400 text-slate-950 shadow-sm' },
  ];

  return (
    <div className="p-3 md:p-6 max-w-6xl mx-auto space-y-3.5 md:space-y-5 select-none">
      {selectedAlert && (
        <AlertaPanicoModal
          alertData={selectedAlert}
          onClose={() => setSelectedAlert(null)}
          onAttended={() => {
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

      {/* Encabezado y Filtros Cromáticos */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 md:gap-4">
        <div className="hidden md:block">
          <h1 className="text-xl md:text-2xl font-bold text-slate-800 flex items-center gap-2">
            <AlertTriangle size={22} className="text-red-600 flex-shrink-0" />
            <span>Historial de Alertas de Seguridad</span>
          </h1>
          <p className="text-slate-500 text-xs md:text-sm mt-0.5">
            Rojo: Pánico SOS · Naranja: Sabotaje de Batería · Amarillo: Exceso de Velocidad
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full md:w-auto">
          <div className="grid grid-cols-4 md:flex bg-slate-200/80 p-1 rounded-xl gap-1 w-full md:w-auto">
            {filterTabs.map((tab) => {
              const isActive = filterTipo === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTipo(tab.id)}
                  className={`flex items-center justify-center gap-1 px-1.5 md:px-3 py-1.5 rounded-lg text-[11px] md:text-xs font-bold transition-all active:scale-[0.97] cursor-pointer ${
                    isActive ? tab.activeCls : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.Icon && <tab.Icon size={12} className="hidden sm:inline-block flex-shrink-0" />}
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
            className={`flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] md:text-xs font-bold border transition-all active:scale-[0.98] cursor-pointer flex-shrink-0 ${
              soloPendientes
                ? 'bg-red-600 text-white border-red-600 shadow-xs'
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
      </div>

      {/* Skeleton de Carga */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="rounded-2xl overflow-hidden shadow-sm animate-pulse">
              <div className="h-16 bg-slate-200 p-4" />
              <div className="h-9 bg-slate-300/70 px-4" />
            </div>
          ))}
        </div>
      ) : filteredAlertas.length === 0 ? (
        <div className="bg-white rounded-2xl shadow-xs border border-slate-200 p-8 md:p-12 text-center">
          <CheckCircle2 size={38} className="mx-auto mb-2.5 text-emerald-500 opacity-80" />
          <p className="font-bold text-slate-800 text-sm md:text-base">
            {soloPendientes ? 'Sin alertas pendientes por atender' : 'No hay alertas registradas en esta vista'}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Cualquier evento de pánico, corte de batería o exceso de velocidad aparecerá aquí al instante.
          </p>
        </div>
      ) : (
        /* Tarjetas Modernas de Dos Tonos (Móvil 1 columna, Escritorio 2 columnas) */
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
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
                className={`rounded-2xl overflow-hidden shadow-md ${theme.shadow} transition-all active:scale-[0.99] cursor-pointer`}
              >
                {/* Bloque Superior Principal en Color Sólido Vibrante */}
                <div style={theme.bodyStyle} className={`px-4 pt-3.5 pb-3 ${theme.textMain}`}>
                  <div className="flex items-start justify-between gap-3">
                    {/* Izquierda: Placa grande + Tipo de Alerta claro */}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-2xl sm:text-[26px] font-black font-mono tracking-tight leading-none">
                          {a.placa || 'SIN PLACA'}
                        </span>
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${theme.badgeBg}`}>
                          {statusMeta.pulse && <span className="w-1.5 h-1.5 rounded-full bg-current animate-ping" />}
                          <span>{statusMeta.text}</span>
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-1.5">
                        <theme.Icon size={15} className="flex-shrink-0 opacity-95" />
                        <span className="text-sm font-extrabold tracking-tight leading-tight truncate">
                          {theme.label}
                        </span>
                      </div>
                    </div>

                    {/* Derecha: Hora + Métrica o Botón Atender */}
                    <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                      <span className={`text-xs font-extrabold tabular-nums ${theme.textMuted}`}>
                        {formatPeruDateTime(a.fecha_hora, true)}
                      </span>
                      {isPending ? (
                        <button
                          type="button"
                          onClick={(e) => handleAtenderClick(a, e)}
                          className={`px-3 py-1 rounded-xl text-xs font-black shadow-sm active:scale-95 transition-all cursor-pointer ${theme.actionBtn}`}
                        >
                          Atender
                        </button>
                      ) : (
                        <span className={`text-sm font-black tracking-tight tabular-nums ${theme.textMain}`}>
                          {theme.metric}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Franja Inferior del Mismo Color (tono más claro, estilo tarjeta moderna de referencia) */}
                <div
                  style={theme.footerStyle}
                  className={`px-4 py-2 flex items-center justify-between gap-2 ${theme.textMain}`}
                >
                  <div className="flex items-center gap-1.5 min-w-0 flex-1 text-xs font-bold">
                    <MapPin size={13} className="flex-shrink-0 opacity-90" />
                    <span className="truncate">
                      {streetText || a.conductor_nombre || 'Toca para ver ubicación y detalles'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-shrink-0 text-[11px] font-bold opacity-90">
                    {!isPending && a.usuario_atendio_nombre && (
                      <span className="hidden sm:inline truncate max-w-[110px]">
                        · {a.usuario_atendio_nombre}
                      </span>
                    )}
                    {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </div>
                </div>

                {/* Panel Desplegable Limpio con Acciones y Trazabilidad Completa */}
                {isExpanded && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="bg-white px-4 py-3 space-y-2.5 text-xs text-slate-700 border-x border-b border-slate-200/80 rounded-b-2xl"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-slate-600 min-w-0">
                        <User size={13} className="text-slate-400 flex-shrink-0" />
                        <span className="truncate">
                          Conductor: <strong className="text-slate-900">{a.conductor_nombre || 'Titular / Unidad'}</strong>
                        </span>
                      </div>
                      {a.tipo === 'exceso_velocidad' && a.velocidad && (
                        <span className="font-black text-yellow-800 bg-yellow-100 px-2 py-0.5 rounded-full text-[11px] tabular-nums flex-shrink-0">
                          {a.velocidad} km/h
                        </span>
                      )}
                    </div>

                    {hasValidAlertCoords(a) && (
                      <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-100 space-y-1.5">
                        <div className="flex items-start gap-1.5 text-slate-800 font-semibold">
                          <MapPin size={13} className="text-indigo-600 mt-0.5 flex-shrink-0" />
                          <span className="leading-snug">
                            {streetText || 'Ubicación satelital registrada'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 pl-4">
                          <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                            {Number(a.latitud).toFixed(5)}, {Number(a.longitud).toFixed(5)}
                          </span>
                          <div className="flex items-center gap-1.5">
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
                      </div>
                    )}

                    {!isPending && (
                      <div className="space-y-1.5 pt-1 border-t border-slate-100">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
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
