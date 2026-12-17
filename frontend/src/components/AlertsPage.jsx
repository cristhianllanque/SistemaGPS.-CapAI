import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import {
  CheckCircle2,
  Clock,
  FileText,
  User,
  Unplug,
  Gauge,
  ChevronRight,
  ChevronDown,
  MapPin,
  ExternalLink,
  Map as MapIcon,
  Shield,
  Radio,
  KeyRound,
  List,
  AlertOctagon
} from 'lucide-react';
import { formatPeruDateTime, formatPeruTime, getPeruDateParts, parseServerUTC } from '../utils/peruTime';
import AlertaPanicoModal from './AlertaPanicoModal';
import { API_BASE_URL as API } from '../config';
import { emitLiveSync, useLiveSync } from '../utils/liveSync';
import { getCachedAddressSync, resolveStreetAddress } from '../utils/reverseGeocode';
import { clearVehicleAlertInAllFleetCaches } from '../utils/fleet';

const MONTHS_ES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];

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

  if (key === todayKey) return { key, label: 'HOY' };
  if (key === yesterdayKey) return { key, label: 'AYER' };
  const monthIdx = Math.max(0, Math.min(11, parseInt(parts.month, 10) - 1));
  return {
    key,
    label: `${parseInt(parts.day, 10)} ${MONTHS_ES[monthIdx]} ${parts.year}`
  };
}

function formatRelativeOrTime(fechaHora) {
  const dt = parseServerUTC(fechaHora);
  if (!dt) return '—';
  const diffSec = Math.floor((Date.now() - dt.getTime()) / 1000);
  if (diffSec >= 0 && diffSec < 60) return 'Ahora';
  if (diffSec >= 60 && diffSec < 3600) return `Hace ${Math.floor(diffSec / 60)} min`;
  if (diffSec >= 3600 && diffSec < 21600) return `Hace ${Math.floor(diffSec / 3600)} h`;
  return formatPeruTime(fechaHora, false);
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
  const usuario = JSON.parse(localStorage.getItem('usuario') || '{}') || {};
  const isSuperAdmin = usuario?.rol === 'superadmin';
  const [scopeFilter, setScopeFilter] = useState('copai');

  const token = localStorage.getItem('token');
  const headers = { Authorization: `Bearer ${token}` };

  const fetchAlertas = async (activeScope = scopeFilter) => {
    try {
      const params = {};
      if (isSuperAdmin && activeScope && activeScope !== 'all') {
        params.scope = activeScope;
      }
      const res = await axios.get(`${API}/api/alertas/historial`, { headers, params });
      setAlertas(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAlertas(scopeFilter);
  }, [scopeFilter]);

  useLiveSync(['alertas'], () => {
    fetchAlertas(scopeFilter);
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
    let choque = 0;
    let pendientes = 0;
    for (const a of alertas) {
      if (a.tipo === 'panico') panico += 1;
      else if (a.tipo === 'sabotaje') sabotaje += 1;
      else if (a.tipo === 'exceso_velocidad') velocidad += 1;
      else if (a.tipo === 'choque') choque += 1;
      else if (isResguardoTipo(a.tipo)) resguardo += 1;
      if (a.estado === 'pendiente' && a.tipo !== 'exceso_velocidad') pendientes += 1;
    }
    return { total: alertas.length, panico, sabotaje, velocidad, resguardo, choque, pendientes };
  }, [alertas]);

  const filteredAlertas = useMemo(() => {
    return alertas.filter((a) => {
      if (soloPendientes && (a.estado !== 'pendiente' || a.tipo === 'exceso_velocidad')) return false;
      if (filterTipo === 'panico') return a.tipo === 'panico';
      if (filterTipo === 'sabotaje') return a.tipo === 'sabotaje';
      if (filterTipo === 'velocidad') return a.tipo === 'exceso_velocidad';
      if (filterTipo === 'resguardo') return isResguardoTipo(a.tipo);
      if (filterTipo === 'choque') return a.tipo === 'choque';
      return true;
    });
  }, [alertas, filterTipo, soloPendientes]);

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

  // Tema visual oscuro difuminado (cristal oscuro con brillo radial suave por categoría, fiel a la referencia)
  const getCardTheme = (alerta) => {
    if (alerta.tipo === 'sabotaje') {
      return {
        title: 'Sabotaje de Batería',
        subtitle: alerta.bateria_ext != null ? `Corte de energía (${alerta.bateria_ext}V)` : 'Desconexión de batería 12V',
        Icon: Unplug,
        isSos: false,
        discBg: 'bg-orange-500/20 text-orange-400 ring-1 ring-orange-400/40',
        activeBg: 'linear-gradient(125deg, rgba(234, 88, 12, 0.28) 0%, rgba(28, 22, 22, 0.94) 58%, rgba(18, 22, 32, 0.98) 100%)',
        activeBorder: 'border-orange-500/65 shadow-[0_0_24px_-6px_rgba(249,115,22,0.55)]',
        resolvedBg: 'linear-gradient(112deg, rgba(234, 88, 12, 0.14) 0%, rgba(21, 26, 37, 0.96) 46%, rgba(17, 22, 33, 0.98) 100%)',
        resolvedBorder: 'border-orange-400/20 hover:border-orange-400/40',
        activeTagCls: 'bg-orange-500/25 text-orange-300 border-orange-400/40',
        primaryBtn: 'bg-orange-500 hover:bg-orange-400 text-white shadow-lg shadow-orange-600/25',
      };
    }
    if (alerta.tipo === 'exceso_velocidad') {
      return {
        title: 'Exceso de Velocidad',
        subtitle: alerta.velocidad ? `${alerta.velocidad} km/h registrados` : 'Superó el límite configurado',
        Icon: Gauge,
        isSos: false,
        discBg: 'bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/40',
        activeBg: 'linear-gradient(125deg, rgba(234, 179, 8, 0.26) 0%, rgba(28, 26, 20, 0.94) 58%, rgba(18, 22, 32, 0.98) 100%)',
        activeBorder: 'border-amber-400/65 shadow-[0_0_24px_-6px_rgba(245,158,11,0.5)]',
        resolvedBg: 'linear-gradient(112deg, rgba(234, 179, 8, 0.13) 0%, rgba(21, 26, 37, 0.96) 46%, rgba(17, 22, 33, 0.98) 100%)',
        resolvedBorder: 'border-amber-400/20 hover:border-amber-400/40',
        activeTagCls: 'bg-amber-400/20 text-amber-200 border-amber-400/40',
        primaryBtn: 'bg-amber-400 hover:bg-amber-300 text-slate-950 shadow-lg shadow-amber-500/20',
      };
    }
    if (alerta.tipo === 'encendido_no_autorizado') {
      return {
        title: 'Encendido no autorizado',
        subtitle: 'Confirmado en Modo Resguardo',
        Icon: KeyRound,
        isSos: false,
        discBg: 'bg-rose-500/25 text-rose-400 ring-1 ring-rose-400/45',
        activeBg: 'linear-gradient(125deg, rgba(225, 29, 72, 0.32) 0%, rgba(32, 18, 26, 0.94) 58%, rgba(18, 22, 32, 0.98) 100%)',
        activeBorder: 'border-rose-500/70 shadow-[0_0_24px_-5px_rgba(244,63,94,0.55)]',
        resolvedBg: 'linear-gradient(112deg, rgba(225, 29, 72, 0.15) 0%, rgba(21, 26, 37, 0.96) 46%, rgba(17, 22, 33, 0.98) 100%)',
        resolvedBorder: 'border-rose-400/22 hover:border-rose-400/40',
        activeTagCls: 'bg-rose-500/25 text-rose-300 border-rose-400/40',
        primaryBtn: 'bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-600/30',
      };
    }
    if (alerta.tipo === 'jammer') {
      return {
        title: 'Posible Jammer / Sin señal',
        subtitle: 'Interferencia detectada en Resguardo',
        Icon: Radio,
        isSos: false,
        discBg: 'bg-violet-500/22 text-violet-300 ring-1 ring-violet-400/45',
        activeBg: 'linear-gradient(125deg, rgba(139, 92, 246, 0.30) 0%, rgba(24, 21, 38, 0.94) 58%, rgba(18, 22, 32, 0.98) 100%)',
        activeBorder: 'border-violet-500/65 shadow-[0_0_24px_-6px_rgba(139,92,246,0.55)]',
        resolvedBg: 'linear-gradient(112deg, rgba(139, 92, 246, 0.15) 0%, rgba(21, 26, 37, 0.96) 46%, rgba(17, 22, 33, 0.98) 100%)',
        resolvedBorder: 'border-violet-400/22 hover:border-violet-400/40',
        activeTagCls: 'bg-violet-500/25 text-violet-200 border-violet-400/40',
        primaryBtn: 'bg-violet-600 hover:bg-violet-500 text-white shadow-lg shadow-violet-600/30',
      };
    }
    if (alerta.tipo === 'choque') {
      return {
        title: 'Posible Choque / Caída',
        subtitle: alerta.velocidad != null ? `Impacto fuerte detectado (${alerta.velocidad} km/h)` : 'Impacto fuerte detectado por acelerómetro',
        Icon: AlertOctagon,
        isSos: false,
        discBg: 'bg-fuchsia-500/25 text-fuchsia-300 ring-1 ring-fuchsia-400/55',
        activeBg: 'linear-gradient(125deg, rgba(217, 70, 239, 0.34) 0%, rgba(40, 17, 38, 0.94) 58%, rgba(18, 22, 32, 0.98) 100%)',
        activeBorder: 'border-fuchsia-400/75 shadow-[0_0_26px_-5px_rgba(232,121,249,0.65)]',
        resolvedBg: 'linear-gradient(112deg, rgba(217, 70, 239, 0.17) 0%, rgba(21, 26, 37, 0.96) 46%, rgba(17, 22, 33, 0.98) 100%)',
        resolvedBorder: 'border-fuchsia-400/25 hover:border-fuchsia-400/45',
        activeTagCls: 'bg-fuchsia-500/25 text-fuchsia-200 border-fuchsia-400/45',
        primaryBtn: 'bg-fuchsia-600 hover:bg-fuchsia-500 text-white shadow-lg shadow-fuchsia-600/35',
      };
    }
    if (alerta.tipo === 'movimiento_resguardo') {
      return {
        title: 'Alerta de Resguardo',
        subtitle: 'Movimiento / salida de zona segura',
        Icon: Shield,
        isSos: false,
        discBg: 'bg-violet-500/22 text-violet-300 ring-1 ring-violet-400/45',
        activeBg: 'linear-gradient(125deg, rgba(124, 58, 237, 0.30) 0%, rgba(24, 21, 38, 0.94) 58%, rgba(18, 22, 32, 0.98) 100%)',
        activeBorder: 'border-violet-500/65 shadow-[0_0_24px_-6px_rgba(139,92,246,0.55)]',
        resolvedBg: 'linear-gradient(112deg, rgba(124, 58, 237, 0.15) 0%, rgba(21, 26, 37, 0.96) 46%, rgba(17, 22, 33, 0.98) 100%)',
        resolvedBorder: 'border-violet-400/22 hover:border-violet-400/40',
        activeTagCls: 'bg-violet-500/25 text-violet-200 border-violet-400/40',
        primaryBtn: 'bg-violet-600 hover:bg-violet-500 text-white shadow-lg shadow-violet-600/30',
      };
    }
    return {
      title: 'Botón de Pánico',
      subtitle: 'Emergencia SOS activada',
      Icon: Shield,
      isSos: true,
      discBg: 'bg-red-500/25 text-red-400 ring-1 ring-red-400/50',
      activeBg: 'linear-gradient(125deg, rgba(239, 68, 68, 0.32) 0%, rgba(34, 18, 22, 0.94) 58%, rgba(18, 22, 32, 0.98) 100%)',
      activeBorder: 'border-red-500/70 shadow-[0_0_26px_-5px_rgba(239,68,68,0.6)]',
      resolvedBg: 'linear-gradient(112deg, rgba(239, 68, 68, 0.15) 0%, rgba(21, 26, 37, 0.96) 46%, rgba(17, 22, 33, 0.98) 100%)',
      resolvedBorder: 'border-red-400/22 hover:border-red-400/40',
      activeTagCls: 'bg-red-500/25 text-red-300 border-red-400/45',
      primaryBtn: 'bg-red-500 hover:bg-red-400 text-white shadow-lg shadow-red-600/30',
    };
  };

  // 5 botones visuales grandes con borde luminoso, fondo difuminado y badge superior (sin textos de relleno)
  const filterTiles = [
    {
      id: 'todos',
      label: 'Todas',
      count: counts.total,
      Icon: List,
      isSos: false,
      bgActive: 'linear-gradient(155deg, rgba(56, 189, 248, 0.30) 0%, rgba(30, 41, 59, 0.92) 100%)',
      bgIdle: 'linear-gradient(155deg, rgba(56, 189, 248, 0.14) 0%, rgba(20, 27, 40, 0.92) 100%)',
      borderActive: 'border-sky-400 shadow-[0_0_18px_-3px_rgba(56,189,248,0.55)]',
      borderIdle: 'border-sky-400/35 hover:border-sky-400/60',
      iconCls: 'text-sky-300',
      badgeCls: 'bg-sky-400 text-slate-950',
    },
    {
      id: 'panico',
      label: 'Pánico',
      count: counts.panico,
      Icon: null,
      isSos: true,
      bgActive: 'linear-gradient(155deg, rgba(239, 68, 68, 0.34) 0%, rgba(69, 18, 24, 0.92) 100%)',
      bgIdle: 'linear-gradient(155deg, rgba(239, 68, 68, 0.16) 0%, rgba(36, 17, 22, 0.92) 100%)',
      borderActive: 'border-red-400 shadow-[0_0_18px_-3px_rgba(239,68,68,0.6)]',
      borderIdle: 'border-red-400/35 hover:border-red-400/60',
      iconCls: 'text-red-400',
      badgeCls: 'bg-red-500 text-white',
    },
    {
      id: 'sabotaje',
      label: 'Sabotaje',
      count: counts.sabotaje,
      Icon: Unplug,
      isSos: false,
      bgActive: 'linear-gradient(155deg, rgba(249, 115, 22, 0.34) 0%, rgba(67, 29, 14, 0.92) 100%)',
      bgIdle: 'linear-gradient(155deg, rgba(249, 115, 22, 0.16) 0%, rgba(38, 22, 16, 0.92) 100%)',
      borderActive: 'border-orange-400 shadow-[0_0_18px_-3px_rgba(249,115,22,0.6)]',
      borderIdle: 'border-orange-400/35 hover:border-orange-400/60',
      iconCls: 'text-orange-400',
      badgeCls: 'bg-orange-500 text-white',
    },
    {
      id: 'velocidad',
      label: 'Velocidad',
      count: counts.velocidad,
      Icon: Gauge,
      isSos: false,
      bgActive: 'linear-gradient(155deg, rgba(234, 179, 8, 0.34) 0%, rgba(62, 48, 12, 0.92) 100%)',
      bgIdle: 'linear-gradient(155deg, rgba(234, 179, 8, 0.15) 0%, rgba(34, 30, 16, 0.92) 100%)',
      borderActive: 'border-amber-300 shadow-[0_0_18px_-3px_rgba(250,204,21,0.55)]',
      borderIdle: 'border-amber-400/35 hover:border-amber-400/60',
      iconCls: 'text-amber-300',
      badgeCls: 'bg-amber-400 text-slate-950',
    },
    {
      id: 'resguardo',
      label: 'Resguardo',
      count: counts.resguardo,
      Icon: Shield,
      isSos: false,
      bgActive: 'linear-gradient(155deg, rgba(139, 92, 246, 0.36) 0%, rgba(44, 24, 78, 0.92) 100%)',
      bgIdle: 'linear-gradient(155deg, rgba(139, 92, 246, 0.17) 0%, rgba(27, 20, 44, 0.92) 100%)',
      borderActive: 'border-violet-400 shadow-[0_0_18px_-3px_rgba(139,92,246,0.6)]',
      borderIdle: 'border-violet-400/35 hover:border-violet-400/60',
      iconCls: 'text-violet-300',
      badgeCls: 'bg-violet-500 text-white',
    },
    {
      id: 'choque',
      label: 'Choque',
      count: counts.choque,
      Icon: AlertOctagon,
      isSos: false,
      bgActive: 'linear-gradient(155deg, rgba(232, 121, 249, 0.38) 0%, rgba(74, 18, 68, 0.92) 100%)',
      bgIdle: 'linear-gradient(155deg, rgba(217, 70, 239, 0.18) 0%, rgba(39, 16, 40, 0.92) 100%)',
      borderActive: 'border-fuchsia-400 shadow-[0_0_18px_-3px_rgba(232,121,249,0.65)]',
      borderIdle: 'border-fuchsia-400/40 hover:border-fuchsia-400/65',
      iconCls: 'text-fuchsia-300',
      badgeCls: 'bg-fuchsia-500 text-white',
    },
  ];

  return (
    <div className="min-h-full w-full bg-[#0B0F17] text-slate-100 px-3 sm:px-5 md:px-6 pt-3.5 pb-6 space-y-4 select-none">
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

      {/* Selector de ámbito solo para Superadmin: por defecto muestra SOLO alertas CopAI Central */}
      {isSuperAdmin && (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800">
            {[
              { id: 'copai', label: 'Mis Alertas CopAI' },
              { id: 'distribuidores', label: 'Socios Distribuidores' },
              { id: 'all', label: 'Todas' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setScopeFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  scopeFilter === tab.id
                    ? 'bg-sky-500 text-slate-950 shadow-xs'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {scopeFilter === 'distribuidores' && (
            <span className="text-[11px] text-slate-400">
              Modo auditoría silenciosa: los socios gestionan sus propias alertas.
            </span>
          )}
        </div>
      )}

      {/* 6 Botones Icónicos con Resplandor y Conteo Flotante (3x2 en móvil para 0 recortes, 6 en línea en PC) */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 sm:gap-3 w-full pt-1">
        {filterTiles.map((tile) => {
          const isActive = filterTipo === tile.id;
          return (
            <button
              key={tile.id}
              type="button"
              onClick={() => setFilterTipo(tile.id)}
              style={{ background: isActive ? tile.bgActive : tile.bgIdle }}
              className={`relative flex flex-col items-center justify-center gap-1.5 py-2.5 sm:py-3 px-1 rounded-2xl border transition-all duration-150 cursor-pointer active:scale-95 ${
                isActive
                  ? `${tile.borderActive} scale-[1.02]`
                  : `${tile.borderIdle} opacity-80 hover:opacity-100`
              }`}
            >
              {/* Burbuja de conteo en esquina superior derecha */}
              <span
                className={`absolute -top-1.5 -right-1 min-w-[20px] h-[20px] px-1 rounded-full text-[10px] font-black tabular-nums flex items-center justify-center shadow-md ring-2 ring-[#0B0F17] ${tile.badgeCls}`}
              >
                {tile.count}
              </span>

              {/* Ícono grande protagonista */}
              <div className={`flex items-center justify-center h-7 sm:h-8 ${tile.iconCls}`}>
                {tile.isSos ? (
                  <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-lg bg-red-500 text-white text-[11px] sm:text-xs font-black tracking-tight shadow-sm">
                    SOS
                  </span>
                ) : (
                  <tile.Icon size={23} strokeWidth={2.1} className="sm:w-6 sm:h-6" />
                )}
              </div>

              {/* Etiqueta corta y nítida debajo del ícono */}
              <span className={`text-[10px] sm:text-xs font-bold leading-none truncate max-w-full ${isActive ? 'text-white' : 'text-slate-200/90'}`}>
                {tile.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Acceso rápido discreto para ver solo Pendientes */}
      <div className="flex items-center justify-end">
        <button
          type="button"
          onClick={() => setSoloPendientes((prev) => !prev)}
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold border transition-all active:scale-95 cursor-pointer ${
            soloPendientes
              ? 'bg-red-500/20 text-red-300 border-red-400/60 shadow-[0_0_12px_-3px_rgba(239,68,68,0.55)]'
              : counts.pendientes > 0
              ? 'bg-red-500/12 text-red-300 border-red-500/35 hover:bg-red-500/20'
              : 'bg-white/[0.05] text-slate-400 border-white/10 hover:text-slate-200 hover:border-white/20'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              counts.pendientes > 0 || soloPendientes ? 'bg-red-400 animate-pulse' : 'bg-slate-500'
            }`}
          />
          <span>Pendientes</span>
          <span className="tabular-nums font-extrabold">{counts.pendientes}</span>
        </button>
      </div>

      {/* Lista de Alertas con Cristales Oscuros Difuminados */}
      {loading ? (
        <div className="flex flex-col gap-3 w-full">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="w-full h-[88px] rounded-2xl bg-white/[0.04] border border-white/[0.07] animate-pulse" />
          ))}
        </div>
      ) : groupedAlertas.length === 0 ? (
        <div className="w-full bg-white/[0.03] rounded-2xl border border-white/[0.08] p-10 text-center">
          <CheckCircle2 size={38} className="mx-auto mb-2.5 text-emerald-400/80" />
          <p className="font-bold text-slate-200 text-sm">
            {soloPendientes ? 'Sin alertas pendientes' : 'Sin alertas registradas'}
          </p>
        </div>
      ) : (
        <div className="space-y-4 w-full">
          {groupedAlertas.map((group) => (
            <section key={group.key} className="space-y-2.5">
              {/* Pill compacto de fecha (HOY / AYER / 30 NOV) */}
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-white/[0.08] border border-white/[0.08] text-[10px] font-extrabold uppercase tracking-wider text-slate-300">
                  {group.label}
                </span>
                <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                  {group.items.length}
                </span>
              </div>

              <div className="flex flex-col gap-2.5 w-full">
                {group.items.map((a) => {
                  const theme = getCardTheme(a);
                  const isSpeedInfo = a.tipo === 'exceso_velocidad';
                  const isPending = a.estado === 'pendiente' && !isSpeedInfo;
                  const isExpanded = expandedId === a.id;
                  const streetText = alertAddresses[a.id];

                  return (
                    <div
                      key={a.id}
                      onClick={() => setExpandedId(isExpanded ? null : a.id)}
                      style={{ background: isPending ? theme.activeBg : theme.resolvedBg }}
                      className={`w-full rounded-2xl border backdrop-blur-md overflow-hidden transition-all duration-150 cursor-pointer ${
                        isPending ? theme.activeBorder : theme.resolvedBorder
                      }`}
                    >
                      <div className="px-3.5 sm:px-4 py-3.5">
                        <div className="flex items-start gap-3">
                          {/* Disco Circular Luminoso */}
                          <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ${theme.discBg}`}>
                            {theme.isSos ? (
                              <span className="text-[10px] font-black tracking-tight bg-red-500 text-white px-1.5 py-0.5 rounded-full">
                                SOS
                              </span>
                            ) : (
                              <theme.Icon size={19} strokeWidth={2.2} />
                            )}
                          </div>

                          {/* Bloque Central Limpio */}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                <span className="text-[14px] sm:text-[15px] font-extrabold text-white leading-tight truncate">
                                  {theme.title}
                                </span>
                                {isPending && (
                                  <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider border ${theme.activeTagCls}`}>
                                    <span className="w-1.5 h-1.5 rounded-full bg-current animate-ping" />
                                    ACTIVA
                                  </span>
                                )}
                                {isSuperAdmin && a.distribuidor_nombre && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-sky-500/20 text-sky-300 border border-sky-400/35">
                                    Socio: {a.distribuidor_nombre}
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] font-semibold text-slate-400 tabular-nums whitespace-nowrap flex-shrink-0">
                                {formatRelativeOrTime(a.fecha_hora)}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 mt-1">
                              <p className="text-xs sm:text-[13px] text-slate-300 leading-snug truncate">
                                <strong className="font-mono text-white font-bold">{a.placa || 'SIN PLACA'}</strong>
                                <span className="text-slate-500 mx-1.5">·</span>
                                <span>{theme.subtitle}</span>
                              </p>
                              {!isPending && (
                                <span className="text-slate-500 flex-shrink-0">
                                  {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center justify-between gap-2 mt-1.5">
                              <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-slate-400 min-w-0">
                                <MapPin size={12} className="text-slate-500 flex-shrink-0" />
                                <span className="truncate">
                                  {streetText || a.conductor_nombre || 'Ubicación satelital registrada'}
                                </span>
                              </div>
                              {!isPending && (
                                <span
                                  className={`text-[10px] font-bold flex-shrink-0 ${
                                    isSpeedInfo
                                      ? 'text-amber-300/90'
                                      : a.estado === 'atendida'
                                      ? 'text-emerald-400/90'
                                      : 'text-slate-400/80'
                                  }`}
                                >
                                  {isSpeedInfo
                                    ? 'Aviso registrado'
                                    : a.estado === 'atendida'
                                    ? 'Atendida'
                                    : 'Falsa alarma'}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Botones Protagonistas dentro de las Alertas ACTIVAS (igual a la referencia) */}
                        {isPending && (
                          <div className="grid grid-cols-2 gap-2.5 mt-3.5" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => a.vehiculo_id && navigate(`/monitoreo?vehiculo=${a.vehiculo_id}`)}
                              className={`py-2 px-3 rounded-full text-xs font-extrabold transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-1.5 ${theme.primaryBtn}`}
                            >
                              <MapIcon size={14} />
                              <span>Ver en mapa</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => handleAtenderClick(a, e)}
                              className="py-2 px-3 rounded-full text-xs font-extrabold bg-white/[0.10] hover:bg-white/[0.16] text-white border border-white/[0.15] transition-all active:scale-95 cursor-pointer"
                            >
                              {a.tipo === 'encendido_no_autorizado' ? 'Solucionar' : 'Atender'}
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Detalle Desplegable Oscuro al Tocar */}
                      {isExpanded && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="bg-black/30 border-t border-white/[0.08] px-4 py-3 space-y-2.5 text-xs text-slate-300"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Clock size={13} className="text-slate-500 flex-shrink-0" />
                              <span className="truncate">
                                Fecha: <strong className="text-slate-100 tabular-nums">{formatPeruDateTime(a.fecha_hora, true)}</strong>
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 min-w-0">
                              <User size={13} className="text-slate-500 flex-shrink-0" />
                              <span className="truncate">
                                Conductor: <strong className="text-slate-100">{a.conductor_nombre || 'Titular / Unidad'}</strong>
                              </span>
                            </div>
                          </div>

                          {hasValidAlertCoords(a) && (
                            <div className="bg-white/[0.04] rounded-xl p-2.5 border border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-start gap-1.5 text-slate-100 font-semibold">
                                  <MapPin size={13} className="text-sky-400 mt-0.5 flex-shrink-0" />
                                  <span className="leading-snug">
                                    {streetText || 'Ubicación satelital registrada'}
                                  </span>
                                </div>
                                <span className="font-mono text-[10px] text-slate-500 tabular-nums pl-5 block mt-0.5">
                                  {Number(a.latitud).toFixed(5)}, {Number(a.longitud).toFixed(5)}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 pl-5 sm:pl-0 flex-shrink-0">
                                {a.vehiculo_id && (
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/monitoreo?vehiculo=${a.vehiculo_id}`)}
                                    className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white text-slate-950 hover:bg-slate-200 text-[11px] font-extrabold active:scale-95 transition-all cursor-pointer"
                                  >
                                    <MapIcon size={12} />
                                    <span>Ver Mapa</span>
                                  </button>
                                )}
                                <a
                                  href={`https://www.google.com/maps?q=${a.latitud},${a.longitud}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white/10 hover:bg-white/15 text-slate-200 border border-white/10 text-[11px] font-bold transition-colors"
                                >
                                  <ExternalLink size={11} />
                                  <span>Maps</span>
                                </a>
                              </div>
                            </div>
                          )}

                          {!isPending && (
                            <div className="bg-white/[0.04] rounded-xl p-2.5 border border-white/[0.07] space-y-1">
                              {!(isSpeedInfo && !a.usuario_atendio_nombre) && (
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <span className="text-[11px] text-slate-400">
                                    Atendido por: <strong className="text-slate-100">{a.usuario_atendio_nombre || 'Operador'}</strong>
                                  </span>
                                  {a.fecha_atencion && (
                                    <span className="text-[10px] text-slate-500 tabular-nums">
                                      {formatPeruDateTime(a.fecha_atencion, true)}
                                    </span>
                                  )}
                                </div>
                              )}
                              {a.observaciones_atencion && (
                                <div className="flex items-start gap-1.5 text-[11px] text-slate-300/90 pt-0.5">
                                  <FileText size={12} className="text-slate-500 mt-0.5 flex-shrink-0" />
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
