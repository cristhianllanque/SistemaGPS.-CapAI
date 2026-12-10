# Guía Oficial de Configuración — Teltonika FMC130 (4G · 12 Pines)

> **Plataforma:** Industrias CopAI Telematics (`industriascopai.com`)  
> **Herramienta:** Teltonika Configurator (`1.8.x`)  
> **Proveedor SIM Oficial:** `Connected by AT&T` (50 MB/mes)

---

## 1. Cableado Físico del Vehículo (Arnés FMC130)

| Cable FMC130 | Función | Dónde se conecta en el vehículo |
|---|---|---|
| **Rojo (`Pin 1` · +12V / +24V)** | Alimentación permanente | Positivo directo de batería (`+12V` constante, con fusible 3A–5A) |
| **Negro (`Pin 7` · GND)** | Tierra / Negativo | Chasis metálico limpio o negativo de batería |
| **Amarillo (`Pin 5` · `DIN1`)** | Ignición (Motor ON/OFF) | Cable de contacto/accesorios (`+12V` solo cuando gira la llave) |
| **Verde / Gris (`Pin 4` · `DIN2`)** | Botón de Pánico (SOS) *(opcional)* | Pulsador conectado según modo `DIN2` en `System` (verificar etiqueta `2×6` del equipo) |
| **Naranja-Rojo / Blanco (`Pin 8` · `DOUT1`)** | Corte de Motor Remoto *(opcional)* | **Pin `86`** del relé automotriz 12V/24V (5 pines) — *verificar `DOUT1` en etiqueta `2×6` del arnés* |

### Esquema Seguro del Relé de Corte de Motor (Modo NC — Normalmente Cerrado)
> ⚠️ **Importante para el electricista:** `DOUT1` **NO bota +12V**; cuando recibe `setdigout 1` conmuta a **NEGATIVO (GND)** (open-collector máx. `0.5A`). Usar siempre pines **`30` y `87a` (NC)** para que si se daña o desconecta el GPS, el carro **nunca se apague solo**. Ver guía completa en [`guia-electricista/GUIA_INSTALACION_ELECTRICISTA.md`](./guia-electricista/GUIA_INSTALACION_ELECTRICISTA.md).

- **Pin `85` del relé** → `+12V` (positivo de contacto `ACC` o batería con fusible).
- **Pin `86` del relé** → **Salida `DOUT1` (Pin `8`)** del FMC130.
- **Pines `30` y `87a` del relé** → Cortan en serie el cable de la **bomba de combustible** (o relé de arranque).

---

## 2. Configuración Exacta en Teltonika Configurator (Pestaña por Pestaña)

### Pestaña `System`
- **System Settings**:
  - `Movement Source`: `Accelerometer`
  - `Speed Source`: `GNSS`
  - `Saving/Sending Records Without Time Sync`: `After Time Sync`
  - `LED Indication`: `Enable` *(o `Disable` si prefieres discreción oculta en el vehículo)*
  - `GNSS Source`: `GPS` + `GLONASS` (activados)
  - `Battery Charge Mode`: `On Need`
  - `Analog Input Value Range`: `0-30V`
  - `Data Protocol`: **`Codec 8 Extended`** *(obligatorio)*
  - `Input Mode`: `DIN2/AIN1`
- **Sleep Settings**:
  - `Sleep Mode`: **`Online Deep Sleep`** *(ahorra batería manteniendo el socket GPRS vivo)*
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
  - `Priority`: **`High`** *(envía alerta instantánea apenas detecta inhibidor RF)*
  - `Eventual Records`: `Enable`
  - `Timeout (s)`: `5` *(o `10` para evitar falsos positivos)*
  - `Output Control`: `None` *(¡NO activar DOUT1 aquí para evitar cortes involuntarios por baja señal!)*
- **Unplug Detection (Sabotaje / Corte de Batería — AVL ID `252`)**:
  - `Priority`: **`High`**
  - `Detection Mode`: `Simple` *(o `Advanced`)*
  - `Eventual Records`: `Enable`

---

### Pestaña `Accelerometer Features` *(Detección de Choque/Caída y Remolque)*
- **Crash Detection (Choque / Impacto — AVL ID `247`)**:
  - `Scenario Settings`: **`High Priority`**
  - `Duration (ms)`: **`25` a `30`**
  - `Threshold (mG)`: **`3800` a `4000`** *(autos/camionetas: `3800–4000 mG` = `3.8–4.0g`; motos: `3000 mG`. **NO usar `2500 mG`** porque salta con baches o al caminar con el equipo en la mano)*
  - `Trace Filter`: `Disable`
  - `Crash Trace`: **`Disable`** *(OBLIGATORIO: si se deja en `Trace Full`, el GPS dispara decenas de paquetes `AVL 247=4 / 257` seguidos y consume megas innecesarios)*
  - `Crash Counter`: `Disable`
- **Towing Detection (Remolque / Grúa — AVL ID `246`, usado por Modo Resguardo)**:
  - `Scenario Settings`: **`Low Priority`** *(evita alertas innecesarias fuera de Modo Resguardo)*
  - `Activation Timeout (min)`: `1`
  - `Event Timeout (s)`: `5`
  - `Threshold (g)`: `0.22`
  - `Angle (deg)`: **`2`** *(evita falsas alarmas por vibración de camiones cercanos)*
  - `Output Control`: **`None`**

---

### Pestaña `I/O` *(Valores Exactos que Lee el Servidor CopAI)*

| Parámetro I/O | AVL ID | Priority | Operand | Notas |
|---|---|---|---|---|
| **Ignition** | `239` | **`High`** | `On Change` | Avisa al instante al encender/apagar motor (Modo Resguardo + estado vivo) |
| **Digital Input 1 (`DIN1`)** | `1` | `Low` | `On Change` | Respaldo de cable amarillo de ignición |
| **Digital Input 2 (`DIN2`)** | **`2`** | **`High`** | **`On Rising`** *(o `On Change`)* | **BOTÓN DE PÁNICO (SOS) DEL FMC130** — dispara sirena al instante |
| **External Voltage** | `66` | `Low` | `Monitoring` *(o `On Delta Change: 1000 mV`)* | Voltaje de batería del vehículo (ej. `12.6V`) y respaldo de sabotaje `< 6.0V` |
| **Battery Voltage** | `67` | `Low` | `Monitoring` | Voltaje de batería interna de respaldo del GPS |
| **Battery Level** | `113` | `Low` | `Monitoring` | Porcentaje (`%`) de batería interna del GPS |
| **Movement** | `240` | `Low` | `On Change` | Sensor de movimiento para Modo Resguardo |
| **Unplug** | `252` | **`High`** | `On Change` | Sabotaje / desconexión de batería |
| **Crash** | `247` | **`High`** | `On Change` | Detección de choque / impacto fuerte |
| **Towing** | `246` | `Low` | `On Change` | Detección de remolque / inclinación |
| **Jamming** | `249` | **`High`** | `On Change` | Inhibidor de señal RF (Anti-Jammer 24/7) |

---

### Salida Digital `DOUT 1` *(Apagado / Desbloqueo de Motor)*
- **NO requiere configuración adicional** en Teltonika Configurator: `DOUT 1` viene en modo **`Normal`** de fábrica.
- El servidor CopAI envía los comandos **Codec 12 por GPRS** (cero costo SMS):
  - Bloquear / Apagar motor: **`setdigout 1`** (solo si velocidad `≤ 20 km/h` y contraseña válida).
  - Desbloquear motor: **`setdigout 0`** (libera el relé para volver a arrancar con llave).
- En la plataforma CopAI (`Dispositivos GPS → Editar`):
  - Marca **`Tiene botón de pánico`** si instalaste el pulsador en `DIN2`.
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
   - Presionar botón en `DIN2` → `Digital Input 2 = 1` (y suena alerta SOS en CopAI).
   - Probar **`Bloquear` / `Desbloquear`** desde la app CopAI → en historial del modal debe salir **`Confirmado`** (`DOUT1:1` / `DOUT1:0`).
