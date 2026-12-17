import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import {
  Radio, Truck, Users, AlertTriangle, Link2, ShieldCheck, Building2,
  Map, Route, Car, Power, PowerOff, Gauge, Battery, Clock, UserCheck,
  Calendar, Zap, MessageCircle, ChevronRight, Lock, Unlock
} from 'lucide-react';
import { API_BASE_URL as API } from '../config';
import { parseServerUTC, formatPeruDate, formatPeruTime } from '../utils/peruTime';
import { useLiveSync } from '../utils/liveSync';
import {
  SuscripcionModal,
  formatearFechaLatam,
  obtenerEtiquetaPlan
} from './SuscripcionControl';
import ResguardoButton from './ResguardoButton';
import MotorControlModal from './MotorControlModal';

export default function DashboardHome() {
  const navigate = useNavigate();
  const token = localStorage.getItem('token');
  const usuario = JSON.parse(localStorage.getItem('usuario') || '{}') || {};
  const isSuperAdmin = usuario?.rol === 'superadmin';
  const isDistribuidor = usuario?.rol === 'distribuidor';
  const isMultiClientOwner = isSuperAdmin || isDistribuidor;
  const isOperador = usuario?.rol === 'operador';
  const isPropietario = usuario?.rol === 'propietario';
  const rawEmpresa = localStorage.getItem('empresa');
  const empresa = (rawEmpresa && rawEmpresa !== 'null' && rawEmpresa !== 'undefined')
    ? (JSON.parse(rawEmpresa) || {})
    : {};
  const isParticular = empresa?.tipo === 'particular' || isPropietario;
  const primaryColor = empresa?.color_primario || '#4F46E5';

  const [stats, setStats] = useState(() => {
    try {
      const cached = localStorage.getItem(`copai_dash_stats_${empresa?.id || 0}`);
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });
  const [empresas, setEmpresas] = useState([]);
  const [particulares, setParticulares] = useState([]);
  const [dispositivosSim, setDispositivosSim] = useState([]);
  const [misVehiculos, setMisVehiculos] = useState(() => {
    try {
      const dashCache = localStorage.getItem(`copai_dash_veh_${usuario?.id || 'anon'}_${empresa?.id || 0}`);
      if (dashCache) {
        const parsed = JSON.parse(dashCache);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });
  const [selectedEmpresa, setSelectedEmpresa] = useState('');
  const [loading, setLoading] = useState(() => !isParticular);
  const [suscripcionModalItem, setSuscripcionModalItem] = useState(null);
  const [motorControlVehicle, setMotorControlVehicle] = useState(null);

  const fetchEmpresasList = React.useCallback(() => {
    const activeTok = localStorage.getItem('token') || token;
    if (isMultiClientOwner && activeTok) {
      const headers = { Authorization: `Bearer ${activeTok}` };
      axios.get(`${API}/api/empresas/`, { headers, timeout: 8000 }).then(res => setEmpresas(res.data)).catch(console.error);
      axios.get(`${API}/api/particulares/`, { headers, timeout: 8000 }).then(res => setParticulares(res.data)).catch(console.error);
      if (isSuperAdmin) {
        axios.get(`${API}/api/dispositivos/`, { headers, timeout: 8000 }).then(res => setDispositivosSim(res.data || [])).catch(console.error);
      }
    }
  }, [isMultiClientOwner, isSuperAdmin, token]);

  const fetchStats = React.useCallback(async (silent = false) => {
    const activeTok = localStorage.getItem('token') || token;
    if (!activeTok) {
      setLoading(false);
      return;
    }
    try {
      if (!silent && !isParticular) setLoading(true);
      const params = {};
      if (isMultiClientOwner && selectedEmpresa) {
        params.empresa_id = selectedEmpresa;
      }
      const headers = { Authorization: `Bearer ${activeTok}` };

      if (isParticular || isOperador) {
        axios
          .get(`${API}/api/vehiculos/`, { headers, timeout: 8000 })
          .then((vehRes) => {
            if (Array.isArray(vehRes?.data)) {
              setMisVehiculos(vehRes.data);
              try {
                localStorage.setItem(`copai_dash_veh_${usuario?.id || 'anon'}_${empresa?.id || 0}`, JSON.stringify(vehRes.data));
              } catch {}
            }
          })
          .catch(() => {});
      }

      const statsRes = await axios.get(`${API}/api/dashboard/stats`, {
        headers,
        params,
        timeout: 8000
      });
      if (statsRes?.data) {
        setStats(statsRes.data);
        try {
          localStorage.setItem(`copai_dash_stats_${empresa?.id || 0}`, JSON.stringify(statsRes.data));
        } catch {}
      }
    } catch (err) {
      console.error('Error fetching stats:', err);
    } finally {
      setLoading(false);
    }
  }, [token, selectedEmpresa, isSuperAdmin, isParticular, isOperador, empresa?.id]);

  useEffect(() => {
    fetchEmpresasList();
  }, [fetchEmpresasList]);

  useEffect(() => {
    fetchStats(false);
  }, [fetchStats]);

  useLiveSync(['vehiculos', 'conductores', 'dispositivos', 'alertas', 'empresas', 'particulares'], (detail) => {
    if (detail?.type === 'motor_control_updated' && detail.vehiculo_id) {
      const targetId = Number(detail.vehiculo_id);
      const isCut = Boolean(detail.motor_cortado);
      setMisVehiculos((prev) =>
        prev.map((item) =>
          Number(item.id) === targetId
            ? {
                ...item,
                motor_cortado: isCut,
                motor_cortado_por: isCut ? (detail.motor_cortado_por ?? item.motor_cortado_por ?? null) : null,
                motor_cortado_at: isCut ? (detail.motor_cortado_at ?? item.motor_cortado_at ?? null) : null,
              }
            : item
        )
      );
    }
    fetchStats(true);
    fetchEmpresasList();
  });

  if (loading) {
    return (
      <div className="p-3.5 md:p-6 w-full space-y-4 animate-pulse">
        <div className="h-24 rounded-2xl bg-slate-200/80" />
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-20 rounded-xl bg-white border border-slate-200 p-3.5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-slate-200" />
              <div className="flex-1 space-y-2">
                <div className="h-4 bg-slate-200 rounded w-12" />
                <div className="h-2.5 bg-slate-100 rounded w-20" />
              </div>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-20 rounded-xl bg-white border border-slate-200" />
          ))}
        </div>
      </div>
    );
  }

  // ============================================================================
  // VISTA EXCLUSIVA: CLIENTE PARTICULAR (SOPORTA 1, 2, 3, 5 O MÁS VEHÍCULOS)
  // ============================================================================
  if (isParticular) {
    const firstName = String(usuario?.nombre || empresa?.nombre || 'Cliente').trim().split(/\s+/)[0];
    return (
      <div className="p-3.5 sm:p-6 max-w-4xl mx-auto space-y-3.5 select-none">
        {/* Cabecera Compacta Estilo App Automotriz */}
        <div
          className="rounded-2xl px-4 py-3.5 text-white shadow-lg relative overflow-hidden"
          style={{
            background: `linear-gradient(135deg, #0f172a 0%, ${primaryColor} 165%)`
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span>Protección Activa · {misVehiculos.length} {misVehiculos.length === 1 ? 'unidad' : 'unidades'}</span>
              </div>
              <h1 className="text-lg sm:text-2xl font-black tracking-tight truncate mt-0.5">
                Hola, {firstName}
              </h1>
            </div>
            <button
              type="button"
              onClick={() => navigate('/vehiculos')}
              className="px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-xs font-bold text-white flex items-center gap-1.5 flex-shrink-0 active:scale-95 transition-all cursor-pointer"
            >
              <Car size={15} />
              <span>Mi Flota</span>
            </button>
          </div>
        </div>

        {/* Estado en Tiempo Real de todos los Vehículos del Cliente Particular */}
        {misVehiculos.length > 0 ? (
          <div className={`grid grid-cols-1 ${misVehiculos.length > 1 ? 'md:grid-cols-2' : ''} gap-3.5`}>
            {misVehiculos.map((vItem) => {
              const u = vItem?.ultima_lectura || null;
              const readingDate = parseServerUTC(u?.timestamp);
              const diffMinutes = readingDate ? Math.abs(Date.now() - readingDate.getTime()) / (60 * 1000) : 9999;
              const isOnline = Boolean(u && u.online === true && diffMinutes < 15);
              const isIgnitionOn = Boolean(isOnline && u?.ignicion);
              const liveSpeed = isOnline && u ? (u.velocidad || 0) : 0;
              const isMoving = Boolean(isOnline && liveSpeed > 0);
              const rawVolt = u?.bateria_ext !== undefined && u?.bateria_ext !== null ? Number(u.bateria_ext) : null;
              const voltColorClass =
                rawVolt === null
                  ? 'text-slate-800'
                  : rawVolt < 11.5
                  ? 'text-rose-600'
                  : rawVolt < 12.2
                  ? 'text-amber-600'
                  : 'text-emerald-700';

              return (
                <div key={vItem.id} className="bg-white rounded-2xl shadow-xs border border-slate-200 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full flex-shrink-0 ${isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'}`} />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          {isOnline ? 'Señal GPS en línea' : 'Último estado'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                        <h2 className="text-xl font-black text-slate-900 font-mono tracking-tight">{vItem.placa}</h2>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            vItem.motor_cortado
                              ? 'bg-rose-100 text-rose-800 border border-rose-200'
                              : isMoving
                              ? 'bg-emerald-100 text-emerald-800'
                              : isIgnitionOn
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {vItem.motor_cortado
                            ? '🔒 Motor Bloqueado'
                            : isMoving
                            ? 'En Movimiento'
                            : isIgnitionOn
                            ? 'Motor Encendido'
                            : 'Estacionado'}
                        </span>
                      </div>
                      {vItem.motor_cortado ? (
                        <p className="text-[11px] font-semibold text-rose-700 truncate mt-0.5">
                          {vItem.motor_cortado_por ? `Apagado por ${vItem.motor_cortado_por} · ` : 'Apagado remotamente · '}
                          Esperando desbloqueo{isIgnitionOn ? ' (Llave ON)' : ''}
                        </p>
                      ) : (
                        <p className="text-xs text-slate-500 truncate mt-0.5">
                          {[vItem.marca, vItem.modelo, vItem.color].filter(Boolean).join(' • ') || 'Unidad con GPS Teltonika Activo'}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate(`/monitoreo?vehiculo=${vItem.id}`)}
                      className="px-3.5 py-2.5 rounded-xl text-white text-xs font-extrabold shadow-sm active:scale-95 transition-all cursor-pointer flex items-center gap-1.5 flex-shrink-0"
                      style={{ backgroundColor: primaryColor }}
                    >
                      <Map size={15} />
                      <span>Ver Mapa</span>
                    </button>
                  </div>

                  {/* Controles de Seguridad Táctiles (Escudo + Apagar/Habilitar Motor) */}
                  <div className={`grid ${vItem.dispositivo?.tiene_corte_motor ? 'grid-cols-2' : 'grid-cols-1'} gap-2.5`}>
                    <ResguardoButton
                      vehiculo={vItem}
                      variant="pill"
                      onToggled={(patch) => {
                        setMisVehiculos((prev) =>
                          prev.map((item) => (item.id === vItem.id ? { ...item, ...patch } : item))
                        );
                      }}
                    />
                    {vItem.dispositivo?.tiene_corte_motor && (
                      <button
                        type="button"
                        onClick={() => setMotorControlVehicle(vItem)}
                        className={`h-12 px-3 rounded-2xl flex items-center justify-center gap-2 text-xs sm:text-sm font-black active:scale-95 transition-all cursor-pointer ${
                          vItem.motor_cortado
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm shadow-emerald-600/25'
                            : isIgnitionOn
                            ? 'bg-red-600 hover:bg-red-700 text-white shadow-sm shadow-red-600/25'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-200'
                        }`}
                        title={
                          vItem.motor_cortado
                            ? 'Desbloquear Motor para encender con llave'
                            : isIgnitionOn
                            ? 'Apagar Motor Remotamente'
                            : 'Bloquear Arranque (motor apagado)'
                        }
                      >
                        {vItem.motor_cortado ? (
                          <Unlock size={18} strokeWidth={2.4} />
                        ) : isIgnitionOn ? (
                          <PowerOff size={18} strokeWidth={2.4} />
                        ) : (
                          <Lock size={17} strokeWidth={2.1} />
                        )}
                        <span>
                          {vItem.motor_cortado
                            ? 'Desbloquear'
                            : isIgnitionOn
                            ? 'Apagar Motor'
                            : 'Bloquear Motor'}
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Telemetría Rápida */}
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                      <Gauge size={15} className="mx-auto text-indigo-600 mb-1" />
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Velocidad</p>
                      <p className="text-sm sm:text-base font-black text-slate-800 mt-0.5 tabular-nums">{liveSpeed} km/h</p>
                    </div>
                    <div className={`rounded-xl p-2.5 border ${vItem.motor_cortado ? 'bg-rose-50/80 border-rose-200' : 'bg-slate-50 border-slate-100'}`}>
                      {vItem.motor_cortado ? (
                        <Lock size={15} className="mx-auto text-rose-600 mb-1" />
                      ) : isIgnitionOn ? (
                        <Power size={15} className="mx-auto text-emerald-600 mb-1" />
                      ) : (
                        <PowerOff size={15} className="mx-auto text-slate-400 mb-1" />
                      )}
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Motor</p>
                      <p className={`text-xs sm:text-sm font-black mt-1 ${
                        vItem.motor_cortado ? 'text-rose-700' : isIgnitionOn ? 'text-emerald-700' : 'text-slate-600'
                      }`}>
                        {vItem.motor_cortado ? 'BLOQUEADO' : isIgnitionOn ? 'ENCENDIDO' : 'APAGADO'}
                      </p>
                    </div>
                    <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                      <Battery size={15} className={`mx-auto mb-1 ${rawVolt !== null && rawVolt < 11.5 ? 'text-rose-500' : 'text-sky-600'}`} />
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Batería</p>
                      <p className={`text-sm sm:text-base font-black mt-0.5 tabular-nums ${voltColorClass}`}>
                        {rawVolt !== null ? `${rawVolt} V` : '12.6 V'}
                      </p>
                    </div>
                  </div>

                  {readingDate && (
                    <div className="flex items-center justify-between text-[11px] text-slate-500 bg-slate-50 px-3 py-1.5 rounded-xl">
                      <span className="flex items-center gap-1.5">
                        <Clock size={12} className="text-slate-400" />
                        <span>Último reporte</span>
                      </span>
                      <span className="font-bold text-slate-700 tabular-nums">
                        {formatPeruDate(readingDate)} • {formatPeruTime(readingDate, true)}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center space-y-2">
            <Car size={32} className="mx-auto text-slate-400" />
            <h3 className="text-sm font-bold text-slate-800">Tus vehículos están en proceso de activación</h3>
            <p className="text-xs text-slate-500">
              En cuanto el equipo GPS reporte señal, verás aquí su ubicación y batería en vivo.
            </p>
          </div>
        )}

        {/* Acciones Directas en 1 sola fila compacta (cabe en 1 pantalla sin scroll) */}
        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => navigate('/monitoreo')}
            className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row items-center sm:items-center gap-2 sm:gap-3 text-center sm:text-left active:scale-[0.97] transition-all cursor-pointer"
          >
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center flex-shrink-0">
              <Map size={19} />
            </div>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-slate-800 leading-tight">Mapa Vivo</p>
              <p className="hidden sm:block text-xs text-slate-400">Seguir mi vehículo</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/historial-rutas')}
            className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row items-center gap-2 sm:gap-3 text-center sm:text-left active:scale-[0.97] transition-all cursor-pointer"
          >
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center flex-shrink-0">
              <Route size={19} />
            </div>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-slate-800 leading-tight">Recorridos</p>
              <p className="hidden sm:block text-xs text-slate-400">Viajes y paradas</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate('/alertas')}
            className="relative bg-white p-3 sm:p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row items-center gap-2 sm:gap-3 text-center sm:text-left active:scale-[0.97] transition-all cursor-pointer"
          >
            <div className="relative w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center flex-shrink-0">
              <AlertTriangle size={19} />
              {stats?.alertas_pendientes > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-black flex items-center justify-center tabular-nums">
                  {stats.alertas_pendientes}
                </span>
              )}
            </div>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-slate-800 leading-tight">Alertas</p>
              <p className="hidden sm:block text-xs text-slate-400">
                {stats?.alertas_pendientes > 0 ? `${stats.alertas_pendientes} activa(s)` : 'Sin pendientes'}
              </p>
            </div>
          </button>
        </div>

        {motorControlVehicle && (
          <MotorControlModal
            vehiculo={motorControlVehicle}
            onClose={() => setMotorControlVehicle(null)}
            onUpdated={(patch) => {
              setMotorControlVehicle((prev) => (prev ? { ...prev, ...patch } : prev));
              setMisVehiculos((prev) =>
                prev.map((item) => (item.id === motorControlVehicle.id ? { ...item, ...patch } : item))
              );
              fetchStats(true);
            }}
          />
        )}
      </div>
    );
  }

  // ============================================================================
  // VISTA GENERAL: SUPERADMIN, GERENTE DE FLOTA Y OPERADOR DE DESPACHO
  // ============================================================================
  const cards = [
    ...(isSuperAdmin && !selectedEmpresa ? [{
      title: 'Empresas',
      value: empresas.length,
      icon: Building2,
      color: '#4F46E5',
      bg: 'bg-indigo-50',
      sub: `${empresas.filter(e => e.activo !== false).length} activas · ${particulares.length} part.`,
      path: '/empresas'
    }] : []),
    ...(isDistribuidor && !selectedEmpresa ? [{
      title: 'Mis Clientes',
      value: particulares.length,
      icon: Car,
      color: '#0D9488',
      bg: 'bg-teal-50',
      sub: `${particulares.filter(p => p.activo !== false).length} activos`,
      path: '/particulares'
    }] : []),
    ...(!isOperador ? [{
      title: isDistribuidor ? 'Mi Stock GPS' : 'Equipos GPS',
      value: stats?.total_dispositivos || 0,
      icon: Radio,
      color: '#3B82F6',
      bg: 'bg-blue-50',
      sub: `${stats?.dispositivos_disponibles || 0} libres · ${stats?.dispositivos_asignados || 0} en uso`,
      path: isMultiClientOwner ? '/dispositivos' : '/vehiculos'
    }] : []),
    {
      title: 'Vehículos',
      value: stats?.total_vehiculos || 0,
      icon: Truck,
      color: '#10B981',
      bg: 'bg-emerald-50',
      sub: `${stats?.vehiculos_activos || 0} activos · ${stats?.vehiculos_sin_dispositivo || 0} sin GPS`,
      path: isDistribuidor ? '/monitoreo' : '/vehiculos'
    },
    ...(!isDistribuidor ? [{
      title: 'Conductores',
      value: stats?.total_conductores || 0,
      icon: Users,
      color: '#8B5CF6',
      bg: 'bg-violet-50',
      sub: 'Registrados',
      path: '/conductores'
    }] : []),
    {
      title: 'Alertas',
      value: stats?.alertas_pendientes || 0,
      icon: AlertTriangle,
      color: stats?.alertas_pendientes > 0 ? '#EF4444' : '#64748B',
      bg: stats?.alertas_pendientes > 0 ? 'bg-red-50' : 'bg-slate-100',
      sub: stats?.alertas_pendientes > 0 ? 'Requieren atención' : 'Sin pendientes',
      path: '/alertas',
      urgent: (stats?.alertas_pendientes || 0) > 0
    },
  ];

  const quickActions = isOperador
    ? [
        { title: 'Mapa en Vivo', desc: 'Unidades en ruta y SOS', icon: Map, color: '#10B981', path: '/monitoreo' },
        { title: 'Recorridos', desc: 'Rutas, velocidad y paradas', icon: Route, color: '#0284C7', path: '/historial-rutas' },
        { title: 'Alertas', desc: 'Pánico, sabotaje y velocidad', icon: AlertTriangle, color: '#EF4444', path: '/alertas' },
        { title: 'Mi Flota', desc: 'Placas y conductores', icon: Truck, color: '#4F46E5', path: '/vehiculos' },
      ]
    : isDistribuidor
    ? [
        { title: 'Mis Clientes', desc: 'Autos y vinculación GPS', icon: Car, color: '#0D9488', path: '/particulares' },
        { title: 'Mi Stock GPS', desc: 'Equipos asignados', icon: Radio, color: '#2563EB', path: '/dispositivos' },
        { title: 'Mapa Vivo', desc: 'Rastreo en tiempo real', icon: Map, color: primaryColor, path: '/monitoreo' },
        { title: 'Historial', desc: 'Rutas y paradas', icon: Route, color: '#0284C7', path: '/historial-rutas' },
      ]
    : [
        ...(isSuperAdmin ? [{ title: 'Distribuidores', desc: 'Socios SaaS y stock', icon: Building2, color: '#0EA5E9', path: '/distribuidores' }] : []),
        ...(isSuperAdmin ? [{ title: 'Empresas', desc: 'Branding y cuentas', icon: Building2, color: '#4F46E5', path: '/empresas' }] : []),
        ...(isSuperAdmin ? [{ title: 'Equipos GPS', desc: 'Inventario Teltonika', icon: Radio, color: '#2563EB', path: '/dispositivos' }] : []),
        { title: 'Mi Flota', desc: 'Unidades y telemetría', icon: Truck, color: '#10B981', path: '/vehiculos' },
        { title: 'Mapa Vivo', desc: 'Rastreo en tiempo real', icon: Map, color: primaryColor, path: '/monitoreo' },
        ...(!isSuperAdmin ? [
          { title: 'Recorridos', desc: 'Viajes y paradas', icon: Route, color: '#0284C7', path: '/historial-rutas' },
          { title: 'Conductores', desc: 'Choferes y operadores', icon: UserCheck, color: '#D97706', path: '/conductores' },
        ] : [])
      ];

  return (
    <div className="p-3.5 md:p-6 w-full space-y-3.5 md:space-y-5 select-none">
      {/* Cabecera Ejecutiva Compacta */}
      {!isMultiClientOwner ? (
        <div
          className="rounded-2xl px-4 py-3.5 md:px-5 md:py-4 text-white shadow-md flex items-center justify-between gap-3"
          style={{ background: `linear-gradient(135deg, #0f172a 0%, ${primaryColor} 170%)` }}
        >
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              <span>{isOperador ? 'Central de Despacho' : 'Operación en Vivo'}</span>
            </div>
            <h1 className="text-base md:text-xl font-black tracking-tight truncate mt-0.5">
              {empresa?.nombre || 'Resumen de Flota'}
            </h1>
            <p className="text-[11px] text-slate-300 mt-0.5 tabular-nums">
              {stats?.vehiculos_activos || 0} unidad(es) activa(s) · {stats?.alertas_pendientes || 0} alerta(s) pendiente(s)
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/monitoreo')}
            className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-xs font-bold text-white flex items-center gap-1.5 flex-shrink-0 active:scale-95 transition-all cursor-pointer"
          >
            <Map size={15} />
            <span>Mapa Vivo</span>
          </button>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
          <div>
            <h1 className="text-lg md:text-2xl font-bold text-slate-800">
              {isDistribuidor ? `Panel Distribuidor · ${empresa?.nombre || 'Mi Cuenta'}` : 'Centro de Control COPAI'}
            </h1>
            <p className="text-xs md:text-sm text-slate-500">
              {selectedEmpresa
                ? 'Vista filtrada por empresa'
                : isDistribuidor
                ? 'Gestión independiente de tu stock GPS, clientes particulares y flotas'
                : 'Gestión global de flotas y telemetría'}
            </p>
          </div>
          <div className="w-full sm:w-auto flex items-center gap-2 bg-white px-3 py-2 rounded-xl border border-slate-200 shadow-xs">
            <Building2 size={16} className="text-indigo-600 flex-shrink-0" />
            <span className="text-xs font-semibold text-slate-500 flex-shrink-0">Cliente:</span>
            <select
              value={selectedEmpresa}
              onChange={(e) => setSelectedEmpresa(e.target.value)}
              className="w-full sm:w-auto bg-transparent text-xs md:text-sm font-semibold text-slate-800 focus:outline-none cursor-pointer"
            >
              <option value="">{isDistribuidor ? 'Todos mis Clientes' : 'Todas las Empresas (Global)'}</option>
              {(isDistribuidor ? particulares : empresas).map(emp => (
                <option key={emp.id} value={emp.id}>{emp.nombre}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* KPIs Compactos Horizontales y Clicables (2x2 en móvil, 4/5 en escritorio) */}
      <div className={`grid grid-cols-2 ${isSuperAdmin && !selectedEmpresa ? 'xl:grid-cols-5' : 'xl:grid-cols-4'} gap-2.5 md:gap-3.5`}>
        {cards.map((card, i) => (
          <button
            key={i}
            type="button"
            onClick={() => card.path && navigate(card.path)}
            className={`bg-white rounded-2xl shadow-xs border p-3 md:p-4 text-left flex items-center gap-2.5 md:gap-3.5 hover:shadow-sm active:scale-[0.98] transition-all cursor-pointer ${
              card.urgent ? 'border-red-300 bg-red-50/20' : 'border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className={`w-9 h-9 md:w-11 md:h-11 rounded-xl ${card.bg} flex items-center justify-center flex-shrink-0`}>
              <card.icon size={18} style={{ color: card.color }} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-1">
                <p className={`text-xl md:text-2xl font-black leading-none tabular-nums ${card.urgent ? 'text-red-600' : 'text-slate-900'}`}>
                  {card.value}
                </p>
                <ChevronRight size={13} className="text-slate-300 flex-shrink-0" />
              </div>
              <p className="text-xs font-bold text-slate-700 mt-1 truncate">{card.title}</p>
              <p className="text-[10px] md:text-[11px] text-slate-400 truncate leading-tight mt-0.5">{card.sub}</p>
            </div>
          </button>
        ))}
      </div>

      {/* Superadmin / Distribuidor: Panel de Suscripciones por Vencer / Renovaciones */}
      {isMultiClientOwner && !selectedEmpresa && (() => {
        const todasCuentas = [
          ...empresas.map(e => ({ ...e, _categoria: 'Empresa Flota' })),
          ...particulares.map(p => ({ ...p, _categoria: 'Particular' }))
        ];
        const cuentasPrioritarias = todasCuentas.sort((a, b) => {
          const peso = (item) => {
            if (item.estado_suscripcion === 'vencido' || item.estado_suscripcion === 'suspendido' || item.activo === false) return 0;
            if (item.estado_suscripcion === 'por_vencer') return 1;
            if (item.estado_suscripcion === 'al_dia') return 2;
            return 3;
          };
          return peso(a) - peso(b);
        });

        const abrirRecordatorioWhatsApp = (item) => {
          const rawPhone = String(item.telefono || '').replace(/\D/g, '');
          const phone = rawPhone.length === 9 ? `51${rawPhone}` : rawPhone;
          const fechaTxt = item.fecha_vencimiento ? formatearFechaLatam(item.fecha_vencimiento) : 'próximamente';
          const senderBrand = isDistribuidor ? (empresa?.nombre || 'tu proveedor GPS') : 'Industrias CopAI';
          const msg = `Hola ${item.nombre}, te saludamos de *${senderBrand}*. Te recordamos que la suscripción de tu servicio de rastreo satelital GPS (${obtenerEtiquetaPlan(item.plan_servicio)}) vence el *${fechaTxt}*. Quedamos atentos para ayudarte con tu renovación.`;
          const url = phone
            ? `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`
            : `https://wa.me/?text=${encodeURIComponent(msg)}`;
          window.open(url, '_blank', 'noopener,noreferrer');
        };

        return (
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 md:p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <Calendar size={20} className="text-indigo-600 flex-shrink-0" />
                <div>
                  <h2 className="text-base md:text-lg font-bold text-slate-800">
                    Control de Suscripciones y Vencimientos
                  </h2>
                  <p className="text-xs text-slate-500">
                    Seguimiento de periodos contratados (1M, 3M, 6M, 1A), recordatorio por WhatsApp y renovación en 1 clic
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 text-xs font-semibold">
                <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                  Por vencer: {todasCuentas.filter(c => c.estado_suscripcion === 'por_vencer').length}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-rose-50 text-rose-800 border border-rose-200">
                  Vencidos/Pausa: {todasCuentas.filter(c => c.estado_suscripcion === 'vencido' || c.estado_suscripcion === 'suspendido' || c.activo === false).length}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-500 text-xs">
                    <th className="text-left py-2.5 font-semibold">Cliente</th>
                    <th className="text-left py-2.5 font-semibold">Tipo</th>
                    <th className="text-left py-2.5 font-semibold">Plan</th>
                    <th className="text-left py-2.5 font-semibold">Estado / Días</th>
                    <th className="text-right py-2.5 font-semibold">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cuentasPrioritarias.map((cItem) => {
                    const est = cItem.estado_suscripcion || (cItem.activo === false ? 'suspendido' : 'ilimitado');
                    const dias = cItem.dias_restantes;
                    let pillClass = 'bg-emerald-50 text-emerald-700 border-emerald-200';
                    let pillLabel = dias != null ? `Activo (${dias} días)` : 'Activo • Ilimitado';
                    if (est === 'suspendido' || cItem.activo === false) {
                      pillClass = 'bg-rose-50 text-rose-700 border-rose-200';
                      pillLabel = 'Suspendido';
                    } else if (est === 'vencido') {
                      pillClass = 'bg-rose-50 text-rose-700 border-rose-200';
                      pillLabel = dias != null ? `Vencido hace ${Math.abs(dias)}d` : 'Vencido';
                    } else if (est === 'por_vencer') {
                      pillClass = 'bg-amber-50 text-amber-800 border-amber-300';
                      pillLabel = dias === 0 ? '¡Vence Hoy!' : `Vence en ${dias}d`;
                    }

                    return (
                      <tr key={`${cItem._categoria}-${cItem.id}`} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3 font-semibold text-slate-800 text-xs md:text-sm">
                          <div>{cItem.nombre}</div>
                          {cItem.telefono && (
                            <div className="text-[11px] text-slate-400 font-normal">Tel: {cItem.telefono}</div>
                          )}
                        </td>
                        <td className="py-3 text-xs text-slate-600">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                            {cItem._categoria}
                          </span>
                        </td>
                        <td className="py-3 text-xs text-slate-700 font-medium">
                          <div>{obtenerEtiquetaPlan(cItem.plan_servicio)}</div>
                          {cItem.fecha_vencimiento && cItem.plan_servicio !== 'ilimitado' && (
                            <div className="text-[11px] text-slate-400">
                              Vence: {formatearFechaLatam(cItem.fecha_vencimiento)}
                            </div>
                          )}
                        </td>
                        <td className="py-3">
                          <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-bold border ${pillClass}`}>
                            {pillLabel}
                          </span>
                        </td>
                        <td className="py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => abrirRecordatorioWhatsApp(cItem)}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                              title="Enviar recordatorio de renovación por WhatsApp"
                            >
                              <MessageCircle size={13} />
                              <span className="hidden sm:inline">Recordar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setSuscripcionModalItem(cItem)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-indigo-600 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                              title="Renovar o cambiar tiempo de suscripción"
                            >
                              <Zap size={12} className="text-amber-400" />
                              <span>Renovar</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* Superadmin: Control Anual de Chips SIM M2M (Teca IoT) */}
      {isSuperAdmin && !selectedEmpresa && (() => {
        const simsConFecha = (dispositivosSim || []).filter(d => d.fecha_vencimiento_sim || d.iccid_sim || d.plan_sim);
        if (simsConFecha.length === 0) return null;

        const calcDiasSim = (fIso) => {
          if (!fIso) return null;
          const target = new Date(`${String(fIso).split('T')[0]}T23:59:59`);
          if (isNaN(target.getTime())) return null;
          return Math.ceil((target.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
        };

        const simsOrdenados = [...simsConFecha].sort((a, b) => {
          const da = calcDiasSim(a.fecha_vencimiento_sim) ?? 9999;
          const db = calcDiasSim(b.fecha_vencimiento_sim) ?? 9999;
          return da - db;
        });

        const handleRenovarSimDashboard = async (dispId) => {
          try {
            await axios.post(`${API}/api/dispositivos/${dispId}/renovar-sim`, {}, {
              headers: { Authorization: `Bearer ${token}` }
            });
            fetchEmpresasList();
          } catch (err) {
            alert(err.response?.data?.detail || 'Error al renovar chip SIM');
          }
        };

        return (
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 md:p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <Radio size={20} className="text-blue-600 flex-shrink-0" />
                <div>
                  <h2 className="text-base md:text-lg font-bold text-slate-800">
                    Control de Chips SIM M2M (Connected by AT&amp;T / M2M)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Control de vigencia mensual/anual de planes SIMCARD, ICCID, APN y costo por cada GPS
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('/dispositivos')}
                className="text-xs font-bold text-blue-600 hover:text-blue-800 cursor-pointer self-start sm:self-auto"
              >
                Gestionar SIMs →
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-500 text-xs">
                    <th className="text-left py-2.5 font-semibold">Dispositivo / Vehículo</th>
                    <th className="text-left py-2.5 font-semibold">ICCID / Operador</th>
                    <th className="text-left py-2.5 font-semibold">Plan Contratado</th>
                    <th className="text-left py-2.5 font-semibold">Costo</th>
                    <th className="text-left py-2.5 font-semibold">Vigencia / Días</th>
                    <th className="text-right py-2.5 font-semibold">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {simsOrdenados.map((d) => {
                    const dias = calcDiasSim(d.fecha_vencimiento_sim);
                    let badgeCls = 'bg-emerald-50 text-emerald-700 border-emerald-200';
                    let badgeTxt = dias != null ? `Activo (${dias} días)` : 'Sin fecha';
                    if (dias != null && dias < 0) {
                      badgeCls = 'bg-rose-50 text-rose-700 border-rose-200';
                      badgeTxt = `Vencido hace ${Math.abs(dias)}d`;
                    } else if (dias != null && dias <= 30) {
                      badgeCls = 'bg-amber-50 text-amber-800 border-amber-300';
                      badgeTxt = `Renovar en ${dias}d`;
                    }

                    return (
                      <tr key={d.id} className="hover:bg-slate-50 transition-colors">
                        <td className="py-2.5 text-xs">
                          <div className="font-bold text-slate-800">{d.vehiculo_placa || 'En Stock'} ({d.modelo})</div>
                          <div className="font-mono text-[11px] text-slate-400">IMEI: {d.imei}</div>
                        </td>
                        <td className="py-2.5 text-xs">
                          <div className="font-semibold text-slate-700">{d.operador_sim || 'Connected by AT&T'}</div>
                          {d.iccid_sim && <div className="font-mono text-[11px] text-slate-500">ICC: {d.iccid_sim}</div>}
                        </td>
                        <td className="py-2.5 text-xs text-slate-700 max-w-[240px] truncate" title={d.plan_sim || ''}>
                          {d.plan_sim || 'Plan M2M Estándar'}
                        </td>
                        <td className="py-2.5 text-xs">
                          {d.costo_sim != null ? (
                            <span className="font-extrabold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded">
                              S/ {Number(d.costo_sim).toFixed(2)}/{/mensual/i.test(String(d.plan_sim || '')) ? 'mes' : 'año'}
                            </span>
                          ) : '—'}
                        </td>
                        <td className="py-2.5 text-xs">
                          <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-bold border ${badgeCls}`}>
                            {badgeTxt}
                          </span>
                          {d.fecha_vencimiento_sim && (
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              Vence: {formatearFechaLatam(d.fecha_vencimiento_sim)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleRenovarSimDashboard(d.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-blue-600 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                            title="Extender vigencia del chip SIM por +1 Año"
                          >
                            <Zap size={12} className="text-amber-400" />
                            <span>+1 Año</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* Superadmin Directory of Companies */}
      {isSuperAdmin && !selectedEmpresa && (
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 md:p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Building2 size={20} className="text-indigo-600 flex-shrink-0" />
              <h2 className="text-base md:text-lg font-bold text-slate-800">Directorio de Empresas</h2>
            </div>
            <button 
              onClick={() => navigate('/empresas')}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 transition-colors cursor-pointer"
            >
              Ver Todas →
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-slate-500 text-xs">
                  <th className="text-left py-2.5 font-semibold">Empresa</th>
                  <th className="hidden sm:table-cell text-left py-2.5 font-semibold">Identidad Visual</th>
                  <th className="text-center py-2.5 font-semibold">Vehículos</th>
                  <th className="text-center py-2.5 font-semibold">GPS</th>
                  <th className="hidden sm:table-cell text-center py-2.5 font-semibold">Usuarios</th>
                  <th className="text-right py-2.5 font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {empresas.map(emp => (
                  <tr key={emp.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3 font-semibold text-slate-800 text-xs md:text-sm">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full sm:hidden flex-shrink-0" style={{ backgroundColor: emp.color_primario || '#4F46E5' }} />
                        <span className="truncate max-w-[140px] sm:max-w-none">{emp.nombre}</span>
                      </div>
                    </td>
                    <td className="hidden sm:table-cell py-3">
                      <div className="flex items-center gap-2">
                        <span className="w-3.5 h-3.5 rounded-full border border-slate-200" style={{ backgroundColor: emp.color_primario || '#4F46E5' }}></span>
                        <span className="text-xs text-slate-500 font-mono">{emp.color_primario || '#4F46E5'}</span>
                      </div>
                    </td>
                    <td className="py-3 text-center font-medium text-slate-700 text-xs md:text-sm">{emp.total_vehiculos || 0}</td>
                    <td className="py-3 text-center font-medium text-slate-700 text-xs md:text-sm">{emp.total_dispositivos || 0}</td>
                    <td className="hidden sm:table-cell py-3 text-center font-medium text-slate-700">{emp.total_usuarios || 0}</td>
                    <td className="py-3 text-right whitespace-nowrap">
                      <button 
                        onClick={() => setSelectedEmpresa(String(emp.id))}
                        className="text-xs font-medium text-indigo-600 hover:underline mr-2.5 cursor-pointer"
                      >
                        Filtrar
                      </button>
                      <button 
                        onClick={() => navigate('/empresas')}
                        className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        Editar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Accesos Rápidos Estilo App Nativa (Cuadrícula 2x2 compacta en móvil, 4 columnas en escritorio) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-xs md:text-sm font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <ShieldCheck size={15} style={{ color: primaryColor }} />
            <span>{isSuperAdmin ? 'Accesos de Administración' : 'Accesos Rápidos'}</span>
          </h2>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 md:gap-3.5">
          {quickActions.map((s, i) => (
            <button
              key={i}
              type="button"
              onClick={() => navigate(s.path)}
              className="bg-white p-3 md:p-4 rounded-2xl border border-slate-200 shadow-xs hover:border-slate-300 hover:shadow-sm transition-all cursor-pointer group active:scale-[0.97] text-left flex items-center gap-2.5 md:gap-3"
            >
              <div
                className="w-9 h-9 md:w-10 md:h-10 rounded-xl flex items-center justify-center flex-shrink-0"
                style={{ backgroundColor: `${s.color || primaryColor}18`, color: s.color || primaryColor }}
              >
                <s.icon size={18} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-xs md:text-sm font-bold text-slate-800 truncate">{s.title}</h3>
                <p className="text-[10px] md:text-xs text-slate-400 truncate mt-0.5">{s.desc}</p>
              </div>
              <ChevronRight size={14} className="text-slate-300 group-hover:text-slate-500 flex-shrink-0 hidden sm:block" />
            </button>
          ))}
        </div>
      </div>

      {/* Modal de Renovación desde el Dashboard */}
      <SuscripcionModal
        show={Boolean(suscripcionModalItem)}
        entidad={suscripcionModalItem}
        onClose={() => setSuscripcionModalItem(null)}
        onUpdated={() => {
          fetchEmpresasList();
          fetchStats(true);
        }}
      />
    </div>
  );
}
