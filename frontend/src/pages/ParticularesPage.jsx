import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { 
  User, Car, Shield, Phone, Mail, Plus, Search, Edit2, Trash2, Key, 
  Check, X, AlertTriangle, ExternalLink, Battery, Radio, Gauge, MapPin,
  Sparkles, CheckCircle2, UserCheck, ShieldCheck, RefreshCw, RotateCcw, Archive, AlertCircle
} from 'lucide-react';
import { API_BASE_URL } from '../config';
import { useLiveSync } from '../utils/liveSync';
import {
  SuscripcionCardBar,
  SuscripcionSelectorForm,
  SuscripcionModal,
  calcularFechaPorPlan
} from '../components/SuscripcionControl';

const TIPOS_VEHICULO = [
  { value: 'sedan', label: 'Auto Sedán / Particular' },
  { value: 'camioneta', label: 'Camioneta / SUV' },
  { value: 'minivan', label: 'Minivan / Familiar' },
  { value: 'otro', label: 'Moto / Otro Vehículo' },
];

const emptyForm = {
  nombre: '',
  documento: '',
  telefono: '',
  email: '',
  password: '',
  limite_velocidad: 90,
  plan_servicio: 'mensual',
  fecha_vencimiento: calcularFechaPorPlan('mensual'),
  corte_automatico: true,
  placa: '',
  marca: '',
  modelo: '',
  color: '',
  tipo_vehiculo: 'sedan',
  anio: new Date().getFullYear(),
  dispositivo_id: '',
  imei: ''
};

function GpsModelField({ imei, value, onChange }) {
  if (!imei.trim()) return null;
  return (
    <label className="mt-2 block text-xs font-semibold text-slate-700">
      Modelo Teltonika (si el IMEI es nuevo)
      <input value={value} onChange={(event) => onChange(event.target.value)} maxLength={50}
        placeholder="FMC130, FMC920, FMC150…"
        className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs" />
    </label>
  );
}

export default function ParticularesPage() {
  const navigate = useNavigate();
  const [clientes, setClientes] = useState([]);
  const [dispositivosDisp, setDispositivosDisp] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [verBajas, setVerBajas] = useState(false);
  
  // Modal states
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [form, setForm] = useState({ ...emptyForm });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successData, setSuccessData] = useState(null);
  const [suscripcionModalCliente, setSuscripcionModalCliente] = useState(null);
  const [toastMsg, setToastMsg] = useState('');
  const [archivingVehicle, setArchivingVehicle] = useState(false);

  // Modal para agregar 2do, 3er, 5to vehículo a un mismo Cliente Particular
  const [addVehClient, setAddVehClient] = useState(null);
  const [addVehForm, setAddVehForm] = useState({
    placa: '',
    marca: '',
    modelo: '',
    color: '',
    tipo_vehiculo: 'camioneta',
    dispositivo_id: '',
    imei: ''
  });
  const [savingAddVeh, setSavingAddVeh] = useState(false);
  const [addVehError, setAddVehError] = useState('');

  // Modal para editar un vehículo existente y su GPS / IMEI en Cliente Particular
  const [editVehContext, setEditVehContext] = useState(null); // { cliente, vehiculo }
  const [editVehForm, setEditVehForm] = useState({
    placa: '',
    marca: '',
    modelo: '',
    color: '',
    tipo_vehiculo: 'sedan',
    gps_mode: 'imei', // 'imei' | 'stock' | 'unlink'
    dispositivo_id: '',
    imei: ''
  });
  const [savingEditVeh, setSavingEditVeh] = useState(false);
  const [editVehError, setEditVehError] = useState('');

  // Modal para agregar 2do o 3er usuario familiar a un Cliente Particular (máx. 3)
  const [addUserClient, setAddUserClient] = useState(null);
  const [addUserForm, setAddUserForm] = useState({
    nombre: '',
    email: '',
    password: ''
  });
  const [savingAddUser, setSavingAddUser] = useState(false);
  const [addUserError, setAddUserError] = useState('');
  const [addUserEmailCheck, setAddUserEmailCheck] = useState(null);
  const [checkingAddUserEmail, setCheckingAddUserEmail] = useState(false);
  const [addUserEmailConfirmed, setAddUserEmailConfirmed] = useState(false);
  const addUserEmailDebounceRef = useRef(null);

  // Verificación de correo para Cliente Particular
  const [emailCheck, setEmailCheck] = useState(null);
  const [checkingEmail, setCheckingEmail] = useState(false);
  const [emailConfirmed, setEmailConfirmed] = useState(false);
  const emailDebounceRef = useRef(null);

  const token = localStorage.getItem('token');
  const usuarioInfo = JSON.parse(localStorage.getItem('usuario') || '{}') || {};
  const isOnlySuperAdmin = usuarioInfo?.rol === 'superadmin';
  const isDistribuidor = usuarioInfo?.rol === 'distribuidor';
  const isSuperAdmin = isOnlySuperAdmin || isDistribuidor;
  const [scopeFilter, setScopeFilter] = useState(isOnlySuperAdmin ? 'copai' : '');
  const headers = { Authorization: `Bearer ${token}` };

  const verifyParticularEmail = async (rawEmail, force = false) => {
    const clean = (rawEmail || '').trim().toLowerCase();
    if (!clean || !clean.includes('@') || clean.split('@')[1]?.indexOf('.') === -1) {
      setEmailCheck(null);
      setEmailConfirmed(false);
      return null;
    }
    if (!force && emailCheck && emailCheck.email === clean) {
      return emailCheck;
    }
    try {
      setCheckingEmail(true);
      const res = await axios.get(`${API_BASE_URL}/api/usuarios/verificar-email`, {
        headers,
        params: { email: clean }
      });
      setEmailCheck(res.data);
      setEmailConfirmed(Boolean(res.data.puede_usar && !res.data.requiere_confirmacion));
      return res.data;
    } catch (err) {
      console.error("Error verificando correo:", err);
      return null;
    } finally {
      setCheckingEmail(false);
    }
  };

  const handleParticularEmailChange = (val) => {
    setForm(prev => ({ ...prev, email: val }));
    setEmailConfirmed(false);
    setError('');
    if (emailDebounceRef.current) clearTimeout(emailDebounceRef.current);
    const clean = (val || '').trim().toLowerCase();
    if (!clean || (emailCheck && emailCheck.email !== clean)) {
      setEmailCheck(null);
    }
  };

  const fetchData = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const partParams = { inactivos: verBajas };
      if (isOnlySuperAdmin && scopeFilter) partParams.scope = scopeFilter;
      const [resPart, resDisp] = await Promise.all([
        axios.get(`${API_BASE_URL}/api/particulares/`, { headers, params: partParams }),
        axios.get(`${API_BASE_URL}/api/dispositivos/disponibles`, { headers })
      ]);
      setClientes(resPart.data);
      // Dispositivos disponibles del stock correspondiente (central para CopAI o stock propio para Distribuidor)
      setDispositivosDisp(Array.isArray(resDisp.data) ? resDisp.data : []);
    } catch (err) {
      console.error("Error al cargar clientes particulares", err);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    fetchData(false);
  }, [verBajas, scopeFilter]);

  useLiveSync(['particulares', 'empresas', 'vehiculos', 'dispositivos'], () => {
    fetchData(true);
  });

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const cleanEmail = form.email.trim().toLowerCase();
    let currentCheck = emailCheck;
    if (!currentCheck || currentCheck.email !== cleanEmail) {
      currentCheck = await verifyParticularEmail(cleanEmail);
    }
    if (currentCheck && !currentCheck.puede_usar) {
      setError(currentCheck.mensaje || 'Este correo ya está vinculado a otra cuenta.');
      return;
    }
    if (currentCheck && currentCheck.requiere_confirmacion && !emailConfirmed) {
      setError('Por favor revisa el aviso de verificación del correo y confirma si deseas continuar con este correo.');
      return;
    }

    setSaving(true);

    try {
      const payload = {
        nombre: form.nombre.trim(),
        documento: form.documento.trim() || null,
        telefono: form.telefono.trim() || null,
        email: form.email.trim().toLowerCase(),
        password: form.password,
        limite_velocidad: parseInt(form.limite_velocidad) || 90,
        plan_servicio: form.plan_servicio || 'mensual',
        fecha_vencimiento: form.plan_servicio === 'ilimitado' || !form.fecha_vencimiento ? null : form.fecha_vencimiento,
        corte_automatico: form.corte_automatico !== false,
        placa: form.placa.trim().toUpperCase(),
        marca: form.marca.trim() || null,
        modelo: form.modelo.trim() || null,
        color: form.color.trim() || null,
        tipo_vehiculo: form.tipo_vehiculo,
        anio: form.anio ? parseInt(form.anio) : null,
        dispositivo_id: form.dispositivo_id ? parseInt(form.dispositivo_id) : null,
        imei: form.imei.trim() || null,
        modelo_gps: form.modelo_gps?.trim() || null
      };

      const res = await axios.post(`${API_BASE_URL}/api/particulares/`, payload, { headers });
      setSuccessData({
        ...res.data,
        password: form.password
      });
      setForm({ ...emptyForm });
      fetchData();
    } catch (err) {
      console.error(err);
      setError(err.response?.data?.detail || "Error al registrar cliente particular");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id, nombre) => {
    if (!window.confirm(`¿Estás seguro de dar de baja al cliente particular ${nombre}? El GPS quedará liberado para otro vehículo.`)) {
      return;
    }
    try {
      await axios.delete(`${API_BASE_URL}/api/particulares/${id}`, { headers });
      fetchData();
    } catch (err) {
      alert(err.response?.data?.detail || "Error al dar de baja al cliente");
    }
  };

  const archiveVehicle = async (vehicle) => {
    if (archivingVehicle || !window.confirm(`¿Dar de baja el vehículo ${vehicle.placa}? Se conservarán sus recorridos y alertas.`)) return;
    setArchivingVehicle(true);
    try {
      await axios.delete(`${API_BASE_URL}/api/vehiculos/${vehicle.id}`, { headers });
      await fetchData(true);
    } catch (err) {
      alert(err.response?.data?.detail || 'No se pudo dar de baja el vehículo.');
    } finally {
      setArchivingVehicle(false);
    }
  };

  const handleReactivar = async (id, nombre) => {
    if (!window.confirm(`¿Reactivar al cliente particular ${nombre}? Recuperará su acceso, correo y placa. Deberás vincularle un GPS nuevamente.`)) {
      return;
    }
    try {
      await axios.post(`${API_BASE_URL}/api/particulares/${id}/reactivar`, {}, { headers });
      fetchData();
    } catch (err) {
      alert(err.response?.data?.detail || "Error al reactivar al cliente");
    }
  };

  const handleAddVehiculoSubmit = async (e) => {
    e.preventDefault();
    if (!addVehClient) return;
    setSavingAddVeh(true);
    setAddVehError('');
    try {
      const payload = {
        placa: addVehForm.placa.trim().toUpperCase(),
        marca: addVehForm.marca.trim() || null,
        modelo: addVehForm.modelo.trim() || null,
        color: addVehForm.color.trim() || null,
        tipo_vehiculo: addVehForm.tipo_vehiculo || 'camioneta',
        dispositivo_id: addVehForm.dispositivo_id ? parseInt(addVehForm.dispositivo_id, 10) : null,
        imei: addVehForm.imei.trim() || null,
        modelo_gps: addVehForm.modelo_gps?.trim() || null
      };
      const res = await axios.post(`${API_BASE_URL}/api/particulares/${addVehClient.id}/vehiculos`, payload, { headers });
      setToastMsg(res.data?.message || `Vehículo ${payload.placa} agregado a ${addVehClient.nombre}.`);
      setTimeout(() => setToastMsg(''), 4000);
      setAddVehClient(null);
      fetchData(true);
    } catch (err) {
      setAddVehError(err.response?.data?.detail || 'Error al agregar vehículo adicional');
    } finally {
      setSavingAddVeh(false);
    }
  };

  const openEditVehiculoModal = (cliente, vItem, disp) => {
    setEditVehContext({ cliente, vehiculo: vItem, disp });
    setEditVehForm({
      placa: vItem.placa || '',
      marca: vItem.marca || '',
      modelo: vItem.modelo || '',
      color: vItem.color || '',
      tipo_vehiculo: vItem.tipo || 'sedan',
      gps_mode: 'imei',
      dispositivo_id: '',
      imei: disp?.imei || ''
    });
    setEditVehError('');
  };

  const handleEditVehiculoSubmit = async (e) => {
    e.preventDefault();
    if (!editVehContext?.cliente || !editVehContext?.vehiculo) return;
    setSavingEditVeh(true);
    setEditVehError('');
    try {
      const payload = {
        placa: editVehForm.placa.trim().toUpperCase(),
        marca: editVehForm.marca.trim(),
        modelo: editVehForm.modelo.trim(),
        color: editVehForm.color.trim(),
        tipo_vehiculo: editVehForm.tipo_vehiculo || 'sedan',
        desvincular_gps: editVehForm.gps_mode === 'unlink',
        dispositivo_id: editVehForm.gps_mode === 'stock' && editVehForm.dispositivo_id
          ? parseInt(editVehForm.dispositivo_id, 10)
          : null,
        modelo_gps: editVehForm.modelo_gps?.trim() || null,
        imei: editVehForm.gps_mode === 'imei' && editVehForm.imei.trim()
          ? editVehForm.imei.trim()
          : null
      };
      const res = await axios.put(
        `${API_BASE_URL}/api/particulares/${editVehContext.cliente.id}/vehiculos/${editVehContext.vehiculo.id}`,
        payload,
        { headers }
      );
      setToastMsg(res.data?.message || `Vehículo ${payload.placa} actualizado correctamente.`);
      setTimeout(() => setToastMsg(''), 4000);
      setEditVehContext(null);
      fetchData(true);
    } catch (err) {
      setEditVehError(err.response?.data?.detail || 'Error al actualizar el vehículo');
    } finally {
      setSavingEditVeh(false);
    }
  };

  const filteredClientes = clientes.filter(c => {
    const q = searchTerm.toLowerCase();
    const matchNombre = c.nombre?.toLowerCase().includes(q);
    const matchDni = c.documento?.toLowerCase().includes(q);
    const vehs = c.vehiculos ?? (c.vehiculo ? [c.vehiculo] : []);
    const matchPlaca = vehs.some(v => v?.placa?.toLowerCase().includes(q));
    const matchImei = vehs.some(v => v?.dispositivo?.imei?.toLowerCase().includes(q)) || c.dispositivo?.imei?.toLowerCase().includes(q);
    const usrs = c.usuarios ?? [];
    const matchUsr = usrs.some(u => u?.email?.toLowerCase().includes(q) || u?.nombre?.toLowerCase().includes(q));
    return matchNombre || matchPlaca || matchDni || matchImei || matchUsr;
  });

  const verifyAddUserEmail = async (rawEmail) => {
    const clean = (rawEmail || '').trim().toLowerCase();
    if (!clean || !clean.includes('@') || clean.split('@')[1]?.indexOf('.') === -1) {
      setAddUserEmailCheck(null);
      setAddUserEmailConfirmed(false);
      return null;
    }
    if (addUserEmailCheck && addUserEmailCheck.email === clean) {
      return addUserEmailCheck;
    }
    try {
      setCheckingAddUserEmail(true);
      const res = await axios.get(`${API_BASE_URL}/api/usuarios/verificar-email`, {
        headers,
        params: { email: clean }
      });
      setAddUserEmailCheck(res.data);
      setAddUserEmailConfirmed(Boolean(res.data.puede_usar && !res.data.requiere_confirmacion));
      return res.data;
    } catch {
      return null;
    } finally {
      setCheckingAddUserEmail(false);
    }
  };

  const handleAddUserEmailChange = (val) => {
    setAddUserForm(prev => ({ ...prev, email: val }));
    setAddUserEmailConfirmed(false);
    setAddUserError('');
    if (addUserEmailDebounceRef.current) clearTimeout(addUserEmailDebounceRef.current);
    const clean = (val || '').trim().toLowerCase();
    if (!clean || (addUserEmailCheck && addUserEmailCheck.email !== clean)) {
      setAddUserEmailCheck(null);
    }
  };

  const handleAddUserSubmit = async (e) => {
    e.preventDefault();
    if (!addUserClient) return;
    setAddUserError('');
    const cleanEmail = (addUserForm.email || '').trim().toLowerCase();
    let currentCheck = addUserEmailCheck;
    if (!currentCheck || currentCheck.email !== cleanEmail) {
      currentCheck = await verifyAddUserEmail(cleanEmail);
    }
    if (currentCheck && !currentCheck.puede_usar) {
      setAddUserError(currentCheck.mensaje || 'Este correo ya está registrado en otra cuenta.');
      return;
    }
    if (currentCheck && currentCheck.requiere_confirmacion && !addUserEmailConfirmed) {
      setAddUserError('Confirma en el recuadro inferior si deseas usar este correo.');
      return;
    }

    setSavingAddUser(true);
    try {
      const payload = {
        nombre: addUserForm.nombre.trim(),
        email: cleanEmail,
        password: addUserForm.password
      };
      const res = await axios.post(`${API_BASE_URL}/api/particulares/${addUserClient.id}/usuarios`, payload, { headers });
      setToastMsg(res.data?.message || `Usuario ${payload.nombre} agregado con éxito.`);
      setTimeout(() => setToastMsg(''), 4000);
      setAddUserClient(null);
      fetchData(true);
    } catch (err) {
      setAddUserError(err.response?.data?.detail || 'Error al agregar usuario familiar');
    } finally {
      setSavingAddUser(false);
    }
  };

  const handleDeleteUserParticular = async (cliente, uItem) => {
    if (!window.confirm(`¿Quitar el acceso a "${uItem.nombre}" (${uItem.email}) de la cuenta de ${cliente.nombre}?`)) {
      return;
    }
    try {
      const res = await axios.delete(`${API_BASE_URL}/api/particulares/${cliente.id}/usuarios/${uItem.id}`, { headers });
      setToastMsg(res.data?.message || `Acceso de ${uItem.nombre} eliminado.`);
      setTimeout(() => setToastMsg(''), 4000);
      fetchData(true);
    } catch (err) {
      alert(err.response?.data?.detail || 'No se pudo eliminar el usuario.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 bg-teal-50 text-teal-600 rounded-xl">
              <Car className="w-6 h-6" />
            </span>
            <div>
              <h1 className="text-2xl font-bold text-slate-800">Clientes Particulares</h1>
              <p className="text-sm text-slate-500">Gestión de autos individuales, camionetas y personas naturales con rastreo GPS</p>
            </div>
          </div>
        </div>

        <button
          onClick={() => { setShowCreateModal(true); setSuccessData(null); setError(''); }}
          className="flex items-center justify-center gap-2 px-4 py-2.5 bg-teal-600 hover:bg-teal-700 text-white font-semibold rounded-xl shadow-sm transition-all"
        >
          <Plus className="w-4 h-4" />
          Nuevo Cliente Particular
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Total Particulares</p>
            <p className="text-2xl font-black text-slate-800 mt-1">{clientes.length}</p>
            <p className="text-xs text-teal-600 font-medium mt-1 flex items-center gap-1">
              <UserCheck className="w-3.5 h-3.5" /> Clientes Activos
            </p>
          </div>
          <div className="w-12 h-12 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center font-bold">
            <User className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Vehículos Monitoreados</p>
            <p className="text-2xl font-black text-slate-800 mt-1">
              {clientes.filter(c => c.vehiculo && c.vehiculo.placa !== 'Sin asignar').length}
            </p>
            <p className="text-xs text-indigo-600 font-medium mt-1 flex items-center gap-1">
              <Car className="w-3.5 h-3.5" /> Autos y camionetas
            </p>
          </div>
          <div className="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold">
            <Car className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">GPS Teltonika Vinculados</p>
            <p className="text-2xl font-black text-slate-800 mt-1">
              {clientes.filter(c => c.dispositivo).length}
            </p>
            <p className="text-xs text-emerald-600 font-medium mt-1 flex items-center gap-1">
              <Radio className="w-3.5 h-3.5" /> Enlazados al servidor
            </p>
          </div>
          <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
            <Radio className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* Search Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-sm flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-5 h-5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar por cliente, DNI, placa vehicular o IMEI de GPS..."
            className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
          />
        </div>
        <button
          onClick={fetchData}
          className="p-2 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-xl transition-colors flex items-center justify-center"
          title="Actualizar"
        >
          <RefreshCw className="w-5 h-5" />
        </button>
      </div>

      {/* Tabs: Activos / Dados de baja + Filtro de Ámbito Superadmin */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setVerBajas(false)}
            className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all flex items-center gap-2 cursor-pointer ${!verBajas ? 'bg-teal-600 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'}`}
          >
            <UserCheck className="w-4 h-4" /> Activos
          </button>
          <button
            onClick={() => setVerBajas(true)}
            className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all flex items-center gap-2 cursor-pointer ${verBajas ? 'bg-slate-700 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'}`}
          >
            <Archive className="w-4 h-4" /> Dados de baja
          </button>
        </div>

        {isOnlySuperAdmin && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { value: 'copai', label: 'Directos CopAI' },
              { value: 'distribuidores', label: 'De Distribuidores' },
              { value: '', label: 'Todos' },
            ].map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => setScopeFilter(tab.value)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  scopeFilter === tab.value
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Clients Grid */}
      {loading ? (
        <div className="text-center py-12 text-slate-400">Cargando clientes particulares...</div>
      ) : filteredClientes.length === 0 ? (
        <div className="bg-white p-12 text-center rounded-2xl border border-dashed border-slate-300">
          <Car className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <h3 className="text-lg font-bold text-slate-700">No se encontraron clientes particulares</h3>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            Registra tu primer cliente particular con vehículo individual para permitirle acceso a su cuenta de rastreo.
          </p>
          <button
            onClick={() => { setShowCreateModal(true); setSuccessData(null); }}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white font-semibold text-sm rounded-xl transition-all"
          >
            <Plus className="w-4 h-4" />
            Nuevo Cliente Particular
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredClientes.map((c) => (
            <div 
              key={c.id}
              className="bg-white rounded-2xl border border-slate-200/90 shadow-sm hover:shadow-md transition-all flex flex-col overflow-hidden"
            >
              {/* Card Header */}
              <div className="p-5 border-b border-slate-100 bg-gradient-to-r from-teal-50/50 to-white flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl bg-teal-600 text-white font-bold flex items-center justify-center text-base shadow-sm">
                    {c.nombre.charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-800 text-base leading-snug">{c.nombre}</h3>
                    <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                      {c.documento && <span>DNI: <strong className="text-slate-700">{c.documento}</strong></span>}
                      {c.documento && c.telefono && <span>•</span>}
                      {c.telefono && <span>Tel: {c.telefono}</span>}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1">
                  <span className="px-2 py-0.5 bg-emerald-100 text-emerald-700 text-[11px] font-bold rounded-full">
                    Particular
                  </span>
                  {c.distribuidor_nombre && (
                    <span className="px-2 py-0.5 bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-extrabold rounded-full">
                      Socio: {c.distribuidor_nombre}
                    </span>
                  )}
                </div>
              </div>

              {/* Card Body */}
              <div className="p-5 flex-1 space-y-4">
                {/* Vehicles list box (Soporta 1, 2, 3, 5 o más vehículos del mismo cliente) */}
                {(() => {
                  const listaVehs = c.vehiculos ?? (c.vehiculo ? [{ ...c.vehiculo, dispositivo: c.dispositivo }] : []);
                  return (
                    <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/70 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                          <Car className="w-3.5 h-3.5 text-teal-600" />
                          <span>Vehículos ({listaVehs.length})</span>
                        </span>
                        {!verBajas && (
                          <button
                            type="button"
                            onClick={() => {
                              setAddVehClient(c);
                              setAddVehForm({
                                placa: '',
                                marca: '',
                                modelo: '',
                                color: '',
                                tipo_vehiculo: 'camioneta',
                                dispositivo_id: '',
                                imei: ''
                              });
                              setAddVehError('');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-white hover:bg-teal-50 text-teal-700 border border-teal-200 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer shadow-2xs"
                            title="Agregar otro vehículo a la cuenta de este cliente"
                          >
                            <Plus className="w-3 h-3" />
                            <span>+ Vehículo</span>
                          </button>
                        )}
                      </div>

                      <div className="space-y-2 max-h-48 overflow-y-auto pr-0.5">
                        {listaVehs.map((vItem, idx) => {
                          const disp = vItem.dispositivo || (idx === 0 ? c.dispositivo : null);
                          return (
                            <div
                              key={vItem.id || idx}
                              className="p-2.5 rounded-xl bg-white border border-slate-200/80 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="px-2 py-0.5 bg-slate-900 text-white font-mono font-bold text-xs rounded">
                                    {vItem.placa || 'S/P'}
                                  </span>
                                  <span className="text-xs font-bold text-slate-800 truncate">
                                    {[vItem.marca, vItem.modelo].filter(Boolean).join(' ') || 'Vehículo'}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-2 font-mono">
                                  <Radio className="w-3 h-3 text-indigo-600 shrink-0" />
                                  <span className="truncate">
                                    {disp ? `IMEI: ${disp.imei}` : 'Sin GPS asignado'}
                                  </span>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {!verBajas && vItem.id && (
                                  <button
                                    type="button"
                                    onClick={() => openEditVehiculoModal(c, vItem, disp)}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-teal-700 hover:bg-teal-50 border border-transparent hover:border-teal-200 transition-colors cursor-pointer"
                                    title="Editar vehículo, placa o cambiar GPS / IMEI"
                                  >
                                    <Edit2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                 {isSuperAdmin && !verBajas && !disp && vItem.id && (
                                   <button type="button" disabled={archivingVehicle} onClick={() => archiveVehicle(vItem)}
                                     title="Dar de baja vehículo" aria-label="Dar de baja vehículo"
                                     className="rounded-lg p-1.5 text-slate-400 hover:text-red-600 disabled:opacity-50">
                                     <Trash2 className="w-3.5 h-3.5" />
                                   </button>
                                 )}
                                <span
                                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                                    disp ? 'bg-emerald-500' : 'bg-amber-400'
                                  }`}
                                  title={disp ? 'GPS Vinculado' : 'Sin GPS'}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex items-center justify-between text-xs text-slate-500 pt-1.5 border-t border-slate-200/60">
                        <span>Unidades en la misma app</span>
                        <span className="flex items-center gap-1">
                          <Gauge className="w-3 h-3 text-amber-500" />
                          Límite: <strong className="text-slate-700">{c.limite_velocidad} km/h</strong>
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {/* Usuarios con Acceso (Hasta 3 usuarios: 1 Titular + hasta 2 Familiares/Conductores) */}
                {(() => {
                  const maxUsrs = c.max_usuarios || 3;
                  const listaUsrs = (c.usuarios && c.usuarios.length > 0)
                    ? c.usuarios
                    : (c.email ? [{ id: c.usuario_id || 0, nombre: c.nombre, email: c.email, es_titular: true }] : []);
                  const canAddMoreUsers = !verBajas && listaUsrs.length < maxUsrs;
                  return (
                    <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/70 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                          <User className="w-3.5 h-3.5 text-teal-600" />
                          <span>Usuarios con Acceso ({listaUsrs.length}/{maxUsrs})</span>
                        </span>
                        {!verBajas && (
                          canAddMoreUsers ? (
                            <button
                              type="button"
                              onClick={() => {
                                setAddUserClient(c);
                                setAddUserForm({ nombre: '', email: '', password: '' });
                                setAddUserError('');
                                setAddUserEmailCheck(null);
                                setAddUserEmailConfirmed(false);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-white hover:bg-teal-50 text-teal-700 border border-teal-200 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer shadow-2xs"
                              title="Agregar familiar o usuario adicional (máx. 3 por cuenta)"
                            >
                              <Plus className="w-3 h-3" />
                              <span>+ Usuario</span>
                            </button>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md bg-slate-200/80 text-slate-600 text-[10px] font-bold">
                              Máx. {maxUsrs}/{maxUsrs}
                            </span>
                          )
                        )}
                      </div>

                      <div className="space-y-1.5">
                        {listaUsrs.map((uItem, uIdx) => {
                          const isTitular = uItem.es_titular || uIdx === 0;
                          return (
                            <div
                              key={uItem.id || uIdx}
                              className="px-2.5 py-2 rounded-xl bg-white border border-slate-200/80 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-bold text-slate-800 truncate">
                                    {uItem.nombre || c.nombre}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase shrink-0 ${
                                      isTitular
                                        ? 'bg-teal-100 text-teal-800'
                                        : 'bg-indigo-100 text-indigo-700'
                                    }`}
                                  >
                                    {isTitular ? 'Titular' : `Familiar #${uIdx + 1}`}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5 truncate">
                                  <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span className="truncate">{uItem.email}</span>
                                </div>
                              </div>

                              {!verBajas && !isTitular && uItem.id ? (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUserParticular(c, uItem)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0 cursor-pointer"
                                  title="Quitar acceso a este usuario familiar"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {/* Marcador de Suscripción y Botón Renovar / Tiempo */}
                {!verBajas && (
                  <div className="pt-1">
                    <SuscripcionCardBar
                      entidad={c}
                      onOpenModal={(item) => setSuscripcionModalCliente(item)}
                    />
                  </div>
                )}
              </div>

              {/* Card Footer / Actions */}
              <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
                {verBajas ? (
                  <button
                    onClick={() => handleReactivar(c.id, c.nombre)}
                    className="w-full text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 py-2 rounded-lg flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Reactivar cliente
                  </button>
                ) : (
                  <>
                    <button
                      onClick={() => navigate(`/monitoreo`)}
                      className="text-xs font-semibold text-teal-600 hover:text-teal-700 flex items-center gap-1"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      Rastrear
                    </button>

                    <button
                      onClick={() => navigate(`/historial-rutas`)}
                      className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Historial
                    </button>

                    <button
                      onClick={() => handleDelete(c.id, c.nombre)}
                      className="text-xs font-semibold text-red-500 hover:text-red-700 p-1"
                      title="Dar de baja"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal: Nuevo Cliente Particular (Formato Horizontal 2 Columnas para Escritorio, Compacto y sin desbordarse) */}
      {showCreateModal && (
        <div className="fixed inset-0 z-[130] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white rounded-2xl max-w-5xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            
            {/* Header Fijo */}
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 flex-shrink-0 bg-white">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-teal-600 text-white flex items-center justify-center shadow-sm flex-shrink-0">
                  <Car className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-800 leading-tight">
                    {isDistribuidor ? 'Registrar Nuevo Cliente' : 'Registrar Cliente Particular'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    Alta de propietario, primer vehículo (luego puedes agregar 2, 5 o más) y asignación de GPS en 1 paso
                  </p>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Success State Screen */}
            {successData ? (
              <div className="p-6 overflow-y-auto flex-1 space-y-5 text-center max-w-lg mx-auto w-full">
                <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto shadow-inner">
                  <CheckCircle2 className="w-10 h-10" />
                </div>
                <div>
                  <h3 className="text-xl font-bold text-slate-800">¡Cliente Registrado!</h3>
                  <p className="text-sm text-slate-500 mt-1">El vehículo ya está listo para transmitir y el cliente tiene su cuenta activa.</p>
                </div>

                <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl text-left space-y-2.5">
                  <p className="text-xs font-bold text-slate-600 uppercase tracking-wider">Credenciales de Acceso para el Cliente:</p>
                  <div className="text-sm">
                    <span className="text-slate-500">Plataforma Web:</span> <strong>industriascopai.com</strong>
                  </div>
                  <div className="text-sm">
                    <span className="text-slate-500">Usuario / Correo:</span> <strong className="text-teal-700">{successData.email}</strong>
                  </div>
                  <div className="text-sm">
                    <span className="text-slate-500">Contraseña:</span> <strong className="font-mono bg-white px-2 py-0.5 rounded border border-slate-200">{successData.password}</strong>
                  </div>
                  <div className="text-sm">
                    <span className="text-slate-500">Vehículo:</span> <strong className="text-slate-800">{successData.vehiculo?.placa}</strong> ({successData.vehiculo?.marca || ''})
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="w-full py-2.5 bg-teal-600 hover:bg-teal-700 text-white font-semibold rounded-xl transition-all shadow-sm cursor-pointer"
                >
                  Aceptar y Volver al Listado
                </button>
              </div>
            ) : (
              /* Create Form en 2 Columnas Horizontales con Footer Fijo */
              <form onSubmit={handleCreateSubmit} className="flex flex-col flex-1 min-h-0">
                <div className="px-5 py-4 overflow-y-auto flex-1 space-y-4">
                  {error && (
                    <div className="p-3 bg-red-50 text-red-600 border border-red-200 text-xs rounded-xl flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                      <span>{error}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
                    {/* COLUMNA IZQUIERDA: 1. Datos del Cliente + 4. Suscripción */}
                    <div className="space-y-4">
                      <div className="p-4 rounded-2xl bg-slate-50/70 border border-slate-200/80">
                        <h4 className="text-xs font-bold text-teal-700 uppercase tracking-wider flex items-center gap-1.5 mb-3">
                          <User className="w-3.5 h-3.5" /> 1. Datos del Cliente / Propietario
                        </h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="sm:col-span-2">
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Nombre Completo *</label>
                            <input
                              type="text"
                              required
                              value={form.nombre}
                              onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                              placeholder="Ej: Juan Carlos Pérez Gómez"
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">DNI / RUC</label>
                            <input
                              type="text"
                              value={form.documento}
                              onChange={(e) => setForm({ ...form, documento: e.target.value })}
                              placeholder="Ej: 74859612"
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Teléfono / WhatsApp</label>
                            <input
                              type="text"
                              value={form.telefono}
                              onChange={(e) => setForm({ ...form, telefono: e.target.value })}
                              placeholder="Ej: 951234567"
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                              <span>Correo de Acceso *</span>
                              {checkingEmail && (
                                <span className="text-[10px] text-teal-600 flex items-center gap-1">
                                  <RefreshCw className="w-3 h-3 animate-spin" />
                                </span>
                              )}
                            </label>
                            <input
                              type="email"
                              required
                              name="copai_particular_email"
                              autoComplete="off"
                              readOnly={!form.email}
                              onFocus={(e) => e.target.removeAttribute('readonly')}
                              value={form.email}
                              onChange={(e) => handleParticularEmailChange(e.target.value)}
                              onBlur={() => verifyParticularEmail(form.email)}
                              placeholder="juan.perez@gmail.com"
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Contraseña de Acceso *</label>
                            <input
                              type="password"
                              required
                              name="copai_particular_secret"
                              autoComplete="new-password"
                              readOnly={!form.password}
                              onFocus={(e) => e.target.removeAttribute('readonly')}
                              value={form.password}
                              onChange={(e) => setForm({ ...form, password: e.target.value })}
                              placeholder="Mínimo 6 caracteres"
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                            />
                          </div>
                          {form.email && emailCheck && (
                            <div className="sm:col-span-2">
                              {!emailCheck.puede_usar && (
                                <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 space-y-1">
                                  <p className="font-bold flex items-center gap-1 text-red-700">
                                    <AlertCircle className="w-3.5 h-3.5" /> Correo ya vinculado
                                  </p>
                                  <p>{emailCheck.mensaje}</p>
                                </div>
                              )}
                              {emailCheck.puede_usar && emailCheck.requiere_confirmacion && !emailConfirmed && (
                                <div className={`p-2.5 rounded-xl border text-xs space-y-2 ${
                                  emailCheck.estado === 'no_existe_buzon'
                                    ? 'bg-amber-50 border-amber-300 text-amber-900'
                                    : 'bg-teal-50/80 border-teal-200 text-teal-950'
                                }`}>
                                  <div className="flex items-start gap-1.5">
                                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                                    <p>{emailCheck.mensaje}</p>
                                  </div>
                                  <div className="flex justify-end">
                                    <button
                                      type="button"
                                      onClick={() => setEmailConfirmed(true)}
                                      className="px-3 py-1 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-lg flex items-center gap-1 cursor-pointer"
                                    >
                                      <Check className="w-3.5 h-3.5" /> Sí, continuar con este correo
                                    </button>
                                  </div>
                                </div>
                              )}
                              {emailCheck.puede_usar && (emailConfirmed || !emailCheck.requiere_confirmacion) && (
                                <div className="p-2 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-1.5 font-medium">
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                  <span>Correo verificado y confirmado.</span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Section 4: Plan y Suscripción */}
                      <div className="p-4 rounded-2xl bg-slate-50/70 border border-slate-200/80">
                        <SuscripcionSelectorForm
                          planServicio={form.plan_servicio}
                          fechaVencimiento={form.fecha_vencimiento}
                          corteAutomatico={form.corte_automatico}
                          onChange={(subData) => setForm((prev) => ({ ...prev, ...subData }))}
                        />
                      </div>
                    </div>

                    {/* COLUMNA DERECHA: 2. Datos del Vehículo + 3. GPS Teltonika */}
                    <div className="space-y-4">
                      <div className="p-4 rounded-2xl bg-slate-50/70 border border-slate-200/80">
                        <h4 className="text-xs font-bold text-teal-700 uppercase tracking-wider flex items-center gap-1.5 mb-3">
                          <Car className="w-3.5 h-3.5" /> 2. Datos del Vehículo
                        </h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Placa Vehicular *</label>
                            <input
                              type="text"
                              required
                              value={form.placa}
                              onChange={(e) => setForm({ ...form, placa: e.target.value })}
                              placeholder="V5B-123"
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs uppercase font-mono font-bold focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Tipo de Vehículo</label>
                            <select
                              value={form.tipo_vehiculo}
                              onChange={(e) => setForm({ ...form, tipo_vehiculo: e.target.value })}
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                            >
                              {TIPOS_VEHICULO.map(t => (
                                <option key={t.value} value={t.value}>{t.label}</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Marca</label>
                            <input
                              type="text"
                              value={form.marca}
                              onChange={(e) => setForm({ ...form, marca: e.target.value })}
                              placeholder="Toyota, Kia, Hyundai..."
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Modelo</label>
                            <input
                              type="text"
                              value={form.modelo}
                              onChange={(e) => setForm({ ...form, modelo: e.target.value })}
                              placeholder="Yaris, Cerato, Hilux..."
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Color</label>
                            <input
                              type="text"
                              value={form.color}
                              onChange={(e) => setForm({ ...form, color: e.target.value })}
                              placeholder="Negro, Plata, Blanco..."
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Límite Velocidad (km/h)</label>
                            <input
                              type="number"
                              value={form.limite_velocidad}
                              onChange={(e) => setForm({ ...form, limite_velocidad: e.target.value })}
                              min="40"
                              max="180"
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Section 3: GPS Teltonika */}
                      <div className="p-4 rounded-2xl bg-slate-50/70 border border-slate-200/80">
                        <h4 className="text-xs font-bold text-teal-700 uppercase tracking-wider flex items-center gap-1.5 mb-3">
                          <Radio className="w-3.5 h-3.5" /> 3. Asignación de GPS Teltonika
                        </h4>
                        <div className={`grid grid-cols-1 ${isDistribuidor ? '' : 'sm:grid-cols-2'} gap-3`}>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                              {isDistribuidor ? 'Seleccionar de Mi Stock GPS Disponible' : 'GPS Disponible en Almacén'}
                            </label>
                            <select
                              value={form.dispositivo_id}
                              onChange={(e) => setForm({ ...form, dispositivo_id: e.target.value, imei: '' })}
                              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                            >
                              <option value="">
                                {dispositivosDisp.length === 0
                                  ? '-- Sin equipos libres en stock --'
                                  : '-- Seleccionar de la lista --'}
                              </option>
                              {dispositivosDisp.map(d => (
                                <option key={d.id} value={d.id}>
                                  IMEI: {d.imei} ({d.modelo}{d.operador_sim ? ` - ${d.operador_sim}` : ''})
                                </option>
                              ))}
                            </select>
                            {isDistribuidor && dispositivosDisp.length === 0 && (
                              <p className="text-[11px] text-amber-700 mt-1.5">
                                No tienes equipos libres en tu stock GPS. Solicita nuevos equipos a Industrias CopAI.
                              </p>
                            )}
                          </div>
                          {!isDistribuidor && (
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 mb-1">O Escribir IMEI Directamente</label>
                              <input
                                type="text"
                                value={form.imei}
                                onChange={(e) => setForm({ ...form, imei: e.target.value, dispositivo_id: '' })}
                                placeholder="Ej: 865124071781266"
                                maxLength="15"
                                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-mono focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                              />
                              <GpsModelField imei={form.imei} value={form.modelo_gps ?? ''}
                                onChange={(value) => setForm((prev) => ({ ...prev, modelo_gps: value }))} />
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Footer Fijo siempre visible dentro de la tarjeta */}
                <div className="flex items-center justify-end gap-3 px-5 py-3.5 border-t border-slate-100 bg-slate-50/80 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(false)}
                    className="px-4 py-2 border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-5 py-2.5 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-xl transition-all shadow-sm disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                  >
                    {saving ? 'Registrando...' : 'Registrar y Activar Rastreo'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
      {/* Barra Flotante Superior de Confirmación (100% visible en móvil y escritorio) */}
      {toastMsg && (
        <div className="fixed top-16 md:top-5 left-1/2 -translate-x-1/2 z-[10000] bg-emerald-600 text-white px-4 py-2.5 rounded-2xl shadow-2xl border border-emerald-400/50 flex items-center gap-2.5 max-w-[92vw] animate-in fade-in duration-200 pointer-events-none">
          <Check className="w-5 h-5 bg-white/20 p-0.5 rounded-full shrink-0" />
          <span className="font-bold text-xs sm:text-sm truncate">{toastMsg}</span>
        </div>
      )}

      {/* Modal para Agregar Vehículo Adicional a un mismo Cliente Particular */}
      {addVehClient && (
        <div className="fixed inset-0 z-[130] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 animate-in zoom-in-95">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Agregar Vehículo a {addVehClient.nombre}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  El cliente verá esta unidad junto a sus demás vehículos en la misma cuenta.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddVehClient(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddVehiculoSubmit} className="space-y-4 mt-4">
              {addVehError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl">
                  {addVehError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Placa Vehicular *</label>
                  <input
                    type="text"
                    required
                    value={addVehForm.placa}
                    onChange={(e) => setAddVehForm({ ...addVehForm, placa: e.target.value })}
                    placeholder="V5B-123"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs uppercase font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tipo de Vehículo</label>
                  <select
                    value={addVehForm.tipo_vehiculo}
                    onChange={(e) => setAddVehForm({ ...addVehForm, tipo_vehiculo: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                  >
                    {TIPOS_VEHICULO.map(t => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Marca</label>
                  <input
                    type="text"
                    value={addVehForm.marca}
                    onChange={(e) => setAddVehForm({ ...addVehForm, marca: e.target.value })}
                    placeholder="Toyota, Hilux, Kia..."
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Modelo / Color</label>
                  <input
                    type="text"
                    value={addVehForm.modelo}
                    onChange={(e) => setAddVehForm({ ...addVehForm, modelo: e.target.value })}
                    placeholder="Hilux 4x4 Blanca"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <label className="block text-xs font-bold text-slate-700 mb-2">
                  Asignar Dispositivo GPS Teltonika
                </label>
                <div className={`grid grid-cols-1 ${isDistribuidor ? '' : 'sm:grid-cols-2'} gap-3`}>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {isDistribuidor ? 'Seleccionar de Mi Stock GPS' : 'Seleccionar de Almacén'}
                    </label>
                    <select
                      value={addVehForm.dispositivo_id}
                      onChange={(e) => setAddVehForm({ ...addVehForm, dispositivo_id: e.target.value, imei: '' })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                    >
                      <option value="">-- Seleccionar --</option>
                      {dispositivosDisp.map(d => (
                        <option key={d.id} value={d.id}>
                          IMEI: {d.imei} ({d.modelo})
                        </option>
                      ))}
                    </select>
                  </div>
                  {!isDistribuidor && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">O Escribir IMEI Nuevo</label>
                      <input
                        type="text"
                        maxLength="15"
                        value={addVehForm.imei}
                        onChange={(e) => setAddVehForm({ ...addVehForm, imei: e.target.value.replace(/\D/g, ''), dispositivo_id: '' })}
                        placeholder="865124071781266"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono"
                      />
                      <GpsModelField imei={addVehForm.imei} value={addVehForm.modelo_gps ?? ''}
                        onChange={(value) => setAddVehForm((prev) => ({ ...prev, modelo_gps: value }))} />
                    </div>
                  )}
                </div>
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setAddVehClient(null)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 text-xs font-semibold rounded-xl hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingAddVeh}
                  className="px-5 py-2 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-xl shadow-xs cursor-pointer"
                >
                  {savingAddVeh ? 'Guardando...' : 'Agregar Vehículo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal para Editar Vehículo y Cambiar/Corregir GPS o IMEI en Cliente Particular */}
      {editVehContext && (
        <div className="fixed inset-0 z-[130] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 animate-in zoom-in-95">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Editar Vehículo · {editVehContext.cliente.nombre}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Modifica la placa, marca, modelo o reemplaza el dispositivo GPS / IMEI vinculado.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditVehContext(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditVehiculoSubmit} className="space-y-4 mt-4">
              {editVehError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl">
                  {editVehError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Placa Vehicular *</label>
                  <input
                    type="text"
                    required
                    value={editVehForm.placa}
                    onChange={(e) => setEditVehForm({ ...editVehForm, placa: e.target.value })}
                    placeholder="HIP-501"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs uppercase font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tipo de Vehículo</label>
                  <select
                    value={editVehForm.tipo_vehiculo}
                    onChange={(e) => setEditVehForm({ ...editVehForm, tipo_vehiculo: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                  >
                    {TIPOS_VEHICULO.map(t => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Marca</label>
                  <input
                    type="text"
                    value={editVehForm.marca}
                    onChange={(e) => setEditVehForm({ ...editVehForm, marca: e.target.value })}
                    placeholder="Toyota"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Modelo</label>
                  <input
                    type="text"
                    value={editVehForm.modelo}
                    onChange={(e) => setEditVehForm({ ...editVehForm, modelo: e.target.value })}
                    placeholder="Hilux"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-3">
                <label className="block text-xs font-bold text-slate-700">
                  Dispositivo GPS Teltonika Vinculado
                </label>

                <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-xl text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setEditVehForm({ ...editVehForm, gps_mode: 'imei' })}
                    className={`py-1.5 px-2 rounded-lg transition-all cursor-pointer ${
                      editVehForm.gps_mode === 'imei'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Editar IMEI
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditVehForm({ ...editVehForm, gps_mode: 'stock' })}
                    className={`py-1.5 px-2 rounded-lg transition-all cursor-pointer ${
                      editVehForm.gps_mode === 'stock'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    De Almacén
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditVehForm({ ...editVehForm, gps_mode: 'unlink' })}
                    className={`py-1.5 px-2 rounded-lg transition-all cursor-pointer ${
                      editVehForm.gps_mode === 'unlink'
                        ? 'bg-rose-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Desvincular
                  </button>
                </div>

                {editVehForm.gps_mode === 'imei' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      IMEI del GPS (15 dígitos) — Puedes corregir el IMEI ficticio por el real
                    </label>
                    <input
                      type="text"
                      maxLength="15"
                      value={editVehForm.imei}
                      onChange={(e) => setEditVehForm({ ...editVehForm, imei: e.target.value.replace(/\D/g, '') })}
                      placeholder="865124071781266"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono"
                    />
                    <GpsModelField imei={editVehForm.imei} value={editVehForm.modelo_gps ?? ''}
                      onChange={(value) => setEditVehForm((prev) => ({ ...prev, modelo_gps: value }))} />
                  </div>
                )}

                {editVehForm.gps_mode === 'stock' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Seleccionar GPS disponible en Almacén
                    </label>
                    <select
                      value={editVehForm.dispositivo_id}
                      onChange={(e) => setEditVehForm({ ...editVehForm, dispositivo_id: e.target.value })}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                    >
                      <option value="">-- Seleccionar GPS disponible --</option>
                      {dispositivosDisp.map(d => (
                        <option key={d.id} value={d.id}>
                          IMEI: {d.imei} ({d.modelo}{d.iccid_sim ? ` · ICC: ${d.iccid_sim}` : ''})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {editVehForm.gps_mode === 'unlink' && (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                    El vehículo quedará sin GPS asignado y el equipo actual pasará a estado Disponible.
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditVehContext(null)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 text-xs font-semibold rounded-xl hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingEditVeh}
                  className="px-5 py-2 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-xl shadow-xs cursor-pointer"
                >
                  {savingEditVeh ? 'Guardando...' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal para Agregar Usuario Familiar / Adicional (Hasta 3 por Cliente Particular) */}
      {addUserClient && (
        <div className="fixed inset-0 z-[130] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 animate-in zoom-in-95">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-teal-600 text-white flex items-center justify-center shadow-xs">
                  <User className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Agregar Usuario · {addUserClient.nombre}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Acceso familiar ({(addUserClient.usuarios?.length || 1) + 1} de {addUserClient.max_usuarios || 3}) para ver vehículos y alertas en vivo
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAddUserClient(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddUserSubmit} className="space-y-4 mt-4">
              {addUserError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{addUserError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nombre y Parentesco *
                </label>
                <input
                  type="text"
                  required
                  value={addUserForm.nombre}
                  onChange={(e) => setAddUserForm({ ...addUserForm, nombre: e.target.value })}
                  placeholder="Ej: Carlos Huayapa (Hijo)"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                  <span>Correo de Acceso *</span>
                  {checkingAddUserEmail && (
                    <span className="text-[10px] text-teal-600 flex items-center gap-1">
                      <RefreshCw className="w-3 h-3 animate-spin" /> Verificando...
                    </span>
                  )}
                </label>
                <input
                  type="email"
                  required
                  name="copai_familiar_email"
                  autoComplete="off"
                  readOnly={!addUserForm.email}
                  onFocus={(e) => e.target.removeAttribute('readonly')}
                  value={addUserForm.email}
                  onChange={(e) => handleAddUserEmailChange(e.target.value)}
                  onBlur={() => verifyAddUserEmail(addUserForm.email)}
                  placeholder="hijo.familiar@gmail.com"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                />
              </div>

              {addUserForm.email && addUserEmailCheck && (
                <div>
                  {!addUserEmailCheck.puede_usar && (
                    <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 space-y-1">
                      <p className="font-bold flex items-center gap-1 text-red-700">
                        <AlertCircle className="w-3.5 h-3.5" /> Correo ya vinculado
                      </p>
                      <p>{addUserEmailCheck.mensaje}</p>
                    </div>
                  )}
                  {addUserEmailCheck.puede_usar && addUserEmailCheck.requiere_confirmacion && !addUserEmailConfirmed && (
                    <div className={`p-2.5 rounded-xl border text-xs space-y-2 ${
                      addUserEmailCheck.estado === 'no_existe_buzon'
                        ? 'bg-amber-50 border-amber-300 text-amber-900'
                        : 'bg-teal-50/80 border-teal-200 text-teal-950'
                    }`}>
                      <div className="flex items-start gap-1.5">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                        <p>{addUserEmailCheck.mensaje}</p>
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => setAddUserEmailConfirmed(true)}
                          className="px-3 py-1 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-lg flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" /> Sí, usar este correo
                        </button>
                      </div>
                    </div>
                  )}
                  {addUserEmailCheck.puede_usar && (addUserEmailConfirmed || !addUserEmailCheck.requiere_confirmacion) && (
                    <div className="p-2 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-1.5 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>Correo disponible para este usuario familiar.</span>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Contraseña de Acceso *
                </label>
                <input
                  type="password"
                  required
                  name="copai_familiar_secret"
                  autoComplete="new-password"
                  readOnly={!addUserForm.password}
                  onFocus={(e) => e.target.removeAttribute('readonly')}
                  value={addUserForm.password}
                  onChange={(e) => setAddUserForm({ ...addUserForm, password: e.target.value })}
                  placeholder="Mínimo 6 caracteres"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setAddUserClient(null)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 text-xs font-semibold rounded-xl hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingAddUser}
                  className="px-5 py-2 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-xl shadow-xs cursor-pointer"
                >
                  {savingAddUser ? 'Creando...' : 'Crear Acceso'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Renovación y Tiempo de Suscripción */}
      <SuscripcionModal
        show={Boolean(suscripcionModalCliente)}
        entidad={suscripcionModalCliente}
        onClose={() => setSuscripcionModalCliente(null)}
        onUpdated={(resData) => {
          setToastMsg(resData?.message || 'Suscripción del cliente actualizada.');
          setTimeout(() => setToastMsg(''), 4000);
          fetchData(true);
        }}
      />
    </div>
  );
}
