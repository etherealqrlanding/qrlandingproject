---
name: probar-emails
description: Revisar o modificar los emails transaccionales (cliente, vendedor, admin) sin mandarle nada a destinatarios reales, usando TEST_EMAIL_OVERRIDE y el modo dry-run. Usar al tocar api/src/services/email.ts, voucherPdf.ts o cualquier texto o diseño de email.
---

# Probar emails

Todos los emails salen de `api/src/services/email.ts`, por SMTP si está configurado o por Resend
si no. Hay dos modos de prueba, y ninguno funciona en producción:

- `TEST_EMAIL_OVERRIDE=<mail>`: redirige **todos** los destinatarios a ese mail y le agrega al
  asunto el prefijo `[MAIL TESTING - …]`.
- `TEST_EMAIL_DRY_RUN=true` (junto con el override): no manda nada. Guarda cada email como `.html`
  en `api/tmp-test-emails/`, que está gitignoreado, y arma un `index.html` para revisarlos.

## Pasos

1. Postgres local levantado y con datos (`npm run db:up`, migraciones y seed). El script usa
   órdenes que ya existen en la base: si está vacía, primero creá una orden de prueba en local.
2. Generá todos los emails en dry-run. Así no se gasta cuota ni sale nada por red:
   ```bash
   cd api && TEST_EMAIL_OVERRIDE=dev@example.com TEST_EMAIL_DRY_RUN=true npm run send:test-emails
   ```
3. Abrí `api/tmp-test-emails/index.html` y revisá cada etapa:
   - pago, efectivo, cobro, reembolso, cancelación
   - invitación al portal y PIN del vendedor
4. Para ver el email en un cliente real (Gmail o mobile), sacá `TEST_EMAIL_DRY_RUN` y poné **tu**
   mail en `TEST_EMAIL_OVERRIDE`. Nunca dejes vacío el override: sin él, el script se niega a
   correr, y está bien que así sea.
5. Si cambiaste el voucher, abrí el PDF desde el link del email (lo sirve la API usando
   `API_PUBLIC_URL`).

## Reglas

- Hoy los emails no tienen i18n: los textos están escritos directo en `email.ts`. Si se agrega
  soporte de idioma, documentalo acá.
- No metas datos reales de clientes en capturas ni en PRs.
- Si agregás un email nuevo, sumalo a `src/scripts/send-test-emails.ts` para que entre en la
  revisión completa.
