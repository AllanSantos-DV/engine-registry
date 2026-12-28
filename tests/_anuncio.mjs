// tests/_anuncio.mjs — espera por evento (fs.watch) o arquivo que um daemon falso grava, em vez de sondá-lo num laço de sleeps.
import { existsSync, mkdirSync, readFileSync, watch } from "node:fs";
import { dirname, join } from "node:path";

/** O texto do arquivo, ou `""` se não existe ou não abre. */
export const lerTexto = (arquivo) => { try { return readFileSync(arquivo, "utf8"); } catch { return ""; } };

/** `true` se o texto é um JSON inteiro. */
export const jsonInteiro = (t) => { try { JSON.parse(t); return true; } catch { return false; } };

/** O anúncio de `<home>/run/daemon.json`, ou `null` se ainda não existe ou está pela metade. */
export const lerAnuncio = (home) => { try { return JSON.parse(lerTexto(join(home, "run", "daemon.json"))); } catch { return null; } };

/**
 * Resolve quando o arquivo existe e o texto dele satisfaz `serve`; rejeita em `tetoMs`, que só impede o teste de pendurar e nunca decide o veredito.
 * A pasta do arquivo é criada aqui para o `fs.watch` ter o que observar antes de o daemon gravar.
 * Serve a arquivo gravado e fechado de uma vez: no Windows o aviso de mudança de um arquivo que outro processo mantém aberto e só anexa (um log) chega quando o processo fecha o arquivo, tarde demais.
 * @param {string} arquivo
 * @param {(texto:string)=>boolean} [serve]
 * @param {number} [tetoMs]
 * @returns {Promise<string>} o texto que satisfez `serve`.
 */
export function esperarArquivo(arquivo, serve = () => true, tetoMs = 120000) {
  mkdirSync(dirname(arquivo), { recursive: true });
  return new Promise((ok, no) => {
    const confere = () => { if (!existsSync(arquivo)) { return; } const t = lerTexto(arquivo); if (serve(t)) { fim(); ok(t); } };
    const w = watch(dirname(arquivo), confere);
    const teto = setTimeout(() => { fim(); no(new Error(`${arquivo} não chegou em ${tetoMs}ms`)); }, tetoMs);
    const fim = () => { clearTimeout(teto); w.close(); };
    confere();
  });
}

/** Resolve com o anúncio de `home` quando ele satisfaz `serve` (por padrão, existe e é JSON inteiro). */
export const esperarAnuncio = async (home, serve = () => true, tetoMs) => {
  let anuncio = null;
  await esperarArquivo(join(home, "run", "daemon.json"), (t) => { try { anuncio = JSON.parse(t); } catch { return false; } return serve(anuncio); }, tetoMs);
  return anuncio;
};
