// Uso:  node atualizar.mjs                      -> consulta as lojas e atualiza o site
//       node atualizar.mjs preco ID 349,90      -> você informa o preço novo de um produto "manual"
import fs from "node:fs";
import {createHash} from "node:crypto";
const ler=(f,d)=>fs.existsSync(f)?JSON.parse(fs.readFileSync(f,"utf8")):d;
const L=ler("monitorados.json",[]), H=ler("historico.json",{});
const agora=Date.now(), DIA=864e5;
const [,,cmd,cid,val]=process.argv;
for(const p of L) p.id??="p"+createHash("md5").update(p.link||"").digest("hex").slice(0,8);
for(const p of L) p.id=String(p.id).replace(/[^\w-]/g,"-");   // id vira nome de arquivo: só letras, números, _ e -

if(cmd==="preco"){
  const p=L.find(x=>x.id===cid); if(!p){console.error("ID não encontrado: "+cid);process.exit(1)}
  p.precoManual=Number(String(val).replace(",","."));
  p.precoManualEm=new Date().toISOString();
  fs.writeFileSync("monitorados.json",JSON.stringify(L,null,2));
}

/* ---------- FONTES DE PREÇO (só caminhos permitidos pelas lojas) ---------- */
let tokenML;
async function mlToken(){
  const {ML_CLIENT_ID:i,ML_CLIENT_SECRET:s}=process.env;
  if(!i||!s) throw new Error("faltam ML_CLIENT_ID / ML_CLIENT_SECRET");
  const r=await fetch("https://api.mercadolibre.com/oauth/token",{method:"POST",
    headers:{"content-type":"application/x-www-form-urlencoded",accept:"application/json"},
    body:new URLSearchParams({grant_type:"client_credentials",client_id:i,client_secret:s})});
  if(!r.ok) throw new Error("token ML "+r.status);
  return (await r.json()).access_token;
}
const fontes={
  async mercadolivre(p){
    tokenML??=await mlToken();
    const h={authorization:"Bearer "+tokenML}, u=`https://api.mercadolibre.com/items/${p.ref}`;
    const [s,i]=await Promise.all([fetch(u+"/sale_price?context=channel_marketplace",{headers:h}),fetch(u,{headers:h})]);
    if(!s.ok) throw new Error("ML sale_price "+s.status);
    const a=await s.json(), it=i.ok?await i.json():{};
    const rv=await fetch(u.replace("/items/","/reviews/item/")+"?limit=5",{headers:h}).then(x=>x.ok?x.json():null).catch(()=>null);
    const avaliacoes=rv?.paging?.total>0&&rv.rating_average?{media:Math.round(rv.rating_average*10)/10,total:rv.paging.total,
      itens:(rv.reviews||[]).filter(x=>x.content).slice(0,3).map(x=>({nota:x.rate,titulo:x.title||x.tittle,texto:x.content.slice(0,280),data:(x.date_created||"").slice(0,10)}))}:undefined;
    return {avaliacoes,preco:a.amount,titulo:it.title,imagem:it.thumbnail?.replace("http:","https:"),
            disponivel:it.status?it.status==="active":true};
  },
  async manual(p){
    if(!(p.precoManual>0)) throw new Error("sem precoManual");
    return {preco:p.precoManual,manual:true,em:p.precoManualEm?Date.parse(p.precoManualEm):undefined};
  }
};
async function avisa(t){
  const {TG_TOKEN:k,TG_CHAT:c}=process.env; if(!k||!c) return;
  await fetch(`https://api.telegram.org/bot${k}/sendMessage`,{method:"POST",
    headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:c,text:t})});
}

/* ---------- ATUALIZA ---------- */
const ok=H._ok??={}, meta=H._meta??={}, saida=[], avisos=[];

/* ---------- DESCOBRE NOME, FOTO E LOJA SÓ PELO LINK (igual à prévia de link do WhatsApp) ---------- */
const UA={"user-agent":"Mozilla/5.0 (compatible; LinkPreviewBot/1.0)","accept-language":"pt-BR,pt;q=0.9"};
const LOJAS=[[/amazon\.|amzn\./,"Amazon"],[/mercadoli[bv]re|meli\.la/,"Mercado Livre"],[/magalu|magazineluiza/,"Magalu"],[/kabum/,"KaBuM!"],[/shopee/,"Shopee"],[/aliexpress/,"AliExpress"]];
const CATS=[[/fone|headset|earbud|caixa de som|soundbar/i,"Áudio"],[/teclado|mouse|webcam|mousepad/i,"Periféricos"],[/celular|smartphone|iphone|galaxy|redmi|moto g|xiaomi|poco |motorola|realme|infinix/i,"Celulares"],[/ssd|notebook|monitor|placa de v[ií]deo|processador|mem[oó]ria ram/i,"Computador"],[/smartwatch|rel[oó]gio|band/i,"Wearables"],[/carregador|cabo|power ?bank|capa|pel[ií]cula/i,"Acessórios"]];
const dec=t=>t?.replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#0?39;|&#x27;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">");
const meta1=(h,k)=>(h.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]*content=["']([^"']+)["']`,"i"))||h.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${k}["']`,"i")))?.[1];
const limpa=t=>dec(t)?.replace(/^Amazon\.com\.br\s*:\s*/i,"").replace(/\s*[|–—]\s*.*$/,"").trim().slice(0,90);
async function descobrir(p){
  if(process.env.SEM_REDE) throw new Error("sem rede (teste)");
  if(!process.env.TESTE){const u=new URL(p.link); if(u.protocol!=="https:"||/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[)/.test(u.hostname)) throw new Error("link bloqueado (só https público)")}
  const res=await fetch(p.link,{headers:UA,redirect:"follow",signal:AbortSignal.timeout(15000)});
  const url=res.url, html=res.ok?(await res.text()).slice(0,500000):"";
  const mlb=url.match(/MLB-?(\d{6,})/i);
  return {ml:mlb&&"MLB"+mlb[1],
    nome:limpa(meta1(html,"og:title")||html.match(/<title[^>]*>([^<]+)/i)?.[1]),
    imagem:dec(meta1(html,"og:image")||meta1(html,"twitter:image")),
    loja:LOJAS.find(([re])=>re.test(url))?.[1]||new URL(url).hostname.replace(/^www\./,"")};
}
for(const p of L){
  const m=meta[p.id]??={};
  if(p.link&&!/^(COLE|#)/.test(p.link)&&(!m.tentou||(!m.nome&&agora-m.tentou>DIA))){   // 1 vez; se falhar, tenta de novo 1x por dia
    m.tentou=agora;
    try{Object.assign(m,await descobrir(p))}catch(e){console.error("[link]",p.id,e.message)}
  }
  p.loja??=m.loja||"Loja"; p.precoManual??=p.preco;
  p.fonte??=m.ml?"mercadolivre":"manual"; if(m.ml) p.ref??=m.ml;
  p.categoria??=CATS.find(([re])=>re.test(p.nome||m.nome||""))?.[1]??"Outros";
}
const brl=n=>n.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
for(const p of L){
  let r; try{ r=await (fontes[p.fonte]??(()=>{throw new Error("fonte desconhecida")}))(p) }catch(e){ console.error("[falhou]",p.id,e.message) }
  const h=H[p.id]??=[];
  if(r?.preco>0){
    if(!h.length||h.at(-1).p!==r.preco) h.push({d:agora,p:r.preco});
    if(h.length>200) h.splice(0,h.length-200);
    if(!r.manual) ok[p.id]=agora; else if(r.em) ok[p.id]=r.em;
    if(r.titulo) Object.assign(meta[p.id],{nome:r.titulo,imagem:r.imagem});
    if(r.avaliacoes) meta[p.id].avaliacoes=r.avaliacoes;
  }
  if(!h.length) continue;
  const at=h.at(-1), ant=h.at(-2);
  const baixou=!!ant&&at.p<ant.p&&agora-at.d<2*DIA;
  if(baixou&&at.d===agora) avisos.push(`Baixou! ${p.nome||meta[p.id]?.nome||p.id}\nDe ${brl(ant.p)} por ${brl(at.p)}\n${p.link}`);
  const ref=Math.max(...h.filter(x=>agora-x.d<30*DIA).map(x=>x.p));
  const j60=h.filter(x=>agora-x.d<60*DIA).map(x=>x.p);
  saida.push({
    id:p.id, hist:h.slice(-90), avaliacoes:meta[p.id]?.avaliacoes, destaques:p.destaques, analise:p.analise, pros:p.pros, contras:p.contras, nota:p.nota,
    nome:p.nome||limpa(meta[p.id]?.nome)||"Produto sem nome", loja:p.loja, categoria:p.categoria, preco:at.p,
    precoAntigo:ref>at.p?ref:(p.precoDe>at.p?p.precoDe:undefined),   // referência = maior preço registrado em 30 dias
    precoAnterior:baixou?ant.p:undefined, baixou,
    menorPreco:j60.length>1&&at.p<=Math.min(...j60)&&j60.some(x=>x>at.p),
    link:p.link, imagem:p.imagem||meta[p.id]?.imagem||"", parcelas:p.parcelas, termina:p.termina,
    conferidoEm:new Date(ok[p.id]??at.d).toISOString().slice(0,10),
    maisVendido:p.maisVendido, destaque:p.destaque, disponivel:r?r.disponivel!==false:true
  });
}
fs.writeFileSync("historico.json",JSON.stringify(H));
/* ---------- CONSTRÓI O SITE: index.html + uma página por produto (funciona até sem JavaScript) ---------- */
const CSSRAW=fs.readFileSync("estilo.css","utf8"), CSS="<style>"+CSSRAW+"</style>";   // CSS dentro de cada página: abre sozinha em qualquer lugar
const S={nome:"Minha Loja",faixa:"",whatsapp:"",email:"",instagram:"",responsavel:"",dominio:"",amazonAssociado:false,...ler("ajustes.json",{})};
const httpsOk=u=>{try{return new URL(u).protocol==="https:"}catch{return false}};
for(const k of ["whatsapp","instagram","dominio"]) if(S[k]&&!httpsOk(S[k])){console.error("[ajustes]",k,"precisa começar com https://");S[k]=""}
if(!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(S.email||"")) S.email="";
const norm=s=>String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const dd=d=>d?new Date(d+"T12:00:00").toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit"}):"";
const off=p=>p.precoAntigo>p.preco?Math.round((1-p.preco/p.precoAntigo)*100):0;
const est=n=>{const k=Math.round(n);return "★".repeat(k)+"☆".repeat(5-k)};
const num=n=>String(n).replace(".",",");
const pic=p=>`<div class="pic">${p.imagem?`<img referrerpolicy="no-referrer" src="${esc(p.imagem)}" alt="${esc(p.nome)}" width="500" height="500" loading="lazy">`:`<div class="ph">${esc(p.categoria)}<br>(sem foto)</div>`}</div>`;
const selos=p=>(off(p)?`<span class="off">-${off(p)}%</span>`:"")+(p.baixou?`<span class="sel ok">Acabou de baixar</span>`:p.maisVendido?`<span class="sel">Mais vendido</span>`:"");
const precoHTML=p=>`<div class="price">${off(p)?`<del>${brl(p.precoAntigo)}</del>`:""}<b>${brl(p.preco)}</b>${p.baixou?`<em>Baixou! Era ${brl(p.precoAnterior)}</em>`:off(p)?`<em>Você economiza ${brl(p.precoAntigo-p.preco)}</em>`:""}${p.parcelas?`<div class="seen">ou ${esc(p.parcelas)}</div>`:""}${p.menorPreco?`<div class="seen">Menor preço dos últimos 60 dias</div>`:""}${p.termina?`<div class="timer">Oferta até ${new Date(p.termina).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Sao_Paulo"})}</div>`:""}</div>`;
const estrelasHTML=a=>a?`<div class="stars" aria-label="Nota ${num(a.media)} de 5">${est(a.media)} <span>${num(a.media)} (${a.total})</span></div>`:"";
const card=p=>`<a class="card" href="p/${p.id}.html" data-cat="${esc(p.categoria)}" data-preco="${p.preco}" data-off="${off(p)}" data-baixou="${p.baixou?1:0}" data-q="${esc(norm(p.nome+" "+p.loja+" "+p.categoria))}"><div class="pic-wrap">${pic(p)}${selos(p)}</div><div class="info"><span class="store">Vendido por ${esc(p.loja)}</span><h3>${esc(p.nome)}</h3>${estrelasHTML(p.avaliacoes)}${precoHTML(p)}<div class="seen">Preço conferido em ${dd(p.conferidoEm)}</div><span class="btn btn-p">Ver detalhes</span></div></a>`;
function grafico(h){
  if(h.length<3) return `<p class="seen">O histórico de preço deste produto começa a ser registrado agora. Volte em alguns dias.</p>`;
  const ps=h.map(x=>x.p),mn=Math.min(...ps),mx=Math.max(...ps),t0=h[0].d,t1=h.at(-1).d;
  const X=d=>10+(d-t0)/((t1-t0)||1)*570, Y=v=>mx===mn?55:100-(v-mn)/(mx-mn)*90;
  const pts=h.map((x,i)=>(i?`${X(x.d)},${Y(h[i-1].p)} `:"")+`${X(x.d)},${Y(x.p)}`).join(" ")+` 590,${Y(h.at(-1).p)}`;
  return `<svg class="chart" viewBox="0 0 600 110" role="img" aria-label="Gráfico do histórico de preço"><polyline points="${pts}" fill="none" stroke="var(--primary)" stroke-width="3" stroke-linejoin="round"/></svg><p class="seen">Menor: ${brl(mn)} · Maior: ${brl(mx)} · registrado desde ${new Date(t0).toLocaleDateString("pt-BR")}</p>`;
}
const compra=p=>`href="${esc(p.link)}" target="_blank" rel="sponsored noopener noreferrer"`;
function avaliacoesHTML(p){
  const a=p.avaliacoes;
  if(!a) return `<p>A ${esc(p.loja)} não libera as avaliações dos compradores para outros sites, por isso não consigo exibi-las aqui.${p.analise||p.pros?.length?" Veja a minha análise acima.":""} Quem quiser ler as opiniões de quem comprou encontra no anúncio: <a ${compra(p)}>ver na ${esc(p.loja)}</a>.</p>`;
  return `<div class="resumo"><b>${num(a.media)}</b><div class="stars">${est(a.media)}</div><span>${a.total} avaliações no ${esc(p.loja)}</span></div>`
   +a.itens.map(i=>`<article class="rev"><div class="stars">${est(i.nota)}</div>${i.titulo?`<h3>${esc(i.titulo)}</h3>`:""}<p>${esc(i.texto)}</p><small>${i.data?new Date(i.data+"T12:00:00").toLocaleDateString("pt-BR"):""}</small></article>`).join("")
   +`<p class="seen">Opiniões de compradores do ${esc(p.loja)}, copiadas por integração oficial como amostra. <a ${compra(p)}>Ler todas na loja</a></p>`;
}
const lista=a=>a?.length?`<ul>${a.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`:"";
const analiseHTML=p=>(p.analise||p.pros?.length||p.contras?.length)?`<section class="sec"><h2>Minha análise</h2>${p.nota?`<div class="resumo"><b>${num(p.nota)}</b><span>minha nota, de 0 a 10</span></div>`:""}${p.analise?`<p>${esc(p.analise)}</p>`:""}<div class="pc">${p.pros?.length?`<div><h3>Gostei</h3>${lista(p.pros)}</div>`:""}${p.contras?.length?`<div><h3>Pontos de atenção</h3>${lista(p.contras)}</div>`:""}</div></section>`:"";
function pagina(p){
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
${csp([])}${FAV}<title>${esc(p.nome)} — ${esc(S.nome)}</title><meta name="description" content="${brl(p.preco)} na ${esc(p.loja)}. Veja avaliações e histórico de preço.">
<meta property="og:title" content="${esc(p.nome)}"><meta property="og:description" content="${brl(p.preco)} na ${esc(p.loja)}"><meta property="og:image" content="${esc(p.imagem)}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=Figtree:wght@400;500;700&display=swap" rel="stylesheet">
${CSS}</head><body class="pg">
<header class="top"><div class="wrap"><a class="logo" href="../index.html">${esc(S.nome)}</a><a class="btn btn-o" href="../index.html#ofertas">Todas as ofertas</a></div></header>
<main><div class="wrap prod"><div class="pic-wrap">${pic(p)}${selos(p)}</div><div>
<span class="store">Vendido por ${esc(p.loja)}</span><h1>${esc(p.nome)}</h1>${p.avaliacoes?`<a class="nolink" href="#avaliacoes">${estrelasHTML(p.avaliacoes)}</a>`:""}
${precoHTML(p)}<div class="seen">Preço conferido em ${dd(p.conferidoEm)}</div>
<a class="btn btn-p big" ${compra(p)}>Comprar na ${esc(p.loja)}</a>
<p class="note">Você será levado ao site da ${esc(p.loja)} para finalizar a compra. O preço pode mudar até lá.</p>
${p.destaques?.length?`<ul class="destaques">${p.destaques.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`:""}</div></div>
<div class="wrap">${analiseHTML(p)}<section class="sec" id="avaliacoes"><h2>Avaliações de compradores</h2>${avaliacoesHTML(p)}</section>
<section class="sec"><h2>Histórico de preço</h2>${grafico(p.hist)}</section></div></main>
${RODAPE}<div class="stick"><b>${brl(p.preco)}</b><a class="btn btn-p" ${compra(p)}>Comprar na ${esc(p.loja)}</a></div></body></html>`;
}

/* ---------- SEGURANÇA, PÁGINAS LEGAIS E EXTRAS ---------- */
const sha=s=>`'sha256-${createHash("sha256").update(s).digest("base64")}'`;
const csp=scripts=>`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${scripts.length?scripts.join(" "):"'none'"}; style-src ${sha(CSSRAW)} https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src https: data:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'">`;
const FAV=`<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#2748FF"/><text x="16" y="23" font-size="20" font-weight="800" text-anchor="middle" fill="#fff" font-family="Arial">${esc((S.nome||"G")[0].toUpperCase())}</text></svg>`)}">`;
const nav=pre=>[["sobre","Sobre"],["contato","Contato"],["privacidade","Privacidade"],["termos","Termos de uso"]].map(([a,b])=>`<a href="${pre}${a}.html">${b}</a>`).join("");
const amazon=()=>S.amazonAssociado?`<p>Como Associado da Amazon, eu ganho com compras qualificadas.</p>`:"";
const rodape=pre=>`<footer><div class="wrap"><strong>${esc(S.nome)}</strong><nav class="fnav" aria-label="Páginas do site">${nav(pre)}</nav><p><b>Aviso de afiliado:</b> este site contém links de afiliados. Se você comprar por eles, posso receber uma comissão, sem custo adicional para você. Preços, estoque e condições são definidos pelas lojas e podem mudar sem aviso.</p>${amazon()}</div></footer>`;
const RODAPE=rodape("../");
const FONTES=`<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=Figtree:wght@400;500;700&display=swap" rel="stylesheet">`;
const shell=(pre,titulo,desc,corpo)=>`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${csp([])}${FAV}<title>${esc(titulo)} — ${esc(S.nome)}</title><meta name="description" content="${esc(desc)}">${FONTES}${CSS}</head><body class="pg"><header class="top"><div class="wrap"><a class="logo" href="${pre}index.html">${esc(S.nome)}</a><a class="btn btn-o" href="${pre}index.html#ofertas">Ver ofertas</a></div></header><main><div class="wrap legal">${corpo}</div></main>${rodape(pre)}</body></html>`;
function paginasExtras(lista){
  const hoje=new Date().toLocaleDateString("pt-BR",{timeZone:"America/Sao_Paulo"});
  const n=esc(S.nome), quem=S.responsavel?esc(S.responsavel):"o responsável pelo site";
  const mail=S.email?`<a href="mailto:${esc(S.email)}">${esc(S.email)}</a>`:"(preencha o e-mail em ajustes.json)";
  if(!S.email) console.error("[aviso] preencha o e-mail em ajustes.json antes de publicar (páginas Contato e Privacidade).");
  const P={
   sobre:["Sobre","Quem faz o site e como ele funciona.",`<h1>Sobre o ${n}</h1><p>O ${n} é um site de curadoria de ofertas de tecnologia, mantido por ${quem}. A ideia é simples: acompanhar os preços nas maiores lojas do Brasil, mostrar o histórico de cada produto e levar você à loja oficial na hora de comprar.</p><h2>Como os preços são conferidos</h2><p>Cada oferta mostra a data da última conferência e um gráfico com o histórico de preço registrado aqui. As lojas mudam preços e estoque o tempo todo, então confira o valor final na tela de compra.</p><h2>Como o site ganha dinheiro</h2><p>Sou afiliado de algumas lojas. Quando você compra pelos links deste site, a loja pode me pagar uma comissão. Isso não aumenta o preço para você. Veja também os <a href="termos.html">termos de uso</a>.</p><h2>Eu vendo os produtos?</h2><p>Não. Todas as compras, pagamentos, entregas, trocas e garantias são feitos diretamente com a loja vendedora.</p>`],
   contato:["Contato","Como falar com o responsável pelo site.",`<h1>Contato</h1><p>Dúvidas, sugestões de produtos ou pedidos sobre seus dados:</p><ul><li>E-mail: ${mail}</li>${S.whatsapp?`<li>WhatsApp: <a href="${esc(S.whatsapp)}" rel="noopener" target="_blank">entrar em contato</a></li>`:""}${S.instagram?`<li>Instagram: <a href="${esc(S.instagram)}" rel="noopener" target="_blank">abrir perfil</a></li>`:""}</ul><p>Sobre uma compra já feita (entrega, troca, garantia), fale diretamente com a loja onde comprou.</p>`],
   privacidade:["Política de privacidade","Quais dados este site trata e quais são os seus direitos.",`<h1>Política de privacidade</h1><p>Atualizada em ${hoje}.</p><h2>Quem é o responsável</h2><p>${n}, mantido por ${quem}. Contato: ${mail}.</p><h2>Dados que o site coleta</h2><p>Este site não tem cadastro, login, formulário nem comentários. Ele não usa cookies próprios nem ferramentas de análise ou de publicidade, e não pede nem guarda dados pessoais seus.</p><h2>Serviços de terceiros</h2><ul><li><b>Hospedagem:</b> o serviço que hospeda o site pode registrar dados técnicos de acesso, como endereço IP, navegador e horário.</li><li><b>Google Fonts:</b> as fontes do site são carregadas dos servidores do Google, que recebem o seu endereço IP.</li><li><b>Lojas parceiras:</b> ao clicar em “Comprar”, você sai deste site. A loja de destino pode gravar cookies de rastreamento de afiliado e tem a própria política de privacidade.</li></ul><h2>Se você me escrever</h2><p>Se enviar e-mail ou mensagem, uso os dados apenas para responder e não os compartilho.</p><h2>Seus direitos (LGPD)</h2><p>Você pode pedir confirmação de tratamento, acesso, correção ou eliminação de dados, entre outros direitos do art. 18 da Lei 13.709/2018, pelo contato acima.</p>`],
   termos:["Termos de uso","Regras de uso do site e aviso sobre links de afiliado.",`<h1>Termos de uso</h1><p>Atualizado em ${hoje}.</p><h2>O que este site é</h2><p>Um guia de ofertas. O ${n} não vende produtos, não recebe pagamentos e não entrega mercadorias.</p><h2>Links de afiliado</h2><p>Os botões de compra levam a lojas parceiras por links de afiliado. Se você comprar, posso receber uma comissão sem custo extra para você.</p><h2>Preços e disponibilidade</h2><p>Preços, estoque, frete e condições são definidos pelas lojas e podem mudar a qualquer momento, inclusive depois da última conferência exibida. Vale o que estiver na página da loja no momento da compra.</p><h2>Avaliações e análises</h2><p>As avaliações exibidas vêm de compradores das lojas, quando disponíveis. As análises e notas marcadas como “minha análise” são opinião do responsável pelo site.</p><h2>Marcas e conteúdo</h2><p>Nomes, marcas e imagens de produtos pertencem aos seus donos e são usados apenas para identificar as ofertas.</p><h2>Responsabilidade</h2><p>Faço o possível para manter as informações corretas, mas não garanto que estejam sempre atualizadas. Problemas com pedido, entrega, troca ou garantia devem ser tratados com a loja vendedora.</p>`]
  };
  for(const [k,[t1,d,c]] of Object.entries(P)) fs.writeFileSync(k+".html",shell("",t1,d,c));
  fs.writeFileSync("404.html",shell("/","Página não encontrada","Esse endereço não existe.",`<h1>Página não encontrada</h1><p>Esse endereço não existe ou o produto saiu do ar.</p><p><a class="btn btn-p" href="/index.html">Ver as ofertas</a></p>`));
  fs.writeFileSync("_headers","/*\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: strict-origin-when-cross-origin\n  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()\n  Strict-Transport-Security: max-age=31536000; includeSubDomains\n  Cross-Origin-Opener-Policy: same-origin\n");
  fs.writeFileSync(".nojekyll","");
  if(S.dominio){
    const d=S.dominio.replace(/\/+$/,""), urls=["","sobre.html","contato.html","privacidade.html","termos.html",...lista.map(p=>`p/${p.id}.html`)];
    fs.writeFileSync("sitemap.xml",`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u=>`<url><loc>${esc(d+"/"+u)}</loc></url>`).join("\n")}\n</urlset>\n`);
    fs.writeFileSync("robots.txt",`User-agent: *\nAllow: /\nSitemap: ${d}/sitemap.xml\n`);
  }
}
function construir(lista){
  lista=lista.filter(p=>{
    if(!(/^(#|COLE)/.test(p.link)||httpsOk(p.link))){console.error("[bloqueado] link precisa começar com https://:",p.id);return false}
    if(p.imagem&&!httpsOk(p.imagem)) p.imagem="";
    return true;
  });
  fs.mkdirSync("p",{recursive:true});
  const ids=new Set(lista.map(p=>p.id+".html"));
  for(const a of fs.readdirSync("p")) if(!ids.has(a)) fs.unlinkSync("p/"+a);
  for(const p of lista) fs.writeFileSync(`p/${p.id}.html`,pagina(p));
  const vis=lista.filter(p=>p.disponivel!==false).sort((a,b)=>(b.baixou?1:0)-(a.baixou?1:0));
  const f=vis.find(p=>p.destaque)||vis[0], nb=vis.filter(p=>p.baixou).length;
  const dest=f?`<span class="tag">${off(f)?`Oferta do dia: -${off(f)}%`:"Destaque"}</span>${pic(f)}<h2>${esc(f.nome)}</h2>${precoHTML(f)}<div class="seen">${esc(f.loja)} · conferido em ${dd(f.conferidoEm)}</div><a class="btn btn-p" href="p/${f.id}.html">Ver detalhes e avaliações</a>`:"";
  const demo=lista.some(p=>/^(#|COLE)/.test(p.link));
  const faixa=nb?`${nb} ${nb>1?"produtos baixaram":"produto baixou"} de preço nas últimas 48 horas`:S.faixa;
  const T={NOME:esc(S.nome),FAIXA:esc(faixa),ZAP:esc(S.whatsapp),ZAPH:S.whatsapp?"":"hidden",DEMOH:demo?"":"hidden",DESTAQUE:dest,CSS,LINKS:nav(""),AMAZON:amazon(),FAV,GRADE:vis.map(card).join("\n")};
  let h=fs.readFileSync("modelo-index.html","utf8");
  for(const k in T) h=h.split(`{{${k}}}`).join(T[k]);
  const hs=[...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>sha(m[1]));
  h=h.split("{{CSP}}").join(csp(hs));
  fs.writeFileSync("index.html",h);
  paginasExtras(lista);
}
construir(saida);
for(const a of avisos) await avisa(a).catch(e=>console.error("telegram",e.message));
for(const p of L) console.log(" -",p.id,"|",(p.nome||limpa(meta[p.id]?.nome)||"(sem nome)").slice(0,55),"|",p.loja);
console.log(`${saida.length} produtos, ${avisos.length} baixaram de preço agora.`);
