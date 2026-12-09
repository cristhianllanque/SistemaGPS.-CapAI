# Guías Oficiales de Configuración Teltonika — Industrias CopAI

Manuales técnicos exactos para configurar los equipos GPS Teltonika en **Teltonika Configurator** con nuestro servidor de producción y proveedor de SIM **Connected by AT&T**.

---

## Datos Maestros del Servidor y SIM (Igual para FMC130 y FMC920)

| Parámetro | Valor Exacto |
|---|---|
| **Servidor IP / Domain** | `16.58.34.113` |
| **Puerto TCP** | `5000` |
| **Protocolo de Transporte** | `TCP` (TLS Encryption: `None`) |
| **Protocolo de Datos** | `Codec 8 Extended` |
| **Proveedor SIM Oficial** | `Connected by AT&T` (Plan 50 MB/mes) |
| **APN** | `m2m005041.attz` |
| **APN Username / Password** | *(vacíos)* |
| **GPRS Authentication** | `None` |
| **Auto APN Search** | `Disable` *(obligatorio para que no sobreescriba el APN)* |
| **Network Ping Timeout (s)** | `60` *(mantiene vivo el canal GPRS para Apagado de Motor instantáneo)* |

---

## Guías Separadas por Modelo

1. **[GUIA_CONFIGURACION_FMC130.md](./GUIA_CONFIGURACION_FMC130.md)** — Modelo **FMC130 (4G · 12 Pines)**  
   *Incluye Botón de Pánico por `DIN2`, Corte de Motor por `DOUT1`, Sabotaje de Batería, Choque/Caída, Remolque y Anti-Jammer 24/7.*
2. **[GUIA_CONFIGURACION_FMC920.md](./GUIA_CONFIGURACION_FMC920.md)** — Modelo **FMC920 (4G · 5 Pines)**  
   *Incluye Botón de Pánico por `AIN1 (≥ 8V)`, Corte de Motor por `DOUT1` (cable blanco), Sabotaje de Batería, Choque/Caída, Remolque y Anti-Jammer 24/7.*

---

## Diferencia Clave Entre FMC130 y FMC920 en CopAI

| Función | Teltonika FMC130 (12 pines) | Teltonika FMC920 (5 pines) |
|---|---|---|
| **Ignición (Motor ON/OFF)** | `DIN1` (Cable Amarillo) · AVL ID `239` / `1` | `DIN1` (Cable Amarillo) · AVL ID `239` / `1` |
| **Botón de Pánico (SOS)** | **`DIN2`** (Cable Gris/Negro) · **AVL ID `2`** | **`AIN1`** (Cable Gris · pulso +12V) · **AVL ID `9` (≥ 8000 mV)** |
| **Apagado de Motor (Relé)** | **`DOUT 1`** (Cable Blanco) · `setdigout 1` / `0` | **`DOUT 1`** (Cable Blanco) · `setdigout 1` / `0` |
| **Sabotaje Batería** | Voltaje Ext `< 6.0V` (`AVL 66`) + Unplug (`AVL 252`) | Voltaje Ext `< 6.0V` (`AVL 66`) + Unplug (`AVL 252`) |
| **Choque / Caída** | Crash Detection (`AVL 247`) | Crash Detection (`AVL 247`) |
| **Anti-Jammer 24/7** | Jamming Detection (`AVL 249`) | Jamming Detection (`AVL 249`) |
| **Modo Resguardo (Escudo)** | Ignición (`239`) + Movimiento (`240`) + Remolque (`246`) + Geocerca 20m | Ignición (`239`) + Movimiento (`240`) + Remolque (`246`) + Geocerca 20m |
