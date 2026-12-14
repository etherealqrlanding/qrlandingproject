// Copia las fotos, el logo y el video de cada casa desde PROD hacia la base/Storage donde apunta este
// proceso (pensado para develop: `sh .claude/scripts/sembrar-develop.sh imagenes`).
//
// Por qué así: develop se carga con el catálogo del repo (import-houses), que no trae imágenes. Las
// tomamos de la API PÚBLICA de prod (lo mismo que ve cualquier visitante), así no se toca la base de
// prod. Se suben al Storage propio para que develop no dependa de prod si allá se borra una imagen.
//
// Idempotente: reemplaza el set de imágenes de cada casa (mismo criterio que import-house-images.ts).
//
// En la compu: `npm --workspace api run copy:prod-images -- --enlazar`. El inicio de sesión simulado
// (dev:auth) no tiene Storage, así que no se sube nada: la base local guarda las URLs públicas de prod
// tal cual. Solo se aceptan con una base local.
import { pool } from '../db.js';
import { config } from '../config.js';
import { supabaseAdmin } from '../services/supabase.js';

const PROD_REF = 'bpymiyknouduzhqlheco';
const PROD_API = (process.env.PROD_PUBLIC_API_URL ?? 'https://ethereal-api-dsk7.onrender.com').replace(/\/$/, '');
const BUCKET = 'product-images';
const ENLAZAR = process.argv.includes('--enlazar');

type ProdImage = { url: string; alt_text: string | null; is_hero: boolean; display_order: number };
type ProdProduct = { slug: string; name?: string; logo_url?: string | null; video_url?: string | null; images?: ProdImage[] };

async function getJson(path: string): Promise<unknown> {
  const r = await fetch(`${PROD_API}${path}`, { signal: AbortSignal.timeout(90_000) });
  if (!r.ok) throw new Error(`GET ${path} → ${r.status}`);
  return r.json();
}
const unwrap = (j: unknown): unknown => (j && typeof j === 'object' && 'data' in j ? (j as { data: unknown }).data : j);

// Copia un archivo público de prod al bucket de destino, en la misma ruta. Devuelve la URL nueva.
async function copyFile(srcUrl: string): Promise<string> {
  if (ENLAZAR) return srcUrl;
  const m = srcUrl.match(/\/storage\/v1\/object\/public\/[^/]+\/(.+)$/);
  if (!m) return srcUrl; // no es de Storage (ej. URL externa): se deja igual
  const path = decodeURIComponent(m[1]);
  const r = await fetch(srcUrl, { signal: AbortSignal.timeout(90_000) });
  if (!r.ok) throw new Error(`descarga ${path} → ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  const { error } = await supabaseAdmin.storage
    .from(BUCKET)
    .upload(path, buf, { contentType: r.headers.get('content-type') ?? 'image/jpeg', upsert: true });
  if (error) throw error;
  return supabaseAdmin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

// Misma config que el bucket del panel de admin (routes/admin/index.ts): incluye svg para logos.
async function ensureBucket() {
  const bucketConfig = {
    public: true,
    fileSizeLimit: '8MB',
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/svg+xml'],
  };
  const { data, error } = await supabaseAdmin.storage.listBuckets();
  if (error) throw error;
  if (!data.some((b) => b.name === BUCKET)) {
    const { error: e } = await supabaseAdmin.storage.createBucket(BUCKET, bucketConfig);
    if (e && !e.message.includes('already exists')) throw e;
  } else {
    const { error: e } = await supabaseAdmin.storage.updateBucket(BUCKET, bucketConfig);
    if (e) throw e;
  }
}

async function main() {
  if (config.SUPABASE_URL.includes(PROD_REF) || config.DATABASE_URL.includes(PROD_REF)) {
    throw new Error('El destino es el proyecto de PRODUCCIÓN: este script solo escribe en develop/local.');
  }
  if (ENLAZAR) {
    const host = new URL(config.DATABASE_URL).hostname;
    if (!['localhost', '127.0.0.1'].includes(host)) throw new Error('--enlazar es solo para la base local.');
  } else {
    await ensureBucket();
  }

  const list = unwrap(await getJson('/api/products')) as ProdProduct[] | { products: ProdProduct[] };
  const slugs = (Array.isArray(list) ? list : list.products).map((p) => p.slug);
  console.log(`▶ ${slugs.length} casas en prod`);

  for (const slug of slugs) {
    const { rows } = await pool.query<{ id: number; name: string }>('SELECT id, name FROM products WHERE slug = $1', [slug]);
    if (!rows[0]) { console.log(`  · ${slug}: no existe en destino, salteo`); continue; }
    const product = unwrap(await getJson(`/api/products/${encodeURIComponent(slug)}`)) as ProdProduct;

    const images = [...(product.images ?? [])].sort((a, b) => a.display_order - b.display_order);
    const copied: ProdImage[] = [];
    for (const img of images) copied.push({ ...img, url: await copyFile(img.url) });
    const logo = product.logo_url ? await copyFile(product.logo_url) : null;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM product_images WHERE product_id = $1', [rows[0].id]);
      for (const img of copied) {
        await client.query(
          'INSERT INTO product_images (product_id, url, alt_text, is_hero, display_order) VALUES ($1, $2, $3, $4, $5)',
          [rows[0].id, img.url, img.alt_text, img.is_hero, img.display_order],
        );
      }
      await client.query(
        'UPDATE products SET logo_url = COALESCE($2, logo_url), video_url = COALESCE($3, video_url) WHERE id = $1',
        [rows[0].id, logo, product.video_url ?? null],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    console.log(`  ✓ ${rows[0].name}: ${copied.length} fotos${logo ? ' + logo' : ''}${product.video_url ? ' + video' : ''}`);
  }
  console.log(ENLAZAR ? '✅ Imágenes enlazadas (URLs públicas de prod).' : '✅ Imágenes copiadas.');
}

main()
  .catch((err) => { console.error('Falló la copia:', err instanceof Error ? err.message : err); process.exit(1); })
  .finally(() => pool.end());
