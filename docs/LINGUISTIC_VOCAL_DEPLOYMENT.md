# Sistema linguistico y vocal: entrega local y operacion privada

Base: c0126c7f9d68012655a4a0c4edd75cfea60efddb, rama work/phase7-controlled-validation.
Fase7 ABIERTA. Esta guia prevalece sobre instrucciones historicas de registro de ocho perfiles y reinstalacion032-036.
La confirmacion del propietario acredita instalacion032-036 el29/11/2026:56/56objetos equivalentes,103tablas,87indices,199triggers,integridad/FKcorrectas. No se consulto el destino ni se repitio esa verificacion.

## Contrato y configuracion

Diez voces en lib/audio-launch-catalog.ts:8VoiceIDs recibidos y2genericas expresamente autorizadas.
CONFIG/AUDIO-LAUNCH-VOICES.example.json es referencia generada del catalogo, NO otra fuente de configuracion runtime.
La voz espanola femenina3 corresponde a es_es_female_v2. Las descartadas no se ofrecen y no se eliminan remotamente.
Los cuatro defaults son las voces1. Las preferencias por idioma/genero se guardan independientemente; idioma de interfaz sigue en users.language.
Solo es_es_female y es_es_male habilitan una instruccion peninsular moderada compartida por chat/audio. No hay selector regional.
Las etiquetas visibles estan en i18n, numeradas sin nombres tecnicos, muestras ni reproductores.

El esquema oficial ChatterboxTextToSpeechIn fue extraido del HTML PUBLICO de https://deepinfra.com/ResembleAI/chatterbox-multilingual/api sin autenticar ni inferir.
Fixture exacto:tests/fixtures/deepinfra-chatterbox-input-schema.json. Campos: text,language_id,response_format,voice_id cuando personalizado,exaggeration,cfg,temperature,seed,top_p,min_p,repetition_penalty,top_k.
response_format=wav. Ningun valor aprobado se ajusta. No se agregan referencia, speed, tier premium, webhook ni filtros.
Los contratos historicos v1/v2 conservan incluso sus campos originales; el nuevo mapeo oficial se aplica exclusivamente a v3.
Seed es una semilla de muestreo, no una garantia de identidad. Las dos genericas dependen de la voz predeterminada del proveedor.

Calidad:owner-approved por especificacion. Autorizacion comercial:unverified; authorizationEvidence=null.
Esto no inventa licencias, consentimiento de las muestras ni hashes. Antes de lanzamiento comercial el propietario debe acreditar el uso autorizado de las referencias y su alcance.
No se realizo consulta autenticada de disponibilidad de los ocho IDs; comprobarla posteriormente con la cuenta autorizada.

## Variables Vercel: delta exacto

Nuevas variables para el catalogo: NINGUNA. Las diez entradas (ocho Voice IDs y dos genericas) y sus parametros aprobados estan en configuracion del servidor versionada; no deben copiarse al navegador ni a NEXT_PUBLIC.
Conservar AUDIO_VOICE_BINDINGS_JSON existente sin sobrescribir: corresponde a configuracion historica y compatibilidad sin037. V1/v2 admitidos se recuperan desde sus snapshots, nunca reconstruidos con el catalogo actual.
Secretos existentes del propietario: OPENROUTER_API_KEY, DEEPINFRA_TOKEN, CRON_SECRET y los secretos Telegram/R2 ya establecidos. No se leen ni solicitan durante esta entrega.
Conservar MULTIMEDIA_LEGACY_OPERATIONS_ENABLED y AUDIO_LEGACY_OPERATIONS_ENABLED segun configuracion aprobada. No se desactivan D/F/031.
Conservar RECOVERY_EXPECTED_INTERVAL_SECONDS=300.
Mantener COMMERCIAL_AUDIO_PROMO_ENABLED=false, img2imgOFF y ElusarcaOFF; conservar allowlistTurbo72, LoRAindividual1 y parametros aprobados.
Conservar restantes variables seguras de CONFIG/PHASE7.env.example; confirmar MiniAppURL,botusername y las dos URLs/webhooks privados con el propietario, sin inventarlos.
No hace falta registrar, clonar ni generar mas voces para instalar el codigo.

## Instalacion manual de037 (NO ejecutada remotamente)

1. Identificar la base de pruebas correcta y obtener copia consistente; conservar el esquema y evidencia de032-036 YA instaladas. No reejecutarlas.
2. Mantener admisiones/cron de trabajo detenidos durante ventana de instalacion y preparacion del despliegue. Preservar todas las operaciones pendientes e inciertas.
3. Ejecutar CONFIG/037-PREFLIGHT.sql: integrity=ok, FKsinfilas, users.telegram_id con clave PK/UNIQUE simple valida, tablas036 conocidas. Si existe user_linguistic_preferences, NO instalar otra vez: comparar definiciones, no DROP.
4. Revisar SHA256 de migrations/037_linguistic_preferences.sql contra el inventario final. Ejecutar SOLO ese archivo con un cliente que conserve conexion y pare al primer error. Tiene BEGIN IMMEDIATE/COMMIT propios: no envolverlo en otra transaccion.
5. Sus guardas temporales usan RAISE(ROLLBACK) para precondiciones/verificacion fallidas. Ante CUALQUIER error, detenerse y ejecutar ROLLBACK en la misma conexion si queda una transaccion; no continuar instrucciones ni reintentar parcialmente. No hay down-migration destructiva.
6. Ejecutar CONFIG/037-VERIFY.sql: una tabla persistente nueva,7columnas,FKusers con DELETE CASCADE,integridadok,0FKvioladas y0guardas temporales. Ningun usuario se migra masivamente. Comparar tablas/datos/indices/triggers/secuencias anteriores con respaldo usando el procedimiento existente.
7. Tras COMMIT, no restaurar saldos ni borrar preferencias por suposicion. Si hay un problema posterior: cerrar nuevas admisiones, preservar ledgers/snapshots y corregir hacia delante bajo autorizacion.
8. Desplegar el candidato revisado; el servidor comprueba definicion exacta de037 al leer/escribir. Si falta037, chat conserva idioma previo y audio conserva admisionv2 configurada; Ajustes informa indisponibilidad. Con037, nuevas preparaciones usanv3 y defaults aprobados. Un esquema alterado no se acepta como compatible.

## Inventario: activacion posterior acreditada

No se activa por env ni por instalar037. Reutiliza inventory_limits_activation de008.
Antes de activar: respaldo, version final en TODOS los escritores TS/Python, drenar/reconciliar previos y comprobar stock+reservas segun limites aprobados. No borrar excesos ni copiar/restaurar consumos.
Preparar evidencia real (versiones, escritores, reservas y respaldo), obtener aprobacion del propietario y vincular una activation_key no vacia a esa evidencia.
Solo entonces, en cliente con parametro :activation_key realmente vinculado y conexion unica:

```sql
BEGIN IMMEDIATE;
INSERT INTO inventory_limits_activation(id,activation_key,activated_at,gacha_history_watermark)
SELECT 1,:activation_key,unixepoch(),COALESCE(MAX(id),0) FROM gacha_history;
COMMIT;
```

El parametro no vinculado es NULL y la restriccion rechaza el INSERT; no sustituirlo por un texto de ejemplo.
Leer antes el marcador: si id1 existe, no insertar/actualizar/reemplazar. Los triggers existentes lo hacen inmutable. Watermark se captura dentro de la misma TX, sin acreditar historico ficticio. Ante error:ROLLBACK.
Despues verificar marcador y recorridos de consumo/recuperacion con cuentas de pruebas. Esta entrega NO lo ejecuta.

## Pendientes locales y orden seguro de publicacion

Los ocho cron de vercel.json permanecen intactos. gift-delivery es independiente del recuperador y solo ejecuta la entrega original admitida; incertidumbre no inicia otra inferencia.
El coordinador conserva presupuesto/leases/fences y salud a dos intervalos:600s para cadencia300s. maintenance observa y prepara alerta de heartbeat ausente.
Si cae TODO el programador, su propia salud no puede alertar: conexion de observacion externa EXISTENTE pendiente del propietario; no se crea infraestructura ni se certifica cobertura inexistente.
No se detecto un pendiente local inequívoco que justificara reescribir esos componentes. Runware,72LoRA,outfits,pool,D/F/031,audio historico y economia no se reabren.

Orden futuro, sujeto a autorizacion remota:
1. Revisar diff/inventario, versionar el candidato y confirmar proyecto privado existente, respaldo, proteccion Vercel compatible con WebView y recursos de pruebas.
2. Completar secretos/configuracion existente y evidencia de voces. Contratar/activar Pro solo cuando este listo. Conservar8cron, no intentar publicar en Hobby ni reducir frecuencias.
3. Instalar/verificar037 manualmente segun arriba;032-036ya instaladas. Confirmar colas solo de testers/namespace correcto antes de activar workers que puedan entregar.
4. Confirmar si push dispara Vercel automaticamente: tratar esa accion como despliegue, no duplicarla. Tras permiso, unico push a la rama aprobada (no main): git push origin HEAD:work/phase7-controlled-validation. No merge/reset de cambios ajenos.
5. Unico despliegue privado del SHA revisado. Confirmar autenticacion, WebView, ambas rutas webhook, R2privado, disponibilidad, cron y recuperacion antes de abrir admisiones.
6. Actualizar/verificar todos los escritores y activar inventario solo con evidencia/aprobacion propia. Mantener promociones, img2img y ElusarcaOFF.
7. Abrir pruebas privadas con presupuesto expresamente autorizado. No rollback a backend antiguo que reinterprete snapshotsv3.

## Matriz real agrupada (sin ejecutar; presupuesto actualUSD0)

| Grupo | Recorrido minimo | Evidencia requerida |
|---|---|---|
| Telegram/privacidad | Entrada tester ES/EN, WebView, ajustes, cambio de cuenta, dos webhooks | Autenticacion, aislamiento, sin datos/URLs privadas en logs |
| Chat/D/F/031 | Cuatro combinaciones de genero, cinco perfiles/niveles distribuidos, memoria consentida, correccion/olvido y contexto emocional | Calidad, apendices ocultos, una llamada, tokens reales, continuidad sin presion |
| Voces | Una entrega por cada voz:10preparaciones y10TTS; distribuir niveles bajos/altos y personajesmasc/fem | Voz correcta, idioma/peninsular cuando toca,pronunciacion,duracionWAV10/15objetivo,expresividad,coste/latencia |
| Preferencias/replay | Cambiar idioma y ambas voces, recuperar selecciones; replay de un audio ya entregado y uno incierto | Ninguna inferencia/consumo extra por ajustes/replay; snapshot anterior intacto |
| Imagen/LoRA | Piloto y masculino ya aprobados, foto contextual y reutilizacion compatible | LoRA1,parametros,identidad,nivel/rostro,contexto,outfit y privacidad; no reauditar72 |
| Regalos/inventario | Foto original de regalo, outfit posterior, reserva y recuperacion | Nivel1exacto/exclusivo/destinatario,ningun nuevo consumo del outfit ni inferencia incierta |
| Recuperacion/alertas | Cron autorizado, ausencia heartbeat, resultado incierto y publicacion pendiente | Propiedad/fence,alerta real,no duplicaciones y entrega original separada |
| BL23-B5 | Una compra/acreditacion por rail habilitado; VIP/pase; ruleta e inventario; consumos y replay | Importe acreditado,ledger/saldo,prevencion duplicados,reembolso solo con evidencia definitiva,conciliacion |

Reutilizar operaciones entre grupos; ampliar muestra solo si evidencia y presupuesto lo justifican. Ninguna compra ni inferencia autorizada por esta matriz.
Medir facturas/recibos:tokensentrada/salida/razonamiento/cache,OpenRouter,Runware,DeepInfra,SQL,R2,Vercel/Turso,fees/Stars/TON/FX,ingresosnetos. Separar estimaciones,reportado y facturado conciliado.
Margen de contribucion=ingreso neto confirmado-costes variables atribuibles; beneficio incluye costes fijos. No certificar rentabilidad ni ahorro25% sin evidencia comparable de Fase7.
Las pruebas locales y la tarifa publicada por caracteres no son una factura integral.

## Revision y limitaciones

Calidad/autoridad comercial, facturacion, disponibilidad remota de IDs, configuracion Pro/WebView y pruebas MiniApp siguen pendientes.
Los tres fallos preexistentes aceptados (expectativa historial500/200,identidad editorial completa en imagen,conteoSQL3/1) se conservan documentados; no se corrigen fuera de alcance.
No se ejecuta build ni regresion general; TypeScript y pruebas nuevas/directamente afectadas quedan registrados en el informe final de esta entrega.
No llamadas de inferencia, credenciales, compras, SQLremoto, push, deploy ni modificaciones de main. Fase7 sigue ABIERTA; Fase8 no iniciada.
