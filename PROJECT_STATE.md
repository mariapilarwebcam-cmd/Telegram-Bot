# Taboo Realm — estado maestro vigente

Actualizado: 28/11/2026. Fuente única de seguimiento de las ocho fases.
Plan maestro aprobado. Fase 1 aprobada técnicamente y cerrada; Fase 2 no autorizada.

## Candidato y protección

- Base de recuperación: `540151c5e9a580918624fb33787fec4085a8520e`.
- Original preservado: C:/Users/user/TabooRealm-Backups/Deployable-Final-0c4c19d-20261127/Candidate.
- Copia de trabajo: C:/Users/user/TabooRealm-Backups/Phase1-540151c5-20261128/Candidate.
- Rama: `work/phase1-operational-recovery`; cierre mediante un único commit local integral de Fase 1, autorizado por el propietario. Evidencia y SHA en el expediente externo `../Local-Commit/`.
- El historial anterior permanece en el commit base y sus expedientes; no se reproduce aquí.
- Turso 001–031, R2 y variables de lanzamiento: estado comunicado por el propietario; no se verificaron remotamente.
- D/F/031 y los 72 personajes Turbo se conservan. LoRA individual 1, ocho pasos, CFG 1, 768×1024. Elusarca e img2img desactivados.

## Estado de las fases

| Fase | Estado | Observación |
|---|---|---|
| 1. Seguridad, pagos y autonomía | CERRADA TÉCNICAMENTE | Aprobada por el propietario, incluidas las cuatro correcciones; pendientes operativos obligatorios antes del lanzamiento |
| 2. Aprendizaje y rentabilidad | PENDIENTE | No implementada; esperar aprobación posterior |
| 3. Personalidad y contexto | PENDIENTE | No implementada |
| 4. Audio y voces | PENDIENTE | Arquitectura y voces actuales preservadas |
| 5. Inteligencia comercial | PENDIENTE | No implementada |
| 6. Pool y vestuario contextual | PENDIENTE | No implementada; derechos de regalos no ampliados |
| 7. Validación integral | PENDIENTE | No confundir pruebas locales de Fase 1 con aceptación real |
| 8. Consolidación y lanzamiento | PENDIENTE | El commit local de Fase 1 no autoriza el lanzamiento; sin push ni despliegue de esta fase |

## Decisiones vigentes

- Recuperación determinista, sin llamadas generativas ni cambios de proveedor.
- Regalos nunca iniciados conservan una ejecución original separada; mismo evento y snapshot existente.
- Restitución exacta, una sola vez, excluyente con entrega tardía. Sin cortesías ni equivalencias inventadas.
- Resoluciones financieras: autenticación Telegram y administradores de `STARS_REVIEW_ADMIN_IDS`; ser agente de soporte no concede permiso económico.
- Cierre no económico de incidencia autorizado expresamente: actor y hash de evidencia; no cambia entrega, derechos o saldos.
- 032 atómica autorizada expresamente y validada solo en SQLite sintético local.
- Diagnóstico legacy de cinco reservas por lote autorizado expresamente: solo registra incidencia cuando falta evidencia.
- Programador definitivo pendiente entre Vercel Pro y Cloudflare. No contratar ni crear infraestructura; no fijar una frecuencia incompatible.
- Las rutas autenticadas son independientes del programador. La programación real debe quedar resuelta antes del lanzamiento.
- Se conserva `last_code === 'ok'` en el criterio estricto de salud.

## Fase 1 implementada y cerrada técnicamente

- Coordinador con claims, fences, cursor, rotación de colas, backoff y plazo global de 45 segundos.
- Reutilización de recuperación Stars y recibos USDT; descubrimiento USDT y VIP mediante verificadores existentes.
- Chat: publica respuestas guardadas, restituye reservas seguras y permite certificación administrativa de fallo definitivo.
- Fotografías y audio: recupera artefactos; reabre revisión solo con prueba de bytes; bloquea entrega tardía tras restitución.
- Regalos: `recoverOnly` impide iniciar generación; no elimina el outfit asignado.
- Incidencias y alertas durables deduplicadas; un aviso incierto no se reenvía ciegamente.
- Soporte: barrido autenticado de entregas previamente admitidas. Referidos conserva su recuperación existente.
- Proactivas: cursor persistente y ventanas locales intactas; cobertura final pendiente de la cadencia elegida.
- Inventario: comprueba el marcador sin activarlo y diagnostica reservas legacy sin restituirlas por suposición.
- Métricas sin SQL, credenciales o mensajes privados; heartbeat y observación independiente desde mantenimiento.

## Validación y evidencias

Expediente: C:/Users/user/TabooRealm-Backups/Phase1-540151c5-20261128/Evidence.

- Histórico previo a la corrección focalizada: 42 casos distintos aprobados: 27 nuevos de recuperación, 8 de pagos afectados, 3 de audio y 4 Python.
- Último TypeScript: salida 0. Python 3.12.3 en WSL aislado; Node 22.23.5.
- 032 preservó filas de 87 tablas previas y secuencias; rollback completo ante fallo inyectado.
- Esquema sintético previo a esta revisión: 93 tablas, 76 índices propios y 195 triggers; integridad correcta y cero violaciones FK.
- Medición histórica anterior (no vigente para la corrección): camino vacío representativo: 10 consultas, 3 sentencias de escritura, 1 transacción y aproximadamente 5,7 ms locales; no incluye latencia remota ni comprobación del marcador.
- Sin instalaciones de dependencias, pruebas generales, proveedores o generaciones reales.

## Pendientes obligatorios antes del lanzamiento

1. Elegir y conectar el programador (decisión Vercel Pro/Cloudflare pendiente), fijar la cadencia y configurar `RECOVERY_EXPECTED_INTERVAL_SECONDS`.
2. Programar `/api/cron/gift-delivery` independientemente del recuperador.
3. Instalar la versión definitiva de `032_operational_recovery.sql`, con respaldo y autorización separada para el destino.
4. Confirmar y activar los límites de inventario mediante el procedimiento aprobado. El respaldo consultado carece del marcador; el estado vivo de Turso no se ha consultado.
5. Validar recuperación y alertas reales, incluidos su canal, recepción y supervisión ante caída del programador.
6. Medir costes operativos efectivos con la frecuencia y carga reales.

El cierre técnico no elimina estos pendientes ni autoriza acciones remotas.

## Límites conservados

- Stars nunca recibido: no importar o acreditar historial sin contrato oficial y vinculación suficiente.
- Cuota VIP de otro ciclo o ya al tope: no inventar compensación; necesita política explícita o entrega segura original.
- Resultado incierto, reserva sin padre o evidencia incompleta: incidencia y revisión; no devolver recursos por antigüedad.
- Capacidad y tiempos dependen de frecuencia y carga; no prometer un plazo máximo sin programador activo.

## Siguiente paso

Esperar autorización para resolver los pendientes operativos antes del lanzamiento. No iniciar Fase 2.
El versionado local no repite pruebas, auditorías ni builds. USD externos 0; sin push, despliegue, servicios externos ni SQL remoto.

## Corrección focalizada de Fase 1 tras revisión favorable

- Se conservan el commit base, las garantías económicas y los archivos de migraciones 001–031.
- Incidencias: episodios de recurrencia solo ante evidencia de fuente estrictamente nueva; cierres/actor/hash históricos inmutables y alertas sin duplicación por polling.
- Colas: selección compartida con detección de trabajo, vencimientos/backoff y separación de revisión humana/terminales. Descubrimiento tardío USDT/VIP conservado con espera de 5 minutos a 24 horas persistida antes de consultar; no se caducan facturas por su antigüedad.
- Coordinador: presupuesto global incluye lecturas iniciales y finalización; los fences alcanzan servicios que importan la conexión global. Finalización de cola ligada al coordinador, `finishJob` exige rowsAffected=1 y ACK; pérdida de propiedad/plazo o ACK incierto no devuelve éxito.
- Regalos: nueva ruta autenticada `/api/cron/gift-delivery` para la ejecución original nunca iniciada, un evento por invocación, sin otra asignación ni consumo; `initialOnly` revalida dentro de la transacción. Recuperación conserva `recoverOnly` y no infiere. Ninguna ruta se ha invocado con proveedores reales.
- 032 definitiva de Fase 1 aprobada técnicamente y pendiente de instalación remota: añade revisión de incidencia, una tabla de backoff de descubrimiento y cinco índices respecto al expediente anterior. Validación final específica en `../Corrections/`.
- Programación de todas las rutas, incluida entrega original de regalos, pendiente de elección Vercel Pro/Cloudflare antes del lanzamiento. No se creó infraestructura. Fase 2 no iniciada.

## Evidencia de cierre aprobado

- Aprobación técnica expresa del propietario, incluida la corrección focalizada: 19 casos nuevos y 10 anteriores directamente afectados aprobados; TypeScript salida 0. Se reutilizan sus registros sin repetir las pruebas.
- El único cambio de contenido posterior a esa aprobación es este cierre de PROJECT_STATE.md. El commit incluye exclusivamente los 41 archivos autorizados de la entrega inicial y su delta correctivo.
- Original 540151c5 y respaldos preservados. Los pendientes operativos anteriores siguen abiertos y Fase 2 no se inicia.
