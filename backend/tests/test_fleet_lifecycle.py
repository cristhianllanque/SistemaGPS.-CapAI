import unittest
from datetime import datetime, timedelta
from unittest.mock import patch

from fastapi import HTTPException
from sqlalchemy import BigInteger, create_engine
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker

from app.api import dispositivos, particulares, reportes, vehiculos
from app.db import models, schemas
from app.services import tcp_listener


@compiles(BigInteger, "sqlite")
def compile_autoincrement_id(*_args, **_kwargs):
    return "INTEGER"


class TestFleetLifecycle(unittest.TestCase):
    def setUp(self):
        tcp_listener.LATEST_LIVE_TELEMETRY.clear()
        engine = create_engine("sqlite+pysqlite:///:memory:")
        self.addCleanup(engine.dispose)
        models.Base.metadata.create_all(engine)
        session = sessionmaker(bind=engine)
        self.db = session()
        self.addCleanup(self.db.close)
        from app.services import push_service
        tcp = patch.object(tcp_listener, "SessionLocal", session)
        tcp.start()
        self.addCleanup(tcp.stop)
        ps = patch.object(push_service, "SessionLocal", session)
        ps.start()
        self.addCleanup(ps.stop)

        self.origin = models.Empresa(nombre="Flota", slug="flota")
        self.destination = models.Empresa(nombre="Particular", slug="particular", tipo="particular")
        self.first = models.Vehiculo(empresa=self.origin, placa="TST-001")
        self.second = models.Vehiculo(empresa=self.destination, placa="TST-002")
        self.device = models.Dispositivo(imei="100000000000001", numero_serie="PRUEBA", modelo="FMC130")
        self.db.add_all([self.first, self.second, self.device])
        self.db.commit()
        self.admin = models.Usuario(rol="superadmin")
        self.imei = self.device.imei
        self.device_id = self.device.id

    def link(self, vehicle):
        vehiculos.vincular_vehiculo(
            vehicle.id, schemas.VehiculoVincular(dispositivo_id=self.device_id), self.db, self.admin,
        )

    def record(self, timestamp, satellites=9, longitude=-70.0, latitude=-15.8):
        return {
            "timestamp": timestamp, "latitude": latitude, "longitude": longitude,
            "satellites": satellites, "speed": 0, "ignicion": False,
        }

    def test_connected_device_tracks_current_assignment_and_keeps_old_history(self):
        device_id, _ = tcp_listener.verify_imei_in_db(self.imei)
        self.assertIsNone(tcp_listener.save_records_to_db(
            device_id, self.imei, [self.record(datetime.utcnow())],
        )["vehiculo_id"])

        self.link(self.first)
        placed = self.record(self.first.gps_asignado_at + timedelta(milliseconds=10))
        first = tcp_listener.save_records_to_db(device_id, self.imei, [placed])
        self.assertEqual(first["vehiculo_id"], self.first.id)
        with self.assertRaises(HTTPException) as occupied:
            self.link(self.second)
        self.assertEqual(occupied.exception.status_code, 409)
        self.db.rollback()

        vehiculos.desvincular_dispositivo(self.first.id, self.db, self.admin)
        stock = dispositivos.list_dispositivos_disponibles(self.destination.id, self.db, self.admin)
        self.assertIn(device_id, [d.id for d in stock])
        self.link(self.second)
        current = self.record(self.second.gps_asignado_at + timedelta(seconds=1))
        outdated = self.record(self.second.gps_asignado_at - timedelta(hours=1))
        moved = tcp_listener.save_records_to_db(device_id, self.imei, [current, outdated])
        self.assertEqual(moved["empresa_id"], self.destination.id)
        self.assertEqual(moved["vehiculo_id"], self.second.id)
        self.assertEqual(self.db.query(models.LecturaGPS).filter_by(vehiculo_id=self.first.id).count(), 1)
        self.assertEqual(self.db.query(models.LecturaGPS).filter_by(vehiculo_id=self.second.id).count(), 1)

    def test_fleet_keeps_latest_valid_position_despite_null_fields_and_no_fix(self):
        self.link(self.first)
        now = datetime.utcnow()
        latest = models.LecturaGPS(
            vehiculo_id=self.first.id, latitud=-15.8, longitud=-70, timestamp=now,
        )
        self.db.add(latest)
        self.db.flush()
        self.db.add_all([
            models.LecturaGPS(vehiculo_id=self.first.id, latitud=-10, longitud=-72, timestamp=now - timedelta(hours=1)),
            models.LecturaGPS(vehiculo_id=self.first.id, latitud=0, longitud=0, timestamp=now + timedelta(seconds=1)),
        ])
        self.db.commit()

        no_fix = self.record(now + timedelta(seconds=1), satellites=0, longitude=0, latitude=0)
        update = tcp_listener.save_records_to_db(self.device_id, self.imei, [no_fix])
        self.assertIsNone(update["lectura"]["latitud"])
        self.assertEqual(self.db.query(models.LecturaGPS).count(), 3)
        fleet = vehiculos.list_vehiculos(None, None, None, self.db, self.admin)
        by_plate = {vehicle.placa: vehicle for vehicle in fleet}
        self.assertEqual(by_plate[self.first.placa].ultima_lectura.latitud, -15.8)
        self.assertEqual(by_plate[self.first.placa].ultima_lectura.velocidad, 0)
        self.assertIsNone(by_plate[self.second.placa].ultima_lectura)

    def test_individual_archive_requires_unlink_and_preserves_history_and_account(self):
        self.link(self.second)
        with self.assertRaises(HTTPException) as linked:
            vehiculos.delete_vehiculo(self.second.id, self.db, self.admin)
        self.assertEqual(linked.exception.status_code, 409)
        self.db.rollback()
        report = self.record(self.second.gps_asignado_at + timedelta(seconds=1))
        tcp_listener.save_records_to_db(self.device_id, self.imei, [report])
        vehiculos.desvincular_dispositivo(self.second.id, self.db, self.admin)
        vehiculos.delete_vehiculo(self.second.id, self.db, self.admin)
        self.assertTrue(self.destination.activo)
        self.assertEqual(self.db.query(models.LecturaGPS).filter_by(vehiculo_id=self.second.id).count(), 1)
        card = particulares.list_clientes_particulares(inactivos=False, db=self.db, current_user=self.admin)[0]
        self.assertEqual(card["vehiculos"], [])
        self.assertIsNone(card["vehiculo"])
        now = datetime.utcnow()
        start = (now - timedelta(hours=1)).isoformat() + "Z"
        end = (now + timedelta(hours=1)).isoformat() + "Z"
        history = vehiculos.get_historial(self.second.id, start, end, self.db, self.admin)
        self.assertEqual(len(history["coordenadas"]), 1)
        consolidated = reportes.get_reporte_consolidado(start, end, "json", None, self.db, self.admin)
        self.assertIn(self.second.placa, [row["Placa"] for row in consolidated["data"]])

        archived = vehiculos.list_vehiculos(None, None, None, self.db, self.admin, archivados=True)
        self.assertEqual([v.id for v in archived], [self.second.id])
        vehiculos.restore_vehiculo(self.second.id, self.db, self.admin)
        self.assertTrue(self.second.activo)
        self.assertIsNone(self.second.dispositivo_id)

    def test_new_imei_requires_model_and_preserves_registered_hardware(self):
        payload = schemas.ParticularVehiculoCreate(placa="TST-003", imei="100000000000002")
        with self.assertRaises(HTTPException) as missing:
            particulares.add_vehiculo_particular(self.destination.id, payload, self.db, self.admin)
        self.assertEqual(missing.exception.status_code, 400)
        payload.modelo_gps = "FMC920"
        particulares.add_vehiculo_particular(self.destination.id, payload, self.db, self.admin)
        device = self.db.query(models.Dispositivo).filter_by(imei=payload.imei).one()
        self.assertEqual(device.modelo, "FMC920")

    def test_panic_input_respects_device_model(self):
        self.link(self.first)
        data = self.record(self.first.gps_asignado_at + timedelta(seconds=1))
        data["boton_panico_ain1"] = True
        result = tcp_listener.save_records_to_db(self.device_id, self.imei, [data])
        self.assertIsNone(result["panic_alert_id"])
        self.device.modelo = "FMC920"
        self.db.commit()
        result = tcp_listener.save_records_to_db(self.device_id, self.imei, [data])
        self.assertIsNotNone(result["panic_alert_id"])

    def test_vapid_keys_stored_outside_public_uploads_and_rotated_if_legacy_present(self):
        import json
        import os
        import tempfile
        from app.services import push_service

        self.assertFalse(push_service.VAPID_KEYS_FILE.replace("\\", "/").startswith("uploads/"))
        with tempfile.TemporaryDirectory() as tmpdir:
            legacy_file = os.path.join(tmpdir, "uploads", "vapid_keys.json")
            secret_file = os.path.join(tmpdir, ".secrets", "vapid_keys.json")
            os.makedirs(os.path.dirname(legacy_file), exist_ok=True)
            with open(legacy_file, "w", encoding="utf-8") as fh:
                json.dump({"public_key": "LEGACY_PUB", "private_key": "LEGACY_PRIV"}, fh)

            with patch.object(push_service, "LEGACY_PUBLIC_VAPID_KEYS_FILE", legacy_file), \
                 patch.object(push_service, "VAPID_KEYS_FILE", secret_file):
                keys = push_service.get_or_create_vapid_keys()
                self.assertFalse(os.path.exists(legacy_file))
                self.assertTrue(os.path.exists(secret_file))
                self.assertNotEqual(keys["private_key"], "LEGACY_PRIV")
                self.assertTrue(len(keys["public_key"]) > 20)

    def test_push_and_access_checks_enforce_live_account_and_company_isolation(self):
        from app.api.deps import is_user_access_allowed
        from app.services import push_service

        op_user = models.Usuario(
            nombre="Operador",
            email="op@flota.com",
            rol="operador",
            empresa=self.origin,
            password_hash="x",
            activo=True,
        )
        self.db.add(op_user)
        self.db.flush()
        sub = models.PushSubscription(
            usuario_id=op_user.id,
            empresa_id=self.origin.id,
            rol="operador",
            endpoint="https://push.example/1",
            p256dh="k1",
            auth="a1",
        )
        superadmin_user = models.Usuario(
            nombre="Superadmin",
            email="superadmin@copai.com",
            rol="superadmin",
            empresa=None,
            password_hash="x",
            activo=True,
        )
        peer_user = models.Usuario(
            nombre="Familiar 2",
            email="familiar2@flota.com",
            rol="operador",
            empresa=self.destination,
            password_hash="x",
            activo=True,
        )
        self.db.add_all([sub, superadmin_user, peer_user])
        self.db.flush()
        superadmin_sub = models.PushSubscription(
            usuario_id=superadmin_user.id,
            empresa_id=None,
            rol="superadmin",
            endpoint="https://push.example/superadmin-iphone",
            p256dh="ks",
            auth="as",
        )
        peer_sub = models.PushSubscription(
            usuario_id=peer_user.id,
            empresa_id=self.destination.id,
            rol="operador",
            endpoint="https://push.example/peer-2",
            p256dh="k2",
            auth="a2",
        )
        self.db.add_all([superadmin_sub, peer_sub])
        self.db.commit()

        # Reasignar usuario de origin a destination mientras su PushSubscription aún apuntaba a origin
        op_user.empresa_id = self.destination.id
        self.db.commit()

        from unittest.mock import MagicMock
        mocked_webpush = MagicMock()
        session_factory = sessionmaker(bind=self.db.get_bind())
        with patch.object(push_service, "SessionLocal", session_factory), \
             patch.object(push_service, "get_or_create_vapid_keys", return_value={"public_key": "P", "private_key": "K"}), \
             patch.object(push_service, "_get_webpush_client", return_value=(mocked_webpush, Exception)):
            # No debe recibir alertas de la empresa anterior (origin) ni filtrarse al iPhone del superadmin
            sent_old = push_service.send_web_push_sync(self.origin.id, "Alerta", "Test")
            self.assertEqual(sent_old, 0)
            mocked_webpush.assert_not_called()

            # Cuando un usuario toca la campanita (target_user_id + target_endpoint), SOLO llega a su teléfono
            # (ni al otro familiar de la misma cuenta ni al iPhone del superadmin)
            sent_bell_test = push_service.send_web_push_sync(
                self.destination.id,
                "🔔 Alertas COPAI GPS Activas",
                "Test campana",
                target_user_id=op_user.id,
                target_endpoint="https://push.example/1",
            )
            self.assertEqual(sent_bell_test, 1)

            # En una alerta vehicular real de destination, llega a los 2 usuarios de destination, pero NO al superadmin
            mocked_webpush.reset_mock()
            sent_new = push_service.send_web_push_sync(self.destination.id, "Alerta", "Test")
            self.assertEqual(sent_new, 2)

            # Si la empresa se suspende, se bloquea tanto el acceso como el envío de push
            self.destination.activo = False
            self.db.commit()
            self.db.refresh(op_user)
            self.assertFalse(is_user_access_allowed(op_user))
            sent_suspended = push_service.send_web_push_sync(self.destination.id, "Alerta", "Test")
            self.assertEqual(sent_suspended, 0)

    def test_engine_hours_caps_telemetry_gaps_and_separates_alert_types(self):
        now = datetime(2026, 11, 25, 10, 0, 0)
        # 5 min encendido continuo + un corte de señal de 10 horas + 5 min encendido continuo = 10 min (0.17 h)
        self.db.add_all([
            models.LecturaGPS(vehiculo_id=self.first.id, latitud=-15.8, longitud=-70.0, velocidad=20, ignicion=True, timestamp=now),
            models.LecturaGPS(vehiculo_id=self.first.id, latitud=-15.8, longitud=-70.0, velocidad=25, ignicion=True, timestamp=now + timedelta(minutes=5)),
            models.LecturaGPS(vehiculo_id=self.first.id, latitud=-15.8, longitud=-70.0, velocidad=20, ignicion=True, timestamp=now + timedelta(hours=10, minutes=5)),
            models.LecturaGPS(vehiculo_id=self.first.id, latitud=-15.8, longitud=-70.0, velocidad=0, ignicion=False, timestamp=now + timedelta(hours=10, minutes=10)),
            models.AlertaPanico(vehiculo_id=self.first.id, latitud=-15.8, longitud=-70.0, tipo="panico", fecha_hora=now + timedelta(minutes=1)),
            models.AlertaPanico(vehiculo_id=self.first.id, latitud=-15.8, longitud=-70.0, tipo="sabotaje", fecha_hora=now + timedelta(minutes=2)),
            models.AlertaPanico(vehiculo_id=self.first.id, latitud=-15.8, longitud=-70.0, tipo="exceso_velocidad", fecha_hora=now + timedelta(minutes=3)),
        ])
        self.db.commit()

        start = (now - timedelta(hours=1)).isoformat() + "Z"
        end = (now + timedelta(hours=12)).isoformat() + "Z"
        hist = vehiculos.get_historial(self.first.id, start, end, self.db, self.admin)
        self.assertEqual(hist["estadisticas"]["tiempo_encendido_minutos"], 10.0)

        rep = reportes.get_reporte_consolidado(start, end, "json", self.origin.id, self.db, self.admin)
        row = next(r for r in rep["data"] if r["Placa"] == self.first.placa)
        self.assertEqual(row["Horas Motor"], round(10.0 / 60.0, 2))
        self.assertEqual(row["Alertas Pánico"], 1)
        self.assertEqual(row["Alertas Sabotaje"], 1)
        self.assertEqual(row["Alertas Velocidad"], 1)
        self.assertEqual(row["Total Alertas"], 3)

    def test_particular_client_supports_up_to_three_family_users(self):
        from fastapi import BackgroundTasks

        titular = models.Usuario(
            nombre="Titular Particular",
            email="titular@particular.com",
            rol="admin",
            empresa=self.destination,
            password_hash="x",
            activo=True,
        )
        self.db.add(titular)
        self.db.commit()

        bg = BackgroundTasks()
        res2 = particulares.add_usuario_particular(
            self.destination.id,
            schemas.ParticularUsuarioCreate(nombre="Hijo", email="hijo@particular.com", password="1234"),
            bg,
            self.db,
            self.admin,
        )
        res3 = particulares.add_usuario_particular(
            self.destination.id,
            schemas.ParticularUsuarioCreate(nombre="Esposo", email="esposo@particular.com", password="1234"),
            bg,
            self.db,
            self.admin,
        )
        self.assertEqual(res2["usuario"]["email"], "hijo@particular.com")
        self.assertEqual(res3["usuario"]["email"], "esposo@particular.com")

        # Un 4to usuario debe ser rechazado (máximo 3 por cuenta particular)
        with self.assertRaises(HTTPException) as limit_err:
            particulares.add_usuario_particular(
                self.destination.id,
                schemas.ParticularUsuarioCreate(nombre="Cuarto", email="cuarto@particular.com", password="1234"),
                bg,
                self.db,
                self.admin,
            )
        self.assertEqual(limit_err.exception.status_code, 400)

        # El titular no puede ser eliminado como usuario adicional
        with self.assertRaises(HTTPException) as titular_err:
            particulares.delete_usuario_particular(self.destination.id, titular.id, self.db, self.admin)
        self.assertEqual(titular_err.exception.status_code, 400)

        # Eliminar a un usuario adicional (Esposo) libera 1 cupo quedando 2/3
        particulares.delete_usuario_particular(self.destination.id, res3["usuario"]["id"], self.db, self.admin)
        card = particulares.list_clientes_particulares(inactivos=False, db=self.db, current_user=self.admin)[0]
        self.assertEqual(card["total_usuarios"], 2)
        self.assertEqual(card["max_usuarios"], 3)
        self.assertTrue(card["usuarios"][0]["es_titular"])
        self.assertFalse(card["usuarios"][1]["es_titular"])

    def test_device_registration_accepts_international_m2m_msisdn_iccid_and_apn(self):
        from datetime import date

        created = dispositivos.create_dispositivo(
            schemas.DispositivoCreate(
                imei="861234567890999",
                numero_serie="SN-FMC130-M2M-01",
                modelo="FMC130",
                operador_sim="Teca IoT (M2M)",
                iccid_sim="893107052537033588",
                numero_sim="3197091316409",
                apn_sim="m2m.teca.pe",
                plan_sim="9) PLAN SIMCARD IOT-M2M 30MB/MES x 1AÑO (MOVISTAR, CLARO Y ENTEL)",
                fecha_activacion_sim=date(2026, 11, 27),
                fecha_vencimiento_sim=date(2027, 11, 27),
            ),
            self.db,
            self.admin,
        )
        self.assertEqual(created.imei, "861234567890999")
        self.assertEqual(created.iccid_sim, "893107052537033588")
        self.assertEqual(created.numero_sim, "3197091316409")
        self.assertEqual(created.apn_sim, "m2m.teca.pe")

        # Búsqueda por MSISDN internacional y por APN
        found_by_msisdn = dispositivos.list_dispositivos(None, "3197091316409", self.db, self.admin)
        self.assertEqual(len(found_by_msisdn), 1)
        self.assertEqual(found_by_msisdn[0].id, created.id)

        found_by_apn = dispositivos.list_dispositivos(None, "m2m.teca.pe", self.db, self.admin)
        self.assertEqual(len(found_by_apn), 1)
        self.assertEqual(found_by_apn[0].id, created.id)

        # También soporta números peruanos convencionales de 9 dígitos sin exigir +51
        updated = dispositivos.update_dispositivo(
            created.id,
            schemas.DispositivoUpdate(numero_sim="987654321", apn_sim="claro.pe"),
            self.db,
            self.admin,
        )
        self.assertEqual(updated.numero_sim, "987654321")
        self.assertEqual(updated.apn_sim, "claro.pe")
        self.assertEqual(updated.iccid_sim, "893107052537033588")

    def test_android_native_and_fcm_subscriptions_respect_user_isolation(self):
        from app.services import push_service

        u_android = models.Usuario(
            nombre="Usuaria Android",
            email="android@particular.com",
            rol="operador",
            empresa=self.destination,
            password_hash="x",
            activo=True,
        )
        self.db.add(u_android)
        self.db.flush()
        sub_android = models.PushSubscription(
            usuario_id=u_android.id,
            empresa_id=self.destination.id,
            rol="operador",
            endpoint="copai-android://and-device-001",
            p256dh="android-native-bridge",
            auth="android-native-bridge",
        )
        sub_fcm = models.PushSubscription(
            usuario_id=u_android.id,
            empresa_id=self.destination.id,
            rol="operador",
            endpoint="fcm://token-fcm-android-001",
            p256dh="android-native-bridge",
            auth="android-native-bridge",
        )
        self.db.add_all([sub_android, sub_fcm])
        self.db.commit()

        session_factory = sessionmaker(bind=self.db.get_bind())
        with patch.object(push_service, "SessionLocal", session_factory), \
             patch.object(push_service, "get_or_create_vapid_keys", return_value={"public_key": "P", "private_key": "K"}):
            # Alerta de otra empresa (origin) no se envía a los canales Android de destination
            self.assertEqual(push_service.send_web_push_sync(self.origin.id, "Alerta", "Test"), 0)
            # Confirmación de campana solo llega al endpoint específico
            self.assertEqual(
                push_service.send_web_push_sync(
                    self.destination.id,
                    "🔔 Alertas COPAI GPS Activas",
                    "Test",
                    target_user_id=u_android.id,
                    target_endpoint="copai-android://and-device-001",
                ),
                1,
            )
            # Alerta vehicular de destination llega a las suscripciones Android registradas de destination
            self.assertEqual(push_service.send_web_push_sync(self.destination.id, "Alerta", "Test"), 2)

    def test_modo_resguardo_detects_ignition_notice_movement_geofence_and_jammer(self):
        self.link(self.first)
        user_a = models.Usuario(
            nombre="Usuario A", email="usera@flota.com", rol="operador",
            empresa=self.origin, password_hash="x", activo=True,
        )
        user_b = models.Usuario(
            nombre="Usuario B", email="userb@flota.com", rol="operador",
            empresa=self.origin, password_hash="x", activo=True,
        )
        superadmin_u = models.Usuario(
            nombre="Superadmin Real", email="sa_resg@copai.com", rol="superadmin",
            empresa=None, password_hash="x", activo=True,
        )
        self.db.add_all([user_a, user_b, superadmin_u])
        self.db.commit()

        now = datetime.utcnow()
        # Guardar posición inicial estacionado (motor apagado)
        tcp_listener.save_records_to_db(
            self.device_id,
            self.imei,
            [self.record(now, satellites=10, latitude=-15.4980, longitude=-70.1330)],
        )

        # SOLO user_a activa Modo Resguardo (radio 20m por defecto)
        res_on = vehiculos.toggle_modo_resguardo(
            self.first.id,
            schemas.VehiculoResguardoToggle(activo=True, radio_m=20),
            self.db,
            user_a,
        )
        self.assertTrue(res_on["modo_resguardo"])
        self.assertEqual(res_on["resguardo_radio_m"], 20)
        self.assertAlmostEqual(res_on["resguardo_lat"], -15.4980, places=4)

        # Aislamiento estricto por usuario: user_b y superadmin siguen viendo modo_resguardo = False
        list_a = vehiculos.list_vehiculos(None, None, None, self.db, user_a)
        list_b = vehiculos.list_vehiculos(None, None, None, self.db, user_b)
        list_sa = vehiculos.list_vehiculos(None, None, self.origin.id, self.db, superadmin_u)
        self.assertTrue(next(v for v in list_a if v.id == self.first.id).modo_resguardo)
        self.assertFalse(next(v for v in list_b if v.id == self.first.id).modo_resguardo)
        self.assertFalse(next(v for v in list_sa if v.id == self.first.id).modo_resguardo)

        # 1) Encendido de motor -> notificación simple SOLO para user_a (ni user_b ni superadmin)
        ign_rec = self.record(now + timedelta(seconds=10), satellites=10, latitude=-15.4980, longitude=-70.1330)
        ign_rec["ignicion"] = True
        saved_ign = tcp_listener.save_records_to_db(self.device_id, self.imei, [ign_rec])
        self.assertIsNotNone(saved_ign["resguardo_ignition_notice"])
        self.assertEqual(saved_ign["resguardo_ignition_notice"]["target_user_ids"], [user_a.id])
        self.assertIsNone(saved_ign["resguardo_alert_info"])

        # 2) Movimiento / remolque con motor apagado (Towing AVL 246) -> alerta SOLO para user_a
        tow_rec = self.record(now + timedelta(seconds=20), satellites=10, latitude=-15.4980, longitude=-70.1330)
        tow_rec["ignicion"] = False
        tow_rec["remolque_towing"] = True
        saved_tow = tcp_listener.save_records_to_db(self.device_id, self.imei, [tow_rec])
        self.assertIsNotNone(saved_tow["resguardo_alert_info"])
        self.assertEqual(saved_tow["resguardo_alert_info"]["tipo"], "movimiento_resguardo")
        self.assertEqual(saved_tow["resguardo_alert_info"]["target_user_id"], user_a.id)

        # Aislamiento en polling HTTP: solo user_a ve su alerta privada de movimiento_resguardo; user_b y superadmin NO la ven
        from app.api import alertas as alertas_api
        pending_a = alertas_api.get_alertas_pendientes(None, None, self.db, user_a)
        pending_b = alertas_api.get_alertas_pendientes(None, None, self.db, user_b)
        pending_sa = alertas_api.get_alertas_pendientes(None, self.origin.id, self.db, superadmin_u)
        self.assertEqual({a.tipo for a in pending_a}, {"movimiento_resguardo"})
        self.assertEqual(pending_b, [])
        self.assertEqual(pending_sa, [])

        # 3) Interferencia / Jammer RF (AVL 249) -> funciona 24/7 para la cuenta dueña (incluso sin escudo), sin duplicar
        jam_rec = self.record(now + timedelta(seconds=30), satellites=10, latitude=-15.4980, longitude=-70.1330)
        jam_rec["jamming_detectado"] = True
        saved_jam = tcp_listener.save_records_to_db(self.device_id, self.imei, [jam_rec])
        self.assertIsNotNone(saved_jam["jammer_alert_info"])
        self.assertEqual(saved_jam["jammer_alert_info"]["tipo"], "jammer")
        self.assertIsNone(saved_jam["resguardo_alert_info"])

        # 4) Si superadmin desactiva SU propio escudo, NO desactiva el de user_a
        vehiculos.toggle_modo_resguardo(self.first.id, schemas.VehiculoResguardoToggle(activo=False), self.db, superadmin_u)
        self.assertTrue(next(v for v in vehiculos.list_vehiculos(None, None, None, self.db, user_a) if v.id == self.first.id).modo_resguardo)

        # 5) Cuando user_a desactiva su escudo -> deja de recibir eventos de resguardo
        res_off = vehiculos.toggle_modo_resguardo(
            self.first.id,
            schemas.VehiculoResguardoToggle(activo=False),
            self.db,
            user_a,
        )
        self.assertFalse(res_off["modo_resguardo"])
        after_off = self.record(now + timedelta(seconds=40), satellites=10, latitude=-15.5050, longitude=-70.1400)
        after_off["ignicion"] = True
        saved_off = tcp_listener.save_records_to_db(self.device_id, self.imei, [after_off])
        self.assertIsNone(saved_off["resguardo_ignition_notice"])
        self.assertIsNone(saved_off["resguardo_alert_info"])

        # 6) Con el motor encendido / en línea NO se debe permitir activar Modo Resguardo (evita falsas alarmas en marcha)
        with self.assertRaises(HTTPException) as ctx_running:
            vehiculos.toggle_modo_resguardo(self.first.id, schemas.VehiculoResguardoToggle(activo=True), self.db, user_b)
        self.assertEqual(ctx_running.exception.status_code, 400)

        # Una vez que el vehículo se estaciona y apaga el motor -> SÍ permite activar Modo Resguardo
        parked_off = self.record(now + timedelta(seconds=50), satellites=10, latitude=-15.5050, longitude=-70.1400)
        parked_off["ignicion"] = False
        parked_off["speed"] = 0
        tcp_listener.save_records_to_db(self.device_id, self.imei, [parked_off])
        res_parked = vehiculos.toggle_modo_resguardo(self.first.id, schemas.VehiculoResguardoToggle(activo=True), self.db, user_b)
        self.assertTrue(res_parked["modo_resguardo"])

        # 7) Desplazamiento >20m INCLUSO con batería desconectada (ext=0V, sabotaje) -> DEBE disparar movimiento_resguardo para user_b
        moved_on_int_bat = self.record(now + timedelta(seconds=60), satellites=10, latitude=-15.50535, longitude=-70.1400)
        moved_on_int_bat["ignicion"] = False
        moved_on_int_bat["bateria_ext"] = 0.0
        moved_on_int_bat["speed"] = 5
        saved_moved = tcp_listener.save_records_to_db(self.device_id, self.imei, [moved_on_int_bat])
        self.assertIsNotNone(saved_moved["resguardo_alert_info"])
        self.assertEqual(saved_moved["resguardo_alert_info"]["tipo"], "movimiento_resguardo")
        self.assertEqual(saved_moved["resguardo_alert_info"]["target_user_id"], user_b.id)

    def test_crash_detection_avl_247_creates_company_isolated_alert(self):
        self.link(self.first)
        user_origin = models.Usuario(
            nombre="Familiar Origen", email="fam_orig@flota.com", rol="operador",
            empresa=self.origin, password_hash="x", activo=True,
        )
        user_other = models.Usuario(
            nombre="Otro Cliente", email="fam_other@flota.com", rol="operador",
            empresa=self.destination, password_hash="x", activo=True,
        )
        self.db.add_all([user_origin, user_other])
        self.db.commit()

        now = datetime.utcnow()
        # 1) Paquetes de Crash Trace (AVL 247 en {2,3,4,5} o con AVL 257) deben ser ignorados por completo
        trace_rec_1 = self.record(now - timedelta(seconds=15), satellites=10, latitude=-15.4980, longitude=-70.1330)
        trace_rec_1["io_dict"] = {247: 4, 257: b"\x00\x01\x02\x03"}
        trace_rec_1["crash_detectado"] = False
        saved_trace_1 = tcp_listener.save_records_to_db(self.device_id, self.imei, [trace_rec_1])
        self.assertIsNone(saved_trace_1["crash_alert_info"])

        trace_rec_2 = self.record(now - timedelta(seconds=10), satellites=10, latitude=-15.4980, longitude=-70.1330)
        trace_rec_2["io_dict"] = {247: 2}
        trace_rec_2["crash_detectado"] = False
        saved_trace_2 = tcp_listener.save_records_to_db(self.device_id, self.imei, [trace_rec_2])
        self.assertIsNone(saved_trace_2["crash_alert_info"])

        # 2) Impacto real (AVL 247 == 1) -> crea exactamente 1 alerta aislada a la empresa dueña
        crash_rec = self.record(now, satellites=10, latitude=-15.4980, longitude=-70.1330)
        crash_rec["speed"] = 42
        crash_rec["io_dict"] = {239: 1, 247: 1}
        crash_rec["crash_detectado"] = True
        saved = tcp_listener.save_records_to_db(self.device_id, self.imei, [crash_rec])

        self.assertIsNotNone(saved["crash_alert_info"])
        self.assertEqual(saved["crash_alert_info"]["velocidad"], 42)

        from app.api import alertas as alertas_api
        origin_pending = alertas_api.get_alertas_pendientes(None, None, self.db, user_origin)
        other_pending = alertas_api.get_alertas_pendientes(None, None, self.db, user_other)
        self.assertEqual([a.tipo for a in origin_pending], ["choque"])
        self.assertEqual(other_pending, [])

        # 3) Paquete repetido mientras sigue pendiente -> NO vuelve a disparar sirena ni duplica alerta
        dup_rec = self.record(now + timedelta(seconds=10), satellites=10, latitude=-15.4981, longitude=-70.1331)
        dup_rec["speed"] = 40
        dup_rec["io_dict"] = {239: 1, 247: 1}
        dup_rec["crash_detectado"] = True
        saved_dup = tcp_listener.save_records_to_db(self.device_id, self.imei, [dup_rec])
        self.assertIsNone(saved_dup["crash_alert_info"])

        # 4) Usuario marca la alerta como 'falsa_alarma' -> otro paquete dentro de 3 min NO genera bucle
        alerta_db = self.db.query(models.AlertaPanico).filter(models.AlertaPanico.id == origin_pending[0].id).first()
        alerta_db.estado = "falsa_alarma"
        self.db.commit()

        within_cooldown = self.record(now + timedelta(seconds=30), satellites=10, latitude=-15.4982, longitude=-70.1332)
        within_cooldown["speed"] = 10
        within_cooldown["io_dict"] = {239: 1, 247: 1}
        within_cooldown["crash_detectado"] = True
        saved_cool = tcp_listener.save_records_to_db(self.device_id, self.imei, [within_cooldown])
        self.assertIsNone(saved_cool["crash_alert_info"])
        self.assertEqual(alertas_api.get_alertas_pendientes(None, None, self.db, user_origin), [])

        # 5) Pasados 4 minutos (> cooldown de 3 min), un impacto real nuevo sí genera alerta
        after_cooldown = self.record(now + timedelta(minutes=4), satellites=10, latitude=-15.4990, longitude=-70.1340)
        after_cooldown["speed"] = 35
        after_cooldown["io_dict"] = {239: 1, 247: 6}
        after_cooldown["crash_detectado"] = True
        saved_after = tcp_listener.save_records_to_db(self.device_id, self.imei, [after_cooldown])
        self.assertIsNotNone(saved_after["crash_alert_info"])
        self.assertEqual(len(alertas_api.get_alertas_pendientes(None, None, self.db, user_origin)), 1)

    def test_speed_alert_is_informational_with_10_min_cooldown_and_peak_update(self):
        self.link(self.first)
        self.origin.limite_velocidad = 100
        user_origin = models.Usuario(
            nombre="Gerente Velocidad", email="vel_orig@flota.com", rol="admin",
            empresa=self.origin, password_hash="x", activo=True,
        )
        self.db.add(user_origin)
        self.db.commit()

        t0 = datetime.utcnow() + timedelta(seconds=5)
        # 1) Primer exceso (>100 km/h) -> notifica 1 vez, se guarda como 'atendida' (informativo, NO pendiente)
        r1 = self.record(t0, satellites=10, latitude=-15.4980, longitude=-70.1330)
        r1["speed"] = 105
        s1 = tcp_listener.save_records_to_db(self.device_id, self.imei, [r1])
        self.assertIsNotNone(s1["speed_alert_info"])
        self.assertEqual(s1["speed_alert_info"]["velocidad"], 105)
        self.assertEqual(s1["speed_alert_info"]["limite"], 100)

        from app.api import alertas as alertas_api
        self.assertEqual(alertas_api.get_alertas_pendientes(None, None, self.db, user_origin), [])

        # 2) Dentro de 10 minutos (+3 min a 112 km/h) -> CERO nueva notificación, pero actualiza pico a 112 km/h
        r2 = self.record(t0 + timedelta(minutes=3), satellites=10, latitude=-15.4990, longitude=-70.1340)
        r2["speed"] = 112
        s2 = tcp_listener.save_records_to_db(self.device_id, self.imei, [r2])
        self.assertIsNone(s2["speed_alert_info"])
        hist = alertas_api.get_alertas_historial(None, self.db, user_origin)
        self.assertEqual(len(hist), 1)
        self.assertEqual(hist[0].velocidad, 112)
        self.assertEqual(hist[0].estado, "atendida")

        # 3) Pasados 10 minutos (+11 min a 108 km/h) -> vuelve a emitir 1 nuevo aviso informativo
        r3 = self.record(t0 + timedelta(minutes=11), satellites=10, latitude=-15.5000, longitude=-70.1350)
        r3["speed"] = 108
        s3 = tcp_listener.save_records_to_db(self.device_id, self.imei, [r3])
        self.assertIsNotNone(s3["speed_alert_info"])
        self.assertEqual(s3["speed_alert_info"]["velocidad"], 108)
        self.assertEqual(len(alertas_api.get_alertas_historial(None, self.db, user_origin)), 2)

    def test_motor_control_enforces_password_relay_flag_and_20kmh_road_safety(self):
        self.link(self.first)
        from fastapi import HTTPException
        from app.core.security import get_password_hash

        owner = models.Usuario(
            nombre="Dueño Motor", email="motor_owner@flota.com", rol="admin",
            empresa=self.origin, password_hash=get_password_hash("ClaveSegura123"), activo=True,
        )
        other_user = models.Usuario(
            nombre="Otro Usuario", email="motor_other@flota.com", rol="admin",
            empresa=self.destination, password_hash=get_password_hash("ClaveSegura123"), activo=True,
        )
        self.db.add_all([owner, other_user])
        self.db.commit()

        # 1) Contraseña incorrecta -> 403
        with self.assertRaises(HTTPException) as ctx1:
            vehiculos.controlar_motor_remoto(
                self.first.id,
                schemas.MotorControlRequest(accion="apagar", password="MalPassword"),
                self.db,
                owner,
            )
        self.assertEqual(ctx1.exception.status_code, 403)

        # 2) Sin relé habilitado (tiene_corte_motor=False) -> 400
        with self.assertRaises(HTTPException) as ctx2:
            vehiculos.controlar_motor_remoto(
                self.first.id,
                schemas.MotorControlRequest(accion="apagar", password="ClaveSegura123"),
                self.db,
                owner,
            )
        self.assertEqual(ctx2.exception.status_code, 400)

        # Habilitar relé DOUT1 en el dispositivo
        dev = self.db.query(models.Dispositivo).filter_by(id=self.device_id).first()
        dev.tiene_corte_motor = True
        self.db.commit()

        # 3) Aislamiento de otra empresa -> 403
        with self.assertRaises(HTTPException) as ctx_iso:
            vehiculos.controlar_motor_remoto(
                self.first.id,
                schemas.MotorControlRequest(accion="apagar", password="ClaveSegura123"),
                self.db,
                other_user,
            )
        self.assertEqual(ctx_iso.exception.status_code, 403)

        # 4) Velocidad > 20 km/h (ej. 55 km/h) -> bloqueo de seguridad vial 409
        t_fast = datetime.utcnow() + timedelta(seconds=2)
        fast_rec = self.record(t_fast, satellites=10, latitude=-15.4980, longitude=-70.1330)
        fast_rec["speed"] = 55
        tcp_listener.save_records_to_db(self.device_id, self.imei, [fast_rec])
        with self.assertRaises(HTTPException) as ctx_speed:
            vehiculos.controlar_motor_remoto(
                self.first.id,
                schemas.MotorControlRequest(accion="apagar", password="ClaveSegura123"),
                self.db,
                owner,
            )
        self.assertEqual(ctx_speed.exception.status_code, 409)

        # 5) Velocidad <= 20 km/h (ej. 0 km/h) -> comando aprobado, en cola y auditado en comandos_gps
        stop_rec = self.record(t_fast + timedelta(seconds=5), satellites=10, latitude=-15.4980, longitude=-70.1330)
        stop_rec["speed"] = 0
        tcp_listener.save_records_to_db(self.device_id, self.imei, [stop_rec])
        from app.services import push_service
        with patch.object(push_service, "send_web_push_sync", return_value=0):
            res_cut = vehiculos.controlar_motor_remoto(
                self.first.id,
                schemas.MotorControlRequest(accion="apagar", password="ClaveSegura123"),
                self.db,
                owner,
            )
            self.assertTrue(res_cut["motor_cortado"])
            self.assertEqual(res_cut["comando"], "setdigout 1")

            # 6) Restaurar motor -> setdigout 0
            res_restore = vehiculos.controlar_motor_remoto(
                self.first.id,
                schemas.MotorControlRequest(accion="encender", password="ClaveSegura123"),
                self.db,
                owner,
            )
            self.assertFalse(res_restore["motor_cortado"])
            self.assertEqual(res_restore["comando"], "setdigout 0")
        cmds = vehiculos.listar_comandos_vehiculo(self.first.id, self.db, owner)
        self.assertEqual(len(cmds), 2)
        self.assertEqual(cmds[0].comando, "setdigout 0")
        self.assertEqual(cmds[0].estado, "pendiente")
        self.assertEqual(cmds[1].comando, "setdigout 1")
        self.assertEqual(cmds[1].estado, "reemplazado")

    def test_distribuidor_saas_full_isolation_and_stock_control(self):
        from fastapi import BackgroundTasks
        from app.api import distribuidores, empresas, particulares, usuarios, alertas
        from app.api.deps import is_user_access_allowed

        bg = BackgroundTasks()

        # 1) Superadmin crea dos Distribuidores SaaS independientes: Iván SAC y Carlos EIRL
        dist_ivan = distribuidores.crear_distribuidor(
            schemas.DistribuidorCreate(
                nombre="Iván SAC",
                ruc_dni="20601112223",
                telefono="987111222",
                color_primario="#0284C7",
                plan_servicio="anual",
                usuario_nombre="Iván Quispe",
                usuario_email="ivan@ivansac.com",
                usuario_password="IvanPassword123",
            ),
            bg,
            self.db,
            self.admin,
        )
        dist_carlos = distribuidores.crear_distribuidor(
            schemas.DistribuidorCreate(
                nombre="Carlos EIRL",
                ruc_dni="20609998887",
                telefono="987999888",
                color_primario="#059669",
                plan_servicio="anual",
                usuario_nombre="Carlos Mamani",
                usuario_email="carlos@carloseirl.com",
                usuario_password="CarlosPassword123",
            ),
            bg,
            self.db,
            self.admin,
        )

        user_ivan = self.db.query(models.Usuario).filter_by(email="ivan@ivansac.com").first()
        user_carlos = self.db.query(models.Usuario).filter_by(email="carlos@carloseirl.com").first()
        self.assertIsNotNone(user_ivan)
        self.assertEqual(user_ivan.rol, "distribuidor")
        self.assertEqual(user_ivan.distribuidor_id, dist_ivan.id)

        # 2) Superadmin registra 2 GPS nuevos y asigna 1 a Iván SAC y 1 a Carlos EIRL (self.device_id queda en CopAI)
        gps_ivan = dispositivos.create_dispositivo(
            schemas.DispositivoCreate(imei="861111111111111", numero_serie="SN-IVAN-1", modelo="FMC920"),
            self.db,
            self.admin,
        )
        gps_carlos = dispositivos.create_dispositivo(
            schemas.DispositivoCreate(imei="862222222222222", numero_serie="SN-CARLOS-1", modelo="FMC130"),
            self.db,
            self.admin,
        )
        distribuidores.asignar_dispositivos_a_distribuidor(
            dist_ivan.id,
            schemas.DistribuidorAsignarDispositivos(dispositivo_ids=[gps_ivan.id]),
            self.db,
            self.admin,
        )
        distribuidores.asignar_dispositivos_a_distribuidor(
            dist_carlos.id,
            schemas.DistribuidorAsignarDispositivos(dispositivo_ids=[gps_carlos.id]),
            self.db,
            self.admin,
        )

        # Iván solo ve SU GPS asignado (ni CopAI ni Carlos)
        stock_ivan = dispositivos.list_dispositivos(None, None, self.db, user_ivan)
        self.assertEqual([d.id for d in stock_ivan], [gps_ivan.id])

        # Iván NO puede registrar IMEIs piratas ni borrar equipos GPS
        with self.assertRaises(HTTPException) as ctx_create_dev:
            dispositivos.create_dispositivo(
                schemas.DispositivoCreate(imei="869999999999999", numero_serie="SN-PIRATA", modelo="FMC920"),
                self.db,
                user_ivan,
            )
        self.assertEqual(ctx_create_dev.exception.status_code, 403)

        with self.assertRaises(HTTPException) as ctx_del_dev:
            dispositivos.delete_dispositivo(gps_ivan.id, self.db, user_ivan)
        self.assertEqual(ctx_del_dev.exception.status_code, 403)

        # Iván SÍ puede activar corte de motor en su propio GPS
        updated_gps = dispositivos.update_dispositivo(
            gps_ivan.id,
            schemas.DispositivoUpdate(tiene_corte_motor=True, notas="Relé instalado por Iván"),
            self.db,
            user_ivan,
        )
        self.assertTrue(updated_gps.tiene_corte_motor)

        # 3) Iván crea su propio Cliente Particular usando SU GPS de stock
        part_ivan = particulares.create_cliente_particular(
            schemas.ClienteParticularCreate(
                nombre="Cliente de Iván",
                documento="44556677",
                telefono="999111000",
                email="cliente.ivan@gmail.com",
                password="ClientePassword1",
                placa="IVA-101",
                marca="Toyota",
                modelo="Yaris",
                dispositivo_id=gps_ivan.id,
            ),
            bg,
            self.db,
            user_ivan,
        )
        self.assertEqual(part_ivan["vehiculo"]["placa"], "IVA-101")

        # Iván NO puede robar el GPS de Carlos ni registrar un IMEI desconocido al crear otro particular
        with self.assertRaises(HTTPException) as ctx_steal:
            particulares.create_cliente_particular(
                schemas.ClienteParticularCreate(
                    nombre="Intento Robo GPS",
                    email="robo@gmail.com",
                    password="Password123",
                    placa="ROB-999",
                    dispositivo_id=gps_carlos.id,
                ),
                bg,
                self.db,
                user_ivan,
            )
        self.assertEqual(ctx_steal.exception.status_code, 403)

        with self.assertRaises(HTTPException) as ctx_pirate:
            particulares.create_cliente_particular(
                schemas.ClienteParticularCreate(
                    nombre="Intento IMEI Nuevo",
                    email="pirata@gmail.com",
                    password="Password123",
                    placa="PIR-888",
                    imei="868888888888888",
                    modelo_gps="FMC920",
                ),
                bg,
                self.db,
                user_ivan,
            )
        self.assertEqual(ctx_pirate.exception.status_code, 403)

        # 4) Aislamiento total de visibilidad en 3 vías (CopAI <-> Iván <-> Carlos)
        # Iván ve solo su vehículo IVA-101 (no los de CopAI)
        vehs_ivan = vehiculos.list_vehiculos(None, None, None, self.db, user_ivan)
        self.assertEqual([v.placa for v in vehs_ivan], ["IVA-101"])

        # Carlos NO ve nada de Iván ni de CopAI
        vehs_carlos = vehiculos.list_vehiculos(None, None, None, self.db, user_carlos)
        self.assertEqual(vehs_carlos, [])
        parts_carlos = particulares.list_clientes_particulares(False, self.db, user_carlos)
        self.assertEqual(parts_carlos, [])

        # Superadmin puede separar limpiamente scope='copai' vs scope='distribuidores'
        parts_copai_only = particulares.list_clientes_particulares(False, self.db, self.admin, scope="copai")
        parts_dist_only = particulares.list_clientes_particulares(False, self.db, self.admin, scope="distribuidores")
        self.assertFalse(any(p["id"] == part_ivan["id"] for p in parts_copai_only))
        self.assertTrue(any(p["id"] == part_ivan["id"] and p["distribuidor_nombre"] == "Iván SAC" for p in parts_dist_only))

        # 4b) Independencia de alertas y notificaciones SaaS:
        # Las alertas de clientes de Iván SAC las recibe Iván SAC y su cliente — JAMÁS bombardean al Superadmin,
        # pero el Superadmin puede auditarlas silenciosamente desde /api/distribuidores/{id}/detalle y scope='distribuidores'.
        from app.services import push_service
        veh_ivan = self.db.query(models.Vehiculo).filter_by(placa="IVA-101").first()
        al_ivan = models.AlertaPanico(
            vehiculo_id=veh_ivan.id,
            tipo="sabotaje",
            estado="pendiente",
            latitud=-15.5,
            longitud=-70.1,
        )
        self.db.add(al_ivan)
        super_user_saas = models.Usuario(
            nombre="Super SaaS",
            email="super.saas@copai.com",
            password_hash="x",
            rol="superadmin",
            activo=True,
        )
        self.db.add(super_user_saas)
        self.db.flush()
        client_ivan_user = self.db.query(models.Usuario).filter_by(email="cliente.ivan@gmail.com").first()
        self.db.add_all([
            models.PushSubscription(usuario_id=super_user_saas.id, endpoint="fcm://tok_sa_saas", p256dh="f", auth="f"),
            models.PushSubscription(usuario_id=user_ivan.id, endpoint="fcm://tok_ivan_dist", p256dh="f", auth="f"),
            models.PushSubscription(usuario_id=client_ivan_user.id, endpoint="fcm://tok_ivan_cli", p256dh="f", auth="f"),
        ])
        self.db.commit()

        # Alerta pendiente por defecto para Superadmin NO incluye alertas de socios distribuidores
        sa_pend_default = alertas.get_alertas_pendientes(db=self.db, current_user=super_user_saas)
        self.assertFalse(any(a.id == al_ivan.id for a in sa_pend_default))
        # Con scope='distribuidores' o en /detalle sí puede auditarlas silenciosamente
        sa_pend_dist = alertas.get_alertas_pendientes(db=self.db, current_user=super_user_saas, scope="distribuidores")
        self.assertTrue(any(a.id == al_ivan.id and a.distribuidor_nombre == "Iván SAC" for a in sa_pend_dist))
        detail_ivan = distribuidores.obtener_detalle_distribuidor(dist_ivan.id, self.db, super_user_saas)
        self.assertEqual(detail_ivan["alertas_pendientes_count"], 1)
        self.assertTrue(any(a["id"] == al_ivan.id for a in detail_ivan["alertas"]))

        # Push vehicular de cliente de Iván SAC llega a Iván y a su cliente, JAMÁS al Superadmin
        delivered_saas = []
        session_factory = sessionmaker(bind=self.db.get_bind())
        with patch.object(push_service, "SessionLocal", session_factory), \
             patch.object(push_service, "_send_fcm_push", side_effect=lambda tok, *a, **kw: (delivered_saas.append(tok) or True, False)):
            push_service.send_web_push_sync(
                empresa_id=veh_ivan.empresa_id,
                title="SABOTAJE IVA-101",
                body="Corte de batería",
                vehiculo_id=veh_ivan.id,
                include_superadmins=True,
            )
            self.assertEqual(sorted(delivered_saas), sorted(["tok_ivan_cli", "tok_ivan_dist"]))
            self.assertNotIn("tok_sa_saas", delivered_saas)

        # Retiro masivo de stock disponible de un distribuidor funciona correctamente
        dev_extra = models.Dispositivo(
            imei="869999999999999",
            numero_serie="EXTRA",
            modelo="FMC920",
            distribuidor_id=dist_ivan.id,
            estado="disponible",
        )
        self.db.add(dev_extra)
        self.db.commit()
        ret_res = distribuidores.retirar_dispositivos_masivo(
            dist_ivan.id,
            schemas.DistribuidorAsignarDispositivos(dispositivo_ids=[dev_extra.id]),
            self.db,
            super_user_saas,
        )
        self.assertEqual(ret_res["retirados"], 1)
        self.db.refresh(dev_extra)
        self.assertIsNone(dev_extra.distribuidor_id)

        # 5) Suspensión en cascada: si Superadmin suspende a Iván SAC, se bloquea Iván Y su cliente
        self.assertTrue(is_user_access_allowed(user_ivan))
        self.assertTrue(is_user_access_allowed(client_ivan_user))

        distribuidores.gestionar_suscripcion_distribuidor(
            dist_ivan.id,
            schemas.SuscripcionAccionRequest(accion="suspender"),
            self.db,
            self.admin,
        )
        self.db.refresh(user_ivan)
        self.db.refresh(client_ivan_user)
        self.assertFalse(is_user_access_allowed(user_ivan))
        self.assertFalse(is_user_access_allowed(client_ivan_user))

    def test_buffered_old_cache_skips_live_alerts_and_indoor_unsynced_rtc_shows_motor_on(self):
        self.link(self.first)
        # Simular asignación antigua (sin restricción gps_asignado_at) como en equipos existentes
        self.first.gps_asignado_at = None
        self.origin.limite_velocidad = 20
        self.db.commit()

        now = datetime.utcnow()
        month_ago = now - timedelta(days=32)

        # 1) Descarga de caché flash de hace 1 mes con exceso de velocidad, sabotaje y choque ->
        #    DEBE guardar historial en lecturas_gps pero JAMÁS disparar alertas en vivo hoy.
        old_cached = self.record(month_ago, satellites=10, latitude=-15.4814, longitude=-70.1368)
        old_cached["speed"] = 55
        old_cached["ignicion"] = False
        old_cached["bateria_ext"] = 0.0
        old_cached["unplug_sabotaje"] = True
        old_cached["crash_detectado"] = True
        old_cached["io_dict"] = {239: 0, 66: 0, 252: 1, 247: 1}
        res_old = tcp_listener.save_records_to_db(self.device_id, self.imei, [old_cached])

        self.assertIsNone(res_old["speed_alert_info"])
        self.assertIsNone(res_old["sabotage_alert_info"])
        self.assertIsNone(res_old["crash_alert_info"])
        self.assertEqual(self.db.query(models.AlertaPanico).filter_by(vehiculo_id=self.first.id).count(), 0)
        self.assertEqual(self.db.query(models.LecturaGPS).filter_by(vehiculo_id=self.first.id).count(), 1)

        # 2) Paquete EN VIVO bajo techo (0 satélites, sin fix) con reloj RTC desincronizado (ej. año 2025 o 2003)
        #    y motor ENCENDIDO (ignicion=True, bateria_ext=12.03V) -> debe reflejar Motor ON y Online de inmediato
        #    conservando las últimas coordenadas válidas (-15.4814, -70.1368).
        unsynced_indoor = self.record(datetime(2025, 3, 15, 12, 0, 0), satellites=0, latitude=0.0, longitude=0.0)
        unsynced_indoor["ignicion"] = True
        unsynced_indoor["bateria_ext"] = 12.03
        unsynced_indoor["io_dict"] = {239: 1, 1: 1, 66: 12030, 69: 2}
        res_live = tcp_listener.save_records_to_db(self.device_id, self.imei, [unsynced_indoor])

        self.assertIsNotNone(res_live["lectura"])
        self.assertTrue(res_live["lectura"]["online"])
        self.assertTrue(res_live["lectura"]["ignicion"])
        self.assertAlmostEqual(res_live["lectura"]["bateria_ext"], 12.03, places=2)

        fleet = vehiculos.list_vehiculos(None, None, None, self.db, self.admin)
        v_out = next(v for v in fleet if v.id == self.first.id)
        self.assertTrue(v_out.ultima_lectura.online)
        self.assertTrue(v_out.ultima_lectura.ignicion)
        self.assertAlmostEqual(v_out.ultima_lectura.bateria_ext, 12.03, places=2)
        self.assertAlmostEqual(v_out.ultima_lectura.latitud, -15.4814, places=4)
        self.assertAlmostEqual(v_out.ultima_lectura.longitud, -70.1368, places=4)

    def test_propietario_role_strict_vehicle_isolation_and_manager_notifications(self):
        from fastapi import BackgroundTasks
        from app.api import alertas, conductores, usuarios
        from app.core import security
        from app.services import push_service
        from app.websockets.manager import manager

        # Crear 2 vehículos adicionales en la misma empresa (V1 = self.first, V2, V3)
        v1 = self.first
        v2 = models.Vehiculo(empresa_id=self.origin.id, placa="OWN-002", padron="PAD-02")
        v3 = models.Vehiculo(empresa_id=self.origin.id, placa="OWN-003", padron="PAD-03")
        dev1 = self.device
        dev1.tiene_corte_motor = True
        dev1.estado = "instalado"
        dev1.empresa_id = self.origin.id
        dev2 = models.Dispositivo(imei="100000000000002", numero_serie="DEV2", modelo="FMC920", empresa_id=self.origin.id, estado="instalado", tiene_corte_motor=True)
        dev3 = models.Dispositivo(imei="100000000000003", numero_serie="DEV3", modelo="FMC920", empresa_id=self.origin.id, estado="instalado", tiene_corte_motor=True)
        self.db.add_all([v2, v3, dev2, dev3])
        self.db.flush()
        v1.dispositivo_id = dev1.id
        v2.dispositivo_id = dev2.id
        v3.dispositivo_id = dev3.id

        # Crear Superadmin real en BD, Gerente y Operador de la empresa
        super_user = models.Usuario(
            nombre="Cristhian Super",
            email="super@industriascopai.com",
            password_hash=security.get_password_hash("Super123!"),
            rol="superadmin",
            activo=True,
        )
        gerente = models.Usuario(
            nombre="Gerente Flota",
            email="gerente@flota.com",
            password_hash=security.get_password_hash("Gerente123!"),
            rol="admin",
            empresa_id=self.origin.id,
            activo=True,
        )
        operador = models.Usuario(
            nombre="Operador Flota",
            email="operador@flota.com",
            password_hash=security.get_password_hash("Operador123!"),
            rol="operador",
            empresa_id=self.origin.id,
            activo=True,
        )
        self.db.add_all([super_user, gerente, operador])
        self.db.commit()

        # 1) El Gerente crea Propietario 1 (con 2 carros: V1 y V2) y Propietario 2 (con 1 carro: V3)
        bg = BackgroundTasks()
        with patch.object(usuarios, "send_welcome_email"):
            prop1_out = usuarios.create_usuario(
                schemas.UsuarioCreate(
                    nombre="Juan Dueño 1",
                    email="juan.dueno@gmail.com",
                    password="Prop1Pass!",
                    rol="propietario",
                    empresa_id=self.origin.id,
                    vehiculo_ids=[v1.id, v2.id],
                ),
                bg,
                self.db,
                gerente,
            )
            prop2_out = usuarios.create_usuario(
                schemas.UsuarioCreate(
                    nombre="Pedro Dueño 2",
                    email="pedro.dueno@gmail.com",
                    password="Prop2Pass!",
                    rol="propietario",
                    empresa_id=self.origin.id,
                    vehiculo_ids=[v3.id],
                ),
                bg,
                self.db,
                gerente,
            )

        self.assertEqual(prop1_out.rol, "propietario")
        self.assertEqual(sorted(prop1_out.vehiculo_ids), sorted([v1.id, v2.id]))
        self.assertEqual(prop2_out.vehiculo_ids, [v3.id])

        prop1 = self.db.query(models.Usuario).filter_by(id=prop1_out.id).first()
        prop2 = self.db.query(models.Usuario).filter_by(id=prop2_out.id).first()

        # 2) El Gerente sí lista a los propietarios en /api/usuarios/, mientras un propietario solo se ve a sí mismo
        gerente_users = usuarios.list_usuarios(self.db, gerente)
        self.assertIn(prop1.id, [u.id for u in gerente_users])
        self.assertIn(prop2.id, [u.id for u in gerente_users])
        prop1_users = usuarios.list_usuarios(self.db, prop1)
        self.assertEqual([u.id for u in prop1_users], [prop1.id])

        # 2b) Confidencialidad en verificar-email: jamás exponer datos/rol del Superadmin ni pedir confirmación a Gmail libre
        chk_super = usuarios.verificar_email("super@industriascopai.com", None, self.db, gerente)
        self.assertFalse(chk_super["puede_usar"])
        self.assertFalse(chk_super["es_superadmin"])
        self.assertNotIn("super", chk_super["mensaje"].lower())
        self.assertNotIn("cristhian", chk_super["mensaje"].lower())
        with patch.object(usuarios, "_check_domain_mx", return_value=True):
            chk_new = usuarios.verificar_email("nuevo.propietario@gmail.com", None, self.db, gerente)
            self.assertTrue(chk_new["puede_usar"])
            self.assertFalse(chk_new["requiere_confirmacion"])
            self.assertEqual(chk_new["estado"], "disponible_verificado")

        # 3) Aislamiento estricto en Vehículos, Historial, Dispositivos y Conductores
        vehs_prop1 = vehiculos.list_vehiculos(None, None, None, self.db, prop1)
        vehs_prop2 = vehiculos.list_vehiculos(None, None, None, self.db, prop2)
        vehs_gerente = vehiculos.list_vehiculos(None, None, None, self.db, gerente)
        self.assertEqual(sorted([v.placa for v in vehs_prop1]), sorted(["TST-001", "OWN-002"]))
        self.assertEqual([v.placa for v in vehs_prop2], ["OWN-003"])
        self.assertEqual(len(vehs_gerente), 3)

        v1_gerente = next(v for v in vehs_gerente if v.id == v1.id)
        self.assertIn("Juan Dueño 1", v1_gerente.propietarios_nombres)

        # Prop1 intenta acceder al vehículo V3 (de Prop2) -> 403 en todo
        with self.assertRaises(HTTPException) as ctx_v3:
            vehiculos.get_vehiculo(v3.id, self.db, prop1)
        self.assertEqual(ctx_v3.exception.status_code, 403)

        with self.assertRaises(HTTPException) as ctx_h3:
            vehiculos.get_historial(v3.id, "2026-01-01", "2026-12-31", db=self.db, current_user=prop1)
        self.assertEqual(ctx_h3.exception.status_code, 403)

        with self.assertRaises(HTTPException) as ctx_s3:
            vehiculos.toggle_modo_resguardo(v3.id, schemas.VehiculoResguardoToggle(activo=True, radio_m=100), self.db, prop1)
        self.assertEqual(ctx_s3.exception.status_code, 403)

        with self.assertRaises(HTTPException) as ctx_m3:
            vehiculos.controlar_motor_remoto(v3.id, schemas.MotorControlRequest(accion="apagar", password="Prop1Pass!"), self.db, prop1)
        self.assertEqual(ctx_m3.exception.status_code, 403)

        # Dispositivos y conductores disponibles filtrados
        devs_prop1 = dispositivos.list_dispositivos(None, None, self.db, prop1)
        self.assertEqual(sorted([d.id for d in devs_prop1]), sorted([dev1.id, dev2.id]))
        self.assertEqual(conductores.list_conductores_disponibles(None, self.db, prop1), [])

        # 4) Aislamiento estricto en Alertas y Reportes
        now = datetime.utcnow()
        a1 = models.AlertaPanico(vehiculo_id=v1.id, tipo="panico", estado="pendiente", latitud=-15.5, longitud=-70.1)
        a3 = models.AlertaPanico(vehiculo_id=v3.id, tipo="panico", estado="pendiente", latitud=-15.5, longitud=-70.1)
        self.db.add_all([a1, a3])
        self.db.commit()

        pend_prop1 = alertas.get_alertas_pendientes(db=self.db, current_user=prop1)
        pend_prop2 = alertas.get_alertas_pendientes(db=self.db, current_user=prop2)
        pend_gerente = alertas.get_alertas_pendientes(db=self.db, current_user=gerente)
        self.assertEqual([a.vehiculo_id for a in pend_prop1], [v1.id])
        self.assertEqual([a.vehiculo_id for a in pend_prop2], [v3.id])
        self.assertEqual(len(pend_gerente), 2)

        with self.assertRaises(HTTPException) as ctx_a3:
            alertas.atender_alerta(a3.id, schemas.AlertaAtender(estado="atendida"), self.db, prop1)
        self.assertEqual(ctx_a3.exception.status_code, 403)

        rep_prop1 = reportes.get_reporte_consolidado(
            fecha_inicio="2026-01-01",
            fecha_fin="2026-12-31",
            formato="json",
            empresa_id=None,
            db=self.db,
            current_user=prop1,
        )
        self.assertEqual(sorted([r["Placa"] for r in rep_prop1["data"]]), sorted(["TST-001", "OWN-002"]))

        # 5) Escudo (Modo Resguardo) del propietario: 100% individual + avisa SOLO a Gerente y Operador (NO a otros propietarios)
        ws_calls = []
        push_calls = []

        def fake_notify_roles(emp_id, roles, payload, include_superadmin=False):
            ws_calls.append((emp_id, tuple(sorted(roles)), include_superadmin, payload))

        def fake_push_sync(*args, **kwargs):
            push_calls.append(kwargs)

        import threading
        class ImmediateThread:
            def __init__(self, target=None, args=(), kwargs=None, daemon=True):
                self._target = target
                self._args = args
                self._kwargs = kwargs or {}
            def start(self):
                if self._target:
                    self._target(*self._args, **self._kwargs)

        with patch.object(manager, "notify_roles_sync", side_effect=fake_notify_roles), \
             patch.object(push_service, "send_web_push_sync", side_effect=fake_push_sync), \
             patch.object(threading, "Thread", ImmediateThread):
            res_shield = vehiculos.toggle_modo_resguardo(
                v1.id, schemas.VehiculoResguardoToggle(activo=True, radio_m=100), self.db, prop1
            )
            self.assertTrue(res_shield["modo_resguardo"])

        # Verificar que el escudo de V1 NO se activó para Gerente ni Operador ni Prop2
        gerente_v1 = next(v for v in vehiculos.list_vehiculos(None, None, None, self.db, gerente) if v.id == v1.id)
        self.assertFalse(gerente_v1.modo_resguardo)
        self.assertEqual(len(ws_calls), 1)
        self.assertEqual(ws_calls[0][1], ("admin", "operador"))
        self.assertFalse(ws_calls[0][2])  # include_superadmin=False para escudo
        self.assertEqual(ws_calls[0][3]["subtype"], "resguardo_on")
        self.assertEqual(push_calls[0]["allowed_roles"], {"admin", "operador"})
        self.assertFalse(push_calls[0]["include_superadmins"])

        # 6) Apagado de Motor por Propietario en V1 -> avisa a Superadmin + Gerente + Operador (NUNCA a otros propietarios)
        ws_calls.clear()
        push_calls.clear()
        with patch.object(manager, "notify_roles_sync", side_effect=fake_notify_roles), \
             patch.object(push_service, "send_web_push_sync", side_effect=fake_push_sync), \
             patch.object(threading, "Thread", ImmediateThread):
            cmd_out = vehiculos.controlar_motor_remoto(
                v1.id, schemas.MotorControlRequest(accion="apagar", password="Prop1Pass!"), self.db, prop1
            )
            self.assertEqual(cmd_out["estado"], "pendiente")
            self.assertEqual(cmd_out["comando"], "setdigout 1")
            self.assertEqual(cmd_out["motor_cortado_por"], "Juan Dueño 1")
            self.assertIsNotNone(cmd_out["motor_cortado_at"])

        # Verificar que /api/vehiculos/ expone motor_cortado=True y motor_cortado_por='Juan Dueño 1'
        v1_after_cut = next(v for v in vehiculos.list_vehiculos(None, None, None, self.db, gerente) if v.id == v1.id)
        self.assertTrue(v1_after_cut.motor_cortado)
        self.assertEqual(v1_after_cut.motor_cortado_por, "Juan Dueño 1")
        self.assertIsNotNone(v1_after_cut.motor_cortado_at)

        self.assertEqual(len(ws_calls), 1)
        self.assertEqual(ws_calls[0][1], ("admin", "operador"))
        self.assertTrue(ws_calls[0][2])  # include_superadmin=True para apagado de motor
        self.assertEqual(ws_calls[0][3]["subtype"], "motor_cut")
        self.assertEqual(push_calls[0]["allowed_roles"], {"admin", "operador"})
        self.assertTrue(push_calls[0]["include_superadmins"])

        # 6b) Al DESBLOQUEAR motor con contraseña, se desactiva automáticamente SU propio Modo Resguardo (evita falso "¿Fuiste tú?")
        ws_calls.clear()
        push_calls.clear()
        with patch.object(manager, "notify_roles_sync", side_effect=fake_notify_roles), \
             patch.object(push_service, "send_web_push_sync", side_effect=fake_push_sync), \
             patch.object(threading, "Thread", ImmediateThread):
            unlock_out = vehiculos.controlar_motor_remoto(
                v1.id, schemas.MotorControlRequest(accion="encender", password="Prop1Pass!"), self.db, prop1
            )
            self.assertFalse(unlock_out["motor_cortado"])
            self.assertTrue(unlock_out["resguardo_desactivado"])
        prop1_v1 = next(v for v in vehiculos.list_vehiculos(None, None, None, self.db, prop1) if v.id == v1.id)
        self.assertFalse(prop1_v1.modo_resguardo)

        # 6c) Si el GERENTE apaga V1, avisa al Superadmin, Operador y Propietario de V1 (excluyendo al propio Gerente y JAMÁS a Prop2)
        ws_calls.clear()
        push_calls.clear()
        user_ws_calls = []
        with patch.object(manager, "notify_roles_sync", side_effect=lambda emp_id, roles, payload, include_superadmin=False, exclude_user_id=None: ws_calls.append((emp_id, tuple(sorted(roles)), include_superadmin, exclude_user_id, payload))), \
             patch.object(manager, "notify_user_sync", side_effect=lambda uid, payload: user_ws_calls.append((uid, payload))), \
             patch.object(push_service, "send_web_push_sync", side_effect=fake_push_sync), \
             patch.object(threading, "Thread", ImmediateThread):
            mgr_cut = vehiculos.controlar_motor_remoto(
                v1.id, schemas.MotorControlRequest(accion="apagar", password="Gerente123!"), self.db, gerente
            )
            self.assertTrue(mgr_cut["motor_cortado"])
        self.assertEqual(ws_calls[0][3], gerente.id)  # excluye al propio gerente
        self.assertEqual([uid for uid, _ in user_ws_calls], [prop1.id])  # avisa solo al propietario de V1 (nunca a prop2)
        self.assertEqual(push_calls[0]["exclude_user_id"], gerente.id)
        self.assertEqual(push_calls[0]["vehiculo_id"], v1.id)

        # 7) Verificar filtrado real en push_service.send_web_push_sync (FCM/WebPush nunca cruza propietarios)
        for usr, ep in [
            (super_user, "fcm://token_super"),
            (gerente, "fcm://token_gerente"),
            (operador, "fcm://token_operador"),
            (prop1, "fcm://token_prop1"),
            (prop2, "fcm://token_prop2"),
        ]:
            self.db.add(models.PushSubscription(usuario_id=usr.id, endpoint=ep, p256dh="fcm", auth="fcm"))
        self.db.commit()

        delivered_tokens = []
        session_factory = sessionmaker(bind=self.db.get_bind())
        with patch.object(push_service, "SessionLocal", session_factory), \
             patch.object(push_service, "_send_fcm_push", side_effect=lambda tok, *a, **kw: (delivered_tokens.append(tok) or True, False)):
            # Alerta de V1 sin include_superadmins: llega a Gerente, Operador y Prop1 — JAMÁS a Prop2 ni Superadmin
            push_service.send_web_push_sync(
                empresa_id=self.origin.id,
                title="SOS TST-001",
                body="Alerta de pánico",
                vehiculo_id=v1.id,
            )
            self.assertEqual(
                sorted(delivered_tokens),
                sorted(["token_gerente", "token_operador", "token_prop1"]),
            )

            # Alerta vehicular crítica real (sabotaje/pánico/choque/jammer) con include_superadmins=True:
            # llega a Superadmin (con campana activa), Gerente, Operador y Prop1 — JAMÁS a Prop2
            delivered_tokens.clear()
            push_service.send_web_push_sync(
                empresa_id=self.origin.id,
                title="SABOTAJE TST-001",
                body="Corte de batería",
                vehiculo_id=v1.id,
                include_superadmins=True,
            )
            self.assertEqual(
                sorted(delivered_tokens),
                sorted(["token_super", "token_gerente", "token_operador", "token_prop1"]),
            )

            # Aviso de corte de motor hecho por Prop1: debe llegar a Superadmin, Gerente y Operador — JAMÁS a Prop1 ni Prop2
            delivered_tokens.clear()
            push_service.send_web_push_sync(
                empresa_id=self.origin.id,
                title="Apagado de motor",
                body="Juan Dueño 1 apagó TST-001",
                allowed_roles={"admin", "operador"},
                include_superadmins=True,
            )
            self.assertEqual(
                sorted(delivered_tokens),
                sorted(["token_super", "token_gerente", "token_operador"]),
            )

    def test_gnss_quality_and_stationary_anti_drift_filter_preserves_real_trips(self):
        self.link(self.first)
        t0 = self.first.gps_asignado_at + timedelta(seconds=5)

        # 1) Posición inicial válida con buena señal GNSS (12 sats, HDOP 1.0)
        base_rec = {
            "timestamp": t0,
            "latitude": -15.466012,
            "longitude": -70.150023,
            "satellites": 12,
            "speed": 0,
            "ignicion": False,
            "bateria_ext": 12.6,
            "io_dict": {240: 0, 182: 10},
        }
        res_base = tcp_listener.save_records_to_db(self.device_id, self.imei, [base_rec])
        self.assertAlmostEqual(res_base["lectura"]["latitud"], -15.466012, places=6)

        # Activar Modo Resguardo para verificar que el rebote indoor NO dispare falsa alarma de 20m
        user_a = models.Usuario(nombre="Dueño Prueba", email="dueno_drift@test.pe", password_hash="x", rol="admin", empresa_id=self.origin.id)
        self.db.add(user_a)
        self.db.commit()
        vehiculos.toggle_modo_resguardo(
            self.first.id,
            schemas.VehiculoResguardoToggle(activo=True, radio_m=20),
            self.db,
            user_a,
        )

        # 2) Paquete degradado por bajo techo: < 4 satélites o HDOP > 4.5 (AVL 182 = 60) -> NO se guarda en lecturas_gps
        weak_sats = {
            "timestamp": t0 + timedelta(seconds=10),
            "latitude": -15.464100,
            "longitude": -70.152300,
            "satellites": 3,
            "speed": 0,
            "ignicion": True,
            "bateria_ext": 12.5,
            "io_dict": {240: 0, 182: 20},
        }
        bad_hdop = {
            "timestamp": t0 + timedelta(seconds=20),
            "latitude": -15.464100,
            "longitude": -70.152300,
            "satellites": 5,
            "speed": 0,
            "ignicion": False,
            "bateria_ext": 12.5,
            "io_dict": {240: 0, 182: 60},
        }
        r_weak = tcp_listener.save_records_to_db(self.device_id, self.imei, [weak_sats])
        r_hdop = tcp_listener.save_records_to_db(self.device_id, self.imei, [bad_hdop])
        self.assertIsNone(r_weak["lectura"]["latitud"])
        self.assertTrue(r_weak["lectura"]["ignicion"])  # telemetría viva (Motor ON) se conserva
        self.assertIsNone(r_hdop["lectura"]["latitud"])
        self.assertEqual(self.db.query(models.LecturaGPS).filter_by(vehiculo_id=self.first.id).count(), 1)

        # 3) Rebote estacionario bajo techo (AVL 240=0, vel=0, salto 110m) + pico Doppler indoor (vel=6, ign=False, sats=5)
        indoor_drift = {
            "timestamp": t0 + timedelta(seconds=40),
            "latitude": -15.465000,
            "longitude": -70.150023,
            "satellites": 5,
            "speed": 0,
            "ignicion": False,
            "io_dict": {240: 0, 182: 22},
        }
        doppler_ghost = {
            "timestamp": t0 + timedelta(seconds=60),
            "latitude": -15.465500,
            "longitude": -70.149600,
            "satellites": 5,
            "speed": 6,
            "ignicion": False,
            "io_dict": {240: 0, 182: 25},
        }
        r_drift = tcp_listener.save_records_to_db(self.device_id, self.imei, [indoor_drift, doppler_ghost])
        self.assertAlmostEqual(r_drift["lectura"]["latitud"], -15.466012, places=6)
        self.assertAlmostEqual(r_drift["lectura"]["longitud"], -70.150023, places=6)
        self.assertEqual(r_drift["lectura"]["velocidad"], 0)
        self.assertIsNone(r_drift["resguardo_alert_info"])

        # 4) Viaje real en marcha (AVL 240=1, ign=True, vel=35 km/h) -> se registra fielmente sin alteración
        trip_1 = {
            "timestamp": t0 + timedelta(seconds=90),
            "latitude": -15.464500,
            "longitude": -70.150023,
            "satellites": 12,
            "speed": 35,
            "ignicion": True,
            "io_dict": {240: 1, 182: 10},
        }
        trip_2 = {
            "timestamp": t0 + timedelta(seconds=120),
            "latitude": -15.463000,
            "longitude": -70.150023,
            "satellites": 13,
            "speed": 40,
            "ignicion": True,
            "io_dict": {240: 1, 182: 9},
        }
        r_trip = tcp_listener.save_records_to_db(self.device_id, self.imei, [trip_1, trip_2])
        self.assertAlmostEqual(r_trip["lectura"]["latitud"], -15.463000, places=6)
        self.assertEqual(r_trip["lectura"]["velocidad"], 40)

        start = (t0 - timedelta(minutes=5)).isoformat() + "Z"
        end = (t0 + timedelta(minutes=5)).isoformat() + "Z"
        hist_trip = vehiculos.get_historial(self.first.id, start, end, self.db, self.admin)
        self.assertGreater(hist_trip["estadisticas"]["distancia_km"], 0.30)
        self.assertEqual(hist_trip["estadisticas"]["velocidad_maxima"], 40)

        # 5) Telaraña histórica preexistente en BD (como MZC-987: vel=0 + ráfaga Doppler ign=False vel=10,11,6) -> 0.0 km limpio
        spider_base = t0 + timedelta(hours=2)
        spider_rows = [
            models.LecturaGPS(vehiculo_id=self.second.id, latitud=-15.4661, longitud=-70.1500, velocidad=0, ignicion=False, timestamp=spider_base),
            models.LecturaGPS(vehiculo_id=self.second.id, latitud=-15.4664, longitud=-70.1497, velocidad=0, ignicion=False, timestamp=spider_base + timedelta(seconds=20)),
            models.LecturaGPS(vehiculo_id=self.second.id, latitud=-15.4662, longitud=-70.1500, velocidad=10, ignicion=False, timestamp=spider_base + timedelta(seconds=30)),
            models.LecturaGPS(vehiculo_id=self.second.id, latitud=-15.4663, longitud=-70.1499, velocidad=11, ignicion=False, timestamp=spider_base + timedelta(seconds=40)),
            models.LecturaGPS(vehiculo_id=self.second.id, latitud=-15.4663, longitud=-70.1500, velocidad=6, ignicion=False, timestamp=spider_base + timedelta(seconds=50)),
            models.LecturaGPS(vehiculo_id=self.second.id, latitud=-15.4655, longitud=-70.1503, velocidad=0, ignicion=False, timestamp=spider_base + timedelta(seconds=70)),
            models.LecturaGPS(vehiculo_id=self.second.id, latitud=-15.4667, longitud=-70.1498, velocidad=0, ignicion=False, timestamp=spider_base + timedelta(seconds=90)),
        ]
        self.db.add_all(spider_rows)
        self.db.commit()

        s_start = (spider_base - timedelta(minutes=2)).isoformat() + "Z"
        s_end = (spider_base + timedelta(minutes=5)).isoformat() + "Z"
        hist_clean = vehiculos.get_historial(self.second.id, s_start, s_end, self.db, self.admin)
        self.assertEqual(hist_clean["estadisticas"]["distancia_km"], 0.0)
        self.assertEqual(hist_clean["estadisticas"]["velocidad_maxima"], 0)
        rep = reportes.get_reporte_consolidado(s_start, s_end, "json", None, self.db, self.admin)
        row_second = next(r for r in rep["data"] if r["Placa"] == self.second.placa)
        self.assertEqual(row_second["Km Totales"], 0.0)

        # 6) Remolque real con motor apagado (> 200m desplazado con ign=False) SÍ se conserva en el historial
        tow_base = spider_base + timedelta(hours=2)
        tow_rows = [
            models.LecturaGPS(vehiculo_id=self.second.id, latitud=-15.4660, longitud=-70.1500, velocidad=0, ignicion=False, timestamp=tow_base),
            models.LecturaGPS(vehiculo_id=self.second.id, latitud=-15.4650, longitud=-70.1500, velocidad=12, ignicion=False, timestamp=tow_base + timedelta(seconds=30)),
            models.LecturaGPS(vehiculo_id=self.second.id, latitud=-15.4635, longitud=-70.1500, velocidad=14, ignicion=False, timestamp=tow_base + timedelta(seconds=60)),
            models.LecturaGPS(vehiculo_id=self.second.id, latitud=-15.4635, longitud=-70.1500, velocidad=0, ignicion=False, timestamp=tow_base + timedelta(seconds=90)),
        ]
        self.db.add_all(tow_rows)
        self.db.commit()
        t_start = (tow_base - timedelta(minutes=1)).isoformat() + "Z"
        t_end = (tow_base + timedelta(minutes=5)).isoformat() + "Z"
        hist_tow = vehiculos.get_historial(self.second.id, t_start, t_end, self.db, self.admin)
        self.assertGreater(hist_tow["estadisticas"]["distancia_km"], 0.25)

    def test_resguardo_persists_across_days_and_persists_ignition_notice_until_answered(self):
        from app.api import alertas as alertas_api

        self.link(self.first)
        user_a = models.Usuario(nombre="Sonia Test", email="sonia_resg@test.pe", password_hash="x", rol="admin", empresa_id=self.origin.id)
        user_b = models.Usuario(nombre="Otro User", email="otro_resg@test.pe", password_hash="x", rol="operador", empresa_id=self.origin.id)
        self.db.add_all([user_a, user_b])
        self.db.commit()

        # Vehículo estacionado con motor apagado -> user_a activa Modo Resguardo
        t0 = datetime.utcnow() - timedelta(days=3)
        self.first.gps_asignado_at = t0 - timedelta(minutes=5)
        self.db.commit()
        parked = self.record(t0, satellites=10, latitude=-15.4661, longitude=-70.1500)
        parked["ignicion"] = False
        tcp_listener.save_records_to_db(self.device_id, self.imei, [parked])

        vehiculos.toggle_modo_resguardo(
            self.first.id,
            schemas.VehiculoResguardoToggle(activo=True, radio_m=20),
            self.db,
            user_a,
        )
        # Simular que pasaron 3 días completos con el GPS desconectado de la batería
        ur_row = self.db.query(models.UsuarioResguardo).filter_by(usuario_id=user_a.id, vehiculo_id=self.first.id).one()
        ur_row.activado_at = t0
        self.db.commit()
        self.assertTrue(ur_row.activo)
        self.assertEqual(alertas_api.get_resguardo_encendidos_pendientes(self.db, user_a), [])

        # 3 días después, se vuelve a enchufar el GPS con ignición ON (bajo techo, 0 satélites)
        now_live = datetime.utcnow()
        reconnected = self.record(now_live, satellites=0, latitude=0, longitude=0)
        reconnected["ignicion"] = True
        reconnected["bateria_ext"] = 12.2
        res_on = tcp_listener.save_records_to_db(self.device_id, self.imei, [reconnected])
        self.assertIsNotNone(res_on["resguardo_ignition_notice"])
        self.assertEqual(res_on["resguardo_ignition_notice"]["target_user_ids"], [user_a.id])

        # El escudo sigue activo Y el aviso "¿Fuiste tú?" quedó persistido en BD SOLO para user_a
        pending_a = alertas_api.get_resguardo_encendidos_pendientes(self.db, user_a)
        pending_b = alertas_api.get_resguardo_encendidos_pendientes(self.db, user_b)
        self.assertEqual(len(pending_a), 1)
        self.assertEqual(pending_a[0]["vehiculo_id"], self.first.id)
        self.assertEqual(pending_b, [])

        # Cuando user_a pulsa "Sí, fui yo" (desactivar escudo), se limpia encendido_pendiente_at
        vehiculos.toggle_modo_resguardo(
            self.first.id,
            schemas.VehiculoResguardoToggle(activo=False),
            self.db,
            user_a,
        )
        self.assertEqual(alertas_api.get_resguardo_encendidos_pendientes(self.db, user_a), [])
        self.db.refresh(ur_row)
        self.assertFalse(ur_row.activo)
        self.assertIsNone(ur_row.encendido_pendiente_at)
