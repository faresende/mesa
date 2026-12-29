import { motion } from './motion.js'

/* Version A: cut-paper geology. Each item's complete visible rock is inside
 * its interactive group, including facets and marks. No referenced clip paths,
 * random numbers, raster assets or animation are needed for a finished picture. */
export function mesaHill(items, options={}) {
  const D=mesaHill.draw, {round:r,esc}=D;
  // The app sorts: the first item is the summit.
  const list=items;
  const w=Math.max(64,Number(options.width)||640),h=Math.max(48,Number(options.height)||216);
  const now=new Date(),hour=((options.hour??now.getHours()+now.getMinutes()/60)%24+24)%24,period=mesaHill.period(hour);
  const n=list.length,mono=options.projectInk,projects=options.projects||[],interactive=options.interactive!==false;
  if(!n)return mesaHill.clearScene(w,h,period,mono,options.spreadFold,hour);
  const start=Math.min(w*.8,options.start??(w<600?w*.54:w*.46));
  const span=Math.min(w-start-10,h*2.85),left=w-span-8,base=h-Math.max(12,h*.085);
  const rise=Math.min(h-22,span*.65)*Math.pow(Math.min(n,24)/24,.055),top=base-rise;
  const rock=D.rock(left,top,span,rise),sky=mono?'project-field':`sky-${period}`;
  const weights=list.map((x,i)=>n<=12?.72+(D.seed(x.id)%11)/14:.32+(D.seed(x.id)%13)*.045+(i%13===4||i%19===8?2.6:0)),total=weights.reduce((a,b)=>a+b,0);
  const capCut=n===1?1:.085;let sum=0;
  const cuts=[0,capCut,...weights.slice(1).map(v=>capCut+(1-capCut)*(sum+=v)/(total-weights[0]))];
  if(n===1)cuts.length=2;cuts[n]=1;
  const urgent=list.some(x=>x.overdue||x.blocks),sunLeft=period!=='evening';
  const layers=list.map((item,i)=>{
    const project=projects.find(p=>p.id===item.project),ink=mono||Math.max(0,projects.findIndex(p=>p.id===item.project))%7+1;
    const a=cuts[i],b=cuts[i+1],muted=!!options.filter&&options.filter!==item.type;
    const body=D.bed(rock,a,b,ink,{sunLeft,cap:i===0&&(!mono||urgent),detail:span>260&&rise>100});
    const mid=rock.map([.5,(a+b)/2])[1];
    return `<g class="hill-layer${i===0?' hill-cap':''}" data-item="${esc(item.id)}" data-kind="${esc(item.type)}" data-muted="${muted}" opacity="${muted?.16:1}" data-mid="${r(mid)}"${interactive?` role="button" tabindex="${i===0?'0':'-1'}" aria-label="Open ${esc([project?.name,item.title].filter(Boolean).join(': '))}"`:''}>${body}</g>`;
  }).join('');
  const atmosphere=D.sky(w,h,period,hour,left,mono);
  const distant=D.ranges(w,h,left,period,mono);
  const ground=D.ground(w,h,rock,period,mono,sunLeft);
  const spur=D.landform(left+span*.025,base-rise*.36,span*.22,rise*.36,'butte',mono?`project-${mono}-middle`:`land-${period}`,mono?`project-${mono}-shade`:`land-${period}-shade`,sunLeft,'hill-spur');
  const backing=`<path class="hill-underpaint" d="${rock.shape}" fill="var(--${sky})"/>`;
  const queue=options.filter==='queued'?(options.queued||[]).map((item,i,all)=>{const y=h-5+i*3/Math.max(1,all.length),x=left+(i%3)*3,ink=Math.max(0,projects.findIndex(p=>p.id===item.project))%7+1;return `<path data-queued-layer="true" d="M${r(x)} ${r(y)}L${r(x+span*.15)} ${r(y-.6)}H${r(w-8)}" fill="none" stroke="var(--project-${ink}-ink)" stroke-width=".6"/>`;}).join(''):'';
  const label=options.label||`${n} open ${n===1?'item':'items'}. Use arrow keys to explore the layers; Enter opens an item.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" class="mesa-hill" viewBox="0 0 ${r(w)} ${r(h)}" width="${r(w)}" height="${r(h)}" data-period="${period}" data-layer-count="${n}" data-rise="${r(rise)}" data-hill-left="${r(left)}" data-hill-right="${r(left+span)}" data-hill-top="${r(top)}" data-hill-bottom="${r(base)}" data-light="${sunLeft?'left':'right'}"${interactive?' data-interactive="true" role="group"':' role="img"'} aria-label="${esc(label)}"><rect width="100%" height="100%" fill="var(--${sky})"/>${atmosphere}${distant}${ground}${spur}${backing}${layers}${D.foreground(w,h,left,span,period,mono)}${queue}<path class="hill-horizon" d="M0 ${h-.5}H${w}" stroke="var(--${mono?'project-'+mono+'-middle':'hill-horizon'})" stroke-width=".5"/></svg>`;
}
mesaHill.period=hour=>hour<6||hour>=21?'night':hour<11?'morning':hour<17?'day':'evening';
mesaHill.draw={
  round:n=>Number(n.toFixed(2)),
  esc:s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  seed:id=>{let v=0;for(const c of String(id))v=(v*31+c.charCodeAt(0))>>>0;return v;},
  path(points,closed=true){return points.map((p,i)=>(i?'L':'M')+p.map(this.round).join(' ')).join('')+(closed?'Z':'');},
  // Clip before projection. All child polygons share exactly the same warped
  // sediment boundaries. Clones remain self-contained during completion/undo.
  slice(poly,a,b){
    for(const [y,sign] of [[a,1],[b,-1]]){
      const out=[];for(let i=0;i<poly.length;i++){
        const p=poly[i],q=poly[(i+1)%poly.length],pin=(p[1]-y)*sign>=-1e-8,qin=(q[1]-y)*sign>=-1e-8;
        if(pin)out.push(p);
        if(pin!==qin){const t=(y-p[1])/(q[1]-p[1]);out.push([p[0]+(q[0]-p[0])*t,y]);}
      }poly=out;
    }return poly;
  },
  // Clip a concave rock outline against a convex triangular face. All paint
  // stays in item groups; the result needs no SVG clip references when cloned.
  intersect(subject,clip){
    const area=clip.reduce((v,p,i)=>{const q=clip[(i+1)%clip.length];return v+p[0]*q[1]-q[0]*p[1];},0),sign=Math.sign(area);
    for(let i=0;i<clip.length;i++){
      const a=clip[i],b=clip[(i+1)%clip.length],side=p=>sign*((b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0])),out=[];
      for(let j=0;j<subject.length;j++){
        const p=subject[j],q=subject[(j+1)%subject.length],dp=side(p),dq=side(q);
        if(dp>=-1e-10)out.push(p);
        if((dp>=0)!==(dq>=0)){const t=dp/(dp-dq);out.push([p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])]);}
      }subject=out;
    }return subject;
  },
  rock(x,y,w,h,detail=w>260&&h>100){
    const D=this;
    const edges=detail?[.34,.389,.451,.49,.557,.62,.691,.746]:[.34,.47,.60,.746];
    const tops=detail?[0,.010,.004,.014,.006,.017,.009]:[0,.009,.003];
    const bottoms=detail?[.32,.29,.355,.31,.405,.30,.335]:[.30,.33,.31];
    const columns=tops.map((top,i)=>({left:edges[i],right:edges[i+1],top,bottom:bottoms[i],side:detail?[.008,.011,.007,.012,.009,.011,.010][i]:.009}));
    const crown=columns.flatMap(c=>[[c.left,c.top],[c.right,c.top+.002]]);
    // A solid bench, not a projecting pennant: its vertical face has depth,
    // and the concave slope resumes below without turning inward.
    const right=[[.746,.085],[.751,.30],[.762,.35],[.78,.44],[.809,.52],[.821,.54],[.821,.64],[.858,.71],[.91,.80],[.963,.89],[.984,.929]];
    const foot=[[.996,.947],[.984,.958],[.97,.965],[.93,.958],[.90,.977],[.84,.968],[.79,1],[.74,.978],[.69,.99],[.61,.976],[.56,.987],[.49,.97],[.43,.983],[.37,.971],[.33,.986],[.26,.969],[.21,.978],[.16,.96],[.10,.972],[.06,.955],[.02,.96],[.006,.953]];
    const left=[[.008,.942],[.025,.923],[.07,.89],[.135,.815],[.18,.75],[.228,.63],[.271,.53],[.30,.43],[.318,.34],[.333,.29],[.336,.085]];
    const outline=[...crown,...right,...foot,...left];
    const ridge=[[.60,0],[.60,.31],[.74,.978]];
    const east=D.intersect(outline,[[.60,-.1],[1.2,-.1],[1.2,1.1],[.765,1.1]]);
    const west=D.intersect(outline,[[-.2,-.1],[.60,-.1],[.765,1.1],[-.2,1.1]]);
    // Back to front; each pair is a triangular buttress, never a valley strip.
    const specs=detail?[
      [.302,.43,-.04,.16,.085],[.36,.31,.11,.32,.235],
      [.40,.53,.27,.40,.355],[.49,.33,.36,.61,.50],
      [.58,.51,.57,.72,.66],[.64,.30,.68,.88,.78],
      [.73,.41,.84,1.05,.96],[.215,.67,.02,.20,.145]
    ]:[ [.34,.30,-.12,.53,.26],[.52,.32,.20,.83,.57],[.72,.31,.58,1.10,.85] ];
    const facets=specs.map(([u,t,l,r,crest],i)=>{
      const apex=[u,t],ridgeFoot=[crest,1.025];
      return {id:i,apex,left:l,right:r,crest,ridgeFoot,
        west:D.intersect(outline,[apex,[l,1.025],ridgeFoot]),
        east:D.intersect(outline,[apex,ridgeFoot,[r,1.025]])};
    });
    const warp=(u,t)=>{
      let lift=0;
      for(const f of facets){
        const d=(t-f.apex[1])/(1.025-f.apex[1]);if(d<=0||d>=1)continue;
        const l=f.apex[0]+(f.left-f.apex[0])*d,r=f.apex[0]+(f.right-f.apex[0])*d,c=f.apex[0]+(f.crest-f.apex[0])*d;
        if(u<=l||u>=r)continue;
        const shoulder=u<c?(u-l)/(c-l):(r-u)/(r-c);
        lift=Math.max(lift,shoulder*Math.sin(Math.PI*d)*(detail?.034:.011));
      }
      return -lift;
    };
    const map=([u,t])=>[x+w*u,y+h*(t+warp(u,t))],rows=new Map();
    // Sediment is piecewise linear across the actual facet ridges and valleys.
    // Include their intersections, not a sampled approximation of the folds.
    const rowKnots=t=>{
      if(rows.has(t))return rows.get(t);
      const active=facets.flatMap(f=>{const d=(t-f.apex[1])/(1.025-f.apex[1]);return d<=0||d>=1?[]:[{l:f.apex[0]+(f.left-f.apex[0])*d,c:f.apex[0]+(f.crest-f.apex[0])*d,r:f.apex[0]+(f.right-f.apex[0])*d,amplitude:Math.sin(Math.PI*d)}];});
      const knots=[...new Set([0,1,...active.flatMap(f=>[f.l,f.c,f.r]).filter(x=>x>0&&x<1)])].sort((a,b)=>a-b),all=[...knots];
      const height=(f,u)=>u<f.l||u>f.r?0:(u<f.c?(u-f.l)/(f.c-f.l):(f.r-u)/(f.r-f.c))*f.amplitude;
      for(let k=1;k<knots.length;k++){
        const a=knots[k-1],b=knots[k],lines=active.map(f=>[height(f,a),height(f,b)]);
        for(let i=0;i<lines.length;i++)for(let j=i+1;j<lines.length;j++){
          const left=lines[i][0]-lines[j][0],right=lines[i][1]-lines[j][1];
          if(left*right<0)all.push(a+(b-a)*left/(left-right));
        }
      }
      const result=[...new Set(all)].sort((a,b)=>a-b);rows.set(t,result);return result;
    };
    const project=poly=>{
      const points=[];
      for(let i=0;i<poly.length;i++){
        const p=poly[i],q=poly[(i+1)%poly.length],dx=q[0]-p[0];points.push(map(p));
        if(Math.abs(dx)>1e-8){
          const step=Math.sign(dx),candidates=Math.abs(q[1]-p[1])<1e-9?rowKnots(p[1]):Array.from({length:33},(_,i)=>i/32);
          const inner=candidates.filter(u=>step*(u-p[0])>1e-8&&step*(q[0]-u)>1e-8).sort((a,b)=>step*(a-b));
          for(const u of inner){const t=(u-p[0])/dx;points.push(map([u,p[1]+(q[1]-p[1])*t]));}
        }
      }
      // Do not serialize redundant points on a straight bed or column edge.
      const lean=points.filter((p,i)=>{const a=points[(i+points.length-1)%points.length],b=points[(i+1)%points.length];return Math.abs((p[0]-a[0])*(b[1]-p[1])-(p[1]-a[1])*(b[0]-p[0]))>1e-7||Math.hypot(p[0]-a[0],p[1]-a[1])<1e-7;});
      return D.path(lean.length>=3?lean:points);
    };
    return {x,y,w,h,detail,map,project,outline,east,west,ridge,foot,columns,facets,warp,shape:project(outline)};
  },
  bed(rock,a,b,ink,{sunLeft=true,cap=false}={}){
    const D=this,base=`project-${ink}-ink`,light=`project-${ink}-lit`,shade=`project-${ink}-shade`,shadow=`project-${ink}-rock-shadow`;
    const lo=Math.max(0,a-.20/rock.h),hi=cap&&b<=.085?b:Math.min(1,b+.20/rock.h);
    const poly=(points,fill,cls,attrs='')=>{
      const cut=D.slice(points,lo,hi);if(cut.length<3)return '';
      const area=Math.abs(cut.reduce((sum,p,i)=>{const q=cut[(i+1)%cut.length];return sum+p[0]*q[1]-q[0]*p[1];},0));
      return area<1e-10?'':`<path class="${cls}" ${attrs}d="${rock.project(cut)}" fill="var(--${fill})"/>`;
    };
    let out=poly(rock.outline,base,'hill-bed');
    out+=poly(sunLeft?rock.east:rock.west,shade,'hill-face');
    for(const f of rock.facets){
      const inShade=sunLeft?(f.apex[0]+f.crest)/2>.635:(f.apex[0]+f.crest)/2<.635;
      const lit=inShade?shade:(rock.detail&&f.id%3===0?base:light),dark=inShade?shadow:(rock.detail&&f.id%3===0?shade:base);
      out+=poly(f.west,sunLeft?lit:dark,'hill-facet',`data-facet="${f.id}" data-face="west" ${inShade?'data-shaded="true" ':''}`);
      out+=poly(f.east,sunLeft?dark:lit,'hill-facet',`data-facet="${f.id}" data-face="east" ${inShade?'data-shaded="true" ':''}`);
    }
    const column=(c,i,red=false)=>{
      const inShade=sunLeft?(c.left+c.right)/2>.60:(c.left+c.right)/2<.60;
      const lit=red?(inShade?'hill-cap-shade':'hill-cap'):(inShade?shade:(rock.detail&&(i===1||i===5)?light:base));
      const dark=red?(inShade?'hill-cap-shadow':'hill-cap-shade'):(inShade?shadow:shade);
      const front= sunLeft?[[c.left,c.top],[c.right-c.side,c.top+.002],[c.right-c.side,c.bottom],[c.left,c.bottom-.008]]:[[c.left+c.side,c.top],[c.right,c.top+.002],[c.right,c.bottom],[c.left+c.side,c.bottom-.008]];
      const side=sunLeft?[[c.right-c.side,c.top+.002],[c.right,c.top+.002],[c.right,c.bottom-.014],[c.right-c.side,c.bottom]]:[[c.left,c.top],[c.left+c.side,c.top],[c.left+c.side,c.bottom-.008],[c.left,c.bottom-.022]];
      const clip=p=>red?D.slice(p,0,.085):p,cls=red?'hill-rim-column':'hill-column';
      return poly(clip(front),lit,cls,`data-column="${i}" data-face="front" `)+poly(clip(side),dark,cls,`data-column="${i}" data-face="side" `);
    };
    rock.columns.forEach((c,i)=>out+=column(c,i));
    if(cap){
      out+=poly(D.slice(rock.outline,0,.085),'hill-cap','hill-rim');
      rock.columns.forEach((c,i)=>{
        out+=column(c,i,true);
        out+=poly([[c.left,c.top],[c.right,c.top+.002],[c.right,c.top+.011],[c.left,c.top+.009]],'hill-cap-light','hill-rim-light');
      });
    }
    return out;
  },
  sky(w,h,period,hour,start,mono,empty=false){
    const D=this,r=D.round,p=points=>D.path(points),far=mono?`project-${mono}-ink`:`mesa-far-${period}`;
    const span=w-start,night=period==='night',morning=period==='morning',evening=period==='evening';
    const phase=night?((hour+3)%24)/9:Math.max(0,Math.min(1,(hour-6)/15));
    let x,y,rad=Math.min(27,h*.105,span*.085);
    if(night){x=start+span*(.105+.025*phase);y=h*(.26+.04*phase);rad=Math.min(23,h*.10,span*.075);}
    else if(morning){x=start+span*(.12+.025*(hour-6)/5);y=h*(.41-.10*(hour-6)/5);}
    else if(evening){x=start+span*(.85+.025*(hour-17)/4);y=h*(.55+.10*(hour-17)/4);}
    else {const t=(hour-11)/6;x=start+span*(.145+.035*t);y=h*(.25-.09*Math.sin(Math.PI*t));}
    if(empty){x=start+span*(evening?.57:morning?.38:night?.58:.62);rad=Math.min(span*.11,h*(evening?.075:.055));y=h*(evening?.60:morning?.56:night?.40:.36);}
    const bandClass=empty?'clear-sky-band':'hill-sky-band';
    let out=empty?`<path class="${bandClass}" d="${p([[0,0],[w,0],[w,h*.72],[0,h*.72]])}" fill="var(--${mono?'project-field':'sky-'+period})"/><path class="${bandClass}" d="${p([[0,h*.48],[w,h*.48],[w,h*.72],[0,h*.72]])}" fill="var(--${far})" opacity=".17"/>`:mono?'':
      `<path class="${bandClass}" d="${p([[0,h*.70],[w,h*.70],[w,h],[0,h]])}" fill="var(--${far})" opacity=".10"/><path class="${bandClass}" d="${p([[0,h*.84],[w,h*.84],[w,h],[0,h]])}" fill="var(--${far})" opacity=".12"/>`;
    if(night)out+=[[.08,.12,.6],[.26,.27,1],[.43,.10,.65],[.61,.19,1.1],[.86,.11,.7],[.94,.37,.45],[.18,.40,.45]].map(([u,v,s])=>`<circle class="hill-star" cx="${r(start+span*u)}" cy="${r(h*v)}" r="${r(s*(h>150?1.2:1))}" fill="var(--disc-night)"/>`).join('');
    out+=`<g class="clear-sun"><circle class="hill-disc" data-disc="${night?'moon':'sun'}" cx="${r(x)}" cy="${r(y)}" r="${r(rad)}" fill="var(--disc-${period})"/>${night?`<circle class="moon-cut" cx="${r(x+rad*.48)}" cy="${r(y-rad*.23)}" r="${r(rad*.90)}" fill="var(--${mono?'project-field':'sky-'+period})"/>`:''}</g>`;
    const cloudStart=empty?start:start+span*.79,cloudSpan=empty?span:span*.68;
    if(period==='day')out+=`<g class="clear-cloud" fill="var(--disc-night)" opacity=".72"><path d="${p([[cloudStart+cloudSpan*.025,h*.24],[cloudStart+cloudSpan*.065,h*.225],[cloudStart+cloudSpan*.12,h*.227],[cloudStart+cloudSpan*.145,h*.20],[cloudStart+cloudSpan*.18,h*.204],[cloudStart+cloudSpan*.205,h*.226],[cloudStart+cloudSpan*.26,h*.23],[cloudStart+cloudSpan*.29,h*.25],[cloudStart+cloudSpan*.20,h*.258],[cloudStart+cloudSpan*.08,h*.255]])}"/></g>`;
    return out;
  },
  ranges(w,h,start,period,mono){
    const D=this,span=w-start,p=points=>D.path(points.map(([x,y])=>[start+span*x,h*y]));
    const far=mono?`project-${mono}-middle`:`mesa-far-${period}`,near=mono?`project-${mono}-deep`:`mesa-near-${period}`;
    return `<path class="hill-distant" d="${p([[-.10,1],[-.06,.96],[-.02,.94],[.005,.84],[.055,.835],[.08,.85],[.19,.86],[.24,.90],[.36,.93],[.44,.86],[.48,.82],[.49,.74],[.63,.74],[.65,.80],[.73,.89],[.9,.94],[1,.93],[1,1]])}" fill="var(--${far})"${mono?' opacity=".22"':''}/><path class="hill-distant" d="${p([[0,1],[.11,.96],[.20,.92],[.25,.86],[.26,.83],[.35,.84],[.36,.87],[.41,.94],[.65,.98],[.82,.91],[.85,.82],[.93,.815],[.95,.87],[1,.91],[1,1]])}" fill="var(--${near})"${mono?' opacity=".18"':''}/>`;
  },
  ground(w,h,rock,period,mono,sunLeft){
    const D=this,p=points=>D.path(points),ink=mono?`project-${mono}-middle`:`mesa-near-${period}`,shadow=mono?`project-${mono}-shade`:`land-${period}-shade`;
    const edge=rock.foot.slice().reverse().map(rock.map),left=edge[0][0],right=edge.at(-1)[0],base=rock.y+rock.h;
    const ground=[...edge.map(([x,y])=>[x,y-2]),[w,base],[w,h],[Math.max(mono?0:-Infinity,left-rock.w*.10),h],[left-(mono?1:5),edge[0][1]+3]];
    const contact=[...edge.map(([x,y])=>[x,y-1]),...edge.slice().reverse().map(([x,y])=>[x,y+.9])];
    const half=edge.filter(([x])=>sunLeft?x>=rock.x+rock.w*.55:x<=rock.x+rock.w*.51);
    const cast=sunLeft?[...half,[w-1,base+6],[right-22,base+8],[rock.x+rock.w*.68,base+6]]:[...half,[rock.x+rock.w*.38,base+7],[left+8,base+8],[left-2,base+5]];
    return `<path class="hill-ground" d="${p(ground)}" fill="var(--${ink})"/><path class="hill-contact-shadow" d="${p(contact)}" fill="var(--${shadow})"/><path class="hill-cast-shadow" data-shadow="${sunLeft?'right':'left'}" d="${p(cast)}" fill="var(--${shadow})" opacity=".56"/>`;
  },
  foreground(w,h,left,span,period,mono){
    const D=this,r=D.round,p=points=>D.path(points),ink=mono?`project-${mono}-shade`:`land-${period}-shade`,size=Math.min(10,Math.max(5,span*.027));
    const x=left+span*.08,y=h-2.2,s=size;
    let out=`<g class="hill-foreground" pointer-events="none"><path class="hill-plant" d="${p([[x,y],[x-s*.62,y-s*.57],[x-s*.17,y-s*.25],[x-s*.2,y-s],[x+s*.06,y-s*.35],[x+s*.39,y-s*.84],[x+s*.23,y-s*.2],[x+s*.68,y-s*.45],[x+s*.15,y]])}" fill="var(--${ink})"/>`;
    for(const [u,k] of [[.37,.65],[.86,1]]){const x=left+span*u,y=h-3,z=size*k;out+=`<path class="hill-stone" d="${p([[x-z*.6,y],[x-z*.28,y-z*.45],[x+z*.3,y-z*.55],[x+z*.65,y-z*.05],[x+z*.38,y+z*.15]])}" fill="var(--${ink})"/>`;}
    return out+'</g>';
  },
  landform(x,y,w,h,kind,fill,shade,sunLeft=true,cls='clear-mesa'){
    const D=this,forms={
      mesa:[[0,.96],[.10,.82],[.19,.51],[.22,.22],[.23,.12],[.42,.10],[.48,.13],[.65,.12],[.70,.17],[.72,.44],[.79,.65],[.91,.84],[1,.98],[.81,.96],[.65,1],[.42,.96],[.26,.99]],
      ridge:[[0,.98],[.09,.88],[.18,.79],[.26,.72],[.34,.57],[.40,.53],[.49,.62],[.56,.70],[.66,.68],[.73,.76],[.81,.78],[.90,.90],[1,.97],[.83,1],[.62,.98],[.44,1],[.23,.97]],
      butte:[[0,.98],[.12,.87],[.21,.71],[.29,.49],[.32,.40],[.35,.12],[.43,.10],[.44,0],[.61,.013],[.64,.15],[.67,.43],[.72,.57],[.79,.72],[.90,.89],[1,.97],[.78,1],[.55,.97],[.36,1],[.17,.96]]
    };
    const outline=forms[kind],map=points=>D.path(points.map(([u,v])=>[x+w*u,y+h*v]));
    const face=kind==='ridge'?[[.40,.53],[.49,.62],[.56,.70],[.66,.68],[.73,.76],[.81,.78],[.90,.90],[1,.97],[.83,1],[.62,.98]]:kind==='butte'?[[.55,.01],[.61,.013],[.64,.15],[.67,.43],[.72,.57],[.79,.72],[.90,.89],[1,.97],[.78,1],[.63,.88],[.58,.67]]:[[.53,.12],[.65,.12],[.70,.17],[.72,.44],[.79,.65],[.91,.84],[1,.98],[.81,.96],[.65,1],[.61,.72],[.56,.45]];
    const west=kind==='ridge'?[...outline.slice(0,6),[.62,.98],[.44,1],[.23,.97]]:kind==='butte'?[...outline.slice(0,7),[.55,.01],[.58,.67],[.63,.88],[.78,1],[.55,.97],[.36,1],[.17,.96]]:[...outline.slice(0,7),[.53,.12],[.56,.45],[.61,.72],[.65,1],[.42,.96],[.26,.99]];
    const joint=kind==='butte'&&h>80?`<path class="landform-joint" d="${map([[.49,.045],[.502,.06],[.507,.29],[.50,.37],[.492,.26]])}" fill="var(--${shade})"/>`:'';
    return `<g class="${cls}-rock" data-landform="${kind}" pointer-events="none"><path class="${cls}" d="${map(outline)}" fill="var(--${fill})"/><path class="landform-face" data-light="${sunLeft?'left':'right'}" d="${map(sunLeft?face:west)}" fill="var(--${shade})"/>${joint}</g>`;
  }
};
/* Same hand in the empty page: quiet sky above low mesas and a paper ledge.
 * The panorama leaves the physical hinge free of rocks, stars and the watcher. */
mesaHill.clearScene=function(w,h,period,mono,spreadFold,hour={morning:9,day:14,evening:19,night:23}[period]){
  const D=mesaHill.draw,r=D.round,p=points=>D.path(points),spread=Number.isFinite(spreadFold)&&spreadFold>24&&spreadFold<w-24;
  const leftWidth=spread?spreadFold-24:w,rightStart=spread?spreadFold+24:0,rightWidth=w-rightStart;
  const ground=h*.70,sky=mono?'project-field':'sky-'+period,sunLeft=period!=='evening';
  const far=mono?`project-${mono}-pale`:`mesa-far-${period}`,near=mono?`project-${mono}-middle`:`mesa-near-${period}`,land=mono?`project-${mono}-ink`:`land-${period}`,shade=mono?`project-${mono}-shade`:`land-${period}-shade`;
  let art=D.sky(w,h,period,hour,spread?rightStart:w*.48,mono,true);
  art+=`<path class="clear-range" d="${p([[0,ground-h*.04],[w*.18,ground-h*.10],[w*.41,ground-h*.06],[w*.62,ground-h*.03],[w*.82,ground-h*.08],[w,ground-h*.06],[w,ground+12],[0,ground+12]])}" fill="var(--${far})"/><path class="clear-range" d="${p([[0,ground],[w*.24,ground-h*.03],[w*.54,ground-h*.01],[w*.72,ground-h*.04],[w,ground],[w,ground+12],[0,ground+12]])}" fill="var(--${near})"/>`;
  const farShade=mono?`project-${mono}-middle`:`mesa-far-${period}-shade`,nearShade=mono?`project-${mono}-shade`:`mesa-near-${period}-shade`;
  const landform=(a,b,y,rise,kind,fill,shade,span=leftWidth,offset=0)=>D.landform(offset+span*a,y,span*(b-a),rise,kind,fill,shade,sunLeft);
  art+=landform(0,.60,ground-h*.16,h*.16,'mesa',far,farShade);
  art+=landform(.12,.79,ground-h*.26,h*.27,'ridge',near,nearShade);
  art+=landform(.78,.995,ground-h*(spread?.19:.255),h*(spread?.205:.27),'butte',land,shade);
  if(spread)art+=landform(.01,.43,ground-h*.14,h*.15,'mesa',far,farShade,rightWidth,rightStart)+landform(.76,.995,ground-h*.25,h*.26,'butte',land,shade,rightWidth,rightStart);
  const lx=spread?rightStart+rightWidth*.64:w*.69,le=spread?rightStart+rightWidth*.91:w*.84,ls=spread?rightStart+rightWidth*.97:w*.88,ly=ground-10;
  art+=`<path class="clear-cast-shadow" d="${p([[w*.78,ground],[w*.93,ground-3],[w*.99,ground+8],[w*.76,ground+8]])}" fill="var(--${shade})" opacity=".28"/>`;
  art+=D.foreground(w,ground+10,spread?rightStart:w*.55,spread?rightWidth:w*.45,period,mono);
  art+=`<path d="${p([[0,ground+10],[lx-22,ground+10],[lx,ly],[le,ly],[ls,ground+10],[w,ground+10],[w,h],[0,h]])}" fill="var(--${mono?'project-field':'bg'})"/><path class="clear-ledge" d="M${r(lx)} ${r(ly)}H${r(le)}" stroke="var(--line)"/><g class="hill-surprise" aria-hidden="true" transform="translate(${r(lx+20)} ${r(ly-14)})"><path d="M0 12L6 4H10L16 12H12.5L8 6L3.5 12Z" fill="var(--ink)"/></g><path class="hill-horizon" d="M0 ${r(ground+10)}${spread?`H${spreadFold-12}M${spreadFold+12} ${r(ground+10)}`:''}H${r(lx-22)}M${r(ls)} ${r(ground+10)}H${w}" stroke="var(--line)"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" class="mesa-hill clear-scene"${spread?` data-spread-fold="${spreadFold}"`:''} viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" data-period="${period}" data-layer-count="0" data-rise="0" data-hill-left="${w}" data-hill-right="${w}" data-hill-top="${h}" role="img" aria-label="No open items. A clear horizon."><rect width="100%" height="100%" fill="var(--${sky})"/>${art}</svg>`;
};

/* Optional event adapter. One tab stop per hill; arrows/Home/End rove through
 * named layers. A touch in a narrow cut selects the nearest stratum by height.
 * Ordinary 44px item controls remain the primary entry points. */
mesaHill.bind=function(root,openItem){
  root.addEventListener('keydown',event=>{
    const layer=event.target.closest?.('.hill-layer');if(!layer?.dataset.item)return;
    const svg=layer.closest('.mesa-hill'),layers=[...svg.querySelectorAll('.hill-layer')],index=layers.indexOf(layer);
    if(event.key==='Enter'||event.key===' '){event.preventDefault();openItem(layer.dataset.item);return;}
    const next={ArrowDown:(index+1)%layers.length,ArrowRight:(index+1)%layers.length,ArrowUp:(index+layers.length-1)%layers.length,ArrowLeft:(index+layers.length-1)%layers.length,Home:0,End:layers.length-1}[event.key];
    if(next===undefined)return;event.preventDefault();layers.forEach((g,i)=>g.setAttribute('tabindex',i===next?'0':'-1'));layers[next].focus({preventScroll:true});
  });
  root.addEventListener('click',event=>{
    const svg=event.target.closest?.('.mesa-hill[data-interactive]');if(!svg?.classList?.contains('mesa-hill'))return;
    const layers=[...svg.querySelectorAll('.hill-layer')];let layer=event.target.closest('.hill-layer');
    if(!layer){
      const point=new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse());
      if(svg.dataset&&(point.x<Number(svg.dataset.hillLeft)||point.x>Number(svg.dataset.hillRight)||point.y<Number(svg.dataset.hillTop)||point.y>Number(svg.dataset.hillBottom)))return;
      const slope=svg.querySelector?.('.hill-underpaint');if(slope?.isPointInFill&&!slope.isPointInFill(point))return;
      layer=layers.find(g=>g.querySelector?.('.hill-bed')?.isPointInFill?.(point));
      if(!layer&&layers.length)layer=layers.reduce((a,b)=>Math.abs(Number(b.dataset.mid)-point.y)<Math.abs(Number(a.dataset.mid)-point.y)?b:a);
    }
    if(layer){event.preventDefault();openItem(layer.dataset.item);}
  });
};

/* Snapshot geometry before the state commit; update animates the committed SVG.
 * Nothing here can close/reopen an item, change a count or retain old DOM. */
mesaHill.capture=function(root=document){
  const m=motion;if(m.mode()!=='full')return [];
  return [...root.querySelectorAll('[data-hill-purpose]')].map(mount=>{
    const svg=mount.querySelector('svg'),box=m.rect(mount),clip=m.clip(mount),disc=svg.querySelector('.hill-disc');
    return {key:mount.dataset.hillPurpose+':'+mount.dataset.hillProject,box,clip,period:svg.dataset.period,disc:disc&&{x:+disc.getAttribute('cx'),y:+disc.getAttribute('cy')},layers:[...svg.querySelectorAll('.hill-layer')].map(layer=>({id:layer.dataset.item,mid:+layer.dataset.mid,opacity:layer.getAttribute('opacity'),copy:m.clone(layer),fill:getComputedStyle(layer.querySelector('.hill-rim')||layer.querySelector('path')).fill}))};
  });
};
mesaHill.update=function(before,after={}){
  const m=motion;if(m.mode()!=='full')return;
  const group=after.group||m.begin('hill'),undo=after.undo,bounce=m.number('settle',3);
  for(const old of before||[]){
    const mount=[...document.querySelectorAll('[data-hill-purpose]')].find(el=>el.dataset.hillPurpose+':'+el.dataset.hillProject===old.key);if(!mount||!m.visible(m.rect(mount),m.clip(mount)))continue;
    const svg=mount.querySelector('svg'),layers=[...svg.querySelectorAll('.hill-layer')],box=m.rect(mount),bounds=m.clip(mount),departure=old.layers.filter(x=>!layers.some(y=>y.dataset.item===x.id));
    const paintBox=layers.length?box:old.box,paintClip=layers.length?bounds:old.clip;
    const clipped={left:Math.max(paintBox.left,paintClip.left,bounds.left),top:Math.max(paintBox.top,paintClip.top,bounds.top),right:Math.min(paintBox.right,paintClip.right,bounds.right),bottom:Math.min(paintBox.bottom,paintClip.bottom,bounds.bottom)};clipped.width=clipped.right-clipped.left;clipped.height=clipped.bottom-clipped.top;
    const delay=after.delayFor?.(box)||0,g={...group,animate(el,frames,name,options={}){return group.animate(el,frames,name,{...options,delay:(options.delay||0)+delay});}};
    const stage=m.stage(g,clipped);stage.dataset.paint='page';const overlay=document.createElementNS('http://www.w3.org/2000/svg','svg');overlay.setAttribute('viewBox',`0 0 ${old.box.width} ${old.box.height}`);overlay.style.overflow='hidden';m.place(stage,overlay,old.box,clipped);
    for(const layer of departure){
      const cover=svg.querySelector('.hill-underpaint');
      if(cover){
        const ns='http://www.w3.org/2000/svg',defs=document.createElementNS(ns,'defs'),mask=document.createElementNS(ns,'mask'),white=document.createElementNS(ns,'rect'),slope=document.createElementNS(ns,'path'),wrapper=document.createElementNS(ns,'g'),id='departure-'+g.key+'-'+old.key.replace(/[^a-z0-9]/gi,'');
        mask.id=id;mask.setAttribute('maskUnits','userSpaceOnUse');mask.setAttribute('x','0');mask.setAttribute('y','0');mask.setAttribute('width',old.box.width);mask.setAttribute('height',old.box.height);white.setAttribute('width','100%');white.setAttribute('height','100%');white.setAttribute('fill','white');slope.setAttribute('d',cover.getAttribute('d'));slope.setAttribute('fill','black');mask.append(white,slope);defs.append(mask);overlay.append(defs);wrapper.setAttribute('mask',`url(#${id})`);wrapper.append(layer.copy);overlay.append(wrapper);g.animate(slope,[{opacity:0},{opacity:1}],'occlusion',{delay:m.number('hill-release',300)});
      }else overlay.append(layer.copy);
      const width=old.box.width,side=Math.max(m.number('shift',28),width*m.number('hill-side',.16)),fall=(layers.length?old.box.height-layer.mid:old.box.height+width)+m.number('hill-fall',24);layer.copy.style.transformOrigin=`${width*.72}px ${layer.mid}px`;
      g.animate(layer.copy,[{transform:'translate(0,0) rotate(0deg)'},{transform:'translate(0,0) rotate(0deg)',offset:m.number('hill-lift-start',120)/m.number('hill-leave',620)},{transform:`translate(4px,${-m.number('hill-lift',8)}px) rotate(-4deg)`,offset:m.number('hill-release',300)/m.number('hill-leave',620)},{transform:`translate(${side*.55}px,${fall*.35}px) rotate(11deg)`,offset:460/620},{transform:`translate(${side}px,${fall}px) rotate(24deg)`}],'hill-leave',{easing:m.token('linear')||'linear'});
      for(let i=0;i<3;i++){const crumb=document.createElementNS('http://www.w3.org/2000/svg','path');crumb.setAttribute('d',`M${width*.76+i*7} ${layer.mid}l5 -2l-1 5Z`);crumb.setAttribute('fill',layer.fill);overlay.append(crumb);g.animate(crumb,[{transform:'translate(0,0)',opacity:0},{opacity:1,offset:.12},{transform:`translate(${side*(.4+i*.15)}px,${fall*.9}px) rotate(${10+i*12}deg)`,opacity:0}],'crumb',{delay:m.number('crumb-start',320)+i*m.number('crumb-step',18)});}
    }
    // A final stratum has no next slope to hide behind. Its entire old viewport
    // stops painting after the fall, even while the longer clear scene continues.
    if(!layers.length&&departure.length){overlay.dataset.departure='last';g.animate(overlay,[{opacity:1},{opacity:1,offset:.999},{opacity:0}],'hill-leave');}
    const removedIndex=departure.length?old.layers.findIndex(x=>x.id===departure[0].id):-1;
    for(const layer of layers){
      const previous=old.layers.find(x=>x.id===layer.dataset.item),offset=previous?previous.mid-Number(layer.dataset.mid):20;
      const moving=undo||departure.length,order=Math.max(0,removedIndex-1-old.layers.findIndex(x=>x.id===layer.dataset.item));
      // Above twelve thin layers, group distant strata into at most thirteen
      // waves: individual 25ms offsets and the 900ms ceiling cannot both hold
      // for an arbitrarily large stack. All ordinary sample layers are distinct.
      const wave=removedIndex<=12?order:Math.floor(order*12/removedIndex),delay=undo?0:moving?m.number('hill-settle-start',420)+wave*m.number('hill-step',25):0,length=undo?m.number('undo',450):moving?Math.min(m.number('hill-bounce',330),m.number('hill',900)-delay):m.number('detail',320);
      g.animate(layer,[{transform:`translateY(${offset}px)`,opacity:previous?previous.opacity:layer.getAttribute('opacity')},{transform:`translateY(${undo?-bounce:bounce}px)`,offset:.65},{transform:`translateY(${-bounce*.35}px)`,offset:.85},{transform:'translateY(0)',opacity:layer.getAttribute('opacity')}],length,{delay});
    }
    const cap=layers[0],rim=cap?.querySelector('.hill-rim'),previous=cap&&old.layers.find(x=>x.id===cap.dataset.item);
    if(rim&&previous&&old.layers[0]?.id!==cap.dataset.item&&!undo){const ink=rim.cloneNode();ink.setAttribute('fill',previous.fill);cap.append(ink);g.keep(()=>ink.remove());g.animate(ink,[{clipPath:'inset(0 0 0 0)'},{clipPath:'inset(0 0 0 100%)'}],'cap',{delay:m.number('cap-start',600),easing:m.token('linear')||'linear'});}
    const disc=svg.querySelector('.hill-disc');if(disc&&old.disc&&layers.length){const dx=old.disc.x-Number(disc.getAttribute('cx')),dy=old.disc.y-Number(disc.getAttribute('cy'));for(const el of svg.querySelectorAll('.hill-disc,.moon-cut'))g.animate(el,[{transform:`translate(${dx}px,${dy||-bounce}px)`},{transform:'translate(0,0)'}],undo?'undo':'sun',{delay:undo?0:m.number('hill-settle-start',420)});}
  }
  if(!after.group)return group.seal();
};
