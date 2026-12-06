import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// El typecheck no valida SQL y los escenarios dependen del dólar del momento (con un dólar redondo el monto no tiene centavos y
// el bug no se ve). Este test fija la regla: en el UPDATE del reintegro, los montos que se suman a una columna numeric llevan
// ::numeric. Sin él Postgres infiere ENTERO (por el 0 del COALESCE) y un reintegro con centavos falla al guardarse DESPUÉS de
// que la pasarela ya devolvió la plata.
test('el UPDATE del reintegro castea a numeric los montos que suma', () => {
  const src = readFileSync(new URL('../src/routes/admin/orders.ts', import.meta.url), 'utf8');
  assert.match(src, /refunded_amount_usd = refunded_amount_usd \+ COALESCE\(\$6::numeric, 0\)/);
  assert.match(src, /refunded_amount_ars = refunded_amount_ars \+ COALESCE\(\$7::numeric, 0\)/);
  assert.doesNotMatch(src, /COALESCE\(\$[0-9]+, 0\)/, 'ningún COALESCE($n, 0) sin cast: se infiere entero');
});
