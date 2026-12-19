// test-provision-atestado.mjs — o `provision` confere o atestado Sigstore quando o MANIFEST EMBARCADO no kit traz política para o motor.
//
// O que precisa ser verdade:
//   • com política embarcada, o atestado válido instala sem o .sig, e a hora do Rekor e `attested` saem no retorno, no log e no `ensure --json`;
//   • a política vem do manifest embarcado, nunca do registry: registry sem política recusa, registry com política mais frouxa é ignorado,
//     e política só no registry (embarcado sem ela) não muda nada: o motor segue pela chave Ed25519;
//   • tudo o que não prova a origem é recusa sem cair para a chave: API sem atestado, repositório, workflow ou ref de outro, sujeito de outro digest;
//   • a chave fixada pelo consumidor segue valendo, e o motor sem política segue como antes;
//   • o atestado que conferiu fica no trust.json do motor (repositório, workflow, ref e hora do Rekor); sem atestado nada é gravado e a de uma instalação anterior sai.
// Hermético: HOME isolado, PKI sintética, API de atestados e downloads de memória, o CLI roda numa cópia do kit com rede falsa.
//
//   node tests/test-provision-atestado.mjs
import "./_tmp.mjs";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ID, T0, atestado, novaPki, sha256hex } from "./_sigstore-sintetico.mjs";

const RUN = mkdtempSync(join(tmpdir(), "ee-prov-att-"));
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: join(RUN, "trust-home") });
process.on("exit", () => rmSync(RUN, { recursive: true, force: true }));

const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { manifestErrors } = await import("../tools/schema-check.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const recusado = (name, r, motivo) => check(name, r.ok === false && motivo.test(r.reason), JSON.stringify(r).slice(0, 400));

const trustDe = (nome) => JSON.parse(readFileSync(join(RUN, "trust-home", "trust.json"), "utf8"))[nome];
const COPIA = join(RUN, "kit-provision");
cpSync(new URL("../kit", import.meta.url), join(COPIA, "kit"), { recursive: true });
const embarcadoEm = join(COPIA, "manifest.json");
const K = {
  ...(await import(pathToFileURL(join(COPIA, "kit", "provision.mjs")).href)),
  ...(await import(pathToFileURL(join(COPIA, "kit", "resolve.mjs")).href)),
  ...(await import(pathToFileURL(join(COPIA, "kit", "trust.mjs")).href)),
};

const fab = await criarRegistroFalso(RUN);
const pki = novaPki();
const POLITICA = { repositorio: "dono/repo", workflow: "atestar.yml", refs: ["refs/heads/main"] };
const ID_OK = { ...ID, repo: POLITICA.repositorio, workflow: POLITICA.workflow, ref: POLITICA.refs[0] };
const apiUrl = (repo, hex) => `https://api.github.com/repos/${repo}/attestations/sha256:${hex}`;
const bundleDe = (hex, { id = {}, ...opcoes } = {}) => {
  const { folhaDer, ...bundle } = atestado(pki, { digest: { sha256: hex }, id: { ...ID_OK, ...id }, ...opcoes });
  return { bundle };
};
const resposta = (...itens) => ({ attestations: itens });

let seq = 0;
/**
 * Roda o `provision` de um motor novo (home limpo) no registry falso. `embarcada` é a política do manifest embarcado (a cópia do kit lê o arquivo a cada
 * chamada) e `servida` a que o registry declara; `api(hex)` devolve o corpo da API de atestados (ou null para 404) e `semSig` tira o .sig da rede.
 */
async function caso({ embarcada = POLITICA, servida = embarcada, api, semSig = true, trustedKeys, publicRegistry = true, chaveEmbarcada } = {}) {
  const nome = `motor-${++seq}`;
  const { manifest, fetcher, artefatos } = fab.registry({ [nome]: "1.0.0" });
  const install = manifest.engines[0].install;
  if (servida) { install.attestation = servida; }
  writeFileSync(embarcadoEm, JSON.stringify({ engines: [{ name: nome, home: fab.homeOf(nome), install: { publicKey: chaveEmbarcada ?? install.publicKey, ...(embarcada ? { attestation: embarcada } : {}) } }] }));
  const hex = sha256hex(artefatos[nome].tgz);
  const motor = { ...(await K.resolve(nome, { manifest })).engine, publicRegistry };
  const chamadas = { api: [], sig: 0 };
  const log = [];
  const rede = async (url, ...resto) => {
    if (url.startsWith("https://api.github.com/")) {
      chamadas.api.push(url);
      const corpo = api?.(hex);
      if (!corpo) { throw Object.assign(new Error("HTTP 404"), { status: 404 }); }
      return Buffer.from(JSON.stringify(corpo));
    }
    if (url.endsWith(".sig")) { chamadas.sig++; if (semSig) { throw Object.assign(new Error("HTTP 404"), { status: 404 }); } }
    return fetcher(url, ...resto);
  };
  const r = await K.provision(motor, { fetcher: rede, log: (l) => log.push(l), sigstoreRaiz: pki.raiz, ...(trustedKeys ? { trustedKeys: trustedKeys(install.publicKey, nome) } : {}) });
  const home = fab.homeOf(nome);
  const nada = !existsSync(join(home, "bin")) && !readdirSync(home).some((f) => /\.(part|tgz)$/.test(f));
  return { r, hex, chamadas, log, nada, home, nome };
}
const valido = (hex) => resposta(bundleDe(hex));

{
  const c = await caso({ api: valido });
  check("atestado válido instala o motor sem o .sig", c.r.ok === true && c.r.installed === true && existsSync(join(c.home, "bin", `${c.nome}.mjs`)), JSON.stringify(c.r));
  check("o .sig nem é pedido quando o atestado confere", c.chamadas.sig === 0);
  check("a API consultada é a de atestados do repositório da política, pelo sha256 do artefato", c.chamadas.api.length === 1 && c.chamadas.api[0] === apiUrl(POLITICA.repositorio, c.hex), c.chamadas.api.join(" "));
  check("o retorno diz attested:true, signed:true e a hora do Rekor em ISO", c.r.attested === true && c.r.signed === true && c.r.integradoEm === T0.toISOString(), JSON.stringify(c.r));
  check("o log diz repositório, workflow, ref e hora do Rekor", c.log.some((l) => l.includes("atestado Sigstore CONFERE") && l.includes("dono/repo") && l.includes("atestar.yml") && l.includes("refs/heads/main") && l.includes(T0.toISOString())), c.log.join(" | "));
}

{
  const c = await caso({ api: valido });
  const esperado = { repositorio: "dono/repo", workflow: "atestar.yml", ref: "refs/heads/main", integradoEm: T0.toISOString() };
  check("o atestado que conferiu fica no trust.json do motor: repositório, workflow, ref e hora do Rekor", JSON.stringify(trustDe(c.nome)?.attestation) === JSON.stringify(esperado), JSON.stringify(trustDe(c.nome)));
  check("a chave gravada no primeiro contato e a maior versão seguem no mesmo registro", Boolean(trustDe(c.nome).publicKey) && trustDe(c.nome).maxVersion === "1.0.0", JSON.stringify(trustDe(c.nome)));
  const sem = await caso({ embarcada: null, servida: null, semSig: false });
  check("motor sem atestado não ganha a chave attestation no trust.json", sem.r.ok === true && !("attestation" in trustDe(sem.nome)), JSON.stringify(trustDe(sem.nome)));
  const falho = await caso({ api: () => null });
  check("atestado que falha não grava nada", falho.r.ok === false && !trustDe(falho.nome)?.attestation, JSON.stringify(trustDe(falho.nome)));
  const antigo = `motor-${seq + 1}`;
  K.updateEntry(antigo, (e) => ({ ...e, attestation: esperado }));
  const depois = await caso({ embarcada: null, servida: null, semSig: false });
  check("instalação sem atestado apaga o atestado de uma instalação anterior do mesmo motor", depois.nome === antigo && depois.r.ok === true && !("attestation" in trustDe(antigo)), JSON.stringify(trustDe(antigo)));
}

{
  const c = await caso({ api: () => null });
  recusado("API de atestados sem resposta (404) com política embarcada recusa e diz que o motor exige atestado", c.r, /exige atestado/);
  check("nada fica instalado nem baixado quando o atestado falta", c.nada);
}

{
  const c = await caso({ api: () => resposta() });
  recusado("API sem nenhum atestado na lista recusa", c.r, /nenhum atestado/);
}

{
  const c = await caso({ api: (hex) => resposta(bundleDe(hex, { id: { repo: "invasor/repo" } })) });
  recusado("atestado de outro repositório recusa", c.r, /identidade: repositório/);
  check("a recusa diz que o motor exige atestado, e nada fica instalado", /ABORT/.test(c.r.reason) && c.nada, c.r.reason);
}

{
  const c = await caso({ api: (hex) => resposta(bundleDe(hex, { id: { workflow: "outro.yml" } })) });
  recusado("atestado de outro workflow do mesmo repositório recusa", c.r, /identidade: workflow/);
}

{
  const c = await caso({ api: (hex) => resposta(bundleDe(hex, { id: { ref: "refs/heads/feature" } })) });
  recusado("atestado de outro ref recusa", c.r, /identidade: ref/);
}

{
  const c = await caso({ api: () => resposta(bundleDe(sha256hex("outro artefato"))) });
  recusado("bundle cujo sujeito é de outro digest recusa", c.r, /sujeito: nenhum subject/);
  check("nada fica instalado com o sujeito trocado", c.nada);
}

{
  const c = await caso({ api: (hex) => resposta(bundleDe(hex, { id: { repo: "invasor/repo" } }), bundleDe(hex, { id: { workflow: "outro.yml" } }), bundleDe(hex, { id: { ref: "refs/heads/feature" } })) });
  recusado("nenhum bundle conferindo: a recusa diz quantos tentou e o motivo do último", c.r, /3 atestado\(s\).*identidade: ref/s);
}

{
  const c = await caso({ api: (hex) => resposta(bundleDe(hex, { id: { repo: "invasor/repo" } }), bundleDe(hex)) });
  check("tenta cada bundle até um conferir (o primeiro ruim não derruba o segundo bom)", c.r.ok === true && c.r.attested === true, JSON.stringify(c.r));
}

{
  const c = await caso({ api: (hex) => resposta(bundleDe(hex, { id: { repo: "invasor/repo" } })), semSig: false });
  recusado("com política, atestado que falha não cai para a chave Ed25519, mesmo com o .sig válido no ar", c.r, /identidade: repositório/);
  check("o .sig nem é pedido depois da falha do atestado", c.chamadas.sig === 0);
}

{
  const c = await caso({ servida: null, api: valido });
  recusado("registry que omite a política que o embarcado exige recusa como possível comprometimento", c.r, /registry sem atestado.*possível comprometimento/s);
  check("o registry omisso não leva a nenhuma consulta de atestado nem a instalação", c.chamadas.api.length === 0 && c.nada);
}

{
  const frouxa = { repositorio: POLITICA.repositorio };
  const c = await caso({ servida: frouxa, api: (hex) => resposta(bundleDe(hex, { id: { workflow: "outro.yml", ref: "refs/heads/feature" } })) });
  recusado("registry com política mais frouxa é ignorado: vale a embarcada", c.r, /identidade: workflow/);
}

{
  const c = await caso({ servida: { repositorio: "invasor/repo" }, api: valido });
  check("registry com política de outro repositório é ignorado: o atestado do repositório embarcado confere", c.r.ok === true && c.chamadas.api[0] === apiUrl(POLITICA.repositorio, c.hex), JSON.stringify(c.r));
}

{
  const c = await caso({ embarcada: null, servida: POLITICA, semSig: false, api: valido });
  check("política só no registry (embarcado sem política) é ignorada: segue pela chave Ed25519", c.r.ok === true && c.r.signed === true && c.r.attested === undefined && c.chamadas.api.length === 0 && c.chamadas.sig === 1, JSON.stringify(c.r));
}

{
  const c = await caso({ embarcada: null, servida: null, semSig: false });
  check("motor sem política segue pela chave Ed25519 como antes", c.r.ok === true && c.r.signed === true && c.r.attested === undefined && c.log.some((l) => l.includes("assinatura Ed25519 CONFERE")), JSON.stringify(c.r));
}

{
  const c = await caso({ embarcada: null, servida: null, semSig: true });
  recusado("motor sem política continua exigindo o .sig (sem .sig recusa)", c.r, /\.sig inacessível/);
}

{
  const c = await caso({ publicRegistry: false, semSig: false, api: valido });
  check("registry próprio não recebe a política embarcada: segue pela chave", c.r.ok === true && c.r.attested === undefined && c.chamadas.api.length === 0, JSON.stringify(c.r));
}

{
  const c = await caso({ api: valido, trustedKeys: (chave, nome) => ({ [nome]: chave }) });
  check("a chave fixada pelo consumidor, igual à do registry, convive com o atestado", c.r.ok === true && c.r.attested === true, JSON.stringify(c.r));
}

{
  const c = await caso({ api: valido, trustedKeys: (_, nome) => ({ [nome]: "ab".repeat(32) }) });
  recusado("a chave fixada pelo consumidor segue valendo: chave do registry diferente da fixada recusa mesmo com atestado válido", c.r, /FIXADA/);
}

{
  const c = await caso({ api: valido, chaveEmbarcada: "ab".repeat(32) });
  recusado("chave embarcada diferente da servida pelo registry recusa mesmo com política e atestado válido, como o ensure sem política", c.r, /FIXADA/);
  check("a chave divergente recusa antes de consultar o atestado, e nada fica instalado", c.chamadas.api.length === 0 && c.chamadas.sig === 0 && c.nada, JSON.stringify(c.chamadas));
}

{
  const nomes = ["motor-ok", "motor-json"];
  const { manifest, artefatos } = fab.registry(Object.fromEntries(nomes.map((n) => [n, "1.0.0"])));
  const extras = {};
  for (const e of manifest.engines) {
    const hex = sha256hex(artefatos[e.name].tgz);
    e.install.attestation = POLITICA;
    artefatos[e.name].sig = Buffer.from("lixo: o .sig não pode ser consultado");
    extras[apiUrl(POLITICA.repositorio, hex)] = Buffer.from(JSON.stringify(valido(hex)));
  }
  const { cli } = await criarCliOffline(RUN, { manifest, artefatos, extras });
  writeFileSync(join(RUN, "kit-copiado", "kit", "sigstore-raiz.mjs"), `export const RAIZ = ${JSON.stringify(pki.raiz)};\n`);

  const texto = cli("ensure", "motor-ok");
  check("ensure diz que o atestado Sigstore foi conferido", texto.status === 0 && /atestado Sigstore conferido/.test(texto.stdout), `${texto.stdout}${texto.stderr}`.slice(0, 400));
  const json = cli("ensure", "motor-json", "--json");
  let saida = {};
  try { saida = JSON.parse(json.stdout); } catch { /* a asserção abaixo falha com o texto cru */ }
  check("ensure --json mostra attested:true e integradoEm sem mudar signed", json.status === 0 && saida.attested === true && saida.signed === true && saida.integradoEm === T0.toISOString() && saida.state === "INSTALADO", `${json.stdout}${json.stderr}`.slice(0, 400));
}

{
  const real = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  const comPolitica = (attestation) => { const m = structuredClone(real); m.engines[0].install.attestation = attestation; return manifestErrors(m); };
  check("o manifest real continua válido no schema", manifestErrors(real).length === 0, manifestErrors(real).join("; "));
  check("nenhum motor do manifest real traz política de atestado ainda", real.engines.every((e) => e.install.attestation === undefined));
  check("schema aceita a política completa", comPolitica({ ...POLITICA, emissor: "https://token.actions.githubusercontent.com" }).length === 0, comPolitica(POLITICA).join("; "));
  check("schema aceita a política sem emissor (tem default)", comPolitica({ repositorio: "dono/repo", workflow: "atestar.yml", refs: ["refs/heads/main"] }).length === 0);
  check("schema recusa política sem workflow ou sem refs", comPolitica({ repositorio: "dono/repo" }).some((e) => /falta "(workflow|refs)"/.test(e)));
  check("schema recusa política sem repositório", comPolitica({ workflow: "atestar.yml" }).some((e) => /falta "repositorio"/.test(e)));
  check("schema recusa repositório que não é dono/repo", comPolitica({ repositorio: "dono" }).length > 0);
  check("schema recusa campo desconhecido na política", comPolitica({ repositorio: "dono/repo", extra: 1 }).some((e) => /campo desconhecido "extra"/.test(e)));
  check("schema recusa lista de refs vazia", comPolitica({ repositorio: "dono/repo", refs: [] }).length > 0);
}

console.log("\n== motor sem chave no registry público ==");
{
  const [dentro, fora] = [`motor-${++seq}`, `motor-${++seq}`];
  const { manifest, fetcher } = fab.registry({ [dentro]: "1.0.0", [fora]: "1.0.0" });
  for (const e of manifest.engines) { delete e.install.publicKey; delete e.install.signatureRequired; }
  const instalar = async (nome, embarcados) => {
    writeFileSync(embarcadoEm, JSON.stringify({ engines: embarcados }));
    return K.provision({ ...(await K.resolve(nome, { manifest })).engine, publicRegistry: true }, { fetcher });
  };
  const noPacote = await instalar(dentro, [{ name: dentro, home: fab.homeOf(dentro), install: {} }]);
  check("motor do manifest embarcado, sem chave nem no registry: segue instalando só com o sha256 (signed:false)", noPacote.ok === true && noPacote.signed === false, JSON.stringify(noPacote));
  const foraDoPacote = await instalar(fora, []);
  recusado("motor fora do manifest embarcado, sem chave no registry e sem trustedKeys: recusa em vez de instalar só com o sha256", foraDoPacote, /não está no manifest embarcado.*o registry também não declara publicKey/);
  check("nada fica instalado do motor recusado", !existsSync(join(fab.homeOf(fora), "bin")));
}

console.log("\n== o plano do fetch --dry-run não confere o atestado ==");
{
  const nome = `motor-${++seq}`;
  const { manifest } = fab.registry({ [nome]: "1.0.0" });
  const { install } = manifest.engines[0];
  install.attestation = POLITICA;
  writeFileSync(embarcadoEm, JSON.stringify({ engines: [{ name: nome, home: fab.homeOf(nome), install: { publicKey: install.publicKey, attestation: POLITICA } }] }));
  const rede = [];
  const motor = { ...(await K.resolve(nome, { manifest })).engine, publicRegistry: true };
  const plano = await K.verifyAuthenticity(motor, null, { plano: true, fetcher: async (url) => { rede.push(url); throw new Error("sem rede"); }, log: () => {} });
  check("com política de atestado e sem atestado nenhum na API, o plano passa sem consultar a rede: o atestado só é conferido no fetch real", plano.ok === true && rede.length === 0, JSON.stringify({ plano, rede }));
}

console.log("\n== a volta de versão e a cadeia vazia ==");
{
  const { noteAttestation, recordSwap, readTrust } = await import("../kit/trust.mjs");
  noteAttestation("motor-volta", { repositorio: "dono/repo", workflow: "atestar.yml", ref: "refs/tags/v2", integradoEm: "2026-12-01T00:00:00.000Z" });
  check("o atestado gravado fica enquanto a versão atestada é a instalada", readTrust()["motor-volta"]?.attestation?.ref === "refs/tags/v2");
  recordSwap("motor-volta", "2.0.0", "1.0.0", "rollback");
  check("a volta de versão apaga o atestado da versão que não ficou", readTrust()["motor-volta"]?.attestation === undefined, JSON.stringify(readTrust()["motor-volta"]));

  const { verificarAtestado } = await import("../kit/sigstore.mjs");
  const pki = novaPki();
  const bruto = atestado(pki, { digestHex: sha256hex(Buffer.from("x")) });
  const raizVazia = { ...pki.raiz, fulcio: pki.raiz.fulcio.map((ca) => ({ ...ca, cadeia: [] })) };
  const r = verificarAtestado({ bundle: bruto.bundle ?? bruto, digestHex: sha256hex(Buffer.from("x")), politica: { emissor: ID.emissor, repositorio: ID.repositorio, workflow: ID.workflow, refs: [ID.ref] }, raiz: raizVazia, agora: new Date(T0) });
  check("raiz com cadeia vazia não aceita certificado nenhum", r.ok === false, JSON.stringify(r));
}

console.log(failures ? `\n${failures} FALHA(S)` : "\nTUDO VERDE");
process.exit(failures ? 1 : 0);
