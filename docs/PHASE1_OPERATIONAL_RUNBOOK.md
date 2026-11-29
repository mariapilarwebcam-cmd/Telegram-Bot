# Fase 1 — operación independiente del programador

Implementación local para revisión. No está desplegada y 032 no está instalada remotamente.
La elección Vercel Pro/Cloudflare queda pendiente; no se ha creado infraestructura.

## Invocación

El programador elegido llamará por HTTPS con `Authorization: Bearer CRON_SECRET`:

| Ruta GET | Responsabilidad |
|---|---|
| /api/cron/payment-reconciliation | Coordinador general, plazo de 45 segundos y lotes acotados |
| /api/cron/gift-delivery | Ejecutar una entrega original de regalo nunca iniciada; separado del recuperador |
| /api/support/webhook/recover | Recuperar entregas de soporte ya autorizadas |
| /api/cron/proactive | Aplicar consentimiento, ventana local y cursor persistente |
| /api/cron/recovery-health | Consultar salud sin efectos económicos |

VIP, referidos y mantenimiento conservan sus rutas actuales.
El programador no requiere acceso directo a Turso/R2 ni proveedores.
No hay SDK Vercel/Cloudflare en el coordinador. Los claims protegen invocaciones concurrentes.

## Programación y configuración

- No se añadieron expresiones cron mientras la elección esté pendiente.
- Los cron existentes no acreditan la nueva cobertura. Resolver cadencia antes de lanzar.
- Reutilizar secretos y flags existentes; no copiarlos a documentación.
- `RECOVERY_EXPECTED_INTERVAL_SECONDS` describe la cadencia aprobada. Health devuelve 503 si falta.
- Verificar canal administrativo y `STARS_REVIEW_ADMIN_IDS`; `SUPPORT_AGENT_IDS` no autoriza restituciones.
- El respaldo real disponible no contiene el marcador activo de límites de inventario. Confirmar el destino manualmente y reutilizar el procedimiento aprobado; no insertarlo por suposición.

## Instalación futura de 032

Archivo: `migrations/032_operational_recovery.sql`.
Requiere autorización separada, respaldo recuperable y escritores detenidos.
La migración tiene transacción propia: no anidar otro BEGIN.
Ejecutar en una conexión con parada al primer error; ante fallo, ROLLBACK en esa misma conexión. Nunca continuar a COMMIT.
Comprueba definiciones previas críticas, ausencia del namespace nuevo, definiciones finales, integridad y claves foráneas.
No reinstalar 001–031. No restaurar historial automáticamente después de actividad real.

## Administración

La ruta `/api/admin/recovery` utiliza autenticación privada Telegram y la lista de administradores económicos.

- GET: hasta 50 incidencias abiertas.
- POST `preview`: operación, tipo chat/multimedia, hash de evidencia y certificación expresa de no entrega definitiva.
- POST `confirm`: token de vista previa vinculado al actor y operación; duración de 300 segundos.
- POST `acknowledge`: clave de incidencia y hash de evidencia; cierre no económico trazable.

Importes, destinatarios y funding no se aceptan del cliente. La operación original define la restitución.
Un timeout o un 404 de R2 no prueban no entrega definitiva.
Conservar la evidencia por el mecanismo seguro existente. No añadir SQL manual de saldos ni saltar controles.
Una cuota VIP de otro ciclo o al tope se rechaza: la política alternativa necesita aprobación.
El cierre de una incidencia no acredita pagos, no resuelve una entrega ambigua ni reenvía mensajes.

## Regalos

- El recuperador usa `recoverOnly` y no inicia proveedor.
- Nunca iniciado: `/api/cron/gift-delivery` selecciona automáticamente un evento admitido por invocación, con claim, backoff y modo `initialOnly`. No requiere reclamación del usuario ni otra asignación o consumo. Reutiliza el snapshot existente; si nunca se creó, lo prepara mediante la admisión original antes de iniciar proveedor.
- La selección y la transacción del trabajador excluyen marcas de proveedor, artefactos, revisión y operaciones legacy de resultado incierto. Una carrera no habilita otra inferencia.
- Programar esta ruta separadamente antes del lanzamiento, junto con las demás rutas pendientes. No está ejecutándose local ni remotamente.
- Iniciado/incierto: no regenerar ni hacer fallback.
- Artefacto íntegro: recuperar y publicar el mismo resultado.
- Un fallo de fotografía no elimina el outfit entregado ni autoriza reembolso íntegro del regalo.

## Inventario y ruleta

El diagnóstico legacy recorre como máximo cinco reservas por lote mediante cursor y registra incidencia si falta el padre o hay contradicción.
No modifica la reserva ni restituye sin evidencia.
Las reservas con operación demostrada usan los contratos económicos existentes.
La ruleta conserva su transacción y reconciliación de resultado; recuperación nunca sortea de nuevo.

## Supervisión

Incidencias deduplicadas y avisos con estado propio. Una revisión monotónica nueva de la fuente puede abrir un episodio nuevo tras el cierre; el episodio cerrado conserva actor y hash. Repetir la observación no cuenta como recurrencia. Un envío sin ACK queda incierto y no se repite ciegamente.
La bandeja sigue disponible aunque el aviso falle.
Mantenimiento observa al coordinador desde otra ruta y puede alertar; se mantiene el criterio estricto `last_code === 'ok'`.
Si cae todo el plano de programación, hace falta observación exterior. Health está preparado, pero no se ha conectado un nuevo monitor.

## Matriz antes/después

| Caso | Antes | Código local preparado |
|---|---|---|
| Stars elegible | Endpoint sin programación | Barrido con procesador original; activación periódica pendiente |
| USDT verificado | Conciliación manual | Cola acotada y crédito idempotente |
| USDT/VIP sin recibo | Interacción del usuario | Descubrimiento con verificadores existentes y cursor VIP |
| Chat guardado | Reconciliación del usuario | Publicación de la misma respuesta |
| Reserva sin proveedor | Dependía de interacción | Restitución segura desde el barrido |
| Foto/audio guardado | Reconciliación del usuario | Recuperación sin inferencia; revisión solo reabre tras verificar bytes |
| Resultado incierto | Revisión sin resolución general | Incidencia, alerta y resolución exacta certificada |
| Regalo no iniciado | Proceso del usuario | Despachador automático separado; recuperación no genera |
| Regalo almacenado | Reconciliación del usuario | Barrido del mismo artefacto |
| Ruleta | Recibo atómico | Se conserva, sin nuevo sorteo |
| Soporte | Recuperación por identificador | Barrido acotado de envíos existentes |
| Referidos | Cron existente | Se conserva y se observan entregas inciertas |
| Proactivas | Hora única, cursor reiniciado | Cursor persistente; programación global pendiente |
| Reserva legacy sin padre | Sin diagnóstico del coordinador | Incidencia sin efectos económicos |
| Incidencia sin aviso | Logs/mejor esfuerzo | Registro durable y cierre administrativo trazable |

## Costes y límites

Cero IA desde recuperación y cero generaciones nuevas.
Consultas TON, R2 y Telegram solo para trabajo debido; backoff y lotes acotados.
La medición vacía anterior (10 consultas/3 escrituras/1 transacción) es histórica y no describe esta corrección. Los controles de propiedad añaden lecturas/transactions; no se extrapola coste remoto desde SQLite.
El coste mensual depende de invocaciones, duración/GBs, consultas/escrituras, lecturas R2 y transporte. No se inventan tarifas.
No se certifican tiempos ni costes de producción mediante fixtures.
Stars nunca recibido no se acredita desde evidencia incompleta.
Los casos ambiguos requieren intervención; no hay una garantía de resolución total sin humanos.

## Corrección focalizada posterior a revisión

- Solo se reclaman colas con trabajo ejecutable o incidencias aún no observadas. Revisión humana reconocida y filas terminales no mantienen el coordinador ocupado.
- Descubrimiento USDT/VIP: un candidato por lote, espera persistida antes de I/O de 5 minutos hasta 24 horas, sin caducar facturas impagadas por antigüedad. Los recibos verificados conservan su vía independiente. Una revisión explícita no se consulta automáticamente otra vez.
- El plazo incluye esquema/claims/finalización; continuaciones tardías no pueden escribir desde la conexión global. Cada escritura y COMMIT comprueba propiedad; `finishJob` exige una fila y ACK. Un resultado incierto no se anuncia como éxito.
- No es posible cancelar una petición externa o COMMIT ya admitido por el transporte. Un ACK perdido conserva incertidumbre; no autoriza repetir inferencia, cobrar ni restituir por suposición.
- La 032 local aún no instalada incorpora `recovery_probes`, revisión de evidencia y cinco índices adicionales. Las migraciones 001–031 permanecen intactas. Requiere la misma instalación futura autorizada, sin alterar el procedimiento de seguridad.
- Evidencia específica y delta: `../Corrections/`. No se repitieron las 42 pruebas completas ni builds. La decisión Vercel Pro/Cloudflare sigue pendiente.

## Decision vigente Fase7: programador Vercel Pro

La eleccion Pro/Cloudflare y las cadencias pendientes en secciones anteriores son historicas.
Vercel Pro es la plataforma prevista; no Cloudflare Workers. Programacion exacta en vercel.json,
RECOVERY_EXPECTED_INTERVAL_SECONDS=300. Gift-delivery independiente cada2min; coordinador cada5min;
VIPStars y referidos cada15min; soporte cada5min; proactivas4/h; mantenimiento1/h; health2/h.
Estas cadencias solo se conectaran en Production del proyecto privado de pruebas tras configurar
dependencias y aplicar032-036. No han sido activadas remotamente. Guia vigente:docs/PHASE7_DEPLOYMENT_RUNBOOK.md.
