/* All Duo detection lives here. Only measured viewport sizes and safe areas are
   used. Spread: 800–1023 x 480–720. Compact: <=480 x <=640, or right safe area
   >=60 with left=0. Turned: the measured 669 x 867–869 profile; one page with
   bottom navigation. Other phones, tablets and computers retain the regular UI. */
export const viewport = (() => {
 const profiles={spread:[800,1023,480,720],compact:[0,480,0,640],turned:[669,669,867,869]};
 const within=(p,w,h)=>w>=p[0]&&w<=p[1]&&h>=p[2]&&h<=p[3];
 function classify({width,height,right=0,left=0,bottom=0}){
  const installed=right>=60&&left===0;
  const layout=within(profiles.spread,width,height)?'spread':within(profiles.turned,width,height)?'turned':installed||within(profiles.compact,width,height)?'closed':'regular';
  const nav=layout==='regular'?'none':layout==='spread'||installed?'rail':'bottom';
  return {layout,nav,phone:layout==='regular'&&width<=599,installed,right,left,bottom,rail:nav==='rail'?(installed?right:84):0,clock:nav==='rail'?(layout==='spread'?224:256):0};
 }
 const listeners=new Set(),api={classify,profiles,state:{layout:'regular',nav:'none'},subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);}};
 const root=document.documentElement;
 function update(){
  const probe=document.getElementById('safe-area-probe'),safe=getComputedStyle(probe);
  const next=classify({width:innerWidth,height:innerHeight,right:parseFloat(safe.paddingRight)||0,left:parseFloat(safe.paddingLeft)||0,bottom:parseFloat(safe.paddingBottom)||0});
  root.style.setProperty('--duo-fold',Math.floor(innerWidth/2)+'px');
  if(JSON.stringify(next)===JSON.stringify(api.state))return;
  const previous=api.state;api.state=next;
  // Prepare while the old geometry still exists; commit after the CSS switch.
  // This preserves scroll offsets before changing a scroll container's size.
  const commits=[...listeners].map(fn=>fn(next,previous)).filter(fn=>typeof fn==='function');
  if(next.layout==='regular'){delete root.dataset.duoLayout;delete root.dataset.duoNav;}
  else{root.dataset.duoLayout=next.layout;root.dataset.duoNav=next.nav;}
  root.style.setProperty('--duo-rail',next.rail+'px');root.style.setProperty('--duo-clock',next.clock+'px');
  for(const commit of commits)commit();
 }
 matchMedia('(max-width:599px)').addEventListener('change',update);
 for(const p of Object.values(profiles)){
  const media=matchMedia(`(min-width:${p[0]}px) and (max-width:${p[1]}px) and (min-height:${p[2]}px) and (max-height:${p[3]}px)`);
  media.addEventListener('change',update);
 }
 addEventListener('resize',update);
 const probe=document.getElementById('safe-area-probe');
 if(typeof ResizeObserver!=='undefined')new ResizeObserver(update).observe(probe,{box:'border-box'});
 update();return api;
})();
