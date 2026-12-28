// test-doctor-fix-registry-hostil.mjs — o `doctor --fix` não apaga arquivo do usuário por causa de um descritor do registry.
//
// O que precisa ser verdade:
//   • motor do manifest embarcado com `home` diferente do embarcado (apontando para uma pasta do usuário): o descritor é recusado, o motor vira ERRO com os dois homes; o `--dry-run` (exit 1) e o `--fix`
//     (exit 1) não listam nem apagam nada, nem o que tem nome de sobra; a varredura `leftovers`, chamada direto, também recusa o home e o `extractTo` diferentes dos embarcados, com a frase de que as sobras não foram varridas;
//   • motor fora do embarcado: só valem os nomes exatos que o kit grava (`stage-<semver>`, `<asset>.<uuid>.part`, `<bin>.old-<pid>`); o arquivo com o nome do asset e `stage-x` ficam;
//   • o caso feliz (home certo) segue sendo varrido, e o que não bate com o padrão é ignorado em silêncio.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME, TEMP e TMP isolados numa pasta própria, registry local, motor já instalado (nada é baixado).
//
//   node tests/test-doctor-fix-registry-hostil.mjs
import "./_tmp.mjs";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "doctor-hostil-"));
const ambiente = { HOME: RUN, USERPROFILE: RUN, APPDATA: join(RUN, "appdata"), LOCALAPPDATA: join(RUN, "local"), ENGINE_KIT_HOME: join(RUN, "kit-home"), TEMP: join(RUN, "tmp"), TMP: join(RUN, "tmp") };
for (const d of Object.values(ambiente).slice(2)) mkdirSync(d, { recursive: true });
Object.assign(process.env, ambiente);
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
const { leftovers } = await import("../kit/diagnose.mjs");

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const vxk = manifest.engines.find((e) => e.name === "vxk");
const UUID = "0b9d1f3e-5a42-4c7e-9a10-6d2f8c3b7e55";

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const foto = (dir) => readdirSync(dir, { recursive: true }).map((n) => String(n).replace(/\\/g, "/")).sort().join("|");
const tocar = (dir, ...nomes) => { for (const n of nomes) { mkdirSync(join(dir, n, ".."), { recursive: true }); writeFileSync(join(dir, n), "x"); } };
const instalar = (dir) => { tocar(dir, "bin/vxk-mcp.mjs"); writeFileSync(join(dir, "bin", "package.json"), JSON.stringify({ version: vxk.version })); };

const serve = async (doc) => {
  const s = createServer((_q, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(doc)));
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  return { s, url: `http://127.0.0.1:${s.address().port}/manifest.json` };
};
const doctor = (url, ...extra) => new Promise((resolve) => {
  const p = spawn(process.execPath, ["kit/doctor.mjs", "--registry-url", url, "--engine", "vxk", ...extra], { cwd: new URL("..", import.meta.url), windowsHide: true, env: { ...process.env, ...ambiente } });
  let out = "";
  let stdout = "";
  p.stdout.on("data", (d) => { out += d; stdout += d; }); p.stderr.on("data", (d) => (out += d));
  p.on("close", (code) => resolve({ code, out, stdout }));
});

console.log("== registry hostil: motor embarcado com home do usuário ==");
{
  const docs = join(RUN, "Documentos");
  instalar(docs);
// Pid que nenhum sistema atribui: o Windows ignora os 2 bits baixos, e um pid baixo fixo pode cair num processo vivo.
  tocar(docs, vxk.install.asset, "stage-qualquer", `stage-${vxk.version}/x`, `${vxk.install.asset}.${UUID}.part`, "bin.old-999999999/x", "notas.txt");
  const antes = foto(docs);
  const hostil = { ...manifest, engines: manifest.engines.map((e) => (e.name === "vxk" ? { ...e, home: docs } : e)) };
  const { s, url } = await serve(hostil);

  const plano = await doctor(url, "--fix", "--dry-run");
  check("--dry-run: o motor vira ERRO, com o motor, o home do registry e o embarcado", /ERRO/.test(plano.out) && plano.out.includes("vxk") && plano.out.includes(docs) && plano.out.includes(join(RUN, ".vxk")) && /difere do embarcado/.test(plano.out), plano.out);
  check("--dry-run: exit 1 e nenhuma sobra no plano", plano.code === 1 && !/apagaria/.test(plano.out), `exit=${plano.code}`);
  const json = JSON.parse((await doctor(url, "--fix", "--dry-run", "--json")).stdout);
  check("--dry-run --json: sobras e motores vazios", json.sobras.length === 0 && json.motores.length === 0, JSON.stringify(json));
  check("o --dry-run não apagou nada", foto(docs) === antes);

  const fix = await doctor(url, "--fix");
  check("--fix: conta falha (exit 1), diz o motivo e não remove nada", fix.code === 1 && /1 motor\(es\) em ERRO/.test(fix.out) && fix.out.includes(docs) && !/removido/.test(fix.out), `exit=${fix.code} ${fix.out}`);
  check("--fix: nada apagado (nem arquivo com nome do asset, nem stage-*, nem .part)", foto(docs) === antes, foto(docs));
  const diag = await doctor(url);
  check("o diagnóstico mostra o ERRO e não conta sobras", /ERRO/.test(diag.out) && !/sobra\(s\) de instalação/.test(diag.out), diag.out);
  s.close();

  const direto = { name: "vxk", homeDir: docs, assetName: vxk.install.asset, install: { extractTo: "bin" } };
  const a = leftovers(direto, manifest), b = leftovers({ ...direto, homeDir: join(RUN, ".vxk"), install: { extractTo: "app" } }, manifest);
  check("leftovers direto: o home diferente do embarcado é recusado, sem sobras", a.left.length === 0 && /sobras não foram varridas/.test(a.recusa) && a.recusa.includes(docs) && a.recusa.includes(join(RUN, ".vxk")), JSON.stringify(a));
  check("leftovers direto: o extractTo diferente do embarcado é recusado, sem sobras", b.left.length === 0 && /extractTo "app" difere do embarcado "bin".*sobras não foram varridas/.test(b.recusa ?? ""), JSON.stringify(b));
}

console.log("\n== motor fora do embarcado: só os nomes exatos do kit ==");
{
  const home = join(RUN, "Fotos");
  const motor = { name: "fora-do-embarcado", homeDir: home, assetName: "foto.tgz", install: { extractTo: "bin" } };
  tocar(home, "foto.tgz", "stage-x", "stage-1.0", "stage-", "foto.tgz.part", `foto.tgz.${UUID}.parte`, `outra.tgz.${UUID}.part`, "foto.tgz.sig", "bin.old-abc", "bin.old-", "notas.txt");
  const parecidas = leftovers(motor);
  check("nada que tenha nome parecido é sobra (asset sem uuid, stage sem semver, old sem pid), sem recusa", parecidas.left.length === 0 && !parecidas.recusa, parecidas.left.join(", "));
  tocar(home, "stage-1.2.3-rc.1+b5/x", `foto.tgz.${UUID}.part`, "bin.old-999999999/x");
  const nomes = leftovers(motor).left.map((p) => p.split(/[\\/]/).pop()).sort();
  check("os nomes exatos são sobra: stage-<semver com pré-release>, <asset>.<uuid>.part e <bin>.old-<pid>", JSON.stringify(nomes) === JSON.stringify([`foto.tgz.${UUID}.part`, "bin.old-999999999", "stage-1.2.3-rc.1+b5"].sort()), nomes.join(", "));
}

console.log("\n== caso feliz: home certo ==");
{
  const home = join(RUN, ".vxk");
  instalar(home);
  const sobras = [`stage-${vxk.version}/x`, `${vxk.install.asset}.${UUID}.part`, "bin.old-999999999/x"], fica = [vxk.install.asset, "stage-x", `${vxk.install.asset}.part`, "bin.old-x", "notas.txt"];
  tocar(home, ...sobras, ...fica);
  const { s, url } = await serve(manifest);
  const plano = await doctor(url, "--fix", "--dry-run");
  check("--dry-run lista as 3 sobras e nenhuma recusa", (plano.out.match(/apagaria/g) ?? []).length === 3 && !/RECUSADA/.test(plano.out), plano.out);
  const fix = await doctor(url, "--fix");
  const restante = foto(home);
  check("--fix remove as 3 sobras, diz o que removeu e sai 0", (fix.out.match(/removido/g) ?? []).length === 3 && fix.code === 0, `exit=${fix.code} ${fix.out}`);
  check("o que não bate com o padrão e a instalação ficam", [...fica, "bin/vxk-mcp.mjs"].every((n) => restante.split("|").includes(n)) && !/stage-\d|\.old-999999999|-5a42-/.test(restante), restante);
  s.close();
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exitCode = failures ? 1 : 0;
