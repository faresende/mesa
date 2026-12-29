/* Motion owns paint, never application state. Latest transaction wins; every
 * animation, temporary node and gesture has a synchronous cancellation path. */
export const motion=(env=>{
  const doc=env.document,html=doc.documentElement,media=env.matchMedia('(prefers-reduced-motion: reduce)'),groups=new Map(),idle=[],cancellations=new Set();
  let preference=null,sounds=false,audio=null,serial=0,revision=0;
  const token=name=>env.getComputedStyle(html).getPropertyValue('--motion-'+name).trim();
  const number=(name,fallback)=>parseFloat(token(name))||fallback;
  const mode=()=>['full','calm','none'].includes(preference)?preference:media.matches?'none':'full';
  const duration=name=>mode()==='none'?0:(typeof name==='number'?name:number(name,320));
  function sync(){html.dataset.movement=mode();}
  function settle(){sync();if(!groups.size)idle.splice(0).forEach(resolve=>resolve());}
  const scrolled=new WeakMap();
  function cancel(key){if(key===undefined){for(const cleanup of cancellations)cleanup();for(const k of [...groups.keys()])cancel(k);return;}const group=groups.get(key);if(!group)return;groups.delete(key);revision++;group.cancelled=true;if(group.deadline)env.clearTimeout(group.deadline);for(const a of group.animations)a.cancel();for(const cleanup of group.cleanups)cleanup();group.resolve();settle();}
  function begin(key='effect-'+(++serial)){
    cancel(key);let resolve;const finished=new Promise(r=>resolve=r),group={key,animations:new Set(),cleanups:new Set(),cancelled:false,resolve,finished,pending:0,sealed:false};for(const el of [doc.scrollingElement,...(doc.querySelectorAll?.('#main,.dialog-body')||[])])if(el)scrolled.set(el,el.scrollTop);groups.set(key,group);revision++;sync();
    // A closed dialog can leave a WAAPI finished promise pending in Chrome.
    // Bound the *production* group too, and expose its targets for diagnostics.
    const finish=()=>{if(group.sealed&&!group.pending&&groups.get(key)===group)cancel(key);};
    const guard=ms=>{if(!env.setTimeout)return;if(group.deadline)env.clearTimeout(group.deadline);group.limit=Math.max(group.limit||0,ms+1000);group.deadline=env.setTimeout(()=>cancel(key),group.limit);};
    const api={key,finished,get cancelled(){return group.cancelled;},track(promise){guard(duration('detail'));group.pending++;return Promise.resolve(promise).catch(()=>{}).then(()=>{group.pending--;finish();});},keep(cleanup){if(group.cancelled)cleanup();else group.cleanups.add(cleanup);},
      animate(el,frames,name='row',options={}){
        const allowed=mode()==='full'||mode()==='calm'&&options.essential;
        if(!allowed||!el?.animate||group.cancelled||doc.hidden)return Promise.resolve();
        let animation;try{animation=el.animate(frames,{easing:token(options.ease||'ease')||'ease-out',fill:'both',...options,duration:duration(name),delay:(options.delay||0)});}catch{return Promise.resolve();}
        group.animations.add(animation);group.pending++;guard(duration(name)+(options.delay||0));
        return animation.finished.catch(()=>{}).then(()=>{group.pending--;finish();});
      },seal(){group.sealed=true;finish();return finished;},cancel(){cancel(key);}};
    return api;
  }
  function diagnostics(){return [...groups.values()].map(g=>({key:g.key,sealed:g.sealed,pending:g.pending,animations:[...g.animations].map(a=>({state:a.playState,time:a.currentTime,target:a.effect?.target?.tagName,connected:a.effect?.target?.isConnected,timing:a.effect?.getTiming?.()}))}));}
  function whenIdle(limit=Math.max(10000,duration('scene')+1000)){return new Promise((resolve,reject)=>{
    let timer,done=false;const finish=error=>{if(done)return;done=true;if(timer)env.clearTimeout(timer);const i=idle.indexOf(check);if(i>=0)idle.splice(i,1);error?reject(error):resolve();};
    const check=()=>{if(done)return;if(groups.size){if(!idle.includes(check))idle.push(check);return;}const version=revision,stable=()=>{if(groups.size||version!==revision)check();else finish();};if(env.requestAnimationFrame)env.requestAnimationFrame(()=>env.requestAnimationFrame(stable));else stable();};
    if(env.setTimeout)timer=env.setTimeout(()=>finish(new Error('MesaMotion idle exceeded '+limit+'ms: '+JSON.stringify(diagnostics()))),limit);check();
  });}
  function detach(){for(const g of [...groups.values()])if([...g.animations].some(a=>{const el=a.effect?.target;return el&&(!el.isConnected||el.closest?.('dialog:not([open])'));}))cancel(g.key);}
  if(env.MutationObserver)new env.MutationObserver(detach).observe(doc.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['open','hidden']});
  doc.addEventListener('close',detach,true);
  function configure(settings={}){preference=['full','calm','none'].includes(settings.movement)?settings.movement:null;sounds=!!settings.sounds;cancel();if(mode()==='none')for(const a of doc.getAnimations?.()||[])a.cancel();if(!sounds)stopAudio();sync();}
  function rect(el){if(!el?.getBoundingClientRect)return null;const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};}
  function clip(el){
    let r={left:0,top:0,right:env.innerWidth,bottom:env.innerHeight};
    for(let p=el?.parentElement;p&&p!==doc.body;p=p.parentElement){const s=env.getComputedStyle(p);if(/auto|scroll|hidden|clip/.test(s.overflow+s.overflowX+s.overflowY)||p.matches('dialog,#duo-detail')){const b=rect(p);r={left:Math.max(r.left,b.left),top:Math.max(r.top,b.top),right:Math.min(r.right,b.right),bottom:Math.min(r.bottom,b.bottom)};}}
    const surface=el?.closest('#workspace-nav,#app-header');if(surface){const b=rect(surface);r={left:Math.max(r.left,b.left),top:Math.max(r.top,b.top),right:Math.min(r.right,b.right),bottom:Math.min(r.bottom,b.bottom)};}
    const header=doc.querySelector('#app-header'),nav=doc.querySelector('#workspace-nav');
    if(!el?.closest('dialog,#app-header,#workspace-nav,#duo-detail')&&header)r.top=Math.max(r.top,rect(header).bottom);
    if(nav&&!nav.hidden&&nav.dataset.position==='bottom')r.bottom=Math.min(r.bottom,rect(nav).top);
    return {...r,width:Math.max(0,r.right-r.left),height:Math.max(0,r.bottom-r.top)};
  }
  const visible=(r,c)=>!!r&&r.width>0&&r.height>0&&r.right>c.left&&r.left<c.right&&r.bottom>c.top&&r.top<c.bottom;
  function clone(el){
    const copy=el.cloneNode(true),a=[el,...el.querySelectorAll('*')],b=[copy,...copy.querySelectorAll('*')];
    for(let i=0;i<a.length;i++){
      const style=env.getComputedStyle(a[i]);
      // Copy the complete computed context, including box-sizing, font axes,
      // negative insets and letter spacing. Widths remain border-box widths.
      for(const prop of style)b[i].style.setProperty(prop,style.getPropertyValue(prop));
      b[i].style.animation='none';b[i].style.transition='none';
      for(const attr of [...b[i].attributes])if(/^(?:id|class|role|tabindex|name|href|for|autofocus)$/.test(attr.name)||attr.name.startsWith('data-')||attr.name.startsWith('aria-'))b[i].removeAttribute(attr.name);
      if(b[i].matches('input,textarea,select')){b[i].value=a[i].value;b[i].checked=a[i].checked;}
      if(b[i].matches('button,input,textarea,select'))b[i].disabled=true;
      b[i].dataset.clonePart=String(i);
    }
    copy.setAttribute('aria-hidden','true');copy.inert=true;
    // A snapshot root is no longer a grid/flex child. Keep its *border box*,
    // not its former parent placement. Descendant positioning stays intact.
    Object.assign(copy.style,{margin:'0',boxSizing:'border-box',minWidth:'0',minHeight:'0',maxWidth:'none',maxHeight:'none',right:'auto',bottom:'auto',transform:'none',gridArea:'auto',flex:'none'});
    copy._mesaSources=a.map((node,i)=>({part:i,box:rect(node)}));
    copy._mesaScroll=a.map((node,i)=>({part:i,x:node.scrollLeft,y:node.scrollTop}));
    return copy;
  }
  function snapshot(el){if(!el)return null;const box=rect(el),bounds=clip(el);return visible(box,bounds)?{box,clip:bounds,copy:clone(el)}:null;}
  function stage(group,bounds,host){
    if(mode()==='none'||!bounds||!bounds.width||!bounds.height)return null;
    const layer=doc.createElement('div');layer.className='mesa-effect';layer.setAttribute('aria-hidden','true');layer.inert=true;layer.dataset.effect=group.key;
    Object.assign(layer.style,{left:bounds.left+'px',top:bounds.top+'px',width:bounds.width+'px',height:bounds.height+'px'});
    (host||doc.body).append(layer);group.keep(()=>layer.remove());return layer;
  }
  function place(stage,el,box,bounds){if(!stage||!el)return null;Object.assign(el.style,{position:'absolute',left:(box.left-bounds.left)+'px',top:(box.top-bounds.top)+'px',width:box.width+'px',height:box.height+'px',margin:'0',boxSizing:'border-box',right:'auto',bottom:'auto',maxWidth:'none',maxHeight:'none'});stage.append(el);for(const entry of el._mesaScroll||[]){const node=entry.part===0?el:el.querySelector('[data-clone-part="'+entry.part+'"]');if(node){node.scrollLeft=entry.x;node.scrollTop=entry.y;}}return el;}
  function echo(group,snap,host){if(!snap)return null;const s=stage(group,snap.clip,host);return place(s,snap.copy,snap.box,snap.clip);}
  function stopAudio(){if(audio){const old=audio;audio=null;old.close().catch(()=>{});}}
  function sound(kind='done',preview=false){
    if((!sounds&&!preview)||doc.hidden)return false;
    const Context=env.AudioContext||env.webkitAudioContext;if(!Context)return false;
    try{audio||=new Context();const ctx=audio;ctx.resume().catch(()=>{});const t=ctx.currentTime,stamp=kind==='approve',length=number(stamp?'sound-stamp':'sound-tick',stamp?55:25)/1000;
      // A filtered noise click: no melody, recording, fetch or continuing tone.
      const buffer=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*length),ctx.sampleRate),data=buffer.getChannelData(0);for(let i=0;i<data.length;i++)data[i]=(Math.random()*2-1)*(1-i/data.length);
      const source=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),gain=ctx.createGain();source.buffer=buffer;filter.type='lowpass';filter.frequency.value=stamp?780:kind==='undo'?1500:2400;gain.gain.setValueAtTime(.055,t);gain.gain.exponentialRampToValueAtTime(.001,t+length);source.connect(filter).connect(gain).connect(ctx.destination);source.start(t);source.stop(t+length);source.onended=()=>{source.disconnect();filter.disconnect();gain.disconnect();if(audio===ctx){audio=null;ctx.close().catch(()=>{});}};return true;
    }catch{stopAudio();return false;}
  }
  function feel(kind){if(mode()!=='none'&&typeof env.navigator?.vibrate==='function')try{env.navigator.vibrate(kind==='approve'?[number('haptic-tick',8),number('haptic-gap',20),number('haptic-end',5)]:number('haptic-tick',8));}catch{}sound(kind);}
  function daily(mount){
    if(!mount)return Promise.resolve();const day=new Date().toLocaleDateString('en-CA'),key='opening-day';let seen;try{seen=env.localStorage.getItem(key);env.localStorage.setItem(key,day);}catch{seen=html.dataset.openingDay;}html.dataset.openingDay=day;
    if(seen===day||mode()!=='full')return Promise.resolve();return opening(mount);
  }
  function opening(mount){const g=begin('opening'),layers=[...mount.querySelectorAll('.hill-layer')];const step=layers.length>1?number('opening-stagger',240)/(layers.length-1):0;layers.forEach((el,i)=>g.animate(el,[{transform:`translateY(${-number('opening-distance',16)}px) scaleY(1)`},{transform:'translateY(0) scaleY(.94)',offset:.72},{transform:'translateY(-1px) scaleY(1.02)',offset:.86},{transform:'translateY(0) scaleY(1)'}],'opening',{delay:(layers.length-i-1)*step}));return g.seal();}
  doc.addEventListener('pointerdown',()=>cancel('opening'),{capture:true,passive:true});
  doc.addEventListener('keydown',()=>cancel('opening'),{capture:true});
  doc.addEventListener('visibilitychange',()=>{if(doc.hidden){cancel();stopAudio();}});
  env.addEventListener('pagehide',()=>{cancel();stopAudio();});env.addEventListener('resize',()=>cancel());
  // Only the reader's own scrolling ends an effect. Scroll events also arrive late for
  // a copy restoring its position, a sheet that just closed, or the render before the effect.
  doc.addEventListener('scroll',e=>{
    const el=e.target===doc?doc.scrollingElement:e.target;
    if(el?.closest?.('.mesa-effect,dialog:not([open])')||scrolled.get(el)===el?.scrollTop)return;
    cancel();
  },{capture:true,passive:true});
  media.addEventListener('change',()=>{cancel();sync();});sync();
  return {mode,configure,onCancel(fn){cancellations.add(fn);return()=>cancellations.delete(fn);},duration,token,number,begin,cancel,rect,clip,visible,clone,snapshot,stage,place,echo,feel,sound,daily,opening,whenIdle,diagnostics,get active(){return groups.size;}};
})(window);
