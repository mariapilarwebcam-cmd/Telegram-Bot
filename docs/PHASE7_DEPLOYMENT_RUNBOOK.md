## Correccion operativa vigente - 2026-12-01

Usar exclusivamente el proyecto Vercel original **taboo-realm**, con su dominio e integracion GitHub existentes. No crear staging, proyecto privado alternativo ni variante Hobby. Las referencias inferiores a un proyecto privado separado o recursos distintos son historicas y quedan sustituidas por esta decision del propietario.

Migraciones **032-037 instaladas y verificadas segun el propietario**: no repetirlas ni ejecutar guardas SQL remotas. Inventario sigue sin activarse y requiere autorizacion independiente. Conservar los ocho cron actuales; Pro/Fluid Compute, variables por entorno, webhooks, restauracion y rollback se deben acreditar en la cuenta original antes de apertura.

La plantilla CONFIG/PHASE7.env.example conserva nombres/flags historicos; no constituye un inventario completo ni autoriza otro proyecto. La referencia FINAL.env.example de esa plantilla no existe en este candidato. Para las diez voces y preferencias vigentes, usar CONFIG/AUDIO-LAUNCH-VOICES.example.json y docs/LINGUISTIC_VOCAL_DEPLOYMENT.md; conservar bindings historicos v1. No inventar derechos comerciales ni evidencia.

La consulta GitHub de esta intervencion observo main remoto9a8d982; los checks antiguos citan proyectos taboo-realm-staging y telegram-bot, no acreditan el estado actual de taboo-realm. El plugin Vercel esta disponible pero no instalado/conectado; tampoco se encontro vinculacion .vercel ni CLI/autenticacion locales. No se cambiaron configuraciones remotas.

Detalle operativo consolidado y decisiones indispensables: expediente externo Phase7-Test-Repair-2b15ed8-20261201/OPERATIONAL-CONSOLIDATED.txt. Los comandos de publicacion inferiores son procedimientos futuros y no se han ejecutado. La rama local de reparacion es work/phase7-test-infrastructure; ningun commit nuevo autorizado o creado.

---

> ESTADO VIGENTE - 30/11/2026: Fase7 ABIERTA; base local aprobada c0126c7f9d68012655a4a0c4edd75cfea60efddb, rama work/phase7-controlled-validation. Correccion de genero cerrada y versionada. Integracion linguistica/vocal A-F implementada y validada localmente:145casos unicos aprobados y TypeScript0; pendiente configuracion/validacion real.
> Infraestructura:032-036 instaladas el29/11/2026 segun evidencia comunicada por el propietario (56/56objetos,103tablas,87indices,199triggers,integridad/FKcorrectas); NO reejecutar.037 preparada exclusivamente local, pendiente instalacion remota autorizada. Inventario remoto no activado;8cron conservados,intervalo300s,Pro/configuracion real pendientes.
> Catalogo vigente:10voces (8personalizadas+2genericas autorizadas),ES/EN,selections separadas por genero del personaje. CONFIG/AUDIO-LAUNCH-VOICES.example.json y docs/LINGUISTIC_VOCAL_DEPLOYMENT.md sustituyen las instrucciones historicas de registrar ocho perfiles. AUDIO_VOICE_BINDINGS_JSON historico se conserva. Calidad manual aprobada; autorizacion comercial de referencias pendiente de evidencia, sin hashes inventados.
> Promocionesaudio,img2img,ElusarcaOFF;D/F/031 y derechos/consentimiento intactos. Sin push,deploy,SQLremoto,inferencias ni pagos.USD0. Fase8 no iniciada. El contenido inferior conserva antecedentes; para operacion vigente prevalece la guia citada y el informe final de esta entrega.

# Fase7 - Preparacion operativa privada
Estado: preparado localmente. NO despliegue, SQL remoto, credenciales o altas de servicios ejecutados.
Base0df2ded; fases1-6 cerradas. La decision vigente es Vercel Pro. No Workers adicionales.

## Programador Pro
Production DEL PROYECTO DE PRUEBAS, nunca Production de la aplicacion publica.
Se mantienen las8rutas existentes, Bearer CRON_SECRET, sus leases, fences, backoff e idempotencia.
UTC; el cron no es una promesa de exactitud al segundo. Nominal para30dias:
| Tarea | Cron | Invocaciones/dia | Invocaciones/30dias |
|---|---|---:|---:|
| Coordinador pagos/recuperacion | */5 * * * * |288|8640|
| Regalo original autorizado | 1-59/2 * * * * |720|21600|
| VIPStars | 3-59/15 * * * * |96|2880|
| Referidos | 4-59/15 * * * * |96|2880|
| Soporte | 2-59/5 * * * * |288|8640|
| Proactivas consentidas | 7,22,37,52 * * * * |96|2880|
| Mantenimiento | 11 * * * * |24|720|
| Salud solo lectura | 13,43 * * * * |48|1440|
Total49680invocaciones/30dias. Estimacion, no factura. Crecimiento real depende de trabajo elegible.
RECOVERY_EXPECTED_INTERVAL_SECONDS=300; health umbral600s. Maintenance observa independientemente cada hora.
Health HTTP503 no envia por si mismo un aviso; si cae TODO el programador queda pendiente observacion exterior, no identificada ni conectada durante esta fase.
No crear monitor nuevo ni contratar addon: conectar un mecanismo existente si el propietario dispone de el; si no, registrar la cobertura externa pendiente y decidirla al regresar.
VIPStars no duplica coordinador: vip_payment_inbox frente stars_payment_inbox y vip_ton_intents.
Gift ejecuta solo1evento originalmente admitido por invocacion (capacidad nominal30/h), separado de recoverOnly.
No inferencias especulativas: gift requiere entrega original ya autorizada; inciertos permanecen reservados/revision.

## Runtime, duracion, memoria y build
Node22.x declarado en package/lock, runtime local22.23.5; Next15.5.29 y dependencias aprobadas intactas.
Duracion60s para rutas de trabajo,30shealth; presupuesto interno coordinador/gift45s, VIP40s, soporte/referrals45s.
No aumentar memoria ni habilitar complementos. Conservar configuracion normal del proyecto y verificar Fluid Compute,
memoria efectiva y facturacion en Settings antes de activar. No se afirma valor efectivo desconocido.
No nueva propiedad Fluid/memoria inventada en vercel.json. CPU/GBs, invocaciones, I/O y precio de Pro requieren tarifa vigente.
Build Command npm run build; install de destino npm ci sobre lock aprobado, sin actualizar dependencias.
No instalar aqui. Next y Python se empaquetan por Vercel existente; revisar logs y rutas antes de webhooks.
Excepcion ESLint de build previamente aprobada conservada; no equivale a deuda lint resuelta.
Sentry: sin token de subida ni transmision en validacion offline; en destino conservar configuracion autorizada.
Documentacion publica oficial consultada, sin cuenta: Pro admite100cron/proyecto y frecuencia minima1min; cron incluido en plan, consumo de funciones facturable. Ocho rutas caben. Tarifas y ajustes efectivos de ESTA cuenta/region siguen pendientes; no factura inferida. Fuentes: https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing y https://vercel.com/docs/functions/configuring-functions/duration.

## 032-036: instalacion manual, no ejecutada
1. Identificar proyecto/base PRIVADOS; baseline001-031 comprobado por evidencias previas. Si es otra base, no inferir su estado.
2. Detener nuevos escritores y crons, drenar entregas/controlar operaciones inciertas. Guardar request_id, snapshots y referencias.
3. Propietario obtiene respaldo SQLite consistente y manifiesto R2 privado, cifra/protege fuera del repo y comprueba restauracion aislada.
4. Ejecutar SQL/PREFLIGHT.sql de la entrega: integrity=ok, FKsin filas, esquema y marcador. Nunca reinstalar por mera ausencia de una tabla.
5. Seleccionar exclusivamente pendientes con definiciones exactas, usando SQL/MIGRATION-MANIFEST.json y fuentes aprobadas:
032_operational_recovery.sql ->033_individual_learning.sql ->034_relationship_context.sql ->035_commercial_multimedia.sql ->036_pool_wardrobe.sql.
6. Cada archivo contiene su transaccion. NO envolverlos en otro BEGIN ni unirlos alterando cuerpos.
Usar cliente/conexion que pare al PRIMER error y conserve la conexion. Ante fallo ROLLBACK en ESA conexion; no seguir a COMMIT.
Si un archivo ya habia hecho COMMIT, conservarlo y resolver el fallo siguiente; no DROP/rollback historico automatico.
7. SQL/VERIFY.sql, comparar definiciones completas con fuentes/firma de validadores estrictos; integrity/FK, conteos,
secuencias y hashes de tablas originales cotejados contra respaldo mediante procedimiento existente.
No tomar counts como auditoria aprobada ni asumir que source_hash sustituye validacion del destino.
8. Si falla tras COMMIT, escritores detenidos; evaluar restauracion solo antes de actividad y con autorizacion.
Despues de actividad real, preservar ledgers/operaciones y corregir hacia delante. Nunca restaurar balances historicos por suposicion.
9. Probar validadores existentes desde Mini App con cuenta controlada, y health autenticado. Configurar despues todos los cron del proyecto privado.
D/F/031 ya activos en fuente; consentimiento individual sigue obligatorio. No inventar flags ni resetear recuerdos.

## Limites de inventario: PENDIENTE DE CONFIGURACION
No son un flag env. areInventoryLimitsActive exige filaid1 en inventory_limits_activation (008).
008 exige activacion explicita tras actualizar TODOS los escritores TS/Python y drenar/reconciliar reservas previas.
Marcador inmutable, key no vacia, activated_at UTC y MAX(gacha_history.id) capturado EN LA MISMA TX.
Watermark no acredita historico cero/completo ni permite crear attestaciones de altas arbitrarias.
Preflight solo consulta. No se entrega ni ejecuta INSERT ciego: falta evidencia destino/escritores por propietario.
Comprobar agregados de stock+reservas pendientes:25espacios distintos,10tokens/categoria y5copias/outfit;
no borrar stock anterior ni devolver/copiar consumos. Casos legacy conservan politica aprobada y recibos.
Verificar misma version desplegada en todos los escritores antes de autorizacion/manualactivacion.
Si ausencia del marcador, limits siguen inactivos y recovery registra incidencia, no se declara listo.
Activacion de notificaciones de referidos tambien requiere el estado SQL existente habilitado; no se inserta por suposicion.

## Diferencial env (no inventario repetido)
Base de variables aprobada: CONFIG/FINAL.env.example del expediente Deployable-Final0c4c19d y configuracion existente
del propietario. CONFIG/PHASE7.env.example solo contiene delta y comentarios, sin credenciales.
- Permanecen: proveedores, APIkeys, authTelegram, secretoscron/webhook, IDsadmins, Turso/R2 privado y flags/72allowlist exacta.
Separar todos los recursos de prueba de los publicos; no copiar .env de otro proyecto.
- Nueva obligatoria: AUDIO_VOICE_BINDINGS_JSON (ocho perfiles), plantilla real del contrato CONFIG/AUDIO-VOICES.example.json.
- Actualizar: RECOVERY_EXPECTED_INTERVAL_SECONDS=300; URLs y username DEL BOT/PROYECTO DE PRUEBAS.
- Activar despues de dependencias y verificacion: PAYMENT_RECONCILIATION_ENABLED, STARS_PAYMENT_RECOVERY_ENABLED,
TON_VERIFIED_RECOVERY_ENABLED, MAINTENANCE_DECAY_ENABLED, PROACTIVE_NOTIFICATIONS_ENABLED,
REFERRAL_DELIVERY_OPERATIONS_ENABLED y SUPPORT_DELIVERY_OPERATIONS_ENABLED=true.
- Mantener activos los flags de imagen/pool/regalos/audio previamente aprobados. D/F/031 fuente activos.
- Mantener OFF: COMMERCIAL_AUDIO_PROMO_ENABLED, COMMERCIAL_AUDIO_PROMO_OWNER_AUTHORIZED y RUNWARE_TURBO_IMG2IMG_EXPERIMENTAL.
Elusarca no esta en el contrato habitual; LoRA individual1. Sin nuevas flags para eludir problemas.
- Opcionales: parametros promocionales existentes no habilitan promociones; sin cambiar los presupuestos aprobados.
- CRON_SECRET unico, ASCII, sin espacios exteriores ni saltos; nunca NEXT_PUBLIC. Claves solo en Vercel secretstore.
- OpenRouter habitual deepseek/deepseek-v4-flash-0731; RunwareAIR/trigger/LoRA1/steps8/CFG1/768x1024 intactos.
- DeepInfra ResembleAI/chatterbox-multilingual; variable efectiva DEEPINFRA_TOKEN (lib/ai.ts), NO DEEPINFRA_API_KEY. El nombre del ejemplo oficial no cambia el contrato del proyecto. No nuevo proveedor.
- Telegram principal y soporte: tokens distintos, TELEGRAM_WEBHOOK_SECRET y SUPPORT_WEBHOOK_SECRET validos;
ADMIN_CHAT_ID, SUPPORT_AGENT_IDS y STARS_REVIEW_ADMIN_IDS no son equivalentes en derechos.
- R2 foto: PHOTO_R2_ACCOUNT_ID, PHOTO_R2_ACCESS_KEY_ID, PHOTO_R2_SECRET_ACCESS_KEY, PHOTO_R2_BUCKET_NAME; confirmar realmente PHOTO_R2_PRIVATE_CONFIRMED=true, PHOTO_R2_SHARED_BUCKET_POLICY=private-bucket-v1 y PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED=true antes de configurarlos.
- R2 audio: AUDIO_R2_ACCOUNT_ID, AUDIO_R2_ACCESS_KEY_ID, AUDIO_R2_SECRET_ACCESS_KEY, AUDIO_R2_BUCKET_NAME; nunca heredar credenciales de imagen. Cuenta32hex, bucket3-63caracteres segun validadores. Audio distinto del bucketlegacyR2_BUCKET_NAME y del de fotos; mantener privacidad efectiva. Son variables existentes, no un nuevo cambio de contrato.
- Buckets/namespace privados independientes de produccion y entre medios segun contrato.
Retener las confirmaciones existentes solo despues de comprobar ACL y autenticacion efectiva. No mostrar URLs firmadas.

## Ocho voces: acciones manuales exactas y limites conocidos
1. Leer CONFIG/AUDIO-VOICES.md y ejemplo. f_warm/f_bright/f_firm/f_reflective y sus4contrapartes m_ son identidades estables.
2. Seleccionar ocho muestras adultas SINTETICAS con licencia que permita uso, o autorizadas expresamente por sus titulares.
No usar voces humanas sin permiso; genero/personalidad orientan eleccion, no copias de voces publicas.
3. Conservar privadamente la licencia/consentimiento y huella de la muestra. evidence_sha256 es hashSHA256 de esa evidencia,
no hash arbitrario ni una cadena inventada. El propietario calcula SHA256 local sobre el archivo real, no sube evidencia al repo.
4. Documentacion aportada/aprobada: https://deepinfra.com/ResembleAI/chatterbox-multilingual/api y
https://deepinfra.com/ResembleAI/chatterbox-multilingual. Registro POST /v1/voices/add devuelve voice_id.
La pagina oficial publica fue consultada: multipart con audio=@archivo.wav, name y description, Authorization Bearer; respuesta voice_id. No se ejecuto ese POST. Limites de muestra, condiciones/retencion del registro y eventual coste de registro no se certifican por la tarifa TTS y deben confirmarse antes del alta.
5. Registrar cada voz UNA vez por mecanismo oficial, conservar respuesta original privada, copiar voice_id devuelto sin alterarlo.
Ejemplo SOLO PARA EL PROPIETARIO, no ejecutado, repetir cambiando perfil/muestra aprobada, nunca con retry:
```sh
curl --fail-with-body --request POST https://api.deepinfra.com/v1/voices/add \
 --header "Authorization: Bearer $DEEPINFRA_TOKEN" \
 --form "audio=@/ruta/privada/f_warm-autorizada.wav" \
 --form "name=taboo-test-f_warm-v1" --form "description=Authorized adult warm synthetic voice" \
 --output /ruta/privada/f_warm-registration-response.json
```
Curl prepara boundary multipart automaticamente; no imprimir respuesta/credencial en informes. Si timeout/resultado incierto, no repetir alta a ciegas: conservar evidencia y consultar lista por mecanismo oficial autorizado. Los otros siete nombres siguen el mismo perfil del JSON.
Ocho perfiles base deben tener IDs distintos. Varios personajes del mismo perfil comparten ID.
6. Rellenar cada objeto de CONFIG/AUDIO-VOICES.example.json con voice_id real, rights correcto, evidence_sha256 real y validated=false.
Serializar JSONcompleto en AUDIO_VOICE_BINDINGS_JSON del SERVIDOR. Campos vacios significan prepared, no voz operativa.
No pegar muestras ni APIkeys. No usar fallback a otra voz ni reasignar personajes por emociones/idioma/usuario.
7. Desde Mini App privada, con presupuesto posterior, comprobar ES/EN, pronunciacion, identidad, ritmo,10/15s y expresividad.
Solo tras aprobacion acustica cambiar validated=true para ese mismo binding. Snapshots anteriores permanecen congelados.
8. Promociones siguenOFF incluso tras configurar voces. No hay aprobacion de registro/sintesis aqui.
Tarifa publicada USD1/milloncaracteres, corroborada en pagina publica del modelo, es SOLO TTS; no coste integral ni factura.
Sin8IDs/procedencias, audios nuevos quedan bloqueados correctamente antes de consumo; no esconder ese pendiente.

## Entorno Telegram privado y orden de despliegue futuro
No hay credenciales ni IDsde un proyecto de pruebas verificables sin acceso del propietario. Ningun remoto conectado aqui.
Reutilizar su proyecto de pruebas, sin crear otro. Vercel Production DEL PROYECTO DE PRUEBAS para cron.
1. Propietario confirma Pro y proteccion para TODOS los deployments, incluido Production privado.
Usar proteccion existente de Vercel/team autorizada sin contratar addon; verificar acceso desde WebView del tester.
Si no puede proteger esa Production con medios ya disponibles, BLOQUEO de despliegue privado: no publicar ni quitar seguridad.
2. Identidades dedicadas: bot Telegram de pruebas, bot soporte de pruebas, dominio, baseTursoaislada, namespaces/bucketsR2
y cuentas tester. Webhooks apuntan solo al proyecto privado. No reconfigurar bots/publica ni importar datos personales. Confirmar que todas las colas pendientes del destino contienen solo operaciones de testers autorizadas y namespaces privados de pruebas; no restaurar datos productivos a un bot nuevo. Sin esa evidencia no activar cron de entregas, pues un regalo admitido puede iniciar su generacion.
3. Mantener principales endpoints privados con initData firmado por bot de pruebas, sin x-admin-secret ni headers confiados del cliente.
La proteccion del hosting complementa la auth existente, no la sustituye. CRON/webhooks conservan autentificaciones propias.
4. Cuotas/medios/pagos de pruebas sin compras reales ni simulaciones en ledgers productivos. No reutilizar wallets/invoices reales.
Un pago real posterior requiere autorizacion/cota propia; confirmar Stars test mode solo si proveedor lo soporta oficialmente.
5. Respaldar/verificar/migrar032-036 en destinoaislado manualmente segun orden anterior.
6. Aplicar variables diferencia, bindings y allowlist72 exacta. Confirmar cuentas/buckets distintos antes de cualquier generacion.
7. Revisar/autorizar commit/push y UN despliegue privado posterior (ninguno autorizado ni realizado durante ausencia).
Las crons en Production arrancan al desplegar: dependencias, secreto y migraciones deben estar listas ANTES.
8. Comprobar proteccion de hosting y authfallida sin consumir; registrar webhooks de pruebas por mecanismo ya existente.
No cambiar menu/URL del bot publico. TelegramsetWebhook remoto queda pendiente de propietario.
Comprobar explicitamente AMBOS webhooks (principal y soporte) bajo la proteccion elegida: una pantalla de login puede interceptar Telegram antes del handler. Usar solo mecanismo existente y autorizado de acceso automatizado del hosting, conservando los secretos de webhook. Si no hay acceso seguro para Telegram/cron/WebView, queda BLOQUEADO; no retirar proteccion ni publicar para solucionarlo.
9. Verificar cron de prueba autenticado y sin trabajo, colaVIP/referrals/soporte, salud y mantenimiento; confirmar region/UTC y proactivasconsentidas.
Un aislamiento meramente nominal de bot no restringe acceso al publico: la proteccion de hosting es requisito.
10. Ejecutar casos reales y presupuesto de docs/PHASE7_REAL_VALIDATION.md, registrar costes/latencia y aprobacion.
Sin aislamientoverificado o sin voces, marcar cada caso bloqueado, no desactivar funciones para ocultarlo.
