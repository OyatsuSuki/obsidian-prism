// Pulse Context Card 3-Tier Layout, Direct Long-Press Drag Reorder & Slim Visibility Strip (Channel 13)
(function(R,F){const A=F(R);if(R)R.__agCsPulseCardLayout=A;if(typeof module==="object"&&module.exports)module.exports=A})(typeof globalThis!=="undefined"?globalThis:window,function(G){"use strict";
const SK="agCs.pulseCardLayout.v1",SA="data-ag-cs-pulse-layout-style",NS="http://www.w3.org/2000/svg",HM=280,Z=s=>s.split("|"),KP=Z("speed|ttft|cache"),BI=Object.freeze(Z("ctx|perf|quota")),II=Object.freeze(Z("model|comp|speed|ttft|cache|subagents")),PL=[["b","ctx"],["b","quota"],...II.map(k=>["i",k])],M=Math,DN=Date.now,DP="data-pvl-",BT="button",SP="span",DV="div",HD="hidden",EXCL="button,a,input,select,.pv-seg,.pv-qsw,.pv-qbtn,.pv-btn,[role=\"button\"]";
const L=Object.fromEntries("editTip:显示与排序设置|顯示與排序設定|Customize Card|表示設定|카드 설정|Personalizar|Personnaliser|Anpassen|Özelleştir~editTitle:显示项|顯示項目|Visible Metrics|表示項目|표시 항목|Elementos|Éléments|Anzeige|Görünenler~dragHint:长按任意板块可拖拽排序|長按任意區塊可拖曳排序|Long-press section to reorder|セクション長押しで並び替え|섹션 길게 눌러 순서 변경|Mantén pulsado para ordenar|Appui long pour réorganiser|Lange drücken zum Sortieren|Sıralamak için uzun basın~reset:恢复默认|恢復預設|Reset|リセット|초기화|Restablecer|Réinit.|Zurück|Sıfırla~ctx:上下文|上下文|Context|コンテキスト|컨텍스트|Contexto|Contexte|Kontext|Bağlam~quota:配额|額度|Quota|枠|할당량|Cuota|Quota|Kontingent|Kota~model:模型|模型|Model|モデル|모델|Modelo|Modèle|Modell|Model~comp:构成条|構成條|Breakdown|内訳|구성|Desglose|Détail|Anteile|Dağılım~speed:速率|速率|Speed|速度|속도|Velocidad|Débit|Tempo|Hız~ttft:首字|首字|TTFT|初回|첫토큰|TTFT|||~cache:缓存|快取|Cache|キャッシュ|캐시|Caché|Cache||Önbellek~subagents:子代理|子代理|Subagents|サブ|서브|Subag.|Sous-ag.|Sub-Ag.|Alt~used:已用|已用|used|使用|사용|usado|utilisé|belegt|dolu~free:剩余|剩餘|free|残り|여유|libre||frei|boş~sys:系统|系統|System|システム|시스템|Sist.|Syst.|System|Sistem~msg:消息|訊息|Messages|会話|메시지|Mensajes|Messages|Nachr.|Mesaj~tool:工具|工具|Tools|ツール|도구|Herram.|Outils|Tools|Araç".split("~").map(x=>{const i=x.indexOf(":");let p="";return[x.slice(0,i),Z(x.slice(i+1)).map(c=>(p=c||p))]}));
const lIdx=(r,w)=>{let s=String(r||"").trim();if(!s||s==="auto")s=String((w||G)?.navigator?.language||"");return/^zh[-_](tw|hant|hk|mo)/i.test(s)?1:/^zh|^yue/i.test(s)?0:({ja:3,ko:4,es:5,fr:6,de:7,tr:8})[s.slice(0,2).toLowerCase()]??2};
const tr=(k,i)=>L[k]?.[i]||L[k]?.[2]||k,mkM=(ks,o)=>Object.fromEntries(ks.map(k=>[k,typeof o?.[k]==="boolean"?o[k]:!0])),dP=()=>({order:[...BI],blocks:mkM(BI),items:mkM(II)});
const nP=r=>{if(!r||typeof r!=="object")return dP();const o=[];if(Array.isArray(r.order))for(const id of r.order)if(BI.includes(id)&&!o.includes(id))o.push(id);for(const id of BI)if(!o.includes(id))o.push(id);const b=mkM(BI,r.blocks),it=mkM(II,r.items),hp=KP.some(k=>it[k]);b.perf=hp?b.perf:!1;if(!b.ctx&&!b.quota&&!(b.perf&&hp))b.ctx=!0;return{order:o,blocks:b,items:it}};
const loadP=st=>{try{const s=st?.getItem?.(SK);return s?nP(JSON.parse(s)):dP()}catch{return dP()}},saveP=(st,p)=>{try{st?.setItem?.(SK,JSON.stringify(p))}catch{}};
const CSS=(()=>{const T="var(--|.pvl-|#context-card[data-pvl=\"1\"]|color-mix(in srgb,$0|{display:inline-flex;align-items:|{display:flex;flex-direction:column;gap:|!important|;border-radius:|;font-variant-numeric:tabular-nums|background:|color:$0|}:host([data-pv-motion=\"subtle\"]) $1edit|;white-space:nowrap|s $0ez,cubic-bezier(.22,1,.36,1))|transition:|eight:|grid-template-rows|px;border:1px solid $0b);$9$|overflow:hidden;text-overflow:ellipsis$c|{display:flex;align-items:|;justify-content:space-between;gap:8px|font-size:|transform|;min-width:0|;padding:|opacity|;font-w$f|[data-|}$1|s ease-|:none|visibility|);border-color:$3ac) |px,calc(100vw - 24px))$6$o13px 15px 14px|margin|hidden|transparent|;line-h$f1.|;user-select$u;-webkit-user-select$u|px$|{display|center|;$amu)|;cursor:pointer|;flex-wrap:wrap|$rpvl-drag=\"1\"]|$schip[aria-pressed=\"true\"]|width:|$3ac) |filter|px solid $|;font:500 10.5px/1 $0ui)$|;$m:translate|$2$rag-pulse-vial-mode=\"|}:host($rpv-light=\"1\"]) |border|$tin,$|);box-shadow:0 12px 2|edit|;gap:|$D7999px;$9|;position:relative$|px;h$f|$6}$2 .pv-| .1|cfg-btn|%,$0b))|line|;flex$u$s|;pointer-events|),0 0 0 1px $M2|rgba(15,23,42,.|[$z]|:is($1|scale(|)$spct$rwarn=\"|7999$h0ct)$G$|$Uv 0s ?5ar?2|-in{$m$u;$N$u|,$1|px |\"]{$|px;$|;$e$|;$p:|min-h$f|base?5$|$2>#context-|;overflow:$z|:not(|-top:|%,$A)|{$l10|schip|sblk$|?24$|:12$D6|:hover|$Dq600|$4$F$X|);$N:blur(|leg-dots?|::before{|$9$|grid|0ac)|$s$W|$Dn$|tion|?26s|$j$F$|content:|H;$e.14s| .24$d,$|$Do8?i10|kpi?r?a)|?xtout,$|;$a|px$|.5?|$h3f) 3?|10?|?jLmin(|%,$0ct)|visible|?a>$1$W|leg-tip|$sdeck$|1$O0d)$".split("|"),K="0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";let s="$Rvial?Y436$x 128$D6;?n242$D6}$Rbar?Y324$x$6}?psummary,?ptokens,$2>dl?r.stats-?G),$2 .pv-bw .pv-tl$E$u?1bw{$y:0?1qt{$y?s0$6$o0$6;$T?s0?1rail{$L104$D6;top?y;bottom?y;left?y$s?3$4$F;justify-?N$F;$L22?022$Do0$?e?O?6?3?z?h?3[aria-expanded=\"true?jaf$w52?4;?FM14?Z)}?b?3?hchip?hrst):focus-^0{out?5:2$O?H;out?5-offset:1$Ds$W$E:?G$6;$g:1fr;$y:2?i0 ?Xkv:^0?7:auto?lg?Py?Pv 0s?I?a{$g:0fr;$y:0;$v:$z?7$u?lg?26$Uy?26?f6s?I-in{?n0?q?m1$QY(0) ?c1?C0);$m-origin:top right?lp .2$d,$m .24s $0ls,cubic-bezier(.22,1.22,.36,1)),$N .2$d?I^1-in{$p:0$QY(-4px) ?c.965?C4px)?lp?xUm?xUN?xtin?I-box$56?Q$D79?WVt}?bblk?hmodel?hcomp?h^2?h?Dhkpi)?a$E$u$6$seh?Mk$set?u?VA?Tlb)$srst{$T:0;?FA$o2?i5$D75?UPG$H$srst?z{$af);?F0hv)$?vs$E:flex$I$X5$D?v?B4?V021$Do0 8$D?eP?O$?v?E?N\"\";$L4?V04.5$YcurrentColor?m.28$?v?z{$af$w35?4$K{?FM15?Z$w48?4?Tf)$q600$K?E?F?H?m1$shint?u?UG?m.76$B25^3511?ky?s2?UZ?w57?JZ79px;touch-ac?K:pan-y?lm?L,$p?L$?wrsep=\"1\"]{padding:?Xi0 0;$T?s^470$?wrpvl-arm=\"1?jm:?c.992)?m.94$C^3rpvl-dragging=\"1\"] $1blk?r$J){$p:.74$?wJ{z-index:6;cursor:grabbing$C$Q3d(0,$0pvl-dy,0px),0) ?c1.018)$7?XQ?ky:-8?i-?XkT:1$OM54?4;?FM9%,$0bg,#141722)$V8?i-8?irgba(0,0,0,.55?84?t;$ebox-shadow?L,$T-color?L$sctx-top$j?ok$n$sctx-l$4?oX6?JI$spct{$l20?A$B05;letter-spacing:-.03em$8?Tf?d1?jawn?d2?jaer)$ssub{$l11?UG$8$c$stok{font:500 11px/1.2 $0mo)?Tlb)$8$c?6model?MX6$Dn;$l11.5$Dq500?Tch)$B3$smdot{$L5?05$Y$?H?m.85?6mtxt{$i$n$scomp$55?Jsleg?Mk;?n15?kl?XVUG$8$s?DB?XUI$sld?B4$Dc$sld i$E:in?5-block;$L6?06$Y$0ldc,$?H)$s^2{$ach)$q500;$i$skpis$E:?G;?G-template-columns:repeat(auto-fit,minmax(0,1fr))$78?Wt?q$skpi$52$Do7?i9?Js?R~$1?R{$T-left:^4skl?u$Dq500$G$B2$c$skv$4?oX2?Vkl13?A$B2?Tf)$8;$i$skv small?u$Dq400$G$S?bkpis?h$W-box){$9?9025)$S$1blk$J{?FM7%,#fff$V6?i-8?i?922?88?t$b{$e$g?Sy?Sv 0s$b?a{$e$g?22$Uy?22?f2s$b?g?lp?22$tout$b^1?g}:host($rpv-mo?K=\"off\"]) ?b$W?h$W-in?hblk){transi?K-dura?K:0ms$6;$N$u$6}";for(let i=T.length;i--;)s=s.split("$?^"[i/62|0]+K[i%62]).join(T[i]);return s})();
const tx=(e,v)=>{e.textContent=""+v},sa=(e,k,v)=>e?.setAttribute?.(k,""+v),sd=(e,k,v)=>sa(e,DP+k,v),ra=(e,k)=>e?.removeAttribute?.(k),rd=(e,k)=>ra(e,DP+k),gr=e=>e?.getBoundingClientRect?.(),qs=(e,s)=>e?.querySelector?.(s),rl=h=>(h.l?.onRelayout||h.l?.onR)?.(),stp=e=>{e?.preventDefault?.();e?.stopPropagation?.()},isN=v=>typeof v==="number"&&Number.isFinite(v),f1=v=>v.toFixed(1),ae=(e,t,f,c)=>e?.addEventListener?.(t,f,c),re=(e,t,f)=>e?.removeEventListener?.(t,f);
const mk=(d,t,c,v)=>{const e=d.createElement(t);if(c)e.className=c;if(v!=null)tx(e,v);return e},ap=(p,...cs)=>{for(const c of cs)if(c)p.appendChild(c);return p},onC=(e,f)=>ae(e,"click",v=>{stp(v);f(v)});
const mkSl=d=>{const s=(t,a)=>{const n=d.createElementNS?d.createElementNS(NS,t):d.createElement(t);for(const k in a)sa(n,k,a[k]);return n},cc="currentColor";return ap(s("svg",{viewBox:"0 0 12 12",width:12,height:12,fill:"none",stroke:cc,"stroke-width":1.6,"stroke-linecap":"round","aria-hidden":"true"}),...[4,8].map(y=>s("line",{x1:2,y1:y,x2:10,y2:y})),...[[4.5,4],[7.5,8]].map(([cx,cy])=>s("circle",{cx,cy,r:1.2,fill:cc})))};
const isExt=r=>!!(qs(r,"dl.stats-grid,.quota-details,.quota-bar-head,[data-quota-section=\"1\"]")||r?.getElementById?.("five-quota-section")||r?.getElementById?.("week-quota-section")),stM=new WeakMap();
function detach(r){if(!r)return;const h=stM.get(r);if(h){try{h.X?.();for(const n of[h.w,h.q])if(n&&h.c&&n.parentNode!==h.c)h.c.appendChild(n);ra(h.c,"data-pvl")}catch{}stM.delete(r)}try{for(const n of r.querySelectorAll?.(`[${SA}="1"],.pvl-cfg-btn,.pvl-edit,.pvl-deck`)||[])n.remove?.()}catch{}}
function applyO(h,vis){const O=h.p.order;let pv="";for(let k=0;k<O.length;k++){const id=O[k],el=h.m[id];if(!el)continue;const sh=vis?!!vis[id]:!el[HD];if(vis)el[HD]=!sh;if(el.style)el.style.order=""+k;sh&&pv&&(id==="quota"||pv==="quota")?sa(el,"data-sep",1):ra(el,"data-sep");if(sh)pv=id}}
function bindD(h,id,el){
  ae(el,"pointerdown",ev=>{
    if((ev.button!=null&&ev.button!==0&&ev.pointerType!=="touch")||ev.target?.closest?.(EXCL))return;
    h.X?.();
    const w=h.l?.win||h.l?.w||G,tg=w?.addEventListener?w:h.d,sx=ev.clientX||0,sy=ev.clientY||0,pid=ev.pointerId,st=el.style;
    let ly=sy,bY=sy,act=0,tm=0,dy=0;
    const sY=v=>st?.setProperty?.("--pvl-dy",v),cl=v=>M.max(-220,M.min(220,v)),ls=[["move",onM],["up",onU],["cancel",end]];
    const setL=a=>{for(const[t,f]of ls)(a?ae:re)(tg,"pointer"+t,f)};
    function done(ok){if(tm){clearTimeout(tm);tm=0}rd(el,"arm");setL(0);if(h.X===end)h.X=null;if(!act)return;act=0;try{if(pid!=null)el.releasePointerCapture?.(pid)}catch{}rd(el,"drag");rd(h.k,"dragging");st?.removeProperty?.("--pvl-dy");h.W=DN()+260;if(ok){saveP(h.g,h.p);apply(h,h.l);rl(h)}}
    function end(){done(0)}function onU(){done(1)}
    function onM(e){
      const cx=e.clientX||0,cy=e.clientY||0;ly=cy;
      if(!act){if(M.hypot(cx-sx,cy-sy)>6)done(0);return}
      e.preventDefault?.();dy=cl(cy-bY);sY(f1(dy)+"px");
      const vo=h.p.order.filter(k=>h.m[k]&&!h.m[k][HD]),ci=vo.indexOf(id),er=gr(el);
      if(ci<0||!er)return;
      const dm=er.top+er.height/2,chk=(k,u)=>{const r=gr(h.m[k]);return r&&(u?dm<r.top+r.height/2:dm>r.top+r.height/2)?k:""},sw=(ci>0&&chk(vo[ci-1],1))||(ci<vo.length-1&&chk(vo[ci+1],0));
      if(!sw)return;
      const nb=h.m[sw],oE=er.top-dy,oN=gr(nb).top,o=h.p.order.slice(),ia=o.indexOf(id),ib=o.indexOf(sw);
      [o[ia],o[ib]]=[o[ib],o[ia]];h.p.order=o;applyO(h,null);
      const nE=gr(el).top-dy,sh=oN-gr(nb).top,ns=nb.style;
      bY+=nE-oE;dy=cl(cy-bY);sY(f1(dy)+"px");
      if(ns&&M.abs(sh)>.5){ns.transition="none";ns.transform=`translate3d(0,${f1(sh)}px,0)`;nb.offsetHeight;ns.transition="transform .2s cubic-bezier(.22,1,.36,1)";ns.transform="";setTimeout(()=>{if(!nb.getAttribute?.(DP+"drag"))ns.transition=""},220)}
    }
    sd(el,"arm",1);h.X=end;setL(1);
    tm=setTimeout(()=>{tm=0;act=1;bY=ly;dy=0;rd(el,"arm");sd(el,"drag",1);sd(h.k,"dragging",1);sY("0px");try{if(pid!=null)el.setPointerCapture?.(pid)}catch{}},HM);
  });
}
function attach(c){
  const{sr,cd,hd,bw,qE}=c||{},d=c?.doc||c?.d,sg=c?.storage||c?.sg;
  if(!sr||!cd||!d||isExt(sr))return null;
  if(stM.has(sr))return stM.get(sr);
  const p=loadP(sg),stE=mk(d,"style","",CSS),E=(t,k,x)=>mk(d,t,k?"pvl-"+k:"",x),B=(k,x)=>{const b=E(BT,k,x);b.type=BT;sa(b,"type",BT);return b};
  sa(stE,SA,1);sr.appendChild(stE);sa(cd,"data-pvl",1);
  const ac=qs(hd,".pv-acts"),cb=ap(B("cfg-btn"),mkSl(d));
  sd(cb,"cfg",1);sa(cb,"aria-expanded","false");
  if(ac){const mb=qs(ac,".pv-btn");mb&&ac.insertBefore?ac.insertBefore(cb,mb):ac.appendChild(cb)}
  const eT=E(SP,"et",""),rst=B("rst",""),cR=E(DV,"chips"),ht=E(DV,"hint","");sd(rst,"reset",1);sd(ht,"hint",1);
  const eb=ap(E(DV,"edit"),ap(E(DV,"edit-in"),ap(E(DV,"edit-box"),ap(E(DV,"eh"),eT,rst),cR,ht)));sd(eb,"edit",1);sa(eb,"aria-hidden","true");eb[HD]=eb.inert=!0;
  const pE=E("strong","pct","0%"),sE=E(SP,"sub",""),tE=E(SP,"tok",""),mT=E(SP,"mtxt",""),mR=ap(E(DV,"model"),E(SP,"mdot"),mT);sd(mR,"item","model");
  const ld=E(SP,"leg-dots"),lt=E(SP,"leg-tip","");lt[HD]=!0;
  const li=[0,1,2].map(()=>{const a=mk(d,"i"),b=mk(d,SP,"","");ap(ld,ap(E(SP,"ld"),a,b));return[a,b]});
  const cB=ap(E(DV,"comp"),bw,ap(E(DV,"leg"),ld,lt));sd(cB,"item","comp");
  const cK=ap(E("section","blk"),ap(E(DV,"ctx-top"),ap(E(SP,"ctx-l"),pE,sE),tE),mR,cB);sd(cK,"blk","ctx");
  const ty=E(DV,"kpis"),kp=Object.fromEntries(KP.map(id=>{const kl=E(SP,"kl",""),v=mk(d,SP,"","—"),u=mk(d,"small","",""),ce=ap(E(DV,"kpi"),kl,ap(E(SP,"kv"),v,u));sd(ce,"kpi",id);ty.appendChild(ce);return[id,[ce,kl,v,u]]}));
  const pK=ap(E("section","blk"),ty),qK=ap(E("section","blk"),qE),dk=ap(E(DV,"deck"),cK,pK,qK);
  sd(pK,"blk","perf");sd(qK,"blk","quota");sd(dk,"deck",1);
  const rf=hd&&hd.parentNode===cd?hd.nextSibling:null;
  rf&&cd.insertBefore?(cd.insertBefore(eb,rf),cd.insertBefore(dk,rf)):ap(cd,eb,dk);
  const h={s:sr,c:cd,k:dk,w:bw,q:qE,d,g:sg,p,e:!1,l:c,b:cb,x:eb,t:eT,r:rst,n:ht,m:{ctx:cK,perf:pK,quota:qK},P:pE,S:sE,T:tE,M:mR,N:mT,B:cB,D:ld,I:li,L:lt,K:kp,V:{},W:0,X:null};
  h.Y=()=>{saveP(sg,h.p);rCtrl(h);apply(h,h.l);rl(h)};
  ae(cd,"click",e=>{if(DN()<h.W)stp(e)},!0);
  onC(cb,()=>{h.e=!h.e;eb[HD]=eb.inert=!h.e;sa(eb,"aria-hidden",!h.e);sa(cb,"aria-expanded",h.e);if(h.e)rCtrl(h);rl(h)});
  onC(rst,()=>{h.p=dP();h.Y()});
  const cV=(b,it)=>(b.ctx?1:0)+(b.perf&&KP.some(k=>it[k])?1:0)+(b.quota?1:0);
  for(const[k,id]of PL){
    const b=B("chip","");sd(b,k==="b"?"toggle-blk":"toggle-item",id);
    onC(b,()=>{
      const P=h.p;
      if(k==="b"){if(P.blocks[id]&&cV({...P.blocks,[id]:!1},P.items)<1)return;P.blocks[id]=!P.blocks[id]}
      else{const ni={...P.items,[id]:!P.items[id]},np=KP.some(x=>ni[x]);if(KP.includes(id)&&!np&&cV({...P.blocks,perf:!1},ni)<1)return;P.items[id]=ni[id];if(KP.includes(id))P.blocks.perf=np}
      h.Y();
    });
    cR.appendChild(b);h.V[k+":"+id]=b;
  }
  for(const id of BI)bindD(h,id,h.m[id]);
  stM.set(sr,h);rCtrl(h);apply(h,c);return h;
}
function rCtrl(h){
  const p=h.p,i=lIdx(h.l?.lang??h.l?.l,h.l?.win??h.l?.w),tp=tr("editTip",i);
  sa(h.b,"title",tp);sa(h.b,"aria-label",tp);tx(h.t,tr("editTitle",i));tx(h.r,tr("reset",i));tx(h.n,tr("dragHint",i));
  for(const[k,id]of PL){const b=h.V[k+":"+id];if(b){tx(b,tr(id,i));sa(b,"aria-pressed",k==="b"?!!p.blocks[id]:!!p.items[id])}}
}
function apply(h,c){
  if(!h||!c)return;h.l=c;
  const{st,rE,qK,kS,fS,T}=c,cs=c.cs||st?.cs,i=lIdx(c.lang??c.l,c.win??c.w),{blocks:B,items:I}=h.p;
  const pct=M.round(M.max(0,M.min(9.99,Number(st?.f)||0))*100),mx=st?.mx||512e3;
  tx(h.P,pct+"%");st?.cr?sa(h.P,"data-warn",2):st?.wn?sa(h.P,"data-warn",1):ra(h.P,"data-warn");
  tx(h.S,`${tr("used",i)} · ${M.max(0,100-pct)}% ${tr("free",i)}`);
  tx(h.T,`${st?.u!=null?kS(st.u):pct+"%"} / ${kS(mx)}`);
  const m=String(st?.m||"").trim();h.M[HD]=!(I.model&&m);if(m)tx(h.N,m);h.B[HD]=!I.comp;
  const hs=typeof st?.hs==="number"?st.hs:-1,sK=Z("sys|msg|tool");
  for(let k=0;k<3;k++){if(cs?.[k])h.I[k][0]?.style?.setProperty?.("--ldc",cs[k]);tx(h.I[k][1],tr(sK[k],i))}
  if(hs>=0&&hs<=2){const r=st?.rt?.[hs]||0;tx(h.L,`${typeof T==="function"?T(2+hs):tr(sK[hs],i)} · ~${kS(M.round(r*mx))} (${f1(r*100)}%)`);h.D[HD]=!0;h.L[HD]=!1}
  else{h.D[HD]=!1;h.L[HD]=!0}
  const rt=st?.l!=null?st.l:st?.t,okS=isN(rt)&&rt>1e-6,okT=isN(st?.tf)&&st.tf>=0;
  const cr=String(h.s?.getElementById?.("cache-rate")?.textContent||"").trim(),okC=cr&&cr!=="—"&&/\d/.test(cr);
  const setK=(k,on,val,u)=>{const[ce,kl,v,ue]=h.K[k];tx(kl,tr(k,i));tx(v,val);tx(ue,u);ce[HD]=!on};
  setK("speed",I.speed,okS?f1(rt):"—",okS?"tok/s":"");setK("ttft",I.ttft,okT?fS(st.tf).replace(/s$/,""):"—",okT?"s":"");setK("cache",I.cache,okC?cr:"—","");
  const pOn=B.perf&&(I.speed||I.ttft||I.cache);
  if(rE)rE[HD]=!(pOn&&I.speed);if(qK)qK[HD]=!(Number(st?.tu?.subagents||0)>0&&I.subagents);
  applyO(h,{ctx:B.ctx,perf:pOn,quota:B.quota&&!!(h.q&&!h.q[HD])});
  sa(h.b,"title",tr("editTip",i));if(h.e)rCtrl(h);
}
return{STORAGE_KEY:SK,HOLD_MS:HM,BLOCK_IDS:BI,ITEM_IDS:II,LOCALES_TABLE:L,defaultPrefs:dP,normPrefs:nP,attach,detach,sync:c=>{if(!c?.sr)return null;const h=stM.get(c.sr)||attach(c);if(h)apply(h,c);return h},getCardWidth:(sr,m)=>!sr||!stM.has(sr)?(m==="vial"?396:304):(m==="vial"?436:324)};
});
