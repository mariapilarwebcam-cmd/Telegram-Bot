# Correcciones de fase 1 — Bloque A

Base revisada: `a3fb872901815280813b43b671a16b9a8b588448`.

## F-06 (042) — Esquema verificable

- `migrations/042_chat_turn_presentation.sql` incorpora comprobación previa de sus tablas y triggers requeridos, rechaza una instalación parcial o duplicada y verifica al final columnas, trigger, integridad y llaves foráneas.
- Se añaden `042_chat_turn_presentation.preflight.sql` y `042_chat_turn_presentation.verify.sql`, de solo lectura, siguiendo la convención de 039–041.
- `chatTurnPresentationInstalled` ya no se conforma con el nombre de la tabla: valida los hashes normalizados de la tabla y del trigger de inmutabilidad y las cuatro columnas. Una tabla parcial lanza `chat_turn_presentation_schema_invalid` y no habilita el nuevo camino.

## F-07 — Revalidación final de ofertas

`currentOfferState` acepta un comprobador de disponibilidad opcional que se ejecuta después de las comprobaciones estructurales de estado, caducidad, bloqueo y revisión de preferencias. Las rutas de chat y reconciliación pasan un comprobador que delega en las lecturas activas reales:

- fotos: `activeCommercialState`, que revalida activación, almacenamiento, personaje oficial, disponibilidad de pool o generación y filtros de lanzamiento;
- audio: `activeCommercialAudio`, que revalida disponibilidad de audio y revisión de medio.

Un replay solo conserva `commercial_offer` si la misma oferta sigue disponible; el texto de presentación y el diálogo canónico permanecen. Los dobles de prueba sin esas funciones opcionales mantienen las comprobaciones estructurales.

## F-08 — Referencias contextuales

`commercialTurnContext` reconoce ahora referencias anafóricas y de oferta en ES/EN (por ejemplo «¿Todavía me lo ofreces?», «¿Qué me ofreciste?», «Sí.»), además de las menciones literales de foto/audio. Si no hay un medio explícito considera los cuatro modos de oferta y devuelve hasta las tres presentaciones más recientes con su estado tipado, acotadas siempre a usuario y personaje. El texto de la invitación no entra en el prompt.

## F-10 — Cobertura comercial

Nuevo `tests/chat-turn-presentation-corrective-focused.test.cjs`:

1. 042 falla sin prerequisitos, instala y verifica el esquema completo, y rechaza una tabla parcial sin trigger.
2. El replay conserva la oferta solo si `activeCommercialState` devuelve la misma oferta; si no está disponible, desaparece la tarjeta pero no el texto ni el diálogo.
3. Referencias anafóricas recuperan el estado `photo, shown`; un mensaje ajeno no lo inyecta; otro usuario no lo lee; la oferta caducada pasa a `expired`.
4. Ofertas de audio, recordatorios y seguimiento persisten y se recuperan como presentación separada sin modificar `conversation_history`; un segundo escritor sobre el mismo turno se rechaza.
5. El comprobador de disponibilidad se invoca sobre una oferta estructuralmente viva y puede retirarla.

Las pruebas existentes de presentación (2/2), proyección (8/8) y las nuevas (5/5) pasaron con Node 22. TypeScript terminó sin errores.
