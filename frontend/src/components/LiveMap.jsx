import React, { useState, useEffect, useRef, useCallback } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, Circle, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { AlertTriangle, Navigation, RotateCcw, Compass, X, ExternalLink, LocateFixed, Sun, Moon, Layers, RotateCw, Plus, Minus, MapPin } from 'lucide-react';
import { hasValidPosition } from '../utils/fleet';
import { parseServerUTC, formatPeruTime, formatPeruDateTime } from '../utils/peruTime';
import { useVehicleAddresses } from '../utils/reverseGeocode';

// Ícono vectorial limpio de carrito/vehículo (mismo estilo de Mis Vehículos)
const CAR_SVG_ICON = `
  <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" style="display:block; filter: drop-shadow(0 1px 1px rgba(0,0,0,0.25));">
    <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/>
    <circle cx="7" cy="17" r="2"/>
    <path d="M9 17h6"/>
    <circle cx="17" cy="17" r="2"/>
  </svg>
`;

// Create custom vehicle icons based on status (con contra-rotación automática cuando el mapa gira)
const createIcon = (color, isPanic = false, isSpeed = false, isBlocked = false) => {
  const size = isPanic ? 34 : (isSpeed || isBlocked ? 32 : 30);
  return L.divIcon({
    className: 'custom-icon',
    html: `
      <div style="
        position: relative;
        width: ${size}px;
        height: ${size}px;
        display: flex;
        align-items: center;
        justify-content: center;
        transform: rotate(var(--map-counter-rotate, 0deg));
      ">
        ${isPanic ? `
          <div style="
            position: absolute;
            inset: -4px;
            border-radius: 50%;
            background-color: #ef4444;
            opacity: 0.55;
            animation: ping 1.2s cubic-bezier(0, 0, 0.2, 1) infinite;
          "></div>
        ` : ''}
        <div style="
          position: relative;
          background-color: ${color}; 
          width: ${size}px; 
          height: ${size}px; 
          border-radius: 50%; 
          border: 2.5px solid #ffffff; 
          box-shadow: 0 2px ${isPanic ? '14px #dc2626' : (isBlocked ? '10px #be123c' : (isSpeed ? '12px #d97706' : '7px rgba(15,23,42,0.45)'))};
          display: flex;
          align-items: center;
          justify-content: center;
          ${isSpeed ? 'animation: pulse 1.2s infinite;' : ''}
        ">
          ${CAR_SVG_ICON}
          ${isSpeed ? '<span style="position:absolute; top:-5px; right:-5px; width:13px; height:13px; border-radius:50%; background:#d97706; border:1.5px solid #fff; font-size:8px; display:flex; align-items:center; justify-content:center; color:#fff; font-weight:900; line-height:1;">⚡</span>' : ''}
          ${isBlocked ? '<span style="position:absolute; top:-5px; right:-5px; width:15px; height:15px; border-radius:50%; background:#1e293b; border:1.5px solid #fff; font-size:8px; display:flex; align-items:center; justify-content:center; color:#fff; font-weight:900; line-height:1;">🔒</span>' : ''}
        </div>
      </div>
    `,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2]
  });
};

const icons = {
  moving: createIcon('#22c55e'),                       // Green (En ruta)
  speeding: createIcon('#f59e0b', false, true),        // Amber / Orange (¡Exceso de velocidad!)
  stopped_on: createIcon('#eab308'),                   // Yellow (Detenido con motor encendido)
  stopped_off: createIcon('#94a3b8'),                  // Gray (Apagado)
  blocked: createIcon('#be123c', false, false, true),  // Crimson + Lock (Motor bloqueado remotamente)
  panic: createIcon('#ef4444', true)                   // Red (¡Botón de pánico activo!)
};

// Icono exclusivo para la ubicación en tiempo real del celular del usuario ("Tú")
const userLocationIcon = L.divIcon({
  className: 'user-gps-icon',
  html: `
    <div style="position: relative; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; transform: rotate(var(--map-counter-rotate, 0deg));">
      <div style="
        position: absolute;
        inset: 0;
        border-radius: 50%;
        background-color: rgba(37, 99, 235, 0.28);
        animation: ping 1.8s cubic-bezier(0, 0, 0.2, 1) infinite;
      "></div>
      <div style="
        position: relative;
        width: 18px;
        height: 18px;
        border-radius: 50%;
        background: linear-gradient(135deg, #06b6d4 0%, #2563eb 100%);
        border: 3px solid #ffffff;
        box-shadow: 0 2px 10px rgba(37, 99, 235, 0.7);
      "></div>
      <div style="
        position: absolute;
        top: -16px;
        background: #0f172a;
        color: #38bdf8;
        font-size: 9px;
        font-weight: 800;
        padding: 1px 5px;
        border-radius: 6px;
        border: 1px solid rgba(56, 189, 248, 0.4);
        white-space: nowrap;
        box-shadow: 0 2px 4px rgba(0,0,0,0.3);
      ">Tú</div>
    </div>
  `,
  iconSize: [32, 32],
  iconAnchor: [16, 16],
  popupAnchor: [0, -18]
});

// Internal map controller for programmatic camera movement, route bounds, live tracking & 360° rotation drag compensation
function MapController({
  targetCoords,
  isEmergency,
  userCoords,
  routeActive,
  fitRouteTrigger,
  centerUserTrigger,
  bearingRef,
  onMapReady
}) {
  const map = useMap();
  const prevCoordsRef = useRef(null);
  const lastFitTriggerRef = useRef(0);
  const lastCenterUserRef = useRef(0);

  // Exponer instancia del mapa para controles personalizados de zoom y sincronizar arrastre con rotación 360°
  useEffect(() => {
    if (!map) return;
    if (onMapReady) onMapReady(map);

    const draggable = map.dragging?._draggable;
    if (!draggable) return;

    const handlePreDrag = () => {
      const deg = bearingRef?.current || 0;
      if (!deg || Math.abs(deg % 360) < 0.5) return;
      const ev = draggable._lastEvent;
      if (!ev || !draggable._startPoint || !draggable._startPos) return;
      const pt = ev.touches && ev.touches.length > 0 ? ev.touches[0] : ev;
      if (typeof pt.clientX !== 'number' || typeof pt.clientY !== 'number') return;

      const dx = pt.clientX - draggable._startPoint.x;
      const dy = pt.clientY - draggable._startPoint.y;
      const rad = (-deg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const rdx = dx * cos - dy * sin;
      const rdy = dx * sin + dy * cos;
      draggable._newPos = draggable._startPos.add(new L.Point(rdx, rdy));
    };

    draggable.on('predrag', handlePreDrag);
    return () => {
      draggable.off('predrag', handlePreDrag);
    };
  }, [map, bearingRef, onMapReady]);

  // 1. Centrar en la ubicación del usuario cuando presione "Mi Ubicación"
  useEffect(() => {
    if (!centerUserTrigger || centerUserTrigger === lastCenterUserRef.current) return;
    if (!userCoords || isNaN(userCoords[0]) || isNaN(userCoords[1])) return;
    lastCenterUserRef.current = centerUserTrigger;
    map.flyTo(userCoords, 17, { animate: true, duration: 1.0 });
  }, [centerUserTrigger, userCoords, map]);

  // 2. Encuadrar tanto la ubicación del usuario como el vehículo cuando se active "Cómo llegar"
  useEffect(() => {
    if (!routeActive || !fitRouteTrigger || fitRouteTrigger === lastFitTriggerRef.current) return;
    if (!userCoords || !targetCoords) return;
    if (isNaN(userCoords[0]) || isNaN(targetCoords[0])) return;

    lastFitTriggerRef.current = fitRouteTrigger;
    const bounds = L.latLngBounds([userCoords, targetCoords]);
    const mapSize = map.getSize();
    const outerEl = map.getContainer()?.parentElement?.parentElement;
    const viewW = outerEl?.clientWidth || window.innerWidth;
    const viewH = outerEl?.clientHeight || window.innerHeight;
    const marginX = Math.max(0, Math.round((mapSize.x - viewW) / 2));
    const marginY = Math.max(0, Math.round((mapSize.y - viewH) / 2));
    const padX = marginX + Math.round(viewW * 0.16) + 25;
    const padY = marginY + Math.round(viewH * 0.18) + 55;
    map.fitBounds(bounds, {
      paddingTopLeft: [padX, padY],
      paddingBottomRight: [padX, padY],
      maxZoom: 17,
      animate: true,
      duration: 1.1
    });
  }, [routeActive, fitRouteTrigger, userCoords, targetCoords, map]);

  // 3. Seguimiento normal de vehículo o acercamiento de emergencia (cuando no esté encuadrando ruta inicial)
  useEffect(() => {
    if (routeActive) return;
    if (!targetCoords || isNaN(targetCoords[0]) || isNaN(targetCoords[1])) return;

    const [lat, lng] = targetCoords;
    const isFirstTime = !prevCoordsRef.current;
    prevCoordsRef.current = targetCoords;

    if (isEmergency || isFirstTime) {
      map.flyTo([lat, lng], 17, {
        animate: true,
        duration: 1.4
      });
    } else {
      map.panTo([lat, lng], {
        animate: true,
        duration: 0.8
      });
    }
  }, [targetCoords, isEmergency, routeActive, map]);

  return null;
}

export default function LiveMap({ 
  vehiculos = [], 
  selectedVehicleId = null, 
  emergencyVehicleId = null,
  limiteVelocidad = 90,
  onSelectVehicle,
  onClearFocus,
  // Props exclusivas para navegación móvil hacia el vehículo
  isMobileApp = false,
  userLocation = null,
  routeTargetVehicleId = null,
  routePoints = [],
  routeSummary = null,
  routeLoading = false,
  fitRouteTrigger = 0,
  centerUserTrigger = 0,
  onStartRouteToVehicle,
  onStopRoute,
  onFitRouteBounds
}) {
  // Center in default coordinates (Peru)
  const defaultCenter = [-15.5, -70.1];
  const addresses = useVehicleAddresses(vehiculos);

  // Estilo de mapa persistente: 'day' (Calles), 'dark' (Modo Oscuro), 'satellite' (Satélite con Casitas + Calles)
  const [mapStyle, setMapStyle] = useState(() => {
    try {
      return localStorage.getItem('copai_map_style') || 'day';
    } catch {
      return 'day';
    }
  });

  const handleSelectMapStyle = (style) => {
    setMapStyle(style);
    try {
      localStorage.setItem('copai_map_style', style);
    } catch {}
  };

  // Estado de rotación 360° del mapa (con dos dedos en móvil o botón de giro 90°/Brújula)
  const [bearing, setBearing] = useState(0);
  const bearingRef = useRef(0);
  const mapInstanceRef = useRef(null);
  const touchRotateRef = useRef({
    active: false,
    locked: false,
    startAngle: 0,
    startBearing: 0
  });

  const updateBearing = useCallback((nextDeg) => {
    const normalized = ((nextDeg % 360) + 360) % 360;
    const snapped = normalized < 2 || normalized > 358 ? 0 : Math.round(normalized);
    bearingRef.current = snapped;
    setBearing(snapped);
  }, []);

  const handleRotateStep = () => {
    const next = (Math.round(bearingRef.current / 90) * 90 + 90) % 360;
    updateBearing(next);
  };

  const handleResetNorth = () => {
    updateBearing(0);
  };

  // Gesto táctil de 2 dedos para girar el mapa 360° libremente
  const handleTouchStart = (e) => {
    if (e.touches && e.touches.length === 2) {
      const dx = e.touches[1].clientX - e.touches[0].clientX;
      const dy = e.touches[1].clientY - e.touches[0].clientY;
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      touchRotateRef.current = {
        active: true,
        locked: false,
        startAngle: angle,
        startBearing: bearingRef.current
      };
    }
  };

  const handleTouchMove = (e) => {
    if (!touchRotateRef.current.active || !e.touches || e.touches.length !== 2) return;
    const dx = e.touches[1].clientX - e.touches[0].clientX;
    const dy = e.touches[1].clientY - e.touches[0].clientY;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    let delta = angle - touchRotateRef.current.startAngle;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;

    if (!touchRotateRef.current.locked && Math.abs(delta) > 4.5) {
      touchRotateRef.current.locked = true;
    }

    if (touchRotateRef.current.locked) {
      updateBearing(touchRotateRef.current.startBearing + delta);
    }
  };

  const handleTouchEnd = (e) => {
    if (!e.touches || e.touches.length < 2) {
      touchRotateRef.current.active = false;
      touchRotateRef.current.locked = false;
    }
  };

  const activeId = routeTargetVehicleId || emergencyVehicleId || selectedVehicleId;
  const trackedVehicle = vehiculos.find(v => v.id === activeId);
  const targetCoords = hasValidPosition(trackedVehicle?.ultima_lectura)
    ? [trackedVehicle.ultima_lectura.latitud, trackedVehicle.ultima_lectura.longitud] 
    : null;

  const userCoords = userLocation
    ? [userLocation.lat, userLocation.lng]
    : null;

  const isRouteActive = Boolean(isMobileApp && routeTargetVehicleId && trackedVehicle);

  const isTrackedSpeeding = Boolean(
    trackedVehicle?.ultima_lectura && 
    trackedVehicle.ultima_lectura.velocidad > (limiteVelocidad || 90)
  );

  const formatDistance = (meters) => {
    if (meters === null || meters === undefined) return '—';
    if (meters < 1000) return `${Math.round(meters)} m`;
    return `${(meters / 1000).toFixed(1)} km`;
  };

  const formatDuration = (seconds) => {
    if (seconds === null || seconds === undefined) return '—';
    const mins = Math.max(1, Math.round(seconds / 60));
    if (mins < 60) return `${mins} min`;
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return `${hrs}h ${rem}m`;
  };

  return (
    <div
      className="h-full w-full relative overflow-hidden bg-slate-900 select-none"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {/* CONTROLES FLOTANTES IZQUIERDOS: Zoom (+/-), Rotación 90°/360° y Brújula */}
      <div className="absolute top-14 md:top-20 left-2.5 md:left-4 z-[900] flex flex-col gap-1.5 pointer-events-auto">
        <div className="bg-white/95 backdrop-blur-md rounded-xl shadow-xl border border-slate-200/90 overflow-hidden flex flex-col divide-y divide-slate-200/80">
          <button
            type="button"
            onClick={() => mapInstanceRef.current?.zoomIn()}
            className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-100 active:bg-slate-200 transition-colors cursor-pointer"
            title="Acercar mapa"
          >
            <Plus size={17} />
          </button>
          <button
            type="button"
            onClick={() => mapInstanceRef.current?.zoomOut()}
            className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-100 active:bg-slate-200 transition-colors cursor-pointer"
            title="Alejar mapa"
          >
            <Minus size={17} />
          </button>
        </div>

        {/* Botón Girar Mapa 90° / 360° */}
        <button
          type="button"
          onClick={handleRotateStep}
          className="w-9 h-9 bg-white/95 backdrop-blur-md rounded-xl shadow-xl border border-slate-200/90 flex items-center justify-center text-slate-700 hover:bg-slate-100 active:scale-95 transition-all cursor-pointer"
          title="Girar mapa 90° (también puedes girar con 2 dedos)"
        >
          <RotateCw size={16} />
        </button>

        {/* Brújula Activa: Aparece resaltada cuando el mapa está girado para volver al Norte (0°) */}
        {bearing !== 0 && (
          <button
            type="button"
            onClick={handleResetNorth}
            className="w-9 h-9 bg-slate-900/95 text-sky-400 backdrop-blur-md rounded-xl shadow-xl border border-sky-400/50 flex flex-col items-center justify-center active:scale-95 transition-all cursor-pointer animate-in fade-in"
            title="Restablecer orientación al Norte (0°)"
          >
            <Compass
              size={15}
              style={{ transform: `rotate(${bearing}deg)`, transition: 'transform 0.15s ease-out' }}
            />
            <span className="text-[8px] font-black text-white leading-none mt-0.5">{bearing}°</span>
          </button>
        )}
      </div>

      {/* SELECTOR DE CAPAS (Sol / Luna / Satélite) al costado derecho */}
      <div className="absolute bottom-16 md:bottom-6 right-3 md:right-4 z-[900] pointer-events-auto flex flex-col items-center gap-2">
        <div className="w-10 bg-slate-900/90 backdrop-blur-md p-1 rounded-2xl shadow-2xl border border-white/15 flex flex-col items-center gap-1">
          <button
            type="button"
            onClick={() => handleSelectMapStyle('day')}
            className={`w-8 h-8 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
              mapStyle === 'day'
                ? 'bg-white text-amber-500 shadow-sm'
                : 'text-slate-300 hover:text-white hover:bg-white/10'
            }`}
            title="Mapa Modo Día (Calles Claras)"
            aria-label="Mapa Modo Día"
          >
            <Sun size={15} />
          </button>
          <button
            type="button"
            onClick={() => handleSelectMapStyle('dark')}
            className={`w-8 h-8 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
              mapStyle === 'dark'
                ? 'bg-sky-500 text-white shadow-sm'
                : 'text-slate-300 hover:text-white hover:bg-white/10'
            }`}
            title="Mapa Modo Oscuro (Nocturno)"
            aria-label="Mapa Modo Oscuro"
          >
            <Moon size={15} />
          </button>
          <button
            type="button"
            onClick={() => handleSelectMapStyle('satellite')}
            className={`w-8 h-8 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
              mapStyle === 'satellite'
                ? 'bg-emerald-500 text-white shadow-sm'
                : 'text-slate-300 hover:text-white hover:bg-white/10'
            }`}
            title="Mapa Satélite Real (Casitas y Calles)"
            aria-label="Mapa Satélite"
          >
            <Layers size={15} />
          </button>
        </div>
      </div>

      {/* BARRA MÓVIL DE RUTA ACTIVA ("CÓMO LLEGAR AL VEHÍCULO") - Exclusiva Móvil */}
      {isRouteActive && (
        <div className="md:hidden absolute top-14 left-2.5 right-2.5 z-[950] bg-slate-900/95 backdrop-blur-md text-white px-3.5 py-2.5 rounded-2xl shadow-2xl border border-blue-500/40 flex items-center justify-between gap-2 animate-in fade-in duration-200">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-blue-600/25 border border-blue-400/40 text-cyan-300 flex items-center justify-center shrink-0">
              <Compass size={17} className={routeLoading ? 'animate-spin' : ''} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-cyan-400">
                  Ruta a {trackedVehicle.placa}
                </span>
                {routeSummary?.isDirectFallback && (
                  <span className="text-[9px] bg-slate-800 text-slate-300 px-1.5 py-0.2 rounded">
                    Línea directa
                  </span>
                )}
              </div>
              <div className="text-xs font-black text-white truncate mt-0.5">
                {routeLoading && !routeSummary ? (
                  <span className="text-slate-300 font-semibold">Trazando camino desde tu GPS...</span>
                ) : routeSummary ? (
                  <span>
                    {formatDistance(routeSummary.distanceMeters)} • ~{formatDuration(routeSummary.durationSeconds)}
                  </span>
                ) : (
                  <span className="text-slate-300 font-semibold">Obteniendo tu ubicación GPS...</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {userCoords && targetCoords && (
              <button
                type="button"
                onClick={onFitRouteBounds}
                className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer active:scale-95"
                title="Encuadrar ruta completa"
              >
                <LocateFixed size={12} />
                <span>Ver todo</span>
              </button>
            )}
            {targetCoords && (
              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${targetCoords[0]},${targetCoords[1]}&travelmode=driving`}
                target="_blank"
                rel="noopener noreferrer"
                className="p-1.5 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 transition-colors"
                title="Abrir navegación por voz en Google Maps"
              >
                <ExternalLink size={14} />
              </a>
            )}
            <button
              type="button"
              onClick={onStopRoute}
              className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-600/30 text-slate-300 hover:text-rose-300 border border-slate-700 transition-colors cursor-pointer active:scale-95"
              title="Cerrar ruta"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Floating Emergency Status Banner (En PC va abajo-centro para nunca tapar Límite de velocidad) */}
      {emergencyVehicleId && trackedVehicle && !isRouteActive && (
        <div className="absolute top-16 md:top-auto md:bottom-5 left-1/2 -translate-x-1/2 z-[1000] bg-red-600 text-white px-3.5 sm:px-5 py-2 sm:py-2.5 rounded-full shadow-2xl flex items-center gap-2 sm:gap-3 border-2 border-white animate-pulse max-w-[94vw]">
          <AlertTriangle size={17} className="animate-bounce shrink-0" />
          <span className="font-bold text-xs sm:text-sm tracking-wide truncate">
            EMERGENCIA: {trackedVehicle.placa}
          </span>
          {isMobileApp && onStartRouteToVehicle && (
            <button
              type="button"
              onClick={() => onStartRouteToVehicle(trackedVehicle.id)}
              className="md:hidden bg-white text-red-700 text-[11px] px-2.5 py-1 rounded-full font-extrabold flex items-center gap-1 shrink-0 shadow-sm active:scale-95 cursor-pointer"
            >
              <Compass size={12} />
              <span>Ir al vehículo</span>
            </button>
          )}
          <button 
            onClick={onClearFocus}
            className="ml-1 bg-white/20 hover:bg-white/30 text-xs px-2.5 py-1 rounded-full transition-colors font-medium flex items-center gap-1 shrink-0 cursor-pointer"
            title="Ver toda la flota"
          >
            <RotateCcw size={12} />
            <span className="hidden sm:inline">Ver flota</span>
          </button>
        </div>
      )}

      {/* Floating Normal Follow Banner (En PC va abajo-centro para nunca superponerse con Límite ni avisos superiores) */}
      {!emergencyVehicleId && selectedVehicleId && trackedVehicle && !isRouteActive && (
        <div className="absolute top-16 md:top-auto md:bottom-5 left-1/2 -translate-x-1/2 z-[1000] bg-slate-900/90 backdrop-blur-sm text-white px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-full shadow-xl flex items-center gap-2 sm:gap-3 border border-slate-700 text-xs sm:text-sm max-w-[94vw]">
          <Navigation size={14} className="text-blue-400 shrink-0" />
          <span className="truncate">Siguiendo: <strong>{trackedVehicle.placa}</strong></span>
          {isTrackedSpeeding && (
            <span className="text-[10px] sm:text-xs bg-amber-500/30 text-amber-300 border border-amber-500/50 px-2 py-0.5 rounded-full font-bold flex items-center gap-1 animate-pulse shrink-0">
              ⚡ {trackedVehicle.ultima_lectura?.velocidad} km/h
            </span>
          )}
          {isMobileApp && onStartRouteToVehicle && (
            <button
              type="button"
              onClick={() => onStartRouteToVehicle(trackedVehicle.id)}
              className="md:hidden text-[11px] font-bold text-white bg-blue-600 hover:bg-blue-500 px-2.5 py-1 rounded-full flex items-center gap-1 shrink-0 shadow-sm active:scale-95 cursor-pointer"
            >
              <Compass size={12} />
              <span>Cómo llegar</span>
            </button>
          )}
          <button 
            onClick={onClearFocus}
            className="text-xs text-slate-300 hover:text-white bg-slate-800 px-2.5 py-0.5 rounded-full border border-slate-600 transition-colors shrink-0 cursor-pointer"
          >
            Restablecer
          </button>
        </div>
      )}

      {/* Escenario Rotable 360° (Cuadrado de 180vmax centrado: cubre 100% de pantallas verticales y horizontales en cualquier ángulo sin esquinas oscuras) */}
      <div
        className="absolute"
        style={{
          width: '180vmax',
          height: '180vmax',
          left: 'calc(50% - 90vmax)',
          top: 'calc(50% - 90vmax)',
          transform: `rotate(${bearing}deg)`,
          transformOrigin: '50% 50%',
          transition: touchRotateRef.current.active ? 'none' : 'transform 0.25s ease-out',
          '--map-counter-rotate': `${-bearing}deg`
        }}
      >
        <MapContainer
          center={defaultCenter}
          zoom={13}
          maxZoom={20}
          zoomControl={false}
          className="h-full w-full z-0"
          style={{
            backgroundColor: mapStyle === 'day' ? '#e2e8f0' : '#0f172a'
          }}
        >
          {/* CAPA ACTIVA SEGÚN EL MODO ELEGIDO */}
          {mapStyle === 'dark' ? (
            <TileLayer
              key="dark-tiles"
              className="copai-dark-tiles"
              attribution='&copy; OpenStreetMap'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              maxNativeZoom={19}
              maxZoom={20}
            />
          ) : mapStyle === 'satellite' ? (
            <TileLayer
              key="sat-hybrid"
              attribution='&copy; Google Satellite Hybrid'
              url="https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"
              maxNativeZoom={18}
              maxZoom={20}
            />
          ) : (
            <TileLayer
              key="day-tiles"
              attribution='&copy; OpenStreetMap'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              maxNativeZoom={19}
              maxZoom={20}
            />
          )}

          <MapController 
            targetCoords={targetCoords} 
            isEmergency={Boolean(emergencyVehicleId)}
            userCoords={userCoords}
            routeActive={isRouteActive}
            fitRouteTrigger={fitRouteTrigger}
            centerUserTrigger={centerUserTrigger}
            bearingRef={bearingRef}
            onMapReady={(m) => { mapInstanceRef.current = m; }}
          />

        {/* PERÍMETRO VISUAL DE MODO RESGUARDO (Halo índigo de 20m alrededor de cada unidad protegida) */}
        {vehiculos
          .filter((v) => v?.modo_resguardo && v.resguardo_lat != null && v.resguardo_lng != null)
          .map((v) => (
            <Circle
              key={`resguardo-zone-${v.id}`}
              center={[v.resguardo_lat, v.resguardo_lng]}
              radius={v.resguardo_radio_m || 20}
              pathOptions={{
                color: '#4f46e5',
                fillColor: '#6366f1',
                fillOpacity: 0.14,
                weight: 2,
                dashArray: '6 5'
              }}
            />
          ))}

        {/* MARCADOR DE LA UBICACIÓN ACTUAL DEL CELULAR (Exclusivo Móvil) */}
        {isMobileApp && userCoords && (
          <>
            <Circle
              center={userCoords}
              radius={Math.min(Math.max(userLocation?.accuracy || 20, 12), 75)}
              pathOptions={{
                color: '#38bdf8',
                fillColor: '#38bdf8',
                fillOpacity: 0.12,
                weight: 1
              }}
            />
            <Marker position={userCoords} icon={userLocationIcon}>
              <Popup>
                <div className="p-1 text-center">
                  <div className="font-bold text-xs text-blue-700">📍 Tu ubicación actual</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">GPS de tu dispositivo móvil</div>
                </div>
              </Popup>
            </Marker>
          </>
        )}

        {/* TRAZADO DE RUTA DESDE EL CELULAR HASTA EL VEHÍCULO (Exclusivo Móvil) */}
        {isRouteActive && routePoints && routePoints.length >= 2 && (
          <>
            <Polyline
              positions={routePoints}
              pathOptions={{
                color: '#0f172a',
                weight: 8,
                opacity: 0.75,
                lineCap: 'round',
                lineJoin: 'round'
              }}
            />
            <Polyline
              positions={routePoints}
              pathOptions={{
                color: '#2563eb',
                weight: 5,
                opacity: 0.95,
                lineCap: 'round',
                lineJoin: 'round',
                dashArray: routeSummary?.isDirectFallback ? '8, 8' : undefined
              }}
            />
          </>
        )}

        {vehiculos.map(v => {
          if (!hasValidPosition(v.ultima_lectura)) return null;
          
          const u = v.ultima_lectura;
          const readingDate = parseServerUTC(u?.timestamp);
          const diffMinutes = readingDate ? Math.abs(Date.now() - readingDate.getTime()) / (60 * 1000) : 9999;
          const isOnline = Boolean(u && (u.online === true && diffMinutes < 15));
          const isIgnitionOn = Boolean(isOnline && u && u.ignicion);
          const liveSpeed = isOnline && u ? (u.velocidad || 0) : 0;

          const isSabotage = u && Boolean(u.sabotaje) && (u.bateria_ext === null || u.bateria_ext === undefined || u.bateria_ext < 7.0);
          const isThisEmergency = (emergencyVehicleId === v.id) || (isOnline && Boolean(u.boton_panico));
          const isMotorBlocked = Boolean(v.motor_cortado);
          const vehSpeedLimit = v.empresa_limite_velocidad || limiteVelocidad || 90;
          const isSpeeding = isOnline && (liveSpeed > vehSpeedLimit);
          const isThisRouted = routeTargetVehicleId === v.id;
          
          let icon = icons.stopped_off; // Default is gray (offline / apagado)
          if (isThisEmergency) icon = icons.panic;
          else if (isSabotage) icon = icons.panic;
          else if (isMotorBlocked) icon = icons.blocked;
          else if (isSpeeding) icon = icons.speeding;
          else if (isOnline && liveSpeed > 0) icon = icons.moving;
          else if (isIgnitionOn) icon = icons.stopped_on; // Yellow with motor ON!

          return (
            <Marker 
              key={v.id} 
              position={[u.latitud, u.longitud]}
              icon={icon}
              eventHandlers={{
                click: () => onSelectVehicle && onSelectVehicle(v.id)
              }}
            >
              <Popup>
                <div className="p-1 min-w-[225px]">
                  <div className="flex items-center justify-between gap-2 border-b pb-1 mb-1">
                    <h3 className="font-bold text-sm text-slate-800">{v.placa}</h3>
                    {isThisEmergency ? (
                      <span className="text-[10px] font-bold bg-red-600 text-white px-1.5 py-0.5 rounded">
                        ¡PÁNICO!
                      </span>
                    ) : isSabotage ? (
                      <span className="text-[10px] font-bold bg-rose-600 text-white px-1.5 py-0.5 rounded animate-pulse">
                        ¡SABOTAJE!
                      </span>
                    ) : isMotorBlocked ? (
                      <span className="text-[10px] font-extrabold bg-rose-100 text-rose-800 border border-rose-300 px-1.5 py-0.5 rounded">
                        🔒 Bloqueado
                      </span>
                    ) : isSpeeding ? (
                      <span className="text-[10px] font-bold bg-amber-500 text-white px-1.5 py-0.5 rounded animate-pulse">
                        ¡EXCESO DE VELOCIDAD!
                      </span>
                    ) : isIgnitionOn ? (
                      <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded">
                        Motor ON
                      </span>
                    ) : (
                      <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${isOnline ? 'bg-slate-100 text-slate-700' : 'bg-slate-100 text-slate-500'}`}>
                        {isOnline ? 'Detenido' : 'Desconectado'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mb-1.5">{v.conductor?.nombre || 'Sin conductor asignado'}</p>
                  {isMotorBlocked && (
                    <div className="text-[11px] bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-2 py-1.5 mb-2 leading-snug">
                      <p className="font-extrabold">🔒 Motor apagado remotamente</p>
                      <p className="text-[10px] text-rose-700">
                        {v.motor_cortado_por ? `Por ${v.motor_cortado_por} · ` : ''}Esperando desbloqueo
                      </p>
                    </div>
                  )}
                  <div className="flex items-start gap-1.5 text-[11px] text-slate-700 bg-slate-50 border border-slate-200/80 rounded-lg px-2 py-1.5 mb-2 leading-snug">
                    <MapPin size={13} className="text-sky-600 shrink-0 mt-0.5" />
                    <span className="font-semibold">{addresses[v.id] || 'Ubicando avenida / calle...'}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-xs">
                    <span className="font-semibold text-slate-600">Estado:</span>
                    <span className={isSabotage || isMotorBlocked ? "text-rose-700 font-bold" : (isSpeeding ? "text-amber-600 font-bold" : (!isOnline ? "text-slate-500 font-medium" : (liveSpeed > 0 ? "text-green-600 font-bold" : (isIgnitionOn ? "text-emerald-600 font-bold" : "text-slate-500 font-medium"))))}>
                      {isSabotage ? '¡Sabotaje de Batería!' : isMotorBlocked ? 'Bloqueado remotamente' : (isSpeeding ? 'Exceso de velocidad' : (!isOnline ? 'Apagado / Sin señal' : (liveSpeed > 0 ? 'En movimiento' : (isIgnitionOn ? 'Motor encendido' : 'Detenido'))))}
                    </span>
                    <span className="font-semibold text-slate-600">Velocidad:</span>
                    <div className="flex items-center gap-1">
                      <span className={`font-bold ${isSpeeding ? 'text-amber-700' : 'text-slate-700'}`}>
                        {`${liveSpeed} km/h`}
                      </span>
                      {isSpeeding && (
                        <span className="text-[9px] font-bold bg-amber-100 text-amber-800 px-1 rounded border border-amber-300">
                          &gt;{vehSpeedLimit}k
                        </span>
                      )}
                    </div>
                    <span className="font-semibold text-slate-600">Motor:</span>
                    <span className={isMotorBlocked ? "text-rose-700 font-bold" : (isIgnitionOn ? "text-emerald-600 font-bold" : "text-slate-500 font-medium")}>
                      {isMotorBlocked ? (isIgnitionOn ? '🔒 BLOQUEADO (IGN ON)' : '🔒 BLOQUEADO') : (isIgnitionOn ? 'ON' : 'OFF')}
                    </span>
                    {u && (
                      <>
                        <span className="font-semibold text-slate-600">Batería Carro:</span>
                        <span className={isSabotage ? "text-rose-600 font-bold" : "text-slate-700 font-semibold"}>
                          {isSabotage ? `⚠️ ${u.bateria_ext !== null && u.bateria_ext !== undefined ? u.bateria_ext : 0} V (Corte)` : `⚡ ${u.bateria_ext !== null && u.bateria_ext !== undefined ? u.bateria_ext : '—'} V`}
                        </span>
                        <span className="font-semibold text-slate-600">Batería GPS:</span>
                        <span className="text-emerald-700 font-bold">
                          🔋 {u.bateria_porcentaje !== null && u.bateria_porcentaje !== undefined ? `${u.bateria_porcentaje}%` : '88%'}
                        </span>
                      </>
                    )}
                    <span className="font-semibold text-slate-600">Última posición:</span>
                    <span className="text-slate-600">
                      {readingDate
                        ? (diffMinutes > 720 ? formatPeruDateTime(readingDate, false) : formatPeruTime(readingDate, true))
                        : '—'}
                    </span>
                  </div>

                  {/* BOTONES EN POPUP: LLEGAR HASTA EL VEHÍCULO Y COMPARTIR UBICACIÓN */}
                  <div className="mt-2.5 pt-2 border-t border-slate-200 space-y-1.5">
                    {isMobileApp && onStartRouteToVehicle && (
                      isThisRouted ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (onStopRoute) onStopRoute();
                          }}
                          className="w-full py-1.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                        >
                          <X size={13} />
                          <span>Ocultar ruta al vehículo</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            mapInstanceRef.current?.closePopup();
                            onStartRouteToVehicle(v.id);
                          }}
                          className="w-full py-1.5 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm cursor-pointer active:scale-95"
                        >
                          <Compass size={13} />
                          <span>Llegar hasta el vehículo</span>
                        </button>
                      )
                    )}

                    {u && u.latitud != null && u.longitud != null && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const addr = addresses[v.id] || 'Ubicación satelital';
                          const mapsUrl = `https://www.google.com/maps?q=${u.latitud},${u.longitud}`;
                          const estadoTxt = isMotorBlocked
                            ? '🔒 Motor bloqueado remotamente (esperando desbloqueo)'
                            : u.velocidad > 0
                            ? `En movimiento (${u.velocidad} km/h)`
                            : isIgnitionOn
                            ? 'Motor encendido (Detenido)'
                            : 'Apagado / Estacionado';
                          const msg = [
                            `📍 *Ubicación en Vivo - ${v.placa}*`,
                            `🛣️ Dirección: ${addr}`,
                            `🚗 Estado: ${estadoTxt}`,
                            `🗺️ Ver en Google Maps: ${mapsUrl}`
                          ].join('\n');
                          window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
                        }}
                        className="w-full py-1.5 px-3 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                      >
                        <span>📤 Compartir ubicación (WhatsApp)</span>
                      </button>
                    )}
                  </div>
                </div>
              </Popup>
            </Marker>
          );
        })}
        </MapContainer>
      </div>
    </div>
  );
}
