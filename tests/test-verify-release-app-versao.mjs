// test-verify-release-app-versao.mjs — `verify-release --app` confere a versão do artefato pelos bytes, não só sha256 e assinatura.
//
// O que precisa ser verdade:
//   • a assinatura prova quem publicou, não qual versão é: o artefato assinado e com hash certo de OUTRA versão, servido sob o endereço da versão do manifest, é recusado
//     (exit 1) com as duas versões na razão, para o `.tgz` (agent-launcher) e para o `.whl` (smart-design);
//   • artefato sem versão legível é recusado; a versão certa passa (exit 0) e o log diz que conferiu;
//   • a conferência é a do `fetch` (`versaoDivergente`): o mesmo leitor, sem segundo código de versão.
// Hermético: o `fetch` do processo filho vem de um mapa em disco, HOME e pastas de cache isolados, nenhuma rede.
//
//   node tests/test-verify-release-app-versao.mjs
import "./_tmp.mjs";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { crc32 } from "node:zlib";
import { generateKeyPairHex, signBlob } from "../kit/index.mjs";
import { tarBinary } from "../kit/provision.mjs";

const RUN = mkdtempSync(join(tmpdir(), "vr-app-"));
const casa = join(RUN, "casa");
mkdirSync(casa, { recursive: true });
const AMBIENTE = { ...process.env, HOME: casa, USERPROFILE: casa, APPDATA: casa, LOCALAPPDATA: casa, ENGINE_KIT_HOME: join(casa, "kit"), TEMP: casa, TMP: casa };

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

const tgzNpm = (nome, versao) => {
  const src = join(RUN, `npm-${nome}-${versao}`);
  mkdirSync(join(src, "package"), { recursive: true });
  writeFileSync(join(src, "package", "package.json"), JSON.stringify({ name: nome, version: versao }));
  const out = `${src}.tgz`;
  execFileSync(tarBinary(), ["-czf", out, "-C", src, "package"], { stdio: "ignore", windowsHide: true });
  return readFileSync(out);
};
const tgzSemVersao = (nome) => {
  const src = join(RUN, `semv-${nome}`);
  mkdirSync(join(src, "package"), { recursive: true });
  writeFileSync(join(src, "package", "leia.txt"), "sem package.json");
  const out = `${src}.tgz`;
  execFileSync(tarBinary(), ["-czf", out, "-C", src, "package"], { stdio: "ignore", windowsHide: true });
  return readFileSync(out);
};
/** zip sem compressão, com diretório central: o bastante para o wheel que o leitor lê pelo nome das entradas. */
const zip = (entradas) => {
  const locais = [], centrais = []; let off = 0;
  for (const [nome, texto] of entradas) {
    const n = Buffer.from(nome), d = Buffer.from(texto), crc = crc32(d), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc, 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    locais.push(h, n, d); centrais.push(c, n); off += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(centrais), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entradas.length, 8); e.writeUInt16LE(entradas.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locais, cd, e]);
};
const wheel = (dist, v) => zip([[`${dist}/__init__.py`, "x = 1"], [`${dist}-${v}.dist-info/METADATA`, `Metadata-Version: 2.1\nName: ${dist}\nVersion: ${v}\n`], [`${dist}-${v}.dist-info/RECORD`, ""]]);

const owner = generateKeyPairHex();
let seq = 0;
/** Roda `verify-release --app` num processo filho cujo `fetch` serve `bytes` (assinado, com sha256 certo) sob o endereço da versão `versao` do manifest. */
const rodar = (nome, versao, asset, bytes) => {
  const pasta = join(RUN, `caso-${++seq}`); mkdirSync(pasta);
  const url = `https://github.com/x/y/releases/download/${nome}-v${versao}/${asset.replace("{version}", versao)}`;
  const mapa = { [url]: bytes, [`${url}.sha256`]: Buffer.from(`${sha256(bytes)}  x\n`), [`${url}.sig`]: signBlob(bytes, owner.privateKeyHex) };
  writeFileSync(join(pasta, "mapa.json"), JSON.stringify(Object.fromEntries(Object.entries(mapa).map(([k, v]) => [k, v.toString("base64")]))));
  writeFileSync(join(pasta, "manifest.json"), JSON.stringify({ engines: [], apps: [{ name: nome, version: versao, summary: "x", release: { repo: "x/y", tag: `${nome}-v{version}`, publicKey: owner.publicKeyHex, signatureRequired: true, signatureAlgorithm: "ed25519-sha256-raw",
    assets: [{ name: asset, platform: "any", checksum: "{asset}.sha256", signature: "{asset}.sig" }] } }] }));
  const p = spawnSync(process.execPath, ["--import", pathToFileURL(join(import.meta.dirname, "_fetch-de-mapa.mjs")).href, "kit/verify-release.mjs", "--app", nome, "--manifest", join(pasta, "manifest.json")],
    { cwd: new URL("..", import.meta.url), env: { ...AMBIENTE, FETCH_DE_MAPA: join(pasta, "mapa.json") }, encoding: "utf8", windowsHide: true });
  return { status: p.status, saida: `${p.stdout}${p.stderr}` };
};

for (const [rotulo, nome, asset, gera, semVersao] of [
  [".tgz (agent-launcher)", "vr-tgz", "vr-tgz-{version}-win32-x64.tgz", (v) => tgzNpm("vr-tgz", v), () => tgzSemVersao("vr-tgz")],
  [".whl (smart-design)", "vr-whl", "vr_whl-{version}-py3-none-any.whl", (v) => wheel("vr_whl", v), () => zip([["vr_whl/__init__.py", "x = 1"]])],
]) {
  console.log(`\n== ${rotulo} ==`);
  const certo = rodar(nome, "2.0.0", asset, gera("2.0.0"));
  check("versão certa: passa (exit 0) e o log diz que a versão foi conferida", certo.status === 0 && /versão/.test(certo.saida) && /v2\.0\.0/.test(certo.saida) && /OK: os 1 assets/.test(certo.saida), `${certo.status} ${certo.saida}`);
  const velho = rodar(nome, "2.0.0", asset, gera("1.0.0"));
  check("release antiga assinada sob o endereço da nova: recusa dizendo as duas versões", velho.status === 1 && /v1\.0\.0/.test(velho.saida) && /v2\.0\.0/.test(velho.saida) && !/OK: os/.test(velho.saida), `${velho.status} ${velho.saida}`);
  const sem = rodar(nome, "2.0.0", asset, semVersao());
  check("artefato sem versão legível: recusa fechada", sem.status === 1 && /ilegível|ausente/.test(sem.saida) && !/OK: os/.test(sem.saida), `${sem.status} ${sem.saida}`);
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
