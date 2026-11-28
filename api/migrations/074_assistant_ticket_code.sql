-- ─────────────────────────────────────────────────────────────────────────────
-- Identificador de cada reporte cargado en Trello (ej. "BUG-12"), para que el admin y los devs hablen
-- del mismo. El número es el que Trello le da a la tarjeta dentro del tablero.
--
-- Columna nueva y vacía en assistant_tickets: las cargas anteriores quedan sin identificador.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE assistant_tickets ADD COLUMN IF NOT EXISTS code TEXT;
