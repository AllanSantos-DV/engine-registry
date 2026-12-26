// test-fetch-preserva-destino.mjs — o `fetch` só troca um arquivo que já estava na pasta de destino por um artefato conferido; se a conferência ou a entrega falha, o arquivo volta intacto.
//
// O que precisa ser verdade:
//   • pasta com `<asset>`, `.sha256` e `.sig` do usuário + download que falha (sha256 errado, assinatura de outra chave, rede, versão divergente do artefato assinado,
//     destino de sidecar que não é arquivo): os três ficam byte a byte como estavam e a pasta não ganha sobra (`.part`, pasta de staging);
//   • o mesmo no `fetch` de app: um asset que não confere, ou que não pode ser gravado, não troca nenhum dos que já estavam lá;
//   • sucesso: o que já existia é substituído pelo conteúdo conferido (artefato, sidecars e assets de app), sem sobra.
// Hermético: registry e downloads de memória, HOME e ENGINE_KIT_HOME isolados, nenhuma rede.
//
//   node tests/test-fetch-preserva-destino.mjs
import "./_tmp.mjs";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ft-pd-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, APPDATA: RUN, LOCALAPPDATA: RUN, ENGINE_KIT_HOME: KIT_HOME });
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { fetchCommand } = await import("../kit/fetch.mjs");
const { generateKeyPairHex, signBlob } = await import("../kit/index.mjs");
const { registry, owner } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
let seq = 0;
const pasta = () => join(RUN, `dest-${++seq}`);
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const foto = (d) => JSON.stringify(readdirSync(d).sort().map((n) => [n, lstatSync(join(d, n)).isDirectory() ? "<pasta>" : readFileSync(join(d, n)).toString("hex")]));
const globalFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error("sem rede no teste"); };

const semear = (d, nome, { diretorioSig = false } = {}) => {
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, nome), "ARQUIVO-DO-USUARIO");
  writeFileSync(join(d, `${nome}.sha256`), "SHA-DO-USUARIO");
  if (diretorioSig) { mkdirSync(join(d, `${nome}.sig`)); writeFileSync(join(d, `${nome}.sig`, "dentro.txt"), "DO-USUARIO"); } else { writeFileSync(join(d, `${nome}.sig`), "SIG-DO-USUARIO"); }
};
const url = (n, v) => `https://github.com/x/y/releases/download/${n}-v${v}/${n}.tgz`;

console.log("== motor: falha de conferência deixa a pasta como estava ==");
{
  const atacante = generateKeyPairHex();
  const reg = registry({ "pd-a": "2.0.0" }), a = reg.artefatos["pd-a"], u = url("pd-a", "2.0.0");
  const casos = [
    ["sha256 errado", { [`${u}.sha256`]: Buffer.from(`${sha256("outro")}  pd-a.tgz\n`) }],
    ["assinatura de outra chave", { [`${u}.sig`]: signBlob(a.tgz, atacante.privateKeyHex) }],
    ["rede cai no .sig", { [`${u}.sig`]: () => { throw Object.assign(new Error("HTTP 503"), { status: 503 }); } }],
  ];
  for (const [nome, troca] of casos) {
    for (const com of [false, true]) {
      const d = pasta(); semear(d, "pd-a.tgz"); const antes = foto(d);
      const fetcher = async (x, ...r) => { if (x in troca) { return typeof troca[x] === "function" ? troca[x]() : troca[x]; } return reg.fetcher(x, ...r); };
      const r = await fetchCommand("pd-a", { ...reg.opts, fetcher, destDir: d, comAssinaturas: com });
      check(`${nome}${com ? " (--com-assinaturas)" : ""}: recusa e o que existia fica byte a byte`, r.ok === false && foto(d) === antes, JSON.stringify([r.reason, readdirSync(d)]));
    }
  }
}

console.log("\n== motor: assinado, mas de versão antiga sob o nome da nova ==");
{
  const velho = registry({ "pd-v": "1.0.0" }), novo = registry({ "pd-v": "2.0.0" });
  const replay = async (u, ...r) => velho.fetcher(u.replace("pd-v-v2.0.0", "pd-v-v1.0.0"), ...r);
  for (const com of [false, true]) {
    const d = pasta(); semear(d, "pd-v.tgz"); const antes = foto(d);
    const r = await fetchCommand("pd-v", { ...novo.opts, fetcher: replay, destDir: d, comAssinaturas: com });
    check(`versão divergente${com ? " (--com-assinaturas)" : ""}: recusa citando a versão e o arquivo do usuário fica intacto`, r.ok === false && /v1\.0\.0/.test(r.reason) && foto(d) === antes, JSON.stringify([r.reason, readdirSync(d)]));
  }
  const d = pasta(); mkdirSync(d);
  const r = await fetchCommand("pd-v", { ...novo.opts, fetcher: replay, destDir: d });
  check("versão divergente em pasta vazia: recusa e a pasta continua vazia", r.ok === false && readdirSync(d).length === 0, JSON.stringify([r.reason, readdirSync(d)]));
}

console.log("\n== motor: sidecar não gravável desfaz tudo ==");
{
  const reg = registry({ "pd-s": "2.0.0" });
  const d = pasta(); semear(d, "pd-s.tgz", { diretorioSig: true }); const antes = foto(d);
  const r = await fetchCommand("pd-s", { ...reg.opts, destDir: d, comAssinaturas: true });
  check("o .sig é uma pasta: recusa com o motor no motivo e artefato, .sha256 e a pasta ficam como estavam", r.ok === false && /pd-s/.test(r.reason) && foto(d) === antes, JSON.stringify([r.reason, readdirSync(d)]));
  const d2 = pasta(); semear(d2, "pd-s.tgz", { diretorioSig: true });
  const r2 = await fetchCommand("pd-s", { ...reg.opts, destDir: d2 });
  check("sem --com-assinaturas o .sig do usuário não é assunto: o artefato é substituído pelo conferido", r2.ok === true && readFileSync(join(d2, "pd-s.tgz")).equals(reg.artefatos["pd-s"].tgz) && lstatSync(join(d2, "pd-s.tgz.sig")).isDirectory(), JSON.stringify([r2, readdirSync(d2)]));
  const d3 = pasta(); mkdirSync(join(d3, "pd-s.tgz"), { recursive: true }); writeFileSync(join(d3, "pd-s.tgz", "x"), "DO-USUARIO"); const antes3 = foto(d3);
  const r3 = await fetchCommand("pd-s", { ...reg.opts, destDir: d3 });
  check("o destino do artefato é uma pasta: recusa e a pasta fica intacta", r3.ok === false && foto(d3) === antes3, JSON.stringify([r3.reason, readdirSync(d3)]));
}

console.log("\n== motor: sucesso substitui só por conteúdo conferido ==");
{
  const reg = registry({ "pd-ok": "2.0.0" }), a = reg.artefatos["pd-ok"];
  const d = pasta(); semear(d, "pd-ok.tgz");
  const r = await fetchCommand("pd-ok", { ...reg.opts, destDir: d, comAssinaturas: true });
  check("conferiu e devolveu os três arquivos", r.ok === true && r.files.length === 3, JSON.stringify(r));
  check("artefato e sidecars são os da release, a pasta não tem sobra", readFileSync(join(d, "pd-ok.tgz")).equals(a.tgz) && readFileSync(join(d, "pd-ok.tgz.sha256")).equals(a.sha256) && readFileSync(join(d, "pd-ok.tgz.sig")).equals(a.sig) && readdirSync(d).length === 3, readdirSync(d).join());
  check("os caminhos devolvidos são os finais e existem", r.ok && r.files.every((f) => f.path.startsWith(d) && existsSync(f.path)), JSON.stringify(r.files));
}

console.log("\n== app: falha não troca nenhum asset que já estava lá ==");
{
  const corpo = (n) => Buffer.from(`conteudo-${n}`);
  const mk = () => ({
    apps: [{ name: "pd-app", version: "2.0.0", summary: "x", release: { repo: "x/y", tag: "pd-app-v{version}", publicKey: owner.publicKeyHex, signatureRequired: true, signatureAlgorithm: "ed25519-sha256-raw",
      assets: [{ name: "pd-app-a-{version}.bin", platform: "any", checksum: "{asset}.sha256" }, { name: "pd-app-b-{version}.bin", platform: "any", checksum: "{asset}.sha256" }] } }],
    engines: [],
  });
  const base = "https://github.com/x/y/releases/download/pd-app-v2.0.0/";
  const servir = (ruim = null) => async (u) => {
    const nome = decodeURIComponent(u.slice(base.length)), asset = nome.replace(/\.(sha256|sig)$/, "");
    if (!/^pd-app-[ab]-2\.0\.0\.bin$/.test(asset)) { throw new Error(`HTTP 404 em ${u}`); }
    const c = corpo(asset);
    if (nome === asset) { return c; }
    if (nome.endsWith(".sha256")) { return Buffer.from(`${sha256(asset === ruim ? "outro" : c)}  ${asset}\n`); }
    return signBlob(c, owner.privateKeyHex);
  };
  const semente = (d, { bComoPasta = false } = {}) => {
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "pd-app-a-2.0.0.bin"), "A-DO-USUARIO");
    if (bComoPasta) { mkdirSync(join(d, "pd-app-b-2.0.0.bin")); writeFileSync(join(d, "pd-app-b-2.0.0.bin", "x"), "DO-USUARIO"); } else { writeFileSync(join(d, "pd-app-b-2.0.0.bin"), "B-DO-USUARIO"); }
  };

  const d1 = pasta(); semente(d1); const a1 = foto(d1);
  const r1 = await fetchCommand("pd-app", { bundled: mk(), destDir: d1, appGet: servir("pd-app-b-2.0.0.bin") });
  check("o segundo asset não confere: recusa e os dois que existiam ficam intactos", r1.ok === false && foto(d1) === a1, JSON.stringify([r1.reason, readdirSync(d1)]));

  const d2 = pasta(); semente(d2, { bComoPasta: true }); const a2 = foto(d2);
  const r2 = await fetchCommand("pd-app", { bundled: mk(), destDir: d2, appGet: servir() });
  check("o destino do segundo asset é uma pasta: recusa, o primeiro NÃO é trocado e a pasta não ganha .part", r2.ok === false && foto(d2) === a2, JSON.stringify([r2.reason, readdirSync(d2)]));

  const d3 = pasta(); semente(d3);
  const r3 = await fetchCommand("pd-app", { bundled: mk(), destDir: d3, appGet: servir() });
  check("sucesso: os dois assets viram os conferidos, sem sobra", r3.ok === true && readFileSync(join(d3, "pd-app-a-2.0.0.bin")).equals(corpo("pd-app-a-2.0.0.bin")) && readFileSync(join(d3, "pd-app-b-2.0.0.bin")).equals(corpo("pd-app-b-2.0.0.bin")) && readdirSync(d3).length === 2, JSON.stringify([r3, readdirSync(d3)]));
  check("os caminhos devolvidos são os finais", r3.ok && r3.files.every((f) => f.path.startsWith(d3) && existsSync(f.path)), JSON.stringify(r3.files));
}

globalThis.fetch = globalFetch;
rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
