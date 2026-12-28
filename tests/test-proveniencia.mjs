// test-proveniencia.mjs — `engine-kit doctor --proveniencia` confere a procedência npm do próprio kit com o verificador Sigstore do kit.
//
// O que precisa ser verdade:
//   • o atestado SLSA real do engine-kit@0.2.22 é aceito para o sha512 que o npm publica, e o texto diz o que isso prova e o que não prova;
//   • tarball com outro sha512, atestado de outra versão e bundle ausente falham (fail-closed);
//   • versão sem atestado é dita com clareza; sem rede falha, com cópia em disco confere sem rede;
//   • no CLI, o que não verifica sai 1 e a flag não se combina com --fix.
// Hermético: casa isolada, registry do npm falso (globalThis.fetch), bundle real de tests/fixtures/sigstore.
//
//   node tests/test-proveniencia.mjs
import "./_tmp.mjs";
import "./_casa-isolada.mjs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

process.env.ENGINE_KIT_NO_NOTIFY = "1";
const { provenienciaCommand } = await import("../kit/proveniencia.mjs");
const { ownVersion } = await import("../kit/update.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };

const BUNDLE = JSON.parse(readFileSync(new URL("./fixtures/sigstore/engine-kit-0.2.22-slsa.bundle.json", import.meta.url), "utf8"));
const HEX = JSON.parse(Buffer.from(BUNDLE.dsseEnvelope.payload, "base64")).subject[0].digest.sha512;
const integridade = (hex) => `sha512-${Buffer.from(hex, "hex").toString("base64")}`;
const doc = (hex, atestada = true) => ({ dist: { integrity: integridade(hex), ...(atestada ? { attestations: { url: "x" } } : {}) } });
const lista = (bundle = BUNDLE) => ({ attestations: [{ predicateType: "https://github.com/npm/attestation/tree/main/specs/publish/v0.1", bundle: {} }, { predicateType: "https://slsa.dev/provenance/v1", bundle }] });
const urlDoc = (v) => `https://registry.npmjs.org/engine-kit/${v}`;
const urlAtestados = (v) => `https://registry.npmjs.org/-/npm/v1/attestations/engine-kit@${v}`;

const consultas = [];
let mapa = {};
globalThis.fetch = async (url) => {
  consultas.push(String(url));
  return String(url) in mapa ? new Response(JSON.stringify(mapa[String(url)])) : new Response("nao encontrado", { status: 404 });
};
const rodar = (version) => provenienciaCommand({ version, log: () => {} });

console.log("\n== o que não verifica ==");
{
  const outroHex = "0".repeat(128);
  mapa = { [urlDoc("0.2.22")]: doc(outroHex), [urlAtestados("0.2.22")]: lista() };
  const r = await rodar("0.2.22");
  check("sha512 publicado diferente do atestado falha", r.ok === false && /NÃO verifica/.test(r.reason) && /sujeito/.test(r.reason), JSON.stringify(r));
  mapa = { [urlDoc("0.2.21")]: doc(HEX), [urlAtestados("0.2.21")]: lista() };
  const o = await rodar("0.2.21");
  check("atestado do workflow de outra tag falha", o.ok === false && /NÃO verifica/.test(o.reason), JSON.stringify(o));
  mapa = { [urlDoc("0.2.20")]: doc(HEX), [urlAtestados("0.2.20")]: { attestations: [] } };
  const s = await rodar("0.2.20");
  check("versão marcada como atestada sem bundle SLSA falha", s.ok === false && /SLSA/.test(s.reason), JSON.stringify(s));
  mapa = { [urlDoc("0.2.19")]: doc(HEX, false) };
  const antes = consultas.length, n = await rodar("0.2.19");
  check("versão sem atestado é dita, sem buscar o bundle", n.ok === false && /não tem atestado/.test(n.reason) && consultas.length === antes + 1, JSON.stringify(n));
  mapa = {};
  const f = await rodar("0.2.18");
  check("registry sem resposta útil falha com o motivo", f.ok === false && /HTTP 404/.test(f.reason), JSON.stringify(f));
}

console.log("\n== o bundle real ==");
{
  const limpa = mkdtempSync(join(tmpdir(), "ee-prov-"));
  process.env.LOCALAPPDATA = limpa;
  mapa = { [urlDoc("0.2.22")]: doc(HEX), [urlAtestados("0.2.22")]: lista() };
  const r = await rodar("0.2.22");
  check("engine-kit@0.2.22 confere com o workflow publish.yml do engine-registry", r.ok === true && /AllanSantos-DV\/engine-registry/.test(r.text) && /publish\.yml/.test(r.text) && /refs\/tags\/engine-kit-v0\.2\.22/.test(r.text), JSON.stringify(r));
  check("o texto diz que prova o tarball publicado e não os arquivos instalados", /tarball publicado/.test(r.text ?? "") && /não confere os arquivos instalados/.test(r.text ?? ""), r.text);
  mapa = {};
  const antes = consultas.length, d = await rodar("0.2.22");
  check("com a cópia em disco confere sem rede", d.ok === true && consultas.length === antes, JSON.stringify(d));
}

console.log("\n== CLI ==");
{
  const pasta = mkdtempSync(join(tmpdir(), "ee-prov-cli-")), v = ownVersion(), preload = join(pasta, "rede.mjs");
  const rede = { [urlDoc(v)]: doc(HEX), [urlAtestados(v)]: lista() };
  writeFileSync(preload, `const m = ${JSON.stringify(rede)};\nglobalThis.fetch = async (u) => String(u) in m ? new Response(JSON.stringify(m[String(u)])) : new Response("", { status: 404 });\n`);
  const cli = (...a) => spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, new URL("../kit/cli.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"), ...a], { encoding: "utf8", windowsHide: true, env: { ...process.env, LOCALAPPDATA: pasta, ENGINE_KIT_NO_NOTIFY: "1" } });
  const r = cli("doctor", "--proveniencia");
  check("o que não verifica sai 1 e diz por quê", r.status === 1 && /NÃO verifica/.test(r.stderr), `${r.status} ${r.stdout}${r.stderr}`);
  const f = cli("doctor", "--proveniencia", "--fix");
  check("--proveniencia não combina com --fix", f.status === 1 && /--proveniencia/.test(f.stderr) && !/engine-kit doctor ==/.test(f.stdout), `${f.status} ${f.stderr}`);
  const c = cli("completion", "bash");
  check("o completion do doctor oferece --proveniencia", /doctor\) words="[^"]*--proveniencia/.test(c.stdout), c.stdout);
}

process.exitCode = failures ? 1 : 0;
console.log(failures ? `\n${failures} FALHA(s)` : "\nTudo OK");
