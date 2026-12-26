# Videos tutoriales — guía de estilo y de trabajo

Los videos se **graban solos** sobre la app real (base local, datos inventados, sin internet ni cobros)
y se montan con voz de ElevenLabs, subtítulos por paso y tarjetas de información. Esta guía fija la
identidad para que todos se vean y suenen igual.

## Identidad visual
- **Paleta** (la de la web): negro `#0b0907`, dorado `#c8a85a` / claro `#e6cf8f`, crema `#f5efe6`. El bordó, solo como acento mínimo.
- **Tipografía:** Cormorant Garamond para títulos de cartel; Inter para subtítulos y tarjetas.
- **Cartel de apertura y de cierre:** logo Tango QR, fileteado en las cuatro esquinas, título grande y una línea de apoyo. Apertura ~4 s, cierre ~3 s.
- **Subtítulo de paso** (abajo, centrado): círculo dorado con el número + frase corta con la palabra clave en dorado. Una idea por paso, máximo ~10 palabras.
- **Recuadro dorado:** oscurece todo menos lo que se explica. **Sigue al elemento en cada cuadro** (si el elemento cambia de tamaño o se mueve, el recuadro lo acompaña). Nunca va fijo.
- **Tarjeta de información:** aparece al lado del recuadro, con título en mayúsculas y 2–4 viñetas cortas (lo importante en negrita dorada). Solo con información verificada contra la app o `.claude/contexto/`.
- **Cursor:** flecha blanca con borde oscuro y un anillo dorado al hacer clic. Movimientos suaves, nunca teletransportes.

## Voz
- **Voz:** Malena (ElevenLabs, voz argentina «cálida, dinámica y segura»). ID en `~/.tangoqr-elevenlabs.env` (`ELEVENLABS_VOICE_ID`); la clave, en el mismo archivo. **Nunca** al repo ni al chat.
- **Modelo y ajustes:** `eleven_multilingual_v2`, estabilidad 0,55, estilo 0,15, velocidad 1,08 (en `lib/voz.mts`). El saludo lleva más expresión (estabilidad 0,38, estilo 0,5) en `frases.mts → AJUSTES`.
- **Texto:** voseo ("elegí", "tocá", "tenés"), frases cortas, sin tecnicismos. Números hablados en letras ("doce horas"). Una frase por paso y una frase de explicación por tarjeta.
- **Sincronía:** la voz manda. Cada paso espera a que termine su frase (+0,25 s); las acciones van en paralelo mientras habla.
- Las frases generadas se **guardan por texto y ajustes** (`salida/_voz-*/cache-*.mp3`): no se vuelve a gastar plan si no cambian.

- **Saludo:** cada video abre con un saludo distinto (`lib/saludos.mts`), para que la guía no suene repetida. Al sumar un video, elegile uno que no se use.
- **Cierre:** después de la última frase quedan **2,5 s** de cola (`dormir(2500)` antes de `grab.detener()`) y el último cuadro dura hasta que se detiene la grabación. Sin eso el final se recortaba.

## Ritmo
- Duración objetivo: **1:30 a 1:55** por video. Si pasa, se acortan las tarjetas menos importantes, no la voz.
- Una tarjeta por tema que el recomendador pueda equivocar (obligatorios, plazos, qué pasa si…). Nada de decoración.

## Qué se cuenta (y qué no)
- Cada video explica **una** tarea de punta a punta.
- **Videos por capacidad:** la sección Guía del portal muestra solo los de las funciones que la cuenta tiene (efectivo = `is_permanent`, tarjeta/PIX = `card_enabled`). Los generales (QR, órdenes, Mi cuenta, avisos) van para todos. Un video general no menciona el efectivo salvo con "si tu cuenta lo tiene habilitado".
- **Vocabulario del portal:** "incentivo", nunca "comisión" ni "facturación"; "Mi cuenta", no "Liquidaciones".
- No se afirma nada que el portal no haga (ej.: el recomendador **no** acepta términos y condiciones al cargar una reserva; eso es del turista).

## Cómo se arma un video nuevo
Carpeta `videos/<nombre>/` con tres archivos (copiar `efectivo/`):
1. `frases.mts` — el texto de la voz por paso (`'1'`, `'2'`… y `'4x'` para la explicación de una tarjeta) y `AJUSTES`.
2. `voz.mts` — genera el audio (único paso que usa internet). Desde `api/`: `npx tsx ../videos/<nombre>/voz.mts`.
3. `grabar.mts` — el guion de gestos: `texto()` + `voz.decir()` por paso, `tocar`/`escribir` para actuar, `explicar()` para tarjeta + voz.

Comandos (desde `api/`, con Node 22):

| Qué | Comando |
|---|---|
| Voz (una vez, o al cambiar frases) | `npx tsx ../videos/<nombre>/voz.mts` |
| **Boceto** (960×540, baja calidad, para revisar ritmo, textos y voz) | `BOCETO=1 SIN_BUILD=1 npx tsx ../videos/<nombre>/grabar.mts` |
| **Final** (1920×1080) | `SIN_BUILD=1 npx tsx ../videos/<nombre>/grabar.mts` |
| **Pasar a la app** (720p, en `apps/web/public/guia/`; informa la duración para `guideVideos.ts`) | `npx tsx ../videos/publicar.mts <nombre> [<nombre>…]` |

`SIN_BUILD=1` reutiliza la web ya compilada; sacalo si cambiaste la app. La salida queda en `videos/salida/` (no se sube al repo).

## Antes de dar un video por bueno
- [ ] Ningún recuadro ni tarjeta desfasado del elemento (mirar cuadros en el momento de cada recuadro y al cambiar de tamaño).
- [ ] Ninguna frase cortada y ninguna pausa larga muerta.
- [ ] Todo dato mostrado es inventado (nada de clientes reales).
- [ ] Cada afirmación de las tarjetas coincide con la app.
- [ ] Duración dentro del objetivo.
