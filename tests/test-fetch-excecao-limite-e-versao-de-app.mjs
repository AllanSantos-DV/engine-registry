// test-fetch-excecao-limite-e-versao-de-app.mjs — o `fetch` nunca lança, nunca aloca o que o arquivo diz e confere a versão do app.
//
// O que precisa ser verdade:
//   • exceção dentro da conferência (log que lança, download que devolve lixo): recusa `{ ok:false, reason }` com a razão da exceção, o destino fica byte a byte
//     como estava e a pasta não ganha sobra (staging);
//   • o leitor de versão do zip e do PE nunca aloca mais do que o arquivo tem, por maior que seja o tamanho escrito no próprio arquivo (EOCD 0xFFFFFFFF, SizeOfRawData absurdo);
//   • o log do fetch cita o caminho FINAL (que existe), nunca o do staging que já foi apagado;
//   • fetch de app: o artefato assinado de OUTRA versão (.tgz com `package/package.json`, .whl com `<dist>-<versão>.dist-info`) servido sob o endereço da versão pedida é recusado
//     e nada é gravado; a versão certa passa, e o `--version` explícito vale a versão do artefato.
// Hermético: downloads de memória, HOME e ENGINE_KIT_HOME isolados, nenhuma rede.
//
//   node tests/test-fetch-excecao-limite-e-versao-de-app.mjs
import "./_tmp.mjs";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { crc32 } from "node:zlib";

const RUN = mkdtempSync(join(tmpdir(), "ft-xv-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, APPDATA: RUN, LOCALAPPDATA: RUN, ENGINE_KIT_HOME: KIT_HOME });
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { fetchCommand, versaoDivergente } = await import("../kit/fetch.mjs");
const { generateKeyPairHex, signBlob } = await import("../kit/index.mjs");
const { tarBinary } = await import("../kit/provision.mjs");
const { registry } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
let seq = 0;
const pasta = () => join(RUN, `dest-${++seq}`);
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const foto = (d) => JSON.stringify(readdirSync(d).sort().map((n) => [n, lstatSync(join(d, n)).isDirectory() ? "<pasta>" : readFileSync(join(d, n)).toString("hex")]));
const semear = (d, nome) => { mkdirSync(d, { recursive: true }); writeFileSync(join(d, nome), "ARQUIVO-DO-USUARIO"); };
const globalFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error("sem rede no teste"); };

console.log("== exceção dentro da conferência vira recusa ==");
{
  const reg = registry({ "xv-a": "1.0.0" });
  const d = pasta(); semear(d, "xv-a.tgz"); const antes = foto(d);
  const r = await fetchCommand("xv-a", { ...reg.opts, destDir: d, log: () => { throw new Error("log quebrou no meio"); } }).catch((e) => ({ ok: "lançou", reason: e.message }));
  check("motor: recusa com a razão da exceção e o nome do motor, sem lançar", r.ok === false && /log quebrou no meio/.test(r.reason) && /xv-a/.test(r.reason), JSON.stringify(r));
  check("motor: o arquivo do usuário fica intacto e a pasta não ganha sobra", foto(d) === antes && readdirSync(d).length === 1, readdirSync(d).join());

  const manifesto = { engines: [], apps: [{ name: "xv-x", version: "1.0.0", summary: "x", release: { repo: "x/y", tag: "xv-x-v{version}", assets: [{ name: "xv-x-{version}.bin", platform: "any", checksum: "{asset}.sha256" }] } }] };
  const d2 = pasta(); semear(d2, "xv-x-1.0.0.bin"); const antes2 = foto(d2);
  const r2 = await fetchCommand("xv-x", { bundled: manifesto, destDir: d2, appGet: async () => 42 }).catch((e) => ({ ok: "lançou", reason: e.message }));
  check("app: download que devolve lixo recusa com a razão da exceção, sem lançar", r2.ok === false && typeof r2.reason === "string" && /xv-x/.test(r2.reason) && /data|string|Buffer/i.test(r2.reason), JSON.stringify(r2));
  check("app: o arquivo do usuário fica intacto e a pasta não ganha sobra", foto(d2) === antes2 && readdirSync(d2).length === 1, readdirSync(d2).join());
}

console.log("\n== o leitor de versão nunca aloca mais do que o arquivo tem ==");
{
  const d = pasta(); mkdirSync(d);
  const eocd = (tamanho, offset) => { const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 8); e.writeUInt16LE(1, 10); e.writeUInt32LE(tamanho, 12); e.writeUInt32LE(offset, 16); return e; };
  const pe = (tamanho) => {
    const b = Buffer.alloc(0x400), s = 0x80 + 24 + 0xe0;
    b.write("MZ", 0); b.writeUInt32LE(0x80, 0x3c); b.write("PE\0\0", 0x80, "latin1");
    b.write(".rsrc", s, "latin1"); b.writeUInt32LE(tamanho, s + 16); b.writeUInt32LE(0x200, s + 20);
    return b;
  };
  const casos = [
    ["zip64 (EOCD com tamanho 0xFFFFFFFF)", "a.zip", eocd(0xffffffff, 0)],
    ["zip com diretório central além do fim do arquivo", "b.zip", eocd(0xffffffff, 0xffffffff)],
    ["zip pequeno e legítimo no tamanho, só que sem wheel dentro", "c.zip", eocd(0, 0)],
    ["PE com SizeOfRawData absurdo", "a.exe", pe(0xfffffff0)],
  ];
  const real = Buffer.alloc.bind(Buffer);
  for (const [nome, arq, bytes] of casos) {
    writeFileSync(join(d, arq), bytes);
    let maior = 0, res;
    Buffer.alloc = (n, ...r) => { maior = Math.max(maior, n); if (n > 64 * 2 ** 20) throw new RangeError(`alocação de ${n} bytes`); return real(n, ...r); };
    try { res = await versaoDivergente(join(d, arq), { name: "xv-l", version: "1.0.0" }); } catch (e) { res = e.message; } finally { Buffer.alloc = real; }
    check(`${nome}: recusa sem alocar mais do que o arquivo (${bytes.length} B)`, typeof res === "string" && maior <= bytes.length, JSON.stringify([res, maior]));
  }
}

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
const mapa = {};
const base = (nome, v) => `https://github.com/x/y/releases/download/${nome}-v${v}/`;
const servir = (nome, v, asset, bytes) => {
  const u = base(nome, v) + asset;
  Object.assign(mapa, { [u]: bytes, [`${u}.sha256`]: Buffer.from(`${sha256(bytes)}  ${asset}\n`), [`${u}.sig`]: signBlob(bytes, owner.privateKeyHex) });
};
const appGet = async (u) => { if (!(u in mapa)) { throw Object.assign(new Error(`HTTP 404 em ${u}`), { status: 404 }); } return mapa[u]; };
const manifestoApp = (nome, version, asset) => ({
  engines: [],
  apps: [{ name: nome, version, summary: "x", release: { repo: "x/y", tag: `${nome}-v{version}`, publicKey: owner.publicKeyHex, signatureRequired: true, signatureAlgorithm: "ed25519-sha256-raw",
    assets: [{ name: asset, platform: "any", checksum: "{asset}.sha256", signature: "{asset}.sig" }] } }],
});

console.log("\n== o log cita o caminho final, que existe ==");
{
  const reg = registry({ "xv-b": "1.0.0" });
  const logs = [], d = pasta(); mkdirSync(d);
  const r = await fetchCommand("xv-b", { ...reg.opts, destDir: d, log: (m) => logs.push(String(m)) });
  const final = join(d, "xv-b.tgz");
  check("motor: o texto cita o caminho final e ele existe", r.ok === true && existsSync(final) && logs.some((l) => l.includes(final)), JSON.stringify([r, logs]));
  check("motor: nenhuma linha cita o staging, que já foi apagado", !logs.some((l) => l.includes(".engine-kit-fetch-")), JSON.stringify(logs));

  servir("xv-lg", "1.0.0", "xv-lg-1.0.0.tgz", tgzNpm("xv-lg", "1.0.0"));
  const logsA = [], dA = pasta(); mkdirSync(dA);
  const rA = await fetchCommand("xv-lg", { bundled: manifestoApp("xv-lg", "1.0.0", "xv-lg-{version}.tgz"), destDir: dA, appGet, log: (m) => logsA.push(String(m)) });
  check("app: o texto cita o caminho final e ele existe, sem citar o staging", rA.ok === true && existsSync(join(dA, "xv-lg-1.0.0.tgz")) && logsA.some((l) => l.includes(join(dA, "xv-lg-1.0.0.tgz"))) && !logsA.some((l) => l.includes(".engine-kit-fetch-")), JSON.stringify([rA, logsA]));
}

console.log("\n== app: o artefato assinado de outra versão não passa pelo endereço da versão pedida ==");
for (const [rotulo, nome, asset, gera, semVersao] of [
  [".tgz (agent-launcher)", "xv-tgz", "xv-tgz-{version}-win32-x64.tgz", (v) => tgzNpm("xv-tgz", v), () => tgzSemVersao("xv-tgz")],
  [".whl (smart-design)", "xv-whl", "xv_whl-{version}-py3-none-any.whl", (v) => wheel("xv_whl", v), () => zip([["xv_whl/__init__.py", "x = 1"]])],
]) {
  console.log(`\n-- ${rotulo} --`);
  const real = (v) => asset.replace("{version}", v);
  const m = (v) => manifestoApp(nome, v, asset);
  const antigo = gera("1.0.0");
  const b200 = gera("2.0.0"), b310 = gera("3.1.0");
  servir(nome, "2.0.0", real("2.0.0"), b200);

  const certo = pasta(); mkdirSync(certo);
  const ok = await fetchCommand(nome, { bundled: m("2.0.0"), destDir: certo, appGet });
  check("versão certa: o artefato conferido chega ao destino", ok.ok === true && readFileSync(join(certo, real("2.0.0"))).equals(b200) && readdirSync(certo).length === 1, JSON.stringify([ok, readdirSync(certo)]));

  servir(nome, "2.0.0", real("2.0.0"), antigo);
  const velho = pasta(); semear(velho, real("2.0.0")); const antes = foto(velho);
  const r = await fetchCommand(nome, { bundled: m("2.0.0"), destDir: velho, appGet }).catch((e) => ({ ok: "lançou", reason: e.message }));
  check("release antiga assinada sob o endereço da nova: recusa dizendo as duas versões", r.ok === false && /v1\.0\.0/.test(r.reason) && /v2\.0\.0/.test(r.reason), JSON.stringify(r));
  check("o arquivo do usuário fica intacto e a pasta não ganha sobra", foto(velho) === antes, readdirSync(velho).join());
  const vazio = pasta(); mkdirSync(vazio);
  await fetchCommand(nome, { bundled: m("2.0.0"), destDir: vazio, appGet });
  check("em pasta vazia nada é gravado", readdirSync(vazio).length === 0, readdirSync(vazio).join());

  servir(nome, "2.0.0", real("2.0.0"), semVersao());
  const sem = pasta(); mkdirSync(sem);
  const rs = await fetchCommand(nome, { bundled: m("2.0.0"), destDir: sem, appGet });
  check("artefato sem versão legível: recusa fechada, nada gravado", rs.ok === false && /ilegível|ausente/.test(rs.reason) && readdirSync(sem).length === 0, JSON.stringify([rs, readdirSync(sem)]));

  servir(nome, "2.0.0", real("2.0.0"), b200);
  servir(nome, "3.1.0", real("3.1.0"), b310);
  const dv = pasta(); mkdirSync(dv);
  const rv = await fetchCommand(nome, { bundled: m("2.0.0"), version: "3.1.0", destDir: dv, appGet });
  check("--version explícito: vale a versão pedida, não a do manifest", rv.ok === true && rv.version === "3.1.0" && readFileSync(join(dv, real("3.1.0"))).equals(b310), JSON.stringify(rv));
  servir(nome, "3.2.0", real("3.2.0"), b200);
  const dw = pasta(); mkdirSync(dw);
  const rw = await fetchCommand(nome, { bundled: m("2.0.0"), version: "3.2.0", destDir: dw, appGet });
  check("--version explícito com o artefato de outra versão: recusa", rw.ok === false && /v2\.0\.0/.test(rw.reason) && /v3\.2\.0/.test(rw.reason) && readdirSync(dw).length === 0, JSON.stringify([rw, readdirSync(dw)]));

  servir(nome, "2.0", real("2.0"), b200);
  const dm = pasta(); mkdirSync(dm);
  const rm = await fetchCommand(nome, { bundled: m("2.0"), destDir: dm, appGet });
  check("versão do app no manifest que não é semver: recusa", rm.ok === false && /semver/.test(rm.reason) && readdirSync(dm).length === 0, JSON.stringify([rm, readdirSync(dm)]));
}

globalThis.fetch = globalFetch;
rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
