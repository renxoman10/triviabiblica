# Trivia Bíblica

Trivia con cuatro temas (Biblia, historia del Perú, conocimiento común y banderas), de 10 preguntas cada uno, para jugar en grupo de manera individual: cada persona entra con un link o código desde su celular y el anfitrión controla el juego desde una laptop o TV.

Es una app independiente de "Noche de parejas": tiene su propia API y se publica como un proyecto aparte.

## Publicar en Vercel

Dentro de esta carpeta: `npx vercel --prod`.

El proyecto `trivia-biblica` usa la misma base de datos Upstash for Redis que "Noche de parejas". Las claves llevan el prefijo `tb:`, así que las salas no se mezclan, pero los dos juegos comparten el límite de uso del plan.

Subir cambios a GitHub no publica nada: hay que ejecutar el comando.

Si cambias preguntas, puntaje o API, sube el número `VER` en `index.html` y en `api/room.js` (deben ser iguales). Así las páginas que quedaron abiertas se recargan solas.

## Probar en local

`npx vercel dev` (usa memoria si no hay base de datos).

## Puntaje

El primero en acertar gana 100 puntos y cada siguiente 3 menos, hasta un mínimo de 65. Las respuestas incorrectas valen 0 y no ocupan lugar. Se ajusta con `MAXP`, `STEP` y `MINP` en `index.html`.

## Cambiar las preguntas

Están en las listas `BIBLIA`, `PERU`, `COMUN` y `BANDERAS` de `index.html`: pregunta, cuatro opciones, posición de la correcta (0 a 3) y cita o dato. El anfitrión elige cuál jugar en la sala. Salen en ese orden.

Las banderas están en `flags/` y vienen de [flag-icons](https://github.com/lipis/flag-icons) (licencia MIT).
