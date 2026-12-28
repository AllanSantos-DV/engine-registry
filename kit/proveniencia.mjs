// engine-kit/proveniencia.mjs — `engine-kit doctor --proveniencia`: a procedência npm do próprio kit, conferida pelo verificador Sigstore do kit.
import {buscarVisivel} from "./busca.mjs";
import {verificarAtestado} from "./sigstore.mjs";
import {RAIZ} from "./sigstore-raiz.mjs";
import {atestadoTexto} from "./diagnose.mjs";
import {ownVersion} from "./update.mjs";

const NPM = "https://registry.npmjs.org";
const SLSA = "https://slsa.dev/provenance/v1";

/** `dist` do documento da versão: o sha512 do tarball publicado e se o npm guarda atestado dele. */
function publicado(texto) {
  const {integrity, attestations} = JSON.parse(texto).dist ?? {}, sha512 = /^sha512-([A-Za-z0-9+/]+=*)$/.exec(integrity)?.[1];
  if (!sha512) throw new Error("documento da versão sem dist.integrity sha512");
  return {digestHex: Buffer.from(sha512, "base64").toString("hex"), atestada: Boolean(attestations)};
}

/**
 * Confere que o tarball publicado de `engine-kit@<version>` foi construído pelo workflow de publicação do engine-registry. Não confere os arquivos instalados. Nunca lança.
 * Só o bundle que verifica vai para a cópia em disco, e a cópia é reconferida a cada leitura.
 * @param {{version?:string, log?:Function}=} opts `version` default a deste kit.
 * @returns {Promise<{ok:true, text:string} | {ok:false, reason:string}>}
 */
export async function provenienciaCommand({version, log} = {}) {
  try {
    version ??= ownVersion();
    const pacote = `engine-kit@${version}`;
    const buscar = (url, recurso, validar) => buscarVisivel(url, {recurso, proximoPasso: "rode de novo com a rede no ar", emUso: true, imutavel: true, validar, ...(log && {log})});
    const doc = await buscar(`${NPM}/engine-kit/${version}`, `metadados do ${pacote}`, publicado);
    if (!doc.ok) return {ok: false, reason: doc.reason.includes(": HTTP 404 ") ? `${pacote} não está publicado no npm (HTTP 404): não há atestado a conferir` : doc.reason};
    if (!doc.dados.atestada) return {ok: false, reason: `${pacote} não tem atestado de procedência no npm: não há o que conferir`};

    let recusa;
    const conferido = (texto) => {
      const bundle = JSON.parse(texto).attestations?.find((a) => a.predicateType === SLSA)?.bundle;
      const v = bundle ? verificarAtestado({bundle, digestHex: doc.dados.digestHex, raiz: RAIZ, politica: {
        emissor: "https://token.actions.githubusercontent.com", repositorio: "AllanSantos-DV/engine-registry", workflow: "publish.yml", refs: [`refs/tags/engine-kit-v${version}`],
      }}) : {ok: false, reason: "a resposta não traz o bundle de procedência SLSA"};
      if (!v.ok) {recusa = v.reason; throw new Error(v.reason);}
      return v;
    };
    const atestado = await buscar(`${NPM}/-/npm/v1/attestations/${pacote}`, `atestado do ${pacote}`, conferido);
    if (!atestado.ok) return {ok: false, reason: recusa ? `o atestado do ${pacote} NÃO verifica: ${recusa}` : atestado.reason};
    const {identidade, integradoEm} = atestado.dados;
    return {ok: true, text: `o tarball publicado de ${pacote} foi construído por este workflow: ${atestadoTexto({...identidade, integradoEm: integradoEm.toISOString()})}, commit ${identidade.sha}.\nIsso não confere os arquivos instalados nesta máquina.`};
  } catch (e) {return {ok: false, reason: e.message};}
}
