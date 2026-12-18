// ==============================================================================
// Motor Persistente de Sirena y Alarmas de Bolsillo COPAI GPS (Android & iOS)
// En Android mantiene activo el WebView con pantalla apagada mediante una señal
// PCM ultra-silenciosa (-90 dB, cero zumbido incluso en parlantes externos).
// En PC y iPhone NO mantiene audio de fondo para no mostrar reproductor en el
// Notch / Dynamic Island del iPhone ni generar ruido en parlantes de escritorio.
// ==============================================================================

function isAndroidDevice() {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

function createPcmWavDataUri(sampleRate, durationSec, sampleGenerator) {
  try {
    const numSamples = Math.floor(sampleRate * durationSec);
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);

    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i += 1) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);

    for (let i = 0; i < numSamples; i += 1) {
      const t = i / sampleRate;
      const raw = Math.max(-1, Math.min(1, sampleGenerator(t, i, numSamples)));
      view.setInt16(44 + i * 2, Math.floor(raw * 32760), true);
    }

    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 8192;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return `data:audio/wav;base64,${window.btoa(binary)}`;
  } catch {
    return null;
  }
}

class EmergencySiren {
  constructor() {
    this.audioCtx = null;
    // Osciladores permanentes pre-iniciados para que puedan sonar en segundo plano
    // sin necesitar un nuevo gesto táctil cuando el teléfono está bloqueado o en otra app
    this.alarmOsc1 = null;
    this.alarmOsc2 = null;
    this.alarmGain = null;
    this.keepAliveOsc = null;
    this.keepAliveGain = null;

    this.intervalId = null;
    this.vibrateIntervalId = null;
    this.speedTimeoutIds = [];
    this.isPlaying = false;
    this.keepAliveEnabled = true;

    this.sirenAudioEl = null;
    this.speedAudioEl = null;
    this.resguardoAudioEl = null;
    this.resguardoNoticeAudioEl = null;
    this.softActivityAudioEl = null;
    this.gentleAlertAudioEl = null;
    this.lastSoftChimeAt = 0;
    this.lastGentleChimeAt = 0;
    this.lastResguardoNoticeAt = 0;
    this.keepAliveAudioEl = null;
    this.audioElementsInitialized = false;

    this.unlockBound = this._handleUserGestureUnlock.bind(this);
    this._setupGlobalUnlock();
  }

  _ensureHtmlAudioElements() {
    if (this.audioElementsInitialized) return;
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
    this.audioElementsInitialized = true;

    try {
      const sampleRate = 12000;

      // 1. Señal PCM ultra-silenciosa (-90 dB) SOLO para Android (evita que Android congele
      // el WebView al apagar la pantalla, sin producir ningún zumbido ni activar el Notch en iPhone/PC)
      if (isAndroidDevice()) {
        const keepAliveUri = createPcmWavDataUri(8000, 1.0, (t) => Math.sin(2 * Math.PI * 1 * t) * 0.00005);
        if (keepAliveUri) {
          this.keepAliveAudioEl = new Audio(keepAliveUri);
          this.keepAliveAudioEl.loop = true;
          this.keepAliveAudioEl.volume = 0.01;
        }
      }

      // 2. Sirena de emergencia bitonal de máxima potencia (Pánico y Sabotaje)
      let phase = 0;
      const sirenUri = createPcmWavDataUri(sampleRate, 1.8, (t) => {
        const cycle = t % 0.6;
        const progress = cycle < 0.3 ? cycle / 0.3 : (0.6 - cycle) / 0.3;
        const freq = 660 + progress * 540;
        phase += (2 * Math.PI * freq) / sampleRate;
        const s1 = Math.sin(phase);
        const s2 = (s1 >= 0 ? 0.4 : -0.4);
        return (s1 + s2) * 0.68;
      });
      if (sirenUri) {
        this.sirenAudioEl = new Audio(sirenUri);
        this.sirenAudioEl.loop = true;
        this.sirenAudioEl.volume = 1.0;
      }

      // 3. Alarma triple potente para Exceso de Velocidad
      let speedPhase = 0;
      const speedUri = createPcmWavDataUri(sampleRate, 1.2, (t) => {
        const inPulse1 = t >= 0.0 && t < 0.24;
        const inPulse2 = t >= 0.32 && t < 0.56;
        const inPulse3 = t >= 0.64 && t < 1.08;
        if (!inPulse1 && !inPulse2 && !inPulse3) return 0;
        const freq = inPulse3 ? 1280 : 960;
        speedPhase += (2 * Math.PI * freq) / sampleRate;
        const s1 = Math.sin(speedPhase);
        return (s1 + (s1 >= 0 ? 0.35 : -0.35)) * 0.68;
      });
      if (speedUri) {
        this.speedAudioEl = new Audio(speedUri);
        this.speedAudioEl.loop = false;
        this.speedAudioEl.volume = 1.0;
      }

      // 4. Alerta Modo Resguardo (tono radar suave y armónico, distinto y menos estridente que la sirena SOS)
      let resgPhase = 0;
      const resguardoUri = createPcmWavDataUri(sampleRate, 1.4, (t) => {
        const inTone1 = t >= 0.0 && t < 0.28;
        const inTone2 = t >= 0.34 && t < 0.68;
        if (!inTone1 && !inTone2) return 0;
        const localT = inTone1 ? t : (t - 0.34);
        const dur = inTone1 ? 0.28 : 0.34;
        const env = Math.sin(Math.PI * Math.min(1, localT / dur));
        const freq = inTone1 ? 587.33 : 739.99; // D5 -> F#5 (acorde limpio de seguridad)
        resgPhase += (2 * Math.PI * freq) / sampleRate;
        const fundamental = Math.sin(resgPhase);
        const harmonic = Math.sin(resgPhase * 2) * 0.18;
        return (fundamental + harmonic) * env * 0.55;
      });
      if (resguardoUri) {
        this.resguardoAudioEl = new Audio(resguardoUri);
        this.resguardoAudioEl.loop = true;
        this.resguardoAudioEl.volume = 0.65;
      }

      // 5. Aviso suave Modo Resguardo (campanilla amable 3 notas para "Motor encendido / ¿Fuiste tú?")
      let noticePhase = 0;
      const noticeUri = createPcmWavDataUri(sampleRate, 0.95, (t) => {
        const seg = t < 0.22 ? 0 : (t < 0.44 ? 1 : (t < 0.85 ? 2 : -1));
        if (seg === -1) return 0;
        const startT = seg === 0 ? 0.0 : (seg === 1 ? 0.22 : 0.44);
        const dur = seg === 2 ? 0.41 : 0.22;
        const localT = t - startT;
        const env = Math.sin(Math.PI * Math.min(1, localT / dur)) * Math.exp(-localT * 2.2);
        const freq = seg === 0 ? 523.25 : (seg === 1 ? 659.25 : 783.99); // C5 -> E5 -> G5
        noticePhase += (2 * Math.PI * freq) / sampleRate;
        return (Math.sin(noticePhase) + Math.sin(noticePhase * 2) * 0.12) * env * 0.5;
      });
      if (noticeUri) {
        this.resguardoNoticeAudioEl = new Audio(noticeUri);
        this.resguardoNoticeAudioEl.loop = false;
        this.resguardoNoticeAudioEl.volume = 0.6;
      }

      // 6. Campanilla suave y dulce tipo notificación ligera (2 notas cristalinas muy sutiles para avisos de motor/escudo)
      let softPhase1 = 0;
      let softPhase2 = 0;
      const softUri = createPcmWavDataUri(sampleRate, 0.78, (t) => {
        let sample = 0;
        if (t >= 0.0 && t < 0.34) {
          const env1 = Math.min(1, t / 0.028) * Math.exp(-t * 9.0);
          softPhase1 += (2 * Math.PI * 659.25) / sampleRate; // E5 dulce
          sample += (Math.sin(softPhase1) + Math.sin(softPhase1 * 2) * 0.04) * env1 * 0.30;
        }
        if (t >= 0.14 && t < 0.74) {
          const lt = t - 0.14;
          const env2 = Math.min(1, lt / 0.03) * Math.exp(-lt * 5.8);
          softPhase2 += (2 * Math.PI * 987.77) / sampleRate; // B5 campanilla cristalina
          sample += (Math.sin(softPhase2) + Math.sin(softPhase2 * 2) * 0.03) * env2 * 0.28;
        }
        return sample;
      });
      if (softUri) {
        this.softActivityAudioEl = new Audio(softUri);
        this.softActivityAudioEl.loop = false;
        this.softActivityAudioEl.volume = 0.36;
      }

      // 7. Tono armónico suave y distinguible (NO bullicioso) para Sabotaje, Choque, Jammer y Movimiento en Resguardo
      // Acorde cálido D5 -> F#5 -> A5 repetido 2 veces suaves sin ondas estridentes ni bucle infinito (solo SOS usa sirena fuerte)
      let gPhase = 0;
      const gentleUri = createPcmWavDataUri(sampleRate, 1.15, (t) => {
        const notes = [
          { start: 0.0, dur: 0.24, freq: 587.33 },  // D5
          { start: 0.22, dur: 0.28, freq: 739.99 }, // F#5
          { start: 0.56, dur: 0.22, freq: 587.33 }, // D5
          { start: 0.76, dur: 0.36, freq: 880.0 },  // A5
        ];
        const active = notes.find((n) => t >= n.start && t < n.start + n.dur);
        if (!active) return 0;
        const lt = t - active.start;
        const env = Math.min(1, lt / 0.025) * Math.sin(Math.PI * Math.min(1, lt / active.dur)) * Math.exp(-lt * 2.4);
        gPhase += (2 * Math.PI * active.freq) / sampleRate;
        return (Math.sin(gPhase) + Math.sin(gPhase * 2) * 0.08) * env * 0.42;
      });
      if (gentleUri) {
        this.gentleAlertAudioEl = new Audio(gentleUri);
        this.gentleAlertAudioEl.loop = false;
        this.gentleAlertAudioEl.volume = 0.48;
      }
    } catch {}
  }

  _getOrCreateContext() {
    const AudioContextClass = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AudioContextClass) return null;
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      this.audioCtx = new AudioContextClass();
      this.alarmOsc1 = null;
      this.alarmOsc2 = null;
      this.alarmGain = null;
      this.keepAliveOsc = null;
      this.keepAliveGain = null;
    }
    return this.audioCtx;
  }

  _ensurePersistentAudioGraph() {
    try {
      const ctx = this._getOrCreateContext();
      if (!ctx) return null;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }

      // 1. Oscilador Keep-Alive ultra-silencioso SOLO en Android (0.00002 de ganancia = silencio total en parlantes)
      if (isAndroidDevice() && !this.keepAliveOsc) {
        this.keepAliveGain = ctx.createGain();
        this.keepAliveGain.gain.setValueAtTime(0.00002, ctx.currentTime);
        this.keepAliveGain.connect(ctx.destination);

        this.keepAliveOsc = ctx.createOscillator();
        this.keepAliveOsc.type = 'sine';
        this.keepAliveOsc.frequency.setValueAtTime(1, ctx.currentTime);
        this.keepAliveOsc.connect(this.keepAliveGain);
        this.keepAliveOsc.start();
      }

      // 2. Osciladores de Sirena/Alarma PRE-INICIADOS con ganancia 0 (listos para subir a 0.90 en segundo plano)
      if (!this.alarmOsc1 || !this.alarmGain) {
        this.alarmGain = ctx.createGain();
        this.alarmGain.gain.setValueAtTime(this.isPlaying ? 0.85 : 0.0, ctx.currentTime);
        this.alarmGain.connect(ctx.destination);

        this.alarmOsc1 = ctx.createOscillator();
        this.alarmOsc1.type = 'sawtooth';
        this.alarmOsc1.frequency.setValueAtTime(680, ctx.currentTime);
        this.alarmOsc1.connect(this.alarmGain);
        this.alarmOsc1.start();

        this.alarmOsc2 = ctx.createOscillator();
        this.alarmOsc2.type = 'square';
        this.alarmOsc2.frequency.setValueAtTime(700, ctx.currentTime);
        this.alarmOsc2.connect(this.alarmGain);
        this.alarmOsc2.start();
      }

      return ctx;
    } catch {
      return null;
    }
  }

  _setupGlobalUnlock() {
    if (typeof window === 'undefined') return;
    const events = ['touchstart', 'pointerdown', 'click', 'keydown'];
    events.forEach((evt) => {
      window.addEventListener(evt, this.unlockBound, { passive: true, capture: true });
    });
  }

  _handleUserGestureUnlock() {
    try {
      this._ensureHtmlAudioElements();
      this._ensurePersistentAudioGraph();

      if (isAndroidDevice() && this.keepAliveEnabled && this.keepAliveAudioEl && this.keepAliveAudioEl.paused) {
        this.keepAliveAudioEl.play().catch(() => {});
      }

      if (this.isPlaying && this.sirenAudioEl && this.sirenAudioEl.paused) {
        this.sirenAudioEl.play().catch(() => {});
      }
    } catch {}
  }

  _registerMediaSession() {
    try {
      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: 'Protección Satelital en Vivo',
          artist: 'CopAI GPS',
          album: 'Alertas de Seguridad Activas'
        });
      }
    } catch {}
  }

  setKeepAlive(enabled) {
    this.keepAliveEnabled = Boolean(enabled) && isAndroidDevice();
    if (!this.keepAliveEnabled) {
      try {
        if (this.keepAliveAudioEl && !this.keepAliveAudioEl.paused) {
          this.keepAliveAudioEl.pause();
        }
      } catch {}
    } else if (this.audioElementsInitialized) {
      try {
        this._ensurePersistentAudioGraph();
        if (this.keepAliveAudioEl && this.keepAliveAudioEl.paused) {
          this.keepAliveAudioEl.play().catch(() => {});
        }
      } catch {}
    }
  }

  _clearSpeedTimeouts() {
    if (this.speedTimeoutIds.length > 0) {
      this.speedTimeoutIds.forEach((id) => clearTimeout(id));
      this.speedTimeoutIds = [];
    }
  }

  start() {
    this.isPlaying = true;
    this._clearSpeedTimeouts();
    this._ensureHtmlAudioElements();

    // 1. Reproducir HTML5 <audio> WAV de sirena
    try {
      if (this.sirenAudioEl) {
        this.sirenAudioEl.volume = 1.0;
        this.sirenAudioEl.currentTime = 0;
        this.sirenAudioEl.play().catch(() => {});
      }
    } catch {}

    // 2. Activar ganancia máxima en los osciladores pre-iniciados (suena en segundo plano / pantalla bloqueada)
    try {
      const ctx = this._ensurePersistentAudioGraph();
      if (ctx && this.alarmGain && this.alarmOsc1 && this.alarmOsc2) {
        this.alarmGain.gain.cancelScheduledValues(ctx.currentTime);
        this.alarmGain.gain.setValueAtTime(0.85, ctx.currentTime);
        this.alarmOsc1.frequency.setValueAtTime(660, ctx.currentTime);
        this.alarmOsc2.frequency.setValueAtTime(680, ctx.currentTime);

        if (this.intervalId) {
          clearInterval(this.intervalId);
        }
        let toggle = false;
        this.intervalId = setInterval(() => {
          if (!this.isPlaying || !this.audioCtx || !this.alarmOsc1 || !this.alarmOsc2) return;
          if (this.audioCtx.state === 'suspended') {
            this.audioCtx.resume().catch(() => {});
          }
          const now = this.audioCtx.currentTime;
          const target1 = toggle ? 660 : 1180;
          const target2 = toggle ? 680 : 1200;
          this.alarmGain.gain.setValueAtTime(0.85, now);
          this.alarmOsc1.frequency.linearRampToValueAtTime(target1, now + 0.24);
          this.alarmOsc2.frequency.linearRampToValueAtTime(target2, now + 0.24);
          toggle = !toggle;
        }, 280);
      }
    } catch {}

    // 3. Vibración rítmica continua en Android
    try {
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([600, 140, 600, 140, 850]);
      }
      if (!this.vibrateIntervalId) {
        this.vibrateIntervalId = setInterval(() => {
          if (!this.isPlaying) return;
          try {
            if (typeof navigator !== 'undefined' && navigator.vibrate) {
              navigator.vibrate([550, 140, 650]);
            }
            if (this.sirenAudioEl && this.sirenAudioEl.paused) {
              this.sirenAudioEl.play().catch(() => {});
            }
          } catch {}
        }, 1500);
      }
    } catch {}
  }

  stop() {
    this.isPlaying = false;
    this._clearSpeedTimeouts();
    try {
      if (this.sirenAudioEl) {
        this.sirenAudioEl.pause();
        this.sirenAudioEl.currentTime = 0;
      }
      if (this.speedAudioEl) {
        this.speedAudioEl.pause();
        this.speedAudioEl.currentTime = 0;
      }
      if (this.resguardoAudioEl) {
        this.resguardoAudioEl.pause();
        this.resguardoAudioEl.currentTime = 0;
      }
      if (this.resguardoNoticeAudioEl) {
        this.resguardoNoticeAudioEl.pause();
        this.resguardoNoticeAudioEl.currentTime = 0;
      }
      if (this.softActivityAudioEl) {
        this.softActivityAudioEl.pause();
        this.softActivityAudioEl.currentTime = 0;
      }
      if (this.gentleAlertAudioEl) {
        this.gentleAlertAudioEl.pause();
        this.gentleAlertAudioEl.currentTime = 0;
      }
      if (this.intervalId) {
        clearInterval(this.intervalId);
        this.intervalId = null;
      }
      if (this.vibrateIntervalId) {
        clearInterval(this.vibrateIntervalId);
        this.vibrateIntervalId = null;
      }
      if (this.audioCtx && this.alarmGain) {
        this.alarmGain.gain.cancelScheduledValues(this.audioCtx.currentTime);
        this.alarmGain.gain.setValueAtTime(0.0, this.audioCtx.currentTime);
      }
      try {
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          navigator.vibrate(0);
        }
      } catch {}
    } catch (e) {
      console.warn('Error deteniendo sirena:', e);
    }
  }

  // Aviso suave para Exceso de Velocidad o confirmación de campana (nunca ruido estridente)
  playSpeedBeep() {
    this.playSoftActivityChime();
  }

  // Campanilla suave de 3 notas para avisos de Modo Resguardo ("🔑 Vehículo encendido · ¿Fuiste tú?")
  playResguardoNotice() {
    const nowMs = Date.now();
    if (nowMs - this.lastResguardoNoticeAt < 2500) return;
    this.lastResguardoNoticeAt = nowMs;

    this._ensureHtmlAudioElements();

    try {
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([110, 60, 130]);
      }
    } catch {}

    if (this.isPlaying) return;

    try {
      const ctx = this._getOrCreateContext();
      if (ctx && ctx.state === 'running') {
        const now = ctx.currentTime;
        [523.25, 659.25, 783.99].forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + idx * 0.16);
          gain.gain.setValueAtTime(0.001, now + idx * 0.16);
          gain.gain.linearRampToValueAtTime(0.14, now + idx * 0.16 + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.32);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + idx * 0.16);
          osc.stop(now + idx * 0.16 + 0.35);
        });
        return;
      }
    } catch {}

    try {
      if (this.resguardoNoticeAudioEl) {
        this.resguardoNoticeAudioEl.volume = 0.45;
        this.resguardoNoticeAudioEl.currentTime = 0;
        this.resguardoNoticeAudioEl.play().catch(() => {});
      }
    } catch {}
  }

  // Tono armónico suave (NO bullicioso, sin bucle infinito) para Sabotaje, Choque, Jammer y Movimiento en Resguardo.
  // La sirena fuerte continua (start()) queda reservada EXCLUSIVAMENTE para el Botón de Pánico SOS.
  playGentleAlertChime() {
    const nowMs = Date.now();
    if (nowMs - this.lastGentleChimeAt < 2500) return;
    this.lastGentleChimeAt = nowMs;

    this._ensureHtmlAudioElements();

    try {
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([180, 90, 180]);
      }
    } catch {}

    // Si la sirena SOS ya está sonando activamente, no interrumpirla
    if (this.isPlaying) return;

    try {
      const ctx = this._getOrCreateContext();
      if (ctx && ctx.state === 'running') {
        const now = ctx.currentTime;
        const notes = [
          { freq: 587.33, start: 0.0, dur: 0.24, peak: 0.13 },  // D5
          { freq: 739.99, start: 0.22, dur: 0.28, peak: 0.14 }, // F#5
          { freq: 587.33, start: 0.56, dur: 0.22, peak: 0.12 }, // D5
          { freq: 880.0, start: 0.76, dur: 0.36, peak: 0.14 },  // A5
        ];
        notes.forEach(({ freq, start, dur, peak }) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + start);
          gain.gain.setValueAtTime(0.0001, now + start);
          gain.gain.linearRampToValueAtTime(peak, now + start + 0.025);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + start);
          osc.stop(now + start + dur + 0.03);
        });
        return;
      }
    } catch {}

    try {
      if (this.gentleAlertAudioEl) {
        this.gentleAlertAudioEl.volume = 0.48;
        this.gentleAlertAudioEl.currentTime = 0;
        this.gentleAlertAudioEl.play().catch(() => {});
      }
    } catch {}
  }

  // Campanilla suave y dulce (2 notas cristalinas tipo notificación ligera, jamás sirena, con anti-duplicado de 2.5s)
  playSoftActivityChime() {
    const nowMs = Date.now();
    if (nowMs - this.lastSoftChimeAt < 2500) return;
    this.lastSoftChimeAt = nowMs;

    this._ensureHtmlAudioElements();

    try {
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([70, 50, 90]);
      }
    } catch {}

    if (this.isPlaying) return;

    try {
      const ctx = this._getOrCreateContext();
      if (ctx && ctx.state === 'running') {
        const now = ctx.currentTime;
        const notes = [
          { freq: 659.25, start: 0.0, dur: 0.34, peak: 0.085 },  // E5 campanilla suave
          { freq: 987.77, start: 0.14, dur: 0.50, peak: 0.075 }, // B5 tintineo dulce
        ];
        notes.forEach(({ freq, start, dur, peak }) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + start);
          gain.gain.setValueAtTime(0.0001, now + start);
          gain.gain.linearRampToValueAtTime(peak, now + start + 0.028);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + start);
          osc.stop(now + start + dur + 0.02);
        });
        return;
      }
    } catch {}

    // Fallback limpio con audio HTML5 si WebAudio aún no se desbloqueó
    try {
      if (this.softActivityAudioEl) {
        this.softActivityAudioEl.volume = 0.36;
        this.softActivityAudioEl.currentTime = 0;
        this.softActivityAudioEl.play().catch(() => {});
      }
    } catch {}
  }

  // Alias compatible: ahora usa el tono armónico suave (sin bucle bullicioso)
  startResguardoAlert() {
    this.playGentleAlertChime();
  }
}

export const siren = new EmergencySiren();
