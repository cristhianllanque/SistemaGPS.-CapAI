import React, { useState } from 'react';
import { Search, Navigation, AlertCircle, Power, PowerOff, Lock, Building2, ChevronDown, ChevronLeft, X, Compass, MapPin, RefreshCw } from 'lucide-react';
import { hasValidPosition, vehicleConnectionLabel } from '../utils/fleet';
import { parseServerUTC } from '../utils/peruTime';
import { useVehicleAddresses } from '../utils/reverseGeocode';

export default function Sidebar({
  vehiculos, loading = false, onRefresh, color, selectedVehicleId, onSelectVehicle, limiteVelocidad = 90,
  showEmpresaFilter = false, isOnlySuperAdmin = false, empresas = [], distribuidores = [],
  empresaFilter = 'all', onEmpresaFilterChange,
  filterCounts = {}, hasParticulares = false,
  collapsed = false, onToggleCollapse,
  isMobileApp = false, routeTargetVehicleId = null, onStartRouteToVehicle, onStopRoute
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const addresses = useVehicleAddresses(vehiculos);

  const filtered = vehiculos.filter((v) => {
    const q = searchTerm.toLowerCase();
    return (
      (v.placa || '').toLowerCase().includes(q) ||
      (v.padron || '').toLowerCase().includes(q) ||
      (v.conductor && (v.conductor.nombre || '').toLowerCase().includes(q)) ||
      (addresses[v.id] && addresses[v.id].toLowerCase().includes(q))
    );
  });

  return (
    <>
      {/* Backdrop en dispositivos móviles cuando el panel esté abierto */}
      {!collapsed && (
        <div 
          className="absolute inset-0 bg-black/40 backdrop-blur-xs z-[1001] md:hidden animate-in fade-in duration-200 touch-none"
          onClick={onToggleCollapse}
        />
      )}

      {/* Contenedor Principal del Panel de Flota (acotado al área entre Header y BottomNav) */}
      <div 
        className={`
          bg-white shadow-2xl md:shadow-xl flex flex-col h-full max-h-full overflow-hidden z-[1002] md:z-40 border-r border-slate-200 transition-all duration-300 ease-in-out
          absolute md:relative inset-y-0 left-0
          ${collapsed 
            ? '-translate-x-full md:translate-x-0 md:w-0 md:min-w-0 md:max-w-0 md:opacity-0 md:overflow-hidden md:border-none pointer-events-none' 
            : 'translate-x-0 w-[300px] sm:w-80 min-w-[280px] sm:min-w-[320px] max-w-[85vw] opacity-100'
          }
        `}
      >
        <div className="p-3.5 md:p-4 border-b border-slate-100 flex-shrink-0 touch-none">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-bold text-slate-800 flex items-center gap-2 text-sm">
              <Navigation size={17} style={{ color }} />
              <span>Flota Activa ({vehiculos.length})</span>
            </h2>
            <button
              type="button"
              onClick={onToggleCollapse}
              className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-all cursor-pointer border border-slate-200/70 shadow-xs"
              title="Colapsar lista de vehículos para ver mapa completo"
            >
              <ChevronLeft size={15} />
              <span>Colapsar</span>
            </button>
          </div>
        <div className="relative">
          <input 
            type="text" 
            placeholder="Buscar placa o conductor..." 
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:border-transparent transition-all"
            style={{ '--tw-ring-color': color }}
          />
          <Search size={16} className="absolute left-3 top-2.5 text-slate-400" />
        </div>

        {showEmpresaFilter && (
          <div className="mt-2.5 space-y-2">
            {/* Pestañas rápidas de organización para Superadmin: Todos | CopAI | Socios */}
            {isOnlySuperAdmin && (
              <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-xl">
                {[
                  {
                    id: 'all',
                    label: `Todos (${filterCounts.all ?? 0})`,
                    active: empresaFilter === 'all',
                  },
                  {
                    id: 'copai',
                    label: `CopAI (${filterCounts.copai ?? 0})`,
                    active:
                      empresaFilter === 'copai' ||
                      empresaFilter === 'particulares' ||
                      (empresaFilter !== 'all' &&
                        empresaFilter !== 'socios' &&
                        !String(empresaFilter).startsWith('dist:') &&
                        !empresas.find((e) => String(e.id) === String(empresaFilter))?.distribuidor_id),
                  },
                  {
                    id: 'socios',
                    label: `Socios (${filterCounts.socios ?? 0})`,
                    active:
                      empresaFilter === 'socios' ||
                      String(empresaFilter).startsWith('dist:') ||
                      Boolean(empresas.find((e) => String(e.id) === String(empresaFilter))?.distribuidor_id),
                  },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onEmpresaFilterChange && onEmpresaFilterChange(tab.id)}
                    className={`py-1.5 px-1.5 rounded-lg text-[11px] font-extrabold transition-all cursor-pointer truncate ${
                      tab.active
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}

            <div className="relative">
              <Building2 size={15} className="absolute left-3 top-2.5 text-slate-400 pointer-events-none" />
              <select
                id="monitoring-empresa-filter"
                value={empresaFilter}
                onChange={(e) => onEmpresaFilterChange && onEmpresaFilterChange(e.target.value)}
                className="w-full appearance-none pl-9 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs sm:text-sm font-semibold text-slate-700 cursor-pointer focus:outline-none focus:ring-2 focus:border-transparent transition-all hover:bg-slate-100"
                style={{ '--tw-ring-color': color }}
              >
                <option value="all">🌐 Todas las flotas ({filterCounts.all ?? 0})</option>
                {isOnlySuperAdmin && (
                  <>
                    <option value="copai">🏢 Directos CopAI ({filterCounts.copai ?? 0})</option>
                    <option value="socios">🤝 Todos los Distribuidores ({filterCounts.socios ?? 0})</option>
                  </>
                )}
                {hasParticulares && (
                  <option value="particulares">
                    🚗 {isOnlySuperAdmin ? 'Particulares CopAI' : 'Mis Particulares'} ({filterCounts.particulares ?? 0})
                  </option>
                )}

                {(() => {
                  const copaiEmps = isOnlySuperAdmin
                    ? empresas.filter((e) => !e.distribuidor_id)
                    : empresas;
                  return copaiEmps.length > 0 ? (
                    <optgroup label={isOnlySuperAdmin ? 'Empresas Directas CopAI' : 'Mis Empresas'}>
                      {copaiEmps.map((emp) => (
                        <option key={emp.id} value={String(emp.id)}>
                          {emp.nombre} ({filterCounts[String(emp.id)] ?? 0})
                        </option>
                      ))}
                    </optgroup>
                  ) : null;
                })()}

                {isOnlySuperAdmin && distribuidores.length > 0 && (
                  <optgroup label="Distribuidores SaaS (Socios)">
                    {distribuidores.map((dist) => (
                      <option key={`dist-${dist.id}`} value={`dist:${dist.id}`}>
                        🤝 {dist.nombre} ({filterCounts[`dist:${dist.id}`] ?? 0} veh · {dist.total_dispositivos} GPS)
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              <ChevronDown size={15} className="absolute right-3 top-2.5 text-slate-400 pointer-events-none" />
            </div>
          </div>
        )}
      </div>
      
      <div
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-2 space-y-2"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        {filtered.map(v => {
          const u = v.ultima_lectura;
          const readingDate = parseServerUTC(u?.timestamp);
          const diffMinutes = readingDate ? Math.abs(Date.now() - readingDate.getTime()) / (60 * 1000) : 9999;
          const isOnline = Boolean(u && (u.online === true && diffMinutes < 15));
          const isIgnitionOn = Boolean(isOnline && u && u.ignicion);
          const liveSpeed = isOnline && u ? (u.velocidad || 0) : 0;

          const isSabotage = u && Boolean(u.sabotaje) && (u.bateria_ext === null || u.bateria_ext === undefined || u.bateria_ext < 7.0);
          const isPanic = isOnline && u && Boolean(u.boton_panico);
          const vehSpeedLimit = v.empresa_limite_velocidad || limiteVelocidad || 90;
          const isSpeeding = isOnline && liveSpeed > vehSpeedLimit;
          const isMoving = isOnline && liveSpeed > 0;
          const isSelected = selectedVehicleId === v.id;

          const isMotorBlocked = Boolean(v.motor_cortado);

          let statusColor = 'bg-slate-50 border-slate-200';
          let statusDot = 'bg-slate-400';
          const connectionLabel = vehicleConnectionLabel(v);
          let statusLabel = connectionLabel;

          if (isPanic) { 
            statusColor = 'bg-red-50 border-red-300 ring-2 ring-red-400'; 
            statusDot = 'bg-red-500 animate-pulse'; 
            statusLabel = '¡Pánico!';
          } else if (isSabotage) {
            statusColor = 'bg-rose-50 border-rose-300 ring-2 ring-rose-400';
            statusDot = 'bg-rose-600 animate-ping';
            statusLabel = '¡Sabotaje Batería!';
          } else if (isMotorBlocked) {
            statusColor = isSelected ? 'bg-rose-50 border-rose-400 ring-2 ring-rose-300' : 'bg-rose-50/75 border-rose-300';
            statusDot = 'bg-rose-600';
            statusLabel = 'Motor bloqueado';
          } else if (isSpeeding) {
            statusColor = 'bg-amber-50 border-amber-300 ring-2 ring-amber-400';
            statusDot = 'bg-amber-500 animate-pulse';
            statusLabel = '¡Exceso de velocidad!';
          } else if (isSelected) { 
            statusDot = isMoving ? 'bg-green-500' : (isIgnitionOn ? 'bg-emerald-500' : 'bg-slate-400'); 
            statusLabel = isMoving ? 'En ruta' : (isIgnitionOn ? 'Motor ON' : (isOnline ? 'Detenido' : connectionLabel));
          } else if (isMoving) { 
            statusColor = 'bg-green-50 border-green-200'; 
            statusDot = 'bg-green-500'; 
            statusLabel = 'En movimiento';
          } else if (isIgnitionOn) { 
            statusColor = 'bg-emerald-50 border-emerald-200'; 
            statusDot = 'bg-emerald-500'; 
            statusLabel = 'Motor encendido';
          } else if (isOnline) {
            statusColor = 'bg-slate-50 border-slate-200';
            statusDot = 'bg-slate-400';
            statusLabel = 'Detenido';
          }

          return (
            <div 
              key={v.id} 
              onClick={() => {
                if (onSelectVehicle) onSelectVehicle(v.id);
                if (typeof window !== 'undefined' && window.innerWidth < 768 && onToggleCollapse) {
                  onToggleCollapse();
                }
              }}
              className={`p-3 rounded-lg border ${statusColor} transition-all hover:shadow-md cursor-pointer group`}
            >
              <div className="flex justify-between items-start mb-2">
                <div>
                  <h3 className="font-bold text-slate-800 flex items-center gap-2">
                    {v.placa}
                    <span className={`w-2 h-2 rounded-full ${statusDot}`} title={statusLabel}></span>
                  </h3>
                  <p className="text-xs text-slate-500">{v.conductor?.nombre || 'Sin conductor asignado'}</p>
                  {hasValidPosition(u) && (
                    <p className="text-[11px] text-slate-600 font-medium flex items-start gap-1 mt-1 leading-snug">
                      <MapPin size={12} className="text-sky-600 flex-shrink-0 mt-0.5" />
                      <span className="line-clamp-2">{addresses[v.id] || 'Ubicando avenida / calle...'}</span>
                    </p>
                  )}
                  {showEmpresaFilter && v.empresa_nombre && (
                    <p className="text-[10px] text-slate-400 flex items-center gap-1 mt-0.5">
                      <Building2 size={10} /> {v.empresa_nombre}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <span className={`text-[10px] font-semibold ${isSabotage || isMotorBlocked ? 'text-rose-700 font-bold' : (isSpeeding ? 'text-amber-700 font-bold' : (isIgnitionOn ? 'text-emerald-700 font-bold' : 'text-slate-400'))}`}>
                    {statusLabel}
                  </span>
                  {isPanic && <AlertCircle size={16} className="text-red-500 animate-bounce" />}
                  {isSabotage && !isPanic && <span className="text-xs">🔌</span>}
                  {isMotorBlocked && !isPanic && !isSabotage && <Lock size={12} className="text-rose-600" />}
                  {isSpeeding && !isPanic && !isSabotage && !isMotorBlocked && <span className="text-xs">⚡</span>}
                </div>
              </div>

              {isMotorBlocked && (
                <div className="mb-2 px-2 py-1 rounded-md bg-rose-100/80 border border-rose-200 text-[10px] font-bold text-rose-800 flex items-center gap-1">
                  <Lock size={10} className="flex-shrink-0" />
                  <span className="truncate">
                    {v.motor_cortado_por ? `Apagado por ${v.motor_cortado_por}` : 'Apagado remotamente'} · Esperando desbloqueo
                  </span>
                </div>
              )}
              
              <div className="grid grid-cols-2 gap-2 mt-3 text-sm">
                <div className={`p-2 rounded flex flex-col items-center shadow-sm ${isSpeeding ? 'bg-amber-100/70 border border-amber-300' : 'bg-white'}`}>
                  <span className="text-[11px] text-slate-400 mb-0.5">Velocidad</span>
                  <span className={`font-bold ${isSpeeding ? 'text-amber-800 text-sm' : 'text-slate-700'}`}>
                    {liveSpeed} km/h
                  </span>
                  {isSpeeding && (
                    <span className="text-[9px] font-bold text-red-600 bg-red-100 px-1 rounded mt-0.5">
                      Lím: {vehSpeedLimit}k
                    </span>
                  )}
                </div>
                <div className={`p-2 rounded flex flex-col items-center justify-center shadow-sm ${
                  isMotorBlocked
                    ? 'bg-rose-50 border border-rose-300'
                    : isIgnitionOn
                    ? 'bg-emerald-50 border border-emerald-200'
                    : 'bg-white'
                }`}>
                  {isMotorBlocked ? (
                    <div className="flex flex-col items-center leading-tight">
                      <div className="flex items-center gap-1 text-rose-700 font-extrabold text-xs">
                        <Lock size={13} className="text-rose-600" /> Bloqueado
                      </div>
                      <span className="text-[9px] font-semibold text-rose-600/90 mt-0.5">
                        {isIgnitionOn ? 'Llave ON' : 'Sin arranque'}
                      </span>
                    </div>
                  ) : isIgnitionOn ? (
                    <div className="flex items-center gap-1 text-emerald-600 font-bold text-xs">
                      <Power size={14} className="text-emerald-600" /> Motor ON
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 text-slate-400 font-medium text-xs">
                      <PowerOff size={14} /> Motor OFF
                    </div>
                  )}
                </div>
              </div>

              {u && (
                <div className="mt-2 pt-2 border-t border-slate-200/60 flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-1">
                    <span className="text-slate-400 font-medium">Vehículo:</span>
                    {isSabotage ? (
                      <span className="font-bold text-rose-700 bg-rose-100/80 px-1.5 py-0.5 rounded border border-rose-200">
                        ⚠️ {u.bateria_ext !== null && u.bateria_ext !== undefined ? `${u.bateria_ext}V` : '0V'}
                      </span>
                    ) : (
                      <span className="font-semibold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded">
                        ⚡ {u.bateria_ext !== null && u.bateria_ext !== undefined ? `${u.bateria_ext}V` : '—'}
                      </span>
                    )}
                  </div>
                  
                  <div className="flex items-center gap-1" title="Batería interna de respaldo del GPS">
                    <span className="text-slate-400 font-medium">GPS:</span>
                    <span className={`font-bold px-1.5 py-0.5 rounded flex items-center gap-1 ${
                      (u.bateria_porcentaje ?? 88) > 20 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-red-50 text-red-700 border border-red-200'
                    }`}>
                      🔋 {u.bateria_porcentaje !== null && u.bateria_porcentaje !== undefined ? `${u.bateria_porcentaje}%` : '88%'}
                    </span>
                  </div>
                </div>
              )}

              {/* BOTÓN EXCLUSIVO MÓVIL: LLEGAR HASTA EL VEHÍCULO DESDE LA LISTA */}
              {isMobileApp && u && onStartRouteToVehicle && (
                <div className="md:hidden mt-2 pt-2 border-t border-slate-200/70">
                  {routeTargetVehicleId === v.id ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onStopRoute) onStopRoute();
                      }}
                      className="w-full py-1.5 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                    >
                      <X size={13} />
                      <span>Cerrar ruta al vehículo</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onStartRouteToVehicle(v.id);
                        if (onToggleCollapse) onToggleCollapse();
                      }}
                      className="w-full py-1.5 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95"
                    >
                      <Compass size={13} />
                      <span>Llegar hasta el vehículo</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="text-center p-6 text-slate-400 text-sm space-y-2.5">
            {loading ? (
              <div className="flex flex-col items-center gap-2 text-slate-500">
                <RefreshCw size={20} className="animate-spin text-indigo-600" />
                <span className="text-xs font-semibold">Sincronizando unidades de la flota...</span>
              </div>
            ) : (
              <>
                <p>No se encontraron vehículos.</p>
                {onRefresh && (
                  <button
                    type="button"
                    onClick={onRefresh}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                  >
                    <RefreshCw size={13} />
                    <span>Actualizar flota</span>
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  </>
);
}
