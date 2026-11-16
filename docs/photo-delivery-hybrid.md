# Entrega hibrida sin Cloudflare Workers

Estado local: validado, NO activado ni listo para produccion. Bloque hibrido previo en commit 9e3b44ea7307cfe58e170e53248d5d4a10b754be de main. Recuperacion de recursos y separacion ASSETS actual permanecen sin commit. Sin cambios reales en Cloudflare, Vercel, Turso, secretos o migraciones.

## Recursos publicos: 111 de 111 recuperados y verificados localmente

La lista vigente es lib/public-assets.ts: 72 avatares, 32 rutas para 16 outfits (item/ e items/) y 7 iconos gacha. Rutas: public/{clave} servidas como /{clave}. docs/public-assets-local-report.json refleja 111 presentes, cero ausentes e invalidos. public/icon.png preexistente permanece aparte.

Recuperacion autorizada desde inventario de 387 objetos: 95 fuentes unicas, 26.720.652 bytes; 111 destinos, 29.331.009 bytes por los 16 alias locales de outfits. R2 item/gacha/ se mapea a public/items/gacha/. Se comprobaron tamano, ETag condicionado, formato, decodificacion y SHA-256 de todos los destinos y copias de descarga. No incluir female_demon_girl.jpg, variantes _1..4, orig/, blur/, generated/, fotos privadas, datasets o LoRA. Los 387 objetos R2 se conservan. No se importa historico al pool016.

NEXT_PUBLIC_ASSETS_BASE_URL es exclusivamente la base publica de avatares, outfits, iconos y referencias HTTPS Runware. En interfaz, ausencia usa rutas locales del mismo origen. Runware exige URL HTTPS absoluta explicita y rechaza configuracion ausente/invalida antes de HTTP; nunca usa la base comercial como fallback. Configurar una base raiz del despliegue Next/Vercel que sirva estos recursos; no endpoint S3 ni rutas privadas. No se verifico disponibilidad HTTPS remota.

NEXT_PUBLIC_R2_PUBLIC_URL se conserva SIN cambios para identidades legacy-public:, derechos, replay S32, almacenamiento y entrega historica. No cambiarla globalmente ni redirigirla como atajo a los estaticos: variantes historicas/orig/blur/ no estan en public/. Privacidad real del bucket e historial necesitan transicion controlada; no reabrir acceso publico para resolver historico. Pendiente independiente: auditoria de consistencia R2-Turso por objetos eliminados, solo evidencia antes de cualquier accion; sin limpieza SQL ni borrado de derechos/transacciones.

### GitHub y despliegue automatico Vercel

Los archivos llegan a Vercel mediante GitHub. En esta fase no hay commit, push ni deploy. Un push a main puede desplegar automaticamente; antes de autorizarlo, configurar NEXT_PUBLIC_ASSETS_BASE_URL en el entorno Vercel adecuado sin alterar la variable comercial, con valor HTTPS estable y accesible por Runware. Las NEXT_PUBLIC_* se incorporan en build: un cambio requiere nuevo build. Preferir inicialmente el dominio Next existente; no cambiar DNS ni deshabilitar hosts actuales en este bloque. La disponibilidad de los nuevos archivos se valida tras un despliegue autorizado y antes de activar flujos privados. Si el gate requiere privacidad real, mantenerlo desactivado hasta probar todos los accesos alternativos de R2.

Git: incluir mediante rutas explicitas solo los 111 publicos y los archivos aprobados de esta fase. No usar git add -A ni git add .; los 370 archivos ajenos siguen fuera. .gitignore y .vercelignore excluyen .public-assets-recovery-*/ y .local-test-tmp/. El staging de recuperacion y verification.json se conservan intactos para revision y no se publican.

### Pruebas locales reproducibles

Ejecutar node scripts/run-focused-tests.cjs tests/public-assets-integration-focused.test.cjs tests/photo-hybrid-delivery-focused.test.cjs tests/runware-provider-focused.test.cjs. El runner acepta rutas de prueba explicitas, crea TEMP/TMP exclusivos en .local-test-tmp/, no hereda credenciales de proveedores y borra solo su directorio de prueba. No afecta a bases reales o al staging recuperado. node scripts/check-static-public-assets.cjs debe devolver salida 0 con 111 presentes. verification.json conserva SHA-256 y dimensiones; GET LastModified tiene precision de segundos frente a fracciones de ListObjects.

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

1. Mantener usuarios/escritores afectados pausados. Los 111 archivos estan verificados localmente; verificar disponibilidad HTTPS externa de NEXT_PUBLIC_ASSETS_BASE_URL en despliegue autorizado ANTES de cambiar DNS o activar privados. Respaldar configuracion y referencias; no mover/eliminar historico ni modificar audio.
2. Mantener el bucket R2 COMPLETAMENTE privado: deshabilitar r2.dev/Public Development URL, custom domains R2, aliases, reglas y otros publicadores directos. La base nueva de assets debe apuntar a Next/Vercel con archivos estaticos. No redirigir automaticamente el host legacy: sus referencias comerciales requieren tratamiento independiente. Purgar caches antiguas. No crear Worker, staging ni bucket adicional.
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

Resultados finales en PROJECT_STATE.md seccion18. Pruebas aisladas usan credenciales sinteticas, Smithy real con HMAC independiente, SQLite desechable, proveedores simulados y bloqueo de red. No demuestran CORS, DNS, permisos, facturacion, rendimiento remoto o logs reales. El comprobador estatico pasa con los 111 archivos recuperados; esto no sustituye las verificaciones remotas de privacidad, HTTPS ni Runware.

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

## Validacion de integracion publica local (2026-11-15)

TypeScript --noEmit --incremental false: salida 0. Primer bloque: 99/99 (assets, entrega hibrida, Runware SDXL/Turbo). Regresiones: 250/250 de derechos canonicos, firmas, telemetria, S32, regalos y audio, mas outfits 9/9 despues de corregir dos expectativas obsoletas del fallback local. El primer intento ampliado registro 258/259 por la segunda expectativa de OutfitCard; se repitio solo esa suite de 9 casos y paso completa. Total de casos distintos verificados: 358 en 16 archivos; no se repitio la bateria general. Revision independiente sin bloqueantes. Comprobador estatico:111 presentes,0 faltantes,0 invalidos. SHA-256 de los370 archivos ajenos y96 archivos del staging iguales a los fijados al comenzar esta fase. Sin Next build, E2E remoto ni llamada real Runware.

## Activacion funcional independiente del esquema (2026-11-16)

Estado SQL comunicado por el usuario: migraciones hasta016 instaladas;13/14/15 presentes, inventario008 sin marcador y pool016 vacio. Los procedimientos de instalacion anteriores son historicos. No volver a ejecutar el consolidado ONE SHOT ni el ALTER S32.

Configuracion futura, nunca aplicada por este bloque:

| Variable | Condicion |
|---|---|
| COMMERCIAL_PHOTOS_ENABLED | Ausente o distinto de true: bloquear nuevas ofertas, oportunidades, recordatorios, compras y generaciones comerciales. No bloquea derechos adquiridos/reconciliacion. |
| COMMERCIAL_PHOTO_POOL_ENABLED | Requiere true y gate global true; permite seleccion/venta de pool y su inicializacion persistente al generar. Ausente: ni epoch automatico ni reutilizacion de pool. |
| PHOTO_PRIVATE_DELIVERY_ENABLED | Debe ser true para nueva actividad comercial. |
| PHOTO_R2_ACCOUNT_ID / PHOTO_R2_ACCESS_KEY_ID / PHOTO_R2_SECRET_ACCESS_KEY / PHOTO_R2_BUCKET_NAME | Configuracion privada existente; sin valores documentados ni credenciales de prueba reutilizables. |
| PHOTO_R2_PRIVATE_CONFIRMED / PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED | Ambas true solamente tras verificar bucket completamente privado y ausencia de accesos alternativos. |
| PHOTO_R2_SHARED_BUCKET_POLICY | private-bucket-v1; no se acepta politica Worker. Bucket de audio independiente. |
| NEXT_PUBLIC_ASSETS_BASE_URL | Base HTTPS absoluta publica validada; independiente de namespace R2 legacy. Se fija en build. |
| IMAGE_PROVIDER y credencial del proveedor seleccionado | Generacion nueva requiere constructor/configuracion validos y permiso de delivery del perfil. Pool ya existente no necesita TTS ni proveedor de imagen disponible. |

Orden futuro:conservar gatesOFF;verificar manualmente privacidad/objetos R2 y entrega autenticada de derechos;verificar URLsHTTPS de assets/Runware y configuracion del proveedor;validar E2E autorizado;solo tras aprobacion activar global. Pool requiere aprobacion separada y su propio flag, no se infiere de marcadores13/14/15 ni de016 instalada. No modifica precios ni promesas de nueva generacion. Experimentos siguen su autorizacion independiente, sin activar ninguno aqui.

Con globalON/poolOFF puede haber propuesta de nueva generacion privada cuando el preflight la permite, sin compartirla ni registrar epoch/miembro. Un regalo exclusivo depende de su autorizacionGIFT_EVENTS_ENABLED y R2, nunca de iniciar el pool. Reintento de bytes de regalo exige mismo evento/destinatario/personaje/outfit; otra colision con contenido anterior falla sin adoptar derechos ajenos.

Desactivacion:globalOFF bloquea actividad comercial nueva;poolOFF oculta ofertas/recordatorios pool y detiene nuevas adquisiciones de pool. No borrar pendientes,fronteras,ledgers ni derechos. Operaciones ya iniciadas y resultados inciertos conservan finalizacion/reconciliacion existente. Leer/reproducir contenido adquirido no depende del gate comercial, aunque sigue necesitando almacenamiento seguro disponible. No usar estos flags como pausa total de escritores de la base.

Pruebas locales:291/291(9archivos);ultimo filtro de recordatorios112/112(3archivos),36casos nuevos de gate incluidos,292casos distintos. TypeScript0. Los marcadores presentes no generan ofertas/consumos con globalOFF; falta deR2/proveedor impide trabajo nuevo; replay/adquisiciones existentes permanecen sin nuevo cargo. HarnessSQLite ahora espera bloqueo lector igual que sus transacciones; prueba determinista antesfallo/despuespasa. No cambios a la DB real. Stars sigue bloqueado por crash nativoWindows0xC0000005 reproducido; las pruebas comerciales aprobadas no acreditan la bateria global. VerPROJECT_RISKS yPROJECT_STATE.

Pendiente:aprobacion del diff y diagnosticoStars;configuracion/privacidad/URLs/E2E reales requieren otra autorizacion. Sin commit,push,deploy,migraciones ni cambiosCloudflare/Turso/Vercel.
