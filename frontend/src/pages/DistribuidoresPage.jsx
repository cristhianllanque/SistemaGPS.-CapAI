import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import {
  Store, Plus, Radio, Building2, Car, Truck, CheckCircle2, XCircle,
  PauseCircle, PlayCircle, Upload, Search, KeyRound, Mail, Phone,
  ShieldCheck, Calendar, Edit2, X, Copy, Check, ArrowRightLeft, Trash2, Zap, Eye, MapPin,
  AlertTriangle, Lock, Unlock, Clock
} from 'lucide-react';
import { API_BASE_URL as API, getAssetUrl } from '../config';
import { formatPeruDateTime } from '../utils/peruTime';

const ALERT_TYPE_META = {
  panico: { label: 'Botón de Pánico SOS', cls: 'bg-red-100 text-red-800 border-red-200' },
  sabotaje: { label: 'Sabotaje Batería', cls: 'bg-orange-100 text-orange-800 border-orange-200' },
  choque: { label: 'Posible Choque / Caída', cls: 'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200' },
  jammer: { label: 'Posible Jammer', cls: 'bg-violet-100 text-violet-800 border-violet-200' },
  movimiento_resguardo: { label: 'Movimiento en Resguardo', cls: 'bg-indigo-100 text-indigo-800 border-indigo-200' },
  encendido_no_autorizado: { label: 'Encendido No Autorizado', cls: 'bg-rose-100 text-rose-800 border-rose-200' },
  exceso_velocidad: { label: 'Exceso de Velocidad', cls: 'bg-amber-100 text-amber-800 border-amber-200' },
};

const COLOR_PRESETS = [
  '#0F172A', '#1E40AF', '#0D9488', '#7C3AED', '#DC2626', '#D97706', '#059669', '#0284C7'
];

export default function DistribuidoresPage() {
  const navigate = useNavigate();
  const token = localStorage.getItem('token');
  const usuario = JSON.parse(localStorage.getItem('usuario') || '{}') || {};
  const isSuperAdmin = usuario?.rol === 'superadmin';

  const [distribuidores, setDistribuidores] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState({ type: '', text: '' });

  // Crear / Editar Modal
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingDist, setEditingDist] = useState(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    nombre: '',
    ruc_dni: '',
    telefono: '',
    email_contacto: '',
    color_primario: '#0F172A',
    plan_servicio: 'anual',
    corte_automatico: true,
    usuario_nombre: '',
    usuario_email: '',
    usuario_password: '',
  });

  // Credenciales recién creadas (para copiar / compartir)
  const [createdCredentials, setCreatedCredentials] = useState(null);
  const [copiedKey, setCopiedKey] = useState('');
  const [pendingLogoFile, setPendingLogoFile] = useState(null);
  const [pendingLogoPreview, setPendingLogoPreview] = useState('');

  // Modal de Stock GPS (Asignar / Retirar dispositivos del Distribuidor en masa)
  const [stockModalDist, setStockModalDist] = useState(null);
  const [centralStock, setCentralStock] = useState([]);
  const [distStock, setDistStock] = useState([]);
  const [selectedDeviceIds, setSelectedDeviceIds] = useState([]);
  const [selectedReturnIds, setSelectedReturnIds] = useState([]);
  const [stockLoading, setStockLoading] = useState(false);
  const [stockSearch, setStockSearch] = useState('');
  const [stockModelFilter, setStockModelFilter] = useState('all');
  const [stockFeatureFilter, setStockFeatureFilter] = useState('all');
  const [distStockSearch, setDistStockSearch] = useState('');
  const [distStockStatus, setDistStockStatus] = useState('all');
  const [assigning, setAssigning] = useState(false);
  const [returning, setReturning] = useState(false);

  // Modal de Ver Detalle (Ojo Superadmin: vehículos, clientes, stock GPS, alertas y comandos de motor)
  const [detailModalDist, setDetailModalDist] = useState(null);
  const [detailData, setDetailData] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState('vehiculos');
  const [detailAlertFilter, setDetailAlertFilter] = useState('all');

  const authHeaders = { headers: { Authorization: `Bearer ${token}` } };

  const showToast = (text, type = 'ok') => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback({ type: '', text: '' }), 4500);
  };

  const fetchDistribuidores = useCallback(async () => {
    try {
      setLoading(true);
      const { data } = await axios.get(`${API}/api/distribuidores/`, authHeaders);
      setDistribuidores(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error(err);
      showToast(err?.response?.data?.detail || 'No se pudo cargar la lista de distribuidores', 'err');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (isSuperAdmin) {
      fetchDistribuidores();
    }
  }, [isSuperAdmin, fetchDistribuidores]);

  const openCreateModal = () => {
    setEditingDist(null);
    setPendingLogoFile(null);
    setPendingLogoPreview('');
    setForm({
      nombre: '',
      ruc_dni: '',
      telefono: '',
      email_contacto: '',
      color_primario: '#0F172A',
      plan_servicio: 'anual',
      corte_automatico: true,
      usuario_nombre: '',
      usuario_email: '',
      usuario_password: '',
    });
    setShowFormModal(true);
  };

  const openEditModal = (dist) => {
    setEditingDist(dist);
    setPendingLogoFile(null);
    setPendingLogoPreview(dist.logo_url ? getAssetUrl(dist.logo_url) : '');
    setForm({
      nombre: dist.nombre || '',
      ruc_dni: dist.ruc_dni || '',
      telefono: dist.telefono || '',
      email_contacto: dist.email_contacto || '',
      color_primario: dist.color_primario || '#0F172A',
      plan_servicio: dist.plan_servicio || 'anual',
      corte_automatico: dist.corte_automatico ?? true,
      usuario_nombre: dist.usuario_principal_nombre || '',
      usuario_email: dist.usuario_principal_email || '',
      usuario_password: '',
    });
    setShowFormModal(true);
  };

  const handleSelectModalLogo = (file) => {
    if (!file) return;
    setPendingLogoFile(file);
    try {
      setPendingLogoPreview(URL.createObjectURL(file));
    } catch {}
  };

  const handleSubmitForm = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingDist) {
        await axios.put(
          `${API}/api/distribuidores/${editingDist.id}`,
          {
            nombre: form.nombre,
            ruc_dni: form.ruc_dni || null,
            telefono: form.telefono || null,
            email_contacto: form.email_contacto || null,
            color_primario: form.color_primario,
            plan_servicio: form.plan_servicio,
            corte_automatico: form.corte_automatico,
          },
          authHeaders
        );
        if (pendingLogoFile) {
          const fd = new FormData();
          fd.append('file', pendingLogoFile);
          await axios.post(`${API}/api/distribuidores/${editingDist.id}/upload-logo`, fd, {
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'multipart/form-data' }
          });
        }
        showToast(`Distribuidor "${form.nombre}" actualizado correctamente.`);
        setShowFormModal(false);
        setPendingLogoFile(null);
        fetchDistribuidores();
      } else {
        const payload = {
          nombre: form.nombre,
          ruc_dni: form.ruc_dni || null,
          telefono: form.telefono || null,
          email_contacto: form.email_contacto || form.usuario_email,
          color_primario: form.color_primario,
          plan_servicio: form.plan_servicio,
          corte_automatico: form.corte_automatico,
          usuario_nombre: form.usuario_nombre || form.nombre,
          usuario_email: form.usuario_email,
          usuario_password: form.usuario_password,
        };
        const { data } = await axios.post(`${API}/api/distribuidores/`, payload, authHeaders);
        if (pendingLogoFile && data?.id) {
          const fd = new FormData();
          fd.append('file', pendingLogoFile);
          await axios.post(`${API}/api/distribuidores/${data.id}/upload-logo`, fd, {
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'multipart/form-data' }
          });
        }
        setShowFormModal(false);
        setPendingLogoFile(null);
        setCreatedCredentials({
          nombre: data.nombre,
          email: payload.usuario_email,
          password: payload.usuario_password,
        });
        showToast(`Distribuidor "${data.nombre}" creado y correo de bienvenida enviado.`);
        fetchDistribuidores();
      }
    } catch (err) {
      showToast(err?.response?.data?.detail || 'Error al guardar el distribuidor', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadLogo = async (distId, file) => {
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      await axios.post(`${API}/api/distribuidores/${distId}/upload-logo`, fd, {
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'multipart/form-data' }
      });
      showToast('Logotipo del distribuidor actualizado.');
      fetchDistribuidores();
    } catch (err) {
      showToast(err?.response?.data?.detail || 'Error al subir logotipo', 'err');
    }
  };

  const handleSuscripcion = async (dist, accion, plan_servicio = 'anual') => {
    try {
      await axios.post(
        `${API}/api/distribuidores/${dist.id}/suscripcion`,
        { accion, plan_servicio },
        authHeaders
      );
      const label =
        accion === 'suspender'
          ? `Distribuidor "${dist.nombre}" suspendido (sus sesiones activas fueron cerradas).`
          : accion === 'reactivar'
          ? `Distribuidor "${dist.nombre}" reactivado.`
          : `Licencia de "${dist.nombre}" renovada (+1 Año).`;
      showToast(label);
      fetchDistribuidores();
    } catch (err) {
      showToast(err?.response?.data?.detail || 'Error actualizando estado', 'err');
    }
  };

  const openDetailModal = async (dist, initialTab = 'vehiculos') => {
    setDetailModalDist(dist);
    setDetailTab(initialTab);
    setDetailAlertFilter('all');
    setDetailData(null);
    setDetailLoading(true);
    try {
      const { data } = await axios.get(`${API}/api/distribuidores/${dist.id}/detalle`, authHeaders);
      setDetailData(data);
    } catch (err) {
      showToast(err?.response?.data?.detail || 'No se pudo cargar el detalle del distribuidor', 'err');
    } finally {
      setDetailLoading(false);
    }
  };

  const openStockModal = async (dist) => {
    setStockModalDist(dist);
    setSelectedDeviceIds([]);
    setSelectedReturnIds([]);
    setStockSearch('');
    setStockModelFilter('all');
    setStockFeatureFilter('all');
    setDistStockSearch('');
    setDistStockStatus('all');
    setStockLoading(true);
    try {
      const [centralRes, distRes] = await Promise.all([
        axios.get(`${API}/api/dispositivos/disponibles?solo_central=true`, authHeaders),
        axios.get(`${API}/api/dispositivos/?distribuidor_id=${dist.id}`, authHeaders),
      ]);
      setCentralStock(Array.isArray(centralRes.data) ? centralRes.data : []);
      setDistStock(Array.isArray(distRes.data) ? distRes.data : []);
    } catch (err) {
      showToast('Error cargando inventario GPS', 'err');
    } finally {
      setStockLoading(false);
    }
  };

  const handleAssignDevices = async () => {
    if (!stockModalDist || selectedDeviceIds.length === 0) return;
    setAssigning(true);
    try {
      const { data } = await axios.post(
        `${API}/api/distribuidores/${stockModalDist.id}/asignar-dispositivos`,
        { dispositivo_ids: selectedDeviceIds },
        authHeaders
      );
      showToast(data?.message || 'Dispositivos asignados correctamente.');
      await openStockModal(stockModalDist);
      fetchDistribuidores();
    } catch (err) {
      showToast(err?.response?.data?.detail || 'No se pudieron asignar los equipos', 'err');
    } finally {
      setAssigning(false);
    }
  };

  const handleRemoveDeviceFromDist = async (dev) => {
    if (!stockModalDist) return;
    try {
      await axios.delete(
        `${API}/api/distribuidores/${stockModalDist.id}/dispositivos/${dev.id}`,
        authHeaders
      );
      showToast(`GPS ${dev.imei} devuelto al almacén central CopAI.`);
      await openStockModal(stockModalDist);
      fetchDistribuidores();
    } catch (err) {
      showToast(err?.response?.data?.detail || 'No se pudo retirar el GPS', 'err');
    }
  };

  const handleBulkReturnDevices = async () => {
    if (!stockModalDist || selectedReturnIds.length === 0) return;
    setReturning(true);
    try {
      const { data } = await axios.post(
        `${API}/api/distribuidores/${stockModalDist.id}/retirar-dispositivos`,
        { dispositivo_ids: selectedReturnIds },
        authHeaders
      );
      showToast(data?.message || 'Dispositivos devueltos al almacén central CopAI.');
      await openStockModal(stockModalDist);
      fetchDistribuidores();
    } catch (err) {
      showToast(err?.response?.data?.detail || 'No se pudieron devolver los GPS', 'err');
    } finally {
      setReturning(false);
    }
  };

  const copyText = (text, key) => {
    navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1800);
  };

  if (!isSuperAdmin) {
    return (
      <div className="p-8 text-center text-slate-500">
        Acceso reservado exclusivamente para Superadministrador CopAI.
      </div>
    );
  }

  const filtered = distribuidores.filter((d) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      (d.nombre || '').toLowerCase().includes(q) ||
      (d.ruc_dni || '').toLowerCase().includes(q) ||
      (d.usuario_principal_email || '').toLowerCase().includes(q)
    );
  });

  const availableCentralModels = Array.from(
    new Set(centralStock.map((d) => (d.modelo || '').trim()).filter(Boolean))
  ).sort();

  const filteredCentralStock = centralStock.filter((d) => {
    if (stockModelFilter !== 'all' && (d.modelo || '').trim() !== stockModelFilter) return false;
    if (stockFeatureFilter === 'corte' && !d.tiene_corte_motor) return false;
    if (stockFeatureFilter === 'panico' && !d.tiene_boton_panico) return false;
    const q = stockSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (d.imei || '').toLowerCase().includes(q) ||
      (d.modelo || '').toLowerCase().includes(q) ||
      (d.numero_serie || '').toLowerCase().includes(q) ||
      (d.numero_sim || '').toLowerCase().includes(q) ||
      (d.iccid_sim || '').toLowerCase().includes(q)
    );
  });

  const filteredDistStock = distStock.filter((d) => {
    const inUse = Boolean(d.vehiculo_placa);
    if (distStockStatus === 'disponibles' && inUse) return false;
    if (distStockStatus === 'instalados' && !inUse) return false;
    const q = distStockSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (d.imei || '').toLowerCase().includes(q) ||
      (d.modelo || '').toLowerCase().includes(q) ||
      (d.vehiculo_placa || '').toLowerCase().includes(q) ||
      (d.empresa_nombre || '').toLowerCase().includes(q) ||
      (d.numero_sim || '').toLowerCase().includes(q)
    );
  });

  const selectFirstNFromFiltered = (count) => {
    const ids = filteredCentralStock.slice(0, count).map((d) => d.id);
    setSelectedDeviceIds(ids);
  };

  return (
    <div className="p-4 md:p-6 w-full space-y-5">
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-sky-600 bg-sky-50 border border-sky-200 px-2.5 py-0.5 rounded-full mb-1">
            <Store size={12} />
            <span>Modelo SaaS B2B · Independiente de Clientes CopAI</span>
          </div>
          <h1 className="text-xl md:text-2xl font-black text-slate-900">
            Socios Distribuidores
          </h1>
          <p className="text-xs md:text-sm text-slate-500">
            Crea cuentas independientes con su propio mini-panel (Web y App), asígnales stock GPS y controla su licencia sin mezclar tus clientes directos.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-sky-600 text-white text-sm font-bold shadow-sm transition-all active:scale-95 cursor-pointer"
        >
          <Plus size={18} />
          <span>Nuevo Distribuidor</span>
        </button>
      </div>

      {/* Feedback Banner */}
      {feedback.text && (
        <div
          className={`px-4 py-3 rounded-xl border text-sm font-semibold flex items-center justify-between ${
            feedback.type === 'err'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback({ type: '', text: '' })} className="cursor-pointer">
            <X size={16} />
          </button>
        </div>
      )}

      {/* Resumen KPI */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <p className="text-xs font-semibold text-slate-500">Distribuidores</p>
          <p className="text-2xl font-black text-slate-900 mt-1">{distribuidores.length}</p>
          <p className="text-[11px] text-emerald-600 font-semibold mt-0.5">
            {distribuidores.filter((d) => d.activo).length} activos
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <p className="text-xs font-semibold text-slate-500">GPS en Distribuidores</p>
          <p className="text-2xl font-black text-sky-600 mt-1">
            {distribuidores.reduce((acc, d) => acc + (d.total_dispositivos || 0), 0)}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {distribuidores.reduce((acc, d) => acc + (d.dispositivos_disponibles || 0), 0)} libres en stock
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <p className="text-xs font-semibold text-slate-500">Clientes de Socios</p>
          <p className="text-2xl font-black text-indigo-600 mt-1">
            {distribuidores.reduce((acc, d) => acc + (d.total_empresas || 0) + (d.total_particulares || 0), 0)}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Empresas + Particulares</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <p className="text-xs font-semibold text-slate-500">Vehículos Activos</p>
          <p className="text-2xl font-black text-emerald-600 mt-1">
            {distribuidores.reduce((acc, d) => acc + (d.total_vehiculos || 0), 0)}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Monitoreados en red SaaS</p>
        </div>
      </div>

      {/* Buscador */}
      <div className="relative max-w-md">
        <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por nombre, RUC/DNI o correo..."
          className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
        />
      </div>

      {/* Lista de Distribuidores */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-pulse">
          {[1, 2].map((n) => (
            <div key={n} className="h-52 bg-white rounded-2xl border border-slate-200" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-sky-50 text-sky-600 flex items-center justify-center mx-auto">
            <Store size={28} />
          </div>
          <h3 className="text-base font-bold text-slate-800">Aún no has creado socios distribuidores</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Registra tu primer distribuidor (ej. "Iván SAC"), asígnale un lote de equipos GPS de tu inventario y automáticamente recibirá su acceso al panel web y aplicación móvil.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold cursor-pointer"
          >
            <Plus size={15} />
            Crear Primer Distribuidor
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filtered.map((dist) => {
            const isActive = dist.activo && dist.estado_suscripcion !== 'vencido';
            return (
              <div
                key={dist.id}
                className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden flex flex-col"
              >
                {/* Franja superior de color */}
                <div className="h-2 w-full" style={{ backgroundColor: dist.color_primario || '#0F172A' }} />

                <div className="p-4 sm:p-5 flex-1 space-y-4">
                  {/* Header tarjeta */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <label
                        className="relative w-12 h-12 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden flex-shrink-0 cursor-pointer group"
                        title="Clic para cambiar logotipo del distribuidor"
                      >
                        {dist.logo_url ? (
                          <img
                            src={getAssetUrl(dist.logo_url)}
                            alt={dist.nombre}
                            className="w-full h-full object-contain p-1"
                          />
                        ) : (
                          <Store size={22} style={{ color: dist.color_primario || '#0F172A' }} />
                        )}
                        <div className="absolute inset-0 bg-slate-900/60 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                          <Upload size={14} className="text-white" />
                        </div>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml"
                          className="hidden"
                          onChange={(e) => handleUploadLogo(dist.id, e.target.files?.[0])}
                        />
                      </label>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-base font-black text-slate-900 truncate">{dist.nombre}</h3>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                              isActive
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            {dist.activo
                              ? dist.estado_suscripcion === 'vencido'
                                ? 'Licencia Vencida'
                                : 'Activo'
                              : 'Suspendido'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 mt-0.5">
                          {dist.ruc_dni && <span>RUC/DNI: {dist.ruc_dni}</span>}
                          {dist.telefono && (
                            <span className="inline-flex items-center gap-1">
                              <Phone size={11} /> {dist.telefono}
                            </span>
                          )}
                        </div>
                        {dist.usuario_principal_email && (
                          <div className="inline-flex items-center gap-1 text-[11px] text-sky-700 font-semibold mt-1">
                            <Mail size={11} />
                            <span className="truncate">{dist.usuario_principal_email}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => openEditModal(dist)}
                      className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                      title="Editar distribuidor"
                    >
                      <Edit2 size={16} />
                    </button>
                  </div>

                  {/* Mini KPIs del distribuidor (clicables para abrir el detalle en esa pestaña) */}
                  <div className="grid grid-cols-4 gap-2 text-center">
                    <button
                      type="button"
                      onClick={() => openDetailModal(dist, 'dispositivos')}
                      className="bg-sky-50/70 hover:bg-sky-100/70 border border-sky-100 rounded-xl p-2 transition-colors cursor-pointer"
                    >
                      <p className="text-base font-black text-sky-700 leading-none">{dist.total_dispositivos || 0}</p>
                      <p className="text-[10px] font-bold text-slate-500 mt-1">Stock GPS</p>
                      <p className="text-[9px] text-sky-600 font-semibold">{dist.dispositivos_disponibles || 0} libres</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => openDetailModal(dist, 'clientes')}
                      className="bg-indigo-50/70 hover:bg-indigo-100/70 border border-indigo-100 rounded-xl p-2 transition-colors cursor-pointer"
                    >
                      <p className="text-base font-black text-indigo-700 leading-none">{dist.total_empresas || 0}</p>
                      <p className="text-[10px] font-bold text-slate-500 mt-1">Empresas</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => openDetailModal(dist, 'clientes')}
                      className="bg-teal-50/70 hover:bg-teal-100/70 border border-teal-100 rounded-xl p-2 transition-colors cursor-pointer"
                    >
                      <p className="text-base font-black text-teal-700 leading-none">{dist.total_particulares || 0}</p>
                      <p className="text-[10px] font-bold text-slate-500 mt-1">Particulares</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => openDetailModal(dist, 'vehiculos')}
                      className="bg-emerald-50/70 hover:bg-emerald-100/70 border border-emerald-100 rounded-xl p-2 transition-colors cursor-pointer"
                    >
                      <p className="text-base font-black text-emerald-700 leading-none">{dist.total_vehiculos || 0}</p>
                      <p className="text-[10px] font-bold text-slate-500 mt-1">Vehículos</p>
                    </button>
                  </div>

                  {/* Licencia & acciones */}
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                      <Calendar size={12} className="text-slate-400" />
                      <span>
                        Plan <strong className="text-slate-700 uppercase">{dist.plan_servicio || 'anual'}</strong>
                        {dist.fecha_vencimiento ? ` · Vence ${dist.fecha_vencimiento}` : ' · Ilimitado'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => openDetailModal(dist, 'vehiculos')}
                        className="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        title="Ver vehículos, clientes y GPS de este distribuidor"
                      >
                        <Eye size={13} />
                        <span>Ver Detalle</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openStockModal(dist)}
                        className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Radio size={13} />
                        <span>Asignar GPS</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSuscripcion(dist, 'renovar', 'anual')}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-indigo-600 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                        title="Renovar licencia SaaS por +1 Año"
                      >
                        <Zap size={12} className="text-amber-400" />
                        <span>+1 Año</span>
                      </button>
                      {dist.activo ? (
                        <button
                          type="button"
                          onClick={() => handleSuscripcion(dist, 'suspender')}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          title="Suspender acceso del distribuidor y sus clientes"
                        >
                          <PauseCircle size={13} />
                          <span>Pausar</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleSuscripcion(dist, 'reactivar')}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <PlayCircle size={13} />
                          <span>Reactivar</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL: Crear / Editar Distribuidor */}
      {showFormModal && (
        <div className="fixed inset-0 z-[120] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden my-auto">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Store size={20} className="text-sky-400" />
                <div>
                  <h2 className="text-base font-black">
                    {editingDist ? `Editar ${editingDist.nombre}` : 'Nuevo Socio Distribuidor'}
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    {editingDist
                      ? 'Actualiza la marca y licencia del distribuidor'
                      : 'Se creará su acceso propio y se enviará correo de bienvenida'}
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => setShowFormModal(false)} className="text-slate-400 hover:text-white cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">Nombre / Razón Social *</label>
                  <input
                    required
                    type="text"
                    value={form.nombre}
                    onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                    placeholder="Ej: Iván SAC - GPS Seguridad"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">RUC / DNI</label>
                  <input
                    type="text"
                    value={form.ruc_dni}
                    onChange={(e) => setForm({ ...form, ruc_dni: e.target.value })}
                    placeholder="20601234567"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Teléfono / WhatsApp</label>
                  <input
                    type="text"
                    value={form.telefono}
                    onChange={(e) => setForm({ ...form, telefono: e.target.value })}
                    placeholder="987654321"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Plan de Licencia SaaS</label>
                  <select
                    value={form.plan_servicio}
                    onChange={(e) => setForm({ ...form, plan_servicio: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-sky-500 focus:outline-none bg-white"
                  >
                    <option value="mensual">Mensual (30 días)</option>
                    <option value="trimestral">Trimestral (90 días)</option>
                    <option value="semestral">Semestral (180 días)</option>
                    <option value="anual">Anual (365 días)</option>
                    <option value="ilimitado">Ilimitado</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Color de Marca</label>
                  <div className="flex items-center gap-1.5 flex-wrap pt-1">
                    {COLOR_PRESETS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setForm({ ...form, color_primario: c })}
                        className={`w-6 h-6 rounded-full border-2 cursor-pointer transition-transform ${
                          form.color_primario === c ? 'border-slate-900 scale-115' : 'border-transparent'
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Logotipo del Distribuidor (PNG, JPG o WEBP)
                  </label>
                  <div className="flex items-center gap-3 p-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/70">
                    <div className="w-14 h-14 rounded-xl bg-white border border-slate-200 flex items-center justify-center overflow-hidden flex-shrink-0">
                      {pendingLogoPreview ? (
                        <img src={pendingLogoPreview} alt="Vista previa" className="w-full h-full object-contain p-1" />
                      ) : (
                        <Store size={22} style={{ color: form.color_primario || '#0F172A' }} />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-sky-600 text-white text-xs font-bold cursor-pointer transition-colors">
                        <Upload size={13} />
                        <span>{pendingLogoPreview ? 'Cambiar Logo' : 'Subir Logo'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml"
                          className="hidden"
                          onChange={(e) => handleSelectModalLogo(e.target.files?.[0])}
                        />
                      </label>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Aparecerá dentro del panel web y móvil del distribuidor y de sus clientes particulares.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {!editingDist && (
                <div className="p-3.5 rounded-xl bg-sky-50/70 border border-sky-200 space-y-3">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-sky-900">
                    <KeyRound size={14} />
                    <span>Cuenta de Acceso del Distribuidor (Web y App)</span>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Nombre del Titular *</label>
                    <input
                      required
                      type="text"
                      value={form.usuario_nombre}
                      onChange={(e) => setForm({ ...form, usuario_nombre: e.target.value })}
                      placeholder="Ej: Iván Quispe"
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-sky-500 focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Correo de Acceso *</label>
                      <input
                        required
                        type="email"
                        name="copai_distribuidor_email"
                        autoComplete="off"
                        readOnly={!form.usuario_email}
                        onFocus={(e) => e.target.removeAttribute('readonly')}
                        value={form.usuario_email}
                        onChange={(e) => setForm({ ...form, usuario_email: e.target.value })}
                        placeholder="ivan@ivansac.com"
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-sky-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Contraseña Inicial *</label>
                      <input
                        required
                        minLength={6}
                        type="text"
                        name="copai_distribuidor_secret"
                        autoComplete="off"
                        value={form.usuario_password}
                        onChange={(e) => setForm({ ...form, usuario_password: e.target.value })}
                        placeholder="Mínimo 6 caracteres"
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-mono focus:ring-2 focus:ring-sky-500 focus:outline-none"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-sky-800">
                    ✉️ Se enviará automáticamente un correo con sus credenciales y enlaces de descarga. Él podrá cambiar su clave en cualquier momento desde <strong>Mi Perfil</strong>.
                  </p>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-sky-600 text-white text-sm font-bold disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Guardando...' : editingDist ? 'Guardar Cambios' : 'Crear Distribuidor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Credenciales Generadas */}
      {createdCredentials && (
        <div className="fixed inset-0 z-[130] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-emerald-200 w-full max-w-md p-5 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                <CheckCircle2 size={24} />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900">¡Distribuidor Activado!</h3>
                <p className="text-xs text-slate-500">Correo de bienvenida enviado automáticamente</p>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Distribuidor:</span>
                <strong className="text-slate-900">{createdCredentials.nombre}</strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Correo:</span>
                <div className="flex items-center gap-1.5">
                  <strong className="font-mono text-slate-900">{createdCredentials.email}</strong>
                  <button
                    type="button"
                    onClick={() => copyText(createdCredentials.email, 'email')}
                    className="p-1 text-slate-400 hover:text-sky-600 cursor-pointer"
                  >
                    {copiedKey === 'email' ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Contraseña:</span>
                <div className="flex items-center gap-1.5">
                  <strong className="font-mono bg-slate-200 px-2 py-0.5 rounded text-slate-900">
                    {createdCredentials.password}
                  </strong>
                  <button
                    type="button"
                    onClick={() => copyText(createdCredentials.password, 'pass')}
                    className="p-1 text-slate-400 hover:text-sky-600 cursor-pointer"
                  >
                    {copiedKey === 'pass' ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setCreatedCredentials(null)}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Ver Detalle Completo del Distribuidor (Supervisión Silenciosa Superadmin) */}
      {detailModalDist && (() => {
        const allDistAlerts = Array.isArray(detailData?.alertas) ? detailData.alertas : [];
        const pendingAlertsCount = detailData?.alertas_pendientes_count ?? 0;
        const filteredDistAlerts = allDistAlerts.filter((a) => {
          if (detailAlertFilter === 'pendientes') return a.estado === 'pendiente' && a.tipo !== 'exceso_velocidad';
          if (detailAlertFilter === 'atendidas') return a.estado !== 'pendiente' || a.tipo === 'exceso_velocidad';
          return true;
        });
        const distMotorCmds = Array.isArray(detailData?.comandos_motor) ? detailData.comandos_motor : [];

        return (
          <div
            onClick={() => setDetailModalDist(null)}
            className="fixed inset-0 z-[126] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-6xl h-[88vh] flex flex-col overflow-hidden"
            >
              {/* Cabecera */}
              <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 flex-shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-white p-1 flex items-center justify-center overflow-hidden flex-shrink-0">
                    {detailModalDist.logo_url ? (
                      <img
                        src={getAssetUrl(detailModalDist.logo_url)}
                        alt={detailModalDist.nombre}
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <Store size={20} style={{ color: detailModalDist.color_primario || '#0F172A' }} />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base font-black truncate">{detailModalDist.nombre}</h2>
                    <p className="text-[11px] text-slate-400 truncate">
                      Supervisión silenciosa Superadmin · {detailModalDist.usuario_principal_email || 'Socio SaaS'} (sus alertas NO suenan en tu cuenta)
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const distId = detailModalDist.id;
                      setDetailModalDist(null);
                      navigate(`/monitoreo?distribuidor=${distId}`);
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <MapPin size={13} />
                    <span className="hidden sm:inline">Ver en Mapa</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailModalDist(null)}
                    className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              {/* Pestañas */}
              <div className="px-6 pt-3 pb-2.5 border-b border-slate-200 bg-slate-50 flex items-center gap-2 flex-wrap flex-shrink-0">
                {[
                  { key: 'vehiculos', label: `Vehículos (${detailData?.vehiculos?.length ?? detailModalDist.total_vehiculos ?? 0})`, icon: Truck },
                  { key: 'clientes', label: `Clientes (${(detailData?.empresas?.length ?? 0) + (detailData?.particulares?.length ?? 0) || ((detailModalDist.total_empresas || 0) + (detailModalDist.total_particulares || 0))})`, icon: Building2 },
                  { key: 'dispositivos', label: `Stock GPS (${detailData?.dispositivos?.length ?? detailModalDist.total_dispositivos ?? 0})`, icon: Radio },
                  { key: 'alertas', label: `Alertas (${allDistAlerts.length})`, badge: pendingAlertsCount, icon: AlertTriangle },
                  { key: 'motor', label: `Corte Motor (${distMotorCmds.length})`, icon: Lock },
                ].map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setDetailTab(t.key)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                      detailTab === t.key
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <t.icon size={13} />
                    <span>{t.label}</span>
                    {t.badge > 0 && (
                      <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-black">
                        {t.badge}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {/* Contenido */}
              <div className="p-5 overflow-y-auto flex-1">
                {detailLoading ? (
                  <p className="text-center py-12 text-sm text-slate-400">Cargando información de {detailModalDist.nombre}...</p>
                ) : !detailData ? (
                  <p className="text-center py-12 text-sm text-rose-500">No se pudo cargar el detalle.</p>
                ) : detailTab === 'vehiculos' ? (
                  detailData.vehiculos.length === 0 ? (
                    <div className="text-center py-12 text-slate-400 space-y-2">
                      <Truck size={36} className="mx-auto opacity-30" />
                      <p className="text-sm font-bold text-slate-600">Este distribuidor aún no tiene vehículos registrados</p>
                      <p className="text-xs">Cuando {detailModalDist.nombre} cree sus clientes y vincule sus GPS, aparecerán aquí en tiempo real.</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                      {detailData.vehiculos.map((v) => (
                        <div key={v.id} className="p-3.5 rounded-xl border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`w-2 h-2 rounded-full ${v.motor_cortado ? 'bg-rose-600' : v.online ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'}`} />
                              <span className="font-mono font-black text-slate-900 text-sm">{v.placa}</span>
                              <span className="text-xs text-slate-500">{[v.marca, v.modelo, v.color].filter(Boolean).join(' · ') || v.tipo}</span>
                              {v.motor_cortado && (
                                <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-bold">Motor Bloqueado</span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 text-xs text-slate-500 mt-1 flex-wrap">
                              <span className="font-semibold text-slate-700">Cliente: {v.empresa_nombre}</span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-bold uppercase">{v.empresa_tipo}</span>
                              {v.imei && <span className="font-mono text-[11px] text-sky-700">IMEI: {v.imei} ({v.modelo_gps})</span>}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                              v.motor_cortado
                                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                : v.online
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-slate-100 text-slate-500'
                            }`}>
                              {v.motor_cortado
                                ? '🔒 Bloqueado'
                                : v.online
                                ? (v.velocidad > 0 ? `${v.velocidad} km/h` : v.ignicion ? 'Motor ON' : 'En línea')
                                : 'Sin señal'}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setDetailModalDist(null);
                                navigate(`/monitoreo?vehiculo=${v.id}`);
                              }}
                              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-indigo-600 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <MapPin size={12} />
                              <span>Mapa</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : detailTab === 'clientes' ? (
                  detailData.empresas.length === 0 && detailData.particulares.length === 0 ? (
                    <div className="text-center py-12 text-slate-400 space-y-2">
                      <Building2 size={36} className="mx-auto opacity-30" />
                      <p className="text-sm font-bold text-slate-600">Aún no ha registrado empresas ni clientes particulares</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {[...detailData.empresas, ...detailData.particulares].map((c) => (
                        <div key={c.id} className="p-3.5 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-slate-900 text-sm truncate">{c.nombre}</span>
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${c.tipo === 'particular' ? 'bg-teal-50 text-teal-700 border border-teal-200' : 'bg-indigo-50 text-indigo-700 border border-indigo-200'}`}>
                                {c.tipo === 'particular' ? 'Particular' : 'Empresa'}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {c.documento ? `Doc: ${c.documento} · ` : ''}
                              {c.telefono ? `Tel: ${c.telefono} · ` : ''}
                              <strong>{c.total_vehiculos}</strong> vehículo(s)
                            </p>
                          </div>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${c.activo ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                            {c.activo ? 'Activo' : 'Pausa'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )
                ) : detailTab === 'dispositivos' ? (
                  detailData.dispositivos.length === 0 ? (
                    <div className="text-center py-12 text-slate-400 space-y-3">
                      <Radio size={36} className="mx-auto opacity-30" />
                      <p className="text-sm font-bold text-slate-600">Sin dispositivos GPS en stock</p>
                      <button
                        type="button"
                        onClick={() => {
                          const d = detailModalDist;
                          setDetailModalDist(null);
                          openStockModal(d);
                        }}
                        className="px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-bold cursor-pointer"
                      >
                        Asignar GPS Ahora
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                      {detailData.dispositivos.map((d) => (
                        <div key={d.id} className="p-3 rounded-xl border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div>
                            <span className="font-mono font-bold text-slate-900">{d.imei}</span>
                            <span className="text-slate-400 mx-1.5">·</span>
                            <span className="font-semibold text-slate-700">{d.modelo}</span>
                            {d.empresa_nombre && <span className="text-slate-500 ml-2">({d.empresa_nombre})</span>}
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {d.tiene_boton_panico && <span className="px-2 py-0.5 rounded-full bg-red-50 text-red-700 text-[10px] font-bold">Pánico</span>}
                            {d.tiene_corte_motor && <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">Corte Motor</span>}
                            {d.vehiculo_placa ? (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                En {d.vehiculo_placa}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">
                                Disponible
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : detailTab === 'alertas' ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                      <p className="text-xs text-slate-500">
                        Auditoría silenciosa de eventos de <strong>{detailModalDist.nombre}</strong> (las notificaciones y sirenas las gestiona exclusivamente el socio).
                      </p>
                      <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                        {[
                          { id: 'all', label: `Todas (${allDistAlerts.length})` },
                          { id: 'pendientes', label: `Pendientes (${pendingAlertsCount})` },
                          { id: 'atendidas', label: `Atendidas / Info (${Math.max(0, allDistAlerts.length - pendingAlertsCount)})` },
                        ].map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setDetailAlertFilter(f.id)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                              detailAlertFilter === f.id ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {filteredDistAlerts.length === 0 ? (
                      <div className="text-center py-12 text-slate-400 space-y-2">
                        <CheckCircle2 size={36} className="mx-auto opacity-30 text-emerald-500" />
                        <p className="text-sm font-bold text-slate-600">Sin alertas en esta vista</p>
                        <p className="text-xs">No hay registros de alertas para este filtro en la cartera del socio.</p>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {filteredDistAlerts.map((a) => {
                          const meta = ALERT_TYPE_META[a.tipo] || { label: a.tipo, cls: 'bg-slate-100 text-slate-700 border-slate-200' };
                          const isPending = a.estado === 'pendiente' && a.tipo !== 'exceso_velocidad';
                          return (
                            <div
                              key={a.id}
                              className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                                isPending ? 'bg-rose-50/40 border-rose-200' : 'bg-white border-slate-200'
                              }`}
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className={`px-2 py-0.5 rounded-md border text-[11px] font-extrabold ${meta.cls}`}>
                                    {meta.label}
                                  </span>
                                  <span className="font-mono font-black text-slate-900 text-sm">{a.placa}</span>
                                  <span className="text-xs font-semibold text-slate-600">{a.empresa_nombre}</span>
                                  {a.velocidad != null && a.tipo === 'exceso_velocidad' && (
                                    <span className="text-[11px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                                      {a.velocidad} km/h
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-3 text-[11px] text-slate-500 flex-wrap">
                                  <span className="inline-flex items-center gap-1">
                                    <Clock size={11} /> {formatPeruDateTime(a.fecha_hora, false)}
                                  </span>
                                  {a.usuario_atendio_nombre && (
                                    <span>Atendió: <strong className="text-slate-700">{a.usuario_atendio_nombre}</strong></span>
                                  )}
                                  {a.observaciones_atencion && (
                                    <span className="text-slate-600 truncate max-w-md">{a.observaciones_atencion}</span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-2 flex-shrink-0">
                                <span
                                  className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold uppercase ${
                                    isPending
                                      ? 'bg-rose-600 text-white'
                                      : a.estado === 'falsa_alarma'
                                      ? 'bg-slate-200 text-slate-700'
                                      : 'bg-emerald-100 text-emerald-800'
                                  }`}
                                >
                                  {a.tipo === 'exceso_velocidad' ? 'Aviso' : isPending ? 'Pendiente' : a.estado.replace('_', ' ')}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDetailModalDist(null);
                                    navigate(`/monitoreo?vehiculo=${a.vehiculo_id}`);
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-indigo-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <MapPin size={11} />
                                  <span>Mapa</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  /* Pestaña Corte Motor */
                  distMotorCmds.length === 0 ? (
                    <div className="text-center py-12 text-slate-400 space-y-2">
                      <Lock size={36} className="mx-auto opacity-30" />
                      <p className="text-sm font-bold text-slate-600">Sin comandos de motor registrados</p>
                      <p className="text-xs">Aquí verás la auditoría de apagados y desbloqueos remotos realizados por este socio o sus clientes.</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {distMotorCmds.map((c) => {
                        const isCut = c.accion === 'apagar_motor';
                        return (
                          <div key={c.id} className="p-3.5 rounded-xl border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 text-xs">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-extrabold ${
                                  isCut ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                                }`}>
                                  {isCut ? <Lock size={11} /> : <Unlock size={11} />}
                                  <span>{isCut ? 'Bloquear / Apagar' : 'Desbloquear'}</span>
                                </span>
                                <span className="font-mono font-black text-slate-900 text-sm">{c.placa}</span>
                                <span className="text-slate-600 font-semibold">{c.empresa_nombre}</span>
                              </div>
                              <p className="text-[11px] text-slate-500">
                                Ejecutado por <strong className="text-slate-700">{c.usuario_nombre}</strong> · Velocidad: {c.velocidad_al_solicitar ?? 0} km/h
                                {c.respuesta_gps ? ` · GPS: ${c.respuesta_gps}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 flex-shrink-0">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                                c.estado === 'confirmado'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : c.estado === 'enviado'
                                  ? 'bg-sky-100 text-sky-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}>
                                {c.estado}
                              </span>
                              <span className="text-[11px] text-slate-400 tabular-nums">
                                {formatPeruDateTime(c.created_at, false)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL GRANDE DE ESCRITORIO: Asignar / Gestionar Stock GPS Masivo (50–200+ equipos) */}
      {stockModalDist && (() => {
        const selectableReturnable = filteredDistStock.filter((d) => !d.vehiculo_placa);
        return (
          <div className="fixed inset-0 z-[125] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
            <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-6xl h-[88vh] flex flex-col overflow-hidden">
              {/* Cabecera */}
              <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between flex-shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-sky-500/20 border border-sky-400/30 flex items-center justify-center text-sky-300">
                    <ArrowRightLeft size={20} />
                  </div>
                  <div>
                    <h2 className="text-base font-black">Gestión Masiva de Stock GPS · {stockModalDist.nombre}</h2>
                    <p className="text-xs text-slate-400">
                      Transfiere desde 1 hasta 50+ equipos GPS del almacén central CopAI en segundos
                    </p>
                  </div>
                </div>
                <button type="button" onClick={() => setStockModalDist(null)} className="p-1.5 text-slate-400 hover:text-white cursor-pointer">
                  <X size={20} />
                </button>
              </div>

              {/* Cuerpo 2 Paneles a Pantalla Completa */}
              <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-5 flex-1 min-h-0 overflow-hidden">
                {/* Columna Izquierda: Almacén Central CopAI Disponible */}
                <div className="border border-slate-200 rounded-2xl p-4 flex flex-col min-h-0 bg-slate-50/60">
                  <div className="flex items-center justify-between gap-2 mb-3 flex-shrink-0">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                      Almacén CopAI Disponible ({filteredCentralStock.length} / {centralStock.length})
                    </h3>
                    {selectedDeviceIds.length > 0 && (
                      <span className="text-xs font-extrabold text-sky-800 bg-sky-100 border border-sky-200 px-2.5 py-0.5 rounded-full">
                        {selectedDeviceIds.length} seleccionados
                      </span>
                    )}
                  </div>

                  {/* Filtros: Buscador + Modelo + Extras */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 mb-2.5 flex-shrink-0">
                    <div className="relative sm:col-span-6">
                      <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={stockSearch}
                        onChange={(e) => setStockSearch(e.target.value)}
                        placeholder="Buscar IMEI, SIM, serie..."
                        className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                      />
                    </div>
                    <select
                      value={stockModelFilter}
                      onChange={(e) => setStockModelFilter(e.target.value)}
                      className="sm:col-span-3 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500"
                    >
                      <option value="all">Modelo: Todos</option>
                      {availableCentralModels.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                    <select
                      value={stockFeatureFilter}
                      onChange={(e) => setStockFeatureFilter(e.target.value)}
                      className="sm:col-span-3 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500"
                    >
                      <option value="all">Extras: Todos</option>
                      <option value="corte">Con Corte Motor</option>
                      <option value="panico">Con Pánico</option>
                    </select>
                  </div>

                  {/* Botones de Selección Rápida Masiva */}
                  {filteredCentralStock.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap mb-2.5 flex-shrink-0">
                      <span className="text-[11px] font-bold text-slate-500 mr-1">Selección rápida:</span>
                      {[10, 25, 50].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => selectFirstNFromFiltered(n)}
                          className="px-2.5 py-1 rounded-lg bg-white hover:bg-sky-50 border border-slate-200 hover:border-sky-300 text-[11px] font-bold text-slate-700 hover:text-sky-700 cursor-pointer transition-colors"
                        >
                          +{Math.min(n, filteredCentralStock.length)}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setSelectedDeviceIds(filteredCentralStock.map((d) => d.id))}
                        className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer transition-colors"
                      >
                        Todos ({filteredCentralStock.length})
                      </button>
                      {selectedDeviceIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedDeviceIds([])}
                          className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer transition-colors"
                        >
                          Limpiar
                        </button>
                      )}
                    </div>
                  )}

                  {/* Tabla Compacta de Alta Densidad (12-16 filas visibles) */}
                  <div className="flex-1 min-h-0 overflow-y-auto bg-white border border-slate-200 rounded-xl">
                    {stockLoading ? (
                      <p className="text-xs text-slate-400 text-center py-12">Cargando stock central...</p>
                    ) : filteredCentralStock.length === 0 ? (
                      <p className="text-xs text-slate-400 text-center py-12 px-4">
                        No hay equipos libres que coincidan con el filtro. Registra nuevos GPS en &quot;Dispositivos GPS&quot;.
                      </p>
                    ) : (
                      <table className="w-full text-xs">
                        <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                          <tr>
                            <th className="w-9 py-2 px-2.5 text-center">Sel</th>
                            <th className="py-2 px-2 text-left">IMEI</th>
                            <th className="py-2 px-2 text-left">Modelo</th>
                            <th className="py-2 px-2 text-left">SIM</th>
                            <th className="py-2 px-2 text-right">Funciones</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredCentralStock.map((dev) => {
                            const checked = selectedDeviceIds.includes(dev.id);
                            return (
                              <tr
                                key={dev.id}
                                onClick={() => {
                                  setSelectedDeviceIds((prev) =>
                                    prev.includes(dev.id)
                                      ? prev.filter((id) => id !== dev.id)
                                      : [...prev, dev.id]
                                  );
                                }}
                                className={`cursor-pointer transition-colors ${
                                  checked ? 'bg-sky-50/90' : 'hover:bg-slate-50'
                                }`}
                              >
                                <td className="py-2 px-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => {
                                      setSelectedDeviceIds((prev) =>
                                        prev.includes(dev.id)
                                          ? prev.filter((id) => id !== dev.id)
                                          : [...prev, dev.id]
                                      );
                                    }}
                                    className="rounded border-slate-300 text-sky-600 focus:ring-sky-500 cursor-pointer"
                                  />
                                </td>
                                <td className="py-2 px-2 font-mono font-bold text-slate-800 whitespace-nowrap">{dev.imei}</td>
                                <td className="py-2 px-2 font-semibold text-slate-700 whitespace-nowrap">{dev.modelo}</td>
                                <td className="py-2 px-2 text-slate-500 font-mono truncate max-w-[115px]">{dev.numero_sim || '—'}</td>
                                <td className="py-2 px-2 text-right whitespace-nowrap space-x-1">
                                  {dev.tiene_corte_motor && (
                                    <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                                      Corte
                                    </span>
                                  )}
                                  {dev.tiene_boton_panico && (
                                    <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 text-[10px] font-bold">
                                      SOS
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={selectedDeviceIds.length === 0 || assigning}
                    onClick={handleAssignDevices}
                    className="mt-3 w-full py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-45 text-white text-xs sm:text-sm font-extrabold cursor-pointer transition-colors flex-shrink-0 shadow-sm"
                  >
                    {assigning
                      ? 'Transfiriendo...'
                      : selectedDeviceIds.length > 0
                      ? `Transferir ${selectedDeviceIds.length} GPS a ${stockModalDist.nombre}`
                      : `Selecciona equipos para transferir a ${stockModalDist.nombre}`}
                  </button>
                </div>

                {/* Columna Derecha: Stock ya asignado a este Distribuidor */}
                <div className="border border-slate-200 rounded-2xl p-4 flex flex-col min-h-0 bg-white">
                  <div className="flex items-center justify-between gap-2 mb-3 flex-shrink-0">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                      Stock Actual de {stockModalDist.nombre} ({filteredDistStock.length} / {distStock.length})
                    </h3>
                    {selectedReturnIds.length > 0 && (
                      <span className="text-xs font-extrabold text-rose-800 bg-rose-100 border border-rose-200 px-2.5 py-0.5 rounded-full">
                        {selectedReturnIds.length} a devolver
                      </span>
                    )}
                  </div>

                  {/* Buscador + Filtro Estado del Socio */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 mb-2.5 flex-shrink-0">
                    <div className="relative sm:col-span-7">
                      <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={distStockSearch}
                        onChange={(e) => setDistStockSearch(e.target.value)}
                        placeholder="Buscar IMEI, placa o cliente..."
                        className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
                      />
                    </div>
                    <select
                      value={distStockStatus}
                      onChange={(e) => setDistStockStatus(e.target.value)}
                      className="sm:col-span-5 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900"
                    >
                      <option value="all">Estado: Todos ({distStock.length})</option>
                      <option value="disponibles">Solo Disponibles ({distStock.filter((d) => !d.vehiculo_placa).length})</option>
                      <option value="instalados">Solo Instalados ({distStock.filter((d) => Boolean(d.vehiculo_placa)).length})</option>
                    </select>
                  </div>

                  {selectableReturnable.length > 0 && (
                    <div className="flex items-center justify-between gap-2 mb-2.5 flex-shrink-0">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedReturnIds(selectableReturnable.map((d) => d.id))}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                        >
                          Sel. disponibles ({selectableReturnable.length})
                        </button>
                        {selectedReturnIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedReturnIds([])}
                            className="px-2 py-1 rounded-lg text-slate-500 hover:text-slate-800 text-[11px] font-bold cursor-pointer"
                          >
                            Limpiar
                          </button>
                        )}
                      </div>
                      {selectedReturnIds.length > 0 && (
                        <button
                          type="button"
                          disabled={returning}
                          onClick={handleBulkReturnDevices}
                          className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-[11px] font-extrabold cursor-pointer"
                        >
                          {returning ? 'Devolviendo...' : `Devolver ${selectedReturnIds.length} a CopAI`}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Tabla Compacta de Stock del Distribuidor */}
                  <div className="flex-1 min-h-0 overflow-y-auto border border-slate-200 rounded-xl">
                    {stockLoading ? (
                      <p className="text-xs text-slate-400 text-center py-12">Cargando...</p>
                    ) : filteredDistStock.length === 0 ? (
                      <p className="text-xs text-slate-400 text-center py-12 px-4">
                        {distStock.length === 0
                          ? 'Este distribuidor aún no tiene dispositivos asignados.'
                          : 'No hay equipos con ese filtro.'}
                      </p>
                    ) : (
                      <table className="w-full text-xs">
                        <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                          <tr>
                            <th className="w-9 py-2 px-2.5 text-center">Sel</th>
                            <th className="py-2 px-2 text-left">IMEI</th>
                            <th className="py-2 px-2 text-left">Modelo</th>
                            <th className="py-2 px-2 text-left">Estado / Placa</th>
                            <th className="w-10 py-2 px-2 text-right"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredDistStock.map((dev) => {
                            const inUse = Boolean(dev.vehiculo_placa);
                            const checked = selectedReturnIds.includes(dev.id);
                            return (
                              <tr key={dev.id} className={checked ? 'bg-rose-50/70' : 'hover:bg-slate-50'}>
                                <td className="py-2 px-2.5 text-center">
                                  {!inUse ? (
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => {
                                        setSelectedReturnIds((prev) =>
                                          prev.includes(dev.id)
                                            ? prev.filter((id) => id !== dev.id)
                                            : [...prev, dev.id]
                                        );
                                      }}
                                      className="rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                                    />
                                  ) : (
                                    <span className="text-slate-300">—</span>
                                  )}
                                </td>
                                <td className="py-2 px-2 font-mono font-bold text-slate-800 whitespace-nowrap">{dev.imei}</td>
                                <td className="py-2 px-2 font-semibold text-slate-600 whitespace-nowrap">{dev.modelo}</td>
                                <td className="py-2 px-2">
                                  {inUse ? (
                                    <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold whitespace-nowrap">
                                      En {dev.vehiculo_placa}
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold whitespace-nowrap">
                                      Disponible
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 px-2 text-right">
                                  {!inUse && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveDeviceFromDist(dev)}
                                      className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                      title="Devolver al almacén central CopAI"
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
