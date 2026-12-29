/* What a finished item looks like on its way out. The app changes its own state and
 * page before run(); everything here only paints, and cleans up after itself. */
import { motion as m } from './motion.js'
import { mesaHill } from './hill.js'
import { art } from './moment-art.js'

export const moments=(()=>{
  const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
  let turn=0,gesture=null,suppressClick=false,logoPresses=0,scrollMark=0;
  const lines={done:['One less thing to carry.','A little more sky.','That can leave the desk.'],approve:['Good to go.','The proof is in.','Signed off, sent onward.'],sendback:['Back with a useful note.','One more pass.','A correction, then onward.'],decide:['One question lighter.','Consider it settled.','A direction, at last.'],undo:['Back where it belongs.','Pencil, not stone.','Room for a second thought.']};
  function copy(kind){const choices=lines[kind]||lines.done;return choices[(turn++)%choices.length];}
  // The second line of the notice: what is clear now, or a small aside.
  const aside=(kind,mile={})=>mile.all?'Everything is clear.':mile.project?'Your part of this project is clear.':mile.section?'This section is clear.':mile.overdue?'Nothing overdue now.':copy(kind);
  function textLines(title){
    if(!title)return [];const out=[],walker=document.createTreeWalker(title,NodeFilter.SHOW_TEXT);
    for(let n;n=walker.nextNode();){const range=document.createRange();range.selectNodeContents(n);for(const r of range.getClientRects()){if(r.width<1)continue;const line=out.find(l=>Math.abs(l.lineTop-r.top)<2);if(line){line.left=Math.min(line.left,r.left);line.right=Math.max(line.right,r.right);line.width=line.right-line.left;}else out.push({left:r.left,right:r.right,top:r.top+r.height*.54,width:r.width,height:2,lineTop:r.top});}}
    return out.sort((a,b)=>a.top-b.top);
  }
  function wordLines(element){
    if(!element)return [];const lines=[],walk=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
    for(let text;text=walk.nextNode();)for(const word of text.textContent.matchAll(/\S+/g)){
      const range=document.createRange();range.setStart(text,word.index);range.setEnd(text,word.index+word[0].length);
      for(const r of range.getClientRects()){if(!r.width)continue;let line=lines.find(l=>Math.abs(l.top-r.top)<2);if(!line){line={left:r.left,top:r.top,right:r.right,bottom:r.bottom};lines.push(line);}else{line.left=Math.min(line.left,r.left);line.right=Math.max(line.right,r.right);line.bottom=Math.max(line.bottom,r.bottom);}}
    }
    return lines.sort((a,b)=>a.top-b.top).map(r=>({...r,width:r.right-r.left,height:r.bottom-r.top}));
  }
  const countKey=el=>{const region=el.closest('.summary,.section-nav,#workspace-nav,.hero,.section-title,.duo-page-heading');return `${el.dataset.count}:${el.dataset.countProject||''}:${region?.id||region?.className||''}`;};
  const intersect=(a,b)=>{if(!a||!b)return null;const left=Math.max(a.left,b.left),top=Math.max(a.top,b.top),right=Math.min(a.right,b.right),bottom=Math.min(a.bottom,b.bottom);return right>left&&bottom>top?{left,top,right,bottom,width:right-left,height:bottom-top}:null;};
  const pageDelay=(before,box)=>m.mode()==='full'&&before?.sheet&&intersect(box,intersect(before.sheet.box,before.sheet.clip))?m.number('stamp-rest-end',520):0;
  function capture(id){
    m.cancel();if(m.mode()==='none')return null;
    const row=all('[data-list-item]').find(x=>x.dataset.listItem===id),form=$('#item-form'),detail=form?.dataset.item===id?form:null;
    const source=detail?.querySelector('.proof-open')||detail?.querySelector('.dialog-proof')||row?.querySelector('.approval-evidence'),title=row?.querySelector('.title-text')||detail?.querySelector('h2'),box=m.rect(row),clip=row&&m.clip(row);
    const merged=textLines(title);
    const optionNodes=detail?[...detail.querySelectorAll('.choice')]:row?[...row.querySelectorAll('.choice')]:[];
    const options=optionNodes.map(el=>({snap:detail?{box:m.rect(el)}:m.snapshot(el),lines:wordLines(el.querySelector('strong')||el.querySelector('span')),value:el.dataset.option}));
        const sheet=detail&&m.snapshot(detail.closest('dialog[open]')||detail);
    if(sheet){if(document.documentElement.dataset.duoLayout)sheet.clip=intersect(sheet.clip,sheet.box);const body=detail.querySelector('.dialog-body'),choices=detail.querySelector('.choices');sheet.markArea=intersect(m.rect(body),m.clip(body));if(choices){sheet.choices={box:m.rect(choices),copy:m.clone(choices)};sheet.choicePart=[detail.closest('dialog[open]')||detail,...(detail.closest('dialog[open]')||detail).querySelectorAll('*')].indexOf(choices);}}
    return {id,sheet,box,clip,section:row?.closest('.owner-section')?.id,sections:all('.owner-section').map(el=>({id:el.id,box:m.rect(el)})),row:row&&m.snapshot(row),title:m.snapshot(title),lines:merged,check:m.rect(row?.querySelector('.check-glyph')),proof:detail&&source?{box:m.rect(source)}:m.snapshot(source),rowProof:m.snapshot(row?.querySelector('.approval-evidence')),options,ink:row?getComputedStyle(row).getPropertyValue('--project-ink'):detail?getComputedStyle(detail).getPropertyValue('--project-ink'):'var(--accent)',rows:all('[data-list-item]').map(el=>({id:el.dataset.listItem,section:el.closest('.owner-section')?.id,box:m.rect(el)})),counts:all('[data-count]').map((el,i)=>({key:countKey(el,i),text:el.textContent,digits:digitBoxes(el),snap:m.snapshot(el)})),hills:mesaHill.capture()};
  }
  function svg(markup,cls,viewBox){const el=document.createElementNS('http://www.w3.org/2000/svg','svg');el.setAttribute('viewBox',viewBox);el.setAttribute('class',cls);el.innerHTML=markup;return el;}
  function digitBoxes(el){
    const text=el.firstChild;if(!text||text.nodeType!==3)return [];return [...text.textContent].map((digit,i)=>{const range=document.createRange();range.setStart(text,i);range.setEnd(text,i+1);const r=range.getBoundingClientRect();return {digit,box:{left:r.left,top:r.top,width:r.width,height:r.height,right:r.right,bottom:r.bottom}};});
  }
  function counts(g,before,undo=false){
    for(const el of all('[data-count]')){
      const prev=before?.counts.find(x=>x.key===countKey(el));if(!prev?.snap||prev.text===el.textContent||el.closest('.clear-foot'))continue;
      const next=m.snapshot(el);if(!next)continue;
      const digits=digitBoxes(el),relocated=Math.abs(next.box.top-prev.snap.box.top)>next.box.height||Math.abs(next.box.left-prev.snap.box.left)>next.box.width,old=(prev.digits||[]).map((d,i)=>relocated?{...d,box:digits[i]?.box||digits.at(-1)?.box||d.box}:d),stage=m.stage(g,next.clip);if(!stage||!digits.length)continue;
      const delay=pageDelay(before,next.box);stage.dataset.paint='page';
      const left=Math.min(...digits.map(d=>d.box.left),...old.map(d=>d.box.left)),top=Math.min(...digits.map(d=>d.box.top),...old.map(d=>d.box.top)),right=Math.max(...digits.map(d=>d.box.right),...old.map(d=>d.box.right)),bottom=Math.max(...digits.map(d=>d.box.bottom),...old.map(d=>d.box.bottom));
      const frame={left,top,width:right-left,height:bottom-top},window=document.createElement('span');window.className='moment-counter';window.dataset.counter=countKey(el);m.place(stage,window,frame,next.clip);window.style.background=el.closest('.hero')?'var(--hero-sky)':'var(--bg)';
      for(let i=0;i<Math.max(digits.length,old.length);i++){
        const d=digits[i],prior=old[i],box=d?.box||prior.box,changed=prior?.digit!==d?.digit;
        const cell=document.createElement('span');cell.className='counter-cell';m.place(window,cell,{...box,width:Math.max(box.width,prior?.box.width||0)},frame);cell.style.overflow='hidden';
        const make=(value,role)=>{
          // Shape the complete number inside each clipped cell. Isolated glyphs
          // lose pair kerning; omitting numeric variants also changes widths.
          const span=document.createElement('span');span.textContent=value;span.dataset.digit=role;span.dataset.digitIndex=String(i);const style=getComputedStyle(el);
          for(const p of style)if(p.startsWith('font-')||['letter-spacing','line-height','color','text-rendering','text-transform','direction'].includes(p))span.style.setProperty(p,style.getPropertyValue(p));
          Object.assign(span.style,{position:'absolute',left:'0',top:'0',whiteSpace:'pre',opacity:'1'});cell.append(span);
          if(value){const range=document.createRange();range.setStart(span.firstChild,i);range.setEnd(span.firstChild,i+1);const r=range.getBoundingClientRect();span.style.left=(box.left-r.left)+'px';span.style.top=(box.top-r.top)+'px';}
          return span;
        };
        if(!changed){make(el.textContent,'still');continue;}
        const previous=make(prior?prev.text:'','old'),fresh=make(d?el.textContent:'','new'),distance=box.height*(undo?-1:1),hero=el.classList.contains('hero-count');
        if(d)fresh.dataset.targetBox=JSON.stringify(d.box);
        g.animate(previous,[{transform:'translateY(0)'},{transform:`translateY(${-distance}px)`}],'count',{essential:true,delay});
        g.animate(fresh,hero?[{transform:`translateY(${distance}px)`},{transform:`translateY(${-distance*.05}px)`,offset:.82},{transform:'translateY(0)'}]:[{transform:`translateY(${distance}px)`},{transform:'translateY(0)'}],'count',{essential:true,delay});
      }
    }
  }
  function tick(g,host,box,origin,undo=false){
    if(!box)return;const drawing=svg('<path class="tick" pathLength="1" d="M5 12.5L9.7 17.4L20 5.5"/>','moment-check','0 0 24 24');
    m.place(host,drawing,box,origin);g.animate(drawing.querySelector('.tick'),undo?[{strokeDashoffset:0},{strokeDashoffset:1}]:[{strokeDashoffset:1},{strokeDashoffset:0}],undo?'undo':'tick',{delay:undo?0:m.number('tick-start',60),essential:true});
    if(!undo)g.animate(drawing,[{transform:'scale(.94)'},{transform:'scale(1.09)',offset:.75},{transform:'scale(1)'}],'tick',{delay:m.number('tick-start',60),essential:true});
  }
  function flecks(g,stage,box,clip,ink,variant){
    if(!box||m.mode()!=='full')return;
    const marks=['M0 7L3 1H5L8 7H6L4 3L2 7Z','M0 4L3 7L8 0','M3 0Q8 7 3 8Q-2 7 3 0','M0 4L8 2'];
    for(let i=0;i<10+variant%3;i++){
      const mark=svg(`<path d="${marks[(i+variant)%4]}" ${i%4===1||i%4===3?'fill="none" stroke="currentColor" stroke-width="1.5"':'fill="currentColor"'}/>`,'moment-fleck','0 0 8 8');mark.style.color=i%3?'var(--accent)':ink;
      const size=m.number('fleck-min',4)+(i*3+variant)%m.number('fleck-range',6),angle=(-160+i*13+variant*7)*Math.PI/180,d=m.number('fleck-distance',24)+(i*17+variant*11)%(m.number('fleck-spread',40)+1),x=Math.cos(angle)*d,y=Math.sin(angle)*d;
      m.place(stage,mark,{left:box.left+box.width/2-size/2,top:box.top+box.height/2-size/2,width:size,height:size},clip);
      g.animate(mark,[{transform:'translate(0,0) rotate(0deg)',opacity:0},{opacity:1,offset:.06},{transform:`translate(${x*.65}px,${y}px) rotate(${i*37}deg)`,opacity:1,offset:.48},{transform:`translate(${x}px,${y+m.number('fleck-gravity',42)}px) rotate(${i*71}deg)`,opacity:0}],'flecks',{delay:m.number('fleck-start',100)});
    }
  }
  function strikeLines(g,host,lines,origin,undo=false){
    lines.forEach((line,i)=>{const strike=document.createElement('i');strike.className='moment-line';m.place(host,strike,line,origin);g.animate(strike,undo?[{transform:'scaleX(1)'},{transform:'scaleX(0)'}]:[{transform:'scaleX(0)'},{transform:'scaleX(1)'}],undo?'undo':m.number('strike',240)/Math.max(1,lines.length),{delay:undo?0:m.number('strike-start',160)+i*m.number('strike',240)/Math.max(1,lines.length),essential:true,easing:m.token('linear')||'linear'});});
  }
  function moveFollowers(g,before){
    const moved=new Set();
    for(const section of all('.owner-section')){
      const old=before.sections.find(s=>s.id===section.id),now=m.rect(section);if(section.id!==before.section&&old&&Math.abs(old.box.top-now.top)>.5){moved.add(section.id);g.animate(section,[{transform:`translateY(${old.box.top-now.top}px)`},{transform:'translateY(0)'}],'fold',{delay:m.number('fold-start',380),easing:m.token('linear')||'linear'});}
    }
    for(const el of all('[data-list-item]')){if(moved.has(el.closest('.owner-section')?.id))continue;const old=before.rows.find(x=>x.id===el.dataset.listItem),now=m.rect(el);if(old&&Math.abs(old.box.top-now.top)>.5)g.animate(el,[{transform:`translateY(${old.box.top-now.top}px)`},{transform:'translateY(0)'}],'fold',{delay:m.number('fold-start',380),easing:m.token('linear')||'linear'});}
  }
  function rowEnding(g,before,kind,variant){
    if(!before?.row)return;const stage=m.stage(g,before.clip);if(!stage)return;
    const following=before.rows.find(x=>x.box.top>before.box.top+.5),space=following?.section===before.section?following.box.top-before.box.top:before.box.height;
    const paper=document.createElement('div');paper.className='moment-paper';paper.dataset.paperItem=before.id;
    const bounds={left:before.clip.left,top:before.box.top,width:before.clip.width,height:Math.max(space,before.box.height)};
    m.place(stage,paper,bounds,before.clip);m.place(paper,before.row.copy,before.box,bounds);
    tick(g,paper,before.check,bounds);strikeLines(g,paper,before.lines,bounds);
    // The existing box is pressed; there is never a second outline.
    const check=before.row.copy.querySelector('.check-glyph');if(check)g.animate(check,[{transform:'scale(1)'},{transform:'scale(.88)',offset:.5},{transform:'scale(1)'}],'press',{essential:true});
    if(kind==='approve'||kind==='sendback')stamp(g,{...before,proof:before.rowProof},kind==='sendback',paper,bounds);
    if(kind==='decide')decision(g,before,paper,bounds);
    flecks(g,stage,before.check,before.clip,before.ink,variant);
    g.animate(paper,m.mode()==='calm'?[{opacity:1},{opacity:1,offset:.999},{opacity:0}]:[{transform:'scaleY(1)'},{transform:'scaleY(0)'}],'fold',{delay:m.number('fold-start',380),essential:true,easing:m.token('linear')||'linear'});
    moveFollowers(g,before);
    // Cover the new empty line until the single old paper has completely left.
    const empty=document.querySelector('#'+before.section+' .empty-filter');if(empty){g.animate(empty,[{opacity:0},{opacity:1}],'empty-line',{delay:m.number('empty-start',620),essential:true});const caret=empty.querySelector('svg');if(caret)g.animate(caret,[{transform:'translateY(0)'},{transform:'translateY(2px)',offset:.5},{transform:'translateY(0)'}],'caret',{delay:m.number('clear-start',650)});}
  }
  function stamp(g,before,sendback=false,host,origin,visibleArea){
    if(m.mode()!=='full'||!before?.proof||!host)return;
    const p=before.proof,small=p.box.width<150,w=p.box.width*.66,h=small?Math.max(26,w*.52):w*.43;
    let box={left:p.box.left+(p.box.width-w)/2,top:p.box.top+(p.box.height-h)*.42,width:w,height:h};
    // Keep the landed ink (including its seven-degree tilt) wholly inside the
    // visible body, even when the proof's natural centre is below the fold.
    if(visibleArea){const margin=m.number('mark-inset',8),scale=Math.min(1,(visibleArea.width-2*margin)/(w+h*.13),(visibleArea.height-2*margin)/(h+w*.13));box.width*=scale;box.height*=scale;const dx=box.height*.065,dy=box.width*.065;box.left=Math.max(visibleArea.left+margin+dx,Math.min(box.left,visibleArea.right-margin-box.width-dx));box.top=Math.max(visibleArea.top+margin+dy,Math.min(box.top,visibleArea.bottom-margin-box.height-dy));}
    const mark=svg(art.stamp(w,h,sendback),'moment-stamp',`0 0 ${w} ${h}`);mark.style.color='var(--accent-text)';m.place(host,mark,box,origin);
    g.animate(mark,[{transform:'scale(1.55) rotate(-12deg)'},{transform:'scale(.96) rotate(-7deg)',offset:.72},{transform:'scale(1) rotate(-7deg)'}],'stamp-land');
    const ring=svg(`<ellipse cx="${w/2}" cy="${h/2}" rx="${w*.49}" ry="${h*.48}"/>`,'moment-ink-ring',`0 0 ${w} ${h}`);m.place(host,ring,box,origin);g.animate(ring,[{transform:'scale(.8)',opacity:0},{transform:'scale(1)',opacity:.7,offset:.35},{transform:'scale(1.25)',opacity:0}],'ring',{delay:m.number('ring-start',120)});
  }
  function decision(g,before,host,origin,shift={x:0,y:0}){
    if(m.mode()!=='full'||!host)return;
    for(const option of before.options){if(!option.snap||!option.lines.length)continue;const chosen=option.value===before.answer,pad=m.number('choice-air',10),lines=option.lines;
      const left=Math.min(...lines.map(l=>l.left)),top=lines[0].top,right=Math.max(...lines.map(l=>l.right)),bottom=lines.at(-1).bottom;
      const boxes=chosen?[{left:left-pad,top:top-pad,width:right-left+2*pad,height:bottom-top+2*pad}]:lines.map(l=>({left:l.left,top:l.top+l.height*.54-1,width:l.width,height:2}));
      boxes.forEach((box,i)=>{const w=box.width,h=box.height,r=Math.min(12,h*.25);
        const drawing=svg(chosen?`<path pathLength="1" d="M${w*.48} 0C${w*.75} -1 ${w-1} 0 ${w-1} ${r}Q${w+1} ${h*.5} ${w-1} ${h-r}Q${w-2} ${h} ${w-r} ${h}C${w*.6} ${h+1} 1 ${h} 1 ${h-r}Q-1 ${h*.5} 1 ${r}Q2 0 ${r} 0L${w*.48} 0"/><path class="pen-pressure" pathLength="1" d="M1 ${h*.35}Q-1 ${h*.8} ${r} ${h}"/>`:`<path pathLength="1" d="M0 1H${w}"/>`,'moment-circle',`0 0 ${w} ${h}`);
        drawing.dataset.choice=chosen?'chosen':'other';drawing.dataset.option=option.value;drawing.dataset.line=String(i);m.place(host,drawing,{...box,left:box.left+shift.x,top:box.top+shift.y},origin);for(const path of drawing.querySelectorAll('path'))g.animate(path,[{strokeDasharray:1,strokeDashoffset:1},{strokeDasharray:1,strokeDashoffset:0}],chosen?'choice':'cross',{delay:chosen?m.number('choice-start',30):m.number('cross-start',170)});
      });
    }
  }
  function detailEnding(g,before,kind){
    // capture() gives every sheet effect the same page boundary.
    const snap=before.sheet;
    const stage=m.stage(g,snap.clip);if(!stage)return;stage.dataset.paint='sheet';
    const paper=document.createElement('div');paper.className='moment-detail-paper';paper.dataset.paperItem=before.id;m.place(stage,paper,snap.box,snap.clip);m.place(paper,snap.copy,snap.box,snap.box);
    if(kind==='approve'||kind==='sendback')stamp(g,before,kind==='sendback',paper,snap.box,snap.markArea);else if(kind==='decide'){
      const choices=snap.choices,area=snap.markArea,inset=m.number('mark-inset',8),shift={x:0,y:0};
      if(choices&&area&&(choices.box.top<area.top+inset||choices.box.bottom>area.bottom-inset)){
        const top=Math.max(area.top+inset,Math.min(choices.box.top,area.bottom-choices.box.height-inset));shift.y=top-choices.box.top;
        const oldChoices=paper.querySelector(`[data-clone-part="${snap.choicePart}"]`);for(const node of [oldChoices,...oldChoices.querySelectorAll('*')])node.style.visibility='hidden';
        const placed=m.place(paper,choices.copy,{...choices.box,top},snap.box);placed.classList.add('moment-choice-paper');placed.style.removeProperty('z-index');placed.style.background='var(--bg)';
      }
      decision(g,before,paper,snap.box,shift);
    }
    // Text-bearing paper is opaque for its entire life. Only geometry reveals
    // the already active destination; no cross-fade can attribute an old mark.
    const exit=kind==='sendback'?`translateX(${snap.box.width*1.12}px) rotate(12deg)`:kind==='decide'?`translateY(${snap.box.height*1.1}px) scaleY(.8)`:`translateY(${-snap.box.height*1.12}px)`;
    g.animate(paper,[{transform:'translate(0,0)'},{transform:'translate(1px,1px)',offset:.18},{transform:'translate(-1px,0)',offset:.24},{transform:'translate(0,0)',offset:.29},{transform:'translate(0,0)',offset:m.number('stamp-rest-end',520)/m.number('sheet-ending',760)},{transform:exit}],'sheet-ending',{easing:m.token('linear')||'linear',essential:true});
  }
  function character(kind='nod',target=$('.hero .icon-caret')){
    if(m.mode()!=='full'||!target||!m.visible(m.rect(target),m.clip(target)))return Promise.resolve();const g=m.begin('character'),original=getComputedStyle(target).transform,base=original==='none'?'':original,lean=m.number('tilt',5),peek=m.number('peek-distance',4);
    const frames=kind==='doze'?[{transform:base},{transform:`${base} rotate(${lean}deg) translateY(${m.number('peek-distance',4)/2}px)`,offset:.5},{transform:base}]:kind==='logo'?[{transform:base},{transform:`${base} translateY(${-peek*2}px) rotate(${-lean}deg)`,offset:.35},{transform:`${base} translateY(${-peek}px) rotate(${lean}deg)`,offset:.7},{transform:base}]:[{transform:base},{transform:`${base} translateY(${kind==='lean'?0:-peek}px) rotate(${kind==='lean'?lean:0}deg)`,offset:.4},{transform:base}];g.animate(target,frames,'caret');return g.seal();
  }
  function allClear(g){
    if(m.mode()!=='full')return;
    for(const mount of all('[data-hill-empty=true]')){
      const art=mount.querySelector('svg'),box=m.rect(mount);if(!art||!m.visible(box,m.clip(mount)))continue;
      const period=art.dataset.period,initial=Math.min(box.height,document.documentElement.dataset.duoLayout==='spread'?104:124),bottom=Math.max(0,box.height-initial);
      g.animate(mount.closest('.clear-landscape')||mount,[{clipPath:`inset(0 0 ${bottom}px 0)`},{clipPath:`inset(0 0 ${bottom}px 0)`,offset:.24},{clipPath:'inset(0 0 0 0)',offset:.72},{clipPath:'inset(0 0 0 0)'}],'scene');
      const sun=art.querySelector('.clear-sun');if(sun)g.animate(sun,[{transform:`translateY(${period==='morning'?24:-32}px)`},{transform:'translateY(0)'}],'clear-sun',{delay:m.number('clear-start',650)});
      const bands=art.querySelector('.sun-bands');if(bands)g.animate(bands,[{opacity:0},{opacity:1}],'clear-band',{delay:m.number('clear-band-start',1100)});
      const watcher=art.querySelector('.hill-surprise');if(watcher){const base=getComputedStyle(watcher).transform,late=period==='night'||period==='evening';g.animate(watcher,[{transform:`${base} translate(-18px,18px)`,opacity:0},{transform:`${base} translate(-18px,18px)`,opacity:0,offset:.60},{transform:`${base} translate(-9px,-7px)`,opacity:1,offset:.76},{transform:base,opacity:1,offset:.86},{transform:late?`${base} rotate(5deg)`:base,opacity:1,offset:.94},{transform:base,opacity:1}],'scene');}
      if(period==='night'){const b=m.rect(mount),c=m.clip(mount),fold=Number(art.dataset.spreadFold)||0,left=Math.max(b.left,c.left,fold?b.left+fold+12:0),top=Math.max(b.top,c.top),stage=m.stage(g,{left,top,width:Math.min(b.right,c.right)-left,height:Math.min(b.bottom,c.bottom)-top}),star=svgElement(period,b.width,b.height);m.place(stage,star,b,{left,top});g.animate(star,[{opacity:0,transform:'translate(0,0)'},{opacity:1,offset:.25},{opacity:0,transform:'translate(64px,18px)'}],'star',{delay:m.number('star-start',1650)});}
      for(const bird of art.querySelectorAll('.clear-birds,.clear-cloud'))g.animate(bird,[{transform:'translateX(-22px)'},{transform:'translateX(0)'}],'sky',{delay:m.number('sky-start',1000)});
    }
    for(const el of all('.clear-title,.clear-foot,.project-clear'))g.animate(el,[{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}],'clear-arrival',{delay:m.number('clear-start',650)});
    const skip=()=>g.cancel();document.addEventListener('pointerdown',skip,{once:true,capture:true});document.addEventListener('keydown',skip,{once:true,capture:true});g.keep(()=>{document.removeEventListener('pointerdown',skip,true);document.removeEventListener('keydown',skip,true);});
  }
  function svgElement(period,w,h){return svg(art.sky(period,w,h),'moment-sky',`0 0 ${w} ${h}`);}
  function run(kind,before,options={}){
    m.feel(kind);if(m.mode()==='none'||!before)return Promise.resolve();const g=m.begin('transaction'),variant=turn%3;before.answer=options.answer;
    if(kind==='undo'){
      const row=all('[data-list-item]').find(x=>x.dataset.listItem===before.id),snap=row&&m.snapshot(row);
      if(snap){const stage=m.stage(g,snap.clip),paper=document.createElement('div');paper.className='moment-paper';paper.dataset.paperItem=before.id;m.place(stage,paper,snap.box,snap.clip);m.place(paper,snap.copy,snap.box,snap.box);tick(g,paper,m.rect(row.querySelector('.check-glyph')),snap.box,true);strikeLines(g,paper,textLines(row.querySelector('.title-text')),snap.box,true);g.animate(row,[{opacity:0},{opacity:0}],'undo',{essential:true});g.animate(paper,m.mode()==='full'?[{transform:'scaleY(.5)'},{transform:'scaleY(1)'}]:[{opacity:1},{opacity:1}],'undo',{essential:true});}
    }else{
      rowEnding(g,before,kind,variant);
      if(before.sheet&&m.mode()==='full')detailEnding(g,before,kind);
    }
    counts(g,before,kind==='undo');mesaHill.update(before.hills,{group:g,undo:kind==='undo',delayFor:box=>pageDelay(before,box)});
    if(options.milestones?.all||options.milestones?.project)allClear(g);else if(options.milestones?.overdue)character('nod',all('.empty-filter .caret-drawing,.empty-state .icon-caret,.hero .icon-caret').find(el=>m.visible(m.rect(el),m.clip(el))));
    return g.seal();
  }
  function transfer(kind,before,{returnDate=''}={}){
    if(m.mode()==='none'||!before)return Promise.resolve();const g=m.begin('transaction');
    const source=before.row||before.title||before.sheet;
    if(m.mode()==='full'&&source){
      const stage=m.stage(g,source.clip),paper=document.createElement('div');paper.className='moment-transfer moment-paper';paper.dataset.transfer=kind;m.place(stage,paper,source.box,source.clip);m.place(paper,source.copy,source.box,source.box);
      const distance=m.number('transfer-distance',72),hop=m.number('transfer-hop',6);
      g.animate(paper,kind==='hand'?[{transform:'translate(0,0)',opacity:1},{transform:`translate(${distance*.3}px,${-hop}px)`,opacity:1,offset:.3},{transform:`translate(${distance*.6}px,0)`,opacity:.8,offset:.6},{transform:`translate(${distance}px,${-hop}px)`,opacity:0}]:[{transform:'translateX(0)',opacity:1},{transform:`translateX(${distance}px)`,opacity:0}],'transfer');
      const label=document.createElement('span');label.className='moment-transfer-label';label.textContent=kind==='defer'?'Back '+returnDate:'With the agents';m.place(stage,label,{...source.box,height:32},source.clip);g.animate(label,[{opacity:0},{opacity:1,offset:.5},{opacity:0}],'transfer');
      if(before.sheet&&source!==before.sheet){const echo=m.echo(g,before.sheet);g.animate(echo,[{transform:'translateX(0)',opacity:1},{transform:`translateX(${distance}px)`,opacity:0}],'transfer');}
    }
    counts(g,before,false);mesaHill.update(before.hills,{group:g});return g.seal();
  }
  function enter(target,kind='detail'){if(m.mode()!=='full'||!target)return Promise.resolve();const g=m.begin(kind);g.animate(target,[{opacity:.5,transform:`translateY(${m.number('rise',12)}px)`},{opacity:1,transform:'translateY(0)'}],'detail');return g.seal();}
  function titleTravel(old,target){
    if(m.mode()!=='full'||!old||!target)return Promise.resolve();const g=m.begin('title'),box=m.rect(target),host=target.closest('dialog[open]')||undefined;
    const fallback=()=>g.animate(target,[{transform:`translate(${old.box.left-box.left}px,${old.box.top-box.top}px) scale(${Math.min(1,old.box.width/box.width)})`,opacity:.3},{transform:'translate(0,0) scale(1)',opacity:1}],'detail');
    if(document.documentElement.dataset.duoLayout==='spread'){const echo=m.echo(g,old);g.animate(echo,[{opacity:1},{opacity:0}],'detail');g.animate(target,[{opacity:0,transform:`translateY(${m.number('rise',12)}px)`},{opacity:1,transform:'translateY(0)'}],'detail');}
    else if(document.startViewTransition&&(!host||m.rect(host).width>=innerWidth-1)){m.cancel('sheet-open');const echo=m.echo(g,old,host);if(echo){echo.style.viewTransitionName='mesa-title';target.style.opacity='0';const vt=document.startViewTransition(()=>{if(g.cancelled)return;echo.remove();target.style.opacity='';target.style.viewTransitionName='mesa-title';});vt.ready.catch(()=>{});g.keep(()=>{vt.skipTransition();target.style.opacity='';target.style.viewTransitionName='';});g.track(vt.finished);}else fallback();}else fallback();return g.seal();
  }
  function bindGestures(actions){
    document.addEventListener('pointerdown',event=>{
      suppressClick=false;
      if(m.mode()!=='full'||event.button>0)return;
      const head=event.target.closest('dialog[open] .dialog-head'),row=event.target.closest('[data-list-item]');
      if(head&&!event.target.closest('button'))gesture={type:'sheet',el:head.closest('dialog'),x:event.clientX,y:event.clientY,id:event.pointerId,delta:0};
      else if(event.pointerType==='touch'&&row?.dataset.kind==='do'&&row&&!event.target.closest('button,a,input,textarea')&&document.documentElement.dataset.compact==='true')gesture={type:'row',el:row,x:event.clientX,y:event.clientY,id:event.pointerId,delta:0};
    });
    document.addEventListener('pointermove',event=>{
      if(!gesture||gesture.id!==event.pointerId)return;const dx=event.clientX-gesture.x,dy=event.clientY-gesture.y,raw=gesture.type==='sheet'?dy:dx;
      if(gesture.type==='row'&&Math.abs(dy)>Math.abs(dx)&&Math.abs(dy)>m.number('drag-slop',8)){gesture.el.style.transform='';gesture=null;return;}
      if(raw<0){gesture.delta=0;gesture.el.style.transform='';return;}gesture.delta=raw;if(raw<m.number('drag-slop',8))return;event.preventDefault();gesture.el.setPointerCapture?.(event.pointerId);gesture.el.style.transform=gesture.type==='sheet'?`translateY(${raw*m.number('swipe-resistance',.58)}px)`:`translateX(${raw*m.number('swipe-resistance',.58)}px)`;
    },{passive:false});
    function release(event,cancelled=false){if(!gesture||gesture.id!==event.pointerId)return;const p=gesture;gesture=null;const threshold=m.number(p.type==='sheet'?'sheet-threshold':'swipe-threshold',p.type==='sheet'?104:88),transform=p.el.style.transform;p.el.style.transform='';if(p.el.hasPointerCapture?.(event.pointerId))p.el.releasePointerCapture(event.pointerId);if(p.delta>m.number('drag-slop',8)&&!cancelled)suppressClick=true;
      if(!cancelled&&p.delta>=threshold){if(p.type==='sheet')actions.dismiss(p.el);else actions.complete(p.el.dataset.listItem);return;}
      if(p.delta<m.number('drag-slop',8))return;
      const g=m.begin('spring');g.animate(p.el,[{transform:transform||'none'},{transform:p.type==='sheet'?`translateY(${-m.number('settle',3)}px)`:`translateX(${-m.number('settle',3)}px)`,offset:.7},{transform:'translate(0,0)'}],'detail');g.seal();
    }
    document.addEventListener('pointerup',e=>release(e));document.addEventListener('pointercancel',e=>release(e,true));
    document.addEventListener('click',e=>{if(suppressClick){suppressClick=false;e.preventDefault();e.stopImmediatePropagation();}},{capture:true});
    const reset=()=>{if(gesture){gesture.el.style.transform='';gesture=null;suppressClick=false;}};m.onCancel(reset);window.addEventListener('resize',reset);window.addEventListener('hashchange',reset);document.addEventListener('visibilitychange',reset);
    document.addEventListener('click',e=>{if(e.target.closest('.brand')){if(++logoPresses%5===0){character('logo');actions.notice('Proofread enough. Take a little air.');}}else logoPresses=0;});
    document.addEventListener('pointerdown',e=>{if(e.target.closest('.hero .inserted'))character('lean');},{passive:true});
    document.addEventListener('scroll',()=>{const y=$('#main')?.scrollTop||window.scrollY;if(y-scrollMark>m.number('long-scroll',480)){scrollMark=y;const brand=$('.brand img');if(brand&&m.mode()==='full'){const g=m.begin('peek'),b=m.rect(brand),c=m.clip(brand),stage=m.stage(g,c),caret=svg('<path d="M0 12L6 4H10L16 12H12.5L8 6L3.5 12Z" fill="var(--accent)"/>','', '0 0 16 16');m.place(stage,caret,{left:b.left+b.width*.43,top:b.bottom-8,width:16,height:16},c);g.animate(caret,[{transform:`translateY(${m.number('peek-distance',4)}px)`,opacity:0},{transform:`translateY(${-m.number('peek-distance',4)}px)`,opacity:1,offset:.4},{transform:'translateY(0)',opacity:0}],'caret');g.seal();}}},{capture:true,passive:true});
  }
  function bindHill(){let hovered=null;function clear(){hovered?.label.remove();hovered?.line?.remove();hovered=null;}
    function point(layer){if(!layer||hovered?.layer===layer)return;clear();const mount=layer.closest('.hill-scene');if(!mount)return;const label=document.createElement('span');label.className='hill-label';label.setAttribute('aria-hidden','true');label.textContent=layer.getAttribute('aria-label')?.replace(/^Open /,'');mount.append(label);const box=m.rect(mount),b=m.rect(layer);label.style.left=Math.max(8,Math.min(box.width-label.offsetWidth-8,b.left-box.left))+'px';label.style.top=Math.max(4,Math.min(box.height-label.offsetHeight-4,b.top-box.top-label.offsetHeight-6))+'px';
      // The outline is drawn over the finished picture, so no part of the mountain moves.
      const line=layer.querySelector('.hill-bed')?.cloneNode();if(line){for(const [k,v] of Object.entries({class:'hill-outline',fill:'none',stroke:'var(--bg)','stroke-width':2.5,'stroke-linejoin':'round','pointer-events':'none'}))line.setAttribute(k,v);layer.closest('svg').append(line);}
      hovered={layer,label,line};}
    m.onCancel(clear);document.addEventListener('pointerover',e=>point(e.target.closest('.hill-layer')));document.addEventListener('pointerout',e=>{if(e.target.closest('.hill-layer')&&!e.relatedTarget?.closest?.('.hill-layer'))clear();});document.addEventListener('focusin',e=>point(e.target.closest('.hill-layer')));document.addEventListener('focusout',clear);document.addEventListener('pointerdown',e=>{const layer=e.target.closest('.hill-layer');if(layer)point(layer);});window.addEventListener('hashchange',clear);window.addEventListener('resize',clear);
  }
  return {aside,capture,run,transfer,enter,titleTravel,character,bindGestures,bindHill};
})();
