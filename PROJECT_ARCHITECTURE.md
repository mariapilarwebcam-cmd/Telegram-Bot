# Taboo Realm — Arquitectura identificada

Fecha de referencia: 2026-11-13.
Fuente: inspección histórica y contraste documental del commit 91e7ca2 integrado en main. Se conservan las correcciones S32 y se registra la implementacion local autorizada de audio_token 3.3 y sus pruebas. Las demas areas conservan su inspeccion previa, sin nueva auditoria ni acceso a produccion.

Este documento describe código inspeccionado. No acredita funcionamiento, configuración, migraciones aplicadas ni disponibilidad de servicios en producción. Estado y pendientes: PROJECT_STATE.md. Defectos y riesgos: PROJECT_RISKS.md.

## 1. Componentes

Taboo Realm combina una Telegram Mini App con bots de Telegram y personajes de IA.

| Componente | Ubicación | Responsabilidad |
| --- | --- | --- |
| Interfaz Next.js | app/, components/ | Catálogo, chat, tienda, onboarding, ruleta y ajustes |
| API TypeScript | app/api/ | Identidad, funcionalidades, economía y tareas programadas |
| Bot principal | api/bot/ | Onboarding, facturas, recibos de pago y notificaciones |
| Bot de soporte | api/support/ | Comunicación con administradores y revisión Stars |
| Persistencia compartida | lib/turso.ts, lib/db-queries.ts, clientes Python | Acceso a Turso/libSQL |
| IA conversacional y audio | lib/ai.ts | OpenRouter y DeepInfra |
| Imágenes | lib/image-provider*, lib/runware*, lib/wiro* | Selección, composición y transporte |
| Almacenamiento | lib/image-storage.ts, lib/r2-upload.ts | Original y blur en R2 |
| Inventario y regalos | lib/inventory-*, lib/gift-* | Capacidad, consumo, eventos y publicación |
| Esquema incremental | migrations/ | Cambios económicos y ledgers |
| Verificación local | tests/ | Arneses JS/Python y pruebas SQLite |

Los manifiestos declaran Next.js 14.0.4, React 18, TypeScript, Node >=20 y Python >=3.12, con FastAPI y aiogram. Para S32 se comprobó TypeScript 5.9.3 y sharp 0.32.6; el entorno de pruebas utilizado fue Node 26.13.0 Windows x64. Esto no es una comprobación integral de dependencias, Python o plataforma de producción.

Vercel está configurado localmente para funciones TypeScript/Python y cuatro cron. No se verificó despliegue ni ejecución remota.

## 2. Cliente, identidad y autenticación

app/layout.tsx compone PostHog, UserProvider y TonProviderClient; carga Telegram WebApp e incluye navegación global.

UserContext obtiene initData del SDK, lo conserva mediante telegram-fetch y consulta /api/me; recurre a /api/init-user si es necesario. tgFetch incorpora Authorization: tma <initData>.

El backend verifica HMAC-SHA256 con Web Crypto, rechaza claves duplicadas y valida usuario y auth_date. La antigüedad predeterminada es 24 horas, con tolerancia futura de 60 segundos.

El middleware establece x-telegram-id-validated y lenguaje a partir de la firma. No debe considerarse initDataUnsafe una credencial.

Excepciones del middleware: health, debug, grupos bot/cron/support y manifest TON. Sus controles propios deben evaluarse individualmente. Los endpoints de pagos y webhooks inspeccionados sí tienen autenticación propia.

Upstash limita por IP cuando está configurado; su ausencia o error permite continuar.

Referencias: middleware.ts:68,142; lib/validate-telegram.ts:65; lib/UserContext.tsx:132; lib/telegram-fetch.ts:18.

## 3. Persistencia

TypeScript utiliza un cliente compartido @libsql/client:

- query, queryOne y execute ejecutan sentencias independientes.
- transaction usa un batch de escritura.
- Los núcleos económicos también abren db.transaction('write') directamente.

db-queries.ts reúne usuarios, personajes, historial, compras, comisiones, VIP, pases, cuotas y preferencias. No es el único escritor: varias rutas ejecutan SQL directamente.

Python utiliza HTTP v2 de Turso con una sentencia y cierre por llamada. Sus helpers son síncronos; no componen una transacción entre llamadas.

Entidades principales:

- users: identidad, gemas, gemas compradas, saldo de mensajes, onboarding y cuotas.
- user_characters y conversation_history.
- subscriptions, star_purchases y gem_transactions.
- referrals, referral_commissions y notificaciones.
- user_inventory, gacha_history y gacha_outfits.
- generated_images, photo_offers e historial de visualización.
- Facturas, recibos y ledgers específicos Stars/VIP.
- Reservas de consumo, resultados de operaciones y eventos de regalo.

El README no es un esquema base completo ni un procedimiento suficiente para crear una base nueva. No se verificó un ejecutor o registro de migraciones.

## 4. Economía

gems es saldo general; purchased_gems distingue gemas compradas. En los flujos inspeccionados, bonus_gems representa mensajes de chat.

Reglas comprobadas:

- Chat: coste base de 1 mensaje.
- Mensajes de 601–750 caracteres: requieren aceptar un mensaje adicional; más de 750 se rechaza.
- Diario: 3 mensajes cada 24 horas.
- Hook: constante de 5 mensajes.
- Referidos: 15 mensajes tras 10 mensajes del referido.
- Intercambio: 2 gemas por 3 mensajes.
- Renombrado: 3 gemas.
- VIP: cupo diario de 200 mensajes; cuotas multimedia separadas.

No confundir cuotas guardadas en users con objetos audio_token/photo_token del inventario.

Los niveles usados para generación avanzan a los 0/5/15/40/90 mensajes. Precios por nivel: imágenes 15/20/30/40/50; audio 10/10/15/20/25. constants.ts contiene además otra tabla de relación: no sustituir una por otra sin comprobar sus consumidores.

Referencias: lib/constants.ts:939,951,1176; lib/levels.ts:20.

## 5. Personajes y conversación

La selección controla acceso VIP y posesión gacha. Lista, detalle, chat y renombrado usan identidad de usuario y propiedad del personaje.

start-chat produce una apertura desde plantillas. Comprueba conversación existente, cobra e inserta el mensaje en una transacción.

El chat ordinario sigue esta secuencia:

1. Identidad, usuario, mensaje y propiedad.
2. Control de arquetipo VIP.
3. Consumo: pase; cupo VIP; mensajes fuera de cupo; o saldo/hook para no VIP.
4. Historial, nivel, personalidad, reglas de género y preferencias.
5. Generación OpenRouter.
6. Persistencia de pareja usuario/asistente.
7. Recompensa de referido y señales para ofrecer fotos.
8. Respuesta con IDs y saldos.

Las compensaciones del chat ordinario no tienen las mismas garantías que la apertura; sus defectos están registrados por separado.

## 6. Pagos Stars y VIP

### Stars de gemas y mensajes

La Mini App y el bot solicitan una factura con términos derivados del catálogo servidor. Se guarda un snapshot stars_v1 antes de emitir el enlace o factura Telegram.

El webhook autentica la actualización y persiste el recibo antes del handler. Python envía hechos del pago al procesador TypeScript; no acredita directamente esa compra.

El procesador exige factura y recibo compatibles. El núcleo agrupa compra, saldo, asiento cuando corresponde, comisión y resolución del recibo. Los duplicados requieren evidencia de entrega, no solo existencia de un cargo.

Los paquetes de mensajes Stars no usan el mismo asiento de gemas que otros paquetes: no asumir un ledger uniforme para todos los recursos.

### VIP

VIP usa vip_invoices, vip_payment_inbox y vip_processed_payments. El núcleo verifica factura, identidad, método, moneda e importe; modifica suscripción y ledger en una transacción y comprueba foreign_keys en ese stream.

Las renovaciones extienden desde el máximo entre ahora y el vencimiento vigente. En Stars conservan plan/precio anteriores de la fila de suscripción; el ledger conserva los términos del pago.

El cron VIP procesa recibos Stars pendientes con claims y backoff. Su presencia no prueba ejecución remota.

### Revisión administrativa

El soporte usa secreto propio, administrador permitido, chat y mensaje del bot. La previsualización crea una confirmación de cinco minutos. La confirmación se consume junto con la operación económica y la auditoría.

Ante resultado incierto, la interfaz ofrece consultar estado y no reintenta automáticamente la confirmación.

## 7. TON y cripto

Hay dos verificaciones diferentes:

- Gemas: referencia generada sin snapshot persistido en el handler, catálogo actual y acciones resumidas de eventos TonAPI.
- VIP: factura persistida, descubrimiento paginado y verificación de transacciones BOC y mensajes.

El verificador VIP deriva la wallet USDT del destinatario, comprueba éxito y vínculos, y usa el hash de la transacción receptora como identidad. TonAPI es su autoridad; no es un light client independiente.

ton-pay/create-transfer construye el payload solicitado. No acredita pagos ni sustituye la firma de la wallet.

El cliente consulta por referencia para confirmar cripto. No se encontró recuperación automática equivalente para gemas cripto en los cron inspeccionados.

## 8. Imágenes y almacenamiento

La ruta de imágenes distingue estáticos R2, pool y generación nueva. El uso de photo_token exige generación nueva.

La fábrica selecciona Runware o Wiro. Un perfil de identidad habilitado utiliza la rama Turbo; no todo Runware es Turbo. Los perfiles dependen de flags, allowlist y registro servidor. El único perfil inspeccionado tiene entrega deshabilitada en el registro.

Runware correlaciona taskUUID, limita respuesta y host de salida; Wiro separa inicio y espera. No se comprobaron permisos remotos ni comportamiento interno del SDK.

storeGeneratedImage descarga, convierte a WebP y produce original y blur. Los sube a R2 y devuelve claves y URL. Esto ocurre fuera de las transacciones SQL.

La publicación de fotos con operación agrupa imagen, oferta, mensaje y resolución de operación/reserva. No abarca las escrituras R2 ni toda la vida de image_generations.

## 9. Inventario y operaciones persistidas

user_inventory conserva unidades disponibles. Con el gate de activación presente, capacidad suma disponibles y reservas pendientes: 25 combinaciones tipo/clave, 10 unidades por categoría de token, 5 outfits por clave y compensación de 40 mensajes por premio excesivo; gacha_character no ocupa esos espacios. Son reglas existentes, no cambios de precios o límites por S32.

La activación requiere la fila id=1 de inventory_limits_activation. Instalar 007/008/009 no la crea; no se verificó el estado remoto.

El flujo S32 de photo_token:
1. Identifica intención/contexto y busca una operación/replay antes de recalcular la selección mutable.
2. Crea operación y consume/reserva una unidad elegible en una transacción. Omite claves inválidas según 008 sin modificarlas; diferencia stock solo inválido de stock vacío.
3. Admite cuota con una comprobación condicional de operación pending y sin intento. El placeholder nuevo lleva pending:operation:<id>.
4. Confirma el inicio del proveedor antes de invocarlo. No mantiene una transacción SQL durante la generación ni durante R2.
5. Registra generación/almacenamiento y publica imagen, oferta, mensaje y resultado/reserva de forma atómica.
6. Reconstruye replay desde los campos persistidos. La recuperación exterior y el aislamiento del DELETE evitan que los fallos S32-01/02 omitan la resolución.

Estados de operación: pending/succeeded/failed/review. Estados de reserva: pending/succeeded/refunded.

POST /api/image-operations/reconcile autentica la firma Telegram y consulta por usuario, personaje y UUID. No importa ni ejecuta la ruta de generación. Puede recuperar una operación existente antigua sin evidencia externa mediante las reglas S32-06, pero no crea una nueva ni consume recursos. Proveedor iniciado o evidencias inciertas permanecen para revisión, sin devolver ni liberar cuota automáticamente.

La recuperación bajo demanda usa el umbral existente de 900 s y respeta un claim activo. Resolver status y cercar admisión/inicio evita que una solicitud pausada arranque trabajo después de la recuperación. La limpieza de cuota es posterior al reembolso confirmado y solo elimina placeholders vinculados y compatibles con la operación/reserva; conserva los históricos no atribuibles.

El cliente de imágenes guarda ID y body pendientes por usuario/personaje en sessionStorage, bloquea simultáneos y deduplica por message_id. Mientras haya incertidumbre solo consulta el endpoint separado, sin acciones ni flags económicos; 404 y redirecciones no se convierten en una generación. La ruta de generación rechaza el action antiguo con 410.

La idempotencia persistida del servidor no cubre todos los caminos legacy de gemas/VIP/pases. operation_unknown no habilita un reintento económico automático. La persistencia por sesión no garantiza continuidad tras borrar el almacenamiento ni entre dispositivos.

Audio 3.3 conecta esos helpers desde lib/audio-operations.ts para audio_token con gate activo. 012 conserva snapshot, frase y estados TTS. Generacion, consulta y descarga autenticada usan endpoints separados. El replay audio del helper compartido devuelve referencia interna, sin alterar el replay de imagenes. VIP/gemas siguen legacy. Detalle: PROJECT_STATE.md, seccion 7.

## 10. Ruleta, outfits y regalos

Ruleta cuesta 50 gemas compradas, salvo elegibilidad VIP semanal gratuita. Débito, premio y registro comparten transacción. El pity garantiza épico o superior tras nueve tiradas sin ese nivel.

Los outfits tienen catálogo explícito y compatibilidad por género. Una unidad disponible es distinta del outfit ya entregado al armario de un personaje.

Con regalos habilitados, la entrega agrupa consumo, armario, equipamiento, agradecimiento y gift_event. Alternar uno ya entregado no consume otra unidad.

La foto se procesa mediante /api/gifts/process:

- Identidad autenticada y evento del usuario/personaje.
- Claim con token y lease.
- Generación y almacenamiento fuera de transacción.
- Publicación de imagen, mensaje y ready dentro de transacción.
- Claims vencidos no pueden publicar.

Estados: pending/generating/ready/failed. Garantiza publicación cercada; no una sola generación externa después de una caída.

La suspensión del antiguo is_gift_photo no elimina este subsistema. Su gate exige compatibilidad DDL y flag. No se verificó activación efectiva.

## 11. Audio, desbloqueos y tareas auxiliares

Audio conserva prioridad audio_token > cuota VIP > gemas y sus precios. Con gate activo, audio_token usa request_id/huella, reserva y snapshot transaccionales, frase persistida antes de TTS, WAV en R2 privado y publicacion de resultado/mensaje. lib/audio-r2.ts usa el SDK instalado con bucket/credenciales AUDIO_R2_* exclusivos; no importa uploadToR2 ni modifica el bucket publico de imagenes. /api/audio-operations/generate autentica directamente y delega en la ruta existente; /reconcile solo consulta/publica stored o resuelve queued nunca iniciado, sin llamar al proveedor. Si el endpoint versionado falta al revertir, el cliente no usa la ruta legacy. GET /api/audio-operations/content valida firma, propiedad de operacion/mensaje/personaje y clave interna antes de GetObject. Devuelve bytes privados/no-store, sin redireccion o URL R2. loadAuthorizedAudio y PrivateAudio descargan con tgFetch y reproducen Blob local. Resultado existente se reproduce gratis; uno nuevo exige otro gesto. La primera respuesta incluye base64 para clientes antiguos y referencia interna/message_id para replay. VIP/gemas y gate inactivo conservan flujo legacy, sin promesa de idempotencia ni cambio de recarga/refund. Resultado externo incierto permanece para revision en el flujo persistido; metadatos nuevos requieren 012. No hay servicios reales verificados ni buckets creados. Configuracion privada ausente: rechazo seguro, sin subida publica. Base64 legacy compatible; objetos publicos anteriores, si existieran, requieren importacion autorizada. No hay migracion adicional por privacidad.

El desbloqueo verifica propietario de oferta y agrupa cobro/cuota, estado y asientos en una transacción. La lectura final de imagen ocurre después del commit.

Cron inspeccionados:

- VIP: procesamiento de recibos Stars VIP.
- Referidos Python: entrega de notificaciones, no acreditación económica.
- Mantenimiento: expiraciones, decaimiento y promoción de imágenes.
- Proactivo: selección y envío de mensajes Telegram.

Los cron inspeccionados no ejecutan recuperación S32. Existe recuperación bajo demanda en el endpoint autenticado de reconciliación de imágenes; no se activó un barrido programado ni una expiración de derechos.

Reacciones alimentan learned_triggers. Reportes se guardan en cola; el texto de revisión en 48 horas no acredita un proceso operativo de atención.

## 12. Límites de esta documentación

Se contrastó el código integrado y se registraron las ejecuciones locales ya observadas en PROJECT_STATE.md. La batería histórica del clon y las validaciones posteriores del original tienen momentos y alcances distintos. No se ejecutaron nuevas pruebas en esta consolidación.

Siguen sin verificarse producción, valores de entorno/secretos, migraciones realmente aplicadas, activación, respuestas actuales de proveedores, comportamiento remoto del SDK Wiro, CI y E2E global. La prueba nativa sharp local no verifica su tracing o empaquetado Vercel (MED-08). No hay certificación de todos los módulos ni del lanzamiento.

Los diagnósticos de riesgo y la secuencia pendiente se mantienen en PROJECT_RISKS.md y PROJECT_STATE.md, respectivamente. No reabrir S32 ni repetir el análisis integral por referencias de la auditoría histórica. La entrega audio_token 3.3 y su privacidad estan terminadas y aprobadas localmente; commit unico autorizado el 2026-11-14. Configuracion privada R2, migraciones y E2E siguen pendientes antes de produccion. VIP/gemas legacy no estan cubiertos. Despues se auditara y perfeccionara el sistema comercial de fotografias ya existente; auditoria de consumo R2 al final de los pendientes actuales. Diseno, alcance y decisiones centralizados en PROJECT_STATE.md, secciones 6/7.
