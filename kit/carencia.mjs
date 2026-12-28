// engine-kit/carencia.mjs — a carência de release: a atualização automática espera N horas desde a publicação antes de trocar a versão instalada.
import {fill} from "./resolve.mjs";
import {cmpVer, rollbackReason} from "./trust.mjs";
import {buscarVisivel} from "./busca.mjs";

const ENV = "ENGINE_KIT_UPDATE_DELAY_HORAS";

/** Horas pedidas em `ENGINE_KIT_UPDATE_DELAY_HORAS` (ausente ou 0 = sem carência); lança no valor que não é um número maior ou igual a zero. */
export function horasDeCarencia(env = process.env) {
  const valor = env[ENV]?.trim() ?? "";
  if (valor && !/^\d+(\.\d+)?$/.test(valor)) throw new Error(`${ENV}="${valor}" inválido: use um número de horas (0 desliga)`);
  return Number(valor);
}

function publicadaEm(texto) {
  const quando = Date.parse(JSON.parse(texto).published_at);
  if (!Number.isFinite(quando)) throw new Error("release sem published_at");
  return quando;
}

/**
 * Por que a atualização automática deixa a `installed` por ora; undefined quando a carência não se aplica ou já venceu. Sem a data da release, fica: nunca instala às cegas.
 * Só chame no caminho automático (sem versão pedida, pin nem quarentena). Lança só no valor inválido da variável.
 * @param {string} name motor.
 * @param {object} engine descritor resolvido, com a versão do registry.
 * @param {string|null} installed versão instalada.
 * @param {{log?:Function, soDisco?:boolean}=} opts `soDisco` não vai à rede: sem a data já em disco, fica.
 * @returns {Promise<string|undefined>}
 */
export async function motivoDeCarencia(name, engine, installed, {log, soDisco} = {}) {
  const horas = horasDeCarencia();
  if (!horas || !installed || cmpVer(installed, engine.version) >= 0 || engine.runtime?.updatePath || ["self-managed", "pending-release"].includes(engine.status)) return;
  try {
    if (rollbackReason(name, engine.version)) return;
    const {repo, tag} = engine.install, release = fill(tag, {version: engine.version, platform: process.platform, arch: process.arch});
    const r = await buscarVisivel(`https://api.github.com/repos/${repo}/releases/tags/${release}`, {
      recurso: `data da release ${name} v${engine.version}`, proximoPasso: `engine-kit ensure ${name} --version ${engine.version} instala de propósito`,
      emUso: true, imutavel: true, soDisco, validar: publicadaEm, ...(log && {log}),
    });
    if (!r.ok) return `${r.reason}; fica v${installed} (${ENV})`;
    const libera = r.dados + horas * 3_600_000;
    return Date.now() < libera ? `em carência de ${horas} h (${ENV}): fica v${installed} até ${new Date(libera).toISOString()}` : undefined;
  } catch (e) {return `data da release v${engine.version} indisponível (${e.message}); fica v${installed} (${ENV})`;}
}
