# Configuración vocal histórica - Fase 4

Estado vigente: el lanzamiento utiliza el catálogo de diez voces en lib/audio-launch-catalog.ts y su referencia CONFIG/AUDIO-LAUNCH-VOICES.example.json. Guía de instalación037, configuración y pruebas: docs/LINGUISTIC_VOCAL_DEPLOYMENT.md.
El contenido siguiente se conserva para compatibilidad v1/v2 y AUDIO_VOICE_BINDINGS_JSON; no registrar nuevamente estas ocho voces ni sustituir las diez aprobadas por estos perfiles.

Configuración exclusiva del servidor: AUDIO_VOICE_BINDINGS_JSON. No usar prefijo NEXT_PUBLIC ni aceptar IDs desde clientes.

AUDIO-VOICES.example.json contiene ocho perfiles preparados y ningún identificador real. Sustituir voice_id únicamente por el valor exacto devuelto por DeepInfra para una voz sintética o autorizada. No se incluyen scripts de registro, pilotos o inferencia.

Estados:
- prepared: falta un voice_id; nuevas entregas de ese perfil fallan antes de reservar/consumir, sin voz predeterminada de respaldo.
- configured: ID y procedencia disponibles, validated=false. Permite la comprobación controlada desde la Mini App en Fase 7; no certifica calidad.
- validated: validated=true solo después de aceptación acústica del propietario. No cambia la voz ni reescribe operaciones previas.

Cada binding contiene voice_id (identificador opaco de 1–128 caracteres alfanuméricos, guion o guion bajo), rights=synthetic|authorized y evidence_sha256 (hash de evidencia de procedencia/autorización). El indicador validated registra aceptación acústica; no sustituye esa evidencia.

Ejemplo vacío, nunca operativo: CONFIG/AUDIO-VOICES.example.json. El valor del servidor debe ser el JSON completo serializado. No guardar credenciales o muestras en ese JSON.

La asignación de personajes vive en lib/audio-voice-catalog.ts, versión1. El contrato de proveedor nuevo es v2; voz, modelo y parámetros se congelan en la operación. Cambiar configuración solo puede afectar intenciones nuevas. Cambiar la identidad vocal requiere revisión y versionado; nunca un fallback silencioso.

Modelo habitual: ResembleAI/chatterbox-multilingual. Parámetros experimentales conservadores iniciales: exaggeration0.5, cfg0.5 y temperature0.8. Seed omitido. La interpretación emocional orienta texto y puntuación; no se afirma expresividad acústica calibrada.

Las nuevas entregas usan el adaptador duradero ya existente; requieren sus flags habituales MULTIMEDIA_LEGACY_OPERATIONS_ENABLED y AUDIO_LEGACY_OPERATIONS_ENABLED. Con ellos desactivados se conservan replays, pero no se inicia una entrega nueva por la ruta clásica sin snapshot vocal.

Contratos v1 históricos: congelados con provider_default y sus parámetros originales. Su recuperación no exige la configuración vocal nueva ni vuelve a sintetizar resultados inciertos.

Pendientes para Fase 7 desde Mini App: configurar IDs reales autorizados, escuchar los ocho perfiles en ES/EN, confirmar identidad adulta, diferenciación, pronunciación, ritmo, duración10/15s y expresividad; registrar aceptación y costes efectivos. No habrá pilotos vocales separados.

Documentación acreditada por el propietario, sin consulta externa durante esta implementación:
- https://deepinfra.com/ResembleAI/chatterbox-multilingual
- https://deepinfra.com/ResembleAI/chatterbox-multilingual/api
- Registro de voces documentado: POST /v1/voices/add; no ejecutado ni implementado aquí.
- Tarifa publicada aportada: USD1/millón de caracteres de síntesis; no coste integral ni factura verificada.
