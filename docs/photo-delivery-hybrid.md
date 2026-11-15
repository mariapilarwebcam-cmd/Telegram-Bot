# Entrega hibrida sin Cloudflare Workers

Estado local: validado, NO activado ni listo para produccion. Trabajo sobre main/base2219d55fa7559b643cac790984bd163742a0d134. Sin cambios reales en Cloudflare, Vercel, Turso, secretos o migraciones. Sin commit.

## Recursos publicos: 0 de 111 disponibles localmente

La lista vigente es lib/public-assets.ts:72 avatares,32 rutas para16outfits (item/ e items/) y7iconos gacha. Las rutas estaticas son public/{clave}; Next las sirve como /{clave}. docs/public-assets-local-report.json contiene EXACTAMENTE las111 rutas faltantes. public/icon.png ya existente no sustituye esos recursos.

No se descargaron objetos de produccion, no se buscaron secretos y no se crearon placeholders. Obtener una copia local aprobada o autorizar expresamente su recuperacion; colocar SOLO esos recursos generales en las rutas exactas. No incorporar *_1..4, orig/, blur/, generated/, fotos de usuarios o historico comercial al deploy publico. node scripts/check-static-public-assets.cjs es solo lectura: detecta ausencia, tipo JPEG/PNG y enlaces; devuelve1 mientras falte/invalide algun archivo. No demuestra por si solo decodificacion visual o calidad: comprobarlas manualmente despues de aportar los archivos.

Conservar el dominio/base HTTPS publico, ahora servido por Next/Vercel (o configurar NEXT_PUBLIC_R2_PUBLIC_URL a la base HTTPS absoluta de Next). Ese nombre legacy de variable NO significa que el bucket siga publico. lib/constants.ts, lib/outfits.ts, gacha y las referencias Runware conservan convenciones existentes. Runware requiere URL HTTPS absoluta; no usar '/' ni el endpoint privado S3 como base publica.

El Worker anterior permanece como archivo historico, sin dependencia operativa. No desplegarlo. Su README queda marcado como sustituido.

## Entrega privada y derechos

- POST /api/photos/delivery valida Telegram y solo acepta photo_id canonico y variant original/preview. Nunca key, URL, bucket, TTL o metodo del cliente. Consulta derechos mediante authorizedPhotoKey en la misma transaccion de lectura que categoria/membership/snapshots/namespace.
- SOLO miembros016 reusable vigentes reciben firma GET120s (maximo fijo del servidor). Original exige adquisicion comprobada; preview exige derecho de ver la oferta. No hay otra operacion S3 firmable por este endpoint.
- Privadas, personalizadas, exclusivas, unclassified o contenido sin membresia vigente reciben referencia al proxy autenticado /api/photos/content. Sin derechos no se entrega ninguna modalidad.
- URLs firmadas solo en la respuesta de consulta y memoria de la llamada. Turso, historial, mensajes, result_json y replay S32 conservan referencias /api/photos/content?photo_id=...&variant=...; no URLs caducables. No se firma dentro de la transaccion economica ni se modifica el resultado persistido de compra.
- Cliente usa tgFetch SOLO en el origen de la app. GET directo a R2 usa credentials=omit, sin cabeceras Telegram, redirect=error, referrerPolicy=no-referrer y cache=no-store. Decodifica Blob local; un mismo efecto deduplica descargas por referencia. Error403/CORS/red permite una renovacion de SOLO consulta; maximo2 emisiones/descargas, nunca compra/generacion.404 objeto o denegacion terminan, sin nuevo consumo. Servidor antiguo sin endpoint: fallback exclusivamente a lectura canonica autenticada.
- SigV4 real de @smithy/signature-v4 ya instalado5.7.5, @smithy/types4.19.0 declarados directos con mismas resoluciones. SHA/HMAC mediante node:crypto, no algoritmo de firma propio, instalaciones ni red. Fecha SigV4 a precision de segundos; expiracion exacta120s, host/cuenta/bucket/key internos. Pruebas contrastan HMAC independiente.
- Las URLs son bearer compartibles hasta expirar, exclusivamente para reutilizables autorizadas. No estan ligadas a la sesion/IP ni son de un solo uso; no hay revocacion individual inmediata. Una copia/Blob ya descargado puede seguir viendose despues de caducar. Privados/exclusivos mantienen autorizacion en cada descarga HTTP; ningun esquema impide copiar bytes ya recibidos legitimamente.

## Tamano, cache y telemetria

Proxy/uploads de fotos protegidas: MAX_PHOTO_BYTES=4MiB, inferior a limite Vercel4.5MB de respuesta sin streaming. Se validan ambos buffers antes de cualquier PUT/registro y se limita lectura aunque Content-Length sea falso. No cambiamos limites/codigo de audio. Un objeto privado anterior mayor4MiB puede requerir recuperacion manual; no se borra, regenera o cobra automaticamente.

Next14 instalado no soporta localPatterns. images.unoptimized=true y sin remotePatternsR2/S3 impiden usar /_next/image como cache publica de una referencia privada o una firma; el handler instalado devuelve404 antes de optimizar. Recursos publicos pierden transformaciones automaticas: aportar imagenes de dimensiones/peso adecuados. No confiar en no-store si se vuelve a habilitar un optimizador publico capaz de leer privados. APIJSON y proxy siguen private,no-store; firmas no van a next/image.

Sentry filtra eventos, transacciones, spans y breadcrumbs, sin trace headers ni replay. PostHog filtra antes SDK/envio y desactiva grabacion de sesiones, captura de red/cuerpos/performance/debug; preserva autocapture, pageleave, flags remotos y eventos Analytics manuales. Aprendizaje SQL y reglas economicas no se modifican. Impacto: menos diagnostico automatico, replay y trazas distribuidas. Errores de stream son genericos. Configurar tambien redaccion/no captura de cuerpos/querystrings en cualquier logger externo del operador; la prueba local no acredita la configuracion del proveedor.

Emitir una firma NO es confirmar descarga/exposicion; se conservan ACK/observaciones del cliente. No escribir content_served solo por generar un enlace. El proxy conserva su observacion existente.

## Configuracion manual futura: un unico bucket de fotos existente

1. Mantener usuarios/escritores afectados pausados. Completar y verificar los111 archivos y disponibilidad HTTPS de referencias publicas ANTES de cambiar DNS. Respaldar configuracion y referencias; no mover/eliminar historico ni modificar audio.
2. Mantener el bucket R2 COMPLETAMENTE privado: deshabilitar r2.dev/Public Development URL, custom domains R2, aliases, reglas y otros publicadores directos. Dominio de imagenes debe apuntar a Next/Vercel con archivos estaticos, nunca al bucket. Purgar caches antiguas. No crear Worker, staging ni bucket adicional.
3. Probar una clave protegida EXISTENTE sin firma por S3 y TODOS los hosts antiguos; no debe ser accesible. Confirmar ademas que publico legitimo sirve desde Next. No basta una key inexistente o CORS: CORS no es autorizacion.
4. Configurar CORS del mismo bucket con origenes EXACTOS de la Mini App/desarrollo aprobado y GET; headers solo los necesarios, sin cookies ni AuthorizationTelegram aR2. Verificar WebView Telegram. R2 puede omitir headersCORS al expirar: renovacion acotada contempla error de red. No usar CORS como proteccion frente a copia de un enlace.
5. Variables exclusivamente servidor PHOTO_R2_ACCOUNT_ID, PHOTO_R2_ACCESS_KEY_ID, PHOTO_R2_SECRET_ACCESS_KEY, PHOTO_R2_BUCKET_NAME para el bucket existente. Coincidir con cuenta/nombre R2_* si se comparten. Mantener AUDIO_R2_* independientes; adapterfoto rechaza bucket audio. Permiso Object Read & Write limitado al bucket para uploads/GET (permiso estandar puede incluir mas operaciones); no permisos de administrar buckets. Nunca secretos en NEXT_PUBLIC_*.
6. SOLO con evidencia real, configurar PHOTO_R2_PRIVATE_CONFIRMED=true, PHOTO_R2_SHARED_BUCKET_POLICY=private-bucket-v1 y PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED=true. Son obligatorias GLOBALMENTE, sin defaults verdaderos, incluso si las variables legacyR2 faltan. public-assets-v1 del Worker deja de ser aceptado. Configuracion antigua incompleta bloquea tambien proxy/lectura: no es una migracion transparente de variables. No se cambio ninguna real.
7. No nueva migracion. Con escritores pausados, verificar cadena ya autorizada007_inventory_gift_ledger ->008_inventory_consumption_reservations ->009_inventory_operation_results ->012_audio_operation_details ->013_image_generation_operation_link SOLOsi falta inventory_operation_id por PRAGMA ->013_photo_catalog_rights ->014_commercial_events_preferences ->015_commercial_opportunities ->016_fresh_commercial_pool. Si enlace ya existe, no repetir ALTER; verificar indice. Nada se ejecuta automaticamente ni se activa inventario/regalos/perfiles como consecuencia.
8. Habilitar PHOTO_PRIVATE_DELIVERY_ENABLED=true solamente en despliegue posterior autorizado, con schema/config/recursos verificados. TTL no tiene variable ni override del cliente:120 fijo. Pool016 conserva identidad, empieza vacio en primera activacion y jamas importa historico. Pagos, cuotas, regalos, inventario y aprendizaje conservan reglas anteriores. Experimentos comerciales siguen OFF.
9. E2E antes de usuarios: original comprado/tercero/sin auth, previewbloqueada, privado/exclusivo proxy, expiracion/renovacion/replay/recarga, S32/regalos/audio, errores/limites, optimizer404 y sin firmas en telemetry/logs. Validar datos reales del bucket/DB que no pueden acreditarse con mocks.
10. Reversion: pausar escritores, conservar schema016/epoch/members/grants/objetos y build compatible. No reabrir acceso publico del bucket ni reactivar Worker; no volver a build pre016 o restaurar DB anterior si hubo operaciones nuevas.

## Cuotas publicadas y facturacion: no promesa de $0

Referencias oficiales consultadas durante diseno, revisar plan y panel antes de activar:
- R2 Standard:10GB-mes,1M operacionesA y10M operacionesB/mes, egreso directo gratuito. Infrequent Access NO tiene ese free tier. GET/HEAD cuentanB, PUTcuentaA; firmar localmente no llamaR2. Original+preview implican normalmente2PUT. Historico/audio/hu?rfanos tambien ocupan cuota del conjunto de la cuenta. https://developers.cloudflare.com/r2/pricing/
- Vercel Hobby:100GB transferencia,10GB origen,1M invocaciones,4horasCPU y360GB-hora memoria incluidos; comprobar plan real, elegibilidad/condiciones y cambios. JSONde firma usa funcion/DB, bytes directosR2 no atraviesan Vercel; proxy si. Publicos estaticos consumen CDN/transferencia incluso con cache, no funcionporimagen. Limite respuesta no-streaming4.5MB. https://vercel.com/docs/plans/hobby y https://vercel.com/docs/functions/limitations
- Turso Free:5GB,500M filasleidas y10M escritas/mes. Emision/renovacion hace consultas de autorizacion; no una operacion economica. Readsno equivalen a numero HTTP; scans/indices importan. https://turso.tech/pricing

No se consultaron uso/planes reales, no hay estimacion monetaria fiable ni garantia de cero mensual. Otras funciones, trafico, generacion IA y servicios existentes pueden tener costes. Mantener margen de cuota y controles/alertas del operador; no activar upgrades/consumo extra automaticamente.

## Validacion local y limites

Resultados finales en PROJECT_STATE.md seccion18. Pruebas aisladas usan credenciales sinteticas, Smithy real con HMAC independiente, SQLite desechable, proveedores simulados y bloqueo de red. No demuestran CORS, DNS, permisos, facturacion, rendimiento remoto o logs reales. El comprobador estatico debe seguir fallando mientras falten111 archivos: no declararlo verde por pasar tests del reporte.

## Archivos del bloque local

- PROJECT_ARCHITECTURE.md
- PROJECT_RISKS.md
- PROJECT_STATE.md
- app/chat/[id]/page.tsx
- lib/image-storage.ts
- lib/photo-catalog.ts
- lib/photo-playback.ts
- lib/photo-r2.ts
- lib/posthog.ts
- next.config.js
- package-lock.json
- package.json
- sentry.client.config.ts
- sentry.edge.config.ts
- sentry.server.config.ts
- tests/commercial-opportunities-focused.test.cjs
- tests/photo-commercial-stage1-focused.test.cjs
- tests/r2-public-assets-focused.test.cjs
- workers/public-assets/README.md
- app/api/photos/delivery/route.ts
- docs/photo-delivery-hybrid.md
- docs/public-assets-local-report.json
- lib/photo-signing.ts
- lib/photo-telemetry.ts
- lib/public-assets.ts
- scripts/check-static-public-assets.cjs
- tests/photo-hybrid-delivery-focused.test.cjs
- tests/photo-signing-focused.test.cjs
- tests/photo-telemetry-focused.test.cjs
