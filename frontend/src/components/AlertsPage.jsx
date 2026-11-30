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

  // Resolver direcciones/calles de referencia para las alertas visibles (usando caché para 0ms de carga repetida)
  useEffect(() => {
    let active = true;
    const targets = filteredAlertas.slice(0, 15).filter(hasValidAlertCoords);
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

  // Sistema cromático claro y consistente:
  // Rojo = Botón de Pánico SOS · Naranja = Sabotaje de Batería · Amarillo = Exceso de Velocidad
  const getTipoMeta = (alerta) => {
    if (alerta.tipo === 'sabotaje') {
      return {
        shortLabel: 'Sabotaje batería',
        fullLabel: 'Sabotaje / Batería Desconectada',
        Icon: Unplug,
        iconBg: 'bg-orange-100 text-orange-700 border border-orange-200',
        borderAccent: alerta.estado === 'pendiente' ? 'border-l-orange-600' : 'border-l-orange-400',
        rowTint: alerta.estado === 'pendiente' ? 'bg-orange-50/75' : 'bg-orange-50/30 hover:bg-orange-50/60',
        highlightChip: 'bg-orange-100/90 text-orange-900 border-b-2 border-orange-500',
        badgeCls: 'bg-orange-100 text-orange-800 border-orange-300',
        btnCls: 'bg-orange-600 hover:bg-orange-700 text-white shadow-orange-600/20',
      };
    }
    if (alerta.tipo === 'exceso_velocidad') {
      const velTxt = alerta.velocidad ? `${alerta.velocidad} km/h` : 'Exceso vel.';
      return {
        shortLabel: `Velocidad · ${velTxt}`,
        fullLabel: `Exceso Velocidad: ${alerta.velocidad ? `${alerta.velocidad} km/h` : 'Registrado'}`,
        Icon: Gauge,
        iconBg: 'bg-yellow-100 text-yellow-800 border border-yellow-300',
        borderAccent: alerta.estado === 'pendiente' ? 'border-l-yellow-500' : 'border-l-yellow-400',
        rowTint: alerta.estado === 'pendiente' ? 'bg-yellow-50/85' : 'bg-yellow-50/35 hover:bg-yellow-50/65',
        highlightChip: 'bg-yellow-200/85 text-slate-900 border-b-2 border-yellow-500',
        badgeCls: 'bg-yellow-100 text-yellow-900 border-yellow-400',
        btnCls: 'bg-yellow-400 hover:bg-yellow-500 text-slate-950 shadow-yellow-500/20',
      };
    }
    return {
      shortLabel: 'Botón de Pánico',
      fullLabel: 'Botón de Pánico SOS',
      Icon: ShieldAlert,
      iconBg: 'bg-red-100 text-red-700 border border-red-200',
      borderAccent: alerta.estado === 'pendiente' ? 'border-l-red-600' : 'border-l-red-400',
      rowTint: alerta.estado === 'pendiente' ? 'bg-red-50/75' : 'bg-red-50/30 hover:bg-red-50/55',
      highlightChip: 'bg-red-100/90 text-red-900 border-b-2 border-red-600',
      badgeCls: 'bg-red-100 text-red-800 border-red-300',
      btnCls: 'bg-red-600 hover:bg-red-700 text-white shadow-red-600/20',
    };
  };

  const getStatusBadge = (estado, compact = false) => {
    const pad = compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs';
    switch (estado) {
      case 'pendiente':
        return (
          <span className={`inline-flex items-center gap-1 font-bold bg-red-100 text-red-700 rounded-full border border-red-200 ${pad}`}>
            <span className="w-1.5 h-1.5 rounded-full bg-red-600 animate-pulse" />
            Pendiente
          </span>
        );
      case 'atendida':
        return (
          <span className={`inline-flex items-center gap-1 font-semibold bg-emerald-50 text-emerald-700 rounded-full border border-emerald-200 ${pad}`}>
            <CheckCircle2 size={compact ? 10 : 13} />
            Atendida
          </span>
        );
      case 'falsa_alarma':
        return (
          <span className={`inline-flex items-center gap-1 font-semibold bg-slate-100 text-slate-600 rounded-full border border-slate-200 ${pad}`}>
            <XCircle size={compact ? 10 : 13} />
            Falsa
          </span>
        );
      default:
        return null;
    }
  };

  const filterTabs = [
    { id: 'todos', label: 'Todas', count: counts.total, Icon: null, activeCls: 'bg-white text-slate-900 shadow-xs border-b-2 border-slate-700' },
    { id: 'panico', label: 'Pánico', count: counts.panico, Icon: ShieldAlert, activeCls: 'bg-red-600 text-white shadow-xs' },
    { id: 'sabotaje', label: 'Sabotaje', count: counts.sabotaje, Icon: Unplug, activeCls: 'bg-orange-500 text-white shadow-xs' },
    { id: 'velocidad', label: 'Velocidad', count: counts.velocidad, Icon: Gauge, activeCls: 'bg-yellow-400 text-slate-950 shadow-xs' },
  ];

  return (
    <div className="p-3 md:p-6 max-w-7xl mx-auto space-y-3 md:space-y-5 select-none">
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

      {/* Encabezado y Filtros Compactos tipo App Nativa */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 md:gap-4">
        <div className="hidden md:block">
          <h1 className="text-xl md:text-2xl font-bold text-slate-800 flex items-center gap-2">
            <AlertTriangle size={22} className="text-red-600 flex-shrink-0" />
            <span>Historial de Alertas de Seguridad y Flota</span>
          </h1>
          <p className="text-slate-500 text-xs md:text-sm mt-0.5">
            Registro, auditoría y despacho de eventos de pánico, sabotaje de batería y excesos de velocidad.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full md:w-auto">
          {/* Segmento Principal de Categorías */}
          <div className="grid grid-cols-4 md:flex bg-slate-200/80 p-1 rounded-xl gap-1 w-full md:w-auto">
            {filterTabs.map((tab) => {
              const isActive = filterTipo === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTipo(tab.id)}
                  className={`flex items-center justify-center gap-1 px-1.5 md:px-3 py-1.5 rounded-lg text-[11px] md:text-xs font-bold transition-all active:scale-[0.97] cursor-pointer ${
                    isActive
                      ? tab.activeCls
                      : 'text-slate-600 hover:text-slate-900'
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

          {/* Filtro rápido Pendientes vs Historial */}
          <button
            type="button"
            onClick={() => setSoloPendientes((prev) => !prev)}
            className={`flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] md:text-xs font-bold border transition-all active:scale-[0.98] cursor-pointer flex-shrink-0 ${
              soloPendientes
                ? 'bg-red-600 text-white border-red-600 shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${soloPendientes ? 'bg-white' : counts.pendientes > 0 ? 'bg-red-500 animate-pulse' : 'bg-slate-300'}`} />
            <span>Pendientes</span>
            <span className={`tabular-nums px-1.5 py-0.2 rounded-full text-[10px] ${soloPendientes ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'}`}>
              {counts.pendientes}
            </span>
          </button>
        </div>
      </div>

      {/* Skeleton de Carga Nativa */}
      {loading ? (
        <div className="space-y-2">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="bg-white rounded-xl border border-slate-200 p-3 flex items-center gap-3 animate-pulse">
              <div className="w-9 h-9 rounded-full bg-slate-200 flex-shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 bg-slate-200 rounded w-1/2" />
                <div className="h-2.5 bg-slate-100 rounded w-2/3" />
              </div>
              <div className="w-16 h-7 rounded-lg bg-slate-200 flex-shrink-0" />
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
        <>
          {/* Vista Compacta Tipo App Nativa para Celular (md:hidden) — 5 a 6 alertas por pantalla */}
          <div className="md:hidden bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden divide-y divide-slate-100">
            {filteredAlertas.map((a) => {
              const meta = getTipoMeta(a);
              const isExpanded = expandedId === a.id;
              const isPending = a.estado === 'pendiente';

              return (
                <div
                  key={a.id}
                  onClick={() => setExpandedId(isExpanded ? null : a.id)}
                  className={`border-l-[5px] ${meta.borderAccent} ${meta.rowTint} transition-colors cursor-pointer`}
                >
                  {/* Fila Principal Compacta con subrayado cromático y tipografía clara */}
                  <div className="px-3 py-2.5 flex items-center gap-2.5">
                    <div className={`w-9 h-9 rounded-xl ${meta.iconBg} flex items-center justify-center flex-shrink-0`}>
                      <meta.Icon size={18} />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono font-black text-slate-900 text-sm tracking-tight flex-shrink-0">
                          {a.placa || 'SIN PLACA'}
                        </span>
                        <span className={`px-2 py-0.5 rounded-md text-xs font-extrabold leading-tight truncate ${meta.highlightChip}`}>
                          {meta.shortLabel}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 mt-1 text-xs text-slate-600">
                        <span className="tabular-nums font-semibold flex-shrink-0">{formatPeruDateTime(a.fecha_hora, true)}</span>
                        <span className="text-slate-300">·</span>
                        <span className="truncate font-medium">
                          {alertAddresses[a.id] || a.conductor_nombre || 'Titular / Unidad'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {isPending ? (
                        <button
                          type="button"
                          onClick={(e) => handleAtenderClick(a, e)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-extrabold shadow-xs active:scale-95 transition-all cursor-pointer ${meta.btnCls}`}
                        >
                          Atender
                        </button>
                      ) : (
                        getStatusBadge(a.estado, true)
                      )}
                      <span className="text-slate-400">
                        {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      </span>
                    </div>
                  </div>

                  {/* Detalle Desplegable al Tocar la Fila */}
                  {isExpanded && (
                    <div className="px-3 pb-3 pt-1.5 ml-11 space-y-2 text-[11px] text-slate-600 border-t border-slate-100/80">
                      {hasValidAlertCoords(a) ? (
                        <div className="space-y-1">
                          <div className="flex items-start gap-1.5 text-slate-800 font-semibold">
                            <MapPin size={12} className="text-indigo-600 mt-0.5 flex-shrink-0" />
                            <span className="leading-snug">
                              {alertAddresses[a.id] || 'Obteniendo calle de referencia...'}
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
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    navigate(`/monitoreo?vehiculo=${a.vehiculo_id}`);
                                  }}
                                  className="px-2 py-0.5 rounded-md bg-slate-800 text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <MapIcon size={10} />
                                  <span>Ver Mapa</span>
                                </button>
                              )}
                              <a
                                href={`https://www.google.com/maps?q=${a.latitud},${a.longitud}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold inline-flex items-center gap-1"
                              >
                                <span>Maps</span>
                                <ExternalLink size={10} />
                              </a>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                          <MapPin size={12} className="flex-shrink-0" />
                          <span>Sin señal satelital registrada en el momento del evento</span>
                        </div>
                      )}

                      {!isPending && (
                        <>
                          <div className="flex items-center gap-1.5">
                            <User size={12} className="text-indigo-500 flex-shrink-0" />
                            <span>
                              Atendido por: <strong className="font-semibold text-slate-800">{a.usuario_atendio_nombre || 'Sistema'}</strong>
                            </span>
                          </div>
                          {a.observaciones_atencion && (
                            <div className="flex items-start gap-1.5 bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-100">
                              <FileText size={12} className="text-indigo-500 mt-0.5 flex-shrink-0" />
                              <span className="italic text-slate-600 select-text">"{a.observaciones_atencion}"</span>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Vista de Tabla para Escritorio (hidden md:block) */}
          <div className="hidden md:block bg-white rounded-xl shadow-xs border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                    <th className="text-left px-5 py-3.5 font-semibold">Fecha y Hora</th>
                    <th className="text-left px-5 py-3.5 font-semibold">Tipo de Evento</th>
                    <th className="text-left px-5 py-3.5 font-semibold">Vehículo</th>
                    <th className="text-left px-5 py-3.5 font-semibold">Estado</th>
                    <th className="text-left px-5 py-3.5 font-semibold">Detalles de Atención</th>
                    <th className="text-right px-5 py-3.5 font-semibold">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAlertas.map((a) => {
                    const meta = getTipoMeta(a);
                    return (
                      <tr
                        key={a.id}
                        className={`border-l-4 ${meta.borderAccent} ${meta.rowTint} transition-colors`}
                      >
                        <td className="px-5 py-3.5 text-slate-700 whitespace-nowrap align-top">
                          <div className="flex items-center gap-2 font-semibold tabular-nums text-xs">
                            <Clock size={14} className="text-slate-400" />
                            {formatPeruDateTime(a.fecha_hora, true)}
                          </div>
                        </td>
                        <td className="px-5 py-3.5 align-top">
                          <span className={`inline-flex items-center gap-1.5 text-xs font-extrabold px-2.5 py-1 rounded-lg ${meta.highlightChip}`}>
                            <meta.Icon size={14} />
                            <span>{meta.fullLabel}</span>
                          </span>
                        </td>
                        <td className="px-5 py-3.5 align-top">
                          <div className="font-mono font-black text-slate-900 text-sm">{a.placa || 'Desconocido'}</div>
                          <div className="text-slate-500 text-xs mt-0.5">{a.conductor_nombre || 'Sin conductor'}</div>
                          {hasValidAlertCoords(a) && (
                            <div className="mt-1 space-y-0.5">
                              {alertAddresses[a.id] && (
                                <div className="flex items-start gap-1 text-[11px] font-semibold text-indigo-700 max-w-[230px]">
                                  <MapPin size={11} className="mt-0.5 flex-shrink-0" />
                                  <span className="line-clamp-2">{alertAddresses[a.id]}</span>
                                </div>
                              )}
                              <div className="flex items-center gap-2 font-mono text-[10px] text-slate-400 tabular-nums">
                                <span>{Number(a.latitud).toFixed(5)}, {Number(a.longitud).toFixed(5)}</span>
                                <a
                                  href={`https://www.google.com/maps?q=${a.latitud},${a.longitud}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-indigo-600 hover:underline font-sans font-semibold inline-flex items-center gap-0.5"
                                >
                                  <span>Maps</span>
                                  <ExternalLink size={9} />
                                </a>
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="px-5 py-3.5 align-top">
                          {getStatusBadge(a.estado)}
                        </td>
                        <td className="px-5 py-3.5 align-top max-w-xs">
                          {a.estado !== 'pendiente' ? (
                            <div className="text-xs space-y-1.5">
                              <div className="flex items-start gap-1.5">
                                <User size={13} className="text-indigo-500 mt-0.5 flex-shrink-0" />
                                <span className="text-slate-700">
                                  Por: <span className="font-semibold">{a.usuario_atendio_nombre || 'Desconocido'}</span>
                                </span>
                              </div>
                              {a.fecha_atencion && (
                                <div className="flex items-start gap-1.5 text-slate-500 tabular-nums">
                                  <Clock size={13} className="text-indigo-400 mt-0.5 flex-shrink-0" />
                                  <span>{formatPeruDateTime(a.fecha_atencion, false)}</span>
                                </div>
                              )}
                              {a.observaciones_atencion && (
                                <div className="flex items-start gap-1.5 bg-slate-50 p-2 rounded-lg border border-slate-100">
                                  <FileText size={13} className="text-indigo-500 mt-0.5 flex-shrink-0" />
                                  <span className="text-slate-600 italic line-clamp-2 select-text" title={a.observaciones_atencion}>
                                    "{a.observaciones_atencion}"
                                  </span>
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400 italic">Esperando atención...</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-right align-top">
                          {a.estado === 'pendiente' && (
                            <button
                              type="button"
                              onClick={() => handleAtenderClick(a)}
                              className={`text-xs ${meta.btnCls} font-extrabold px-3.5 py-2 rounded-lg shadow-xs transition-all active:scale-95 cursor-pointer`}
                            >
                              Atender Ahora
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
