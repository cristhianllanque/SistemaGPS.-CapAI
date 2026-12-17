import io
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Response, Query
from sqlalchemy.orm import Session
from datetime import datetime, timedelta
import openpyxl
from sqlalchemy import and_
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
from reportlab.lib.styles import getSampleStyleSheet

from app.api.deps import get_db, get_current_user, get_allowed_empresa_ids, get_allowed_vehiculo_ids
from app.db import models
from app.api.vehiculos import haversine, parse_filter_to_naive_utc, sanitize_route_points

router = APIRouter()

@router.get("/consolidado")
def get_reporte_consolidado(
    fecha_inicio: str = Query(...),
    fecha_fin: str = Query(...),
    formato: str = Query(..., description="excel, pdf, o json"),
    empresa_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: models.Usuario = Depends(get_current_user)
):
    if formato not in ['excel', 'pdf', 'json']:
        raise HTTPException(status_code=400, detail="Formato inválido. Use 'excel', 'pdf', o 'json'.")

    try:
        inicio = parse_filter_to_naive_utc(fecha_inicio, is_end=False)
        fin = parse_filter_to_naive_utc(fecha_fin, is_end=True)
    except ValueError:
        raise HTTPException(status_code=400, detail="Formato de fecha inválido")

    # Get vehicles
    vehicle = models.Vehiculo
    reading = models.LecturaGPS
    valid_positions = (
        reading.timestamp.between(inicio, fin),
        reading.latitud.between(-90, 90),
        reading.longitud.between(-180, 180),
        (reading.latitud != 0) | (reading.longitud != 0),
    )
    veh_query = db.query(vehicle).filter(
        vehicle.activo.is_(True)
        | vehicle.lecturas.any(and_(*valid_positions))
        | vehicle.alertas.any(models.AlertaPanico.fecha_hora.between(inicio, fin)),
    )
    allowed_ids = get_allowed_empresa_ids(db, current_user)
    if allowed_ids is not None:
        if not allowed_ids:
            veh_query = veh_query.filter(models.Vehiculo.id == -1)
        elif empresa_id is not None:
            if empresa_id not in allowed_ids:
                veh_query = veh_query.filter(models.Vehiculo.id == -1)
            else:
                veh_query = veh_query.filter(models.Vehiculo.empresa_id == empresa_id)
        else:
            veh_query = veh_query.filter(models.Vehiculo.empresa_id.in_(allowed_ids))
    elif empresa_id:
        veh_query = veh_query.filter(models.Vehiculo.empresa_id == empresa_id)

    allowed_vids = get_allowed_vehiculo_ids(db, current_user)
    if allowed_vids is not None:
        if not allowed_vids:
            veh_query = veh_query.filter(models.Vehiculo.id == -1)
        else:
            veh_query = veh_query.filter(models.Vehiculo.id.in_(list(allowed_vids)))

    vehiculos = veh_query.all()

    report_data = []

    for v in vehiculos:
        # Get GPS readings
        lecturas = db.query(models.LecturaGPS).filter(
            models.LecturaGPS.vehiculo_id == v.id,
            *valid_positions,
        ).order_by(models.LecturaGPS.timestamp).all()

        distancia_total = 0.0
        velocidad_maxima = 0
        tiempo_encendido_min = 0.0

        cleaned_pts = sanitize_route_points(lecturas)
        for i, pt in enumerate(cleaned_pts):
            velocidad_maxima = max(velocidad_maxima, pt["velocidad"])
                
            if i > 0:
                prev_pt = cleaned_pts[i - 1]
                dist = haversine(prev_pt["latitud"], prev_pt["longitud"], pt["latitud"], pt["longitud"])
                distancia_total += dist
                
                dt_mins = (pt["timestamp"] - prev_pt["timestamp"]).total_seconds() / 60.0
                if 0 < dt_mins <= 15.0 and prev_pt["ignicion"]:
                    tiempo_encendido_min += dt_mins

        # Get alerts breakdown by type (strictly separating Panic from Sabotage and Overspeed)
        alertas_query = db.query(models.AlertaPanico).filter(
            models.AlertaPanico.vehiculo_id == v.id,
            models.AlertaPanico.fecha_hora >= inicio,
            models.AlertaPanico.fecha_hora <= fin
        )
        alertas_panico_count = alertas_query.filter(
            (models.AlertaPanico.tipo == 'panico') | (models.AlertaPanico.tipo.is_(None))
        ).count()
        alertas_sabotaje_count = alertas_query.filter(
            models.AlertaPanico.tipo == 'sabotaje'
        ).count()
        alertas_velocidad_count = alertas_query.filter(
            models.AlertaPanico.tipo == 'exceso_velocidad'
        ).count()
        alertas_choque_count = alertas_query.filter(
            models.AlertaPanico.tipo == 'choque'
        ).count()

        conductor_nombre = v.conductor.nombre if v.conductor else "Sin asignar"

        report_data.append({
            "Placa": v.placa,
            "Conductor": conductor_nombre,
            "Km Totales": round(distancia_total, 2),
            "Horas Motor": round(tiempo_encendido_min / 60.0, 2),
            "Velocidad Max (km/h)": velocidad_maxima,
            "Alertas Pánico": alertas_panico_count,
            "Alertas Sabotaje": alertas_sabotaje_count,
            "Alertas Velocidad": alertas_velocidad_count,
            "Alertas Choque": alertas_choque_count,
            "Total Alertas": alertas_panico_count + alertas_sabotaje_count + alertas_velocidad_count + alertas_choque_count,
        })

    if formato == 'excel':
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Reporte Flota"

        headers = ["Placa", "Conductor", "Km Totales", "Horas Motor", "Velocidad Max (km/h)", "Alertas Pánico"]
        ws.append(headers)

        for row in report_data:
            ws.append([
                row["Placa"],
                row["Conductor"],
                row["Km Totales"],
                row["Horas Motor"],
                row["Velocidad Max (km/h)"],
                row["Alertas Pánico"]
            ])

        # Formatting headers
        for cell in ws[1]:
            cell.font = openpyxl.styles.Font(bold=True)
            cell.fill = openpyxl.styles.PatternFill(start_color="4F46E5", end_color="4F46E5", fill_type="solid")
            cell.font = openpyxl.styles.Font(color="FFFFFF", bold=True)

        buffer = io.BytesIO()
        wb.save(buffer)
        buffer.seek(0)

        headers = {
            'Content-Disposition': 'attachment; filename="reporte_flota.xlsx"'
        }
        return Response(content=buffer.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers=headers)

    elif formato == 'pdf':
        buffer = io.BytesIO()
        doc = SimpleDocTemplate(buffer, pagesize=letter)
        styles = getSampleStyleSheet()
        elements = []

        elements.append(Paragraph("Reporte Consolidado de Flota", styles['Title']))
        if current_user.rol == 'distribuidor' and current_user.distribuidor:
            empresa_nombre = current_user.distribuidor.nombre if not empresa_id else f"{current_user.distribuidor.nombre} (Cliente #{empresa_id})"
        else:
            empresa_nombre = current_user.empresa.nombre if current_user.empresa else ("Todas las Empresas (Copai)" if not empresa_id else f"Empresa #{empresa_id}")
        elements.append(Paragraph(f"Empresa: {empresa_nombre}", styles['Normal']))
        inicio_pe = inicio - timedelta(hours=5)
        fin_pe = fin - timedelta(hours=5)
        elements.append(Paragraph(f"Periodo: {inicio_pe.strftime('%d/%m/%Y %H:%M')} a {fin_pe.strftime('%d/%m/%Y %H:%M')} (Hora Perú)", styles['Normal']))
        elements.append(Spacer(1, 20))

        table_data = [["Placa", "Conductor", "Km Totales", "Horas Motor", "Velocidad Max", "Alertas Pánico"]]
        for row in report_data:
            table_data.append([
                row["Placa"],
                row["Conductor"],
                str(row["Km Totales"]),
                str(row["Horas Motor"]),
                str(row["Velocidad Max (km/h)"]),
                str(row["Alertas Pánico"])
            ])

        t = Table(table_data)
        t.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#4F46E5')),
            ('TEXTCOLOR', (0, 0), (-1, 0), colors.whitesmoke),
            ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
            ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
            ('BOTTOMPADDING', (0, 0), (-1, 0), 12),
            ('BACKGROUND', (0, 1), (-1, -1), colors.beige),
            ('GRID', (0, 0), (-1, -1), 1, colors.black),
        ]))
        elements.append(t)

        doc.build(elements)
        buffer.seek(0)

        headers = {
            'Content-Disposition': 'attachment; filename="reporte_flota.pdf"'
        }
        return Response(content=buffer.getvalue(), media_type="application/pdf", headers=headers)

    elif formato == 'json':
        return {"data": report_data}
