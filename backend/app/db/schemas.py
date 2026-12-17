from pydantic import BaseModel, EmailStr, Field, PlainSerializer, field_validator
from typing import Optional, List, Annotated
from datetime import datetime, date, timezone


def _serialize_utc_datetime(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


UTCDateTime = Annotated[
    datetime,
    PlainSerializer(_serialize_utc_datetime, return_type=str, when_used="json")
]
OptionalUTCDateTime = Annotated[
    Optional[datetime],
    PlainSerializer(_serialize_utc_datetime, return_type=Optional[str], when_used="json")
]


# ============ DISTRIBUIDOR (SAAS B2B) ============
class DistribuidorCreate(BaseModel):
    nombre: str
    ruc_dni: Optional[str] = None
    email_contacto: Optional[EmailStr] = None
    telefono: Optional[str] = None
    logo_url: Optional[str] = None
    color_primario: Optional[str] = "#0F172A"
    plan_servicio: Optional[str] = "anual"
    fecha_vencimiento: Optional[date] = None
    corte_automatico: Optional[bool] = True
    # Cuenta inicial de acceso del Distribuidor
    usuario_nombre: str
    usuario_email: EmailStr
    usuario_password: str


class DistribuidorUpdate(BaseModel):
    nombre: Optional[str] = None
    ruc_dni: Optional[str] = None
    email_contacto: Optional[EmailStr] = None
    telefono: Optional[str] = None
    logo_url: Optional[str] = None
    color_primario: Optional[str] = None
    plan_servicio: Optional[str] = None
    fecha_vencimiento: Optional[date] = None
    corte_automatico: Optional[bool] = None
    activo: Optional[bool] = None


class DistribuidorAsignarDispositivos(BaseModel):
    dispositivo_ids: List[int]


class DistribuidorOut(BaseModel):
    id: int
    nombre: str
    ruc_dni: Optional[str] = None
    email_contacto: Optional[str] = None
    telefono: Optional[str] = None
    logo_url: Optional[str] = None
    color_primario: Optional[str] = "#0F172A"
    plan_servicio: Optional[str] = "anual"
    fecha_vencimiento: Optional[date] = None
    corte_automatico: Optional[bool] = True
    activo: bool
    created_at: OptionalUTCDateTime = None
    dias_restantes: Optional[int] = None
    estado_suscripcion: Optional[str] = "al_dia"
    total_empresas: Optional[int] = 0
    total_particulares: Optional[int] = 0
    total_dispositivos: Optional[int] = 0
    dispositivos_disponibles: Optional[int] = 0
    total_vehiculos: Optional[int] = 0
    usuario_principal_email: Optional[str] = None
    usuario_principal_nombre: Optional[str] = None

    class Config:
        from_attributes = True


# ============ EMPRESA ============
class EmpresaBase(BaseModel):
    nombre: str
    slug: str
    tipo: Optional[str] = "flota"
    documento: Optional[str] = None
    telefono: Optional[str] = None
    logo_url: Optional[str] = None
    banner_url: Optional[str] = None
    slogan: Optional[str] = None
    servicios: Optional[str] = None
    color_primario: Optional[str] = "#1E40AF"
    color_secundario: Optional[str] = "#FFFFFF"
    color_terciario: Optional[str] = None
    limite_velocidad: Optional[int] = 90
    plan_servicio: Optional[str] = "mensual"
    fecha_vencimiento: Optional[date] = None
    corte_automatico: Optional[bool] = True

class EmpresaCreate(BaseModel):
    nombre: str
    slug: Optional[str] = None
    tipo: Optional[str] = "flota"
    documento: Optional[str] = None
    telefono: Optional[str] = None
    logo_url: Optional[str] = None
    banner_url: Optional[str] = None
    slogan: Optional[str] = None
    servicios: Optional[str] = None
    color_primario: Optional[str] = "#1E40AF"
    color_secundario: Optional[str] = "#FFFFFF"
    color_terciario: Optional[str] = None
    limite_velocidad: Optional[int] = 90
    plan_servicio: Optional[str] = "mensual"
    fecha_vencimiento: Optional[date] = None
    corte_automatico: Optional[bool] = True
    # Optional initial Gerente user creation
    gerente_nombre: Optional[str] = None
    gerente_email: Optional[EmailStr] = None
    gerente_password: Optional[str] = None

class ClienteParticularCreate(BaseModel):
    # Datos del Cliente / Propietario
    nombre: str
    documento: Optional[str] = None # DNI / RUC
    telefono: Optional[str] = None
    email: EmailStr
    password: str
    limite_velocidad: Optional[int] = 90
    plan_servicio: Optional[str] = "mensual"
    fecha_vencimiento: Optional[date] = None
    corte_automatico: Optional[bool] = True
    # Datos del Vehículo
    placa: str
    marca: Optional[str] = None
    modelo: Optional[str] = None
    color: Optional[str] = None
    tipo_vehiculo: Optional[str] = "sedan"
    anio: Optional[int] = None
    # GPS asignado
    dispositivo_id: Optional[int] = None
    imei: Optional[str] = None
    modelo_gps: Optional[str] = Field(None, max_length=50)

class ParticularVehiculoCreate(BaseModel):
    placa: str
    marca: Optional[str] = None
    modelo: Optional[str] = None
    color: Optional[str] = None
    tipo_vehiculo: Optional[str] = "sedan"
    anio: Optional[int] = None
    dispositivo_id: Optional[int] = None
    imei: Optional[str] = None
    modelo_gps: Optional[str] = Field(None, max_length=50)

class ParticularVehiculoUpdate(BaseModel):
    placa: Optional[str] = None
    marca: Optional[str] = None
    modelo: Optional[str] = None
    color: Optional[str] = None
    tipo_vehiculo: Optional[str] = None
    anio: Optional[int] = None
    dispositivo_id: Optional[int] = None
    imei: Optional[str] = None
    modelo_gps: Optional[str] = Field(None, max_length=50)
    desvincular_gps: Optional[bool] = False

class ParticularUsuarioCreate(BaseModel):
    nombre: str
    email: EmailStr
    password: str

class EmpresaUpdate(BaseModel):
    nombre: Optional[str] = None
    slug: Optional[str] = None
    tipo: Optional[str] = None
    documento: Optional[str] = None
    telefono: Optional[str] = None
    logo_url: Optional[str] = None
    banner_url: Optional[str] = None
    slogan: Optional[str] = None
    servicios: Optional[str] = None
    color_primario: Optional[str] = None
    color_secundario: Optional[str] = None
    color_terciario: Optional[str] = None
    limite_velocidad: Optional[int] = None
    plan_servicio: Optional[str] = None
    fecha_vencimiento: Optional[date] = None
    corte_automatico: Optional[bool] = None
    activo: Optional[bool] = None

class SuscripcionAccionRequest(BaseModel):
    accion: str = "renovar" # 'renovar' | 'suspender' | 'reactivar' | 'configurar'
    plan_servicio: Optional[str] = "mensual" # 'mensual' | 'trimestral' | 'semestral' | 'anual' | 'ilimitado'
    fecha_vencimiento: Optional[date] = None
    corte_automatico: Optional[bool] = True

class EmpresaPublicPortal(BaseModel):
    id: int
    nombre: str
    slug: str
    logo_url: Optional[str] = None
    banner_url: Optional[str] = None
    color_primario: Optional[str] = "#1E40AF"
    color_secundario: Optional[str] = "#FFFFFF"
    color_terciario: Optional[str] = None
    slogan: Optional[str] = None
    servicios: Optional[str] = None
    telefono: Optional[str] = None
    documento: Optional[str] = None
    total_vehiculos: Optional[int] = 0
    limite_velocidad: Optional[int] = 90
    class Config:
        from_attributes = True

class LimiteVelocidadUpdate(BaseModel):
    limite_velocidad: int

class Empresa(EmpresaBase):
    id: int
    activo: bool
    dias_restantes: Optional[int] = None
    estado_suscripcion: Optional[str] = "al_dia"
    class Config:
        from_attributes = True

class EmpresaOut(EmpresaBase):
    id: int
    distribuidor_id: Optional[int] = None
    distribuidor_nombre: Optional[str] = None
    activo: bool
    created_at: OptionalUTCDateTime = None
    total_vehiculos: Optional[int] = 0
    total_dispositivos: Optional[int] = 0
    total_usuarios: Optional[int] = 0
    dias_restantes: Optional[int] = None
    estado_suscripcion: Optional[str] = "al_dia"
    class Config:
        from_attributes = True


# ============ USUARIO ============
class UsuarioBase(BaseModel):
    email: EmailStr
    nombre: str
    rol: str

class UsuarioCreate(UsuarioBase):
    password: str
    empresa_id: Optional[int] = None
    vehiculo_ids: Optional[List[int]] = None

class UsuarioUpdate(BaseModel):
    email: Optional[EmailStr] = None
    nombre: Optional[str] = None
    rol: Optional[str] = None
    password: Optional[str] = None
    activo: Optional[bool] = None
    empresa_id: Optional[int] = None
    vehiculo_ids: Optional[List[int]] = None

class UsuarioVehiculoRef(BaseModel):
    id: int
    placa: str
    padron: Optional[str] = None
    marca: Optional[str] = None
    modelo: Optional[str] = None

class UsuarioOut(UsuarioBase):
    id: int
    empresa_id: Optional[int] = None
    distribuidor_id: Optional[int] = None
    distribuidor_nombre: Optional[str] = None
    empresa_nombre: Optional[str] = None
    empresa_slug: Optional[str] = None
    empresa_tipo: Optional[str] = None
    vehiculo_ids: List[int] = []
    vehiculos_asignados: List[UsuarioVehiculoRef] = []
    activo: bool
    class Config:
        from_attributes = True

class UsuarioLogin(BaseModel):
    email: EmailStr
    password: str

class UsuarioToken(BaseModel):
    access_token: str
    token_type: str = "bearer"
    usuario: UsuarioOut
    empresa: Optional[Empresa] = None


# ============ DISPOSITIVO ============
class DispositivoCreate(BaseModel):
    empresa_id: Optional[int] = None
    distribuidor_id: Optional[int] = None
    imei: str = Field(..., pattern=r"^\d{15}$")
    numero_serie: str
    modelo: str = "FMC130"
    version_firmware: Optional[str] = None
    numero_sim: Optional[str] = Field(None, max_length=30, description="MSISDN internacional M2M o número SIM nacional (texto de longitud variable, sin exigir +51)")
    operador_sim: Optional[str] = None
    iccid_sim: Optional[str] = Field(None, min_length=15, max_length=25, pattern=r"^\d{15,25}$")
    apn_sim: Optional[str] = Field(None, max_length=100, description="APN de la SIM para configuración de equipos Teltonika")
    plan_sim: Optional[str] = None
    costo_sim: Optional[float] = None
    fecha_activacion_sim: Optional[date] = None
    fecha_vencimiento_sim: Optional[date] = None
    tiene_boton_panico: bool = True
    tiene_corte_motor: bool = False
    fecha_compra: Optional[date] = None
    notas: Optional[str] = None

    @field_validator("numero_sim", "apn_sim", "iccid_sim", mode="before")
    @classmethod
    def normalize_optional_sim_strings(cls, value):
        if value is None:
            return None
        cleaned = str(value).strip()
        return cleaned if cleaned else None

class DispositivoUpdate(BaseModel):
    empresa_id: Optional[int] = None
    distribuidor_id: Optional[int] = None
    imei: Optional[str] = Field(None, pattern=r"^\d{15}$")
    numero_serie: Optional[str] = None
    modelo: Optional[str] = None
    version_firmware: Optional[str] = None
    numero_sim: Optional[str] = Field(None, max_length=30, description="MSISDN internacional M2M o número SIM nacional (texto de longitud variable, sin exigir +51)")
    operador_sim: Optional[str] = None
    iccid_sim: Optional[str] = Field(None, min_length=15, max_length=25, pattern=r"^\d{15,25}$")
    apn_sim: Optional[str] = Field(None, max_length=100, description="APN de la SIM para configuración de equipos Teltonika")
    plan_sim: Optional[str] = None
    costo_sim: Optional[float] = None
    fecha_activacion_sim: Optional[date] = None
    fecha_vencimiento_sim: Optional[date] = None
    tiene_boton_panico: Optional[bool] = None
    tiene_corte_motor: Optional[bool] = None
    fecha_compra: Optional[date] = None
    notas: Optional[str] = None
    estado: Optional[str] = None

    @field_validator("numero_sim", "apn_sim", "iccid_sim", mode="before")
    @classmethod
    def normalize_optional_sim_strings(cls, value):
        if value is None:
            return None
        cleaned = str(value).strip()
        return cleaned if cleaned else None

class DispositivoOut(BaseModel):
    id: int
    empresa_id: Optional[int] = None
    empresa_nombre: Optional[str] = None
    distribuidor_id: Optional[int] = None
    distribuidor_nombre: Optional[str] = None
    imei: str
    numero_serie: str
    modelo: str
    version_firmware: Optional[str] = None
    numero_sim: Optional[str] = None
    operador_sim: Optional[str] = None
    iccid_sim: Optional[str] = None
    apn_sim: Optional[str] = None
    plan_sim: Optional[str] = None
    costo_sim: Optional[float] = None
    fecha_activacion_sim: Optional[date] = None
    fecha_vencimiento_sim: Optional[date] = None
    tiene_boton_panico: bool
    tiene_corte_motor: Optional[bool] = False
    fecha_compra: Optional[date] = None
    notas: Optional[str] = None
    estado: str
    ultima_conexion: OptionalUTCDateTime = None
    activo: bool
    created_at: OptionalUTCDateTime = None
    # nombre del vehiculo asignado, si existe
    vehiculo_placa: Optional[str] = None
    class Config:
        from_attributes = True


# ============ CONDUCTOR ============
class ConductorCreate(BaseModel):
    empresa_id: Optional[int] = None
    nombre: str
    dni: str
    licencia_conducir: Optional[str] = None
    categoria_licencia: Optional[str] = None
    telefono: Optional[str] = None
    foto_url: Optional[str] = None

class ConductorUpdate(BaseModel):
    empresa_id: Optional[int] = None
    nombre: Optional[str] = None
    dni: Optional[str] = None
    licencia_conducir: Optional[str] = None
    categoria_licencia: Optional[str] = None
    telefono: Optional[str] = None
    foto_url: Optional[str] = None

class ConductorOut(BaseModel):
    id: int
    empresa_id: int
    empresa_nombre: Optional[str] = None
    nombre: str
    dni: str
    licencia_conducir: Optional[str] = None
    categoria_licencia: Optional[str] = None
    telefono: Optional[str] = None
    foto_url: Optional[str] = None
    activo: bool
    created_at: OptionalUTCDateTime = None
    vehiculo_placa: Optional[str] = None
    class Config:
        from_attributes = True


# ============ VEHICULO ============
class VehiculoCreate(BaseModel):
    empresa_id: Optional[int] = None
    padron: str
    placa: str = Field(..., pattern=r"^[A-Z0-9]{3}-[A-Z0-9]{3}$")
    marca: Optional[str] = None
    modelo: Optional[str] = None
    anio: Optional[int] = None
    color: Optional[str] = None
    tipo: str = "minivan"
    numero_asientos: Optional[int] = None
    foto_url: Optional[str] = None

class VehiculoUpdate(BaseModel):
    empresa_id: Optional[int] = None
    padron: Optional[str] = None
    placa: Optional[str] = Field(None, pattern=r"^[A-Z0-9]{3}-[A-Z0-9]{3}$")
    marca: Optional[str] = None
    modelo: Optional[str] = None
    anio: Optional[int] = None
    color: Optional[str] = None
    tipo: Optional[str] = None
    numero_asientos: Optional[int] = None
    foto_url: Optional[str] = None
    estado: Optional[str] = None

class VehiculoVincular(BaseModel):
    dispositivo_id: Optional[int] = None
    conductor_id: Optional[int] = None

class VehiculoResguardoToggle(BaseModel):
    activo: bool
    radio_m: Optional[int] = Field(20, ge=10, le=500)

class MotorControlRequest(BaseModel):
    accion: str = Field(..., pattern=r"^(apagar|encender)$")
    password: str = Field(..., min_length=1)

class ComandoGPSOut(BaseModel):
    id: int
    vehiculo_id: int
    accion: str
    comando: str
    estado: str
    respuesta_gps: Optional[str] = None
    velocidad_al_solicitar: Optional[int] = None
    usuario_nombre: Optional[str] = None
    created_at: OptionalUTCDateTime = None
    executed_at: OptionalUTCDateTime = None
    class Config:
        from_attributes = True

class LecturaGPSBase(BaseModel):
    latitud: Optional[float] = None
    longitud: Optional[float] = None
    velocidad: int
    ignicion: bool
    boton_panico: bool
    bateria_ext: Optional[float] = None
    bateria_int: Optional[float] = None
    bateria_porcentaje: Optional[int] = None
    sabotaje: Optional[bool] = False
    timestamp: UTCDateTime
    online: Optional[bool] = False
    class Config:
        from_attributes = True

class DispositivoMini(BaseModel):
    id: int
    imei: str
    modelo: str
    tiene_boton_panico: Optional[bool] = True
    tiene_corte_motor: Optional[bool] = False
    class Config:
        from_attributes = True

class ConductorMini(BaseModel):
    id: int
    nombre: str
    dni: str
    telefono: Optional[str] = None
    class Config:
        from_attributes = True

class VehiculoOut(BaseModel):
    id: int
    empresa_id: Optional[int] = None
    empresa_nombre: Optional[str] = None
    empresa_limite_velocidad: Optional[int] = 90
    padron: str
    placa: str
    marca: Optional[str] = None
    modelo: Optional[str] = None
    anio: Optional[int] = None
    color: Optional[str] = None
    tipo: Optional[str] = None
    numero_asientos: Optional[int] = None
    foto_url: Optional[str] = None
    estado: str
    activo: bool
    dispositivo_id: Optional[int] = None
    gps_asignado_at: OptionalUTCDateTime = None
    baja_individual_at: OptionalUTCDateTime = None
    modo_resguardo: Optional[bool] = False
    resguardo_lat: Optional[float] = None
    resguardo_lng: Optional[float] = None
    resguardo_radio_m: Optional[int] = 20
    resguardo_activado_at: OptionalUTCDateTime = None
    motor_cortado: Optional[bool] = False
    motor_cortado_por: Optional[str] = None
    motor_cortado_at: OptionalUTCDateTime = None
    conductor_id: Optional[int] = None
    dispositivo: Optional[DispositivoMini] = None
    conductor: Optional[ConductorMini] = None
    propietarios_nombres: List[str] = []
    ultima_lectura: Optional[LecturaGPSBase] = None
    created_at: OptionalUTCDateTime = None
    class Config:
        from_attributes = True


# ============ ALERTAS ============
class AlertaPanicoOut(BaseModel):
    id: int
    vehiculo_id: int
    latitud: float
    longitud: float
    estado: str
    tipo: Optional[str] = 'panico'
    velocidad: Optional[int] = None
    fecha_hora: UTCDateTime
    placa: Optional[str] = None
    conductor_nombre: Optional[str] = None
    empresa_nombre: Optional[str] = None
    distribuidor_id: Optional[int] = None
    distribuidor_nombre: Optional[str] = None
    usuario_atendio_id: Optional[int] = None
    observaciones_atencion: Optional[str] = None
    fecha_atencion: OptionalUTCDateTime = None
    usuario_atendio_nombre: Optional[str] = None
    class Config:
        from_attributes = True

class AlertaAtender(BaseModel):
    estado: str
    observaciones_atencion: Optional[str] = None


# ============ HISTORIAL ============
class CoordenadaHistorial(BaseModel):
    latitud: float
    longitud: float
    velocidad: int
    ignicion: bool
    bateria_ext: Optional[float] = None
    bateria_int: Optional[float] = None
    bateria_porcentaje: Optional[int] = None
    timestamp: UTCDateTime

class EstadisticasHistorial(BaseModel):
    distancia_km: float
    velocidad_maxima: int
    velocidad_promedio: float
    tiempo_encendido_minutos: float
    tiempo_detenido_minutos: Optional[float] = 0.0
    total_paradas: Optional[int] = 0

class ParadaHistorial(BaseModel):
    latitud: float
    longitud: float
    timestamp_inicio: UTCDateTime
    timestamp_fin: UTCDateTime
    duracion_minutos: float

class HistorialResponse(BaseModel):
    coordenadas: List[CoordenadaHistorial]
    estadisticas: EstadisticasHistorial
    paradas: List[ParadaHistorial]


# ============ DASHBOARD STATS ============
class DashboardStats(BaseModel):
    total_dispositivos: int = 0
    dispositivos_disponibles: int = 0
    dispositivos_asignados: int = 0
    total_vehiculos: int = 0
    vehiculos_activos: int = 0
    vehiculos_sin_dispositivo: int = 0
    total_conductores: int = 0
    alertas_pendientes: int = 0


# ============ AUTH RECOVERY ============
class ForgotPasswordRequest(BaseModel):
    email: EmailStr

class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str

class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str
