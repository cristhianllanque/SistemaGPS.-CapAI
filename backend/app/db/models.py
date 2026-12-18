from sqlalchemy import Boolean, Column, Integer, String, ForeignKey, Float, Double, DateTime, Enum, BigInteger, Text, SmallInteger, Date, Index
from sqlalchemy.orm import relationship
from sqlalchemy.dialects.mysql import DATETIME as MySQLDateTime
from app.db.database import Base
from datetime import datetime


class Distribuidor(Base):
    """Socio / Partner SaaS B2B Marca Blanca (ej. Iván SAC). 100% aislado de CopAI Directo y otros distribuidores."""
    __tablename__ = "distribuidores"
    id = Column(Integer, primary_key=True, index=True)
    nombre = Column(String(255), nullable=False)
    ruc_dni = Column(String(30), nullable=True)
    email_contacto = Column(String(255), nullable=True)
    telefono = Column(String(50), nullable=True)
    logo_url = Column(String(255), nullable=True)
    color_primario = Column(String(50), default="#4F46E5")
    plan_servicio = Column(String(30), default="mensual")
    fecha_vencimiento = Column(Date, nullable=True)
    corte_automatico = Column(Boolean, default=True)
    activo = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    empresas = relationship("Empresa", back_populates="distribuidor")
    usuarios = relationship("Usuario", back_populates="distribuidor")
    dispositivos = relationship("Dispositivo", back_populates="distribuidor")


class Empresa(Base):
    __tablename__ = "empresas"
    id = Column(Integer, primary_key=True, index=True)
    distribuidor_id = Column(Integer, ForeignKey("distribuidores.id"), nullable=True, index=True)
    nombre = Column(String(255), nullable=False)
    slug = Column(String(100), unique=True, nullable=False)
    tipo = Column(String(20), default="flota") # 'flota' o 'particular'
    documento = Column(String(20), nullable=True) # DNI o RUC para clientes particulares
    telefono = Column(String(50), nullable=True)
    logo_url = Column(String(255))
    color_primario = Column(String(50), default="#1E40AF")
    color_secundario = Column(String(50), default="#FFFFFF")
    color_terciario = Column(String(50), nullable=True)
    limite_velocidad = Column(Integer, default=90)
    slogan = Column(String(500), nullable=True)
    banner_url = Column(String(255), nullable=True)
    servicios = Column(Text, nullable=True)
    plan_servicio = Column(String(30), default="mensual") # 'mensual', 'trimestral', 'semestral', 'anual', 'ilimitado'
    fecha_vencimiento = Column(Date, nullable=True)
    corte_automatico = Column(Boolean, default=True)
    activo = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    distribuidor = relationship("Distribuidor", back_populates="empresas")
    usuarios = relationship("Usuario", back_populates="empresa")
    dispositivos = relationship("Dispositivo", back_populates="empresa")
    vehiculos = relationship("Vehiculo", back_populates="empresa")
    conductores = relationship("Conductor", back_populates="empresa")


class Usuario(Base):
    __tablename__ = "usuarios"
    id = Column(Integer, primary_key=True, index=True)
    empresa_id = Column(Integer, ForeignKey("empresas.id"))
    distribuidor_id = Column(Integer, ForeignKey("distribuidores.id"), nullable=True, index=True)
    nombre = Column(String(255), nullable=False)
    email = Column(String(255), unique=True, index=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    rol = Column(Enum('superadmin', 'distribuidor', 'admin', 'operador', 'propietario'), nullable=False)
    activo = Column(Boolean, default=True)

    empresa = relationship("Empresa", back_populates="usuarios")
    distribuidor = relationship("Distribuidor", back_populates="usuarios")
    vehiculo_links = relationship("UsuarioVehiculo", back_populates="usuario", cascade="all, delete-orphan")


class Dispositivo(Base):
    __tablename__ = "dispositivos"
    id = Column(Integer, primary_key=True, index=True)
    empresa_id = Column(Integer, ForeignKey("empresas.id"))
    distribuidor_id = Column(Integer, ForeignKey("distribuidores.id"), nullable=True, index=True)
    imei = Column(String(20), unique=True, index=True, nullable=False)
    numero_serie = Column(String(50), unique=True, index=True, nullable=False)
    modelo = Column(String(50), nullable=False, default='FMC130')
    version_firmware = Column(String(50))
    numero_sim = Column(String(30))
    operador_sim = Column(String(80))
    iccid_sim = Column(String(30))
    apn_sim = Column(String(100), nullable=True)
    plan_sim = Column(String(150), nullable=True)
    costo_sim = Column(Float, nullable=True)
    fecha_activacion_sim = Column(Date, nullable=True)
    fecha_vencimiento_sim = Column(Date, nullable=True)
    tiene_boton_panico = Column(Boolean, default=True)
    tiene_corte_motor = Column(Boolean, default=False)
    fecha_compra = Column(Date)
    notas = Column(Text)
    estado = Column(Enum('disponible', 'instalado', 'mantenimiento', 'baja'), default='disponible')
    ultima_conexion = Column(DateTime, nullable=True)
    activo = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    empresa = relationship("Empresa", back_populates="dispositivos")
    distribuidor = relationship("Distribuidor", back_populates="dispositivos")
    vehiculo = relationship("Vehiculo", back_populates="dispositivo", uselist=False)


class Conductor(Base):
    __tablename__ = "conductores"
    id = Column(Integer, primary_key=True, index=True)
    empresa_id = Column(Integer, ForeignKey("empresas.id"))
    nombre = Column(String(255), nullable=False)
    dni = Column(String(15), unique=True, index=True, nullable=False)
    licencia_conducir = Column(String(30))
    categoria_licencia = Column(String(10))
    telefono = Column(String(20))
    foto_url = Column(String(255))
    activo = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    empresa = relationship("Empresa", back_populates="conductores")
    vehiculo = relationship("Vehiculo", back_populates="conductor", uselist=False)


class Vehiculo(Base):
    __tablename__ = "vehiculos"
    id = Column(Integer, primary_key=True, index=True)
    empresa_id = Column(Integer, ForeignKey("empresas.id"))
    dispositivo_id = Column(Integer, ForeignKey("dispositivos.id"), nullable=True)
    gps_asignado_at = Column(DateTime().with_variant(MySQLDateTime(fsp=6), "mysql", "mariadb"), nullable=True)
    conductor_id = Column(Integer, ForeignKey("conductores.id"), nullable=True)
    padron = Column(String(10), nullable=False, default='S/N')
    placa = Column(String(20), unique=True, index=True, nullable=False)
    marca = Column(String(100))
    modelo = Column(String(100))
    anio = Column(SmallInteger)
    color = Column(String(50))
    tipo = Column(Enum('minivan', 'bus', 'camioneta', 'sedan', 'otro'), default='minivan')
    numero_asientos = Column(SmallInteger)
    foto_url = Column(String(255))
    estado = Column(Enum('activo', 'inactivo', 'mantenimiento'), default='activo')
    activo = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    baja_individual_at = Column(DateTime, nullable=True)
    modo_resguardo = Column(Boolean, default=False)
    resguardo_lat = Column(Float, nullable=True)
    resguardo_lng = Column(Float, nullable=True)
    resguardo_radio_m = Column(Integer, default=20)
    resguardo_activado_at = Column(DateTime, nullable=True)
    motor_cortado = Column(Boolean, default=False)

    empresa = relationship("Empresa", back_populates="vehiculos")
    dispositivo = relationship("Dispositivo", back_populates="vehiculo")
    conductor = relationship("Conductor", back_populates="vehiculo")
    lecturas = relationship("LecturaGPS", back_populates="vehiculo", order_by="desc(LecturaGPS.timestamp)")
    alertas = relationship("AlertaPanico", back_populates="vehiculo", order_by="desc(AlertaPanico.fecha_hora)")


class LecturaGPS(Base):
    __tablename__ = "lecturas_gps"
    id = Column(BigInteger, primary_key=True, index=True, autoincrement=True)
    vehiculo_id = Column(Integer, ForeignKey("vehiculos.id"), index=True)
    latitud = Column(Double, nullable=False)
    longitud = Column(Double, nullable=False)
    velocidad = Column(SmallInteger)
    ignicion = Column(Boolean)
    boton_panico = Column(Boolean)
    bateria_ext = Column(Float, nullable=True)
    bateria_int = Column(Float, nullable=True)
    bateria_porcentaje = Column(SmallInteger, nullable=True)
    timestamp = Column(DateTime, default=datetime.utcnow, index=True)

    __table_args__ = (
        Index('ix_lecturas_vehiculo_timestamp', 'vehiculo_id', 'timestamp'),
    )

    vehiculo = relationship("Vehiculo", back_populates="lecturas")


class AlertaPanico(Base):
    __tablename__ = "alertas_panico"
    id = Column(BigInteger, primary_key=True, index=True, autoincrement=True)
    vehiculo_id = Column(Integer, ForeignKey("vehiculos.id"), index=True)
    latitud = Column(Double, nullable=False)
    longitud = Column(Double, nullable=False)
    estado = Column(Enum('pendiente', 'atendida', 'falsa_alarma'), default='pendiente', index=True)
    tipo = Column(String(50), default='panico')
    velocidad = Column(SmallInteger, nullable=True)
    fecha_hora = Column(DateTime, default=datetime.utcnow, index=True)
    usuario_objetivo_id = Column(Integer, ForeignKey("usuarios.id"), nullable=True, index=True)
    usuario_atendio_id = Column(Integer, ForeignKey("usuarios.id"), nullable=True)
    observaciones_atencion = Column(Text, nullable=True)
    fecha_atencion = Column(DateTime, nullable=True)

    __table_args__ = (
        Index('ix_alertas_vehiculo_estado', 'vehiculo_id', 'estado'),
    )

    vehiculo = relationship("Vehiculo", back_populates="alertas")
    usuario_atendio = relationship("Usuario", foreign_keys=[usuario_atendio_id])


class UsuarioVehiculo(Base):
    """Asignación de uno o varios vehículos de una empresa a un usuario con rol 'propietario' (dueño individual)."""
    __tablename__ = "usuario_vehiculos"
    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    usuario_id = Column(Integer, ForeignKey("usuarios.id"), nullable=False, index=True)
    vehiculo_id = Column(Integer, ForeignKey("vehiculos.id"), nullable=False, index=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        Index("ix_usuario_vehiculo_unique", "usuario_id", "vehiculo_id", unique=True),
    )

    usuario = relationship("Usuario", back_populates="vehiculo_links")
    vehiculo = relationship("Vehiculo")


class UsuarioResguardo(Base):
    """Estado independiente de Modo Resguardo por cada usuario individual y vehículo (aislamiento estricto por usuario)."""
    __tablename__ = "usuario_resguardos"
    id = Column(Integer, primary_key=True, index=True)
    usuario_id = Column(Integer, ForeignKey("usuarios.id"), nullable=False, index=True)
    vehiculo_id = Column(Integer, ForeignKey("vehiculos.id"), nullable=False, index=True)
    activo = Column(Boolean, default=True, nullable=False)
    lat = Column(Double, nullable=True)
    lng = Column(Double, nullable=True)
    radio_m = Column(Integer, default=20)
    ignicion_al_activar = Column(Boolean, default=False)
    activado_at = Column(DateTime, default=datetime.utcnow)
    encendido_pendiente_at = Column(DateTime, nullable=True)

    __table_args__ = (
        Index("ix_usuario_resguardo_user_veh", "usuario_id", "vehiculo_id", unique=True),
    )

    usuario = relationship("Usuario")
    vehiculo = relationship("Vehiculo")


class ComandoGPS(Base):
    """Auditoría y cola de comandos Codec 12 (ej. corte/restauración de motor DOUT1) enviados al GPS Teltonika."""
    __tablename__ = "comandos_gps"
    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    vehiculo_id = Column(Integer, ForeignKey("vehiculos.id"), nullable=False, index=True)
    dispositivo_id = Column(Integer, ForeignKey("dispositivos.id"), nullable=False, index=True)
    usuario_id = Column(Integer, ForeignKey("usuarios.id"), nullable=False)
    accion = Column(String(30), nullable=False)
    comando = Column(String(120), nullable=False)
    estado = Column(String(20), default="pendiente", index=True)
    respuesta_gps = Column(String(255), nullable=True)
    velocidad_al_solicitar = Column(SmallInteger, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)
    executed_at = Column(DateTime, nullable=True)

    usuario = relationship("Usuario")
    vehiculo = relationship("Vehiculo")


class PushSubscription(Base):
    __tablename__ = "push_subscriptions"
    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    usuario_id = Column(Integer, ForeignKey("usuarios.id"), nullable=False, index=True)
    empresa_id = Column(Integer, nullable=True, index=True)
    rol = Column(String(30), nullable=False, default="operador")
    endpoint = Column(String(600), unique=True, nullable=False)
    p256dh = Column(String(255), nullable=False)
    auth = Column(String(255), nullable=False)
    user_agent = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

