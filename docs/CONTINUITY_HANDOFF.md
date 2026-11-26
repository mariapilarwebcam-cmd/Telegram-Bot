# Continuidad vigente — Taboo Realm
Fecha: 26/11/2026. Documentación aprobada e incorporada al árbol de trabajo, sin staging ni commit. Este archivo es el punto de entrada de otra cuenta/agente; no hace falta reconstruir la conversación ni repetir auditorías.

## 1. Referencia operativa única
- Candidato oficial: e3a1aa8525868416f19740a5a442183c5acf0457.
- Rama: release/character-personalities-c.
- Repositorio: C:/Users/user/TabooRealm-Backups/C-Commit-367d42fd-88ca-4c26-ac19-907ccb1d9d0f/Repository
- 658 archivos versionados en la base funcional. Tras esta incorporación hay únicamente siete cambios documentales (cinco modificaciones y dos altas); staging vacío. El HEAD funcional sigue en e3a1aa8525868416f19740a5a442183c5acf0457.
- El original C:/Users/user/Telegram-Bot, el proyecto ajeno Telegram-Bot-Autonomo, los releases congelados y las ramas previas no son el directorio de implementación.
- Los siete documentos aprobados ya están incorporados al repositorio candidato, sin staging ni commit. La carpeta documental definitiva conserva el diff, los hashes y los textos anteriores. No realizar staging o commit sin nueva autorización.
- Estado vigente del propietario: A/B/C cerrados y versionados; E preparado y validado localmente; D/F con análisis preliminar realizado, diseño técnico definitivo e implementación pendientes.

## 2. Cadena aprobada y evidencia
| Referencia | Estado |
|---|---|
| 44f83f89311b23d75ad66076a922303541cac393 | BL23-A y B1–B4 cerrados técnicamente; B5 económico real diferido a staging |
| 73a0d1468da7c2b19c7afc61ea12dd27dff4289d | 72 identidades Runware registradas; permisos reales deshabilitados |
| f1e61fc7bb65e0873c9070c434d3ad7ebd361bc2 | 15 correcciones aprobadas y validación Linux cerrada |
| 7d695e2b0b317cc53ec30ac48548d4e225d81d0c | A+B niveles, prompts y Hook cerrados |
| e3a1aa8525868416f19740a5a442183c5acf0457 | C cerrado: 72 identidades, 360 etapas, ES/EN |

BL20 respaldo/recuperación, BL21 admisión/descargas y BL22-A/B están cerrados localmente según sus expedientes aprobados. BL22-A/B: 34/34 casos en su corte, sin convertir ese corte en certificación remota. BL23-A: Next 15.5.29, eslint-config-next 15.5.29, Sharp 0.35.5, React/React DOM 19.3.1, tipos 19.3.0 y SDK Telegram 8.0.2; Node 22.23.5. Instalación, smoke real React/SDK y build Linux aprobados. ESLint sigue FAIL histórico: 358 errores y 115 advertencias; excepción temporal de build aprobada. No retirar reglas ni presentar lint como PASS. Sentry/E2E reales siguen con las reservas documentadas. El crash histórico Windows 0xC0000005 no se declara corregido.
La regresión integral anterior y sus correcciones están cerradas. No repetir 3.392 pruebas, builds ni fases previas por cambiar de cuenta. La revisión de dependencias vigente previa a publicación no equivale a una nueva auditoría autorizada.

## 3. A+B+C
A+B: umbrales y economía conservados; niveles 1–3 SFW; L3 permite poses sugerentes con vestuario convencional, sin lencería/desnudez; L4–5 sensual no explícito. Nivel = techo, no mínimo; respetar menor intensidad. Hook sin presión emocional, sin fotografías gratis/automáticas y con su contrato económico original intacto. Outfit incompatible se rechaza preservando recuperación y consumos demostrados; snapshots históricos no se reinterpretan.
C: identidad individual permanente + solo etapa activa; nombre configurable, texto ES/EN. 778/778 casos focalizados y TypeScript aprobados. Son pruebas de composición/contratos, no certificación de calidad de respuestas de un proveedor. Los exports históricos de constants.ts se conservan. Ruby histórico no se incorpora como personaje nuevo: female/demon_girl sigue archivado; replay y recuperación preceden la admisión de actividad nueva.
Medición C controlada: tokens estimados ceil(caracteres/4), ES 251,76→268,81; EN 247,64→258,84. No es tokenizer ni coste real.

## 4. E — preparado, NO instalado remotamente
Análisis local, comparación del DDL proporcionado y validación del consolidado están completados. El propietario hace todas las consultas y cambios manualmente. Codex no debe conectarse a Turso. Orden obligatorio actualizado: completar D y F antes de instalar las migraciones en Turso. El consolidado E se conserva preparado; después de D/F debe coordinarse el plan SQL definitivo, incluyendo solo las estructuras nuevas que se aprueben por separado, sin modificar por suposición los cuerpos históricos.
Última captura: SQLite 3.47.0; foreign_keys=1 en la conexión observada; schema_version falla desde Dashboard, sin diagnosticar corrupción. Ausentes: 24 tablas, reports.request_id/request_intent TEXT, 16 índices y 133 triggers finales. No hay evidencia de que el propietario los haya instalado después.
Carpeta definitiva: C:/Users/user/TabooRealm-Backups/E-Definitive-06b73339-357d-43d8-bf9f-3c643da3bbe3
Consolidado: C:/Users/user/TabooRealm-Backups/E-Consolidated-644ee194-60fb-4399-8279-c5f2d3f496cb
Orden 017→018→019→020+021+022→023→024→025→026→027→028, dentro de UNA transacción global. Los 12 cuerpos originales se conservan íntegros; 020/021/022 nunca se separan.
| Archivo | SHA-256 |
|---|---|
| E-CONSOLIDATED-APPLY.sql | 5c3baa08b467bf030f89db3efb348aa2a845dbf8476be937299842d9af7a1cd2 |
| E-CONSOLIDATED-PREFLIGHT.sql | 4bbc3600e6d4aa9565c03ece33558d012829b803207245a66a78de8e43665f02 |
| E-CONSOLIDATED-VERIFY.sql | 8f3bd8f5e4113f174181f806a3df0955170867172c3eb8f2905e9cdef8f8a914 |

Validación: Node 22.23.5 / SQLite LOCAL 3.54.1, 5/5 comprobaciones, salida 0, DDL reconstruido, cuatro filas sintéticas y fallo después de 025. ROLLBACK en la misma conexión restauró esquema, filas y secuencias; frontier usa secuencia 101 frente a MAX(id)=17. NO equivale a prueba Turso 3.47 o Dashboard.
Un error de sentencia deja la transacción abierta. Exigir parada al primer error y ROLLBACK en la MISMA conexión; jamás continuar hasta COMMIT. Respaldar, verificar recuperación, drenar escritores y confirmar cliente transaccional antes de ejecutar manualmente. No ejecutar automáticamente ni reintentar.
009 y 013 están duplicados: identificar nombre completo y hash, no solo prefijo. No reejecutar migraciones previas.
Índice compuesto del historial: no añadir; checkGiftSchema rechaza objetos no revisados. Trigger alternativo gift_events_attempt_sequence ya admitido. Cobertura incompleta de star_purchases_status es diferencia de rendimiento; índice adicional opcional excluido del APPLY. Dos pares de índices redundantes de referidos se conservan. referral_commissions_charge era propuesta comentada, no requisito ausente.
No hay DDL nuevo D/F en el consolidado. Los marcadores/epochs reales no se certifican por el DDL; un pool sin epoch puede estar legítimamente inactivo.

## 5. D — siguiente bloque, todavía diseño definitivo
Análisis preliminar y orientación general aprobados. Tras aprobar esta entrega documental, retomar únicamente el diseño técnico definitivo antes de implementar:
- Memoria narrativa compacta de largo plazo que complemente los últimos ocho mensajes, aislada por usuario Y personaje.
- Aprovechar Turso y el proveedor de texto actual; sin embeddings, base vectorial, servicios extra ni modelos permanentes.
- Hechos confirmados separados de inferencias; gustos, límites y acontecimientos relevantes; corrección de errores, procedencia y protección de datos sensibles.
- Presupuestos de tokens de lectura/actualización, límites de almacenamiento, retención y eliminación deben concretarse; no están autorizados valores inventados.
- Actualización por intervalos o eventos, no llamada extra por mensaje; evaluar aprovechar la solicitud normal sin sacrificar fiabilidad.
- Memoria no modifica seguridad, niveles, personalidad base, permisos, saldos ni derechos.
- No usar learned_triggers global ni user_tag_scores por usuario como memoria narrativa por personaje.
No se ha aprobado una implementación D ni nuevas tablas D. Diseñar delta mínimo, verificaciones y coste usando E; luego solicitar aprobación. No reabrir componentes o pruebas cerrados.

## 6. F — separado, diseño definitivo pendiente
Ofertas fotográficas contextuales y naturales, ajustadas a personalidad, techo de nivel, actividad, escenario, vestuario, interés explícito y preferencias. Respetar rechazos, menor intensidad y desactivación; conversación normal sin compra. Sin presión emocional, falsas promesas ni explotación de recuerdos sensibles.
Reutilizar commercial_events/event_receipts/preferences/controls/opportunities/reminders, derechos/catálogo y pool compatible. Evitar entrega repetida como nueva. Generación bajo demanda solo cuando esté autorizada. El modelo de texto no decide precios, saldos, cobros, permisos ni derechos: backend determinista obligatorio.
Separar memoria narrativa y aprendizaje comercial. Evaluar señales en la misma solicitud de texto, no modelos/embeddings o llamadas adicionales por mensaje. Medir ofertas/aceptaciones/rechazos, repetición, reutilización, satisfacción y coste por entrega. No reconstruir mecanismos comerciales ya validados. Sin implementación ni estructuras F nuevas autorizadas.

## 7. Runware y piloto pendientes
72 AIR/triggers exactos, peso 1.0 y parámetros aprobados; arquitectura común z_image_turbo basada en confirmación del propietario/entrenador, sin certificación individual remota de los 72 entrenamientos. Surfista female_surfer_f: taboorealm:915008@1 / fsurfchar. Piloto female_best_friends_gf: taboorealm:100@1001 / fbgfchar.
Elusarca estilo taboorealm:10011@1 / Elusarca permanece separado, deshabilitado y fuera del payload. Ruby histórico. Fábricas sin personaje y regalos intactos.
Runware solo para perfiles disponibles, compatibles Y autorizados; ausencia desconocida no es ausencia confirmada ni autoriza fallback a Wiro. No fallback automático tras fallos. No cambiar IMAGE_PROVIDER global para resolver selección por personaje.
Entregas de los 72 perfiles siguen deshabilitadas. CHARACTER_IMAGE_PROFILES_ENABLED=false NO cierra admisiones: verificar activación de perfiles y cierre de admisiones independientemente.
Ejecutor preservado: C:/Users/user/TabooRealm-Backups/Runware-Pilot-Prepare-699141e6-0730-4d7e-a8be-e6481843157a
Su informe está anclado a f1e61fc7bb65e0873c9070c434d3ad7ebd361bc2 y registra cero imágenes/cero dispatchMarkers; no atribuirlo al candidato e3a ni ejecutarlo sin permiso. Plan vigente del piloto: 8 imágenes, los mismos 4 personajes seleccionados (2F/2M, humanos y fantasía) en niveles 3 y 4, una por combinación personaje/nivel; posteriormente los 68 personajes restantes. La preparación del ejecutor corresponde todavía al plan anterior de 4 imágenes: no se adapta aquí ni equivale a autorización de ejecución. Sin retries automáticos, economía interna ni gasto autorizado. Referencias JPG localizadas; procedencia exacta de archivos originales de entrenamiento pendiente. Requiere autorización de gasto, clave segura, conectividad y presupuesto; ahora USD 0. No repetir entrenamientos ni calidad ya aprobada.

## 8. Despliegue y restricciones
Decisión vigente del propietario: usar infraestructura principal existente para pruebas controladas, sin usuarios reales según su declaración; no duplicar servicios. No asumir configuración externa certificada. El plan anterior de recursos separados es histórico y queda sustituido en ese punto.
Antes de publicar: respaldo Turso/R2 consistente y recuperable, DDL/marcadores verificados, drenaje/admisiones/crons/workers controlados, compatibilidad backend/bot/webhooks, protección R2 y configuración segura, activación progresiva y límites de gasto. Integración en main del original debe preservar sus cambios locales; no merge/reset/restauración automática.
Publicación GitHub/Vercel pendiente. Push puede desplegar automáticamente: autorizaciones separadas. No rollback al backend antiguo como solución segura; contingencia: cerrar admisiones o revertir cliente manteniendo backend compatible, conservar recuperación y derechos.
Pruebas reales pendientes: Telegram, pagos de prueba, privacidad/consistencia R2–Turso, multimedia/proveedores, recuperación en destino y configuración Vercel Linux. B5 R2 económico real sigue diferido a staging; resultados simulados no son facturas ni ahorro certificado.
No operaciones externas, instalaciones, migraciones, commits, push, despliegues, imágenes o pagos sin autorización explícita. Las instrucciones históricas no renuevan permisos. No borrar respaldos ni credenciales en documentos.

## 9. Continuar sin repetir trabajo
1. Leer este documento y el encabezado vigente de PROJECT_STATE.md; consultar el índice de evidencias solo cuando sea necesario.
2. Comprobar ruta, HEAD, rama y Git sin mutaciones; GIT_OPTIONAL_LOCKS=0 evita refrescar el índice. Si falta acceso o hay discrepancia, detenerse sin restaurar, renormalizar ni cambiar ramas.
3. MANIFEST-SOURCES-658.json del expediente C corresponde a la base versionada e3a1. Tras esta incorporación se conservan exactamente 653 archivos de esa base; los otros cinco son documentos actualizados y se añaden dos documentos nuevos (660 archivos de trabajo). Verificar los siete documentos contra C:/Users/user/TabooRealm-Backups/Continuity-Docs-Final-f296b1f0-d793-452c-a832-799e1aebdd7b/SHA256-DOCUMENTS.txt; las cinco diferencias documentales esperadas no son una regresión funcional. HEAD e índice siguen en la base aprobada, sin commit documental.
4. No repetir 778 pruebas de C, regresión global, builds, revisión E ni pruebas de LoRA. Próximo paso tras esta incorporación documental: diseño definitivo D a partir de las decisiones de la sección 5.
5. No acceder a servicios. Las consultas/remodelado Turso quedan exclusivamente al propietario. Las salidas manuales de instalación todavía no se recibieron.

## 10. Evidencias, tiempos y costes
El índice verificable de esta entrega está en C:/Users/user/TabooRealm-Backups/Continuity-Docs-Final-f296b1f0-d793-452c-a832-799e1aebdd7b/Evidence/EVIDENCE-INDEX.json; enlaza commits, manifiesto C, E, SQL y piloto por ruta absoluta y SHA-256. Las evidencias externas al repositorio deben conservarse junto con sus hashes al cambiar de cuenta.
Los tiempos medidos están en C:/Users/user/TabooRealm-Backups/Continuity-Docs-Final-f296b1f0-d793-452c-a832-799e1aebdd7b/Evidence/TIMING-LEDGER.json. Se distinguen pared, procesos, correcciones y registros incompletos. No hay un total histórico completo del proyecto ni horas-persona certificadas. Coste externo autorizado ahora: USD 0; no se contabiliza como coste real medido lo que no tiene factura/registro. Tokens C son aproximaciones por caracteres.
