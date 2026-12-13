import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import {
  Users, Plus, Edit2, Shield, User, ToggleLeft, ToggleRight,
  AlertCircle, X, Check, Building2, Search, Globe, Lock,
  CheckCircle2, AlertTriangle, RefreshCw, ExternalLink, Car
} from 'lucide-react';
import { API_BASE_URL as API } from '../config';
import { useLiveSync } from '../utils/liveSync';

const PROTECTED_SUPERADMINS = [
  'cristhianllanque65@gmail.com',
  'industriascopai@gmail.com'
];

const ROLE_INFO = {
  superadmin: {
    label: 'Superadmin Global',
    sublabel: 'Dueño • Control total de empresas y sistema',
    badgeClass: 'bg-purple-100 text-purple-800 border border-purple-200',
  },
  distribuidor: {
    label: 'Socio Distribuidor',
    sublabel: 'SaaS B2B • Gestiona su propio stock GPS y clientes',
    badgeClass: 'bg-sky-100 text-sky-800 border border-sky-200',
  },
  admin: {
    label: 'Gerente de Empresa',
    sublabel: 'Administra vehículos, conductores y reportes de su flota',
    badgeClass: 'bg-blue-100 text-blue-800 border border-blue-200',
  },
  operador: {
    label: 'Operador de Monitoreo',
    sublabel: 'Monitoreo GPS en vivo, historial y atención de alertas',
    badgeClass: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
  },
  propietario: {
    label: 'Propietario de Unidad',
    sublabel: 'Ve y controla exclusivamente su(s) vehículo(s) asignado(s)',
    badgeClass: 'bg-teal-100 text-teal-800 border border-teal-200',
  },
};

const emptyForm = {
  nombre: '',
  email: '',
  password: '',
  rol: 'admin',
  empresa_id: '',
  es_global: false,
  vehiculo_ids: [],
};

export default function UsersPage() {
  const [usuarios, setUsuarios] = useState([]);
  const [empresas, setEmpresas] = useState([]);
  const [vehiculosList, setVehiculosList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editingOriginalEmail, setEditingOriginalEmail] = useState('');
  const [form, setForm] = useState({ ...emptyForm });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Filtros de gestión en tabla
  const [searchTerm, setSearchTerm] = useState('');
  const [filterEmpresa, setFilterEmpresa] = useState('all');
  const [filterRol, setFilterRol] = useState('all');

  // Estado de verificación de correo (verificación limpia al salir del campo o al pulsar Verificar)
  const [emailCheck, setEmailCheck] = useState(null);
  const [checkingEmail, setCheckingEmail] = useState(false);
  const [emailConfirmed, setEmailConfirmed] = useState(false);
  const [vehiculoSearch, setVehiculoSearch] = useState('');

  const token = localStorage.getItem('token');
  const headers = { Authorization: `Bearer ${token}` };

  const currentUser = JSON.parse(localStorage.getItem('usuario') || '{}');
  const isSuperadmin = currentUser.rol === 'superadmin';
  const isDistribuidor = currentUser.rol === 'distribuidor';
  const isMultiClient = isSuperadmin || isDistribuidor;
  const isAdmin = currentUser.rol === 'admin' || isMultiClient;

  const fetchData = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const requests = [
        axios.get(`${API}/api/usuarios/`, { headers }),
        axios.get(`${API}/api/vehiculos/`, { headers }),
      ];
      if (isSuperadmin) {
        requests.push(axios.get(`${API}/api/empresas/`, { headers }));
      } else if (isDistribuidor) {
        requests.push(axios.get(`${API}/api/empresas/`, { headers, params: { tipo: 'particular' } }));
      }
      const [usrRes, vehRes, empRes] = await Promise.all(requests);
      setUsuarios(usrRes.data || []);
      setVehiculosList(vehRes.data || []);
      if (empRes) setEmpresas(empRes.data || []);
    } catch (err) {
      console.error(err);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (isAdmin) fetchData(false);
    else setLoading(false);
  }, []);

  useLiveSync(['usuarios', 'empresas', 'particulares'], () => {
    if (isAdmin) fetchData(true);
  });

  const verifyEmailAddress = async (rawEmail, excludeUserId = null, force = false) => {
    const clean = (rawEmail || '').trim().toLowerCase();
    if (!clean || !clean.includes('@') || clean.split('@')[1]?.indexOf('.') === -1) {
      setEmailCheck(null);
      setEmailConfirmed(false);
      return null;
    }

    // Evitar volver a consultar si exactamente el mismo correo ya fue verificado
    if (!force && emailCheck && emailCheck.email === clean) {
      return emailCheck;
    }

    // Si estamos editando y el correo no cambió respecto al original, no requiere alerta
    if (excludeUserId && clean === editingOriginalEmail) {
      const same = {
        email: clean,
        estado: 'mismo_correo',
        en_sistema: true,
        puede_usar: true,
        requiere_confirmacion: false,
        mensaje: 'Correo actual de este usuario.'
      };
      setEmailCheck(same);
      setEmailConfirmed(true);
      return same;
    }

    try {
      setCheckingEmail(true);
      const params = { email: clean };
      if (excludeUserId) params.exclude_id = excludeUserId;
      const res = await axios.get(`${API}/api/usuarios/verificar-email`, { headers, params });
      setEmailCheck(res.data);
      if (res.data.puede_usar && !res.data.requiere_confirmacion) {
        setEmailConfirmed(true);
      } else {
        setEmailConfirmed(false);
      }
      return res.data;
    } catch (err) {
      console.error('Error al verificar correo:', err);
      return null;
    } finally {
      setCheckingEmail(false);
    }
  };

  const handleEmailChange = (newEmail) => {
    setForm(prev => ({ ...prev, email: newEmail }));
    setEmailConfirmed(false);
    setError('');
    const clean = (newEmail || '').trim().toLowerCase();
    if (!clean || (emailCheck && emailCheck.email !== clean)) {
      setEmailCheck(null);
    }
  };

  const openCreate = () => {
    setEditingId(null);
    setEditingOriginalEmail('');
    setEmailCheck(null);
    setEmailConfirmed(false);
    setVehiculoSearch('');
    const defaultEmpresaId = isMultiClient
      ? (empresas[0]?.id ? String(empresas[0].id) : '')
      : String(currentUser.empresa_id || '');
    setForm({
      nombre: '',
      email: '',
      password: '',
      rol: isMultiClient ? 'admin' : 'propietario',
      empresa_id: defaultEmpresaId,
      es_global: false,
      vehiculo_ids: [],
    });
    setError('');
    setShowModal(true);
  };

  const openEdit = (u) => {
    setEditingId(u.id);
    setEditingOriginalEmail((u.email || '').toLowerCase());
    setEmailCheck(null);
    setEmailConfirmed(true);
    setVehiculoSearch('');
    setForm({
      nombre: u.nombre,
      email: u.email,
      password: '',
      rol: u.rol,
      empresa_id: u.empresa_id ? String(u.empresa_id) : '',
      es_global: u.rol === 'superadmin',
      vehiculo_ids: Array.isArray(u.vehiculo_ids) ? u.vehiculo_ids.map(Number) : [],
    });
    setError('');
    setShowModal(true);
  };

  const handleSave = async () => {
    if (!form.nombre.trim() || !form.email.trim() || !form.rol) {
      setError('Nombre, correo electrónico y rol son obligatorios.');
      return;
    }
    if (!editingId && !form.password) {
      setError('La contraseña es obligatoria para crear un nuevo usuario.');
      return;
    }

    // Validar que todo Gerente u Operador tenga una empresa asignada
    const rolFinal = (isSuperadmin && form.es_global) ? 'superadmin' : (form.rol === 'superadmin' ? 'admin' : form.rol);
    if (rolFinal !== 'superadmin' && isMultiClient && !form.empresa_id) {
      setError('Debes seleccionar a qué Empresa Cliente pertenecerá este usuario.');
      return;
    }
    if (rolFinal === 'propietario' && (!form.vehiculo_ids || form.vehiculo_ids.length === 0)) {
      setError('Debes seleccionar al menos 1 vehículo de la empresa para el Propietario de Unidad.');
      return;
    }

    // Verificar estado del correo antes de guardar
    let currentCheck = emailCheck;
    const cleanEmail = form.email.trim().toLowerCase();
    if (!currentCheck || currentCheck.email !== cleanEmail) {
      currentCheck = await verifyEmailAddress(cleanEmail, editingId);
    }

    if (currentCheck && !currentCheck.puede_usar) {
      setError(currentCheck.mensaje || 'Este correo ya está vinculado a otra cuenta y no puede utilizarse.');
      return;
    }

    if (currentCheck && currentCheck.requiere_confirmacion && !emailConfirmed) {
      setError('Por favor revisa el aviso de verificación del correo y confirma si deseas continuar con este correo.');
      return;
    }

    setSaving(true);
    setError('');

    try {
      const payload = {
        nombre: form.nombre.trim(),
        email: cleanEmail,
        rol: rolFinal,
        empresa_id: rolFinal === 'superadmin' ? null : (form.empresa_id ? parseInt(form.empresa_id, 10) : null),
        vehiculo_ids: rolFinal === 'propietario' ? (form.vehiculo_ids || []).map(Number) : [],
      };
      if (form.password) {
        payload.password = form.password;
      }

      if (editingId) {
        const res = await axios.put(`${API}/api/usuarios/${editingId}`, payload, { headers });
        if (Number(editingId) === Number(currentUser.id) && res.data) {
          localStorage.setItem('usuario', JSON.stringify(res.data));
        }
      } else {
        await axios.post(`${API}/api/usuarios/`, payload, { headers });
      }
      setShowModal(false);
      fetchData();
    } catch (err) {
      setError(err.response?.data?.detail || 'Error al guardar usuario');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEstado = async (id) => {
    try {
      await axios.put(`${API}/api/usuarios/${id}/toggle-estado`, {}, { headers });
      fetchData();
    } catch (err) {
      alert(err.response?.data?.detail || 'Error al cambiar estado');
    }
  };

  if (!isAdmin) {
    return (
      <div className="p-6 text-center text-slate-500 mt-20">
        <Shield size={48} className="mx-auto mb-4 opacity-50" />
        <h2 className="text-xl font-bold">Acceso Denegado</h2>
        <p>No tienes los permisos necesarios para ver esta página.</p>
      </div>
    );
  }

  const filteredUsuarios = usuarios.filter(u => {
    const q = searchTerm.toLowerCase();
    const matchText =
      u.nombre?.toLowerCase().includes(q) ||
      u.email?.toLowerCase().includes(q) ||
      (u.empresa_nombre || 'Copai Central').toLowerCase().includes(q) ||
      (u.vehiculos_asignados || []).some(
        v => v.placa?.toLowerCase().includes(q) || v.padron?.toLowerCase().includes(q)
      );

    const matchEmpresa =
      filterEmpresa === 'all'
        ? true
        : filterEmpresa === 'central'
        ? u.rol === 'superadmin'
        : String(u.empresa_id) === String(filterEmpresa);

    const matchRol = filterRol === 'all' ? true : u.rol === filterRol;

    return matchText && matchEmpresa && matchRol;
  });

  const totalSuperadmins = usuarios.filter(u => u.rol === 'superadmin').length;
  const totalGerentes = usuarios.filter(u => u.rol === 'admin').length;
  const totalOperadores = usuarios.filter(u => u.rol === 'operador').length;
  const totalPropietarios = usuarios.filter(u => u.rol === 'propietario').length;

  const isEditingProtectedSuperadmin =
    Boolean(editingId) && PROTECTED_SUPERADMINS.includes(editingOriginalEmail);

  return (
    <div className="p-4 sm:p-6 w-full space-y-6">
      {/* Encabezado Principal */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2.5">
            <Users size={26} className="text-indigo-600" />
            Gestión de Usuarios, Roles y Empresas
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Controla qué rol cumple cada usuario (Gerente, Operador o Propietario de Unidad) y qué vehículos puede monitorear.
          </p>
        </div>
        {isAdmin && (
          <button
            onClick={openCreate}
            className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 rounded-xl font-semibold transition-all shadow-sm cursor-pointer"
          >
            <Plus size={18} /> Crear Nuevo Usuario
          </button>
        )}
      </div>

      {/* Tarjetas Resumen por Rol */}
      {isSuperadmin && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-purple-700">Superadmins Globales</p>
              <p className="text-2xl font-black text-slate-800 mt-0.5">{totalSuperadmins}</p>
              <p className="text-xs text-slate-500 mt-0.5">Dueños • Copai Central</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center">
              <Shield size={22} />
            </div>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-blue-700">Gerentes de Empresa</p>
              <p className="text-2xl font-black text-slate-800 mt-0.5">{totalGerentes}</p>
              <p className="text-xs text-slate-500 mt-0.5">Rol Admin • Gestionan su flota</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center">
              <Building2 size={22} />
            </div>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">Operadores de Flota</p>
              <p className="text-2xl font-black text-slate-800 mt-0.5">{totalOperadores}</p>
              <p className="text-xs text-slate-500 mt-0.5">Rol Operador • Solo monitoreo</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <User size={22} />
            </div>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-amber-700">Propietarios de Unidad</p>
              <p className="text-2xl font-black text-slate-800 mt-0.5">{totalPropietarios}</p>
              <p className="text-xs text-slate-500 mt-0.5">Acceso aislado a sus vehículos</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
              <Car size={22} />
            </div>
          </div>
        </div>
      )}

      {/* Barra de Búsqueda y Filtros por Empresa y Rol */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="relative">
          <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar por nombre, correo, empresa o placa..."
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        {isMultiClient && (
          <div>
            <select
              value={filterEmpresa}
              onChange={(e) => setFilterEmpresa(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="all">🏢 Todas las Empresas y Cuentas</option>
              {isSuperadmin && <option value="central">👑 Copai Central (Superadmins Globales)</option>}
              {empresas.map(emp => (
                <option key={emp.id} value={emp.id}>
                  Flota: {emp.nombre}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <select
            value={filterRol}
            onChange={(e) => setFilterRol(e.target.value)}
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="all">🛡️ Todos los Roles</option>
            {isSuperadmin && <option value="superadmin">👑 Superadmin Global (Dueño)</option>}
            <option value="admin">🏢 Gerente de Empresa (Admin)</option>
            <option value="operador">🖥️ Operador de Monitoreo</option>
            <option value="propietario">🚗 Propietario de Unidad</option>
          </select>
        </div>
      </div>

      {!isMultiClient && (
        <div className="p-3.5 bg-indigo-50/80 border border-indigo-100 text-indigo-900 rounded-xl text-xs flex items-center gap-2.5 shadow-sm">
          <Shield size={18} className="text-indigo-600 flex-shrink-0" />
          <span>
            <strong>Directorio de Usuarios de tu Empresa:</strong> Visualiza los usuarios asignados a tu flota.
          </span>
        </div>
      )}

      {/* Tabla Detallada de Usuarios */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="text-left px-4 py-3 font-semibold text-slate-600">Usuario</th>
                <th className="text-left px-4 py-3 font-semibold text-slate-600">Correo de Acceso</th>
                <th className="text-left px-4 py-3 font-semibold text-slate-600">Empresa Asignada & Portal</th>
                <th className="text-left px-4 py-3 font-semibold text-slate-600">Rol y Permisos</th>
                <th className="text-left px-4 py-3 font-semibold text-slate-600">Estado</th>
                {isAdmin && (
                  <th className="text-right px-4 py-3 font-semibold text-slate-600">Acciones</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={isAdmin ? "6" : "5"} className="text-center py-12 text-slate-400">
                    <RefreshCw size={28} className="mx-auto mb-2 animate-spin text-indigo-500" />
                    <p>Cargando directorio de usuarios...</p>
                  </td>
                </tr>
              ) : filteredUsuarios.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? "6" : "5"} className="text-center py-12 text-slate-400">
                    <User size={40} className="mx-auto mb-3 opacity-30" />
                    <p className="font-medium">No se encontraron usuarios con este filtro</p>
                  </td>
                </tr>
              ) : filteredUsuarios.map(u => {
                const isProtectedOwner = PROTECTED_SUPERADMINS.includes((u.email || '').toLowerCase());
                const roleMeta = ROLE_INFO[u.rol] || ROLE_INFO.operador;
                const isParticular = u.empresa_tipo === 'particular';

                return (
                  <tr key={u.id} className="hover:bg-slate-50/90 transition-colors">
                    <td className="px-4 py-3.5">
                      <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                        <span>{u.nombre}</span>
                        {isProtectedOwner && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full" title="Cuenta Principal del Dueño de Copai">
                            <Lock size={10} /> Principal
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 font-mono text-xs text-slate-700">
                      {u.email}
                    </td>

                    <td className="px-4 py-3.5">
                      {u.rol === 'superadmin' ? (
                        <div className="flex flex-col">
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-purple-800 bg-purple-50 border border-purple-200 px-2.5 py-1 rounded-lg w-fit">
                            <Shield size={12} className="text-purple-600" />
                            Copai Central (Global)
                          </span>
                          <span className="text-[11px] text-slate-400 font-mono mt-0.5">
                            industriascopai.com
                          </span>
                        </div>
                      ) : (
                        <div className="flex flex-col">
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-lg w-fit">
                            <Building2 size={12} className="text-indigo-600" />
                            {u.empresa_nombre || 'Sin empresa'}
                          </span>
                          {u.empresa_slug && !isParticular && (
                            <a
                              href={`https://${u.empresa_slug}.industriascopai.com`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-indigo-600 hover:underline font-mono mt-0.5"
                            >
                              <Globe size={10} />
                              {u.empresa_slug}.industriascopai.com
                              <ExternalLink size={9} />
                            </a>
                          )}
                          {isParticular && (
                            <span className="text-[11px] text-teal-600 font-medium mt-0.5">
                              🚗 Cuenta Cliente Particular
                            </span>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3.5">
                      <div className="flex flex-col">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-full w-fit ${roleMeta.badgeClass}`}>
                          {u.rol === 'superadmin' || u.rol === 'admin' ? <Shield size={12} /> : <User size={12} />}
                          <span>{isParticular && u.rol === 'admin' ? 'Cliente Particular' : roleMeta.label}</span>
                        </span>
                        <span className="text-[11px] text-slate-400 mt-0.5">
                          {isParticular && u.rol === 'admin' ? 'Monitoreo exclusivo de su vehículo' : roleMeta.sublabel}
                        </span>
                        {u.rol === 'propietario' && Array.isArray(u.vehiculos_asignados) && u.vehiculos_asignados.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {u.vehiculos_asignados.map((v) => (
                              <span
                                key={v.id}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-bold font-mono"
                              >
                                <Car size={10} />
                                {v.placa}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3.5">
                      {u.activo ? (
                        <span className="text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                          Activo
                        </span>
                      ) : (
                        <span className="text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200 px-2.5 py-0.5 rounded-full">
                          Inactivo
                        </span>
                      )}
                    </td>

                    {isAdmin && (
                      <td className="px-4 py-3.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {(isMultiClient || u.rol !== 'superadmin') && (
                            <button
                              onClick={() => openEdit(u)}
                              className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
                              title="Editar Usuario"
                            >
                              <Edit2 size={16} />
                            </button>
                          )}
                          {u.rol !== 'superadmin' && u.id !== currentUser.id && (isMultiClient || u.rol !== 'admin') ? (
                            <button
                              onClick={() => handleToggleEstado(u.id)}
                              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${u.activo ? 'text-emerald-600 hover:bg-emerald-50' : 'text-slate-400 hover:text-red-500 hover:bg-red-50'}`}
                              title={u.activo ? 'Desactivar acceso' : 'Activar acceso'}
                            >
                              {u.activo ? <ToggleRight size={19} /> : <ToggleLeft size={19} />}
                            </button>
                          ) : (
                            <span className="p-1.5 text-slate-300 cursor-not-allowed" title="Cuenta protegida">
                              <Lock size={15} />
                            </span>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Horizontal: Crear / Editar Usuario */}
      {showModal && (() => {
        const isPropietarioMode = !form.es_global && form.rol === 'propietario';
        const targetEmpId = isMultiClient ? form.empresa_id : String(currentUser.empresa_id || '');
        const companyVehicles = vehiculosList.filter(
          (v) => v.activo !== false && String(v.empresa_id) === String(targetEmpId)
        );
        const qVeh = vehiculoSearch.trim().toLowerCase();
        const filteredCompanyVehicles = companyVehicles.filter((v) => {
          if (!qVeh) return true;
          return (
            (v.placa || '').toLowerCase().includes(qVeh) ||
            (v.padron || '').toLowerCase().includes(qVeh) ||
            (v.marca || '').toLowerCase().includes(qVeh) ||
            (v.modelo || '').toLowerCase().includes(qVeh)
          );
        });
        const selectedSet = new Set((form.vehiculo_ids || []).map(Number));
        const toggleVeh = (vid) => {
          setForm((prev) => {
            const curr = new Set((prev.vehiculo_ids || []).map(Number));
            if (curr.has(vid)) curr.delete(vid);
            else curr.add(vid);
            return { ...prev, vehiculo_ids: Array.from(curr) };
          });
        };

        const credentialsBlock = (
          <div className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nombre Completo *</label>
              <input
                type="text"
                name="copai_user_fullname"
                autoComplete="off"
                value={form.nombre}
                onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 transition-colors"
                placeholder="Ej: Jesús Alfredo Mamani"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-700">Correo Electrónico de Acceso *</label>
                {checkingEmail && (
                  <span className="text-[11px] text-slate-500 flex items-center gap-1">
                    <RefreshCw size={11} className="animate-spin" /> Verificando...
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="email"
                  name="copai_new_account_email"
                  autoComplete="off"
                  readOnly={!editingId && !form.email}
                  onFocus={(e) => e.target.removeAttribute('readonly')}
                  value={form.email}
                  disabled={isEditingProtectedSuperadmin}
                  onChange={(e) => handleEmailChange(e.target.value)}
                  onBlur={() => verifyEmailAddress(form.email, editingId)}
                  className={`w-full px-3 py-2 border rounded-lg text-sm placeholder:text-slate-400 focus:outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 transition-colors ${
                    isEditingProtectedSuperadmin
                      ? 'bg-slate-100 text-slate-500 cursor-not-allowed border-slate-200'
                      : 'bg-white text-slate-800 border-slate-300'
                  }`}
                  placeholder="ejemplo.usuario@gmail.com"
                />
                {!isEditingProtectedSuperadmin && (
                  <button
                    type="button"
                    onClick={() => verifyEmailAddress(form.email, editingId, true)}
                    disabled={checkingEmail || !form.email}
                    className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg border border-slate-200 whitespace-nowrap cursor-pointer disabled:opacity-40 transition-colors"
                  >
                    Verificar
                  </button>
                )}
              </div>

              {/* Feedback compacto de 1 línea */}
              {emailCheck && emailCheck.estado !== 'mismo_correo' && (
                <div className="mt-1.5">
                  {!emailCheck.puede_usar && (
                    <p className="text-xs text-red-600 flex items-center gap-1.5 font-medium">
                      <AlertCircle size={13} className="shrink-0" />
                      <span>{emailCheck.mensaje}</span>
                    </p>
                  )}

                  {emailCheck.puede_usar && emailCheck.requiere_confirmacion && !emailConfirmed && (
                    <div className="flex items-center justify-between gap-2 px-2.5 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                      <span className="flex items-center gap-1.5">
                        <AlertTriangle size={13} className="text-amber-600 shrink-0" />
                        <span>{emailCheck.mensaje}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setEmailConfirmed(true)}
                        className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white font-semibold text-[11px] rounded-md shrink-0 cursor-pointer"
                      >
                        Usar igual
                      </button>
                    </div>
                  )}

                  {emailCheck.puede_usar && (emailConfirmed || !emailCheck.requiere_confirmacion) && (
                    <p className="text-xs text-emerald-700 flex items-center gap-1.5 font-medium">
                      <CheckCircle2 size={13} className="text-emerald-600 shrink-0" />
                      <span>Correo disponible.</span>
                    </p>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Contraseña {editingId ? '(Opcional)' : '*'}
              </label>
              <input
                type="password"
                name="copai_new_account_secret"
                autoComplete="new-password"
                readOnly={!form.password}
                onFocus={(e) => e.target.removeAttribute('readonly')}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 transition-colors"
                placeholder={editingId ? 'Dejar vacío para mantener la actual' : 'Mínimo 6 caracteres'}
              />
            </div>
          </div>
        );

        const roleAndScopeBlock = (
          <div className="space-y-3.5">
            {isSuperadmin && !editingId && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Tipo de cuenta</label>
                <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setForm(prev => ({
                      ...prev,
                      es_global: false,
                      rol: prev.rol === 'superadmin' ? 'admin' : prev.rol,
                      empresa_id: prev.empresa_id || (empresas[0]?.id ? String(empresas[0].id) : '')
                    }))}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      !form.es_global
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Building2 size={14} />
                    Empresa Cliente
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm(prev => ({
                      ...prev,
                      es_global: true,
                      rol: 'superadmin',
                      empresa_id: '',
                      vehiculo_ids: []
                    }))}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      form.es_global
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Shield size={14} />
                    Copai Central
                  </button>
                </div>
              </div>
            )}

            {form.es_global && editingId && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 space-y-1">
                <div className="font-semibold flex items-center gap-1.5 text-slate-900">
                  <Lock size={13} /> Cuenta Principal del Sistema
                </div>
                <p className="text-slate-500 leading-relaxed">
                  Administra toda la plataforma. Para crear usuarios de una empresa usa <strong>Crear Nuevo Usuario</strong>.
                </p>
              </div>
            )}

            {!form.es_global && (
              <>
                {isMultiClient && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Empresa Asignada *</label>
                    <select
                      value={form.empresa_id || ''}
                      onChange={(e) => {
                        setVehiculoSearch('');
                        setForm({ ...form, empresa_id: e.target.value, vehiculo_ids: [] });
                      }}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm font-medium text-slate-800 focus:outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                    >
                      <option value="">-- Seleccionar Empresa --</option>
                      {empresas.map(emp => (
                        <option key={emp.id} value={emp.id}>
                          {emp.nombre}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Rol dentro de la Empresa *</label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: 'admin', label: 'Gerente', desc: 'Administra flota', Icon: Shield },
                      { id: 'operador', label: 'Operador', desc: 'Monitorea todo', Icon: User },
                      { id: 'propietario', label: 'Propietario', desc: 'Solo sus carros', Icon: Car },
                    ].map(({ id, label, desc, Icon }) => {
                      const active = form.rol === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setForm(prev => ({
                            ...prev,
                            rol: id,
                            vehiculo_ids: id === 'propietario' ? prev.vehiculo_ids : []
                          }))}
                          className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                            active
                              ? 'bg-slate-900 border-slate-900 text-white shadow-xs'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-xs font-bold">
                            <Icon size={13} className={active ? 'text-white' : 'text-slate-500'} />
                            <span>{label}</span>
                          </div>
                          <p className={`text-[10px] mt-0.5 ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                            {desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        );

        return (
          <div className="fixed inset-0 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <form
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                handleSave();
              }}
              className={`bg-white rounded-2xl shadow-2xl border border-slate-200 w-full ${
                isPropietarioMode ? 'max-w-4xl' : 'max-w-3xl'
              } max-h-[90vh] flex flex-col overflow-hidden`}
            >
              {/* Encabezado limpio */}
              <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-white">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    {editingId ? 'Editar Usuario' : 'Crear Nuevo Usuario'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Configura el rol, credenciales de acceso y unidades asignadas.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer transition-colors"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Cuerpo Horizontal de 2 Columnas */}
              <div className="p-6 overflow-y-auto space-y-4">
                {error && (
                  <div className="flex items-center gap-2 px-3.5 py-2.5 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs font-medium">
                    <AlertCircle size={15} className="shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                {isPropietarioMode ? (
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
                    {/* Columna Izquierda: Empresa, Rol y Credenciales */}
                    <div className="md:col-span-7 space-y-4">
                      {roleAndScopeBlock}
                      <div className="border-t border-slate-200/80 pt-4">
                        {credentialsBlock}
                      </div>
                    </div>

                    {/* Columna Derecha: Panel de Selección Rápida de Vehículos con Buscador */}
                    <div className="md:col-span-5 bg-slate-50/80 border border-slate-200 rounded-xl p-4 flex flex-col h-full">
                      <div className="flex items-center justify-between gap-2 mb-2.5">
                        <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <Car size={14} className="text-slate-600" />
                          Vehículos Asignados *
                        </label>
                        <span className="text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 px-2 py-0.5 rounded-full">
                          {selectedSet.size} {selectedSet.size === 1 ? 'unidad' : 'unidades'}
                        </span>
                      </div>

                      {!targetEmpId ? (
                        <p className="text-xs text-slate-500 bg-white p-3 rounded-lg border border-slate-200">
                          Selecciona primero una empresa para listar sus vehículos.
                        </p>
                      ) : companyVehicles.length === 0 ? (
                        <p className="text-xs text-slate-600 bg-white p-3 rounded-lg border border-slate-200">
                          Esta empresa no tiene vehículos activos registrados.
                        </p>
                      ) : (
                        <>
                          {/* Buscador rápido de placa / padrón / marca */}
                          <div className="relative mb-2.5">
                            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                            <input
                              type="text"
                              value={vehiculoSearch}
                              onChange={(e) => setVehiculoSearch(e.target.value)}
                              placeholder="Buscar placa, padrón o marca..."
                              className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-slate-900"
                            />
                          </div>

                          <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
                            {filteredCompanyVehicles.length === 0 ? (
                              <p className="text-xs text-slate-400 text-center py-6">
                                Sin coincidencias para &quot;{vehiculoSearch}&quot;
                              </p>
                            ) : (
                              filteredCompanyVehicles.map((v) => {
                                const checked = selectedSet.has(Number(v.id));
                                return (
                                  <button
                                    key={v.id}
                                    type="button"
                                    onClick={() => toggleVeh(Number(v.id))}
                                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg border text-left transition-all cursor-pointer ${
                                      checked
                                        ? 'bg-white border-slate-900 ring-1 ring-slate-900/15'
                                        : 'bg-white border-slate-200 hover:border-slate-300'
                                    }`}
                                  >
                                    <span className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors ${
                                      checked ? 'bg-slate-900 border-slate-900 text-white' : 'border-slate-300 bg-white'
                                    }`}>
                                      {checked && <Check size={11} />}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-bold font-mono text-slate-900 truncate">{v.placa}</p>
                                      <p className="text-[11px] text-slate-500 truncate">
                                        {[v.marca, v.modelo, v.padron && v.padron !== 'S/N' ? `Pad. ${v.padron}` : ''].filter(Boolean).join(' · ') || 'Unidad de flota'}
                                      </p>
                                    </div>
                                  </button>
                                );
                              })
                            )}
                          </div>
                        </>
                      )}

                      <p className="text-[11px] text-slate-500 mt-3 leading-relaxed border-t border-slate-200/70 pt-2.5">
                        Solo verá las unidades marcadas. Si apaga o desbloquea motor se notificará a Central, Gerente y Operadores.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
                    {/* Columna Izquierda: Ámbito, Empresa y Rol */}
                    <div className="bg-slate-50/70 border border-slate-200/90 rounded-xl p-4">
                      {roleAndScopeBlock}
                    </div>

                    {/* Columna Derecha: Datos de Acceso */}
                    <div>
                      {credentialsBlock}
                    </div>
                  </div>
                )}
              </div>

              {/* Pie de Modal */}
              <div className="flex items-center justify-end gap-2.5 px-6 py-3.5 border-t border-slate-200 bg-slate-50/60">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg cursor-pointer transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving || (emailCheck && !emailCheck.puede_usar)}
                  className="flex items-center gap-1.5 px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg disabled:opacity-45 cursor-pointer transition-colors shadow-xs"
                >
                  <Check size={15} />
                  {saving ? 'Guardando...' : editingId ? 'Guardar Cambios' : 'Crear Usuario'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
}
