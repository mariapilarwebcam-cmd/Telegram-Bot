> HISTORICO: no desplegar ni configurar este Worker. El diseno vigente no usa Workers. Procedimiento actual: [entrega hibrida](../../docs/photo-delivery-hybrid.md). Los archivos se conservan como historial.

# taboo-realm-public-assets: preparacion local, NO desplegado

Worker publico con R2 Binding, sin credenciales S3 ni fallback fetch. No crea buckets ni modifica Cloudflare. Mismo bucket fisico para recursos publicos y objetos protegidos, pero SOLO despues de retirar todas las vias publicas directas. El audio conserva bucket/configuracion/endpoint independientes.

## Politica exacta public-assets-v1

La lista autoritativa completa esta en src/public-assets.ts: 111 claves exactas, no prefijos abiertos.

- 72 avatares: female/male y los nombres exactos CHARACTER_NAMES_FEMALE/MALE de lib/constants.ts, sin sufijo numerico, extension .jpg.
- 16 outfits exactos de OUTFIT_GENDERS: item/{id}.jpg y items/{id}.jpg (32 claves, conserva ambas convenciones existentes).
- Siete iconos: items/gacha/icon_gems.png, icon_photo.png, icon_audio.png, icon_outfit.png, icon_pass.png, icon_character.png e icon_mythic.png, todos dentro de items/gacha/.

No implica que todos los objetos existan realmente en Cloudflare: el inventario se obtuvo del codigo, sin leer el bucket. Objetos publicos adicionales requieren revisar procedencia y agregar claves exactas con pruebas. Nunca ampliar a *.jpg, todo item/, orig/, blur/ o generated/.

Solo GET/HEAD, HTTPS y host exacto configurado. Query ausente o exactamente ?v=8. Rechaza porcentajes/codificaciones, backslash, controles, fragmentos, dobles slash, segmentos . y .., queries duplicadas/desconocidas y autoridades alternativas. El runtime puede normalizar URLs antes de invocar el handler: la garantia final es que la clave R2 siempre proviene del manifiesto exacto, sin decodificacion ni reconstruccion posterior.

Bloqueados por defecto: private-photos/, private-audio/, commercial-photos/, orig/, blur/, generated/, exclusive/, personalized/, fotos comerciales estaticas *_1..4.jpg y cualquier clave no listada. Originales comerciales REUTILIZABLES tampoco son publicos. Se entregan por /api/photos/content con autenticacion Telegram y derechos; previews solo para destinatarios autorizados. Clasificacion reusable/private/exclusive sigue en catalogo, no se infiere de carpetas.

Binding solo get/head. No se copian headers/metadata de objetos; tipo JPEG/PNG fijado por entrada, nosniff, cache publica 300s para recursos permitidos. Denegaciones y errores no-store/genericos. No redirects, listado, escritura, cache API ni acceso por URL S3 desde el navegador.

## Configuracion manual futura (requiere autorizacion)

1. Inventariar vias de acceso del bucket EXISTENTE: r2.dev, dominios custom R2, aliases, otros Workers/bindings/publicaciones y reglas de cache. Registrar hostname y claves publicas reales sin divulgar secretos. Comprobar que la base publica sea la raiz HTTPS esperada; si tiene subruta no contemplada, revisar el mapeo antes del corte.
2. Antes de escribir objetos protegidos, pausar nuevas generaciones/compras afectadas y preparar la continuidad del historico. Guardar configuracion anterior y respaldo de referencias/derechos. No cambiar configuracion de audio.
3. Editar wrangler.toml localmente con el nombre REAL del bucket existente en bucket_name; no crear otro. Binding PUBLIC_ASSETS_BUCKET usa R2 directamente, sin keys S3 en vars. Mantener nombre taboo-realm-public-assets. No usar el placeholder replace-with-existing-bucket.
4. PUBLIC_ASSETS_HOST debe ser el hostname publico existente verificado. images.goddessgridhq.com se toma de next.config.js, no de una inspeccion de Cloudflare. Eliminar routes=[] y preparar, SOLO para despliegue autorizado, routes = [{ pattern = "HOST_REAL", custom_domain = true }] a nivel raiz del TOML. Mantener workers_dev=false y preview_urls=false. No instalar/ejecutar Wrangler durante esta preparacion.
5. En una ventana controlada, deshabilitar Public Development URL/r2.dev y retirar TODOS los custom domains que expongan directamente el bucket. Quitar la asociacion R2 del dominio que se conservara y vincular ese mismo dominio al Worker. Puede haber interrupcion durante el cambio DNS/asociacion: no garantizar corte atomico. Conservar claves/rutas publicas y NEXT_PUBLIC_R2_PUBLIC_URL; no apuntar el navegador al endpoint S3.
6. Purgar caches del dominio/rutas historicas previamente publicas. Revisar reglas Cache Everything, redirects o proxies que puedan servir una respuesta antigua sin ejecutar Worker. Asegurar que ningun alias/publicador alternativo siga dando acceso directo. Un prefijo, CORS o Cache-Control no es una ACL.
7. Comprobacion manual REAL futura: avatares/outfits/iconos 200; desconocidos y rutas protegidas 404 por Worker; r2.dev y antiguos dominios directos sin acceso publico; S3 sin firma no devuelve objeto; S3 autenticado desde backend permite PUT/GET. Verificar un objeto protegido conocido, no solo un nombre inexistente. Repetir variantes encoded/traversal/query y revisar caches. Mantener privados los datos de prueba.
8. Solo tras evidencia: conservar PHOTO_R2_PRIVATE_CONFIRMED=true y configurar NUEVAS confirmaciones PHOTO_R2_SHARED_BUCKET_POLICY=public-assets-v1 y PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED=true. Son declaraciones del operador, no verificacion remota automatica. PHOTO_R2_ACCOUNT_ID y R2_ACCOUNT_ID deben coincidir; PHOTO_R2_BUCKET_NAME=R2_BUCKET_NAME; PHOTO_R2_* siguen siendo explicitas, sin herencia automatica de secretos. No usar bucket audio. Credenciales de fotos pueden tener acceso al mismo bucket si su alcance esta aprobado, pero no son necesarias en el Worker.
9. No activar PHOTO_PRIVATE_DELIVERY_ENABLED hasta completar esquema/migraciones ya documentados, pruebas E2E con derechos/replay, cliente compatible y continuidad historica. Experimentos siguen OFF. Ninguna variable real se ha cambiado por esta entrega.

## Historico y operacion

orig/blur/generated y fotos estaticas comerciales NO quedan publicos por defecto. Las referencias directas antiguas a esas claves dejarian de funcionar tras el corte; bloquearlas NO significa eliminarlas. No afirmar compatibilidad completa del historico hasta clasificar/copiarlos o incorporarlos a entrega autenticada con derechos verificables. No habilitar todo un prefijo para restaurar enlaces. No sembrar derechos/aprendizaje de las pruebas historicas excluidas por epoca comercial.

Antes del corte decidir objeto por objeto que puede seguir siendo publico; cualquier excepcion requiere lista exacta revisada. El codigo de lectura privada actual no es una migracion automatica del historico publico. Mantener bytes, identidad canonica, referencias y derechos; preparar esa transicion por separado si se necesita. No mover ni borrar objetos en esta fase.

Evitar sobreescribir una clave de avatar/icono permitida con contenido privado; el proxy autoriza CLAVES, no inspeccion semantica del contenido. Restricciones de acceso publicas deben mantenerse y revalidarse ante cambios de dominio/Workers. Copias ya descargadas/cacheadas fuera de control no pueden revocarse.

Ante incidente pausar escritores, conservar lectores autenticados, esquema y derechos. No restaurar acceso publico directo a un bucket con originales protegidos ni desactivar privacidad para continuar cobrando. No declarar seguro un rollback al bucket publico anterior. Cambiar el nombre de cuenta/bucket altera storage_namespace y requiere plan de continuidad, no rotacion ciega.

## Validacion local

node --test tests/r2-public-assets-focused.test.cjs (56 casos; recorre todas las 111 claves).
TypeScript del proyecto incluye src/*.ts del Worker sin dependencia Cloudflare nueva. No se ejecuto empaquetado Wrangler ni E2E Cloudflare. Suite combinada de 12 archivos: 376/376, TypeScript salida 0. Pruebas con red bloqueada, entorno minimo, datos sinteticos y R2 simulado. Detalle y pendientes en PROJECT_STATE.md seccion 15.

## Decision definitiva posterior: el nuevo pool comienza VACIO

Ninguna fotografia historica de R2 ingresa al nuevo pool, aunque se clasifique, copie a privado o tenga metadatos verificables. La transicion historica explicada arriba es SOLO para conservar acceso/referencias/derechos, nunca para alimentar el pool. No backfill, importacion ni reclasificacion automatica de stock antiguo.

Preparada 016_fresh_commercial_pool.sql, despues015: sidecars vacios. Activacion persistente en primer preflight privado antes del proveedor; solo generacion nueva con ticket backend, INSERT nuevo y categoria explicitamente reusable crea membership. Con016 instalado el flag privado false bloquea nuevos escritores principales/regalos, no habilita fallback publico. La configuracion R2/Worker y confirmaciones siguen pendientes, sin cambios reales. Ver PROJECT_STATE.md seccion16.

## Procedimiento definitivo de cierre y activacion manual

Este procedimiento prevalece sobre propuestas historicas de importar stock. Preparacion local terminada; NO es despliegue autorizado ni prueba real de Cloudflare. Un solo bucket R2 existente, sin staging ni buckets nuevos.

1. Mantener fuera usuarios y pausar TODOS los escritores de imagen/regalos de versiones anteriores. Respaldo consistente de DB, referencias/objetos y configuracion de dominios. Registrar inventario de claves publicas reales (incluidos IDs dinamicos de gacha_outfits fuera de16 si los hubiera); no ampliar whitelist por suposicion. Las111 cubren los usos publicos demostrados de MiniApp/endpoints. Bot no publica R2.
2. Revisar schema destino con PRAGMA, sin runner ciego. Ejecutar manualmente SOLO pendientes en este orden exacto: 007_inventory_gift_ledger.sql; 008_inventory_consumption_reservations.sql; 009_inventory_operation_results.sql; 012_audio_operation_details.sql; 013_image_generation_operation_link.sql CONDICIONAL; 013_photo_catalog_rights.sql; 014_commercial_events_preferences.sql; 015_commercial_opportunities.sql; 016_fresh_commercial_pool.sql. La primera013 solo si falta image_generations.inventory_operation_id. Si existe, omitir ALTER y verificar indice image_generation_operation_link separadamente. No confundir otros009 ni otras migraciones economicas ajenas con009_inventory_operation_results. Verificar integridad/marcadores/gate de regalos y que epochs/members016 esten vacios en primera instalacion. Reaplicar016 NO vacia un pool ya activo. No sembrar derechos ni fotografias antiguas.
3. Configurar Worker taboo-realm-public-assets con PUBLIC_ASSETS_BUCKET ligado al bucket EXISTENTE y PUBLIC_ASSETS_HOST al dominio real. Sustituir placeholder de wrangler.toml, revisar rutas y lista exacta. Sin secretos S3 en Worker ni navegador. Mantener workers_dev=false, preview_urls=false. Wrangler no esta instalado en el entorno auditado: empaquetado/dry-run futuro con herramienta disponible en entorno del operador y autorizacion correspondiente; no se descargaron dependencias.
4. Con escritores pausados, retirar TODOS los accesos publicos directos del bucket: r2.dev/Public Development URL, custom domains R2, aliases y otros Workers/publicadores que permitan keys arbitrarias. Desasociar dominio R2 directo y asociar ese MISMO dominio al Worker como custom domain. Conservar paths/base NEXT_PUBLIC_R2_PUBLIC_URL. Puede haber interrupcion DNS/asociacion: no prometer cambio atomico.
5. Purgar caches previas, revisar Cache Everything/redirecciones y probar que cada solicitud pasa por Worker. Rutas publicas conocidas deben devolver200 con clave exacta; desconocidas/orig/blur/generated/estaticas numeradas/protegidas deben404. Probar una clave protegida EXISTENTE por todos los antiguos hosts y sin firma en S3; acceso directo debe fallar. Las simulaciones no acreditan estas condiciones. No basta con probar un nombre inexistente.
6. En Vercel, solo servidor: PHOTO_R2_ACCOUNT_ID, PHOTO_R2_ACCESS_KEY_ID, PHOTO_R2_SECRET_ACCESS_KEY, PHOTO_R2_BUCKET_NAME. Para compartir, cuenta/nombre deben coincidir con R2_ACCOUNT_ID/R2_BUCKET_NAME existentes. Credenciales con Object Read & Write limitado al bucket, sin administracion de buckets; ese permiso estandar puede incluir mas operaciones de objetos que GET/PUT. No modificar AUDIO_R2_* ni recursos publicos. No guardar secretos en Git.
7. Registrar evidencia anterior antes de configurar PHOTO_R2_PRIVATE_CONFIRMED=true, PHOTO_R2_SHARED_BUCKET_POLICY=public-assets-v1 y PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED=true. Ninguna tiene default verdadero. Publicar servidor/cliente compatibles bajo mantenimiento; solo tras schema/config completos habilitar PHOTO_PRIVATE_DELIVERY_ENABLED=true en despliegue expresamente autorizado. Antes016+gateoff es legacy, no nuevo pool; despues016+gateoff nuevas generaciones/regalos se bloquean.
8. Primer preflight privado crea identidad singleton persistente16 con membresia vacia antes del proveedor. SOLO nuevos resultados explicitamente reusable reciben membresia; ni copias/reclasificaciones/aliases/tags/fechas de historico la obtienen. Mantener experimentos OFF. No activar regalos/inventario/perfiles Turbo como efecto secundario de migrar; cada gate conserva su autorizacion propia.
9. E2E controlado antes de admitir usuarios: recursos publicos, sin auth/tercero/propietario, preview y original, compra/replay/recarga, concurrencia, S32/regalos/audio, errores proveedor/R2/config/schema y reconciliacion. Confirmar que usuarios distintos del mismo personaje pueden adquirir un miembro nuevo y el mismo usuario no paga otra vez por recuperarlo. Vigilar latencia y errores; no es auditoria economica completa de R2.
10. No reabrir ventas historicas por encontrar enlaces rotos. Con016, unlock historico no privado devuelve409 historical_photo_delivery_unavailable ANTES de consumir; objetos/grants permanecen. Mensajes antiguos o replay S32 pueden conservar links que Worker deniega. Recuperacion autenticada del contenido adquirido es decision/plan aparte, sin incorporarlo al pool ni inventar permisos. Si esa continuidad es imprescindible para admitir usuarios, resolverla antes.
11. Ante fallo: pausar escritores, mantener Worker restrictivo/lectores privados/DB/epoch/members/rights y usar build compatible o fix-forward. No volver a acceso directo publico ni a build pre016, y no restaurar DB antigua tras nuevas transacciones. Mantener respaldos y objetos historicos.

### Mejoras y limites comprobados al cierre

reusePrivatePhoto reutiliza el mismo bloqueo/validaciones de registro para resolver hash conocido ANTES de PUT. Duplicado vigente conserva canonicidad; hash fuera de pool o snapshot inconsistente se rechaza sin subir objetos. Esto evita uploads deterministas innecesarios, NO todos los huerfanos: carrera de dos uploads tras sendos misses, fallo parcial, aborto o fallo SQL posterior pueden dejar objetos. No se implemento borrado ni retry pagado; reconciliacion/limpieza futura requiere evidencia/autorizacion. El proveedor ya pudo consumir recursos antes de conocer hash.

Validacion final: 485/485 en15archivos, TypeScript salida0, git diff --check correcto. Incluye cadena manual completa en SQLite desechable con integridad/FK correctas, filas historicas preservadas y pool vacio;013 catalogo/014/015/016 reaplicados sin reset. Wrangler ausente: no dry-run/empaquetado Wrangler ni Cloudflare real.

## Archivos exactos incluidos en el cierre local

- PROJECT_ARCHITECTURE.md
- PROJECT_RISKS.md
- PROJECT_STATE.md
- app/api/generate-image/route.ts
- lib/commercial-events.ts
- lib/db-queries.ts
- lib/gift-photo-generator.ts
- lib/image-storage.ts
- lib/photo-catalog.ts
- lib/photo-pool-delivery.ts
- lib/photo-r2.ts
- lib/unlock-engine.ts
- tests/commercial-integration-audit.test.cjs
- tests/helpers/commercial-disabled.cjs
- tests/image-provider-flows-focused.test.cjs
- tests/photo-canonical-rights-focused.test.cjs
- tests/photo-commercial-stage1-focused.test.cjs
- migrations/016_fresh_commercial_pool.sql
- tests/fresh-commercial-pool-focused.test.cjs
- tests/r2-public-assets-focused.test.cjs
- workers/public-assets/README.md
- workers/public-assets/src/index.ts
- workers/public-assets/src/public-assets.ts
- workers/public-assets/wrangler.toml
