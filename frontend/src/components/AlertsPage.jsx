import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import {
  CheckCircle2,
  Clock,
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
  Radio,
  KeyRound
} from 'lucide-react';
import { formatPeruDateTime, formatPeruTime, getPeruDateParts } from '../utils/peruTime';
import AlertaPanicoModal from './AlertaPanicoModal';
import { API_BASE_URL as API } from '../config';
import { emitLiveSync, useLiveSync } from '../utils/liveSync';
import { getCachedAddressSync, resolveStreetAddress } from '../utils/reverseGeocode';
import { clearVehicleAlertInAllFleetCaches } from '../utils/fleet';

const MONTHS_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

function hasValidAlertCoords(a) {
  if (!a || a.latitud == null || a.longitud == null) return false;
  const lat = Number(a.latitud);
  const lng = Number(a.longitud);
  return !isNaN(lat) && !isNaN(lng) && (Math.abs(lat) > 0.001 || Math.abs(lng) > 0.001);
}

function getDateGroupInfo(fechaHora) {
  const parts = getPeruDateParts(fechaHora);
  const key = `${parts.year}-${parts.month}-${parts.day}`;

  const nowParts = getPeruDateParts(new Date());
  const todayKey = `${nowParts.year}-${nowParts.month}-${nowParts.day}`;

  const yesterdayDate = new Date(Date.now() - 86400000);
  const yParts = getPeruDateParts(yesterdayDate);
  const yesterdayKey = `${yParts.year}-${yParts.month}-${yParts.day}`;

  if (key === todayKey) return { key, label: 'Hoy' };
  if (key === yesterdayKey) return { key, label: 'Ayer' };
  const monthIdx = Math.max(0, Math.min(11, parseInt(parts.month, 10) - 1));
  return {
    key,
    label: `${parseInt(parts.day, 10)} ${MONTHS_ES[monthIdx]} ${parts.year}`
  };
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

  const isResguardoTipo = (tipo) =>
    tipo === 'movimiento_resguardo' || tipo === 'jammer' || tipo === 'encendido_no_autorizado';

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
      else if (isResguardoTipo(a.tipo)) resguardo += 1;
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
      if (filterTipo === 'resguardo') return isResguardoTipo(a.tipo);
      return true;
    });
  }, [alertas, filterTipo, soloPendientes]);

  // Agrupar cronológicamente por día (Hoy, Ayer, Fecha) para lectura limpia y ordenada
  const groupedAlertas = useMemo(() => {
    const groups = [];
    const byKey = new Map();
    for (const a of filteredAlertas) {
      const { key, label } = getDateGroupInfo(a.fecha_hora);
      let group = byKey.get(key);
      if (!group) {
        group = { key, label, items: [] };
        byKey.set(key, group);
        groups.push(group);
      }
      group.items.push(a);
    }
    return groups;
  }, [filteredAlertas]);

  // Resolver direcciones/calles de referencia para las alertas visibles (caché instantáneo)
  useEffect(() => {
    let active = true;
    const targets = filteredAlertas.slice(0, 20).filter(hasValidAlertCoords);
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

  // Tema visual ejecutivo y descansado: superficie blanca limpia con barra de acento e ícono suave por tipo
  const getCardTheme = (alerta) => {
    if (alerta.tipo === 'sabotaje') {
      return {
        label: 'Sabotaje de Batería',
        shortTag: alerta.bateria_ext != null ? `${alerta.bateria_ext}V` : 'Corte 12V',
        Icon: Unplug,
        accentBar: 'bg-orange-500',
        iconBox: 'bg-orange-50 text-orange-600 ring-1 ring-orange-200/70',
        pendingSurface: 'bg-orange-50/75 border-orange-300',
        actionBtn: 'bg-orange-600 hover:bg-orange-700 text-white',
      };
    }
    if (alerta.tipo === 'exceso_velocidad') {
      return {
        label: 'Exceso de Velocidad',
        shortTag: alerta.velocidad ? `${alerta.velocidad} km/h` : null,
        Icon: Gauge,
        accentBar: 'bg-amber-400',
        iconBox: 'bg-amber-50 text-amber-600 ring-1 ring-amber-200/80',
        pendingSurface: 'bg-amber-50/80 border-amber-300',
        actionBtn: 'bg-amber-500 hover:bg-amber-600 text-slate-950',
      };
    }
    if (alerta.tipo === 'encendido_no_autorizado') {
      return {
        label: 'Encendido no autorizado',
        shortTag: 'Resguardo',
        Icon: KeyRound,
        accentBar: 'bg-rose-600',
        iconBox: 'bg-rose-50 text-rose-600 ring-1 ring-rose-200/70',
        pendingSurface: 'bg-rose-50/80 border-rose-300',
        actionBtn: 'bg-rose-600 hover:bg-rose-700 text-white',
      };
    }
    if (alerta.tipo === 'jammer') {
      return {
        label: 'Posible Jammer / Sin señal',
        shortTag: 'Anti-Jammer',
        Icon: Radio,
        accentBar: 'bg-indigo-600',
        iconBox: 'bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200/70',
        pendingSurface: 'bg-indigo-50/80 border-indigo-300',
        actionBtn: 'bg-indigo-600 hover:bg-indigo-700 text-white',
      };
    }
    if (alerta.tipo === 'movimiento_resguardo') {
      return {
        label: 'Movimiento en Resguardo',
        shortTag: 'Resguardo',
        Icon: ShieldCheck,
        accentBar: 'bg-indigo-500',
        iconBox: 'bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200/70',
        pendingSurface: 'bg-indigo-50/80 border-indigo-300',
        actionBtn: 'bg-indigo-600 hover:bg-indigo-700 text-white',
      };
    }
    return {
      label: 'Botón de Pánico SOS',
      shortTag: 'SOS',
      Icon: ShieldAlert,
      accentBar: 'bg-red-600',
      iconBox: 'bg-red-50 text-red-600 ring-1 ring-red-200/70',
      pendingSurface: 'bg-red-50/80 border-red-300',
      actionBtn: 'bg-red-600 hover:bg-red-700 text-white',
    };
  };

  const getStatusPill = (estado) => {
    if (estado === 'pendiente') {
      return {
        text: 'Pendiente',
        cls: 'bg-red-100 text-red-700 border-red-200',
        pulse: true
      };
    }
    if (estado === 'atendida') {
      return {
        text: 'Atendida',
        cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
        pulse: false
      };
    }
    return {
      text: 'Falsa Alarma',
      cls: 'bg-slate-100 text-slate-600 border-slate-200/80',
      pulse: false
    };
  };

  const filterTabs = [
    { id: 'todos', label: 'Todas', count: counts.total, dot: 'bg-slate-400', activeCls: 'bg-slate-900 text-white border-slate-900' },
    { id: 'panico', label: 'Pánico', count: counts.panico, dot: 'bg-red-500', activeCls: 'bg-red-600 text-white border-red-600' },
    { id: 'sabotaje', label: 'Sabotaje', count: counts.sabotaje, dot: 'bg-orange-500', activeCls: 'bg-orange-600 text-white border-orange-600' },
    { id: 'velocidad', label: 'Velocidad', count: counts.velocidad, dot: 'bg-amber-400', activeCls: 'bg-amber-400 text-slate-950 border-amber-400' },
    { id: 'resguardo', label: 'Resguardo', count: counts.resguardo, dot: 'bg-indigo-500', activeCls: 'bg-indigo-600 text-white border-indigo-600' },
  ];

  return (
    <div className="w-full px-3 sm:px-5 md:px-6 py-3 md:py-4 space-y-4 select-none">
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

      {/* Barra de Filtros Limpia con Scroll Horizontal en Móvil (palabras completas, cero recortes) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 w-full">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {filterTabs.map((tab) => {
            const isActive = filterTipo === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTipo(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border whitespace-nowrap shrink-0 transition-all active:scale-95 cursor-pointer ${
                  isActive
                    ? `${tab.activeCls} shadow-xs`
                    : 'bg-white text-slate-700 border-slate-200/90 hover:border-slate-300'
                }`}
              >
                <span className={`w-2 h-2 rounded-full flex-shrink-0 ${isActive ? 'bg-current opacity-85' : tab.dot}`} />
                <span>{tab.label}</span>
                <span
                  className={`text-[11px] tabular-nums px-1.5 py-0.2 rounded-full ${
                    isActive ? 'bg-black/15' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setSoloPendientes((prev) => !prev)}
          className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold border whitespace-nowrap shrink-0 transition-all active:scale-95 cursor-pointer ${
            soloPendientes
              ? 'bg-red-600 text-white border-red-600 shadow-xs'
              : counts.pendientes > 0
              ? 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
              : 'bg-white text-slate-600 border-slate-200/90 hover:border-slate-300'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              soloPendientes ? 'bg-white' : counts.pendientes > 0 ? 'bg-red-500 animate-pulse' : 'bg-slate-300'
            }`}
          />
          <span>Pendientes</span>
          <span
            className={`tabular-nums px-1.5 rounded-full text-[11px] ${
              soloPendientes ? 'bg-white/20 text-white' : counts.pendientes > 0 ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {counts.pendientes}
          </span>
        </button>
      </div>

      {/* Contenido Principal */}
      {loading ? (
        <div className="flex flex-col gap-2.5 w-full">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="w-full h-[72px] rounded-2xl bg-white border border-slate-200/80 animate-pulse" />
          ))}
        </div>
      ) : groupedAlertas.length === 0 ? (
        <div className="w-full bg-white rounded-2xl shadow-xs border border-slate-200/80 p-10 text-center">
          <CheckCircle2 size={38} className="mx-auto mb-2.5 text-emerald-500 opacity-85" />
          <p className="font-bold text-slate-800 text-sm">
            {soloPendientes ? 'Todo en orden · Sin alertas pendientes' : 'No hay eventos en esta categoría'}
          </p>
        </div>
      ) : (
        <div className="space-y-4 w-full">
          {groupedAlertas.map((group) => (
            <section key={group.key} className="space-y-2">
              {/* Encabezado limpio de fecha (Hoy / Ayer / Fecha) */}
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  {group.label}
                </span>
                <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
                  {group.items.length} {group.items.length === 1 ? 'evento' : 'eventos'}
                </span>
              </div>

              <div className="flex flex-col gap-2 w-full">
                {group.items.map((a) => {
                  const theme = getCardTheme(a);
                  const statusPill = getStatusPill(a.estado);
                  const isPending = a.estado === 'pendiente';
                  const isExpanded = expandedId === a.id;
                  const streetText = alertAddresses[a.id];

                  return (
                    <div
                      key={a.id}
                      onClick={() => setExpandedId(isExpanded ? null : a.id)}
                      className={`relative w-full rounded-2xl border overflow-hidden transition-all cursor-pointer ${
                        isPending
                          ? `${theme.pendingSurface} shadow-sm`
                          : 'bg-white border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300'
                      }`}
                    >
                      {/* Franja lateral de color sutil (identifica el tipo al instante sin cansar la vista) */}
                      <div className={`absolute inset-y-0 left-0 w-1 ${theme.accentBar}`} />

                      {/* Cuerpo compacto y aireado de 2 líneas */}
                      <div className="pl-3.5 pr-3.5 sm:pl-4 sm:pr-4 py-3 flex items-center gap-3">
                        {/* Ícono suave por categoría */}
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${theme.iconBox}`}>
                          <theme.Icon size={19} strokeWidth={2.2} />
                        </div>

                        {/* Centro: Título claro + Placa + Dirección */}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[13px] sm:text-sm font-extrabold text-slate-900 leading-tight">
                              {theme.label}
                            </span>
                            <span className="text-[11px] font-black font-mono text-slate-700 bg-slate-100 border border-slate-200/80 px-1.5 py-0.5 rounded-md leading-none">
                              {a.placa || 'SIN PLACA'}
                            </span>
                            {a.tipo === 'exceso_velocidad' && a.velocidad && (
                              <span className="text-[10px] font-extrabold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded-md tabular-nums leading-none">
                                {a.velocidad} km/h
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 mt-1 text-xs text-slate-500 min-w-0">
                            <MapPin size={12} className="text-slate-400 flex-shrink-0" />
                            <span className="truncate">
                              {streetText || a.conductor_nombre || 'Ubicación registrada'}
                            </span>
                          </div>
                        </div>

                        {/* Derecha: Hora limpia + Estado o botón Atender */}
                        <div className="flex flex-col items-end gap-1 flex-shrink-0">
                          <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                            {formatPeruTime(a.fecha_hora, false)}
                          </span>

                          {isPending ? (
                            <button
                              type="button"
                              onClick={(e) => handleAtenderClick(a, e)}
                              className={`px-3 py-1 rounded-lg text-[11px] font-extrabold shadow-xs active:scale-95 transition-all cursor-pointer ${theme.actionBtn}`}
                            >
                              {a.tipo === 'encendido_no_autorizado' ? 'Solucionar' : 'Atender'}
                            </button>
                          ) : (
                            <div className="flex items-center gap-1">
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusPill.cls}`}>
                                {statusPill.pulse && <span className="w-1.5 h-1.5 rounded-full bg-current animate-ping" />}
                                <span>{statusPill.text}</span>
                              </span>
                              <span className="text-slate-400">
                                {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Panel de Detalles al Tocar (cero ruido visual en la lista principal) */}
                      {isExpanded && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="bg-slate-50/80 border-t border-slate-200/70 pl-4 pr-3.5 sm:px-5 py-3 space-y-2.5 text-xs text-slate-700"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div className="flex items-center gap-1.5 text-slate-600 min-w-0">
                              <Clock size={13} className="text-slate-400 flex-shrink-0" />
                              <span className="truncate">
                                Hora exacta: <strong className="text-slate-900 tabular-nums">{formatPeruDateTime(a.fecha_hora, true)}</strong>
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 text-slate-600 min-w-0">
                              <User size={13} className="text-slate-400 flex-shrink-0" />
                              <span className="truncate">
                                Conductor: <strong className="text-slate-900">{a.conductor_nombre || 'Titular / Unidad'}</strong>
                              </span>
                            </div>
                          </div>

                          {hasValidAlertCoords(a) && (
                            <div className="bg-white rounded-xl p-2.5 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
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
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold active:scale-95 transition-all cursor-pointer"
                                  >
                                    <MapIcon size={12} />
                                    <span>Ver Mapa</span>
                                  </button>
                                )}
                                <a
                                  href={`https://www.google.com/maps?q=${a.latitud},${a.longitud}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold transition-colors"
                                >
                                  <ExternalLink size={11} />
                                  <span>Maps</span>
                                </a>
                              </div>
                            </div>
                          )}

                          {!isPending && (
                            <div className="bg-white rounded-xl p-2.5 border border-slate-200/80 space-y-1">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <span className="text-[11px] font-semibold text-slate-500">
                                  Atendido por: <strong className="text-slate-800">{a.usuario_atendio_nombre || 'Operador'}</strong>
                                </span>
                                {a.fecha_atencion && (
                                  <span className="text-[10px] text-slate-400 tabular-nums">
                                    {formatPeruDateTime(a.fecha_atencion, true)}
                                  </span>
                                )}
                              </div>
                              {a.observaciones_atencion && (
                                <div className="flex items-start gap-1.5 text-[11px] text-slate-600 pt-0.5">
                                  <FileText size={12} className="text-slate-400 mt-0.5 flex-shrink-0" />
                                  <span className="leading-snug">{a.observaciones_atencion}</span>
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
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
