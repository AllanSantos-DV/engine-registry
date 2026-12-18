// test-doctor-fix-ilegivel.mjs — `doctor --verify --fix` repara a instalação que a conferência marca ILEGÍVEL, como a ADULTERADA.
//
// O que precisa ser verdade:
//   • instalação com package.json legível e o registro de hashes corrompido (ou com link, físico ou simbólico, em bin) é ILEGÍVEL só no --verify; o plano do --fix --dry-run diz `reparar`
//     e o --fix de verdade reprovisiona (não reusa a instalação por ter o package.json legível), sai 0 e o --verify seguinte fica OK;
//   • ILEGÍVEL com a versão oferecida em quarentena não é reparado: o --fix diz isso, conta falha e sai 1, como o ADULTERADO.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA e ENGINE_KIT_HOME isolados, registry e downloads de memória (o .tgz é real), o CLI roda numa cópia do kit sem rede.
//
//   node tests/test-doctor-fix-ilegivel.mjs
import "./_tmp.mjs";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ee-dfix-ileg-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, APPDATA: join(RUN, "appdata"), LOCALAPPDATA: join(RUN, "local-app-data"), ENGINE_KIT_HOME: KIT_HOME });
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { FILES_MANIFEST, hashTree } = await import("../kit/provision.mjs");
const { recordSwap } = await import("../kit/trust.mjs");
const { registry, preinstalar, homeOf, instalado } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
const bin = (n) => join(homeOf(n), "bin");
const comRegistro = (n) => { preinstalar(n, "1.0.0"); writeFileSync(join(bin(n), FILES_MANIFEST), JSON.stringify(hashTree(bin(n)))); };

const reg = registry({ "i-manifesto": "1.0.0", "i-link": "1.0.0", "i-fisico": "1.0.0", "i-quar": "1.1.0" });
comRegistro("i-manifesto");
comRegistro("i-link");
comRegistro("i-fisico");
comRegistro("i-quar");

linkSync(join(bin("i-fisico"), "package.json"), join(bin("i-fisico"), "atalho.json"));
let linkCriado = true;
try { symlinkSync(join(bin("i-link"), "package.json"), join(bin("i-link"), "atalho.json"), "file"); }
catch (e) { linkCriado = false; console.log(`AVISO symlinkSync não permitido neste ambiente (${e.code}): caso do link simbólico PULADO`); }
writeFileSync(join(bin("i-manifesto"), FILES_MANIFEST), "{corrompido");
recordSwap("i-quar", "1.1.0", "1.0.0", "rollback");
writeFileSync(join(bin("i-quar"), FILES_MANIFEST), "{corrompido");

const { cli } = await criarCliOffline(RUN, { manifest: reg.manifest, artefatos: reg.artefatos, kitHome: KIT_HOME, env: { ENGINE_KIT_NO_AUTO_UPDATE: "0" } });
const verify = (n) => cli("doctor", "--engine", n, "--verify", "--exit-por-erro", "--json");

const casos = [["registro de hashes corrompido", "i-manifesto"], ["link físico em bin", "i-fisico"], ...(linkCriado ? [["link simbólico em bin", "i-link"]] : [])];
for (const [rotulo, n] of casos) {
  console.log(`\n== ${rotulo}, package.json legível ==`);
  const antes = json(verify(n).stdout);
  check("o --verify marca ILEGÍVEL e o exit-por-erro sai 1", antes?.[0]?.state === "ILEGÍVEL" && verify(n).status === 1, JSON.stringify(antes));
  const plano = json(cli("doctor", "--fix", "--dry-run", "--verify", "--engine", n, "--json").stdout);
  check("o plano do --fix --dry-run diz reparar", plano?.motores?.[0]?.acao === "reparar", JSON.stringify(plano));
  const f = cli("doctor", "--fix", "--verify", "--engine", n);
  check("o --fix reinstala e sai 0, sem FALHA", f.status === 0 && new RegExp(`OK   ${n} v1\\.0\\.0`).test(f.stdout) && !/ FALHA /.test(f.stdout), f.stdout + f.stderr);
  check("o --verify seguinte fica OK com exit 0", json(verify(n).stdout)?.[0]?.state === "OK" && verify(n).status === 0, verify(n).stdout);
  check("o motor segue na mesma versão", instalado(n) === "1.0.0", String(instalado(n)));
}

console.log("\n== ILEGÍVEL com a versão oferecida em quarentena ==");
{
  const exe = join(bin("i-quar"), FILES_MANIFEST);
  const f = cli("doctor", "--fix", "--verify", "--engine", "i-quar");
  check("o --fix diz que nada foi reparado e como reinstalar, e sai 1", f.status === 1 && f.stdout.includes("ILEGÍVEL e v1.1.0 em quarentena: nada foi reparado (--version 1.1.0 reinstala)"), f.stdout + f.stderr);
  check("conta falha: o rodapé não diz conciliado", /== 1 falha\(s\) ==/.test(f.stdout) && !/conciliado/.test(f.stdout), f.stdout);
  check("a instalação e o registro seguem como estavam", readFileSync(exe, "utf8") === "{corrompido" && instalado("i-quar") === "1.0.0");
}

rmSync(RUN, { recursive: true, force: true });
console.log(failures ? `\n== ${failures} FALHA(S) ==` : "\n== TUDO VERDE ==");
process.exit(failures ? 1 : 0);
