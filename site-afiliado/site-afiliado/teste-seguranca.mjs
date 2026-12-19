// Uso: node teste-seguranca.mjs
// Simula alguém (ou uma loja) colocando código malicioso em nome, link, imagem etc. e confere se o site barra tudo.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import {execFileSync} from "node:child_process"; import {fileURLToPath} from "node:url"; import {createHash} from "node:crypto";
const aqui=path.dirname(fileURLToPath(import.meta.url));
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"seg-"));
for(const f of ["atualizar.mjs","estilo.css","modelo-index.html","ajustes.json"]) fs.copyFileSync(path.join(aqui,f),path.join(tmp,f));
fs.writeFileSync(path.join(tmp,"monitorados.json"),JSON.stringify([
 {id:"x1",nome:"<img src=x onerror=alert(1)>",loja:"\"><script>alert(2)</script>",categoria:"\" onmouseover=\"alert(3)",link:"https://exemplo.com/a?b=\"><svg onload=alert(4)>",preco:100,imagem:"https://exemplo.com/i.jpg\" onerror=\"alert(5)",analise:"<script>alert(6)</script>",pros:["<b onclick=alert(7)>x</b>"],destaques:["</li><script>alert(8)</script>"]},
 {id:"x2",nome:"Link javascript",link:"javascript:alert(9)",preco:50},
 {id:"../../hack",nome:"Id traversal",link:"https://exemplo.com/z",preco:70,imagem:"javascript:alert(10)"},
 {id:"x4",nome:"Link data",link:"data:text/html,<script>alert(11)</script>",preco:10}
]));
execFileSync(process.execPath,["atualizar.mjs"],{cwd:tmp,env:{...process.env,SEM_REDE:"1"},stdio:"pipe"});
const falhas=[], ok=(c,m)=>{if(!c)falhas.push(m)};
const htmls=[]; const ler=d=>{for(const f of fs.readdirSync(d,{withFileTypes:true})){const c=path.join(d,f.name); f.isDirectory()?ler(c):f.name.endsWith(".html")&&f.name!=="modelo-index.html"&&htmls.push(c)}}; ler(tmp);
const rel=f=>path.relative(tmp,f);
const perigos=["<script>alert","<img src=x","<svg onload","<b onclick","\" onerror=\"","\" onmouseover=\"","javascript:","data:text/html"];
for(const f of htmls){
  const h=fs.readFileSync(f,"utf8"), n=rel(f);
  for(const x of perigos) ok(!h.includes(x),`${n}: conteúdo perigoso passou: ${x}`);
  ok(!/\sstyle=["']/.test(h),`${n}: tem style inline (a política de segurança bloqueia)`);
  const cspM=h.match(/Content-Security-Policy" content="([^"]+)"/); ok(cspM,`${n}: sem política de segurança (CSP)`);
  const scripts=[...h.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
  if(n!=="index.html") ok(scripts.length===0,`${n}: não deveria ter script`);
  if(cspM){
    const sp=cspM[1].match(/script-src ([^;]+)/)[1];
    ok(!/unsafe-inline|unsafe-eval/.test(sp),`${n}: CSP permite script inseguro`);
    for(const s of scripts) ok(sp.includes("'sha256-"+createHash("sha256").update(s[1]).digest("base64")+"'"),`${n}: script sem hash na CSP`);
  }
}
ok(!fs.existsSync(path.join(tmp,"p","x2.html")),"produto com link javascript: não foi bloqueado");
ok(!fs.existsSync(path.join(tmp,"p","x4.html")),"produto com link data: não foi bloqueado");
ok(fs.existsSync(path.join(tmp,"p","x1.html")),"produto x1 deveria existir (com texto escapado)");
ok(!fs.existsSync(path.join(tmp,"..","hack.html"))&&!fs.existsSync(path.join(tmp,"hack.html")),"id malicioso escapou da pasta p/");
ok(fs.readdirSync(path.join(tmp,"p")).every(a=>/^[\w-]+\.html$/.test(a)),"nome de arquivo inseguro em p/");
console.log("Pasta do teste:",tmp);
if(falhas.length){console.log("\nFALHAS:\n - "+falhas.join("\n - "));process.exit(1)}
console.log(`\nTODOS OS TESTES PASSARAM (${htmls.length} páginas verificadas, ${perigos.length} ataques simulados).`);
