import "./_tmp.mjs";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { leftovers, alive } from "../kit/diagnose.mjs";

let falhas = 0;
const check = (nome, ok, extra = "") => {
  console.log(ok ? `  OK   ${nome}` : ` FALHA ${nome} ${extra}`);
  if (!ok) falhas++;
};

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const emb = manifest.engines.find((x) => x.runtime?.runtimeFile);
const motor = (runtimeFile) => ({
  name: emb.name,
  homeDir: emb.home.replace("~", homedir()),
  assetName: "x.tgz",
  install: { ...emb.install },
  runtime: { ...emb.runtime, runtimeFile },
});

for (const v of [5, {}, ["outro"], true]) {
  let r;
  try {
    r = leftovers(motor(v), manifest);
  } catch (e) {
    r = { lancou: e.message };
  }
  check(`runtimeFile ${JSON.stringify(v)}: recusa a varredura em vez de lançar`, !r.lancou && r.left?.length === 0 && /runtime\.runtimeFile/.test(r.recusa ?? ""), JSON.stringify(r));
}

check("pid 0 não conta como vivo (kill(0) sinaliza o grupo de processos)", alive(0) === false);
check("o pid deste processo é vivo", alive(process.pid) === true);

if (falhas) {
  console.log(`\n== ${falhas} FALHA(S) ==`);
  process.exit(1);
}
console.log("\n== TUDO VERDE ==");
