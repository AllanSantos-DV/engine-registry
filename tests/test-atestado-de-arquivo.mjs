// test-atestado-de-arquivo.mjs — o motor atestado instala de disco conferindo offline o bundle Sigstore gravado ao lado do artefato.
//
// O que precisa ser verdade:
//   • `fetch --com-assinaturas` grava `<artefato>.sigstore.json` com o bundle que conferiu, e nenhum `.sig`;
//   • `ensure --de-arquivo` (bundle ao lado ou `--atestado`) e `import --de-pasta` instalam com a política do manifest embarcado, sem consultar a API;
//   • sem bundle a recusa é a de sempre; artefato adulterado, bundle de outro artefato ou de outro workflow são recusados;
//   • `--atestado` inexistente ou para motor sem política é erro explícito.
// Hermético: cópia do kit com o manifest e a raiz Sigstore do teste, fetch trocado em memória, casa isolada.
//
//   node tests/test-atestado-de-arquivo.mjs
import "./_casa-isolada.mjs";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ID, atestado, novaPki, sha256hex } from "./_sigstore-sintetico.mjs";

process.env.ENGINE_KIT_NO_NOTIFY = "1";
const RUN = process.env.HOME;
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const fab = await criarRegistroFalso(RUN);
const pki = novaPki();
const POLITICA = { repositorio: "dono/repo", workflow: "atestar.yml", refs: ["refs/heads/main"] };

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };

const NOMES = ["att-fetch", "att-lado", "att-flag", "att-nada", "att-mal", "att-plano", "att-pasta", "att-cli", "sem-politica"];
const reg = fab.registry(Object.fromEntries(NOMES.map((n) => [n, "2.0.0"])));
for (const e of reg.manifest.engines) { if (e.name !== "sem-politica") { e.install.attestation = POLITICA; } }

const bundleDe = (bytes, id = {}) => {
  const { folhaDer, ...bundle } = atestado(pki, { digest: { sha256: sha256hex(bytes) }, id: { ...ID, repo: POLITICA.repositorio, workflow: POLITICA.workflow, ref: POLITICA.refs[0], ...id } });
  return bundle;
};
const apiUrl = (nome) => `https://api.github.com/repos/${POLITICA.repositorio}/attestations/sha256:${sha256hex(reg.artefatos[nome].tgz)}`;
const bons = Object.fromEntries(NOMES.map((n) => [n, bundleDe(reg.artefatos[n].tgz)]));
const extras = Object.fromEntries(NOMES.map((n) => [apiUrl(n), Buffer.from(JSON.stringify({ attestations: [{ bundle: bundleDe(reg.artefatos[n].tgz, { workflow: "outro.yml" }) }, { bundle: bons[n] }] }))]));

const { cli } = await criarCliOffline(RUN, { manifest: reg.manifest, artefatos: reg.artefatos, extras });
const COPIA = join(RUN, "kit-copiado", "kit");
writeFileSync(join(COPIA, "sigstore-raiz.mjs"), `export const RAIZ = ${JSON.stringify(pki.raiz)};\n`);
const doKit = (m) => import(pathToFileURL(join(COPIA, m)).href);
const { ensureDeArquivo, fetcherDeArquivo } = await doKit("ensure.mjs");
const { fetchCommand } = await doKit("fetch.mjs");
const { importCommand } = await doKit("export-import.mjs");
const { planoDeArquivo } = await doKit("de-arquivo.mjs");
const { DEFAULT_REGISTRY_URL } = await doKit("resolve.mjs");

const chamadas = [];
let online = false;
globalThis.fetch = async (url) => {
  const u = String(url);
  chamadas.push(u);
  if (u === DEFAULT_REGISTRY_URL) { return new Response(JSON.stringify(reg.manifest)); }
  if (!online) { throw new Error(`sem rede no teste: ${u}`); }
  if (u in extras) { return new Response(extras[u]); }
  try { return new Response(await reg.fetcher(u)); } catch { return new Response("nao encontrado", { status: 404 }); }
};
const semRede = () => chamadas.every((u) => u === DEFAULT_REGISTRY_URL);
const instalado = (n) => fab.instalado(n);

/** Os assets da release numa pasta nova; `bundle` null não grava o `.sigstore.json`. */
let seq = 0;
const gravar = (nome, { tgz = reg.artefatos[nome].tgz, bundle = bons[nome] } = {}) => {
  const dir = join(RUN, `release-${++seq}`);
  mkdirSync(dir, { recursive: true });
  const arq = join(dir, `${nome}.tgz`);
  writeFileSync(arq, tgz);
  writeFileSync(`${arq}.sha256`, `${sha256hex(tgz)}  ${nome}.tgz\n`);
  if (bundle) { writeFileSync(`${arq}.sigstore.json`, JSON.stringify(bundle)); }
  return arq;
};
const recusaSemBundle = (n) => `${n}: motor atestado não instala de arquivo: o atestado vem da API do GitHub (dono/repo), não do arquivo → rode ensure sem --de-arquivo, ou entregue o bundle com --atestado <arquivo>.sigstore.json (o fetch --com-assinaturas o grava)`;

console.log("== fetch --com-assinaturas grava o bundle que conferiu ==");
const espelho = join(RUN, "espelho");
{
  online = true;
  const r = await fetchCommand("att-fetch", { destDir: espelho, comAssinaturas: true });
  const nomes = readdirSync(espelho).sort();
  check("grava .tgz, .sha256 e .sigstore.json, sem .sig", r.ok === true && nomes.join() === "att-fetch.tgz,att-fetch.tgz.sha256,att-fetch.tgz.sigstore.json", `${JSON.stringify(r)} ${nomes}`);
  const gravado = existsSync(join(espelho, "att-fetch.tgz.sigstore.json")) && readFileSync(join(espelho, "att-fetch.tgz.sigstore.json"), "utf8");
  check("o bundle gravado é o que passou na política, não o primeiro da lista", gravado && JSON.stringify(JSON.parse(gravado)) === JSON.stringify(bons["att-fetch"]));
  check("o retorno lista o sidecar sigstore", r.files?.some((f) => f.sidecar === "sigstore"), JSON.stringify(r.files));
  await fetchCommand("att-pasta", { destDir: espelho, comAssinaturas: true });
  online = false;
}

console.log("\n== ensure --de-arquivo confere offline ==");
{
  chamadas.length = 0;
  const r = await ensureDeArquivo("att-fetch", join(espelho, "att-fetch.tgz"));
  check("bundle ao lado: instala atestado, sem consultar a API nem baixar", r.ok === true && r.attested === true && instalado("att-fetch") === "2.0.0" && semRede(), `${JSON.stringify(r)} ${chamadas}`);

  const arq = gravar("att-flag", { bundle: null });
  const fora = join(RUN, "bundle-solto.json");
  writeFileSync(fora, JSON.stringify(bons["att-flag"]));
  const f = await ensureDeArquivo("att-flag", arq, { atestado: fora });
  check("--atestado aponta o bundle em outro lugar", f.ok === true && f.attested === true && instalado("att-flag") === "2.0.0", JSON.stringify(f));

  const s = await ensureDeArquivo("att-nada", gravar("att-nada", { bundle: null }));
  check("sem bundle: recusa dizendo os dois caminhos", s.ok === false && s.reason === recusaSemBundle("att-nada") && instalado("att-nada") === null, JSON.stringify(s));
  const n = await ensureDeArquivo("att-nada", gravar("att-nada"), { atestado: join(RUN, "nao-existe.json") });
  check("--atestado inexistente: erro com o caminho, mesmo havendo o bundle ao lado", n.ok === false && /^--atestado: .*nao-existe\.json não existe$/.test(n.reason), JSON.stringify(n));
  const p = await ensureDeArquivo("sem-politica", gravar("sem-politica"), { atestado: fora });
  check("--atestado em motor sem política: erro explícito, nada instalado", p.ok === false && /--atestado não se aplica/.test(p.reason) && instalado("sem-politica") === null, JSON.stringify(p));
}

console.log("\n== fail-closed ==");
{
  const adulterado = Buffer.from(reg.artefatos["att-mal"].tgz);
  adulterado[adulterado.length - 1] ^= 0xff;
  const recusado = (nome, r, motivo) => check(nome, r.ok === false && motivo.test(r.reason) && instalado("att-mal") === null, JSON.stringify(r));
  recusado("artefato adulterado com o .sha256 refeito: o sujeito do bundle não bate", await ensureDeArquivo("att-mal", gravar("att-mal", { tgz: adulterado })), /sujeito/);
  recusado("bundle de outro artefato", await ensureDeArquivo("att-mal", gravar("att-mal", { bundle: bons["att-nada"] })), /sujeito/);
  recusado("bundle de outro workflow", await ensureDeArquivo("att-mal", gravar("att-mal", { bundle: bundleDe(reg.artefatos["att-mal"].tgz, { workflow: "outro.yml" }) })), /identidade/);
  const lixo = gravar("att-mal", { bundle: null });
  writeFileSync(`${lixo}.sigstore.json`, "isto não é json");
  recusado("bundle ilegível", await ensureDeArquivo("att-mal", lixo), /att-mal\.tgz\.sigstore\.json/);
}

console.log("\n== dry-run confere o bundle ==");
{
  const bom = await planoDeArquivo("att-plano", fetcherDeArquivo(gravar("att-plano")));
  check("plano instalar com o artefato conferido, nada instalado", bom.ok === true && bom.plan === "instalar" && bom.conferido === true && instalado("att-plano") === null, JSON.stringify(bom));
  const ruim = await planoDeArquivo("att-plano", fetcherDeArquivo(gravar("att-plano", { bundle: bons["att-nada"] })));
  check("bundle de outro artefato: o plano recusa", ruim.ok === false && /sujeito/.test(ruim.reason), JSON.stringify(ruim));
}

console.log("\n== import --de-pasta ==");
{
  const doc = join(RUN, "ambiente.json");
  writeFileSync(doc, JSON.stringify({ formato: 1, kit: "0.2.23", engines: [{ name: "att-pasta", version: "2.0.0" }] }));
  const vazio = join(RUN, "espelho-sem-bundle");
  mkdirSync(vazio);
  for (const f of ["att-pasta.tgz", "att-pasta.tgz.sha256"]) { copyFileSync(join(espelho, f), join(vazio, f)); }
  const s = await importCommand(doc, { dePasta: vazio });
  check("pasta sem bundle: a mesma recusa", s.ok === false && s.engines[0][1].reason === recusaSemBundle("att-pasta"), JSON.stringify(s));
  chamadas.length = 0;
  const d = await importCommand(doc, { dePasta: espelho, dryRun: true });
  check("--dry-run da pasta com bundle: conferido", d.ok === true && d.engines[0][1].conferido === true && instalado("att-pasta") === null, JSON.stringify(d));
  const r = await importCommand(doc, { dePasta: espelho });
  check("instala da pasta, atestado, sem nenhuma chamada de rede", r.ok === true && r.engines[0][1].attested === true && instalado("att-pasta") === "2.0.0" && chamadas.length === 0, `${JSON.stringify(r)} ${chamadas}`);
}

console.log("\n== CLI ==");
{
  const arq = gravar("att-cli", { bundle: null });
  const fora = join(RUN, "bundle-cli.json");
  writeFileSync(fora, JSON.stringify(bons["att-cli"]));
  const solto = cli("ensure", "att-cli", "--atestado", fora);
  check("--atestado sem --de-arquivo: recusado", solto.status === 1 && /--atestado só vale com --de-arquivo/.test(solto.stderr), solto.stderr);
  const vazio = cli("ensure", "att-cli", "--de-arquivo", arq, "--atestado");
  check("--atestado sem valor: recusado", vazio.status === 1 && /--atestado precisa de um valor/.test(vazio.stderr), vazio.stderr);
  const r = cli("ensure", "att-cli", "--de-arquivo", arq, "--atestado", fora);
  check("ensure --de-arquivo --atestado instala e diz que o atestado conferiu", r.status === 0 && /atestado Sigstore conferido/.test(r.stdout) && instalado("att-cli") === "2.0.0", r.stdout + r.stderr);
  check("o uso documenta a flag", /--atestado/.test(cli("--help").stdout));
  check("o completion oferece a flag", /--atestado/.test(cli("completion", "bash").stdout));
}

console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
