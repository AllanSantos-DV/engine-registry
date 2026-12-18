// test-revisao-independente-2.mjs — achados da segunda revisão independente do diff main..develop.
//
// O que precisa ser verdade:
//   • o `provision` recusa o .tgz com link (simbólico ou físico) no staging, com abort(): nada é trocado, staging e artefato somem, a instalação anterior fica;
//   • o descritor com nome que não é o do schema (`^[a-z0-9][a-z0-9-]*$`) ou versão que não é semver é recusado no `resolve` e no `provision`, e o `fetch` não baixa nada com ele;
//   • `extractTo` que começa com `stage-` (colide com o staging do `provision`) é recusado, também com `./` na frente;
//   • depois da volta automática, o atestado Sigstore gravado é o da versão que voltou, e o `info` o mostra;
//   • `ensure --dry-run` e o `engine_plan` repetem as recusas de versão e de asset do `provision`.
// Hermético: HOME e ENGINE_KIT_HOME isolados; nenhum daemon real e nenhuma rede.
//
//   node tests/test-revisao-independente-2.mjs
import "./_tmp.mjs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const RUN = mkdtempSync(join(tmpdir(), "ee-revisao2-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME });
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
const { provision, extractTgz, tarBinary } = await import("../kit/provision.mjs");
const { resolve } = await import("../kit/resolve.mjs");
const { fetchCommand } = await import("../kit/fetch.mjs");
const { ensureCommand } = await import("../kit/ensure.mjs");
const { infoCommand } = await import("../kit/inspect.mjs");
const { handleMessage } = await import("../kit/mcp.mjs");
const { noteAttestation, recordSwap, readTrust } = await import("../kit/trust.mjs");
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { registry, preinstalar } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${String(detail).slice(0, 300)}` : ""}`); };
const lista = (d) => (existsSync(d) ? readdirSync(d).sort() : []);
const sha = (b) => createHash("sha256").update(b).digest("hex");

const pacote = (nome, prepara) => {
  const src = join(RUN, `src-${nome}`);
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, "package.json"), JSON.stringify({ name: nome, version: "1.0.0" }));
  writeFileSync(join(src, "m.mjs"), "");
  prepara?.(src);
  execFileSync(tarBinary(), ["-czf", `${src}.tgz`, "-C", src, "."], { stdio: "ignore", windowsHide: true });
  return readFileSync(`${src}.tgz`);
};
const motor = (nome, extra = {}) => ({ name: nome, version: "1.0.0", kind: "cli", homeDir: join(RUN, "homes", nome), assetName: `${nome}.tgz`, assetUrl: `https://example.invalid/${nome}.tgz`, checksumUrl: `https://example.invalid/${nome}.tgz.sha256`, signatureUrl: `https://example.invalid/${nome}.tgz.sig`, ...extra, install: { entry: "bin/m.mjs", extractTo: "bin", ...extra.install } });
const servir = (tgz) => async (url) => (url.endsWith(".sha256") ? Buffer.from(`${sha(tgz)}  a.tgz\n`) : tgz);

console.log("== link no pacote é recusado antes do swap ==");
{
  const casos = [["simbólico", (src) => symlinkSync("m.mjs", join(src, "atalho.mjs"))], ["físico", (src) => linkSync(join(src, "m.mjs"), join(src, "copia.mjs"))]];
  for (const [rotulo, prepara] of casos) {
    const e = motor(`link-${rotulo === "físico" ? "fis" : "sim"}`);
    const antes = join(e.homeDir, "bin");
    mkdirSync(antes, { recursive: true });
    writeFileSync(join(antes, "m.mjs"), "instalacao-anterior");
    writeFileSync(join(antes, "package.json"), JSON.stringify({ version: "0.9.0" }));
    const r = await provision(e, { fetcher: servir(pacote(e.name, prepara)), allowDowngrade: true });
    check(`link ${rotulo}: recusado com a razão`, r.ok === false && /link/i.test(r.reason), JSON.stringify(r));
    check(`link ${rotulo}: a instalação anterior ficou e não sobrou staging nem artefato`, readFileSync(join(antes, "m.mjs"), "utf8") === "instalacao-anterior" && lista(e.homeDir).every((n) => !/^stage-|\.tgz|\.part$/.test(n)), lista(e.homeDir).join(", "));
  }
  const ok = motor("link-nenhum");
  const r = await provision(ok, { fetcher: servir(pacote(ok.name)) });
  check("pacote sem link continua instalando", r.ok === true && r.installed === true, JSON.stringify(r));
}

console.log("\n== link no pacote é recusado antes de extrair ==");
{
  for (const [rotulo, prepara] of [["simbólico", (src) => symlinkSync("m.mjs", join(src, "atalho.mjs"))], ["físico", (src) => linkSync(join(src, "m.mjs"), join(src, "copia.mjs"))]]) {
    const nome = `pre-${rotulo === "físico" ? "fis" : "sim"}`, dest = join(RUN, `dest-${nome}`);
    pacote(nome, prepara);
    mkdirSync(dest);
    const r = await extractTgz(join(RUN, `src-${nome}.tgz`), dest);
    check(`link ${rotulo}: extractTgz recusa com a razão e não extrai nada`, r.ok === false && /link/i.test(r.reason) && lista(dest).length === 0, `${JSON.stringify(r)} ${lista(dest)}`);
  }
  pacote("pre-nenhum");
  mkdirSync(join(RUN, "dest-pre-nenhum"));
  const r = await extractTgz(join(RUN, "src-pre-nenhum.tgz"), join(RUN, "dest-pre-nenhum"));
  check("sem link: extractTgz extrai", r.ok === true && lista(join(RUN, "dest-pre-nenhum")).includes("m.mjs"), JSON.stringify(r));
}

console.log("\n== nome e versão do descritor ==");
{
  const entrada = (name, extra = {}) => ({ name, version: "1.0.0", kind: "cli", home: `~/.${name.replace(/[^\w-]/g, "_")}`, install: { type: "github-release", repo: "dono/repo", tag: "v{version}", asset: "m.tgz", checksum: "{asset}.sha256", entry: "bin/m.mjs", extractTo: "bin", ...extra } });
  const resolvido = (e, opts = {}) => resolve(e.name, { manifest: { engines: [e] }, ...opts }).catch((x) => ({ ok: "lançou", reason: x.message }));
  for (const nome of ["../evil", "Maiusculo", "com espaço", "-comeca-com-hifen", "a\\b"]) {
    const r = await resolvido(entrada(nome));
    check(`resolve recusa o nome ${JSON.stringify(nome)}`, r.ok === false && /nome/.test(r.reason), JSON.stringify(r));
  }
  const bom = await resolvido(entrada("nome-ok-1"));
  check("nome do schema passa", bom.ok === true, JSON.stringify(bom));
  for (const v of ["../../x", "lixo", "1.0", "1.0.0/../.."]) {
    const r = await resolvido(entrada("versao-ruim"), { version: v });
    check(`resolve recusa a versão ${JSON.stringify(v)}`, r.ok === false && /semver/.test(r.reason), JSON.stringify(r));
  }
  const p = await provision(motor("../evil"), { fetcher: async () => { throw new Error("não devia baixar"); } });
  check("provision recusa o nome fora do schema sem baixar", p.ok === false && /nome/.test(p.reason), JSON.stringify(p));
  const q = await provision(motor("versao-lixo", { version: "../../x" }), { fetcher: async () => { throw new Error("não devia baixar"); } });
  check("provision recusa a versão que não é semver sem baixar", q.ok === false && /semver/.test(q.reason), JSON.stringify(q));

  const e = { ...entrada("../evil"), install: { ...entrada("x").install, publicKey: "ab".repeat(32) } };
  let baixou = 0;
  const f = await fetchCommand(e.name, { bundled: { engines: [e] }, manifest: { engines: [e] }, fetcher: async () => { baixou++; throw new Error("não devia baixar"); }, destDir: join(RUN, "dest-evil") });
  check("fetch com nome fora do schema recusa sem baixar", f.ok === false && baixou === 0, `${baixou} ${JSON.stringify(f)}`);
}

console.log("\n== extractTo que colide com o staging ==");
{
  const entrada = (extractTo) => ({ name: "colide", version: "1.0.0", kind: "cli", home: "~/.colide", install: { type: "github-release", repo: "dono/repo", tag: "v{version}", asset: "m.tgz", checksum: "{asset}.sha256", entry: `${extractTo}/m.mjs`, extractTo } });
  for (const x of ["stage-1.0.0", "./stage-2", "Stage-x"]) {
    const r = await resolve("colide", { manifest: { engines: [entrada(x)] } }).catch((e) => ({ ok: "lançou", reason: e.message }));
    check(`resolve recusa extractTo ${JSON.stringify(x)}`, r.ok === false && /stage-/i.test(r.reason), JSON.stringify(r));
  }
  const r = await provision(motor("colide2", { install: { extractTo: "stage-1.0.0", entry: "stage-1.0.0/m.mjs" } }), { fetcher: async () => { throw new Error("não devia baixar"); } });
  check("provision recusa antes de baixar", r.ok === false && /stage-/i.test(r.reason), JSON.stringify(r));
  const ok = await resolve("colide", { manifest: { engines: [entrada("estagio")] } });
  check("extractTo comum continua valendo", ok.ok === true, JSON.stringify(ok));
}

console.log("\n== a volta automática devolve o atestado da versão que voltou ==");
{
  const A1 = { repositorio: "dono/repo", workflow: "atestar.yml", ref: "refs/tags/v1", integradoEm: "2026-12-01T10:20:30.000Z" };
  const A2 = { repositorio: "dono/repo", workflow: "atestar.yml", ref: "refs/tags/v2", integradoEm: "2026-12-02T10:20:30.000Z" };
  const reg = registry({ "rb-atestado": "2.0.0", "rb-sem": "2.0.0" });
  preinstalar("rb-atestado", "1.0.0");
  noteAttestation("rb-atestado", A1);
  noteAttestation("rb-atestado", A2);
  recordSwap("rb-atestado", "2.0.0", "1.0.0", "rollback");
  check("o trust.json guarda a identidade da v1", JSON.stringify(readTrust()["rb-atestado"].attestation) === JSON.stringify(A1), JSON.stringify(readTrust()["rb-atestado"]));
  const i = await infoCommand("rb-atestado", { bundled: reg.manifest });
  check("o info mostra a identidade da v1", i.ok && JSON.stringify(i.attestation) === JSON.stringify(A1), JSON.stringify(i));
  preinstalar("rb-sem", "1.0.0");
  noteAttestation("rb-sem", undefined);
  noteAttestation("rb-sem", A2);
  recordSwap("rb-sem", "2.0.0", "1.0.0", "rollback");
  const s = await infoCommand("rb-sem", { bundled: reg.manifest });
  check("a v1 sem atestado não herda a identidade da v2", s.ok && !("attestation" in s), JSON.stringify(s));
}

console.log("\n== ensure --dry-run e engine_plan repetem as recusas do provision ==");
{
  const reg = registry({ "dr-novo": "1.0.0", "dr-asset": "1.0.0" });
  reg.manifest.engines.find((e) => e.name === "dr-asset").install.asset = "../fora.tgz";
  const a = await ensureCommand("dr-novo", { ...reg.opts, version: "lixo", dryRun: true });
  check("ensure --version lixo --dry-run recusa por semver", a.ok === false && /semver/.test(a.reason), JSON.stringify(a));
  const b = await ensureCommand("dr-asset", { ...reg.opts, dryRun: true });
  check("ensure --dry-run recusa o asset que não é nome de arquivo", b.ok === false && /não é um nome de arquivo/.test(b.reason), JSON.stringify(b));
  const c = await ensureCommand("dr-novo", { ...reg.opts, dryRun: true });
  check("o plano legítimo segue valendo", c.ok === true && c.plan === "instalar", JSON.stringify(c));
  const chama = async (args) => (await handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "engine_plan", arguments: args } }, { bundled: reg.manifest, manifest: reg.manifest }));
  const m1 = await chama({ engine: "dr-novo", version: "lixo" }), m2 = await chama({ engine: "dr-asset" });
  const texto = (r) => r.result?.content?.[0]?.text ?? "";
  check("engine_plan recusa a versão que não é semver", /semver/.test(texto(m1)) && !/"plan":"instalar"/.test(texto(m1)), texto(m1));
  check("engine_plan recusa o asset que não é nome de arquivo", /não é um nome de arquivo/.test(texto(m2)), texto(m2));
}

console.log(failures ? `\n== ${failures} FALHA(S) ==` : "\n== TUDO VERDE ==");
process.exit(failures ? 1 : 0);
