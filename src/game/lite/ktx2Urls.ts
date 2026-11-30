/** The id of the page's block mapping each texture decoder file to its address, as the build wrote it. */
export const KTX2_URLS_ID = "engine-ktx2-urls";

/** The bare names of the texture decoder's ten files. */
export const KTX2_FILES = [
  "babylon.ktx2Decoder.js",
  "msc_basis_transcoder.js",
  "msc_basis_transcoder.wasm",
  "uastc_astc.wasm",
  "uastc_bc7.wasm",
  "uastc_r8_unorm.wasm",
  "uastc_rg8_unorm.wasm",
  "uastc_rgba8_srgb_v2.wasm",
  "uastc_rgba8_unorm_v2.wasm",
  "zstddec.wasm",
] as const;

/**
 * The address of each of the texture decoder's files, by bare name: the page's own where the build hashed
 * the files and named them in a block of JSON, and `<base>libs/ktx2/<name>` for a name the page does not
 * give (no block, a bad block, a development server).
 */
export function ktx2Urls(doc: Pick<Document, "getElementById">, base: string): Record<string, string> {
  let named: Record<string, unknown> = {};
  try {
    const text = doc.getElementById(KTX2_URLS_ID)?.textContent;
    const parsed: unknown = text === null || text === undefined || text === "" ? null : JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) named = parsed as Record<string, unknown>;
  } catch {
    named = {};
  }
  const urls: Record<string, string> = {};
  for (const file of KTX2_FILES) {
    const url = named[file];
    urls[file] = typeof url === "string" && url !== "" ? url : `${base}libs/ktx2/${file}`;
  }
  return urls;
}
