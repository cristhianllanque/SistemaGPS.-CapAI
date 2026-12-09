# Guía Oficial de Configuración — Teltonika FMC920 (4G · 5 Pines)

> **Plataforma:** Industrias CopAI Telematics (`industriascopai.com`)  
> **Herramienta:** Teltonika Configurator (`1.8.x`)  
> **Proveedor SIM Oficial:** `Connected by AT&T` (50 MB/mes)

---

## 1. Cableado Físico del Vehículo (Arnés FMC920 — 5 Pines)

| Cable FMC920 | Función | Dónde se conecta en el vehículo |
|---|---|---|
| **Rojo (+12V / +24V)** | Alimentación permanente | Positivo directo de batería (`+12V` constante, con fusible) |
| **Negro (GND)** | Tierra / Negativo | Chasis metálico o negativo de batería |
| **Amarillo (`DIN1`)** | Ignición (Motor ON/OFF) | Cable de contacto/accesorios (`+12V` solo cuando gira la llave) |
| **Gris (`AIN1`)** | Botón de Pánico (SOS) *(opcional)* | Pulsador conectado a **`+12V`** (al presionar envía `~12V` a `AIN1`, que CopAI detecta con `≥ 8000 mV`) |
| **Blanco (`DOUT1`)** | Corte de Motor Remoto *(opcional)* | **Pin `86`** del relé automotriz 12V (5 pines) — *ver esquema abajo* |

> ⚠️ **Diferencia clave con el FMC130:** el FMC920 solo tiene **5 cables** (`DIN1` ya se usa para Ignición), por eso el **Botón de Pánico (SOS)** va en el **cable Gris (`AIN1`, AVL ID `9`)** y el **Corte de Motor** va en el **cable Blanco (`DOUT1`)**.

### Esquema Seguro del Relé de Corte de Motor (Modo NC — Normalmente Cerrado)
> ⚠️ **Importante para el electricista:** `DOUT1` (cable blanco) **NO bota +12V**; cuando recibe `setdigout 1` conmuta a **NEGATIVO (GND)**. Usar siempre pines **`30` y `87a` (NC)** para que si se daña o desconecta el GPS, el vehículo **nunca se apague solo**.

- **Pin `85` del relé** → `+12V` (positivo de contacto o batería).
- **Pin `86` del relé** → **Cable Blanco (`DOUT1`)** del FMC920.
- **Pines `30` y `87a` del relé** → Cortan en serie el cable de la **bomba de gasolina** (o alimentación de bobina/ignición).

---

## 2. Configuración Exacta en Teltonika Configurator (Pestaña por Pestaña)

### Pestaña `System`
- **System Settings**:
  - `Movement Source`: `Accelerometer`
  - `Speed Source`: `GNSS`
  - `Saving/Sending Records Without Time Sync`: `After Time Sync`
  - `LED Indication`: `Enable` *(o `Disable` para instalación oculta)*
  - `GNSS Source`: `GPS` + `GLONASS` (activados)
  - `Battery Charge Mode`: `On Need`
  - `Analog Input Value Range`: **`0-30V`** *(obligatorio para que `AIN1` lea `+12V` del botón de pánico)*
  - `Data Protocol`: **`Codec 8 Extended`** *(obligatorio)*
- **Sleep Settings**:
  - `Sleep Mode`: **`Online Deep Sleep`** *(mantiene GPRS vivo para recibir Apagado de Motor y ahorrar batería)*
  - `Timeout (min)`: `120`
  - `Periodic Wake-Up (min)`: `360`
  - `Stay Awake (s)`: `90`
- **Ignition Settings**:
  - `Ignition Source`: **`DIN1`** *(cable amarillo)*
- **Time Synchronization**:
  - `NTP Resync (h)`: `3`
  - `NTP Server 1`: `pool.ntp.org`
  - `NTP Server 2`: `time.nist.gov`
- **Accelerometer Auto Calibration**:
  - `Accelerometer Auto Calibration`: `Enable`
  - `Gravity Filter`: `Enable`

---

### Pestaña `GPRS` *(CRÍTICA PARA SIM CONNECTED BY AT&T)*
- **GPRS Settings**:
  - `GPRS Context`: **`Enable`**
  - `APN`: **`m2m005041.attz`**
  - `APN Username`: *(vacío)*
  - `APN Password`: *(vacío)*
  - `Limit Connection Errors`: `Enable`
  - `GPRS Authentication`: **`None`**
- **Auto APN**:
  - `Auto APN Search`: **`Disable`** *(MUY IMPORTANTE: si queda en Enable, sobreescribe `m2m005041.attz`)*
- **Server Settings**:
  - `Domain`: **`16.58.34.113`**
  - `Port`: **`5000`**
  - `Protocol`: **`TCP`**
  - `TLS Encryption`: **`None`**
- **Records Settings**:
  - `Open Link Timeout (s)`: `300`
  - `Response Timeout (s)`: `30`
  - `Network Ping Timeout (s)`: **`60`** *(mantiene vivo el enlace GPRS en roaming para recibir `Apagar Motor` en 1-2 segundos)*
  - `Sort by`: `Oldest`
  - `Acknowledgment (ACK) Type`: `AVL`

---

### Pestaña `Data Acquisition` *(IMPORTANTE: AT&T EN PERÚ OPERA EN `Roaming`)*
Configura **EXACTAMENTE LOS MISMOS VALORES** en las 3 columnas (`Home`, **`Roaming`** y `Unknown`):

- **On Stop** *(vehículo detenido / estacionado)*:
  - `Min Period`: **`300`** *(cada 5 min; puedes usar `120` si quieres cada 2 min)*
  - `Min Saved Records`: **`1`**
  - `Send Period`: **`180`** *(o `120`)*
- **Moving** *(vehículo en movimiento)*:
  - `Min Period`: **`20`** *(cada 20 s)*
  - `Min Distance`: **`50`** *(cada 50 m)*
  - `Min Angle`: **`20`** *(cada curva de 20°)*
  - `Min Speed Delta`: **`10`**
  - `Min Saved Records`: **`1`**
  - `Send Period`: **`10`** *(envío casi en tiempo real)*

---

### Pestaña `Features` *(Anti-Jammer 24/7 y Sabotaje de Batería)*
- **Jamming Detection (Anti-Jammer RF 24/7 — AVL ID `249`)**:
  - `Priority`: **`High`** *(alerta instantánea al detectar inhibidor RF)*
  - `Eventual Records`: `Enable`
  - `Timeout (s)`: `5` *(o `10` para evitar falsos positivos)*
  - `Output Control`: `None` *(¡NO activar DOUT1 aquí para evitar cortes por zonas sin señal!)*
- **Unplug Detection (Sabotaje / Corte de Batería — AVL ID `252`)**:
  - `Priority`: **`High`**
  - `Detection Mode`: `Simple`
  - `Eventual Records`: `Enable`

---

### Pestaña `Accelerometer Features` *(Detección de Choque/Caída y Remolque)*
- **Crash Detection (Choque / Caída — AVL ID `247`)**:
  - `Scenario Settings`: **`High Priority`**
  - `Duration (ms)`: **`25` a `30`**
  - `Threshold (mG)`: **`3800` a `4000`** *(autos/camionetas: `3800–4000 mG` = `3.8–4.0g`; motos: `3000 mG`. **NO usar `2500 mG`** porque salta con baches o al caminar con el equipo en la mano)*
  - `Trace Filter`: `Disable`
  - `Crash Trace`: **`Disable`** *(OBLIGATORIO: si se deja en `Trace Full`, el GPS dispara decenas de paquetes `AVL 247=4 / 257` seguidos y consume megas innecesarios)*
  - `Crash Counter`: `Disable`
- **Towing Detection (Remolque / Levante — AVL ID `246`, usado por Modo Resguardo)**:
  - `Scenario Settings`: **`Low Priority`**
  - `Activation Timeout (min)`: `1`
  - `Event Timeout (s)`: `5`
  - `Threshold (g)`: `0.22`
  - `Angle (deg)`: **`2`**
  - `Output Control`: **`None`**

---

### Pestaña `I/O` *(Valores Exactos que Lee el Servidor CopAI)*

| Parámetro I/O | AVL ID | Priority | Operand | Low / High Level | Notas |
|---|---|---|---|---|---|
| **Ignition** | `239` | **`High`** | `On Change` | — | Avisa al instante al encender/apagar motor |
| **Digital Input 1 (`DIN1`)** | `1` | `Low` | `On Change` | — | Respaldo de cable amarillo de ignición |
| **Analog Input 1 (`AIN1`)** | **`9`** | **`High`** | **`On Entrance`** *(o `Hysteresis`)* | **Low: `8000` / High: `30000`** *(mV)* | **BOTÓN DE PÁNICO (SOS) DEL FMC920** — si no instalas botón SOS, dejar `Priority: None` |
| **External Voltage** | `66` | `Low` | `Monitoring` | — | Voltaje de batería del vehículo (`12.6V`) y sabotaje `< 6.0V` |
| **Battery Voltage** | `67` | `Low` | `Monitoring` | — | Voltaje de batería interna del GPS |
| **Battery Level** | `113` | `Low` | `Monitoring` | — | Porcentaje (`%`) de batería interna del GPS |
| **Movement** | `240` | `Low` | `On Change` | — | Sensor de movimiento para Modo Resguardo |
| **Unplug** | `252` | **`High`** | `On Change` | — | Sabotaje / desconexión de batería |
| **Crash** | `247` | **`High`** | `On Change` | — | Detección de choque / caída |
| **Towing** | `246` | `Low` | `On Change` | — | Detección de remolque / inclinación |
| **Jamming** | `249` | **`High`** | `On Change` | — | Inhibidor de señal RF (Anti-Jammer 24/7) |

---

### Salida Digital `DOUT 1` *(Apagado / Desbloqueo de Motor — Pin Blanco)*
- **NO requiere configuración adicional** en Teltonika Configurator: `DOUT 1` viene en modo **`Normal`** de fábrica.
- El servidor CopAI envía comandos **Codec 12 por GPRS** (cero gasto SMS):
  - Bloquear / Apagar motor: **`setdigout 1`** (solo si velocidad `≤ 20 km/h` y contraseña válida).
  - Desbloquear motor: **`setdigout 0`** (libera el relé para volver a encender con la llave).
- En la plataforma CopAI (`Dispositivos GPS → Editar`):
  - **Modelo**: selecciona **`FMC920`** *(importante para que CopAI escuche SOS por `AIN1` y no solo por `DIN2`)*.
  - Marca **`Tiene botón de pánico`** solo si instalaste el botón SOS en el cable gris (`AIN1`).
  - Marca **`Tiene corte de motor (Relé DOUT1)`** si instalaste el relé en el cable blanco.

---

## 3. Checklist Final Antes de Entregar el Equipo
1. Clic en **`Save to device`** y luego **`Reboot device`**.
2. Esperar 30–60 s y revisar en **`Status → GSM Info`**:
   - `SIM State`: `Ready`
   - `GPRS Status`: **`Activated`**
   - `RTC time (UTC)`: año actual (**`2026`**+)
   - `Sent Records Count`: mayor a `0` (`1, 2, 3...`)
3. En **`Status → I/O Info`**:
   - Unir cable amarillo a `+12V` → `Ignition = 1`.
   - *(Si lleva SOS)* Presionar pulsador en cable gris (`AIN1`) → `Analog Input 1` sube a `~12000 mV` y suena alerta SOS en CopAI.
   - *(Si lleva Relé)* Probar **`Bloquear` / `Desbloquear`** desde la app CopAI → en el historial del modal debe salir **`Confirmado`** (`DOUT1:1` / `DOUT1:0`).
